import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { DataSource, EntityManager, In, Not } from "typeorm";
import type { CommissionLifecycle } from "@rad/types";
import { Commission } from "../database/entities/commission.entity";
import { CommissionCase } from "../database/entities/commission-case.entity";
import { CommissionProductionState } from "../database/entities/commission-production-state.entity";
import { CommissionPaymentAttempt } from "../database/entities/commission-payment-attempt.entity";
import { CommissionFinancialEvent } from "../database/entities/commission-financial-event.entity";
import { CommissionRefund } from "../database/entities/commission-refund.entity";
import { CommissionPaymentEvidence } from "../database/entities/commission-payment-evidence.entity";
import { CommissionCommandReceipt } from "../database/entities/commission-command-receipt.entity";
import { CommissionAttachment } from "../database/entities/commission-attachment.entity";
import type { Actor } from "../common/identity";
import type { ResolveCommissionPaymentAttemptDto } from "./dto";
import { IdentityService } from "../common/identity.service";
import { canAdmin } from "../admin/permissions";
import { NoticesService } from "../notices/notices.service";
import { CommissionNotificationsService } from "../commission-notifications/commission-notifications.service";
import { recipientsForNotice } from "../commission-notifications/notice-map";
import type { CommissionNoticeKind } from "../notices/notice-kinds";
import {
  requestZarinpalPayment,
  verifyZarinpalPayment,
  zarinpalIsSandbox,
} from "../payment/zarinpal.adapter";
import {
  acceptedCommissionAgreement,
  calculateCommissionFinancialSummary,
  payableCommissionAmount,
} from "./commission-financials";
import type {
  CreateCommissionRefundDto,
  StartCommissionPaymentDto,
} from "./dto";

const ACTIVE_ATTEMPT_STATES = [
  "created",
  "awaiting_gateway",
  "verification_pending",
  "under_review",
  "requires_reconciliation",
];

function safeHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function currentKindNotice(kind: "deposit" | "balance"): CommissionNoticeKind {
  return kind === "deposit"
    ? "commission_deposit_verified"
    : "commission_settlement_verified";
}

@Injectable()
export class CommissionPaymentsService {
  private readonly logger = new Logger(CommissionPaymentsService.name);
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
    @Optional() private readonly notices?: NoticesService,
    @Optional()
    private readonly smsNotifications?: CommissionNotificationsService,
  ) {}

  private onlinePaymentEnabled(): boolean {
    if (this.config.get<string>("COMMISSION_ONLINE_PAYMENT_ENABLED") !== "true")
      return false;
    // The adapter defaults to sandbox without a merchant ID. Never credit
    // simulated commission payments in production.
    return (
      process.env.NODE_ENV !== "production" ||
      (!zarinpalIsSandbox() &&
        Boolean(process.env.ZARINPAL_MERCHANT_ID?.trim()))
    );
  }

  private async enqueueSms(
    manager: EntityManager,
    input: {
      commissionId: string;
      operationId: string;
      kind: string;
      targets: {
        customer?: boolean;
        artist?: boolean;
        finance?: boolean;
        managers?: boolean;
      };
      variant?: "refund_completed" | "refund_failed" | "refund_pending";
    },
  ) {
    if (!this.smsNotifications) return;
    const commission = await manager
      .getRepository(Commission)
      .findOne({ where: { id: input.commissionId } });
    if (!commission) return;
    await this.smsNotifications.persist(manager, {
      commissionId: input.commissionId,
      eventType: input.kind,
      operationId: input.operationId,
      lifecycleRevision: commission.lifecycle?.revision ?? null,
      recipients: recipientsForNotice({
        kind: input.kind,
        targets: input.targets,
        ownerUserId: commission.ownerKey.startsWith("user:")
          ? commission.ownerKey.slice(5)
          : null,
        artistId: commission.lifecycle?.assignedArtistId ?? null,
        variant: input.variant,
      }),
    });
  }

  private async notifyFinancial(
    commissionId: string,
    kind: CommissionNoticeKind,
    targets: { customer?: boolean; artist?: boolean; finance?: boolean } = {},
  ) {
    try {
      if (typeof this.notices?.createCommissionFinancialEvent !== "function")
        return;
      const commission = await this.dataSource
        .getRepository(Commission)
        .findOne({ where: { id: commissionId } });
      if (!commission) return;
      await this.notices.createCommissionFinancialEvent(
        commissionId,
        commission.ownerKey,
        commission.lifecycle?.assignedArtistId,
        kind,
        targets,
      );
    } catch (error) {
      this.logger.warn(
        `Commission financial notice failed: ${commissionId} (${error instanceof Error ? error.name : "unknown"})`,
      );
    }
  }

  private actorKey(actor: Actor) {
    if (!actor.user)
      throw new ForbiddenException("برای این عملیات وارد حساب شوید.");
    return this.identity.key(actor);
  }

  private isFinance(
    actor: Actor,
    permission:
      | "commission.finance.review"
      | "commission.finance.refund"
      | "commission.finance.reconcile",
  ) {
    return (
      actor.user?.role === "admin" &&
      canAdmin(actor.user.adminRole ?? undefined, permission)
    );
  }

  private assertSettlementRequester(actor: Actor, row: Commission) {
    const owner =
      actor.user?.role === "customer" &&
      row.ownerKey === this.identity.key(actor);
    const artist =
      actor.user?.role === "artist" &&
      this.lifecycle(row).assignedArtistId === actor.user.id;
    if (!owner && !artist)
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
  }

  private assertCustomer(actor: Actor, row: Commission) {
    if (
      !actor.user ||
      actor.user.role !== "customer" ||
      row.ownerKey !== this.identity.key(actor)
    )
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
  }

  private lifecycle(row: Commission): CommissionLifecycle {
    if (!row.lifecycle)
      throw new ConflictException(
        "وضعیت سفارش هنوز برای عملیات مالی آماده نیست.",
      );
    return row.lifecycle;
  }

  private agreement(row: Commission) {
    const lifecycle = this.lifecycle(row);
    if (
      lifecycle.blocked ||
      lifecycle.acceptedQuoteRevision === null ||
      lifecycle.acceptedQuoteRevision !== lifecycle.quoteRevision
    )
      throw new ConflictException("توافق مالی نهایی و معتبر نیست.");
    const agreement = acceptedCommissionAgreement(
      row.payload,
      lifecycle.acceptedQuoteRevision,
    );
    if (agreement.quoteRevision !== lifecycle.acceptedQuoteRevision)
      throw new ConflictException("نسخه توافق مالی با سفارش سازگار نیست.");
    return agreement;
  }

  private async ledger(
    manager: import("typeorm").EntityManager,
    commissionId: string,
  ) {
    return manager
      .getRepository(CommissionFinancialEvent)
      .find({ where: { commissionId } });
  }

  private async financialSummary(
    manager: import("typeorm").EntityManager,
    row: Commission,
  ) {
    const agreement = this.agreement(row);
    const events = await this.ledger(manager, row.id);
    return calculateCommissionFinancialSummary(
      agreement,
      events,
      this.lifecycle(row).blocked,
    );
  }

  async summary(actor: Actor, commissionId: string) {
    const row = await this.dataSource
      .getRepository(Commission)
      .findOne({ where: { id: commissionId } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    const lifecycle = this.lifecycle(row);
    const isOwner = Boolean(
      actor.user && row.ownerKey === this.identity.key(actor),
    );
    const isAssigned =
      actor.user?.role === "artist" &&
      lifecycle.assignedArtistId === actor.user.id;
    const isStaff =
      actor.user?.role === "admin" &&
      canAdmin(actor.user.adminRole ?? undefined, "commission.read");
    if (!isOwner && !isAssigned && !isStaff)
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    const financeReview = this.isFinance(actor, "commission.finance.review");
    const financeRefund = this.isFinance(actor, "commission.finance.refund");
    const financeReconcile = this.isFinance(
      actor,
      "commission.finance.reconcile",
    );
    const manager = this.dataSource.manager;
    const financial =
      lifecycle.acceptedQuoteRevision && lifecycle.acceptedQuoteRevision > 0
        ? await this.financialSummary(manager, row)
        : null;
    const attemptRows = await manager
      .getRepository(CommissionPaymentAttempt)
      .find({ where: { commissionId }, order: { createdAt: "DESC" } });
    const events =
      financeReview || financeRefund || financeReconcile
        ? await manager
            .getRepository(CommissionFinancialEvent)
            .find({ where: { commissionId }, order: { createdAt: "DESC" } })
        : [];
    const refunds =
      financeRefund || isOwner
        ? await manager
            .getRepository(CommissionRefund)
            .find({ where: { commissionId }, order: { createdAt: "DESC" } })
        : [];
    const settlement = await manager
      .getRepository(CommissionCommandReceipt)
      .createQueryBuilder("r")
      .where(
        `r."commissionId" = :commissionId AND r."command"->>'type' = 'request_settlement'`,
        { commissionId },
      )
      .orderBy(`r."createdAt"`, "DESC")
      .getOne();
    const receipts = isOwner
      ? await manager
          .getRepository(CommissionPaymentEvidence)
          .find({ where: { commissionId }, order: { submittedAt: "DESC" } })
      : [];
    return {
      financial,
      settlementRequested: Boolean(settlement),
      onlinePaymentEnabled: this.onlinePaymentEnabled(),
      receipts: receipts.map(
        ({
          id,
          kind,
          amountToman,
          status,
          submittedAt,
          rejectionReason,
          receiptAttachmentId,
          receiptImage,
        }) => ({
          id,
          kind,
          amountToman,
          status,
          submittedAt,
          rejectionReason,
          receipt: receiptAttachmentId
            ? `/backend/commissions/${encodeURIComponent(commissionId)}/payment-attachments/${encodeURIComponent(receiptAttachmentId)}`
            : receiptImage,
        }),
      ),
      attempts: attemptRows.map(
        ({
          id,
          kind,
          method,
          amountToman,
          status,
          createdAt,
          updatedAt,
          failureCode,
          providerReference,
        }) => ({
          id,
          kind,
          method,
          amountToman,
          status,
          createdAt,
          updatedAt,
          ...(financeReview || financeReconcile
            ? { failureCode, providerReference }
            : {}),
        }),
      ),
      events: events.map(
        ({
          id,
          eventType,
          kind,
          amountToman,
          providerReference,
          createdAt,
        }) => ({
          id,
          eventType,
          kind,
          amountToman,
          providerReference,
          createdAt,
        }),
      ),
      refunds: refunds.map((refund) =>
        financeRefund
          ? {
              id: refund.id,
              paymentEventId: refund.paymentEventId,
              amountToman: refund.amountToman,
              reason: refund.reason,
              status: refund.status,
              reviewedBy: refund.reviewedBy,
              providerReference: refund.providerReference,
              completionEvidence: refund.completionEvidence,
              reviewReason: refund.reviewReason,
              audit: refund.audit,
              createdAt: refund.createdAt,
              updatedAt: refund.updatedAt,
            }
          : {
              id: refund.id,
              amountToman: refund.amountToman,
              reason: refund.reason,
              status: refund.status,
              reviewReason: refund.reviewReason,
            },
      ),
    };
  }

  async paymentInstructions(actor: Actor, commissionId: string) {
    this.actorKey(actor);
    const row = await this.dataSource
      .getRepository(Commission)
      .findOne({ where: { id: commissionId } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    this.assertCustomer(actor, row);
    const agreement = this.agreement(row);
    const cardNumber =
      this.config
        .get<string>("COMMISSION_PAYMENT_CARD_NUMBER")
        ?.replace(/\D/g, "") ?? "";
    const accountHolder =
      this.config.get<string>("COMMISSION_PAYMENT_CARD_HOLDER")?.trim() ?? "";
    if (!/^\d{16}$/.test(cardNumber) || !accountHolder)
      throw new ServiceUnavailableException(
        "اطلاعات کارت به کارت سفارش اختصاصی هنوز تنظیم نشده است.",
      );
    return {
      cardNumber: cardNumber.replace(/(\d{4})(?=\d)/g, "$1-"),
      accountHolder,
      bankName:
        this.config.get<string>("COMMISSION_PAYMENT_BANK")?.trim() || null,
      instructions: {
        fa:
          this.config
            .get<string>("COMMISSION_PAYMENT_INSTRUCTIONS_FA")
            ?.trim() ||
          "پس از انتقال وجه، مبلغ، شناسه پیگیری و تصویر رسید را ثبت کنید.",
        en:
          this.config
            .get<string>("COMMISSION_PAYMENT_INSTRUCTIONS_EN")
            ?.trim() ||
          "After the transfer, submit the amount, tracking reference, and receipt image.",
      },
      totalToman: agreement.totalToman,
      requiredDepositToman: agreement.depositToman,
    };
  }

  async start(
    actor: Actor,
    commissionId: string,
    input: StartCommissionPaymentDto,
  ) {
    const actorKey = this.actorKey(actor);
    const requestHash = safeHash({
      kind: input.kind,
      method: input.method,
      expectedRevision: input.expectedRevision,
    });
    const created = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Commission);
      const row = await repo.findOne({
        where: { id: commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      this.assertCustomer(actor, row);
      if (input.method === "zarinpal" && !this.onlinePaymentEnabled())
        throw new ServiceUnavailableException(
          "پرداخت آنلاین سفارش اختصاصی فعلاً غیرفعال است. از کارت به کارت استفاده کنید.",
        );
      const lifecycle = this.lifecycle(row);
      const prior = await manager
        .getRepository(CommissionPaymentAttempt)
        .findOne({ where: { commissionId, operationId: input.operationId } });
      if (prior) {
        if (prior.customerKey !== actorKey || prior.requestHash !== requestHash)
          throw new ConflictException(
            "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
          );
        return { row, attempt: prior, duplicate: true };
      }
      if (input.expectedRevision !== lifecycle.revision)
        throw new ConflictException(
          "سفارش تغییر کرده است. صفحه را تازه‌سازی کنید.",
        );
      const agreement = this.agreement(row);
      if (
        input.kind === "deposit" &&
        (lifecycle.phase !== "deposit" ||
          !["pending", "rejected"].includes(lifecycle.depositStatus))
      )
        throw new ConflictException("سفارش برای پرداخت پیش‌پرداخت آماده نیست.");
      if (
        input.kind === "balance" &&
        (lifecycle.phase !== "balance" ||
          !["pending", "rejected"].includes(lifecycle.balanceStatus))
      )
        throw new ConflictException("درخواست تسویه نهایی هنوز فعال نشده است.");
      if (input.kind === "balance") {
        const settlement = await manager
          .getRepository(CommissionCommandReceipt)
          .createQueryBuilder("r")
          .where(
            `r."commissionId" = :commissionId AND r."command"->>'type' = 'request_settlement'`,
            { commissionId },
          )
          .getOne();
        if (!settlement)
          throw new ConflictException("ابتدا درخواست تسویه نهایی را ثبت کنید.");
      }
      const existing = await manager
        .getRepository(CommissionPaymentAttempt)
        .findOne({
          where: {
            commissionId,
            kind: input.kind,
            status: In(ACTIVE_ATTEMPT_STATES),
          },
          lock: { mode: "pessimistic_write" },
        });
      if (existing)
        throw new ConflictException(
          "یک پرداخت برای این مرحله در حال انجام یا بررسی است.",
        );
      const events = await this.ledger(manager, commissionId);
      const summary = calculateCommissionFinancialSummary(
        agreement,
        events,
        lifecycle.blocked,
      );
      const amountToman = payableCommissionAmount(
        agreement,
        summary,
        input.kind,
      );
      if (!Number.isSafeInteger(amountToman) || amountToman <= 0)
        throw new ConflictException(
          "برای این مرحله مبلغ قابل پرداختی باقی نمانده است.",
        );
      if (input.method === "card_to_card") {
        const card =
          this.config
            .get<string>("COMMISSION_PAYMENT_CARD_NUMBER")
            ?.replace(/\D/g, "") ?? "";
        const holder =
          this.config.get<string>("COMMISSION_PAYMENT_CARD_HOLDER")?.trim() ??
          "";
        if (!/^\d{16}$/.test(card) || !holder)
          throw new ServiceUnavailableException(
            "اطلاعات کارت به کارت سفارش اختصاصی هنوز تنظیم نشده است.",
          );
      }
      const attempt = manager.getRepository(CommissionPaymentAttempt).create({
        commissionId,
        customerKey: actorKey,
        operationId: input.operationId,
        requestHash,
        kind: input.kind,
        method: input.method,
        amountToman,
        quoteRevision: agreement.quoteRevision,
        status: input.method === "card_to_card" ? "created" : "created",
        authority: null,
        providerReference: null,
        providerEvidence: {},
        failureCode: null,
      });
      await manager.getRepository(CommissionPaymentAttempt).save(attempt);
      return { row, attempt, duplicate: false };
    });

    const { attempt } = created;
    if (attempt.method === "card_to_card") {
      return {
        attemptId: attempt.id,
        status: attempt.status,
        kind: attempt.kind,
        amountToman: attempt.amountToman,
        instructions: await this.paymentInstructions(actor, commissionId),
      };
    }
    if (
      created.duplicate &&
      attempt.authority &&
      attempt.status === "awaiting_gateway"
    )
      return {
        attemptId: attempt.id,
        status: attempt.status,
        amountToman: attempt.amountToman,
        redirectUrl:
          typeof attempt.providerEvidence.redirectUrl === "string"
            ? attempt.providerEvidence.redirectUrl
            : undefined,
      };
    if (created.duplicate && attempt.status !== "created")
      return {
        attemptId: attempt.id,
        status: attempt.status,
        amountToman: attempt.amountToman,
      };

    const origin =
      this.config.get<string>("API_PUBLIC_ORIGIN")?.replace(/\/+$/, "") ||
      this.config.get<string>("API_ORIGIN")?.replace(/\/+$/, "") ||
      "http://localhost:4000";
    try {
      const gateway = await requestZarinpalPayment({
        amountToman: attempt.amountToman,
        callbackUrl: `${origin}/commissions/${encodeURIComponent(commissionId)}/payments/callback?attempt=${encodeURIComponent(attempt.id)}`,
        description: `پرداخت سفارش اختصاصی ${commissionId}`,
        orderId: commissionId,
        mobile: actor.user?.phone ?? undefined,
      });
      const saved = await this.dataSource
        .getRepository(CommissionPaymentAttempt)
        .update(
          { id: attempt.id, status: "created" },
          {
            authority: gateway.authority,
            status: "awaiting_gateway",
            providerEvidence: { redirectUrl: gateway.redirectUrl },
          },
        );
      if (!saved.affected)
        throw new ConflictException("وضعیت پرداخت هم‌زمان تغییر کرده است.");
      return {
        attemptId: attempt.id,
        status: "awaiting_gateway",
        amountToman: attempt.amountToman,
        redirectUrl: gateway.redirectUrl,
      };
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      await this.dataSource.getRepository(CommissionPaymentAttempt).update(
        { id: attempt.id, status: "created" },
        {
          status: "verification_pending",
          failureCode: "gateway_request_uncertain",
          providerEvidence: { requestUncertain: true },
        },
      );
      await this.notifyFinancial(
        commissionId,
        "commission_payment_reconciliation",
        { customer: true, finance: true },
      );
      this.logger.warn(
        `Commission payment request requires reconciliation: ${attempt.id}`,
      );
      return {
        attemptId: attempt.id,
        status: "verification_pending",
        amountToman: attempt.amountToman,
        message:
          "وضعیت درخواست پرداخت مشخص نیست؛ برای جلوگیری از دریافت دوباره وجه، سفارش برای بررسی نگه داشته شد.",
      };
    }
  }

  async gatewayCallback(
    commissionId: string,
    attemptId: string,
    authority: string,
    status: string,
  ) {
    const redirect = (payment: string) => {
      const origin =
        this.config.get<string>("STOREFRONT_ORIGIN")?.replace(/\/+$/, "") ||
        "http://localhost:3000";
      return `${origin}/making/${encodeURIComponent(commissionId)}?payment=${encodeURIComponent(payment)}`;
    };
    const attempt = await this.dataSource
      .getRepository(CommissionPaymentAttempt)
      .findOne({ where: { id: attemptId, commissionId, authority } });
    if (!attempt) throw new NotFoundException("درخواست پرداخت پیدا نشد.");
    if (attempt.status === "verified") return redirect("verified");
    if (
      attempt.status !== "awaiting_gateway" &&
      attempt.status !== "verification_pending"
    )
      return redirect(attempt.status);
    if (!this.onlinePaymentEnabled()) {
      // Preserve the attempt for finance reconciliation; do not call the
      // provider or write a credit when online payments are disabled.
      await this.dataSource.getRepository(CommissionPaymentAttempt).update(
        {
          id: attempt.id,
          status: In(["awaiting_gateway", "verification_pending"]),
        },
        {
          status: "verification_pending",
          failureCode: "gateway_disabled",
        },
      );
      return redirect("verification_pending");
    }
    if (status !== "OK") {
      await this.dataSource.getRepository(CommissionPaymentAttempt).update(
        {
          id: attempt.id,
          status: In(["awaiting_gateway", "verification_pending"]),
        },
        {
          status: "verification_pending",
          providerEvidence: { callbackStatus: "non_success_untrusted" },
        },
      );
      return redirect("verification_pending");
    }
    let verification: Awaited<ReturnType<typeof verifyZarinpalPayment>>;
    try {
      verification = await verifyZarinpalPayment({
        amountToman: attempt.amountToman,
        authority,
      });
    } catch (error) {
      await this.dataSource.getRepository(CommissionPaymentAttempt).update(
        {
          id: attempt.id,
          status: In(["awaiting_gateway", "verification_pending"]),
        },
        {
          status: "verification_pending",
          failureCode: "provider_verification_uncertain",
          providerEvidence: { verificationUncertain: true },
        },
      );
      await this.notifyFinancial(
        commissionId,
        "commission_payment_reconciliation",
        { customer: true, finance: true },
      );
      this.logger.warn(
        `Commission gateway verification deferred: ${attempt.id}; ${error instanceof Error ? error.name : "unknown"}`,
      );
      return redirect("verification_pending");
    }
    if (!verification.refId || verification.refId.length > 120) {
      await this.dataSource.getRepository(CommissionPaymentAttempt).update(
        { id: attempt.id },
        {
          status: "requires_reconciliation",
          failureCode: "provider_reference_invalid",
        },
      );
      await this.notifyFinancial(
        commissionId,
        "commission_payment_reconciliation",
        { customer: true, finance: true },
      );
      return redirect("requires_reconciliation");
    }
    try {
      const reconciliation = await this.dataSource.transaction(
        async (manager) => {
          const commission = await manager.getRepository(Commission).findOne({
            where: { id: commissionId },
            lock: { mode: "pessimistic_write" },
          });
          if (!commission)
            throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
          const current = await manager
            .getRepository(CommissionPaymentAttempt)
            .findOne({
              where: { id: attempt.id, commissionId },
              lock: { mode: "pessimistic_write" },
            });
          if (!current) throw new NotFoundException("درخواست پرداخت پیدا نشد.");
          const events = manager.getRepository(CommissionFinancialEvent);
          const prior = await events.findOne({
            where: { attemptId: current.id },
          });
          if (prior) return null;
          current.status = "verified";
          current.providerReference = verification.refId;
          current.providerEvidence = {
            verified: true,
            alreadyVerified: verification.alreadyVerified,
          };
          await manager.getRepository(CommissionPaymentAttempt).save(current);
          const event = events.create({
            commissionId,
            eventType: "payment_verified",
            kind: current.kind,
            amountToman: current.amountToman,
            idempotencyKey: `gateway:${current.id}`,
            providerReference: verification.refId,
            attemptId: current.id,
            evidenceId: null,
            refundId: null,
            actorKey: current.customerKey,
            reason: null,
            details: {
              provider: "zarinpal",
              quoteRevision: current.quoteRevision,
              alreadyVerified: verification.alreadyVerified,
            },
          });
          await events.save(event);
          const financial = await this.financialSummary(manager, commission);
          if (financial.requiresReconciliation) {
            current.status = "requires_reconciliation";
            await manager.getRepository(CommissionPaymentAttempt).save(current);
          }
          const lifecycle = this.lifecycle(commission);
          const next: CommissionLifecycle = {
            ...lifecycle,
            [current.kind === "deposit" ? "depositStatus" : "balanceStatus"]:
              financial.requiresReconciliation ? "processing" : "verified",
            revision: lifecycle.revision + 1,
          };
          await manager
            .getRepository(Commission)
            .update({ id: commissionId }, { lifecycle: next });
          await this.enqueueSms(manager, {
            commissionId,
            operationId: `gateway:${current.id}`,
            kind: financial.requiresReconciliation
              ? "commission_payment_reconciliation"
              : currentKindNotice(current.kind),
            targets: {
              customer: !financial.requiresReconciliation,
              artist:
                !financial.requiresReconciliation &&
                (current.kind === "deposit" || current.kind === "balance"),
              finance: true,
            },
          });
          return financial.requiresReconciliation;
        },
      );
      if (reconciliation !== null)
        await this.notifyFinancial(
          commissionId,
          reconciliation
            ? "commission_payment_reconciliation"
            : currentKindNotice(attempt.kind),
          {
            customer: true,
            artist: !reconciliation,
            finance: true,
          },
        );
      return redirect(reconciliation ? "requires_reconciliation" : "verified");
    } catch (error) {
      // The provider confirms collection even if our local commit fails. Keep the
      // attempt visible for reconciliation; never tell the customer it failed.
      await this.dataSource
        .getRepository(CommissionPaymentAttempt)
        .update(
          { id: attempt.id },
          {
            status: "requires_reconciliation",
            providerReference: verification.refId,
            providerEvidence: {
              providerVerified: true,
              localCommitFailed: true,
            },
          },
        )
        .catch(() => undefined);
      this.logger.error(
        `Verified commission payment needs local reconciliation: ${attempt.id}`,
      );
      await this.notifyFinancial(
        commissionId,
        "commission_payment_reconciliation",
        {
          customer: true,
          finance: true,
        },
      );
      return redirect("requires_reconciliation");
    }
  }

  async requestSettlement(
    actor: Actor,
    commissionId: string,
    operationId: string,
    expectedRevision: number,
  ) {
    const actorKey = this.actorKey(actor);
    const result = await this.dataSource.transaction(async (manager) => {
      const row = await manager.getRepository(Commission).findOne({
        where: { id: commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      this.assertSettlementRequester(actor, row);
      const lifecycle = this.lifecycle(row);
      if (expectedRevision !== lifecycle.revision)
        throw new ConflictException(
          "سفارش تغییر کرده است. صفحه را تازه‌سازی کنید.",
        );
      if (lifecycle.phase !== "balance" || lifecycle.blocked)
        throw new ConflictException(
          "درخواست تسویه تا آماده‌شدن اثر فعال نمی‌شود.",
        );
      // RAD-206 owns the ledger and this settlement command. A commission
      // registered with productionContract "required" must have a revealed
      // production record. Only an explicit legacy contract, or a row written
      // before that field existed, may settle without one.
      const production = await manager
        .getRepository(CommissionProductionState)
        .findOne({ where: { commissionId } });
      const legacySettlement =
        lifecycle.productionContract !== "required" && !production;
      if (
        !legacySettlement &&
        (!production || production.status !== "revealed")
      )
        throw new ConflictException(
          "درخواست تسویه تا رونمایی اثر آماده نمی‌شود.",
        );
      const blocking = await manager.getRepository(CommissionCase).count({
        where: { commissionId, blocking: true, status: Not("resolved") },
      });
      if (blocking)
        throw new ConflictException("اختلاف باز، تسویه را متوقف کرده است.");
      const priorSettlement = await manager
        .getRepository(CommissionCommandReceipt)
        .createQueryBuilder("r")
        .where(
          `r."commissionId" = :commissionId AND r."command"->>'type' = 'request_settlement'`,
          { commissionId },
        )
        .getOne();
      if (priorSettlement && priorSettlement.operationId !== operationId)
        throw new ConflictException("درخواست تسویه قبلاً ثبت شده است.");
      const summary = await this.financialSummary(manager, row);
      if (!summary.depositSettled || summary.outstandingToman <= 0)
        throw new ConflictException(
          "پیش‌پرداخت باید تأیید شده باشد و مانده قابل پرداخت وجود داشته باشد.",
        );
      const rowHash = safeHash({
        command: "request_settlement",
        expectedRevision,
      });
      const existing = await manager
        .getRepository(CommissionCommandReceipt)
        .findOne({ where: { commissionId, operationId } });
      if (existing) {
        if (existing.actorKey !== actorKey || existing.requestHash !== rowHash)
          throw new ConflictException(
            "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
          );
        return existing.result;
      }
      const result = {
        requested: true,
        amountToman: summary.outstandingToman,
        revision: lifecycle.revision + 1,
      };
      const receipts = manager.getRepository(CommissionCommandReceipt);
      await receipts.save(
        receipts.create({
          commissionId,
          operationId,
          actorKey,
          requestHash: rowHash,
          command: { type: "request_settlement" },
          result,
        }),
      );
      await manager
        .getRepository(Commission)
        .update(
          { id: commissionId },
          { lifecycle: { ...lifecycle, revision: lifecycle.revision + 1 } },
        );
      await this.enqueueSms(manager, {
        commissionId,
        operationId,
        kind: "commission_settlement_requested",
        targets: { customer: true, finance: true },
      });
      return result;
    });
    await this.notifyFinancial(
      commissionId,
      "commission_settlement_requested",
      {
        artist: true,
        finance: true,
      },
    );
    return result;
  }

  async listReconciliation(actor: Actor) {
    if (!this.isFinance(actor, "commission.finance.reconcile"))
      throw new ForbiddenException("دسترسی تطبیق مالی ندارید.");
    const attempts = await this.dataSource
      .getRepository(CommissionPaymentAttempt)
      .find({
        where: {
          status: In([
            "awaiting_gateway",
            "verification_pending",
            "requires_reconciliation",
          ]),
        },
        order: { updatedAt: "ASC" },
      });
    const legacy = await this.dataSource
      .getRepository(Commission)
      .createQueryBuilder("c")
      .where(
        `jsonb_typeof(c.payload->'payments')='array' AND jsonb_array_length(c.payload->'payments') > 0`,
      )
      .getMany();
    return {
      attempts: await Promise.all(
        attempts.map(
          async ({
            id,
            commissionId,
            kind,
            method,
            amountToman,
            status,
            failureCode,
            providerReference,
            createdAt,
            updatedAt,
          }) => {
            const commission = await this.dataSource
              .getRepository(Commission)
              .findOne({ where: { id: commissionId } });
            return {
              id,
              commissionId,
              kind,
              method,
              amountToman,
              status,
              failureCode,
              providerReference,
              expectedRevision: commission
                ? this.lifecycle(commission).revision
                : -1,
              createdAt,
              updatedAt,
            };
          },
        ),
      ),
      legacy: legacy.map(({ id }) => ({
        commissionId: id,
        reason: "legacy_unverified_payment_flags",
      })),
    };
  }

  /**
   * Record a finance decision made after checking an ambiguous gateway attempt
   * against the provider's merchant record. This is intentionally separate
   * from customer callbacks: the caller cannot supply a gateway success flag,
   * and the finance permission, reason, reference, revision and decision are
   * persisted under the same row lock as the ledger update.
   */
  async resolveAttempt(
    actor: Actor,
    attemptId: string,
    input: ResolveCommissionPaymentAttemptDto,
  ) {
    if (!this.isFinance(actor, "commission.finance.reconcile"))
      throw new ForbiddenException("دسترسی تطبیق مالی ندارید.");
    const actorKey = this.actorKey(actor);
    const reason = input.reason.trim();
    const providerReference = input.providerReference?.trim() || null;
    if (input.decision === "confirm_payment" && !providerReference)
      throw new BadRequestException(
        "برای ثبت تراکنش تأییدشده، مرجع پرداخت الزامی است.",
      );
    const requestHash = safeHash({
      decision: input.decision,
      providerReference,
      reason,
      expectedRevision: input.expectedRevision,
    });
    const attemptReference = await this.dataSource
      .getRepository(CommissionPaymentAttempt)
      .findOne({ where: { id: attemptId } });
    if (!attemptReference)
      throw new NotFoundException("درخواست پرداخت پیدا نشد.");
    const outcome = await this.dataSource.transaction(async (manager) => {
      const row = await manager.getRepository(Commission).findOne({
        where: { id: attemptReference.commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      const attempts = manager.getRepository(CommissionPaymentAttempt);
      const attempt = await attempts.findOne({
        where: { id: attemptId, commissionId: attemptReference.commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!attempt) throw new NotFoundException("درخواست پرداخت پیدا نشد.");
      if (attempt.method !== "zarinpal")
        throw new ConflictException(
          "رسید کارت به کارت باید از مسیر بررسی رسید تطبیق شود.",
        );
      const lifecycle = this.lifecycle(row);
      const history = Array.isArray(attempt.providerEvidence.reconciliation)
        ? (attempt.providerEvidence.reconciliation as Array<{
            operationId?: string;
            requestHash?: string;
            result?: Record<string, unknown>;
          }>)
        : [];
      const prior = history.find(
        (entry) => entry.operationId === input.operationId,
      );
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new ConflictException(
            "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
          );
        return {
          result: prior.result as {
            attemptId: string;
            commissionId: string;
            status: string;
            kind: "deposit" | "balance";
            providerReference: string | null;
            eventId: string | null;
            decision: "confirm_payment" | "confirm_not_paid";
          },
          duplicate: true,
        };
      }
      if (input.expectedRevision !== lifecycle.revision)
        throw new ConflictException(
          "سفارش تغییر کرده است. صفحه را تازه‌سازی کنید.",
        );
      if (
        ![
          "awaiting_gateway",
          "verification_pending",
          "requires_reconciliation",
        ].includes(attempt.status)
      )
        throw new ConflictException("این تلاش پرداخت قابل تطبیق نیست.");
      const eventRepository = manager.getRepository(CommissionFinancialEvent);
      const existing = await eventRepository.findOne({
        where: { attemptId: attempt.id },
      });
      if (existing)
        throw new ConflictException(
          "این تراکنش قبلاً در دفتر مالی ثبت شده است.",
        );
      let reconciliationRequired = false;
      let eventId: string | null = null;
      if (input.decision === "confirm_payment") {
        const duplicateReference = providerReference
          ? await eventRepository.findOne({ where: { providerReference } })
          : null;
        if (duplicateReference)
          throw new ConflictException(
            "مرجع پرداخت قبلاً در دفتر مالی ثبت شده است؛ بررسی شناسه و سفارش لازم است.",
          );
        const event = eventRepository.create({
          commissionId: attempt.commissionId,
          eventType: "payment_verified",
          kind: attempt.kind,
          amountToman: attempt.amountToman,
          idempotencyKey: `finance-reconcile:${attempt.id}`,
          providerReference,
          attemptId: attempt.id,
          evidenceId: null,
          refundId: null,
          actorKey,
          reason,
          details: {
            provider: "zarinpal",
            quoteRevision: attempt.quoteRevision,
            source: "authorized_manual_reconciliation",
            operationId: input.operationId,
          },
        });
        await eventRepository.save(event);
        eventId = event.id;
        const agreement = this.agreement(row);
        const entries = await this.ledger(manager, attempt.commissionId);
        const summary = calculateCommissionFinancialSummary(
          agreement,
          entries,
          lifecycle.blocked,
        );
        reconciliationRequired = summary.requiresReconciliation;
        attempt.status = reconciliationRequired
          ? "requires_reconciliation"
          : "verified";
        attempt.providerReference = providerReference;
        attempt.failureCode = reconciliationRequired
          ? "verified_collection_exceeds_obligation"
          : null;
      } else {
        attempt.status = "failed";
        attempt.failureCode = "finance_confirmed_not_collected";
      }
      const auditEvent = {
        operationId: input.operationId,
        requestHash,
        decision: input.decision,
        actorKey,
        reason,
        providerReference,
        at: new Date().toISOString(),
        eventId,
      };
      const response = {
        attemptId: attempt.id,
        commissionId: attempt.commissionId,
        kind: attempt.kind,
        status: attempt.status,
        providerReference,
        eventId,
        decision: input.decision,
      };
      attempt.providerEvidence = {
        ...attempt.providerEvidence,
        reconciliation: [...history, { ...auditEvent, result: response }],
      };
      await attempts.save(attempt);
      const nextLifecycle: CommissionLifecycle = {
        ...lifecycle,
        ...(input.decision === "confirm_payment"
          ? {
              [attempt.kind === "deposit" ? "depositStatus" : "balanceStatus"]:
                reconciliationRequired ? "processing" : "verified",
            }
          : {}),
        revision: lifecycle.revision + 1,
      };
      await manager
        .getRepository(Commission)
        .update({ id: attempt.commissionId }, { lifecycle: nextLifecycle });
      if (input.decision === "confirm_payment") {
        const verified = !reconciliationRequired;
        await this.enqueueSms(manager, {
          commissionId: attempt.commissionId,
          operationId: input.operationId,
          kind: verified
            ? currentKindNotice(attempt.kind)
            : "commission_payment_reconciliation",
          targets: {
            customer: verified,
            artist:
              verified &&
              (attempt.kind === "deposit" || attempt.kind === "balance"),
            finance: true,
          },
        });
      }
      return { result: response, duplicate: false };
    });
    if (!outcome.duplicate && outcome.result.decision === "confirm_payment")
      await this.notifyFinancial(
        outcome.result.commissionId,
        outcome.result.status === "verified"
          ? currentKindNotice(outcome.result.kind)
          : "commission_payment_reconciliation",
        {
          customer: true,
          artist: outcome.result.status === "verified",
          finance: true,
        },
      );
    return outcome.result;
  }

  async requestRefund(
    actor: Actor,
    commissionId: string,
    input: CreateCommissionRefundDto,
  ) {
    if (!this.isFinance(actor, "commission.finance.refund"))
      throw new ForbiddenException("دسترسی مدیریت بازپرداخت ندارید.");
    const key = this.actorKey(actor);
    const requestHash = safeHash({
      paymentEventId: input.paymentEventId,
      amountToman: input.amountToman,
      reason: input.reason.trim(),
    });
    const refund = await this.dataSource.transaction(async (manager) => {
      const row = await manager.getRepository(Commission).findOne({
        where: { id: commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      const refundsRepo = manager.getRepository(CommissionRefund);
      const priorOperation = await refundsRepo.findOne({
        where: { commissionId, operationId: input.operationId },
      });
      if (priorOperation) {
        if (
          priorOperation.requestHash !== requestHash ||
          priorOperation.requestedBy !== key
        )
          throw new ConflictException(
            "شناسه عملیات قبلاً برای درخواست بازپرداخت دیگری استفاده شده است.",
          );
        return priorOperation;
      }
      const event = await manager
        .getRepository(CommissionFinancialEvent)
        .findOne({
          where: {
            id: input.paymentEventId,
            commissionId,
            eventType: "payment_verified",
          },
          lock: { mode: "pessimistic_write" },
        });
      if (!event)
        throw new NotFoundException("تراکنش تأییدشده برای این سفارش پیدا نشد.");
      const refunds = await manager.getRepository(CommissionRefund).find({
        where: {
          paymentEventId: event.id,
          status: In(["pending", "completed"]),
        },
        lock: { mode: "pessimistic_write" },
      });
      const reserved = refunds.reduce(
        (sum, refund) => sum + refund.amountToman,
        0,
      );
      if (
        !Number.isSafeInteger(input.amountToman) ||
        input.amountToman <= 0 ||
        reserved + input.amountToman > event.amountToman
      )
        throw new ConflictException(
          "مبلغ بازپرداخت از مبلغ قابل بازپرداخت بیشتر است.",
        );
      const now = new Date().toISOString();
      const refund = manager.getRepository(CommissionRefund).create({
        commissionId,
        operationId: input.operationId,
        requestHash,
        paymentEventId: event.id,
        amountToman: input.amountToman,
        reason: input.reason.trim(),
        requestedBy: key,
        status: "pending",
        reviewedBy: null,
        providerReference: null,
        completionEvidence: null,
        reviewReason: null,
        audit: [
          {
            action: "refund_requested",
            actorKey: key,
            at: now,
            amountToman: input.amountToman,
            reason: input.reason.trim(),
          },
        ],
      });
      const savedRefund = await manager
        .getRepository(CommissionRefund)
        .save(refund);
      await this.enqueueSms(manager, {
        commissionId,
        operationId: input.operationId,
        kind: "commission_refund_updated",
        targets: { customer: true, finance: true },
        variant: "refund_pending",
      });
      return savedRefund;
    });
    await this.notifyFinancial(commissionId, "commission_refund_updated", {
      customer: true,
    });
    return refund;
  }

  async reviewRefund(
    actor: Actor,
    commissionId: string,
    refundId: string,
    input: {
      operationId: string;
      decision: "complete" | "reject";
      providerReference?: string;
      completionEvidence?: string;
      reason?: string;
    },
  ) {
    if (!this.isFinance(actor, "commission.finance.refund"))
      throw new ForbiddenException("دسترسی مدیریت بازپرداخت ندارید.");
    const key = this.actorKey(actor);
    if (
      input.decision === "complete" &&
      (!input.providerReference?.trim() || !input.completionEvidence?.trim())
    )
      throw new BadRequestException("مرجع و مدرک انجام بازپرداخت الزامی است.");
    if (input.decision === "reject" && !input.reason?.trim())
      throw new BadRequestException("دلیل رد بازپرداخت الزامی است.");
    const reviewed = await this.dataSource.transaction(async (manager) => {
      const row = await manager.getRepository(Commission).findOne({
        where: { id: commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      const refunds = manager.getRepository(CommissionRefund);
      const refund = await refunds.findOne({
        where: { id: refundId, commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!refund) throw new NotFoundException("درخواست بازپرداخت پیدا نشد.");
      const reviewHash = safeHash({
        decision: input.decision,
        providerReference: input.providerReference?.trim() ?? null,
        completionEvidence: input.completionEvidence?.trim() ?? null,
        reason: input.reason?.trim() ?? null,
      });
      const priorReview = refund.audit.find(
        (entry) => entry.operationId === input.operationId,
      );
      if (priorReview) {
        if (priorReview.requestHash !== reviewHash)
          throw new ConflictException(
            "شناسه عملیات قبلاً برای تصمیم دیگری استفاده شده است.",
          );
        return refund;
      }
      if (refund.status !== "pending")
        throw new ConflictException("درخواست بازپرداخت قبلاً بررسی شده است.");
      if (input.decision === "complete") {
        const evidenceId = input.completionEvidence!.trim();
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            evidenceId,
          )
        )
          throw new BadRequestException(
            "مدرک بازپرداخت باید فایل خصوصی بارگذاری و تأییدشده باشد.",
          );
        const evidence = await manager
          .getRepository(CommissionAttachment)
          .findOne({
            where: {
              id: evidenceId,
              commissionId,
              purpose: "refund_evidence",
              status: "ready",
            },
          });
        if (!evidence)
          throw new BadRequestException(
            "فایل مدرک بازپرداخت برای این سفارش پیدا نشد.",
          );
      }
      const now = new Date().toISOString();
      refund.status = input.decision === "complete" ? "completed" : "rejected";
      refund.reviewedBy = key;
      refund.providerReference =
        input.decision === "complete" ? input.providerReference!.trim() : null;
      refund.completionEvidence =
        input.decision === "complete" ? input.completionEvidence!.trim() : null;
      refund.reviewReason =
        input.decision === "reject" ? input.reason!.trim() : null;
      refund.audit = [
        ...refund.audit,
        {
          operationId: input.operationId,
          requestHash: reviewHash,
          action:
            input.decision === "complete"
              ? "refund_completed"
              : "refund_rejected",
          actorKey: key,
          at: now,
          reason: input.reason ?? null,
          providerReference: refund.providerReference,
        },
      ];
      await refunds.save(refund);
      if (input.decision === "complete") {
        const original = await manager
          .getRepository(CommissionFinancialEvent)
          .findOne({
            where: { id: refund.paymentEventId, commissionId },
            lock: { mode: "pessimistic_write" },
          });
        if (!original)
          throw new NotFoundException("تراکنش اصلی بازپرداخت پیدا نشد.");
        const eventRepo = manager.getRepository(CommissionFinancialEvent);
        await eventRepo.save(
          eventRepo.create({
            commissionId,
            eventType: "refund_completed",
            kind: original.kind,
            amountToman: refund.amountToman,
            idempotencyKey: `refund:${refund.id}`,
            providerReference: `refund:${refund.providerReference}`,
            attemptId: null,
            evidenceId: null,
            refundId: refund.id,
            actorKey: key,
            reason: refund.reason,
            details: {
              originalEventId: original.id,
              completionEvidence: refund.completionEvidence,
            },
          }),
        );
      }
      await this.enqueueSms(manager, {
        commissionId,
        operationId: input.operationId,
        kind: "commission_refund_updated",
        targets: { customer: true, finance: true },
        variant:
          input.decision === "complete" ? "refund_completed" : "refund_failed",
      });
      return refund;
    });
    await this.notifyFinancial(commissionId, "commission_refund_updated", {
      customer: true,
    });
    return reviewed;
  }
}
