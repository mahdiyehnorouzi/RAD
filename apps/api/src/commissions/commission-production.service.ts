import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EntityManager, In, Not } from "typeorm";
import type {
  CommissionLifecycle,
  CommissionProductionCommand,
  CommissionProductionCommandRequest,
  CommissionProductionQueueBucket,
  CommissionProductionView,
} from "@rad/types";
import { canAdmin } from "../admin/permissions";
import type { Actor } from "../common/identity";
import { IdentityService } from "../common/identity.service";
import {
  Category,
  Commission,
  CommissionAmendment,
  CommissionAttachment,
  CommissionCase,
  CommissionCommandReceipt,
  CommissionFinancialEvent,
  CommissionPaymentAttempt,
  CommissionPaymentEvidence,
  CommissionProductionEvent,
  CommissionProductionState,
  CommissionProductionTemplate,
  CustomerAddress,
  DamageReport,
  User,
} from "../database/entities";
import { newDbId } from "../database/ids";
import { NoticesService } from "../notices/notices.service";
import { CommissionNotificationsService } from "../commission-notifications/commission-notifications.service";
import {
  recipientsForNotice,
  dispatchTemplateKey,
} from "../commission-notifications/notice-map";
import type { CommissionNoticeKind } from "../notices/notice-kinds";
import { CommissionAttachmentStorageService } from "./commission-attachment-storage.service";
import {
  acceptedCommissionAgreement,
  calculateCommissionFinancialSummary,
} from "./commission-financials";
import {
  CERAMIC_PRODUCTION_STAGES,
  chooseProductionTemplate,
  DEFAULT_PRODUCTION_STAGES,
  milestoneShare,
  normalizeShipmentTracking,
  productionQueueBucket,
  SHIPPING_METHOD_RULES,
  supportedTrackingUrl,
} from "./commission-production.rules";

type NoticePlan = {
  kind: CommissionNoticeKind;
  customer?: boolean;
  artist?: boolean;
  finance?: boolean;
  managers?: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

type ProductionCommandResult = {
  revision: number;
  phase: CommissionLifecycle["phase"];
  shipmentStatus: CommissionLifecycle["shipmentStatus"];
};
const BLOCKING_MOVES = new Set<CommissionProductionCommand["type"]>([
  "start_production",
  "record_progress",
  "confirm_quality",
  "reveal_artwork",
  "complete_packaging",
  "dispatch",
  "complete_commission",
  "confirm_delivery",
]);

function stableJson(value: unknown) {
  return JSON.stringify(value);
}

function text(value: unknown, label: string, max = 2000) {
  if (
    typeof value !== "string" ||
    value.trim().length < 1 ||
    value.trim().length > max
  )
    throw new BadRequestException(`${label} معتبر نیست.`);
  return value.trim();
}

function ids(value: unknown) {
  if (value == null) return [] as string[];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    throw new BadRequestException("شناسه فایل‌ها معتبر نیست.");
  return [...new Set(value)];
}

@Injectable()
export class CommissionProductionService {
  private readonly logger = new Logger(CommissionProductionService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly identity: IdentityService,
    private readonly notices: NoticesService,
    @Optional()
    private readonly attachmentStorage?: CommissionAttachmentStorageService,
    @Optional()
    private readonly smsNotifications?: CommissionNotificationsService,
  ) {}

  async view(
    actor: Actor,
    commissionId: string,
  ): Promise<CommissionProductionView> {
    const row = await this.dataSource.getRepository(Commission).findOne({
      where: { id: commissionId },
    });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    this.assertReader(actor, row);
    return this.project(this.dataSource.manager, actor, row);
  }

  async queue(actor: Actor, bucket?: string) {
    this.assertStaffRead(actor);
    const rows = await this.dataSource.getRepository(Commission).find();
    const items = [];
    for (const row of rows) {
      if (!row.lifecycle) continue;
      const view = await this.project(this.dataSource.manager, actor, row);
      if (bucket && view.queueBucket !== bucket) continue;
      items.push({
        id: row.id,
        revision: view.revision,
        phase: view.phase,
        operationalStatus: view.operationalStatus,
        queueBucket: view.queueBucket,
      });
    }
    return { items };
  }

  async openAttachment(
    actor: Actor,
    commissionId: string,
    attachmentId: string,
  ) {
    const row = await this.dataSource.getRepository(Commission).findOne({
      where: { id: commissionId },
    });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    this.assertReader(actor, row);
    const attachment = await this.dataSource
      .getRepository(CommissionAttachment)
      .findOne({ where: { id: attachmentId, commissionId, status: "linked" } });
    if (
      !attachment ||
      (attachment.purpose !== "production_media" &&
        attachment.purpose !== "dispute_evidence")
    )
      throw new NotFoundException("فایل پیدا نشد.");
    const visibility =
      attachment.messageSnapshot &&
      typeof attachment.messageSnapshot === "object" &&
      !Array.isArray(attachment.messageSnapshot)
        ? (attachment.messageSnapshot as { visibility?: string }).visibility
        : "customer";
    if (visibility === "internal" && this.isOwner(actor, row))
      throw new NotFoundException("فایل پیدا نشد.");
    if (!this.attachmentStorage)
      throw new ConflictException("بازیابی فایل خصوصی آماده نیست.");
    const opened = await this.attachmentStorage.open(attachment.objectKey);
    return {
      body: opened.Body,
      mimeType: attachment.mimeType,
      fileName: attachment.fileName,
      mediaKind: attachment.mediaKind,
    };
  }

  async execute(
    actor: Actor,
    commissionId: string,
    request: CommissionProductionCommandRequest,
  ): Promise<ProductionCommandResult> {
    if (!actor.user)
      throw new ForbiddenException("برای این کار باید وارد شوید.");
    const command = request.command;
    const actorKey = this.identity.key(actor);
    const requestHash = createHash("sha256")
      .update(stableJson(command))
      .digest("hex");
    let notice: NoticePlan | null = null;
    let ownerKey = "";
    let artistId: string | null = null;
    const outcome = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT set_config('rad.commission_lifecycle_writer', 'v2', true)`,
      );
      const row = await manager.getRepository(Commission).findOne({
        where: { id: commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      const lifecycle = this.lifecycle(row);
      const receipts = manager.getRepository(CommissionCommandReceipt);
      const prior = await receipts.findOne({
        where: { commissionId, operationId: request.operationId },
      });
      if (prior) {
        if (prior.actorKey !== actorKey || prior.requestHash !== requestHash)
          throw new ConflictException(
            "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
          );
        return {
          result: prior.result as ProductionCommandResult,
          duplicate: true,
        };
      }
      if (request.expectedRevision !== lifecycle.revision)
        throw new ConflictException(
          "این سفارش تغییر کرده است. صفحه را تازه‌سازی و دوباره تلاش کنید.",
        );
      const state = await manager
        .getRepository(CommissionProductionState)
        .findOne({ where: { commissionId } });
      const cases = await manager
        .getRepository(CommissionCase)
        .find({ where: { commissionId } });
      const blocking = cases.filter(
        (item) => item.blocking && item.status !== "resolved",
      );
      if (BLOCKING_MOVES.has(command.type) && blocking.length)
        throw new ConflictException(
          "یک پرونده باز این مرحله را متوقف کرده است. گفت‌وگو و ثبت مدرک همچنان ممکن است.",
        );
      if (state?.feedbackHoldEventId && command.type === "record_progress")
        throw new ConflictException(
          "تولید تا پاسخ مشتری به درخواست تصمیم متوقف است.",
        );
      const next = {
        ...lifecycle,
        reconciliation: [...lifecycle.reconciliation],
      };
      notice = await this.apply(
        manager,
        actor,
        actorKey,
        row,
        next,
        state,
        command,
      );
      next.revision += 1;
      await manager
        .getRepository(Commission)
        .update({ id: commissionId }, { lifecycle: next });
      const result = {
        revision: next.revision,
        phase: next.phase,
        shipmentStatus: next.shipmentStatus,
      };
      await receipts.save(
        receipts.create({
          commissionId,
          operationId: request.operationId,
          actorKey,
          requestHash,
          command,
          result,
        }),
      );
      if (
        notice &&
        this.smsNotifications &&
        !(
          notice.kind === "commission_production_started" &&
          (next.depositStatus !== "verified" || next.blocked)
        )
      ) {
        const ownerUserId = row.ownerKey.startsWith("user:")
          ? row.ownerKey.slice(5)
          : null;
        const kind = notice.kind;
        const recipients = recipientsForNotice({
          kind,
          targets: notice,
          ownerUserId,
          artistId: next.assignedArtistId,
        }).map((recipient) =>
          kind === "commission_dispatched"
            ? {
                ...recipient,
                templateKey: dispatchTemplateKey({
                  methodId: state?.shipment?.methodId ?? null,
                  trackingNumber: state?.shipment?.trackingNumber ?? null,
                }),
              }
            : recipient,
        );
        await this.smsNotifications.persist(manager, {
          commissionId,
          eventType: kind,
          operationId: request.operationId,
          lifecycleRevision: next.revision,
          variables: {
            trackingCode: state?.shipment?.trackingNumber ?? "",
          },
          recipients,
        });
      }
      ownerKey = row.ownerKey;
      artistId = next.assignedArtistId;
      return { result, duplicate: false };
    });
    if (!outcome.duplicate && notice)
      await this.fanout(commissionId, ownerKey, artistId, notice);
    return outcome.result;
  }

  // Notification fan-out is intentionally outside the transaction.

  private async apply(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: CommissionProductionCommand,
  ): Promise<NoticePlan | null> {
    switch (command.type) {
      case "start_production":
        return this.start(manager, actor, actorKey, row, lifecycle);
      case "record_progress":
        return this.progress(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "respond_feedback":
        return this.respond(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "report_delay":
        return this.delay(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "propose_amendment":
        return this.propose(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "decide_amendment":
        return this.decide(manager, actor, actorKey, row, lifecycle, command);
      case "report_failure":
        return this.failure(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "open_case":
        return this.openCase(manager, actor, actorKey, row, lifecycle, command);
      case "manage_case":
        return this.manageCase(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "confirm_quality":
        return this.quality(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "reveal_artwork":
        return this.reveal(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "confirm_address":
        return this.address(manager, actor, row, lifecycle, state, command);
      case "complete_packaging":
        return this.packageArtwork(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "dispatch":
        return this.dispatch(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "confirm_delivery":
        return this.deliver(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "report_damage":
        return this.damage(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      case "complete_commission":
        return this.complete(manager, actor, row, lifecycle, state);
      case "submit_feedback":
        return this.feedback(
          manager,
          actor,
          actorKey,
          row,
          lifecycle,
          state,
          command,
        );
      default:
        throw new BadRequestException("دستور تولید شناخته نشد.");
    }
  }

  private async start(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    if (!lifecycle.assignedArtistId)
      throw new ConflictException("سفارش هنوز هنرمند مسئول ندارد.");
    if (lifecycle.phase !== "deposit" || lifecycle.blocked)
      throw new ConflictException("این سفارش برای شروع تولید آماده نیست.");
    const existing = await manager
      .getRepository(CommissionProductionState)
      .findOne({ where: { commissionId: row.id } });
    if (existing)
      throw new ConflictException("تولید این سفارش قبلاً شروع شده است.");
    const money = await this.money(manager, row, lifecycle);
    if (
      !money.summary.productionAllowed ||
      money.summary.requiresReconciliation
    )
      throw new ConflictException(
        "تولید فقط بعد از تأیید بیعانه در دفتر مالی و بدون مغایرت باز شروع می‌شود.",
      );
    await this.ensureTemplates(manager);
    const category = row.categoryId
      ? await manager
          .getRepository(Category)
          .findOne({ where: { id: row.categoryId } })
      : null;
    const templates = await manager
      .getRepository(CommissionProductionTemplate)
      .find();
    const chosen = chooseProductionTemplate(
      templates,
      category
        ? {
            id: category.id,
            slug: category.slug,
            name: `${category.name.fa} ${category.name.en}`,
          }
        : null,
    );
    const schedule = this.scheduleOf(row.payload);
    const startedAt = new Date();
    const original = schedule.productionDays
      ? new Date(startedAt.getTime() + schedule.productionDays * DAY_MS)
      : null;
    await manager.getRepository(CommissionProductionState).save(
      manager.getRepository(CommissionProductionState).create({
        commissionId: row.id,
        templateKey: chosen.key,
        categoryId: row.categoryId,
        stages: chosen.stages.map((stage) => ({
          ...stage,
          label: { ...stage.label },
        })),
        status: "in_progress",
        stageIndex: 0,
        completedStageIds: [],
        startedAt,
        startedBy: actorKey,
        artistId: lifecycle.assignedArtistId,
        acceptedQuoteRevision:
          lifecycle.acceptedQuoteRevision ?? money.agreement.quoteRevision,
        productionDays: schedule.productionDays,
        deliveryWindow: schedule.deliveryWindow,
        originalCompletionAt: original,
        currentCompletionAt: original,
        shippingAmountToman: schedule.shippingAmount,
        shippingTerms: schedule.shippingTerms,
        qc: null,
        feedbackHoldEventId: null,
        packagingStatus: "none",
        packaging: null,
        addressSnapshot: null,
        shipment: null,
        delivery: null,
        completedAt: null,
      }),
    );
    lifecycle.phase = "making";
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "production_started",
      "customer",
      {
        templateKey: chosen.key,
        stageIds: chosen.stages.map((stage) => stage.id),
        acceptedQuoteRevision: lifecycle.acceptedQuoteRevision,
        originalCompletionAt: original?.getTime() ?? null,
      },
    );
    return {
      kind: "commission_production_started",
      customer: true,
      artist: true,
    };
  }

  private async progress(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "record_progress" }>,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    const current = this.requireMaking(lifecycle, state);
    if (current.status !== "in_progress")
      throw new ConflictException("در این وضعیت نمی‌توان پیشرفت ثبت کرد.");
    const stage = current.stages[current.stageIndex];
    if (!stage || command.stageId !== stage.id)
      throw new ConflictException(
        "این مرحله با وضعیت فعلی تولید هم‌خوان نیست.",
      );
    const description = text(command.description, "شرح پیشرفت");
    const visibility =
      command.visibility === "internal" ? "internal" : "customer";
    if (command.blocking && visibility === "internal")
      throw new BadRequestException(
        "تصمیم متوقف‌کننده باید برای مشتری قابل دیدن باشد.",
      );
    const attachmentIds = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["production_media"],
      visibility,
      false,
    );
    const saved = await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "progress",
      visibility,
      {
        stageId: stage.id,
        description,
        attachmentIds,
        feedbackRequested: Boolean(command.feedbackRequested),
        blocking: Boolean(command.blocking),
      },
    );
    if (command.advance) {
      if (current.stageIndex >= current.stages.length - 1)
        throw new ConflictException("مرحله آخر با کنترل کیفیت بسته می‌شود.");
      current.completedStageIds = [...current.completedStageIds, stage.id];
      current.stageIndex += 1;
    }
    if (command.blocking) current.feedbackHoldEventId = saved.id;
    await manager.getRepository(CommissionProductionState).save(current);
    return {
      kind: command.feedbackRequested
        ? "commission_feedback_requested"
        : "commission_production_progress",
      customer: visibility === "customer",
      artist: true,
    };
  }

  private async respond(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "respond_feedback" }>,
  ): Promise<NoticePlan> {
    this.assertOwner(actor, row);
    if (!state) throw new ConflictException("تولید این سفارش شروع نشده است.");
    const decision = text(command.decision, "پاسخ");
    const source = await manager
      .getRepository(CommissionProductionEvent)
      .findOne({
        where: {
          id: command.progressEventId,
          commissionId: row.id,
          kind: "progress",
        },
      });
    if (!source || source.payload.feedbackRequested !== true)
      throw new NotFoundException("درخواست بازخورد پیدا نشد.");
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "feedback_response",
      "customer",
      {
        progressEventId: source.id,
        decision,
      },
    );
    if (state.feedbackHoldEventId === source.id)
      state.feedbackHoldEventId = null;
    await manager.getRepository(CommissionProductionState).save(state);
    return { kind: "commission_production_progress", artist: true };
  }

  private async delay(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "report_delay" }>,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    const current = this.requireMaking(lifecycle, state);
    if (!Number.isSafeInteger(command.proposedCompletionAt))
      throw new BadRequestException("تاریخ تکمیل پیشنهادی معتبر نیست.");
    const reason = text(command.reason, "دلیل تأخیر", 500);
    const explanation = text(command.explanation, "توضیح برای مشتری");
    const attachmentIds = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["production_media"],
      "customer",
      false,
    );
    const previous =
      current.currentCompletionAt?.getTime() ??
      current.originalCompletionAt?.getTime() ??
      null;
    current.currentCompletionAt = new Date(command.proposedCompletionAt);
    await manager.getRepository(CommissionProductionState).save(current);
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "delay",
      "customer",
      {
        stageId: current.stages[current.stageIndex]?.id ?? null,
        reason,
        explanation,
        previousCompletionAt: previous,
        proposedCompletionAt: command.proposedCompletionAt,
        originalCompletionAt: current.originalCompletionAt?.getTime() ?? null,
        attachmentIds,
      },
    );
    return {
      kind: "commission_delay_reported",
      customer: true,
      managers: true,
    };
  }

  private async propose(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<
      CommissionProductionCommand,
      { type: "propose_amendment" }
    >,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    if (!state || !["making", "balance"].includes(lifecycle.phase))
      throw new ConflictException(
        "تغییر توافق فقط در حین ساخت یا پس از رونمایی ثبت می‌شود.",
      );
    const money = await this.money(manager, row, lifecycle);
    const summary = text(command.summary, "شرح تغییر");
    const proposed = command.proposedTotalToman;
    if (proposed != null && (!Number.isSafeInteger(proposed) || proposed <= 0))
      throw new BadRequestException("مبلغ پیشنهادی معتبر نیست.");
    const amendments = manager.getRepository(CommissionAmendment);
    await amendments.update(
      { commissionId: row.id, status: "proposed" },
      { status: "superseded" },
    );
    const difference =
      proposed == null ? null : proposed - money.contractualTotal;
    await amendments.save(
      amendments.create({
        commissionId: row.id,
        status: "proposed",
        summary,
        specificationFields: command.specificationFields ?? null,
        originalTotalToman: money.agreement.totalToman,
        proposedTotalToman: proposed ?? null,
        differenceToman: difference,
        blocking: Boolean(command.blocking),
        authorKey: actorKey,
        decidedBy: null,
        decidedAt: null,
      }),
    );
    if (command.blocking && state.status === "in_progress") {
      state.status = "paused";
      await manager.getRepository(CommissionProductionState).save(state);
    }
    return { kind: "commission_change_proposed", customer: true };
  }

  private async decide(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    command: Extract<CommissionProductionCommand, { type: "decide_amendment" }>,
  ): Promise<NoticePlan> {
    this.assertOwner(actor, row);
    const amendments = manager.getRepository(CommissionAmendment);
    const amendment = await amendments.findOne({
      where: { id: command.amendmentId, commissionId: row.id },
    });
    if (!amendment) throw new NotFoundException("پیشنهاد تغییر پیدا نشد.");
    const latest = await amendments.findOne({
      where: { commissionId: row.id, status: "proposed" },
      order: { createdAt: "DESC" },
    });
    if (
      !latest ||
      latest.id !== amendment.id ||
      amendment.status !== "proposed"
    )
      throw new ConflictException("فقط آخرین پیشنهاد باز قابل تصمیم است.");
    amendment.status = command.decision === "accept" ? "accepted" : "rejected";
    amendment.decidedBy = actorKey;
    amendment.decidedAt = new Date();
    await amendments.save(amendment);
    if (
      command.decision === "accept" &&
      amendment.differenceToman &&
      amendment.proposedTotalToman
    ) {
      await manager.getRepository(CommissionFinancialEvent).save(
        manager.getRepository(CommissionFinancialEvent).create({
          commissionId: row.id,
          eventType: "adjustment",
          kind: "adjustment",
          amountToman: Math.abs(amendment.differenceToman),
          idempotencyKey: `amendment:${amendment.id}`,
          providerReference: null,
          attemptId: null,
          evidenceId: null,
          refundId: null,
          actorKey,
          reason: amendment.summary,
          details: {
            direction:
              amendment.differenceToman > 0
                ? "increase_outstanding"
                : "decrease_outstanding",
            amendmentId: amendment.id,
            originalTotalToman: amendment.originalTotalToman,
            proposedTotalToman: amendment.proposedTotalToman,
          },
        }),
      );
      const money = await this.money(manager, row, lifecycle);
      const netPaid =
        money.summary.verifiedDepositToman + money.summary.verifiedBalanceToman;
      if (
        netPaid > amendment.proposedTotalToman ||
        money.summary.requiresReconciliation
      ) {
        if (!lifecycle.reconciliation.includes("financial_amendment_overpaid"))
          lifecycle.reconciliation.push("financial_amendment_overpaid");
        lifecycle.blocked = true;
      }
    }
    const state = await manager
      .getRepository(CommissionProductionState)
      .findOne({ where: { commissionId: row.id } });
    if (state?.status === "paused") {
      const stillBlocking = await amendments.count({
        where: { commissionId: row.id, status: "proposed", blocking: true },
      });
      const openCases = await manager.getRepository(CommissionCase).count({
        where: {
          commissionId: row.id,
          blocking: true,
          status: Not("resolved"),
        },
      });
      if (!stillBlocking && !openCases && !lifecycle.blocked) {
        state.status = state.qc ? "qc_passed" : "in_progress";
        await manager.getRepository(CommissionProductionState).save(state);
      }
    }
    return { kind: "commission_change_decided", artist: true, finance: true };
  }

  private async failure(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "report_failure" }>,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    const current = this.requireMaking(lifecycle, state);
    const reason = text(command.reason, "دلیل");
    const resolution = text(command.proposedResolution, "راه حل پیشنهادی");
    const evidence = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["production_media"],
      "customer",
      false,
    );
    if (command.suspend !== false) current.status = "paused";
    if (
      command.revisedCompletionAt &&
      Number.isSafeInteger(command.revisedCompletionAt)
    )
      current.currentCompletionAt = new Date(command.revisedCompletionAt);
    await manager.getRepository(CommissionProductionState).save(current);
    const cases = manager.getRepository(CommissionCase);
    await cases.save(
      cases.create({
        commissionId: row.id,
        kind: command.remake ? "remake" : "failure",
        status: "open",
        blocking: true,
        reason,
        description: resolution,
        resolution: null,
        managerKey: null,
        authorKey: actorKey,
        evidence,
        damageReportId: null,
      }),
    );
    return {
      kind: command.remake
        ? "commission_remake_requested"
        : "commission_production_suspended",
      customer: true,
      managers: true,
    };
  }

  private async openCase(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    command: Extract<CommissionProductionCommand, { type: "open_case" }>,
  ): Promise<NoticePlan> {
    const managerActor = this.isManager(actor);
    if (!this.isOwner(actor, row) && !managerActor)
      throw new ForbiddenException("ثبت این پرونده برای شما مجاز نیست.");
    if (["declined", "cancelled"].includes(lifecycle.phase))
      throw new ConflictException(
        "برای سفارش بسته‌شده پرونده جدید باز نمی‌شود.",
      );
    const evidence = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["dispute_evidence", "production_media"],
      "customer",
      false,
    );
    const cases = manager.getRepository(CommissionCase);
    await cases.save(
      cases.create({
        commissionId: row.id,
        kind: command.kind,
        status: "open",
        blocking: true,
        reason: text(command.reason, "دلیل", 500),
        description: text(command.description, "شرح"),
        resolution: null,
        managerKey: managerActor ? actorKey : null,
        authorKey: actorKey,
        evidence,
        damageReportId: null,
      }),
    );
    return {
      kind: "commission_dispute_updated",
      customer: true,
      artist: true,
      managers: true,
    };
  }

  private async manageCase(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "manage_case" }>,
  ): Promise<NoticePlan> {
    if (!this.isManager(actor))
      throw new ForbiddenException("رسیدگی به پرونده فقط برای مسئول مجاز است.");
    const item = await manager.getRepository(CommissionCase).findOne({
      where: { id: command.caseId, commissionId: row.id },
    });
    if (!item) throw new NotFoundException("پرونده پیدا نشد.");
    const note = text(command.note, "یادداشت رسیدگی");
    if (command.action === "request_info") item.status = "info_requested";
    if (command.action === "resolve") {
      item.status = "resolved";
      item.blocking = false;
      item.resolution = note;
    }
    if (command.action === "pause") {
      if (!state) throw new ConflictException("تولید شروع نشده است.");
      state.status = "paused";
      await manager.getRepository(CommissionProductionState).save(state);
    }
    if (command.action === "resume") {
      if (!state) throw new ConflictException("تولید شروع نشده است.");
      const others = await manager.getRepository(CommissionCase).count({
        where: {
          commissionId: row.id,
          blocking: true,
          status: Not("resolved"),
          id: Not(item.id),
        },
      });
      if (others)
        throw new ConflictException(
          "پرونده باز دیگری هنوز تولید را متوقف کرده است.",
        );
      item.status = "resolved";
      item.blocking = false;
      item.resolution = note;
      state.status = state.qc ? "qc_passed" : "in_progress";
      await manager.getRepository(CommissionProductionState).save(state);
    }
    if (command.action === "remake") {
      if (!state) throw new ConflictException("تولید شروع نشده است.");
      item.status = "resolved";
      item.blocking = false;
      item.resolution = note;
      state.status = "in_progress";
      state.stageIndex = 0;
      state.completedStageIds = [];
      state.qc = null;
      state.feedbackHoldEventId = null;
      lifecycle.phase = "making";
      await manager.getRepository(CommissionProductionState).save(state);
    }
    item.managerKey = actorKey;
    await manager.getRepository(CommissionCase).save(item);
    void lifecycle;
    return {
      kind:
        command.action === "remake"
          ? "commission_remake_requested"
          : "commission_dispute_updated",
      customer: true,
      artist: true,
    };
  }

  private async quality(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "confirm_quality" }>,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    const current = this.requireMaking(lifecycle, state);
    if (current.status !== "in_progress")
      throw new ConflictException("کنترل کیفیت در این وضعیت ثبت نمی‌شود.");
    if (current.stageIndex !== current.stages.length - 1)
      throw new ConflictException("مراحل قبلی تولید کامل نشده‌اند.");
    const previous = current.stages.slice(0, -1).map((stage) => stage.id);
    if (previous.some((id) => !current.completedStageIds.includes(id)))
      throw new ConflictException("مراحل قبلی تولید کامل نشده‌اند.");
    if (command.matchesSpecification !== true)
      throw new ConflictException("اثر باید با توافق تأییدشده هم‌خوان باشد.");
    const notes = text(command.notes, "یادداشت کنترل کیفیت");
    const attachmentIds = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["production_media"],
      "customer",
      true,
    );
    const last = current.stages[current.stageIndex]!;
    current.completedStageIds = [...current.completedStageIds, last.id];
    current.qc = {
      notes,
      matchesSpecification: true,
      attachmentIds,
      at: Date.now(),
    };
    current.status = "qc_passed";
    await manager.getRepository(CommissionProductionState).save(current);
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "quality_control",
      "customer",
      {
        notes,
        attachmentIds,
      },
    );
    return { kind: "commission_artwork_ready", customer: true };
  }

  private async reveal(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "reveal_artwork" }>,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    if (!state || state.status !== "qc_passed" || lifecycle.phase !== "making")
      throw new ConflictException(
        "رونمایی فقط بعد از کنترل کیفیت و تکمیل مراحل مجاز است.",
      );
    const description = text(command.description, "شرح اثر نهایی");
    const attachmentIds = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["production_media"],
      "customer",
      true,
    );
    const prior = await manager.getRepository(CommissionProductionEvent).count({
      where: { commissionId: row.id, kind: "reveal" },
    });
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "reveal",
      "customer",
      {
        version: prior + 1,
        description,
        attachmentIds,
        measurements: command.measurements?.trim() || null,
        care: command.care?.trim() || null,
        differences: command.differences?.trim() || null,
      },
    );
    state.status = "revealed";
    await manager.getRepository(CommissionProductionState).save(state);
    lifecycle.phase = "balance";
    return {
      kind: "commission_artwork_revealed",
      customer: true,
      finance: true,
    };
  }

  private async address(
    manager: EntityManager,
    actor: Actor,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "confirm_address" }>,
  ): Promise<NoticePlan | null> {
    this.assertOwner(actor, row);
    if (!state || !["balance", "fulfillment"].includes(lifecycle.phase))
      throw new ConflictException("نشانی پس از آماده شدن اثر تأیید می‌شود.");
    if (state.shipment)
      throw new ConflictException(
        "پس از ارسال نمی‌توان نشانی محموله را تغییر داد.",
      );
    const saved = await manager.getRepository(CustomerAddress).findOne({
      where: { id: command.addressId, userId: actor.user!.id },
    });
    if (!saved) throw new NotFoundException("این نشانی در حساب شما نیست.");
    const instructions = command.instructions?.trim() || null;
    if (instructions && instructions.length > 500)
      throw new BadRequestException("توضیح ارسال طولانی است.");
    state.addressSnapshot = {
      addressId: saved.id,
      recipientName: saved.recipientName,
      phone: saved.phone,
      provinceId: saved.provinceId,
      cityId: saved.cityId,
      provinceLabel: saved.provinceLabel,
      cityLabel: saved.cityLabel,
      address: saved.address,
      postalCode: saved.postalCode,
      instructions,
      confirmedAt: Date.now(),
    };
    await manager.getRepository(CommissionProductionState).save(state);
    return null;
  }

  private async packageArtwork(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<
      CommissionProductionCommand,
      { type: "complete_packaging" }
    >,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    if (!state || state.status !== "revealed" || lifecycle.phase !== "balance")
      throw new ConflictException("بسته‌بندی بعد از رونمایی اثر انجام می‌شود.");
    if (!state.addressSnapshot)
      throw new ConflictException("نشانی تحویل هنوز تأیید نشده است.");
    await this.assertShippable(manager, row, lifecycle);
    if (state.packagingStatus === "completed")
      throw new ConflictException("بسته‌بندی قبلاً ثبت شده است.");
    const attachmentIds = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["production_media"],
      "customer",
      false,
    );
    state.packagingStatus = "completed";
    state.packaging = {
      notes: command.notes?.trim() || null,
      weightGrams:
        command.weightGrams == null
          ? null
          : Number.isSafeInteger(command.weightGrams) && command.weightGrams > 0
            ? command.weightGrams
            : (() => {
                throw new BadRequestException("وزن بسته معتبر نیست.");
              })(),
      dimensions: command.dimensions?.trim() || null,
      attachmentIds,
      at: Date.now(),
    };
    await manager.getRepository(CommissionProductionState).save(state);
    lifecycle.phase = "fulfillment";
    lifecycle.shipmentStatus = "ready";
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "packaging",
      "customer",
      {
        notes: state.packaging.notes,
        attachmentIds,
      },
    );
    return { kind: "commission_packaging_completed", customer: true };
  }

  private async dispatch(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "dispatch" }>,
  ): Promise<NoticePlan> {
    this.assertMaker(actor, row);
    if (
      !state ||
      lifecycle.phase !== "fulfillment" ||
      lifecycle.shipmentStatus !== "ready" ||
      state.packagingStatus !== "completed" ||
      !state.addressSnapshot
    )
      throw new ConflictException(
        "ارسال پیش از بسته‌بندی و تأیید نشانی مجاز نیست.",
      );
    if (state.shipment)
      throw new ConflictException("این سفارش قبلاً ارسال شده است.");
    await this.assertShippable(manager, row, lifecycle);
    const rule = SHIPPING_METHOD_RULES[command.methodId];
    if (!rule) throw new BadRequestException("روش ارسال پشتیبانی نمی‌شود.");
    let trackingNumber: string | null = null;
    if (rule.trackingRequired) {
      trackingNumber = normalizeShipmentTracking(command.trackingNumber ?? "");
      if (!trackingNumber)
        throw new BadRequestException(
          "شماره رهگیری این روش ارسال الزامی و باید معتبر باشد.",
        );
      if (!text(command.carrierName, "نام حامل", 80))
        throw new BadRequestException("نام حامل الزامی است.");
    } else if (command.trackingNumber?.trim()) {
      trackingNumber = normalizeShipmentTracking(command.trackingNumber);
      if (!trackingNumber)
        throw new BadRequestException("شماره رهگیری معتبر نیست.");
    }
    let trackingUrl: string | null = null;
    if (command.trackingUrl?.trim()) {
      trackingUrl = supportedTrackingUrl(command.trackingUrl);
      if (!trackingUrl)
        throw new BadRequestException("نشانی رهگیری معتبر نیست.");
    }
    const reference = `ship_${row.id}_${lifecycle.revision + 1}`;
    state.shipment = {
      methodId: command.methodId,
      carrierName: command.carrierName?.trim() || null,
      trackingNumber,
      trackingUrl,
      reference,
      actorKey,
      dispatchedAt: Date.now(),
    };
    await manager.getRepository(CommissionProductionState).save(state);
    lifecycle.shipmentStatus = "dispatched";
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "dispatch",
      "customer",
      state.shipment,
    );
    return { kind: "commission_dispatched", customer: true, artist: true };
  }

  private async deliver(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "confirm_delivery" }>,
  ): Promise<NoticePlan> {
    if (!state?.shipment || lifecycle.shipmentStatus !== "dispatched")
      throw new ConflictException("تحویل فقط بعد از ارسال ثبت می‌شود.");
    if (state.delivery) throw new ConflictException("تحویل قبلاً ثبت شده است.");
    if (command.mode === "customer") {
      this.assertOwner(actor, row);
    } else {
      if (!this.isManager(actor))
        throw new ForbiddenException(
          "تأیید تحویل توسط مسئول فقط برای مدیر مجاز است.",
        );
      if (!text(command.note, "دلیل تأیید تحویل"))
        throw new BadRequestException("دلیل تأیید تحویل الزامی است.");
    }
    const attachmentIds = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["dispute_evidence", "production_media"],
      "customer",
      command.mode === "manager",
    );
    state.delivery = {
      mode: command.mode,
      note: command.note?.trim() || null,
      attachmentIds,
      actorKey,
      confirmedAt: Date.now(),
    };
    await manager.getRepository(CommissionProductionState).save(state);
    lifecycle.shipmentStatus = "delivered";
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "delivery",
      "customer",
      state.delivery,
    );
    return {
      kind: "commission_delivery_confirmed",
      customer: true,
      artist: true,
    };
  }

  private async damage(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "report_damage" }>,
  ): Promise<NoticePlan> {
    this.assertOwner(actor, row);
    if (
      !state?.shipment ||
      !["dispatched", "delivered"].includes(lifecycle.shipmentStatus)
    )
      throw new ConflictException("گزارش آسیب بعد از ارسال ثبت می‌شود.");
    const description = text(command.description, "شرح آسیب");
    const evidence = await this.linkMedia(
      manager,
      row.id,
      ids(command.attachmentIds),
      ["dispute_evidence", "production_media"],
      "customer",
      true,
    );
    const reportId = newDbId();
    const photo = (id: string) =>
      `/backend/commissions/${encodeURIComponent(row.id)}/production-attachments/${encodeURIComponent(id)}`;
    await manager.getRepository(DamageReport).save(
      manager.getRepository(DamageReport).create({
        id: reportId,
        orderId: null,
        commissionId: row.id,
        ownerKey: row.ownerKey,
        userId: actor.user?.id ?? null,
        packagingPhoto: photo(evidence[0]!),
        damagePhoto: photo(evidence[1] ?? evidence[0]!),
        body: description,
        status: "submitted",
        resolution: null,
        note: null,
        late: false,
        reviewedAt: null,
        reviewedBy: null,
      }),
    );
    const cases = manager.getRepository(CommissionCase);
    await cases.save(
      cases.create({
        commissionId: row.id,
        kind: "damage",
        status: "open",
        blocking: true,
        reason: "damage",
        description,
        resolution: null,
        managerKey: null,
        authorKey: actorKey,
        evidence,
        damageReportId: reportId,
      }),
    );
    return {
      kind: "commission_damage_reported",
      customer: true,
      managers: true,
    };
  }

  private async complete(
    manager: EntityManager,
    actor: Actor,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
  ): Promise<NoticePlan> {
    if (!this.isManager(actor))
      throw new ForbiddenException("تکمیل سفارش فقط برای مسئول مجاز است.");
    if (lifecycle.phase === "delivered")
      throw new ConflictException("این سفارش قبلاً تکمیل شده است.");
    if (
      !state?.delivery ||
      lifecycle.phase !== "fulfillment" ||
      lifecycle.shipmentStatus !== "delivered"
    )
      throw new ConflictException(
        "تکمیل فقط بعد از تأیید مستقل تحویل مجاز است.",
      );
    const money = await this.money(manager, row, lifecycle);
    if (
      !money.summary.fullySettled ||
      money.summary.requiresReconciliation ||
      lifecycle.blocked
    )
      throw new ConflictException(
        "تسویه مالی هنوز برای تکمیل سفارش کافی نیست.",
      );
    const blocking = await manager.getRepository(CommissionCase).count({
      where: { commissionId: row.id, blocking: true, status: Not("resolved") },
    });
    if (blocking)
      throw new ConflictException("پرونده باز مانع تکمیل سفارش است.");
    state.completedAt = new Date();
    await manager.getRepository(CommissionProductionState).save(state);
    lifecycle.phase = "delivered";
    return { kind: "commission_completed", customer: true, artist: true };
  }

  private async feedback(
    manager: EntityManager,
    actor: Actor,
    actorKey: string,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    command: Extract<CommissionProductionCommand, { type: "submit_feedback" }>,
  ): Promise<NoticePlan | null> {
    this.assertOwner(actor, row);
    if (!state?.delivery && lifecycle.phase !== "delivered")
      throw new ConflictException("بازخورد بعد از تحویل ثبت می‌شود.");
    if (
      !Number.isSafeInteger(command.rating) ||
      command.rating < 1 ||
      command.rating > 5
    )
      throw new BadRequestException("امتیاز معتبر نیست.");
    const comment = text(command.comment, "متن بازخورد");
    const existing = await manager
      .getRepository(CommissionProductionEvent)
      .findOne({
        where: { commissionId: row.id, kind: "feedback" },
      });
    if (existing) {
      if (
        existing.payload.rating === command.rating &&
        existing.payload.comment === comment
      )
        return null;
      throw new ConflictException("بازخورد این سفارش قبلاً ثبت شده است.");
    }
    await this.event(
      manager,
      row.id,
      actorKey,
      lifecycle.revision + 1,
      "feedback",
      "customer",
      {
        rating: command.rating,
        comment,
      },
    );
    return null;
  }

  private async assertShippable(
    manager: EntityManager,
    row: Commission,
    lifecycle: CommissionLifecycle,
  ) {
    const money = await this.money(manager, row, lifecycle);
    if (
      !money.summary.shippingAllowed ||
      money.summary.requiresReconciliation ||
      lifecycle.blocked
    )
      throw new ConflictException(
        "ارسال فقط بعد از تسویه تأییدشده و بدون مغایرت مالی مجاز است.",
      );
    const pendingReceipts = await manager
      .getRepository(CommissionPaymentEvidence)
      .count({
        where: { commissionId: row.id, status: "pending_review" },
      });
    const pendingAttempts = await manager
      .getRepository(CommissionPaymentAttempt)
      .count({
        where: {
          commissionId: row.id,
          status: In([
            "under_review",
            "requires_reconciliation",
            "verification_pending",
          ]),
        },
      });
    if (pendingReceipts || pendingAttempts)
      throw new ConflictException(
        "رسید یا پرداخت در انتظار بررسی است و ارسال مجاز نیست.",
      );
  }

  private async money(
    manager: EntityManager,
    row: Commission,
    lifecycle: CommissionLifecycle,
  ) {
    const agreement = acceptedCommissionAgreement(
      row.payload,
      lifecycle.acceptedQuoteRevision ?? undefined,
    );
    const events = await manager.getRepository(CommissionFinancialEvent).find({
      where: { commissionId: row.id },
    });
    const entries = events.map((event) => ({
      eventType: event.eventType,
      kind: event.kind,
      amountToman: event.amountToman,
      details: event.details,
    }));
    const summary = calculateCommissionFinancialSummary(
      agreement,
      entries,
      lifecycle.blocked,
    );
    const adjustment = entries.reduce((total, event) => {
      if (event.eventType !== "adjustment") return total;
      return (
        total +
        (event.details?.direction === "increase_outstanding"
          ? event.amountToman
          : -event.amountToman)
      );
    }, 0);
    return {
      agreement,
      summary,
      contractualTotal: agreement.totalToman + adjustment,
    };
  }

  private scheduleOf(payload: unknown) {
    const quote =
      payload && typeof payload === "object"
        ? ((
            payload as {
              approvedSnapshot?: { quote?: Record<string, unknown> };
            }
          ).approvedSnapshot?.quote ?? {})
        : {};
    const productionDays =
      Number.isSafeInteger(quote.productionDays) &&
      Number(quote.productionDays) > 0
        ? Number(quote.productionDays)
        : null;
    const rawWindow = quote.deliveryWindow ?? quote.completionWindow;
    const deliveryWindow =
      typeof rawWindow === "string"
        ? rawWindow
        : rawWindow && typeof rawWindow === "object"
          ? String(
              (rawWindow as { fa?: string; en?: string }).fa ||
                (rawWindow as { en?: string }).en ||
                "",
            ) || null
          : null;
    const shippingRaw = quote.shippingAmount ?? quote.shippingAmountToman;
    const shippingAmount = Number.isSafeInteger(shippingRaw)
      ? Number(shippingRaw)
      : null;
    const shippingTerms =
      typeof quote.shippingTerms === "string" ? quote.shippingTerms : null;
    return { productionDays, deliveryWindow, shippingAmount, shippingTerms };
  }

  private async ensureTemplates(manager: EntityManager) {
    const repo = manager.getRepository(CommissionProductionTemplate);
    if ((await repo.count()) > 0) return;
    await repo.save([
      repo.create({
        key: "default",
        name: "General production",
        categoryId: null,
        stages: DEFAULT_PRODUCTION_STAGES,
        active: true,
      }),
      repo.create({
        key: "ceramic",
        name: "Ceramic production",
        categoryId: null,
        stages: CERAMIC_PRODUCTION_STAGES,
        active: true,
      }),
    ]);
  }

  private async linkMedia(
    manager: EntityManager,
    commissionId: string,
    attachmentIds: string[],
    purposes: Array<CommissionAttachment["purpose"]>,
    visibility: "customer" | "internal",
    requireImage: boolean,
  ) {
    if (requireImage && attachmentIds.length === 0)
      throw new BadRequestException("حداقل یک تصویر واقعی از اثر لازم است.");
    if (attachmentIds.length === 0) return [];
    const rows = await manager.getRepository(CommissionAttachment).find({
      where: { id: In(attachmentIds), commissionId },
    });
    if (rows.length !== attachmentIds.length)
      throw new BadRequestException("فایل پیوست متعلق به این سفارش نیست.");
    for (const row of rows) {
      if (!purposes.includes(row.purpose))
        throw new BadRequestException("نوع فایل برای این مرحله مجاز نیست.");
      if (row.status !== "ready" && row.status !== "linked")
        throw new ConflictException("فایل هنوز آماده استفاده نیست.");
    }
    if (requireImage && !rows.some((row) => row.mediaKind === "image"))
      throw new BadRequestException("حداقل یک تصویر واقعی از اثر لازم است.");
    await manager
      .getRepository(CommissionAttachment)
      .update(
        { id: In(attachmentIds) },
        { status: "linked", messageSnapshot: { visibility } },
      );
    return attachmentIds;
  }

  private async event(
    manager: EntityManager,
    commissionId: string,
    authorKey: string,
    lifecycleRevision: number,
    kind: string,
    visibility: "customer" | "internal",
    payload: Record<string, unknown>,
  ) {
    const repo = manager.getRepository(CommissionProductionEvent);
    return repo.save(
      repo.create({
        commissionId,
        kind,
        authorKey,
        visibility,
        payload,
        lifecycleRevision,
      }),
    );
  }

  private requireMaking(
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
  ) {
    if (!state || lifecycle.phase !== "making")
      throw new ConflictException("تولید این سفارش شروع نشده است.");
    return state;
  }

  private async project(
    manager: EntityManager,
    actor: Actor,
    row: Commission,
  ): Promise<CommissionProductionView> {
    const lifecycle = row.lifecycle ?? this.lifecycle(row);
    const state = await manager
      .getRepository(CommissionProductionState)
      .findOne({ where: { commissionId: row.id } });
    const events = await manager.getRepository(CommissionProductionEvent).find({
      where: { commissionId: row.id },
      order: { createdAt: "ASC" },
    });
    const amendments = await manager.getRepository(CommissionAmendment).find({
      where: { commissionId: row.id },
      order: { createdAt: "ASC" },
    });
    const cases = await manager.getRepository(CommissionCase).find({
      where: { commissionId: row.id },
      order: { createdAt: "ASC" },
    });
    let summary = null;
    if (lifecycle.acceptedQuoteRevision) {
      try {
        summary = (await this.money(manager, row, lifecycle)).summary;
      } catch {
        summary = null;
      }
    }
    const customer = this.isOwner(actor, row);
    const visibleEvents = events.filter(
      (event) => !customer || event.visibility === "customer",
    );
    const blocking = cases.filter(
      (item) => item.blocking && item.status !== "resolved",
    );
    const delayed = events.some((event) => event.kind === "delay");
    const bucket = productionQueueBucket({
      phase: lifecycle.phase,
      shipmentStatus: lifecycle.shipmentStatus,
      productionStatus: state?.status ?? null,
      productionAllowed: Boolean(summary?.productionAllowed),
      fullySettled: Boolean(summary?.fullySettled),
      addressConfirmed: Boolean(state?.addressSnapshot),
      packagingCompleted: state?.packagingStatus === "completed",
      deliveryConfirmed: Boolean(state?.delivery),
      delayed,
      customerDecision: amendments.some((item) => item.status === "proposed"),
      blockingKinds: blocking.map((item) => item.kind),
    });
    const completedCount = state?.completedStageIds.length ?? 0;
    const stages = (state?.stages ?? []).map((stage, index) => ({
      ...stage,
      state: state
        ? state.completedStageIds.includes(stage.id)
          ? ("completed" as const)
          : index === state.stageIndex &&
              ["in_progress", "paused"].includes(state.status)
            ? ("current" as const)
            : ("upcoming" as const)
        : ("upcoming" as const),
    }));
    const url = (attachmentId: string) =>
      `/backend/commissions/${encodeURIComponent(row.id)}/production-attachments/${encodeURIComponent(attachmentId)}`;
    const feedback = events.find((event) => event.kind === "feedback");
    const actions = this.actions(
      actor,
      row,
      lifecycle,
      state,
      amendments,
      blocking,
    );
    const outstanding: string[] = [];
    if (amendments.some((item) => item.status === "proposed"))
      outstanding.push("decide_amendment");
    if (state?.feedbackHoldEventId) outstanding.push("respond_feedback");
    if (
      lifecycle.phase === "balance" &&
      summary &&
      summary.outstandingToman > 0
    )
      outstanding.push("pay_balance");
    if (
      state?.status === "revealed" &&
      !state.addressSnapshot &&
      summary?.fullySettled
    )
      outstanding.push("confirm_address");
    if (lifecycle.shipmentStatus === "dispatched" && !state?.delivery)
      outstanding.push("confirm_delivery");
    return {
      commissionId: row.id,
      revision: lifecycle.revision,
      phase: lifecycle.phase,
      shipmentStatus: lifecycle.shipmentStatus,
      operationalStatus: bucket,
      queueBucket: bucket,
      productionAllowed: Boolean(summary?.productionAllowed),
      shippingAllowed: Boolean(summary?.shippingAllowed),
      fullySettled: Boolean(summary?.fullySettled),
      outstandingToman: summary?.outstandingToman ?? null,
      totalToman: summary?.totalToman ?? null,
      verifiedPaymentsToman: summary
        ? summary.verifiedDepositToman + summary.verifiedBalanceToman
        : null,
      stages,
      milestone: milestoneShare(completedCount, stages.length),
      templateKey: state?.templateKey ?? null,
      estimatedCompletionAt: state?.currentCompletionAt?.getTime() ?? null,
      originalEstimatedCompletionAt:
        state?.originalCompletionAt?.getTime() ?? null,
      deliveryWindow: state?.deliveryWindow ?? null,
      shippingTerms: state?.shippingTerms ?? null,
      shippingAmountToman: state?.shippingAmountToman ?? null,
      updates: visibleEvents
        .filter((event) => event.kind === "progress")
        .map((event) => ({
          id: event.id,
          stageId:
            typeof event.payload.stageId === "string"
              ? event.payload.stageId
              : null,
          description: String(event.payload.description ?? ""),
          visibility: event.visibility,
          authorKey: event.authorKey,
          createdAt: event.createdAt.getTime(),
          attachmentIds: (event.payload.attachmentIds as string[]) ?? [],
          attachmentUrls: ((event.payload.attachmentIds as string[]) ?? []).map(
            url,
          ),
          feedbackRequested: Boolean(event.payload.feedbackRequested),
          blocking: Boolean(event.payload.blocking),
        })),
      scheduleRevisions: events
        .filter((event) => event.kind === "delay")
        .map((event) => ({
          id: event.id,
          previousCompletionAt:
            typeof event.payload.previousCompletionAt === "number"
              ? event.payload.previousCompletionAt
              : null,
          proposedCompletionAt: Number(event.payload.proposedCompletionAt),
          reason: String(event.payload.reason ?? ""),
          explanation: String(event.payload.explanation ?? ""),
          createdAt: event.createdAt.getTime(),
        })),
      amendments: amendments.map((item) => ({
        id: item.id,
        status: item.status,
        summary: item.summary,
        specificationFields: item.specificationFields,
        originalTotalToman: item.originalTotalToman,
        proposedTotalToman: item.proposedTotalToman,
        differenceToman: item.differenceToman,
        blocking: item.blocking,
        createdAt: item.createdAt.getTime(),
        decidedAt: item.decidedAt?.getTime() ?? null,
      })),
      cases: cases.map((item) => ({
        id: item.id,
        kind: item.kind,
        status: item.status,
        blocking: item.blocking,
        reason: item.reason,
        description: item.description,
        resolution: item.resolution,
        createdAt: item.createdAt.getTime(),
      })),
      reveals: events
        .filter((event) => event.kind === "reveal")
        .map((event) => ({
          id: event.id,
          version: Number(event.payload.version ?? 1),
          description: String(event.payload.description ?? ""),
          attachmentIds: (event.payload.attachmentIds as string[]) ?? [],
          attachmentUrls: ((event.payload.attachmentIds as string[]) ?? []).map(
            url,
          ),
          measurements:
            typeof event.payload.measurements === "string"
              ? event.payload.measurements
              : null,
          care:
            typeof event.payload.care === "string" ? event.payload.care : null,
          differences:
            typeof event.payload.differences === "string"
              ? event.payload.differences
              : null,
          createdAt: event.createdAt.getTime(),
        })),
      qualityControl: {
        confirmed: Boolean(state?.qc),
        notes: state?.qc?.notes ?? null,
        matchesSpecification: state?.qc?.matchesSpecification ?? null,
      },
      address: state?.addressSnapshot
        ? {
            recipientName: state.addressSnapshot.recipientName,
            phone: state.addressSnapshot.phone,
            provinceLabel: state.addressSnapshot.provinceLabel,
            cityLabel: state.addressSnapshot.cityLabel,
            address: state.addressSnapshot.address,
            postalCode: state.addressSnapshot.postalCode,
            instructions: state.addressSnapshot.instructions,
            confirmedAt: state.addressSnapshot.confirmedAt,
          }
        : null,
      packaging: {
        status: state?.packagingStatus ?? "none",
        notes: state?.packaging?.notes ?? null,
        weightGrams: state?.packaging?.weightGrams ?? null,
        dimensions: state?.packaging?.dimensions ?? null,
        attachmentUrls: (state?.packaging?.attachmentIds ?? []).map(url),
      },
      shipment: {
        dispatchedAt: state?.shipment?.dispatchedAt ?? null,
        methodId: state?.shipment?.methodId ?? null,
        carrierName: state?.shipment?.carrierName ?? null,
        trackingNumber: state?.shipment?.trackingNumber ?? null,
        trackingUrl: state?.shipment?.trackingUrl ?? null,
        reference: state?.shipment?.reference ?? null,
      },
      delivery: {
        confirmedAt: state?.delivery?.confirmedAt ?? null,
        mode: state?.delivery?.mode ?? null,
        note: state?.delivery?.note ?? null,
      },
      feedback:
        feedback && typeof feedback.payload.rating === "number"
          ? {
              rating: feedback.payload.rating,
              comment: String(feedback.payload.comment ?? ""),
            }
          : null,
      actions,
      outstandingCustomerActions: outstanding,
      blocking: blocking.length > 0 || Boolean(state?.feedbackHoldEventId),
    };
  }

  private actions(
    actor: Actor,
    row: Commission,
    lifecycle: CommissionLifecycle,
    state: CommissionProductionState | null,
    amendments: CommissionAmendment[],
    blocking: CommissionCase[],
  ): CommissionProductionCommand["type"][] {
    const maker = this.isMaker(actor, row);
    const owner = this.isOwner(actor, row);
    const manager = this.isManager(actor);
    const blocked = blocking.length > 0;
    const actions: CommissionProductionCommand["type"][] = [];
    if (maker && lifecycle.phase === "deposit" && !state)
      actions.push("start_production");
    if (
      maker &&
      state?.status === "in_progress" &&
      lifecycle.phase === "making" &&
      !blocked &&
      !state.feedbackHoldEventId
    )
      actions.push("record_progress");
    if (owner && state?.feedbackHoldEventId) actions.push("respond_feedback");
    if (maker && lifecycle.phase === "making" && state)
      actions.push("report_delay", "propose_amendment", "report_failure");
    if (owner && amendments.some((item) => item.status === "proposed"))
      actions.push("decide_amendment");
    if (
      (owner || manager) &&
      !["declined", "cancelled", "delivered"].includes(lifecycle.phase)
    )
      actions.push("open_case");
    if (manager) actions.push("manage_case");
    if (maker && state?.status === "in_progress" && !blocked)
      actions.push("confirm_quality");
    if (maker && state?.status === "qc_passed" && !blocked)
      actions.push("reveal_artwork");
    if (
      owner &&
      state &&
      ["balance", "fulfillment"].includes(lifecycle.phase) &&
      !state.shipment
    )
      actions.push("confirm_address");
    if (
      maker &&
      state?.status === "revealed" &&
      lifecycle.phase === "balance" &&
      state.addressSnapshot &&
      !blocked
    )
      actions.push("complete_packaging");
    if (
      maker &&
      lifecycle.shipmentStatus === "ready" &&
      !state?.shipment &&
      !blocked
    )
      actions.push("dispatch");
    if (
      owner &&
      lifecycle.shipmentStatus === "dispatched" &&
      !state?.delivery &&
      !blocked
    )
      actions.push("confirm_delivery");
    if (
      manager &&
      lifecycle.shipmentStatus === "dispatched" &&
      !state?.delivery
    )
      actions.push("confirm_delivery");
    if (
      owner &&
      state?.shipment &&
      ["dispatched", "delivered"].includes(lifecycle.shipmentStatus)
    )
      actions.push("report_damage");
    if (
      manager &&
      lifecycle.shipmentStatus === "delivered" &&
      lifecycle.phase === "fulfillment" &&
      !blocked
    )
      actions.push("complete_commission");
    if (owner && (state?.delivery || lifecycle.phase === "delivered"))
      actions.push("submit_feedback");
    return actions;
  }

  private async fanout(
    commissionId: string,
    ownerKey: string,
    artistId: string | null,
    plan: NoticePlan,
  ) {
    try {
      await this.notices.createCommissionFinancialEvent(
        commissionId,
        ownerKey,
        artistId,
        plan.kind,
        { customer: plan.customer, artist: plan.artist, finance: plan.finance },
      );
      if (plan.managers) {
        const users = await this.dataSource.getRepository(User).find({
          where: { role: "admin", status: "active" },
          select: { id: true, adminRole: true },
        });
        await Promise.all(
          users
            .filter((user) =>
              canAdmin(user.adminRole ?? undefined, "commission.write"),
            )
            .map((user) =>
              this.notices.createForOwner(
                `user:${user.id}`,
                plan.kind,
                commissionId,
              ),
            ),
        );
      }
    } catch (error) {
      this.logger.warn(
        `Commission production notice failed: ${commissionId} (${error instanceof Error ? error.name : "unknown"})`,
      );
    }
  }

  private lifecycle(row: Commission): CommissionLifecycle {
    if (!row.lifecycle)
      throw new ConflictException("وضعیت سفارش هنوز برای تولید آماده نیست.");
    return row.lifecycle;
  }

  private isOwner(actor: Actor, row: Commission) {
    return Boolean(
      actor.user &&
      actor.user.role === "customer" &&
      row.ownerKey === this.identity.key(actor),
    );
  }

  private isAssigned(actor: Actor, row: Commission) {
    return Boolean(
      actor.user?.role === "artist" &&
      row.lifecycle?.assignedArtistId === actor.user.id,
    );
  }

  private isManager(actor: Actor) {
    return Boolean(
      actor.user?.role === "admin" &&
      canAdmin(actor.user.adminRole ?? undefined, "commission.write"),
    );
  }

  private isMaker(actor: Actor, row: Commission) {
    return this.isAssigned(actor, row) || this.isManager(actor);
  }

  private assertMaker(actor: Actor, row: Commission) {
    if (!this.isMaker(actor, row))
      throw new ForbiddenException("شروع یا ادامه تولید برای شما مجاز نیست.");
  }

  private assertOwner(actor: Actor, row: Commission) {
    if (!this.isOwner(actor, row))
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
  }

  private assertReader(actor: Actor, row: Commission) {
    if (!actor.user) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    const staff =
      actor.user.role === "admin" &&
      canAdmin(actor.user.adminRole ?? undefined, "commission.read");
    if (!this.isOwner(actor, row) && !this.isAssigned(actor, row) && !staff)
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
  }

  private assertStaffRead(actor: Actor) {
    if (
      actor.user?.role !== "admin" ||
      !canAdmin(actor.user.adminRole ?? undefined, "commission.read")
    )
      throw new ForbiddenException("مشاهده صف تولید برای شما مجاز نیست.");
  }
}
