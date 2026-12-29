import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, In, LessThan, Repository } from "typeorm";
import {
  Commission,
  CommissionCommandReceipt,
  CommissionPaymentEvidence,
  CommissionPaymentAttempt,
  CommissionFinancialEvent,
  CommissionAttachment,
  User,
} from "../database/entities";
import { IdentityService } from "../common/identity.service";
import { NoticesService } from "../notices/notices.service";
import { CommissionNotificationsService } from "../commission-notifications/commission-notifications.service";
import type { NotificationRecipient } from "../commission-notifications/commission-notifications.service";
import { recipientsForNotice } from "../commission-notifications/notice-map";
import { noticeForStageChange } from "../notices/notice-kinds";
import type { Actor } from "../common/identity";
import { COMMISSION_POLICY_SLUGS } from "../policies/const";
import { acceptedPolicyVersions } from "../policies/policy-acceptance";
import { canAdmin, type AdminPermission } from "../admin/permissions";
import type {
  CommissionCommandInput,
  CommissionCommandRequest,
  CommissionCommandResult,
  CommissionLifecycle,
  CommissionPaymentEvidenceSummary,
  CommissionNegotiationCommand,
  CommissionQuoteVersion,
} from "@rad/types";
import { createSubmittedCommission } from "./commission.factory";
import {
  addCommissionMessage,
  artistDecideCommission,
  beginCommissionReview,
} from "./commission.mutate";
import type { LocaleCopy, MakingCommission } from "./commission.types";
import type { CommissionDecideDto, CreateCommissionDto } from "./dto";
import type { CommissionNegotiationDto } from "./dto";
import { classifyLegacyCommission } from "./commission-lifecycle";
import {
  acceptedCommissionAgreement,
  calculateCommissionFinancialSummary,
  payableCommissionAmount,
} from "./commission-financials";
import { parseCommissionTransferDate } from "./commission-payment-date";
import {
  COMMISSION_MEDIA_TYPES,
  CommissionAttachmentStorageService,
  type CommissionMediaKind,
} from "./commission-attachment-storage.service";
import {
  assertImageData,
  receiptImageError,
  receiptImageLimit,
} from "../common/image-data";
import { receiptHash } from "../orders/payment-receipt";
import type {
  ReviewCommissionPaymentEvidenceDto,
  SubmitCommissionPaymentEvidenceDto,
} from "./dto";

type CommissionReceiptReviewResult = {
  evidenceId: string;
  status: "verified" | "rejected";
  lifecycle: CommissionLifecycle;
  revision: number;
};

function assertReceiptImage(value: unknown): asserts value is string {
  if (typeof value !== "string")
    throw new BadRequestException(receiptImageError);
  try {
    assertImageData(value, receiptImageLimit, receiptImageError);
  } catch {
    throw new BadRequestException(receiptImageError);
  }
  const match =
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);
  if (!match) throw new BadRequestException(receiptImageError);
  const bytes = Buffer.from(match[2]!, "base64");
  const kind = match[1]!.toLowerCase();
  const validPng =
    kind === "png" &&
    bytes.length >= 33 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.readUInt32BE(8) === 13 &&
    bytes.toString("ascii", 12, 16) === "IHDR" &&
    bytes.readUInt32BE(16) > 0 &&
    bytes.readUInt32BE(20) > 0;
  const validJpeg =
    kind === "jpeg" &&
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9;
  const validWebp =
    kind === "webp" &&
    bytes.length >= 20 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.readUInt32LE(4) + 8 === bytes.length &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16));
  if (!validPng && !validJpeg && !validWebp) {
    throw new BadRequestException(receiptImageError);
  }
}

function submittedLifecycle(): CommissionLifecycle {
  return {
    version: 1,
    phase: "submitted",
    assignedArtistId: null,
    specificationRevision: 0,
    acceptedSpecificationRevision: null,
    quoteRevision: 0,
    acceptedQuoteRevision: null,
    depositStatus: "pending",
    balanceStatus: "pending",
    shipmentStatus: "not_ready",
    blocked: true,
    reconciliation: ["assignment_unverified"],
    revision: 0,
    productionContract: "required",
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

@Injectable()
export class CommissionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CommissionsService.name);
  private attachmentCleanupTimer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Commission)
    private readonly commissions: Repository<Commission>,
    private readonly identity: IdentityService,
    private readonly notices: NoticesService,
    @Optional()
    @InjectRepository(CommissionAttachment)
    private readonly attachmentRows?: Repository<CommissionAttachment>,
    @Optional()
    private readonly attachmentStorage?: CommissionAttachmentStorageService,
    @Optional()
    private readonly smsNotifications?: CommissionNotificationsService,
  ) {}

  private async enqueueSms(
    manager: EntityManager,
    input: {
      commissionId: string;
      operationId: string;
      eventType: string;
      recipients: NotificationRecipient[];
      variables?: Record<string, string>;
      aggregate?: boolean;
      lifecycleRevision?: number | null;
    },
  ) {
    if (!this.smsNotifications || !input.recipients.length) return;
    await this.smsNotifications.persist(manager, input);
  }

  private async notifyFinancialEvent(
    id: string,
    kind: import("../notices/notice-kinds").CommissionNoticeKind,
    targets: { customer?: boolean; artist?: boolean; finance?: boolean } = {},
  ) {
    try {
      const commission = await this.commissions.findOne({ where: { id } });
      if (!commission) return;
      const recipients = new Set<string>();
      if (targets.customer) recipients.add(commission.ownerKey);
      if (targets.artist && commission.lifecycle?.assignedArtistId)
        recipients.add(`user:${commission.lifecycle.assignedArtistId}`);
      if (targets.finance) {
        const users = await this.commissions.manager.getRepository(User).find({
          where: { role: "admin", status: "active" },
          select: { id: true, adminRole: true },
        });
        for (const user of users) {
          const role = user.adminRole ?? undefined;
          if (
            canAdmin(role, "commission.finance.review") ||
            canAdmin(role, "commission.finance.refund") ||
            canAdmin(role, "commission.finance.reconcile")
          )
            recipients.add(`user:${user.id}`);
        }
      }
      await Promise.all(
        [...recipients].map((ownerKey) =>
          this.notices.createForOwner(ownerKey, kind, id),
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Commission financial notice failed: ${id} (${error instanceof Error ? error.name : "unknown"})`,
      );
    }
  }

  onModuleInit() {
    void import("../database/commission-registration-bootstrap").then(
      ({ ensureCommissionRegistrationTables }) =>
        ensureCommissionRegistrationTables(
          this.commissions.manager.connection,
          this.logger,
        ).catch((error: unknown) => {
          this.logger.error(
            `Commission registration schema ensure failed: ${
              error instanceof Error ? error.message : "unknown"
            }`,
          );
        }),
    );
    this.attachmentCleanupTimer = setInterval(() => {
      void this.cleanupExpiredConversationAttachments();
    }, 60 * 60_000);
    this.attachmentCleanupTimer.unref();
    void this.cleanupExpiredConversationAttachments();
  }
  onModuleDestroy() {
    if (this.attachmentCleanupTimer) clearInterval(this.attachmentCleanupTimer);
  }

  private async cleanupExpiredConversationAttachments() {
    if (!this.attachmentRows || !this.attachmentStorage) return;
    const expired = await this.attachmentRows
      .find({
        where: {
          status: In(["pending", "ready", "deleting"]),
          expiresAt: LessThan(new Date()),
        },
      })
      .catch(() => []);
    for (const item of expired) {
      try {
        const claimed = await this.attachmentRows.manager.transaction(
          async (manager) => {
            const current = await manager
              .getRepository(CommissionAttachment)
              .findOne({
                where: { id: item.id },
                lock: { mode: "pessimistic_write" },
              });
            if (
              !current ||
              !["pending", "ready", "deleting"].includes(current.status) ||
              current.expiresAt.getTime() > Date.now()
            )
              return null;
            current.status = "deleting";
            return manager.getRepository(CommissionAttachment).save(current);
          },
        );
        if (!claimed) continue;
        await this.attachmentStorage.delete(item.objectKey);
        await this.attachmentRows.delete({ id: item.id, status: "deleting" });
      } catch (error) {
        this.logger.warn(
          `Expired commission upload cleanup deferred: ${item.id}`,
        );
      }
    }
  }

  async signConversationAttachment(
    actor: Actor,
    commissionId: string,
    input: {
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      purpose?:
        | "conversation"
        | "payment_receipt"
        | "refund_evidence"
        | "production_media"
        | "dispute_evidence";
    },
  ) {
    const row = await this.requireRow(commissionId);
    const purpose = input.purpose ?? "conversation";
    this.assertAttachmentPurposeActor(actor, row, purpose, true);
    if (!this.attachmentRows || !this.attachmentStorage)
      throw new ConflictException("بارگذاری فایل سفارش در دسترس نیست.");
    // Expired unlinked objects are safe orphans. Retire only intent rows that
    // were never linked to a persisted message; linked history is immutable.
    await this.cleanupExpiredConversationAttachments();
    const safeName = input.fileName
      .replace(/[\\/\u0000-\u001f]/g, "_")
      .trim()
      .slice(0, 180);
    if (!safeName) throw new BadRequestException("نام فایل معتبر نیست.");
    const kind = Object.entries(COMMISSION_MEDIA_TYPES).find(
      ([, types]) => input.mimeType in types,
    )?.[0] as CommissionMediaKind | undefined;
    if (
      !kind ||
      !Number.isSafeInteger(input.sizeBytes) ||
      input.sizeBytes < 1 ||
      input.sizeBytes > COMMISSION_MEDIA_TYPES[kind][input.mimeType]!
    )
      throw new BadRequestException("نوع یا اندازه فایل مجاز نیست.");
    const id = randomUUID();
    const signed = await this.attachmentStorage.signUpload(
      id,
      input.mimeType,
      input.sizeBytes,
    );
    const { objectKey, ...upload } = signed;
    const attachment = this.attachmentRows.create({
      id,
      commissionId,
      ownerKey: this.identity.key(actor),
      purpose,
      objectKey,
      fileName: safeName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      mediaKind: kind,
      status: "pending",
      messageId: null,
      contentHash: null,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    try {
      await this.attachmentRows.save(attachment);
    } catch (error) {
      await this.attachmentStorage.delete(objectKey);
      throw error;
    }
    return {
      attachmentId: id,
      ...upload,
      expiresAt: attachment.expiresAt.getTime(),
    };
  }

  async verifyConversationAttachment(
    actor: Actor,
    commissionId: string,
    attachmentId: string,
  ) {
    const row = await this.requireRow(commissionId);
    const repo = this.requireAttachmentRows();
    const attachment = await repo.findOne({
      where: {
        id: attachmentId,
        commissionId,
        ownerKey: this.identity.key(actor),
      },
    });
    if (!attachment)
      throw new NotFoundException(
        "نشست بارگذاری فایل پیدا نشد یا منقضی شده است.",
      );
    this.assertAttachmentPurposeActor(actor, row, attachment.purpose, true);
    const result = () => ({
      id: attachment.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      mediaKind: attachment.mediaKind,
    });
    // A client may retry after the server committed READY but its response
    // was lost. Keep verification idempotent while refusing expired intents.
    if (attachment.status === "ready" || attachment.status === "linked")
      return result();
    if (
      attachment.status !== "pending" ||
      attachment.expiresAt.getTime() <= Date.now()
    )
      throw new NotFoundException(
        "نشست بارگذاری فایل پیدا نشد یا منقضی شده است.",
      );
    const proof = await this.requireAttachmentStorage().verify(
      attachment.objectKey,
      attachment.mimeType,
      attachment.sizeBytes,
    );
    // Cleanup claims expired rows with a status transition to DELETING. A
    // compare-and-swap prevents a verification that raced cleanup from
    // resurrecting metadata for an object that has already been removed.
    const markedReady = await repo.update(
      {
        id: attachment.id,
        commissionId,
        ownerKey: attachment.ownerKey,
        status: "pending",
      },
      { status: "ready", contentHash: proof.sha256 },
    );
    if (!markedReady.affected) {
      const current = await repo.findOne({
        where: {
          id: attachment.id,
          commissionId,
          ownerKey: attachment.ownerKey,
        },
      });
      if (current?.status === "ready" || current?.status === "linked")
        return result();
      throw new ConflictException("نشست بارگذاری هم‌زمان منقضی شده است.");
    }
    return result();
  }

  async linkConversationAttachments(
    actor: Actor,
    commissionId: string,
    messageId: string,
    attachmentIds: string[],
  ) {
    if (!attachmentIds.length || attachmentIds.length > 8)
      throw new BadRequestException("تعداد فایل‌های پیام مجاز نیست.");
    this.requireAttachmentRows();
    return this.commissions.manager.transaction(async (manager) => {
      await this.markLifecycleWriter(manager);
      const commission = await manager.getRepository(Commission).findOne({
        where: { id: commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (!commission) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      this.assertConversationActor(actor, commission, true);
      const payload = this.toCommission(commission.payload);
      const message = payload.messages.find((item) => item.id === messageId);
      if (
        !message ||
        message.internal ||
        (actor.user?.role === "customer" && message.author !== "customer") ||
        (actor.user?.role === "artist" && message.author !== "artist")
      )
        throw new ForbiddenException(
          "دسترسی به پیام برای پیوست فایل مجاز نیست.",
        );
      const rows = await manager.getRepository(CommissionAttachment).find({
        where: { id: In(attachmentIds), commissionId },
        lock: { mode: "pessimistic_write" },
      });
      if (message.attachments?.length) {
        const existingIds = message.attachments.map(({ id }) => id).sort();
        const requestedIds = [...attachmentIds].sort();
        if (
          existingIds.length === requestedIds.length &&
          rows.length === requestedIds.length &&
          existingIds.every((id, index) => id === requestedIds[index]) &&
          rows.every(
            (item) =>
              item.ownerKey === this.identity.key(actor) &&
              item.status === "linked" &&
              item.messageId === messageId,
          )
        )
          return message.attachments;
        throw new ConflictException("این پیام قبلاً فایل پیوست دیگری دارد.");
      }
      if (
        rows.length !== attachmentIds.length ||
        rows.some(
          (item) =>
            item.ownerKey !== this.identity.key(actor) ||
            item.purpose !== "conversation" ||
            item.status !== "ready" ||
            item.expiresAt.getTime() <= Date.now(),
        )
      )
        throw new ForbiddenException(
          "فایل پیوست‌شده متعلق به این سفارش یا فرستنده نیست.",
        );
      message.attachments = rows.map((item) => ({
        id: item.id,
        fileName: item.fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        mediaKind: item.mediaKind,
        downloadPath: `/backend/commissions/${commissionId}/attachments/${item.id}`,
      }));
      for (const item of rows) {
        item.status = "linked";
        item.messageId = messageId;
        item.messageSnapshot = message;
      }
      const attachmentUpdate = await manager.query(
        `UPDATE "CommissionAttachment" SET "status"='linked', "messageId"=$2, "messageSnapshot"=$3::jsonb WHERE "id"=ANY($1::uuid[]) AND "commissionId"=$4 RETURNING "id","messageSnapshot"`,
        [attachmentIds, messageId, JSON.stringify(message), commissionId],
      );
      // TypeORM's postgres query runner returns [rows, rowCount] for DML
      // statements with RETURNING, unlike a SELECT which returns rows alone.
      const savedAttachments = (
        Array.isArray(attachmentUpdate[0])
          ? attachmentUpdate[0]
          : attachmentUpdate
      ) as Array<{ id: string; messageSnapshot: unknown }>;
      if (
        savedAttachments.length !== attachmentIds.length ||
        savedAttachments.some((item) => !item.messageSnapshot)
      )
        throw new ConflictException("ثبت نسخه پیام پیوست‌شده ناموفق بود.");
      const lifecycle = commission.lifecycle ?? this.lifecycle(commission);
      // Build a fresh immutable JSON object so TypeORM sees nested message
      // attachment changes as a payload update.
      const nextPayload = { ...payload, messages: [...payload.messages] };
      await manager
        .getRepository(Commission)
        .update({ id: commissionId }, { payload: nextPayload, lifecycle });
      const persisted = await manager.getRepository(Commission).findOne({
        where: { id: commissionId },
      });
      const savedPayload = this.toCommission(persisted?.payload);
      const savedMessage = savedPayload.messages.find(
        (item) => item.id === messageId,
      );
      if (!savedMessage?.attachments?.length)
        throw new ConflictException("ثبت فایل‌های پیام ناموفق بود.");
      return savedMessage.attachments;
    });
  }

  async getConversationAttachment(
    actor: Actor,
    commissionId: string,
    attachmentId: string,
  ) {
    const row = await this.requireRow(commissionId);
    this.assertConversationActor(actor, row, false);
    const attachment = await this.requireAttachmentRows().findOne({
      where: { id: attachmentId, commissionId, status: "linked" },
    });
    if (!attachment || attachment.purpose !== "conversation")
      throw new NotFoundException("فایل پیوست پیدا نشد.");
    const object = await this.requireAttachmentStorage().open(
      attachment.objectKey,
    );
    return {
      body: object.Body!,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      mediaKind: attachment.mediaKind,
    };
  }

  async getPaymentAttachment(
    actor: Actor,
    commissionId: string,
    attachmentId: string,
  ) {
    const row = await this.requireRow(commissionId);
    const isOwner = Boolean(
      actor.user && row.ownerKey === this.identity.key(actor),
    );
    const isFinance =
      actor.user?.role === "admin" &&
      canAdmin(actor.user.adminRole ?? undefined, "commission.finance.review");
    const canRefund =
      actor.user?.role === "admin" &&
      canAdmin(actor.user.adminRole ?? undefined, "commission.finance.refund");
    if (!isOwner && !isFinance && !canRefund)
      throw new NotFoundException("فایل پرداخت پیدا نشد.");
    const refundEvidence = canRefund
      ? await this.requireAttachmentRows().findOne({
          where: {
            id: attachmentId,
            commissionId,
            purpose: "refund_evidence",
            status: "ready",
          },
        })
      : null;
    if (refundEvidence) {
      const object = await this.requireAttachmentStorage().open(
        refundEvidence.objectKey,
      );
      return {
        body: object.Body!,
        fileName: refundEvidence.fileName,
        mimeType: refundEvidence.mimeType,
        mediaKind: refundEvidence.mediaKind,
      };
    }
    const evidence = await this.commissions.manager
      .getRepository(CommissionPaymentEvidence)
      .findOne({ where: { commissionId, receiptAttachmentId: attachmentId } });
    if (!evidence) throw new NotFoundException("فایل پرداخت پیدا نشد.");
    const attachment = await this.requireAttachmentRows().findOne({
      where: {
        id: attachmentId,
        commissionId,
        purpose: "payment_receipt",
        status: "linked",
      },
    });
    if (!attachment) throw new NotFoundException("فایل پرداخت پیدا نشد.");
    const object = await this.requireAttachmentStorage().open(
      attachment.objectKey,
    );
    return {
      body: object.Body!,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      mediaKind: attachment.mediaKind,
    };
  }

  private requireAttachmentRows() {
    if (!this.attachmentRows)
      throw new ConflictException("بارگذاری فایل سفارش در دسترس نیست.");
    return this.attachmentRows;
  }
  private async restoreAttachmentMessages(
    commissionId: string,
    input: MakingCommission,
  ): Promise<MakingCommission> {
    if (!this.attachmentRows) return input;
    const linked = await this.attachmentRows.find({
      where: { commissionId, status: "linked", purpose: "conversation" },
      order: { createdAt: "ASC" },
    });
    if (!linked.length) return input;
    const messages = [...input.messages];
    for (const attachment of linked) {
      if (!attachment.messageId) continue;
      let message = messages.find(
        (candidate) => candidate.id === attachment.messageId,
      );
      if (!message && attachment.messageSnapshot) {
        message = attachment.messageSnapshot as (typeof messages)[number];
        messages.push(message);
      }
      if (!message) continue;
      const current = message.attachments ?? [];
      if (!current.some((item) => item.id === attachment.id)) {
        message.attachments = [
          ...current,
          {
            id: attachment.id,
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
            mediaKind: attachment.mediaKind,
            downloadPath: `/backend/commissions/${commissionId}/attachments/${attachment.id}`,
          },
        ];
      }
    }
    messages.sort((left, right) => left.createdAt - right.createdAt);
    return { ...input, messages };
  }
  private requireAttachmentStorage() {
    if (!this.attachmentStorage)
      throw new ConflictException("فضای خصوصی فایل‌های سفارش آماده نیست.");
    return this.attachmentStorage;
  }
  private assertConversationActor(
    actor: Actor,
    row: Commission,
    write: boolean,
  ) {
    if (this.identity.key(actor) === row.ownerKey) return;
    if (
      actor.user?.role === "artist" &&
      this.lifecycle(row).assignedArtistId === actor.user.id
    )
      return;
    if (
      actor.user?.role === "admin" &&
      canAdmin(
        actor.user.adminRole ?? undefined,
        write ? "commission.write" : "commission.read",
      )
    )
      return;
    throw new ForbiddenException(
      "برای دسترسی به گفت‌وگوی این سفارش مجاز نیستید.",
    );
  }

  private assertAttachmentPurposeActor(
    actor: Actor,
    row: Commission,
    purpose:
      | "conversation"
      | "payment_receipt"
      | "refund_evidence"
      | "production_media"
      | "dispute_evidence",
    write: boolean,
  ) {
    if (purpose === "conversation")
      return this.assertConversationActor(actor, row, write);
    if (purpose === "production_media" || purpose === "dispute_evidence") {
      const assigned =
        actor.user?.role === "artist" &&
        this.lifecycle(row).assignedArtistId === actor.user.id;
      const staff =
        actor.user?.role === "admin" &&
        canAdmin(
          actor.user.adminRole ?? undefined,
          write ? "commission.write" : "commission.read",
        );
      const owner =
        purpose === "dispute_evidence" &&
        actor.user?.role === "customer" &&
        row.ownerKey === this.identity.key(actor);
      if (!assigned && !staff && !owner)
        throw new ForbiddenException("بارگذاری این فایل برای شما مجاز نیست.");
      return;
    }
    if (purpose === "payment_receipt") {
      if (
        actor.user?.role !== "customer" ||
        row.ownerKey !== this.identity.key(actor)
      )
        throw new ForbiddenException("ثبت رسید فقط برای مالک سفارش مجاز است.");
      return;
    }
    if (
      !actor.user ||
      actor.user.role !== "admin" ||
      !canAdmin(actor.user.adminRole ?? undefined, "commission.finance.refund")
    )
      throw new ForbiddenException(
        "مدرک بازپرداخت فقط برای مسئول مالی مجاز است.",
      );
  }

  async listMine(actor: Actor) {
    if (!actor.user) return [];
    const rows = await this.commissions.find({
      where: { ownerKey: this.identity.key(actor) },
      order: { updatedAt: "DESC" },
    });
    return Promise.all(
      rows.map(async (row) =>
        this.toCustomer(
          await this.restoreAttachmentMessages(
            row.id,
            this.toCommission(row.payload),
          ),
          this.lifecycle(row),
        ),
      ),
    );
  }

  /** Read-only workshop capacity for the authenticated artist, never other profiles. */
  async ownWorkshopCapacity(actor: Actor) {
    if (actor.user?.role !== "artist") {
      throw new ForbiddenException("دسترسی لازم به ظرفیت کارگاه را ندارید.");
    }
    const [profile] = (await this.commissions.manager.query(
      `SELECT u."status", ap."available", ap."unavailableUntil", ap."capacity", ap."autoAssignEnabled",
        (SELECT count(*)::int FROM "Commission" c
          WHERE c."lifecycle"->>'assignedArtistId'=u."id"
            AND COALESCE(c."lifecycle"->>'phase','') NOT IN ('delivered','declined','cancelled')) AS workload
        FROM "User" u JOIN "ArtistProfile" ap ON ap."artistId"=u."id"
        WHERE u."role"='artist' AND u."id"=$1`,
      [actor.user.id],
    )) as Array<{
      status: string;
      available: boolean;
      unavailableUntil: Date | null;
      capacity: number;
      autoAssignEnabled: boolean;
      workload: number;
    }>;
    if (!profile) return null;
    return {
      ...profile,
      remainingCapacity: Math.max(0, profile.capacity - profile.workload),
    };
  }

  async listWorkshop(actor: Actor) {
    this.requireMaker(actor);
    const rows = await this.commissions.find({ order: { updatedAt: "DESC" } });
    const visible =
      actor.user?.role === "artist"
        ? rows.filter(
            (row) => this.lifecycle(row).assignedArtistId === actor.user!.id,
          )
        : rows;
    return Promise.all(
      visible.map(async (row) =>
        this.toWorkshop(
          await this.restoreAttachmentMessages(
            row.id,
            this.toCommission(row.payload),
          ),
          this.lifecycle(row),
        ),
      ),
    );
  }

  async getWorkshopCommission(actor: Actor, id: string) {
    this.requireMaker(actor);
    const row = await this.commissions.findOne({ where: { id } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    if (actor.user?.role === "artist") this.assertAssignedArtist(actor, row);
    else this.requireAdminPermission(actor, "commission.write");
    return this.toWorkshop(
      await this.restoreAttachmentMessages(id, this.toCommission(row.payload)),
      this.lifecycle(row),
    );
  }

  async getMine(actor: Actor, id: string) {
    this.requireSignedIn(actor);
    const row = await this.requireOwned(actor, id);
    const restored = await this.restoreAttachmentMessages(
      id,
      this.toCommission(row.payload),
    );
    return this.toCustomer(restored, this.lifecycle(row));
  }

  async create(actor: Actor, input: CreateCommissionDto) {
    this.requireSignedIn(actor);
    const versions = acceptedPolicyVersions(
      input.acceptedPolicies,
      COMMISSION_POLICY_SLUGS,
      "برای ارسال سفارش، شرایط سفارش اختصاصی را بخوان و تیک پذیرش را بزن.",
    );
    let payload = createSubmittedCommission({
      customerName: input.customerName,
      brief: input.brief,
      title: input.title,
      policyAcceptance: { versions, acceptedAt: Date.now() },
    });
    let lifecycle = submittedLifecycle();
    let assignedArtistId: string | null = null;
    const ownerKey = this.identity.key(actor);
    const operationId = input.operationId ?? randomUUID();
    const requestHash = createHash("sha256")
      .update(
        stableJson({
          customerName: input.customerName,
          brief: input.brief,
          title: input.title,
          acceptedPolicies: versions,
        }),
      )
      .digest("hex");
    let wasDuplicate = false;
    await this.commissions.manager.transaction(async (manager) => {
      await this.markLifecycleWriter(manager);
      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [`commission-registration:${ownerKey}:${operationId}`],
      );
      const [prior] = (await manager.query(
        `SELECT "requestHash","commissionId" FROM "CommissionRegistrationReceipt" WHERE "ownerKey"=$1 AND "operationId"=$2`,
        [ownerKey, operationId],
      )) as Array<{ requestHash: string; commissionId: string }>;
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new ConflictException(
            "شناسه ثبت سفارش قبلاً برای محتوای دیگری استفاده شده است.",
          );
        const existing = await manager
          .getRepository(Commission)
          .findOne({ where: { id: prior.commissionId } });
        if (!existing)
          throw new ConflictException(
            "سابقه ثبت سفارش موجود نیست؛ با پشتیبانی تماس بگیرید.",
          );
        payload = this.toCommission(existing.payload);
        lifecycle = this.lifecycle(existing);
        assignedArtistId = lifecycle.assignedArtistId;
        wasDuplicate = true;
        return;
      }
      const commissionRepo = manager.getRepository(Commission);
      const profile = await this.resolveCategory(
        manager,
        payload.brief.category,
      );
      if (profile) {
        const [category] = (await manager.query(
          `SELECT "id", "parentId" FROM "Category" WHERE "id" = $1 AND "active" = true FOR UPDATE`,
          [profile],
        )) as Array<{ id: string; parentId: string | null }>;
        if (category) {
          await manager.query(
            `INSERT INTO "CommissionAssignmentCursor" ("categoryId") VALUES ($1) ON CONFLICT DO NOTHING`,
            [category.id],
          );
          const [cursor] = (await manager.query(
            `SELECT "nextIndex" FROM "CommissionAssignmentCursor" WHERE "categoryId" = $1 FOR UPDATE`,
            [category.id],
          )) as Array<{ nextIndex: string }>;
          const candidates = (await manager.query(
            `SELECT u."id", u."name", ap."capacity"
             FROM "ArtistProfile" ap JOIN "User" u ON u."id" = ap."artistId"
             WHERE u."role" = 'artist' AND u."status" = 'active'
               AND ap."available" = true AND ap."autoAssignEnabled" = true
               AND (ap."unavailableUntil" IS NULL OR ap."unavailableUntil" <= now())
               AND EXISTS (SELECT 1 FROM "ArtistSpecialty" s JOIN "Category" sc ON sc."id" = s."categoryId"
                 WHERE s."artistId" = u."id" AND sc."active" = true
                   AND (sc."id" = $1 OR sc."id" = $2 OR sc."parentId" = $1))
             ORDER BY u."id" FOR UPDATE OF ap, u`,
            [category.id, category.parentId],
          )) as Array<{
            id: string;
            name: string;
            capacity: number;
          }>;
          // Read workload only after every candidate profile is locked. The
          // separate statement gets a fresh READ COMMITTED snapshot after any
          // wait, so cross-category registrations sharing an artist see the
          // preceding transaction's committed reservation.
          const workloadRows = candidates.length
            ? ((await manager.query(
                `SELECT lifecycle->>'assignedArtistId' AS "artistId", count(*)::int AS workload
                 FROM "Commission"
                 WHERE lifecycle->>'assignedArtistId' = ANY($1::text[])
                   AND COALESCE(lifecycle->>'phase','') NOT IN ('delivered','declined','cancelled')
                 GROUP BY lifecycle->>'assignedArtistId'`,
                [candidates.map((candidate) => candidate.id)],
              )) as Array<{ artistId: string; workload: number }>)
            : [];
          const workloads = new Map(
            workloadRows.map((row) => [row.artistId, Number(row.workload)]),
          );
          const eligible = candidates.filter(
            (candidate) =>
              (workloads.get(candidate.id) ?? 0) < candidate.capacity,
          );
          if (eligible.length) {
            const start = Number(
              BigInt(cursor?.nextIndex ?? "0") % BigInt(eligible.length),
            );
            const picked = eligible[start]!;
            assignedArtistId = picked.id;
            lifecycle = { ...lifecycle, assignedArtistId };
            lifecycle.reconciliation = lifecycle.reconciliation.filter(
              (entry) => entry !== "assignment_unverified",
            );
            lifecycle.blocked = lifecycle.reconciliation.length > 0;
            payload.artistName = picked.name;
            await manager.query(
              `UPDATE "CommissionAssignmentCursor" SET "nextIndex" = "nextIndex" + 1, "updatedAt" = now() WHERE "categoryId" = $1`,
              [category.id],
            );
          }
        }
      }
      const row = commissionRepo.create({
        id: payload.id,
        ownerKey,
        payload,
        lifecycle,
        categoryId: profile,
      });
      await commissionRepo.save(row);
      await manager.query(
        `INSERT INTO "CommissionRegistrationReceipt" ("ownerKey","operationId","requestHash","commissionId") VALUES ($1,$2,$3,$4)`,
        [ownerKey, operationId, requestHash, payload.id],
      );
      await manager.query(
        `INSERT INTO "CommissionAssignment" ("commissionId", "previousArtistId", "artistId", "actorKey", "source", "reason", "operationId")
         VALUES ($1, NULL, $2, 'system:round-robin', $3, $4, $5)`,
        [
          payload.id,
          assignedArtistId,
          assignedArtistId ? "automatic" : "unassigned",
          assignedArtistId ? "category_round_robin" : "no_eligible_artist",
          randomUUID(),
        ],
      );
      if (!wasDuplicate && this.smsNotifications) {
        const ownerUserId = ownerKey.startsWith("user:")
          ? ownerKey.slice(5)
          : null;
        const recipients: NotificationRecipient[] = [
          {
            userId: null,
            role: "manager",
            templateKey: "commission.registered.manager",
          },
        ];
        if (ownerUserId)
          recipients.push({
            userId: ownerUserId,
            role: "customer",
            templateKey: "commission.registered.customer",
          });
        if (assignedArtistId)
          recipients.push({
            userId: assignedArtistId,
            role: "artist",
            templateKey: "commission.assigned.artist",
          });
        else
          recipients.push({
            userId: null,
            role: "manager",
            templateKey: "commission.unassigned.manager",
          });
        await this.enqueueSms(manager, {
          commissionId: payload.id,
          operationId,
          eventType: "commission.registered",
          recipients,
          lifecycleRevision: lifecycle.revision,
        });
      }
    });
    if (assignedArtistId && !wasDuplicate) {
      void this.notices
        .createForOwner(
          `user:${assignedArtistId}`,
          "commission_assigned",
          payload.id,
        )
        .catch(() => undefined);
    }
    return this.toCustomer(payload, lifecycle);
  }

  async saveMine(actor: Actor, id: string, payload: MakingCommission) {
    this.requireSignedIn(actor);
    await this.requireOwned(actor, id);
    // Customer saves may update the editable brief only. Never trust a
    // client to write workflow state, payments, audit entries, or internal
    // notes - and derive `next` from the freshly row-locked `current`
    // (inside mutateCommission's transaction), never from a snapshot read
    // before the lock, so a concurrent message append can't be lost under
    // this save. See commissions-conversation-sync.spec.ts.
    const { next, row } = await this.mutateCommission(
      id,
      (current) => ({
        ...current,
        title: payload.title,
        customerName: payload.customerName,
        brief: payload.brief,
        id,
        updatedAt: Date.now(),
      }),
      (currentRow) => this.requireOwnedActor(actor, currentRow),
    );
    return this.toCustomer(next, this.lifecycle(row));
  }

  async saveWorkshop(actor: Actor, id: string, payload: MakingCommission) {
    this.requireMaker(actor);
    const { next, row } = await this.mutateCommission(
      id,
      (current) => {
        this.assertNoWorkflowPayloadWrite(current, payload);
        return { ...current, title: payload.title, updatedAt: Date.now() };
      },
      (currentRow) => this.assertAssignedArtist(actor, currentRow),
    );
    return this.toWorkshop(next, this.lifecycle(row));
  }

  async addMineMessage(
    actor: Actor,
    id: string,
    body: LocaleCopy,
    operationId?: string,
  ) {
    this.requireSignedIn(actor);
    const { previous, next, row } = await this.mutateCommission(
      id,
      (current) =>
        addCommissionMessage(current, {
          author: "customer",
          body,
          operationId,
        }),
      (currentRow) => this.requireOwnedActor(actor, currentRow),
      async (manager, _current, changed, locked) => {
        const artistId = this.lifecycle(locked).assignedArtistId;
        if (!artistId) return;
        await this.enqueueSms(manager, {
          commissionId: id,
          operationId: operationId ?? changed.messages.at(-1)?.id ?? "message",
          eventType: "commission.message",
          aggregate: true,
          recipients: [
            {
              userId: artistId,
              role: "artist",
              templateKey: "commission.message.artist",
            },
          ],
        });
      },
    );
    const assignedArtistId = this.lifecycle(row).assignedArtistId;
    if (previous !== next && assignedArtistId) {
      try {
        await this.notices.createForOwner(
          `user:${assignedArtistId}`,
          "commission_message",
          id,
          next.messages.at(-1)?.id,
        );
      } catch {
        this.logger.warn(`Customer commission message notice failed: ${id}`);
      }
    }
    return this.toCustomer(next, this.lifecycle(row));
  }

  async listAll(actor: Actor) {
    this.requireAdminPermission(actor, "commission.read");
    const rows = await this.commissions.find({ order: { updatedAt: "DESC" } });
    const items = [];
    for (const row of rows) {
      try {
        let payload = this.toCommission(row.payload);
        try {
          payload = await this.restoreAttachmentMessages(row.id, payload);
        } catch (error) {
          this.logger.warn(
            `Commission ${row.id}: attachment restore skipped (${error instanceof Error ? error.message : "error"})`,
          );
        }
        items.push(this.toAdmin({ ...row, payload }));
      } catch (error) {
        this.logger.error(
          `Commission ${row.id}: admin list serialization failed (${error instanceof Error ? error.message : "error"})`,
        );
      }
    }
    return items;
  }

  async listAssignableArtists(actor: Actor, commissionId?: string) {
    this.requireAdminPermission(actor, "commission.assign");
    return this.artistChoices(actor, commissionId);
  }

  async listArtistManagement(actor: Actor) {
    this.requireAdminPermission(actor, "commission.artist.manage");
    return this.artistManagementRows();
  }

  private async artistManagementRows() {
    const artists = await this.commissions.manager.query(`
      SELECT u."id", u."name", u."status", ap."available", ap."unavailableUntil",
        ap."capacity", ap."autoAssignEnabled",
        (SELECT count(*)::int FROM "Commission" c
          WHERE c."lifecycle"->>'assignedArtistId'=u."id"
            AND COALESCE(c."lifecycle"->>'phase','') NOT IN ('delivered','declined','cancelled')) AS workload,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',cat."id",'slug',cat."slug",'name',cat."name") ORDER BY cat."slug")
          FROM "ArtistSpecialty" s JOIN "Category" cat ON cat."id"=s."categoryId" WHERE s."artistId"=u."id"), '[]'::jsonb) AS specialties,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c."id",'title',c."payload"->'title') ORDER BY c."updatedAt" DESC)
          FROM "Commission" c WHERE c."lifecycle"->>'assignedArtistId'=u."id"
            AND COALESCE(c."lifecycle"->>'phase','') NOT IN ('delivered','declined','cancelled')), '[]'::jsonb) AS commissions
      FROM "User" u JOIN "ArtistProfile" ap ON ap."artistId"=u."id"
      WHERE u."role"='artist' ORDER BY u."name" ASC
    `);
    return artists;
  }

  private async artistChoices(actor: Actor, commissionId?: string) {
    this.requireAdminPermission(actor, "commission.assign");
    const commission = commissionId
      ? await this.commissions.findOne({ where: { id: commissionId } })
      : null;
    if (commissionId && !commission)
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    const choices = (await this.commissions.manager.query(`
      SELECT u."id",u."name",u."status",ap."available",ap."unavailableUntil",ap."capacity",ap."autoAssignEnabled",
        (SELECT count(*)::int FROM "Commission" c WHERE c."lifecycle"->>'assignedArtistId'=u."id"
          AND COALESCE(c."lifecycle"->>'phase','') NOT IN ('delivered','declined','cancelled')) AS workload,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',cat."id",'slug',cat."slug",'name',cat."name") ORDER BY cat."slug")
          FROM "ArtistSpecialty" s JOIN "Category" cat ON cat."id"=s."categoryId" WHERE s."artistId"=u."id"), '[]'::jsonb) AS specialties
      FROM "User" u JOIN "ArtistProfile" ap ON ap."artistId"=u."id" WHERE u."role"='artist' ORDER BY u."name" ASC
    `)) as Array<{
      id: string;
      name: string;
      status: string;
      available: boolean;
      unavailableUntil: Date | string | null;
      capacity: number;
      autoAssignEnabled: boolean;
      workload: number | string;
      specialties: Array<{ id: string; slug: string; name: unknown }>;
    }>;
    const categoryId = commission?.categoryId;
    let parents: Record<string, string | null> = {};
    if (categoryId) {
      const categories = (await this.commissions.manager.query(
        `SELECT "id","parentId" FROM "Category"`,
      )) as Array<{ id: string; parentId: string | null }>;
      parents = Object.fromEntries(categories.map((c) => [c.id, c.parentId]));
    }
    return choices.map((artist) => {
      const specialtyIds = (artist.specialties as Array<{ id: string }>).map(
        (s) => s.id,
      );
      const categoryMatches =
        !categoryId ||
        specialtyIds.some(
          (id) =>
            id === categoryId ||
            id === parents[categoryId] ||
            parents[id] === categoryId,
        );
      const reasons = [
        artist.status !== "active" ? "حساب هنرمند فعال نیست" : "",
        !artist.available ? "هنرمند پذیرش سفارش را غیرفعال کرده است" : "",
        artist.unavailableUntil &&
        new Date(artist.unavailableUntil).getTime() > Date.now()
          ? "هنرمند تا تاریخ مشخص‌شده در دسترس نیست"
          : "",
        Number(artist.workload) >= Number(artist.capacity)
          ? "ظرفیت هم‌زمان تکمیل است"
          : "",
        !categoryMatches ? "تخصص هنرمند با دسته سفارش هم‌خوانی ندارد" : "",
      ].filter(Boolean);
      return {
        ...artist,
        workload: Number(artist.workload),
        remainingCapacity: Math.max(
          0,
          Number(artist.capacity) - Number(artist.workload),
        ),
        eligible: reasons.length === 0,
        ineligibleReasons: reasons,
      };
    });
  }

  private async resolveCategory(
    manager: EntityManager,
    value: string | undefined,
  ) {
    if (!value?.trim()) return null;
    const [category] = (await manager.query(
      `SELECT "id" FROM "Category" WHERE "slug"=$1 OR "name"->>'fa'=$1 OR "name"->>'en'=$1 ORDER BY CASE WHEN "slug"=$1 THEN 0 ELSE 1 END LIMIT 1`,
      [value.trim()],
    )) as Array<{ id: string }>;
    return category?.id ?? null;
  }

  async updateArtistManagement(
    actor: Actor,
    artistId: string,
    input: {
      categoryIds: string[];
      available: boolean;
      unavailableUntil: string | null;
      capacity: number;
      autoAssignEnabled: boolean;
    },
  ) {
    this.requireAdminPermission(actor, "commission.artist.manage");
    if (
      !Number.isInteger(input.capacity) ||
      input.capacity < 1 ||
      input.capacity > 100
    ) {
      throw new BadRequestException("ظرفیت باید عددی بین ۱ تا ۱۰۰ باشد.");
    }
    if (
      input.unavailableUntil &&
      Number.isNaN(Date.parse(input.unavailableUntil))
    ) {
      throw new BadRequestException("تاریخ عدم دسترسی معتبر نیست.");
    }
    await this.commissions.manager.transaction(async (manager) => {
      const user = await manager.getRepository(User).findOne({
        where: { id: artistId, role: "artist" },
        lock: { mode: "pessimistic_write" },
      });
      if (!user) throw new NotFoundException("هنرمند پیدا نشد.");
      const cats = input.categoryIds.length
        ? ((await manager.query(
            `SELECT "id" FROM "Category" WHERE "id" = ANY($1::text[])`,
            [input.categoryIds],
          )) as Array<{ id: string }>)
        : [];
      if (cats.length !== new Set(input.categoryIds).size)
        throw new BadRequestException("یک یا چند دسته‌بندی معتبر نیست.");
      await manager.query(
        `
        INSERT INTO "ArtistProfile" ("artistId", "available", "unavailableUntil", "capacity", "autoAssignEnabled", "updatedAt")
        VALUES ($1,$2,$3,$4,$5,now()) ON CONFLICT ("artistId") DO UPDATE SET
          "available"=EXCLUDED."available", "unavailableUntil"=EXCLUDED."unavailableUntil",
          "capacity"=EXCLUDED."capacity", "autoAssignEnabled"=EXCLUDED."autoAssignEnabled", "updatedAt"=now()
      `,
        [
          artistId,
          input.available,
          input.unavailableUntil,
          input.capacity,
          input.autoAssignEnabled,
        ],
      );
      await manager.query(`DELETE FROM "ArtistSpecialty" WHERE "artistId"=$1`, [
        artistId,
      ]);
      for (const categoryId of input.categoryIds)
        await manager.query(
          `INSERT INTO "ArtistSpecialty" ("artistId", "categoryId") VALUES ($1,$2)`,
          [artistId, categoryId],
        );
    });
    return this.artistManagementRows();
  }

  async getAdmin(actor: Actor, id: string) {
    this.requireAdminPermission(actor, "commission.read");
    const row = await this.commissions.findOne({ where: { id } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    return this.toAdmin({
      ...row,
      payload: await this.restoreAttachmentMessages(
        id,
        this.toCommission(row.payload),
      ),
    });
  }

  /**
   * Persist customer-provided receipt evidence against a server-owned,
   * accepted quote. Amount and quote revision are always derived from the
   * locked commission row; legacy payment JSON is never consulted.
   */
  async submitPaymentEvidence(
    actor: Actor,
    id: string,
    input: SubmitCommissionPaymentEvidenceDto,
  ) {
    this.requireSignedIn(actor);
    if (Boolean(input.receiptImage) === Boolean(input.receiptAttachmentId))
      throw new BadRequestException("یک تصویر رسید خصوصی لازم است.");
    if (input.receiptImage) assertReceiptImage(input.receiptImage);
    const requestReceiptKey = input.receiptImage
      ? receiptHash(input.receiptImage)
      : `attachment:${input.receiptAttachmentId}`;
    const actorKey = this.identity.key(actor);
    const requestHash = createHash("sha256")
      .update(
        stableJson({
          kind: input.kind,
          receiptHash: requestReceiptKey,
          submittedAmountToman: input.submittedAmountToman ?? null,
          bankReference:
            input.bankReference?.replace(/[^a-z\d]/gi, "").toLowerCase() ??
            null,
          transferDate: input.transferDate ?? null,
          paymentAttemptId: input.paymentAttemptId ?? null,
          expectedRevision: input.expectedRevision,
        }),
      )
      .digest("hex");

    const outcome = await this.commissions.manager.transaction(
      async (manager) => {
        await this.markLifecycleWriter(manager);
        const commissions = manager.getRepository(Commission);
        const row = await commissions.findOne({
          where: { id },
          lock: { mode: "pessimistic_write" },
        });
        if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
        this.requireOwnedActor(actor, row);

        const evidenceRepository = manager.getRepository(
          CommissionPaymentEvidence,
        );
        const prior = await evidenceRepository.findOne({
          where: { commissionId: id, operationId: input.operationId },
        });
        if (prior) {
          if (
            prior.submittedBy !== actorKey ||
            prior.requestHash !== requestHash
          ) {
            throw new ConflictException(
              "شناسه عملیات قبلاً برای رسید دیگری استفاده شده است.",
            );
          }
          return { result: this.toEvidenceSummary(prior), duplicate: true };
        }

        const lifecycle = this.lifecycle(row);
        if (input.expectedRevision !== lifecycle.revision) {
          throw new ConflictException(
            "این سفارش تغییر کرده است. صفحه را تازه‌سازی و دوباره تلاش کنید.",
          );
        }
        const expectedPhase = input.kind === "deposit" ? "deposit" : "balance";
        const currentStatus =
          input.kind === "deposit"
            ? lifecycle.depositStatus
            : lifecycle.balanceStatus;
        if (lifecycle.phase !== expectedPhase || lifecycle.blocked) {
          throw new ConflictException(
            "این سفارش هنوز برای ثبت رسید این مرحله آماده نیست.",
          );
        }
        if (currentStatus !== "pending" && currentStatus !== "rejected") {
          throw new ConflictException(
            "برای این مرحله رسید در حال بررسی یا تأییدشده است.",
          );
        }
        const payment = await this.paymentDue(manager, row, input.kind);
        if (payment.amount <= 0)
          throw new ConflictException(
            "برای این بخش مبلغ قابل پرداختی ثبت نشده است.",
          );
        let actualReceiptHash = requestReceiptKey;
        let receiptAttachment: CommissionAttachment | null = null;
        if (input.receiptAttachmentId) {
          receiptAttachment = await manager
            .getRepository(CommissionAttachment)
            .findOne({
              where: {
                id: input.receiptAttachmentId,
                commissionId: id,
                ownerKey: actorKey,
                purpose: "payment_receipt",
                status: "ready",
              },
              lock: { mode: "pessimistic_write" },
            });
          if (
            !receiptAttachment ||
            receiptAttachment.expiresAt.getTime() <= Date.now() ||
            !receiptAttachment.contentHash
          )
            throw new BadRequestException(
              "فایل رسید خصوصی پیدا نشد یا قابل تأیید نیست.",
            );
          actualReceiptHash = receiptAttachment.contentHash;
        }
        if (
          input.submittedAmountToman !== undefined &&
          input.submittedAmountToman !== payment.amount
        ) {
          throw new ConflictException(
            "مبلغ ثبت‌شده با مبلغ دقیق بدهی سفارش یکسان نیست.",
          );
        }
        const bankReference = input.bankReference
          ?.replace(/[^a-z\d]/gi, "")
          .toLowerCase();
        if (input.bankReference && (!bankReference || bankReference.length < 4))
          throw new BadRequestException("شناسه پیگیری انتقال معتبر نیست.");
        if (bankReference) {
          const duplicateReference = await evidenceRepository
            .createQueryBuilder("e")
            .where(
              `lower(regexp_replace(e."bankReference", '[^[:alnum:]]', '', 'g')) = :reference`,
              { reference: bankReference },
            )
            .getOne();
          if (duplicateReference)
            throw new ConflictException(
              "این شناسه پیگیری قبلاً برای رسید دیگری ثبت شده است.",
            );
        }
        const attemptRepository = manager.getRepository(
          CommissionPaymentAttempt,
        );
        const activeAttempts = await attemptRepository.find({
          where: {
            commissionId: id,
            kind: input.kind,
            status: In([
              "created",
              "awaiting_gateway",
              "verification_pending",
              "under_review",
              "requires_reconciliation",
            ]),
          },
          lock: { mode: "pessimistic_write" },
        });
        let paymentAttempt: CommissionPaymentAttempt | null = null;
        if (input.paymentAttemptId) {
          paymentAttempt =
            activeAttempts.find((item) => item.id === input.paymentAttemptId) ??
            null;
          if (activeAttempts.some((item) => item.id !== input.paymentAttemptId))
            throw new ConflictException(
              "پرداخت دیگری برای این مرحله در حال انجام یا بررسی است.",
            );
          if (
            !paymentAttempt ||
            paymentAttempt.method !== "card_to_card" ||
            paymentAttempt.customerKey !== actorKey ||
            paymentAttempt.amountToman !== payment.amount ||
            paymentAttempt.quoteRevision !== payment.quoteRevision
          )
            throw new ConflictException(
              "درخواست کارت به کارت با این سفارش یا مبلغ سازگار نیست.",
            );
        } else {
          if (activeAttempts.length)
            throw new ConflictException(
              "برای این مرحله پرداخت دیگری در حال انجام یا بررسی است.",
            );
          paymentAttempt = attemptRepository.create({
            commissionId: id,
            customerKey: actorKey,
            operationId: input.operationId,
            requestHash,
            kind: input.kind,
            method: "card_to_card",
            amountToman: payment.amount,
            quoteRevision: payment.quoteRevision,
            status: "under_review",
            authority: null,
            providerReference: null,
            providerEvidence: {},
            failureCode: null,
          });
          await attemptRepository.save(paymentAttempt);
        }
        if (paymentAttempt.status === "created") {
          paymentAttempt.status = "under_review";
          await attemptRepository.save(paymentAttempt);
        }
        const reused = await evidenceRepository.findOne({
          where: { receiptHash: actualReceiptHash },
        });
        if (reused) {
          throw new ConflictException(
            "این تصویر رسید قبلاً برای سفارش دیگری ثبت شده است.",
          );
        }

        const now = new Date();
        const evidence = evidenceRepository.create({
          commissionId: id,
          operationId: input.operationId,
          submittedBy: actorKey,
          requestHash,
          kind: input.kind,
          amountToman: payment.amount,
          quoteRevision: payment.quoteRevision,
          receiptImage: input.receiptImage ?? "",
          receiptHash: actualReceiptHash,
          receiptAttachmentId: receiptAttachment?.id ?? null,
          submittedAmountToman: input.submittedAmountToman ?? null,
          bankReference: bankReference ?? null,
          transferDate: parseCommissionTransferDate(input.transferDate),
          paymentAttemptId: paymentAttempt.id,
          status: "pending_review",
          audit: [
            {
              action: "receipt_submitted",
              actorKey,
              at: now.toISOString(),
              amountToman: payment.amount,
              quoteRevision: payment.quoteRevision,
              receiptHash: actualReceiptHash,
            },
          ],
          reviewedBy: null,
          reviewedAt: null,
          rejectionReason: null,
        });
        try {
          await evidenceRepository.save(evidence);
        } catch (error) {
          const code = (error as { driverError?: { code?: string } })
            ?.driverError?.code;
          if (code === "23505") {
            throw new ConflictException(
              "این تصویر رسید قبلاً برای سفارش دیگری ثبت شده است.",
            );
          }
          throw error;
        }
        if (receiptAttachment) {
          const linked = await manager
            .getRepository(CommissionAttachment)
            .update(
              {
                id: receiptAttachment.id,
                commissionId: id,
                ownerKey: actorKey,
                status: "ready",
              },
              { status: "linked", messageId: `payment:${evidence.id}` },
            );
          if (!linked.affected)
            throw new ConflictException(
              "ثبت پیوست رسید هم‌زمان تغییر کرده است.",
            );
        }

        const nextLifecycle: CommissionLifecycle = {
          ...lifecycle,
          [input.kind === "deposit" ? "depositStatus" : "balanceStatus"]:
            "under_review",
          revision: lifecycle.revision + 1,
        };
        await commissions.update({ id }, { lifecycle: nextLifecycle });
        await this.enqueueSms(manager, {
          commissionId: id,
          operationId: input.operationId,
          eventType: "commission_receipt_submitted",
          lifecycleRevision: nextLifecycle.revision,
          recipients: recipientsForNotice({
            kind: "commission_receipt_submitted",
            targets: { customer: true, finance: true },
            ownerUserId: row.ownerKey.startsWith("user:")
              ? row.ownerKey.slice(5)
              : null,
            artistId: lifecycle.assignedArtistId,
          }),
        });
        return { result: this.toEvidenceSummary(evidence), duplicate: false };
      },
    );
    if (!outcome.duplicate)
      await this.notifyFinancialEvent(id, "commission_receipt_submitted", {
        customer: true,
        artist: true,
        finance: true,
      });
    return outcome.result;
  }

  /** Finance-only receipt access; commission.write and commission.assign do not grant it. */
  async listPaymentEvidence(actor: Actor, id: string) {
    this.requireAdminPermission(actor, "commission.finance.review");
    await this.requireRow(id);
    const rows = await this.commissions.manager
      .getRepository(CommissionPaymentEvidence)
      .find({ where: { commissionId: id }, order: { submittedAt: "DESC" } });
    return rows.map(({ receiptImage, receiptAttachmentId, ...row }) => ({
      ...row,
      receiptImage: receiptAttachmentId ? "" : receiptImage,
      receiptPath: receiptAttachmentId
        ? `/backend/commissions/${encodeURIComponent(id)}/payment-attachments/${encodeURIComponent(receiptAttachmentId)}`
        : null,
    }));
  }

  async listFinanceReceipts(
    actor: Actor,
    filters: {
      status?: "pending_review" | "verified" | "rejected";
      kind?: "deposit" | "balance";
      commissionId?: string;
    } = {},
  ) {
    this.requireAdminPermission(actor, "commission.finance.review");
    if (
      filters.status &&
      !["pending_review", "verified", "rejected"].includes(filters.status)
    )
      throw new BadRequestException("وضعیت رسید برای فیلتر معتبر نیست.");
    if (filters.kind && !["deposit", "balance"].includes(filters.kind))
      throw new BadRequestException("نوع پرداخت برای فیلتر معتبر نیست.");
    const repository = this.commissions.manager.getRepository(
      CommissionPaymentEvidence,
    );
    const query = repository
      .createQueryBuilder("e")
      .orderBy("e.submittedAt", "DESC")
      .take(200);
    if (filters.status)
      query.andWhere("e.status = :status", { status: filters.status });
    if (filters.kind) query.andWhere("e.kind = :kind", { kind: filters.kind });
    if (filters.commissionId)
      query.andWhere('e."commissionId" = :commissionId', {
        commissionId: filters.commissionId,
      });
    const rows = await query.getMany();
    return rows.map(({ receiptImage, receiptAttachmentId, ...row }) => ({
      ...row,
      receiptImage: receiptAttachmentId ? "" : receiptImage,
      receiptPath: receiptAttachmentId
        ? `/backend/commissions/${encodeURIComponent(row.commissionId)}/payment-attachments/${encodeURIComponent(receiptAttachmentId)}`
        : null,
    }));
  }

  private async paymentDue(
    manager: EntityManager,
    row: Commission,
    kind: "deposit" | "balance",
  ) {
    const lifecycle = this.lifecycle(row);
    if (
      lifecycle.blocked ||
      lifecycle.acceptedSpecificationRevision === null ||
      lifecycle.acceptedSpecificationRevision !==
        lifecycle.specificationRevision ||
      lifecycle.acceptedQuoteRevision === null ||
      lifecycle.acceptedQuoteRevision !== lifecycle.quoteRevision ||
      lifecycle.quoteRevision < 1
    ) {
      throw new ConflictException("پیشنهاد نهایی سفارش هنوز تأیید نشده است.");
    }
    const agreement = acceptedCommissionAgreement(
      row.payload,
      lifecycle.acceptedQuoteRevision,
    );
    if (agreement.quoteRevision !== lifecycle.acceptedQuoteRevision)
      throw new ConflictException("نسخه توافق مالی با سفارش سازگار نیست.");
    const events = await manager.getRepository(CommissionFinancialEvent).find({
      where: { commissionId: row.id },
    });
    const summary = calculateCommissionFinancialSummary(
      agreement,
      events,
      lifecycle.blocked,
    );
    return {
      amount: payableCommissionAmount(agreement, summary, kind),
      quoteRevision: agreement.quoteRevision,
    };
  }

  async reviewPaymentEvidence(
    actor: Actor,
    id: string,
    evidenceId: string,
    input: ReviewCommissionPaymentEvidenceDto,
  ): Promise<CommissionReceiptReviewResult> {
    this.requireAdminPermission(actor, "commission.finance.review");
    if (input.decision === "reject") {
      if (!input.reason)
        throw new BadRequestException("دلیل رد رسید الزامی است.");
      this.assertLocaleCopy(input.reason, "دلیل رد رسید");
    }
    const actorKey = this.identity.key(actor);
    const command = {
      type: "review_receipt",
      evidenceId,
      decision: input.decision,
      reason: input.reason,
      expectedRevision: input.expectedRevision,
    };
    const requestHash = createHash("sha256")
      .update(stableJson(command))
      .digest("hex");

    const outcome = await this.commissions.manager.transaction(
      async (manager) => {
        await this.markLifecycleWriter(manager);
        const commissions = manager.getRepository(Commission);
        const row = await commissions.findOne({
          where: { id },
          lock: { mode: "pessimistic_write" },
        });
        if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
        const lifecycle = this.lifecycle(row);
        const receipts = manager.getRepository(CommissionCommandReceipt);
        const prior = await receipts.findOne({
          where: { commissionId: id, operationId: input.operationId },
        });
        if (prior) {
          if (
            prior.actorKey !== actorKey ||
            prior.requestHash !== requestHash
          ) {
            throw new ConflictException(
              "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
            );
          }
          return {
            result: prior.result as CommissionReceiptReviewResult,
            duplicate: true,
          };
        }
        if (input.expectedRevision !== lifecycle.revision) {
          throw new ConflictException(
            "این سفارش تغییر کرده است. صفحه را تازه‌سازی و دوباره تلاش کنید.",
          );
        }

        const evidenceRepository = manager.getRepository(
          CommissionPaymentEvidence,
        );
        const evidence = await evidenceRepository.findOne({
          where: { id: evidenceId, commissionId: id },
          lock: { mode: "pessimistic_write" },
        });
        if (!evidence) throw new NotFoundException("رسید این سفارش پیدا نشد.");
        if (evidence.status !== "pending_review") {
          throw new ConflictException("این رسید قبلاً بررسی شده است.");
        }
        if (evidence.receiptAttachmentId) {
          const attachment = await manager
            .getRepository(CommissionAttachment)
            .findOne({
              where: {
                id: evidence.receiptAttachmentId,
                commissionId: id,
                purpose: "payment_receipt",
                status: "linked",
              },
              lock: { mode: "pessimistic_write" },
            });
          if (
            !attachment ||
            !attachment.contentHash ||
            attachment.contentHash !== evidence.receiptHash
          )
            throw new ConflictException(
              "فایل رسید خصوصی با سابقه سفارش سازگار نیست.",
            );
        } else {
          assertReceiptImage(evidence.receiptImage);
          if (receiptHash(evidence.receiptImage) !== evidence.receiptHash)
            throw new ConflictException("اعتبار تصویر رسید قابل تأیید نیست.");
        }
        const payment = await this.paymentDue(manager, row, evidence.kind);
        const lifecycleStatus =
          evidence.kind === "deposit"
            ? lifecycle.depositStatus
            : lifecycle.balanceStatus;
        const amountMatches =
          payment.amount === evidence.amountToman &&
          (evidence.submittedAmountToman === null ||
            evidence.submittedAmountToman === payment.amount);
        if (
          payment.quoteRevision !== evidence.quoteRevision ||
          lifecycleStatus !== "under_review" ||
          (input.decision === "approve" && !amountMatches)
        ) {
          throw new ConflictException(
            "رسید با مبلغ یا پیشنهاد فعال سفارش مطابقت ندارد.",
          );
        }

        const now = new Date();
        const status = input.decision === "approve" ? "verified" : "rejected";
        evidence.status = status;
        evidence.reviewedBy = actorKey;
        evidence.reviewedAt = now;
        evidence.rejectionReason =
          input.decision === "reject" ? input.reason! : null;
        evidence.audit = [
          ...evidence.audit,
          {
            action:
              input.decision === "approve"
                ? "receipt_verified"
                : "receipt_rejected",
            actorKey,
            at: now.toISOString(),
            operationId: input.operationId,
            reason: input.decision === "reject" ? input.reason : undefined,
          },
        ];
        await evidenceRepository.save(evidence);

        if (input.decision === "approve") {
          const eventRepository = manager.getRepository(
            CommissionFinancialEvent,
          );
          const priorEvent = await eventRepository.findOne({
            where: { evidenceId: evidence.id },
          });
          if (priorEvent)
            throw new ConflictException(
              "این رسید قبلاً در دفتر مالی ثبت شده است.",
            );
          try {
            await eventRepository.save(
              eventRepository.create({
                commissionId: id,
                eventType: "payment_verified",
                kind: evidence.kind,
                amountToman: payment.amount,
                idempotencyKey: `receipt:${evidence.id}`,
                providerReference: evidence.bankReference
                  ? `bank:${evidence.bankReference}`
                  : null,
                attemptId: evidence.paymentAttemptId,
                evidenceId: evidence.id,
                refundId: null,
                actorKey,
                reason: null,
                details: {
                  quoteRevision: evidence.quoteRevision,
                  bankReference: evidence.bankReference,
                  transferDate: evidence.transferDate?.toISOString() ?? null,
                  reviewedAt: now.toISOString(),
                },
              }),
            );
          } catch (error) {
            const code = (error as { driverError?: { code?: string } })
              ?.driverError?.code;
            if (code === "23505")
              throw new ConflictException(
                "شناسه بانکی یا رسید قبلاً در دفتر مالی ثبت شده است.",
              );
            throw error;
          }
          if (evidence.paymentAttemptId) {
            await manager.getRepository(CommissionPaymentAttempt).update(
              { id: evidence.paymentAttemptId, commissionId: id },
              {
                status: "verified",
                providerReference: evidence.bankReference
                  ? `bank:${evidence.bankReference}`
                  : null,
              },
            );
          }
        } else if (evidence.paymentAttemptId) {
          await manager.getRepository(CommissionPaymentAttempt).update(
            {
              id: evidence.paymentAttemptId,
              commissionId: id,
              status: "under_review",
            },
            { status: "failed", failureCode: "receipt_rejected" },
          );
        }

        const nextLifecycle: CommissionLifecycle = {
          ...lifecycle,
          [evidence.kind === "deposit" ? "depositStatus" : "balanceStatus"]:
            status,
          revision: lifecycle.revision + 1,
        };
        await commissions.update({ id }, { lifecycle: nextLifecycle });
        const result: CommissionReceiptReviewResult = {
          evidenceId,
          status,
          lifecycle: nextLifecycle,
          revision: nextLifecycle.revision,
        };
        await receipts.save(
          receipts.create({
            commissionId: id,
            operationId: input.operationId,
            actorKey,
            requestHash,
            command,
            result,
          }),
        );
        const approved = input.decision === "approve";
        const kind = approved
          ? evidence.kind === "deposit"
            ? "commission_receipt_approved"
            : "commission_settlement_verified"
          : "commission_receipt_rejected";
        await this.enqueueSms(manager, {
          commissionId: id,
          operationId: input.operationId,
          eventType: kind,
          lifecycleRevision: nextLifecycle.revision,
          recipients: recipientsForNotice({
            kind,
            targets: {
              customer: true,
              artist: approved,
              finance: true,
            },
            ownerUserId: row.ownerKey.startsWith("user:")
              ? row.ownerKey.slice(5)
              : null,
            artistId: nextLifecycle.assignedArtistId,
          }),
        });
        return { result, duplicate: false };
      },
    );
    if (!outcome.duplicate)
      await this.notifyFinancialEvent(
        id,
        input.decision === "approve"
          ? "commission_receipt_approved"
          : "commission_receipt_rejected",
        { customer: true, artist: true, finance: true },
      );
    return outcome.result;
  }

  async beginReview(actor: Actor, id: string) {
    this.requireAdminPermission(actor, "commission.write");
    const row = await this.requireRow(id);
    await this.executeCommand(actor, id, {
      operationId: randomUUID(),
      expectedRevision: this.lifecycle(row).revision,
      command: { type: "start_review" },
    });
    return this.getAdmin(actor, id);
  }

  async decide(actor: Actor, id: string, input: CommissionDecideDto) {
    this.requireAdminPermission(actor, "commission.write");
    const row = await this.requireRow(id);
    await this.executeCommand(actor, id, {
      operationId: randomUUID(),
      expectedRevision: this.lifecycle(row).revision,
      command: {
        type: "decide",
        decision: input.decision,
        reason: input.reason,
        alternative: input.alternative,
        change: input.change,
      },
    });
    return this.getAdmin(actor, id);
  }

  async addArtistMessage(
    actor: Actor,
    id: string,
    body: LocaleCopy,
    internal?: boolean,
    operationId?: string,
  ) {
    this.requireAdminPermission(actor, "commission.write");
    const { row, previous, next } = await this.mutateCommission(
      id,
      (current) =>
        addCommissionMessage(current, {
          author: "artist",
          body,
          internal,
          operationId,
        }),
      undefined,
      async (manager, _current, _changed, locked) => {
        if (internal) return;
        const ownerUserId = locked.ownerKey.startsWith("user:")
          ? locked.ownerKey.slice(5)
          : null;
        if (!ownerUserId) return;
        await this.enqueueSms(manager, {
          commissionId: id,
          operationId: operationId ?? "message",
          eventType: "commission.message",
          aggregate: true,
          recipients: [
            {
              userId: ownerUserId,
              role: "customer",
              templateKey: "commission.message.customer",
            },
          ],
        });
      },
    );
    if (!internal && previous !== next) {
      try {
        await this.notices.createForOwner(
          row.ownerKey,
          "commission_message",
          id,
          next.messages.at(-1)?.id,
        );
      } catch {
        // The append already committed. Do not report it as a failed send
        // or encourage another append because notification delivery failed.
        this.logger.warn(`Commission message notice failed: ${id}`);
      }
    }
    return this.toAdmin({ ...row, payload: next });
  }

  /**
   * The storefront workshop UI's own message box, for a maker/artist who
   * reaches commissions through `apps/storefront` rather than the admin
   * dashboard. Reuses `addArtistMessage`'s lock-protected append so both
   * surfaces write through the same safe path. `addArtistMessage` returns
   * the Admin DTO (`toAdmin`'s shape, with the full commission nested
   * under `.payload`) for the admin dashboard's own contract - the
   * storefront's commissions controller returns a plain `MakingCommission`
   * everywhere else (see `saveWorkshop` below), so this extracts `.payload`
   * to match that contract instead of leaking the Admin DTO shape.
   */
  async addWorkshopMessage(
    actor: Actor,
    id: string,
    body: LocaleCopy,
    internal?: boolean,
    operationId?: string,
  ): Promise<MakingCommission> {
    this.requireSignedIn(actor);
    if (internal) {
      throw new ForbiddenException(
        "یادداشت داخلی فقط از مسیر مجاز مدیریت ثبت می‌شود.",
      );
    }
    const { row, previous, next } = await this.mutateCommission(
      id,
      (current) =>
        addCommissionMessage(current, {
          author: "artist",
          body,
          internal,
          operationId,
        }),
      (currentRow) => this.assertAssignedArtist(actor, currentRow),
      async (manager, _current, _changed, locked) => {
        const ownerUserId = locked.ownerKey.startsWith("user:")
          ? locked.ownerKey.slice(5)
          : null;
        if (!ownerUserId) return;
        await this.enqueueSms(manager, {
          commissionId: id,
          operationId: operationId ?? "message",
          eventType: "commission.message",
          aggregate: true,
          recipients: [
            {
              userId: ownerUserId,
              role: "customer",
              templateKey: "commission.message.customer",
            },
          ],
        });
      },
    );
    if (!internal && previous !== next) {
      try {
        await this.notices.createForOwner(
          row.ownerKey,
          "commission_message",
          id,
          next.messages.at(-1)?.id,
        );
      } catch {
        this.logger.warn(`Commission message notice failed: ${id}`);
      }
    }
    return this.toWorkshop(next, this.lifecycle(row));
  }

  async saveAdmin(actor: Actor, id: string, payload: MakingCommission) {
    this.requireAdminPermission(actor, "commission.write");
    const { row, previous, next } = await this.mutateCommission(
      id,
      (current) => {
        this.assertNoWorkflowPayloadWrite(current, payload);
        return {
          ...current,
          title: payload.title,
          customerName: payload.customerName,
          brief: payload.brief,
          updatedAt: Date.now(),
        };
      },
    );
    await this.emitStageNotice(row.ownerKey, previous.stage, next.stage, id);
    return this.toAdmin({ ...row, payload: next });
  }

  /**
   * Apply a lifecycle intent against the row-locked server state. The caller
   * may choose the command and supply an expected revision, but cannot supply
   * the resulting phase, payment state, or actor. Receipts make retries safe.
   */
  async executeCommand(
    actor: Actor,
    id: string,
    request: CommissionCommandRequest,
  ): Promise<CommissionCommandResult> {
    this.requireSignedIn(actor);
    const command = this.validateCommand(request.command);
    const actorKey = this.identity.key(actor);
    const requestHash = createHash("sha256")
      .update(stableJson(command))
      .digest("hex");
    let stageNotice: ReturnType<typeof noticeForStageChange> = null;
    let ownerKey = "";
    let assignedNoticeArtist: string | null = null;
    const result = await this.commissions.manager.transaction(
      async (manager) => {
        await this.markLifecycleWriter(manager);
        const commissions = manager.getRepository(Commission);
        const row = await commissions.findOne({
          where: { id },
          lock: { mode: "pessimistic_write" },
        });
        if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");

        const lifecycle = this.lifecycle(row);
        this.authorizeCommand(actor, row, command);

        const receipts = manager.getRepository(CommissionCommandReceipt);
        const prior = await receipts.findOne({
          where: { commissionId: id, operationId: request.operationId },
        });
        if (prior) {
          if (
            prior.actorKey !== actorKey ||
            prior.requestHash !== requestHash
          ) {
            throw new ConflictException(
              "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
            );
          }
          return prior.result as CommissionCommandResult;
        }
        if (request.expectedRevision !== lifecycle.revision) {
          throw new ConflictException(
            "این سفارش تغییر کرده است. صفحه را تازه‌سازی و دوباره تلاش کنید.",
          );
        }

        const nextLifecycle = {
          ...lifecycle,
          reconciliation: [...lifecycle.reconciliation],
        };
        let payload = this.toCommission(row.payload);
        switch (command.type) {
          case "assign": {
            this.requireAdminPermission(actor, "commission.assign");
            if (
              ["delivered", "declined", "cancelled"].includes(lifecycle.phase)
            ) {
              throw new ConflictException(
                "برای سفارش پایان‌یافته امکان تغییر مسئول وجود ندارد.",
              );
            }
            if (!command.reason?.fa?.trim() && !command.reason?.en?.trim())
              throw new BadRequestException(
                "دلیل تخصیص یا واگذاری مجدد الزامی است.",
              );
            let artistName: string | null = null;
            if (command.artistId) {
              const rows = (await manager.query(
                `
                SELECT u."id",u."name",u."status",ap."available",ap."unavailableUntil",ap."capacity"
                FROM "User" u JOIN "ArtistProfile" ap ON ap."artistId"=u."id"
                WHERE u."id"=$1 AND u."role"='artist' FOR UPDATE OF u,ap
              `,
                [command.artistId],
              )) as Array<{
                id: string;
                name: string;
                status: string;
                available: boolean;
                unavailableUntil: Date | null;
                capacity: number;
              }>;
              const artist = rows[0];
              if (!artist) throw new BadRequestException("هنرمند معتبر نیست.");
              if (
                artist.status !== "active" ||
                !artist.available ||
                (artist.unavailableUntil &&
                  new Date(artist.unavailableUntil).getTime() > Date.now())
              )
                throw new ConflictException(
                  "هنرمند در حال حاضر در دسترس نیست.",
                );
              const activeCountRows = (await manager.query(
                `SELECT count(*)::int AS count FROM "Commission" WHERE "lifecycle"->>'assignedArtistId'=$1 AND id<>$2 AND COALESCE("lifecycle"->>'phase','') NOT IN ('delivered','declined','cancelled')`,
                [artist.id, id],
              )) as Array<{ count: number }>;
              if (Number(activeCountRows[0]?.count ?? 0) >= artist.capacity)
                throw new ConflictException(
                  "ظرفیت هم‌زمان این هنرمند تکمیل است.",
                );
              if (row.categoryId) {
                const matches = (await manager.query(
                  `SELECT EXISTS(
                  SELECT 1 FROM "ArtistSpecialty" s JOIN "Category" cat ON cat.id=s."categoryId"
                  JOIN "Category" requested ON requested.id=$2
                  WHERE s."artistId"=$1 AND cat.active=true
                    AND (cat.id=requested.id OR cat.id=requested."parentId" OR cat."parentId"=requested.id)
                ) AS ok`,
                  [artist.id, row.categoryId],
                )) as Array<{ ok: boolean }>;
                if (!matches[0]?.ok)
                  throw new ConflictException(
                    "تخصص این هنرمند با دسته سفارش هم‌خوانی ندارد.",
                  );
              }
              artistName = artist.name;
              payload = { ...payload, artistName };
            }
            nextLifecycle.assignedArtistId = command.artistId;
            assignedNoticeArtist = command.artistId;
            nextLifecycle.reconciliation = nextLifecycle.reconciliation.filter(
              (item) => item !== "assignment_unverified",
            );
            if (!command.artistId)
              nextLifecycle.reconciliation.push("assignment_unverified");
            nextLifecycle.blocked = nextLifecycle.reconciliation.length > 0;
            await manager.query(
              `INSERT INTO "CommissionAssignment" ("commissionId","previousArtistId","artistId","actorKey","source","reason","operationId") VALUES ($1,$2,$3,$4,$5,$6,$7)`,
              [
                id,
                lifecycle.assignedArtistId,
                command.artistId,
                actorKey,
                command.artistId ? "manual" : "unassigned",
                command.reason.fa?.trim() || command.reason.en?.trim(),
                request.operationId,
              ],
            );
            break;
          }
          case "start_review": {
            this.requireOperationalActor(actor, row);
            if (lifecycle.phase !== "submitted" || lifecycle.blocked) {
              throw new ConflictException(
                "این سفارش هنوز برای شروع بررسی آماده نیست.",
              );
            }
            payload = beginCommissionReview(payload);
            if (payload === this.toCommission(row.payload)) {
              throw new ConflictException(
                "مرحله فعلی اجازه شروع بررسی را نمی‌دهد.",
              );
            }
            nextLifecycle.phase = "review";
            stageNotice = noticeForStageChange(
              this.toCommission(row.payload).stage,
              payload.stage,
            );
            break;
          }
          case "decide": {
            this.requireOperationalActor(actor, row);
            if (lifecycle.phase !== "review" || lifecycle.blocked) {
              throw new ConflictException(
                "این سفارش در مرحله بررسی قابل تصمیم‌گیری نیست.",
              );
            }
            if (command.decision === "request_change" && !command.change) {
              throw new BadRequestException(
                "جزئیات تغییر درخواستی الزامی است.",
              );
            }
            if (
              command.decision === "offer_alternative" &&
              !command.alternative
            ) {
              throw new BadRequestException("متن پیشنهاد جایگزین الزامی است.");
            }
            payload = artistDecideCommission(
              payload,
              command.decision,
              command,
            );
            nextLifecycle.phase =
              command.decision === "approve"
                ? "quote"
                : command.decision === "decline"
                  ? "declined"
                  : "review";
            stageNotice = noticeForStageChange(
              this.toCommission(row.payload).stage,
              payload.stage,
            );
            break;
          }
          case "cancel": {
            this.requireOwnedActor(actor, row);
            if (!["submitted", "review", "quote"].includes(lifecycle.phase)) {
              throw new ConflictException(
                "برای انصراف در این مرحله باید درخواست بررسی شود.",
              );
            }
            if (
              Array.isArray(payload.payments) &&
              payload.payments.length > 0
            ) {
              throw new ConflictException(
                "وجود سابقه پرداخت نیازمند بررسی مسئول مربوطه است.",
              );
            }
            if (
              lifecycle.depositStatus !== "pending" ||
              lifecycle.balanceStatus !== "pending"
            ) {
              throw new ConflictException(
                "وجود وضعیت پرداخت نیازمند بررسی مسئول مربوطه است.",
              );
            }
            nextLifecycle.phase = "cancelled";
            nextLifecycle.blocked = true;
            break;
          }
        }

        nextLifecycle.revision += 1;
        payload = {
          ...payload,
          updatedAt: Math.max(Date.now(), payload.updatedAt + 1),
        };
        await commissions.update({ id }, { lifecycle: nextLifecycle, payload });
        ownerKey = row.ownerKey;
        const saved: CommissionCommandResult = {
          lifecycle: nextLifecycle,
          revision: nextLifecycle.revision,
        };
        await receipts.save(
          receipts.create({
            commissionId: id,
            operationId: request.operationId,
            actorKey,
            requestHash,
            command,
            result: saved,
          }),
        );
        if (command.type === "assign") {
          const previousArtistId = lifecycle.assignedArtistId;
          if (previousArtistId && previousArtistId !== command.artistId)
            await this.smsNotifications?.suppressPendingForUser(
              manager,
              id,
              previousArtistId,
            );
          const recipients: NotificationRecipient[] = [];
          if (command.artistId)
            recipients.push({
              userId: command.artistId,
              role: "artist",
              templateKey: previousArtistId
                ? "commission.reassigned.artist"
                : "commission.assigned.artist",
            });
          else
            recipients.push({
              userId: null,
              role: "manager",
              templateKey: "commission.unassigned.manager",
            });
          if (previousArtistId && previousArtistId !== command.artistId)
            recipients.push({
              userId: previousArtistId,
              role: "artist_former",
              templateKey: "commission.reassigned.previous",
            });
          await this.enqueueSms(manager, {
            commissionId: id,
            operationId: request.operationId,
            eventType: "commission.assign",
            lifecycleRevision: nextLifecycle.revision,
            recipients,
          });
        }
        return saved;
      },
    );

    if (stageNotice) {
      try {
        await this.notices.createForOwner(ownerKey, stageNotice, id);
      } catch {
        this.logger.warn(`Commission command notice failed: ${id}`);
      }
    }
    if (assignedNoticeArtist) {
      try {
        await this.notices.createForOwner(
          `user:${assignedNoticeArtist}`,
          "commission_assigned",
          id,
        );
      } catch {
        this.logger.warn(`Commission assignment notice failed: ${id}`);
      }
    }
    return result;
  }

  /**
   * Versioned specification and quote commands. The commission row is the
   * serialization point: versions, decisions, lifecycle revisions and the
   * accepted immutable snapshot commit together under one lock.
   */
  async executeNegotiation(
    actor: Actor,
    id: string,
    request: CommissionNegotiationDto,
  ) {
    this.requireSignedIn(actor);
    const command = this.validateNegotiationCommand(request.command);
    const actorKey = this.identity.key(actor);
    const requestHash = createHash("sha256")
      .update(stableJson(command))
      .digest("hex");
    let notificationOwner: string | null = null;
    let expiredQuote = false;
    const saved = await this.commissions.manager.transaction(
      async (manager) => {
        await this.markLifecycleWriter(manager);
        const repo = manager.getRepository(Commission);
        const row = await repo.findOne({
          where: { id },
          lock: { mode: "pessimistic_write" },
        });
        if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
        const lifecycle = this.lifecycle(row);
        const receipts = manager.getRepository(CommissionCommandReceipt);
        const prior = await receipts.findOne({
          where: { commissionId: id, operationId: request.operationId },
        });
        if (prior) {
          if (prior.actorKey !== actorKey || prior.requestHash !== requestHash)
            throw new ConflictException(
              "شناسه عملیات قبلاً برای درخواست دیگری استفاده شده است.",
            );
          expiredQuote =
            (prior.result as { expired?: boolean }).expired === true;
          return prior.result;
        }
        if (request.expectedRevision !== lifecycle.revision)
          throw new ConflictException(
            "این سفارش تغییر کرده است. صفحه را تازه‌سازی و دوباره تلاش کنید.",
          );

        const payload = this.toCommission(row.payload);
        const specifications = [...(payload.specifications ?? [])];
        const quotes = [...(payload.quotes ?? [])];
        const customerDecision =
          command.type === "decide_specification" ||
          command.type === "decide_quote";
        if (customerDecision) this.requireOwnedActor(actor, row);
        else this.requireOperationalActor(actor, row);

        const now = Date.now();
        const nextLifecycle: CommissionLifecycle = {
          ...lifecycle,
          revision: lifecycle.revision + 1,
        };
        let result: Record<string, unknown> = {};
        if (command.type === "submit_specification") {
          if (lifecycle.phase !== "review")
            throw new ConflictException(
              "مشخصات در مرحله فعلی قابل ارسال نیست.",
            );
          const previousSpecification = specifications.at(-1);
          if (
            previousSpecification &&
            previousSpecification.status !== "changes_requested"
          )
            throw new ConflictException(
              "پیش از ارسال نسخه تازه، مشتری باید اصلاح نسخه فعلی را درخواست کند.",
            );
          const revision = lifecycle.specificationRevision + 1;
          specifications.push({
            revision,
            fields: command.fields,
            status: "submitted",
            authorId: actor.user!.id,
            submittedAt: now,
            decisions: [],
          });
          nextLifecycle.specificationRevision = revision;
          payload.stage = "feasibility";
          payload.nextActor = "customer";
          result = {
            specification: specifications.at(-1),
            lifecycle: nextLifecycle,
          };
        } else if (command.type === "decide_specification") {
          const latest = specifications.at(-1);
          if (
            !latest ||
            latest.revision !== command.revision ||
            latest.status !== "submitted" ||
            lifecycle.specificationRevision !== command.revision
          )
            throw new ConflictException("نسخه مشخصات دیگر قابل بررسی نیست.");
          const decision =
            command.decision === "accept" ? "accepted" : "changes_requested";
          latest.status = decision;
          latest.decisions.push({
            actorId: actor.user!.id,
            decision,
            reason: command.reason,
            at: now,
          });
          if (command.decision === "accept")
            nextLifecycle.acceptedSpecificationRevision = latest.revision;
          payload.stage = "feasibility";
          payload.nextActor =
            command.decision === "accept" ? "artist" : "artist";
          result = { specification: latest, lifecycle: nextLifecycle };
        } else if (command.type === "submit_quote") {
          if (lifecycle.phase !== "review" && lifecycle.phase !== "quote")
            throw new ConflictException(
              "در این مرحله ارسال پیشنهاد تازه مجاز نیست.",
            );
          if (
            !Number.isSafeInteger(command.artworkAmount) ||
            command.artworkAmount <= 0 ||
            !Number.isSafeInteger(command.depositAmount) ||
            command.depositAmount <= 0 ||
            (command.shippingAmount !== null &&
              (!Number.isSafeInteger(command.shippingAmount) ||
                command.shippingAmount < 0)) ||
            !Number.isSafeInteger(command.productionDays) ||
            command.productionDays < 1 ||
            !Number.isSafeInteger(command.validUntil) ||
            command.validUntil <= now ||
            !command.deliveryWindow.trim()
          )
            throw new BadRequestException(
              "مبلغ، زمان یا اعتبار پیشنهاد معتبر نیست.",
            );
          if (command.shippingAmount === null && !command.shippingTerms?.trim())
            throw new BadRequestException(
              "هزینه ارسال یا شرایط توافق‌شده آن را مشخص کنید.",
            );
          const totalAmount =
            command.artworkAmount + (command.shippingAmount ?? 0);
          if (
            !Number.isSafeInteger(totalAmount) ||
            command.depositAmount > totalAmount
          )
            throw new BadRequestException(
              "جمع مبلغ یا بیعانه پیشنهاد معتبر نیست.",
            );
          const specificationRevision = command.specificationRevision;
          if (command.specificationFields) {
            if (
              !Number.isSafeInteger(specificationRevision) ||
              specificationRevision !== lifecycle.specificationRevision + 1
            )
              throw new ConflictException(
                "نسخه مشخصات پیشنهاد با وضعیت سفارش هماهنگ نیست.",
              );
            specifications.push({
              revision: specificationRevision,
              fields: command.specificationFields,
              status: "submitted",
              authorId: actor.user!.id,
              submittedAt: now,
              decisions: [],
            });
            nextLifecycle.specificationRevision = specificationRevision;
          } else if (
            specificationRevision !== lifecycle.acceptedSpecificationRevision
          ) {
            throw new ConflictException(
              "ابتدا نسخه مشخصات را تأیید کنید یا همراه پیشنهاد ارسال کنید.",
            );
          }
          const previous = quotes.at(-1);
          if (previous && previous.status === "pending")
            throw new ConflictException(
              "پیش از ارسال پیشنهاد تازه، مشتری باید بازنگری پیشنهاد فعلی را درخواست کند.",
            );
          if (previous && previous.status !== "accepted")
            previous.status = "superseded";
          const revision = lifecycle.quoteRevision + 1;
          const quote: CommissionQuoteVersion = {
            revision,
            specificationRevision,
            artworkAmount: command.artworkAmount,
            depositAmount: command.depositAmount,
            balanceAmount: totalAmount - command.depositAmount,
            shippingAmount: command.shippingAmount,
            shippingTerms: command.shippingTerms,
            totalAmount,
            currency: "IRR",
            unit: "rial",
            productionDays: command.productionDays,
            deliveryWindow: command.deliveryWindow.trim(),
            validUntil: command.validUntil,
            explanation: command.explanation,
            status: "pending",
            authorId: actor.user!.id,
            submittedAt: now,
            decisions: [],
          };
          quotes.push(quote);
          nextLifecycle.quoteRevision = revision;
          nextLifecycle.phase = "quote";
          payload.stage = "quote";
          payload.nextActor = "customer";
          result = { quote, lifecycle: nextLifecycle };
        } else {
          const latest = quotes.at(-1);
          if (
            !latest ||
            latest.revision !== command.revision ||
            latest.status !== "pending" ||
            lifecycle.quoteRevision !== command.revision
          )
            throw new ConflictException(
              "این پیشنهاد دیگر نسخه قابل اقدام نیست.",
            );
          if (latest.validUntil <= now) {
            latest.status = "expired";
            expiredQuote = true;
            nextLifecycle.revision += 1;
            result = { quote: latest, lifecycle: nextLifecycle, expired: true };
          } else if (command.decision === "accept") {
            if (
              latest.specificationRevision !==
              lifecycle.acceptedSpecificationRevision
            ) {
              const spec = specifications.find(
                (item) => item.revision === latest.specificationRevision,
              );
              if (
                !spec ||
                spec.status !== "submitted" ||
                command.type !== "decide_quote"
              )
                throw new ConflictException(
                  "نسخه مشخصات پیشنهاد قابل تأیید نیست.",
                );
              spec.status = "accepted";
              spec.decisions.push({
                actorId: actor.user!.id,
                decision: "accepted",
                at: now,
              });
              nextLifecycle.acceptedSpecificationRevision = spec.revision;
            }
            if (latest.totalAmount % 10 || latest.depositAmount % 10)
              throw new ConflictException(
                "برای اتصال به پرداخت فعلی، مبلغ باید مضربی از ۱۰ ریال باشد.",
              );
            latest.status = "accepted";
            nextLifecycle.acceptedQuoteRevision = latest.revision;
            nextLifecycle.phase = "deposit";
            payload.stage = "approval_deposit";
            payload.nextActor = "customer";
            const specification = specifications.find(
              (item) => item.revision === latest.specificationRevision,
            )!;
            payload.approvedSnapshot = {
              approvedAt: now,
              specification: structuredClone(specification.fields),
              quote: {
                specification: {
                  fa: JSON.stringify(specification.fields),
                  en: JSON.stringify(specification.fields),
                },
                artistName: payload.artistName,
                priceToman: latest.totalAmount / 10,
                depositToman: latest.depositAmount / 10,
                completionWindow: {
                  fa: latest.deliveryWindow,
                  en: latest.deliveryWindow,
                },
                currency: "IRR",
                totalRial: latest.totalAmount,
                depositRial: latest.depositAmount,
                shippingRial: latest.shippingAmount,
                shippingTerms: latest.shippingTerms,
                productionDays: latest.productionDays,
                deliveryWindow: latest.deliveryWindow,
                quoteRevision: latest.revision,
                specificationRevision: latest.specificationRevision,
              },
            };
          } else {
            latest.status = "changes_requested";
            payload.nextActor = "artist";
          }
          if (!expiredQuote) {
            latest.decisions.push({
              actorId: actor.user!.id,
              decision:
                command.decision === "accept"
                  ? "accepted"
                  : "changes_requested",
              reason: command.reason,
              at: now,
            });
            result = { quote: latest, lifecycle: nextLifecycle };
          }
        }
        payload.specifications = specifications;
        payload.quotes = quotes;
        payload.updatedAt = Math.max(now, payload.updatedAt + 1);
        await repo.update({ id }, { lifecycle: nextLifecycle, payload });
        result.lifecycle = nextLifecycle;
        await receipts.save(
          receipts.create({
            commissionId: id,
            operationId: request.operationId,
            actorKey,
            requestHash,
            command,
            result,
          }),
        );
        notificationOwner = customerDecision
          ? lifecycle.assignedArtistId
            ? `user:${lifecycle.assignedArtistId}`
            : null
          : row.ownerKey;
        const ownerUserId = row.ownerKey.startsWith("user:")
          ? row.ownerKey.slice(5)
          : null;
        const artistId = lifecycle.assignedArtistId;
        const recipients: NotificationRecipient[] = [];
        if (command.type === "submit_specification" && ownerUserId)
          recipients.push({
            userId: ownerUserId,
            role: "customer",
            templateKey: "commission.specification.submitted",
          });
        if (command.type === "decide_specification" && artistId)
          recipients.push({
            userId: artistId,
            role: "artist",
            templateKey:
              command.decision === "accept"
                ? "commission.specification.accepted"
                : "commission.specification.changes",
          });
        if (command.type === "submit_quote" && ownerUserId)
          recipients.push({
            userId: ownerUserId,
            role: "customer",
            templateKey: "commission.quote.submitted",
          });
        if (command.type === "decide_quote") {
          if (expiredQuote && ownerUserId)
            recipients.push({
              userId: ownerUserId,
              role: "customer",
              templateKey: "commission.quote.expired",
            });
          else if (command.decision === "accept" && ownerUserId)
            recipients.push({
              userId: ownerUserId,
              role: "customer",
              templateKey: "commission.quote.accepted",
            });
          else if (artistId)
            recipients.push({
              userId: artistId,
              role: "artist",
              templateKey: "commission.quote.changes",
            });
        }
        await this.enqueueSms(manager, {
          commissionId: id,
          operationId: request.operationId,
          eventType: command.type,
          lifecycleRevision: nextLifecycle.revision,
          recipients,
        });
        return result;
      },
    );
    if (notificationOwner) {
      try {
        await this.notices.createForOwner(
          notificationOwner,
          "commission_quote",
          id,
        );
      } catch {
        this.logger.warn(`Commission negotiation notice failed: ${id}`);
      }
    }
    if (expiredQuote)
      throw new ConflictException("اعتبار این پیشنهاد پایان یافته است.");
    return saved;
  }

  private validateNegotiationCommand(
    input: CommissionNegotiationCommand,
  ): CommissionNegotiationCommand {
    if (!input || typeof input !== "object")
      throw new BadRequestException("دستور مذاکره معتبر نیست.");
    if (input.type === "submit_specification") {
      if (
        !input.fields ||
        typeof input.fields !== "object" ||
        Array.isArray(input.fields) ||
        stableJson(input.fields).length > 20_000
      )
        throw new BadRequestException("مشخصات سفارش معتبر نیست.");
      return input;
    }
    if (
      input.type === "decide_specification" ||
      input.type === "decide_quote"
    ) {
      if (
        !Number.isSafeInteger(input.revision) ||
        input.revision < 1 ||
        !["accept", "request_changes"].includes(input.decision)
      )
        throw new BadRequestException("تصمیم نسخه معتبر نیست.");
      if (
        input.decision === "request_changes" &&
        (typeof input.reason !== "string" ||
          !input.reason.trim() ||
          input.reason.length > 2000)
      )
        throw new BadRequestException("برای درخواست اصلاح، دلیل الزامی است.");
      return input;
    }
    if (input.type === "submit_quote") {
      if (
        !Number.isSafeInteger(input.specificationRevision) ||
        input.specificationRevision < 1 ||
        (input.explanation !== undefined &&
          (typeof input.explanation !== "string" ||
            input.explanation.length > 2000)) ||
        (input.shippingTerms !== null &&
          input.shippingTerms !== undefined &&
          (typeof input.shippingTerms !== "string" ||
            input.shippingTerms.length > 500))
      )
        throw new BadRequestException("توضیحات پیشنهاد بیش از حد طولانی است.");
      if (
        typeof input.deliveryWindow !== "string" ||
        !input.deliveryWindow.trim() ||
        input.deliveryWindow.length > 300
      )
        throw new BadRequestException("بازه تحویل معتبر نیست.");
      return input;
    }
    throw new BadRequestException("دستور مذاکره پشتیبانی نمی‌شود.");
  }

  /**
   * Every write here was read -> compute `next` in JS -> blind update(),
   * with no lock of any kind — two concurrent writers (two admins, or an
   * admin and the customer messaging at once) could both read the same
   * row, and whichever update() landed second silently clobbered the
   * first's message/stage/audit entry with an older snapshot (lost
   * update). A row lock inside a transaction serializes concurrent
   * mutations of the same commission instead: the second writer's
   * `SELECT ... FOR UPDATE` blocks until the first transaction commits,
   * then reads the genuinely-current row — the same pattern
   * `OrdersService` already uses for order rows. (An optimistic
   * updatedAt-matches retry was tried first; two writers racing in close
   * lockstep could keep re-colliding past a bounded retry count — this
   * doesn't have that failure mode.)
   */
  private async mutateCommission(
    id: string,
    mutate: (current: MakingCommission, row: Commission) => MakingCommission,
    guard?: (row: Commission) => void,
    after?: (
      manager: EntityManager,
      current: MakingCommission,
      next: MakingCommission,
      row: Commission,
    ) => Promise<void>,
  ): Promise<{
    row: Commission;
    previous: MakingCommission;
    next: MakingCommission;
  }> {
    return this.commissions.manager.transaction(async (manager) => {
      await this.markLifecycleWriter(manager);
      const row = await manager.getRepository(Commission).findOne({
        where: { id },
        lock: { mode: "pessimistic_write" },
      });
      if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
      guard?.(row);
      const current = this.toCommission(row.payload);
      const changed = mutate(current, row);
      const next =
        changed === current
          ? current
          : {
              ...changed,
              updatedAt: Math.max(Date.now(), current.updatedAt + 1),
            };
      if (next !== current) {
        await manager.getRepository(Commission).update(
          { id },
          {
            payload: next,
            // Claim any lifecycle-null row created by the old API during
            // migration. This closes the old writer after cutover and keeps
            // its legacy workflow/payment flags in the blocked classifier.
            lifecycle: row.lifecycle ?? this.lifecycle(row),
          },
        );
        if (after) await after(manager, current, next, row);
      }
      return { row, previous: current, next };
    });
  }

  private lifecycle(
    row: Pick<Commission, "lifecycle" | "payload">,
  ): CommissionLifecycle {
    return row.lifecycle ?? classifyLegacyCommission(row.payload).lifecycle;
  }

  private async markLifecycleWriter(manager: EntityManager) {
    await manager.query(
      "SELECT set_config('rad.commission_lifecycle_writer', 'v2', true)",
    );
  }

  private toEvidenceSummary(
    evidence: CommissionPaymentEvidence,
  ): CommissionPaymentEvidenceSummary {
    return {
      id: evidence.id,
      commissionId: evidence.commissionId,
      kind: evidence.kind,
      amountToman: evidence.amountToman,
      quoteRevision: evidence.quoteRevision,
      status: evidence.status,
      submittedAt: evidence.submittedAt.getTime(),
    };
  }

  private async requireRow(id: string) {
    const row = await this.commissions.findOne({ where: { id } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    return row;
  }

  private validateCommand(
    input: CommissionCommandInput,
  ): CommissionCommandInput {
    if (!input || typeof input !== "object" || !("type" in input)) {
      throw new BadRequestException("دستور سفارش معتبر نیست.");
    }
    if (input.type === "assign") {
      if (
        input.artistId !== null &&
        (typeof input.artistId !== "string" || !input.artistId.trim())
      ) {
        throw new BadRequestException("شناسه هنرمند معتبر نیست.");
      }
      this.assertLocaleCopy(input.reason, "دلیل تخصیص");
      return input;
    }
    if (input.type === "start_review") return input;
    if (input.type === "cancel") {
      if (input.reason !== undefined)
        this.assertLocaleCopy(input.reason, "دلیل انصراف");
      return input;
    }
    if (input.type === "decide") {
      if (
        !["approve", "request_change", "offer_alternative", "decline"].includes(
          input.decision,
        )
      ) {
        throw new BadRequestException("تصمیم سفارش معتبر نیست.");
      }
      if (input.reason !== undefined)
        this.assertLocaleCopy(input.reason, "دلیل تصمیم");
      if (input.alternative !== undefined)
        this.assertLocaleCopy(input.alternative, "پیشنهاد جایگزین");
      if (input.change !== undefined) {
        if (!input.change || typeof input.change !== "object") {
          throw new BadRequestException("جزئیات تغییر معتبر نیست.");
        }
        for (const key of [
          "whatChanged",
          "whyNecessary",
          "priceImpact",
          "timeImpact",
        ] as const) {
          this.assertLocaleCopy(input.change[key], "جزئیات تغییر");
        }
      }
      return input;
    }
    throw new BadRequestException(
      "این دستور در نسخه فعلی چرخه پشتیبانی نمی‌شود.",
    );
  }

  private assertLocaleCopy(value: unknown, label: string) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new BadRequestException(`${label} معتبر نیست.`);
    }
    const copy = value as Record<string, unknown>;
    if (Object.keys(copy).some((key) => key !== "fa" && key !== "en")) {
      throw new BadRequestException(`${label} معتبر نیست.`);
    }
    if (
      ["fa", "en"].every(
        (key) => typeof copy[key] !== "string" || !(copy[key] as string).trim(),
      )
    ) {
      throw new BadRequestException(
        `${label} باید متن فارسی یا انگلیسی داشته باشد.`,
      );
    }
  }

  private authorizeCommand(
    actor: Actor,
    row: Commission,
    command: CommissionCommandInput,
  ) {
    if (command.type === "assign") {
      this.requireAdminPermission(actor, "commission.assign");
      return;
    }
    if (command.type === "cancel") {
      this.requireOwnedActor(actor, row);
      return;
    }
    this.requireOperationalActor(actor, row);
  }

  private requireOperationalActor(actor: Actor, row: Commission) {
    if (actor.user?.role === "artist") {
      this.assertAssignedArtist(actor, row);
      return;
    }
    this.requireAdminPermission(actor, "commission.write");
    if (!this.lifecycle(row).assignedArtistId) {
      throw new ConflictException("ابتدا باید مسئول سفارش مشخص شود.");
    }
  }

  private assertAssignedArtist(actor: Actor, row: Commission) {
    if (
      actor.user?.role !== "artist" ||
      this.lifecycle(row).assignedArtistId !== actor.user.id
    ) {
      // Do not reveal whether another artist's commission exists.
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    }
  }

  private requireOwnedActor(actor: Actor, row: Commission) {
    this.requireSignedIn(actor);
    const ownerKey = this.identity.key(actor);
    if (
      row.ownerKey !== ownerKey &&
      row.ownerKey !== `user:${actor.user!.id}`
    ) {
      throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    }
  }

  private requireAdminPermission(actor: Actor, permission: AdminPermission) {
    this.requireSignedIn(actor);
    if (
      actor.user?.role !== "admin" ||
      !canAdmin(actor.user.adminRole ?? undefined, permission)
    ) {
      throw new ForbiddenException("دسترسی لازم برای این عملیات را ندارید.");
    }
  }

  private assertNoWorkflowPayloadWrite(
    current: MakingCommission,
    incoming: MakingCommission,
  ) {
    const serverOwned = [
      "id",
      "artistName",
      "stage",
      "nextActor",
      "estimatedCompletion",
      "deadlineAt",
      "tracking",
      "kilnLocked",
      "quote",
      "approvedSnapshot",
      "specifications",
      "quotes",
      "messages",
      "changeRequests",
      "updates",
      "preKiln",
      "firing",
      "payments",
      "audit",
      "internalNotes",
      "policyAcceptance",
    ] as const;
    for (const key of serverOwned) {
      if (stableJson(current[key]) !== stableJson(incoming[key])) {
        throw new BadRequestException(
          "تغییر وضعیت و اطلاعات عملیاتی باید از مسیر دستورهای اختصاصی انجام شود.",
        );
      }
    }
  }

  private async emitStageNotice(
    ownerKey: string,
    previousStage: string | undefined,
    nextStage: string,
    commissionId: string,
  ) {
    const kind = noticeForStageChange(previousStage, nextStage);
    if (!kind) return;
    await this.notices.createForOwner(ownerKey, kind, commissionId);
  }

  private requireSignedIn(actor: Actor) {
    if (!actor.user) {
      throw new UnauthorizedException("برای مشاهده این سفارش وارد حساب شوید.");
    }
  }

  private requireMaker(actor: Actor) {
    this.requireSignedIn(actor);
    const role = actor.user?.role;
    const adminRole = actor.user?.adminRole;
    const isMaker =
      role === "artist" ||
      ((adminRole === "owner" || adminRole === "manager") &&
        canAdmin(adminRole, "commission.read"));
    if (!isMaker) {
      throw new ForbiddenException("این کارگاه فقط برای هنرمند در دسترس است.");
    }
  }

  private async requireOwned(actor: Actor, id: string) {
    const row = await this.commissions.findOne({ where: { id } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    this.requireOwnedActor(actor, row);
    return row;
  }

  private toCommission(payload: unknown): MakingCommission {
    return payload as MakingCommission;
  }

  /** Artist-facing commission data never includes staff-only notes. */
  private toWorkshop(
    payload: unknown,
    lifecycle: CommissionLifecycle,
  ): MakingCommission {
    const commission = this.toCommission(payload);
    return {
      ...commission,
      messages: commission.messages.filter((message) => !message.internal),
      internalNotes: [],
      lifecycle,
    };
  }

  /** Customer-facing payload never includes private internal notes. */
  private toCustomer(
    payload: unknown,
    lifecycle?: CommissionLifecycle,
  ): Omit<MakingCommission, "internalNotes"> & {
    lifecycle: CommissionLifecycle;
  } {
    const commission = this.toCommission(payload);
    const { internalNotes, ...customerPayload } = commission;
    void internalNotes;
    const resolvedLifecycle = lifecycle ?? submittedLifecycle();
    const assigned = resolvedLifecycle.assignedArtistId;
    return {
      ...customerPayload,
      artistName: assigned ? customerPayload.artistName : "",
      messages: commission.messages.filter((message) => !message.internal),
      lifecycle: resolvedLifecycle,
    };
  }

  private toAdmin(row: {
    id: string;
    ownerKey: string;
    payload: unknown;
    createdAt: Date;
    updatedAt: Date;
    lifecycle?: CommissionLifecycle | null;
    categoryId?: string | null;
  }) {
    const payload = this.toCommission(row.payload);
    return {
      id: row.id,
      ownerKey: row.ownerKey,
      customerName: payload.customerName,
      artistName: payload.artistName,
      stage: payload.stage,
      nextActor: payload.nextActor,
      concept: payload.brief.concept,
      intendedUse: payload.brief.intendedUse,
      material: payload.brief.material,
      image: payload.brief.image ?? payload.brief.images?.[0],
      messages: payload.messages,
      createdAt: payload.createdAt,
      updatedAt: payload.updatedAt,
      lifecycle: row.lifecycle ?? classifyLegacyCommission(payload).lifecycle,
      categoryId: row.categoryId ?? null,
      payload,
    };
  }
}
