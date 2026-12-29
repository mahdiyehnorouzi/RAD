import { randomUUID } from "node:crypto";
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EntityManager } from "typeorm";
import type { Actor } from "../common/identity";
import { canAdmin } from "../admin/permissions";
import { normalizeIranianMobile } from "../sms/phone";
import { Commission } from "../database/entities/commission.entity";
import { CommissionCase } from "../database/entities/commission-case.entity";
import { CommissionNotification } from "../database/entities/commission-notification.entity";
import { CommissionProductionState } from "../database/entities/commission-production-state.entity";
import { User } from "../database/entities/user.entity";
import { templateByKey } from "./const/templates";
import {
  configuredPatterns,
  smsPattern,
  SMS_PATTERN_VERSION,
  validOrderCode,
} from "./const/live-patterns";
import {
  CommissionSmsGateway,
  MelipayamakCommissionSmsGateway,
  MemoryCommissionSmsGateway,
  type SmsSendResult,
} from "./commission-sms.gateway";
import { dueSlaActions, type SlaConfig } from "./commission-sla";

export type NotificationRecipient = {
  userId: string | null;
  role: "customer" | "artist" | "artist_former" | "manager" | "finance";
  templateKey: string;
};

export type NotificationDraft = {
  commissionId: string;
  eventType: string;
  operationId: string;
  lifecycleRevision?: number | null;
  recipients: NotificationRecipient[];
  variables?: Record<string, string>;
  aggregate?: boolean;
  locale?: string;
  dedupKey?: string;
};

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_AGGREGATION_MS = 15 * 60 * 1000;
const DEFAULT_RESPONSE_MS = 24 * HOUR_MS;
const LEASE_MS = 2 * 60 * 1000;

@Injectable()
export class CommissionNotificationsService {
  readonly memoryGateway = new MemoryCommissionSmsGateway();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  mode() {
    const value = this.config.get<string>("RAD_COMMISSION_SMS_MODE")?.trim();
    if (value === "test" || value === "live" || value === "off") return value;
    return "off";
  }

  private gateway(): CommissionSmsGateway {
    if (this.mode() === "test") return this.memoryGateway;
    return new MelipayamakCommissionSmsGateway(this.config);
  }

  private numberConfig(name: string, fallback: number) {
    const raw = Number(this.config.get<string>(name));
    return Number.isFinite(raw) && raw > 0 ? raw : fallback;
  }

  private aggregationMs() {
    return this.numberConfig(
      "RAD_COMMISSION_SMS_AGGREGATION_MS",
      DEFAULT_AGGREGATION_MS,
    );
  }

  slaConfig(now = Date.now()): SlaConfig {
    const responseMs =
      this.numberConfig("RAD_COMMISSION_SLA_RESPONSE_HOURS", 24) * HOUR_MS;
    return {
      responseMs,
      cooldownMs:
        this.numberConfig("RAD_COMMISSION_SLA_REMINDER_COOLDOWN_HOURS", 24) *
        HOUR_MS,
      escalationMs:
        this.numberConfig("RAD_COMMISSION_SLA_ESCALATION_HOURS", 24) * HOUR_MS,
    };
  }

  private liveFrom() {
    const value = this.config.get<string>("RAD_COMMISSION_SMS_LIVE_FROM") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))
      return null;
    const date = Date.parse(value);
    return Number.isFinite(date) ? date : null;
  }

  liveReady() {
    return (
      this.liveFrom() !== null &&
      this.liveFrom()! <= Date.now() &&
      configuredPatterns(
        this.config.get<string>("RAD_COMMISSION_SMS_TEMPLATES"),
      ) !== null &&
      Boolean(this.config.get<string>("MELIPAYAMAK_USERNAME")?.trim()) &&
      Boolean(
        (
          this.config.get<string>("RAD_COMMISSION_SMS_API_KEY") ||
          this.config.get<string>("MELIPAYAMAK_PASSWORD")
        )?.trim(),
      ) &&
      [
        "RAD_COMMISSION_SMS_MANAGER_USER_IDS",
        "RAD_COMMISSION_SMS_FINANCE_USER_IDS",
      ].every((key) =>
        this.config
          .get<string>(key)
          ?.split(",")
          .some((id) => id.trim()),
      )
    );
  }

  /** Server-managed staff-only notification destination; never changes the
   * user's contact phone, OTP identity, profile, or role. */
  private staffDestinations() {
    const raw = this.config.get<string>(
      "RAD_COMMISSION_SMS_STAFF_DESTINATIONS",
    );
    const result = new Map<string, string>();
    if (!raw?.trim()) return result;
    const allowed = new Set(
      [
        "RAD_COMMISSION_SMS_MANAGER_USER_IDS",
        "RAD_COMMISSION_SMS_FINANCE_USER_IDS",
      ]
        .flatMap((key) => (this.config.get<string>(key) ?? "").split(","))
        .map((id) => id.trim())
        .filter(Boolean),
    );
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return null;
      for (const [id, value] of Object.entries(parsed)) {
        if (!allowed.has(id) || typeof value !== "string") return null;
        const phone = normalizeIranianMobile(value);
        if (!phone) return null;
        result.set(id, phone);
      }
      return result;
    } catch {
      return null;
    }
  }

  private notificationPhone(user: User | null | undefined, role: string) {
    if (!user) return null;
    if (role === "manager" || role === "finance") {
      const destinations = this.staffDestinations();
      if (!destinations) return null;
      const override = destinations.get(user.id);
      if (override) return override;
    }
    return normalizeIranianMobile(
      user.verifiedPhone ?? user.phone ?? undefined,
    );
  }

  async checkLiveStaff() {
    if (!this.liveReady() || !this.staffDestinations()) return false;
    for (const role of ["manager", "finance"] as const) {
      const key =
        role === "manager"
          ? "RAD_COMMISSION_SMS_MANAGER_USER_IDS"
          : "RAD_COMMISSION_SMS_FINANCE_USER_IDS";
      const configured = new Set(
        this.config
          .get<string>(key)
          ?.split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      );
      const staff = await this.staffRecipients(role);
      const phones = staff.map((user) => this.notificationPhone(user, role));
      if (
        staff.length !== configured.size ||
        !staff.length ||
        phones.some((phone) => !phone) ||
        new Set(phones).size !== staff.length
      )
        return false;
    }
    return true;
  }

  async persist(manager: EntityManager, draft: NotificationDraft) {
    const bucket = Math.floor(Date.now() / this.aggregationMs());
    let created = 0;
    for (const recipient of draft.recipients) {
      const pattern = smsPattern(recipient.templateKey, recipient.role);
      if (!pattern || !validOrderCode(draft.commissionId)) continue;
      // Registration already alerts the manager. Do not send a second SMS
      // or call a later unassignment a new order.
      if (
        recipient.templateKey === "commission.unassigned.manager" &&
        (draft.eventType !== "commission.registered" ||
          draft.recipients.some(
            (r) => r.templateKey === "commission.registered.manager",
          ))
      )
        continue;
      const aggregate = draft.aggregate || pattern === "message";
      const dedupKey =
        draft.dedupKey ??
        (aggregate
          ? `agg:${pattern}:${draft.commissionId}:${recipient.role}:${recipient.userId ?? "role"}:${bucket}`
          : `evt:${draft.eventType}:${draft.commissionId}:${draft.operationId}:${pattern}:${recipient.role}:${recipient.userId ?? "role"}`);
      const inserted = await manager.query(
        `
        INSERT INTO "CommissionNotification" (
          "commissionId","eventType","lifecycleRevision","recipientUserId","recipientRole",
          "channel","templateKey","templateVersion","variables","dedupKey","status",
          "correlationId"
        ) VALUES ($1,$2,$3,$4,$5,'sms',$6,$7,$8::jsonb,$9,'pending',$10)
        ON CONFLICT ("dedupKey") DO NOTHING RETURNING id
        `,
        [
          draft.commissionId,
          draft.eventType,
          draft.lifecycleRevision ?? null,
          recipient.userId,
          recipient.role,
          recipient.templateKey,
          SMS_PATTERN_VERSION,
          JSON.stringify({ orderCode: draft.commissionId }),
          dedupKey,
          randomUUID(),
        ],
      );
      created += inserted.length;
    }
    return created;
  }

  async suppressPendingForUser(
    manager: EntityManager,
    commissionId: string,
    userId: string,
  ) {
    await manager.query(
      `
      UPDATE "CommissionNotification"
      SET status='suppressed', "errorCategory"='reassigned',
          audit = audit || jsonb_build_array(jsonb_build_object('action','suppress','reason','reassigned','at',now()::text))
      WHERE "commissionId"=$1 AND "recipientUserId"=$2
        AND status IN ('pending','retry_scheduled')
      `,
      [commissionId, userId],
    );
  }

  setTestResult(actor: Actor, result: SmsSendResult) {
    this.assertWrite(actor);
    if (this.mode() !== "test")
      throw new ForbiddenException(
        "نتیجه آزمایشی فقط در حالت آزمایش فعال است.",
      );
    this.memoryGateway.result = result;
    return { ok: true };
  }

  async processFor(actor: Actor) {
    this.assertWrite(actor);
    return this.processBatch();
  }

  async processBatch(options?: { now?: number; batchSize?: number }) {
    if (
      this.mode() === "off" ||
      (this.mode() === "live" && !(await this.checkLiveStaff()))
    )
      return { processed: 0, skipped: true };
    const batchSize = Math.max(1, Math.min(20, options?.batchSize ?? 20));
    const maxAttempts = this.numberConfig("RAD_COMMISSION_SMS_MAX_ATTEMPTS", 5);
    const claimed = await this.dataSource.transaction(async (manager) => {
      // A crash can happen after the provider accepted a request. Never resend
      // an expired processing lease automatically.
      await manager.query(`
        UPDATE "CommissionNotification" SET status='reconciliation_required',
          "leaseUntil"=NULL, "errorCategory"='expired_processing_lease'
        WHERE status='processing' AND "leaseUntil" < now()
      `);
      const rows = (await manager.query(
        `
        SELECT id FROM "CommissionNotification"
        WHERE (
          status IN ('pending','retry_scheduled') AND "nextAttemptAt" <= now()
        )
        ORDER BY "createdAt"
        FOR UPDATE SKIP LOCKED
        LIMIT $1
        `,
        [batchSize],
      )) as Array<{ id: string }>;
      if (!rows.length) return [] as CommissionNotification[];
      const ids = rows.map((row) => row.id);
      await manager.query(
        `
        UPDATE "CommissionNotification"
        SET status='processing',
            "attemptCount"="attemptCount"+1,
            "leaseUntil"=now() + ($2 || ' milliseconds')::interval
        WHERE id = ANY($1::uuid[])
        `,
        [ids, String(LEASE_MS + batchSize * 20_000)],
      );
      return manager
        .getRepository(CommissionNotification)
        .createQueryBuilder("row")
        .where("row.id IN (:...ids)", { ids })
        .getMany();
    });
    for (const row of claimed) await this.deliver(row, maxAttempts);
    return { processed: claimed.length, skipped: false };
  }

  private async deliver(row: CommissionNotification, maxAttempts: number) {
    const template = templateByKey(row.templateKey);
    const commission = await this.dataSource.getRepository(Commission).findOne({
      where: { id: row.commissionId },
    });
    const pattern = smsPattern(row.templateKey, row.recipientRole);
    if (row.templateVersion !== SMS_PATTERN_VERSION || !pattern) {
      await this.finish(row.id, "suppressed", "obsolete_sms_policy");
      return;
    }
    if (!commission || !template) {
      await this.finish(row.id, "suppressed", "missing_commission");
      return;
    }
    if (
      this.mode() === "live" &&
      (row.createdAt.getTime() < this.liveFrom()! ||
        commission.createdAt.getTime() < this.liveFrom()!)
    ) {
      await this.finish(row.id, "suppressed", "before_live_activation");
      return;
    }
    if (
      row.eventType.startsWith("sla.") &&
      row.lifecycleRevision !== commission.lifecycle?.revision
    ) {
      await this.finish(row.id, "suppressed", "stale_sla");
      return;
    }
    if (
      row.recipientRole === "customer" &&
      commission.ownerKey !== `user:${row.recipientUserId}`
    ) {
      await this.finish(row.id, "suppressed", "recipient_not_owner");
      return;
    }
    if (
      row.recipientRole === "artist" &&
      row.recipientUserId &&
      commission.lifecycle?.assignedArtistId !== row.recipientUserId
    ) {
      await this.finish(row.id, "suppressed", "recipient_not_assigned");
      return;
    }
    if (row.recipientRole === "manager" || row.recipientRole === "finance") {
      const staff = await this.staffRecipients(row.recipientRole);
      if (
        row.recipientUserId &&
        !staff.some((user) => user.id === row.recipientUserId)
      ) {
        await this.finish(row.id, "suppressed", "recipient_not_authorized");
        return;
      }
      if (!row.recipientUserId) {
        for (const user of staff) {
          await this.persist(this.dataSource.manager, {
            commissionId: row.commissionId,
            eventType: row.eventType,
            operationId: row.dedupKey,
            recipients: [
              {
                userId: user.id,
                role: row.recipientRole,
                templateKey: row.templateKey,
              },
            ],
            variables: row.variables,
          });
        }
        await this.finish(row.id, "suppressed", "expanded_to_staff");
        return;
      }
    }
    const user = row.recipientUserId
      ? await this.dataSource.getRepository(User).findOne({
          where: { id: row.recipientUserId },
        })
      : null;
    const phone = this.notificationPhone(user, row.recipientRole);
    if (!phone) {
      await this.finish(row.id, "suppressed", "invalid_phone");
      return;
    }
    if (
      !validOrderCode(commission.id) ||
      row.variables.orderCode !== commission.id
    ) {
      await this.finish(row.id, "suppressed", "invalid_order_code");
      return;
    }
    const variables = [commission.id];
    let result;
    try {
      result = await this.gateway().send({
        to: phone,
        templateKey: row.templateKey,
        recipientRole: row.recipientRole,
        variables,
        financial: template.financial,
      });
    } catch {
      result = {
        outcome: "ambiguous",
        category: "gateway_threw",
      } as const;
    }
    if (result.outcome === "submitted") {
      await this.dataSource.query(
        `
        UPDATE "CommissionNotification"
        SET status='submitted', "providerReference"=$2, "submittedAt"=now(),
            "leaseUntil"=NULL, "errorCategory"=NULL, "nextAttemptAt"=now() + interval '5 minutes'
        WHERE id=$1
        `,
        [row.id, result.reference],
      );
      return;
    }
    if (result.outcome === "ambiguous") {
      await this.finish(row.id, "reconciliation_required", result.category);
      return;
    }
    if (result.outcome === "permanent") {
      const suppressed =
        result.category === "template_unconfigured" ||
        result.category === "provider_unconfigured" ||
        result.category === "template_unknown";
      await this.finish(
        row.id,
        suppressed ? "suppressed" : "failed",
        result.category,
      );
      return;
    }
    if (row.attemptCount >= maxAttempts) {
      await this.finish(row.id, "failed", result.category);
      return;
    }
    const delay = Math.min(
      60 * 60 * 1000,
      2 ** row.attemptCount * 30_000 * (0.5 + Math.random() * 0.5),
    );
    await this.dataSource.query(
      `
      UPDATE "CommissionNotification"
      SET status='retry_scheduled', "errorCategory"=$2, "leaseUntil"=NULL,
          "nextAttemptAt"=now() + ($3 || ' milliseconds')::interval
      WHERE id=$1
      `,
      [row.id, result.category, String(Math.round(delay))],
    );
  }

  async pollDeliveryStatuses() {
    if (this.mode() !== "live" || !this.liveReady()) return;
    const provider = new MelipayamakCommissionSmsGateway(this.config);
    const rows = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE "CommissionNotification" SET status='reconciliation_required', "errorCategory"='delivery_status_timeout'
         WHERE status='submitted' AND "templateVersion"=$1 AND "submittedAt" < now() - interval '72 hours'`,
        [SMS_PATTERN_VERSION],
      );
      const due = (await manager.query(
        `SELECT id, "providerReference" FROM "CommissionNotification"
         WHERE status='submitted' AND "templateVersion"=$1
           AND "providerReference" IS NOT NULL AND "nextAttemptAt" <= now()
         ORDER BY "nextAttemptAt" FOR UPDATE SKIP LOCKED LIMIT 10`,
        [SMS_PATTERN_VERSION],
      )) as Array<{ id: string; providerReference: string }>;
      if (due.length)
        await manager.query(
          `UPDATE "CommissionNotification" SET "nextAttemptAt"=now() + interval '15 minutes'
         WHERE id=ANY($1::uuid[])`,
          [due.map((row) => row.id)],
        );
      return due;
    });
    for (const row of rows) {
      const status = await provider.deliveryStatus(row.providerReference);
      if (status === "delivered")
        await this.dataSource.query(
          `UPDATE "CommissionNotification" SET status='delivered', "deliveredAt"=now()
         WHERE id=$1 AND status='submitted'`,
          [row.id],
        );
      else if (status === "failed")
        await this.dataSource.query(
          `UPDATE "CommissionNotification" SET status='reconciliation_required', "errorCategory"='delivery_failed'
         WHERE id=$1 AND status='submitted'`,
          [row.id],
        );
    }
  }

  private async finish(
    id: string,
    status: "suppressed" | "failed" | "reconciliation_required",
    category: string,
  ) {
    await this.dataSource.query(
      `
      UPDATE "CommissionNotification"
      SET status=$2, "errorCategory"=$3, "leaseUntil"=NULL
      WHERE id=$1
      `,
      [id, status, category],
    );
  }

  private async staffRecipients(role: "manager" | "finance") {
    const configured = this.config
      .get<string>(
        role === "finance"
          ? "RAD_COMMISSION_SMS_FINANCE_USER_IDS"
          : "RAD_COMMISSION_SMS_MANAGER_USER_IDS",
      )
      ?.split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const users = await this.dataSource.getRepository(User).find({
      where: { role: "admin", status: "active" },
    });
    return users.filter((user) => {
      const allowed = canAdmin(
        user.adminRole ?? undefined,
        role === "finance" ? "commission.finance.review" : "commission.write",
      );
      if (!allowed) return false;
      if (configured?.length) return configured.includes(user.id);
      return this.mode() !== "live";
    });
  }

  async list(
    actor: Actor,
    query: { commissionId?: string; status?: string; eventType?: string },
  ) {
    this.assertRead(actor);
    const rows = await this.dataSource
      .getRepository(CommissionNotification)
      .createQueryBuilder("row")
      .where(query.commissionId ? "row.commissionId = :id" : "1=1", {
        id: query.commissionId,
      })
      .andWhere(query.status ? "row.status = :status" : "1=1", {
        status: query.status,
      })
      .andWhere(query.eventType ? "row.eventType = :eventType" : "1=1", {
        eventType: query.eventType,
      })
      .orderBy("row.createdAt", "DESC")
      .take(100)
      .getMany();
    const users = await this.dataSource.getRepository(User).find();
    const recipients = new Map(users.map((user) => [user.id, user]));
    return {
      items: rows.map((row) => ({
        id: row.id,
        commissionId: row.commissionId,
        eventType: row.eventType,
        recipientRole: row.recipientRole,
        templateKey: row.templateKey,
        templateVersion: row.templateVersion,
        status: row.status,
        attemptCount: row.attemptCount,
        nextAttemptAt: row.nextAttemptAt,
        submittedAt: row.submittedAt,
        deliveredAt: row.deliveredAt,
        providerReference: row.providerReference,
        errorCategory: row.errorCategory,
        maskedPhone: maskPhone(
          this.notificationPhone(
            recipients.get(row.recipientUserId ?? ""),
            row.recipientRole,
          ) ?? null,
        ),
      })),
      templatesConfigured:
        configuredPatterns(
          this.config.get<string>("RAD_COMMISSION_SMS_TEMPLATES"),
        ) !== null,
      mode: this.mode(),
    };
  }

  async retry(actor: Actor, id: string, reason: string) {
    const row = await this.dataSource
      .getRepository(CommissionNotification)
      .findOne({ where: { id } });
    if (!row) throw new NotFoundException("اعلان پیدا نشد.");
    const template = templateByKey(row.templateKey);
    if (
      row.templateVersion !== SMS_PATTERN_VERSION ||
      !smsPattern(row.templateKey, row.recipientRole)
    )
      throw new ForbiddenException("این الگوی پیامک دیگر فعال نیست.");
    if (template?.financial) {
      this.assertFinance(actor);
      if (row.status === "submitted" || row.status === "delivered")
        throw new ForbiddenException(
          "اعلان مالی ارسال‌شده دوباره فرستاده نمی‌شود.",
        );
    } else this.assertWrite(actor);
    if (
      ![
        "failed",
        "suppressed",
        "reconciliation_required",
        "retry_scheduled",
      ].includes(row.status)
    )
      throw new ForbiddenException(
        "این اعلان در وضعیتی نیست که بتوان دوباره فرستاد.",
      );
    row.status = "pending";
    row.nextAttemptAt = new Date();
    row.leaseUntil = null;
    row.audit = [
      ...row.audit,
      {
        action: "retry",
        actorId: actor.user?.id ?? "",
        reason: reason.slice(0, 500),
        at: new Date().toISOString(),
      },
    ];
    await this.dataSource.getRepository(CommissionNotification).save(row);
    return { id: row.id, status: row.status };
  }

  async suppress(actor: Actor, id: string, reason: string) {
    const existing = await this.dataSource
      .getRepository(CommissionNotification)
      .findOne({ where: { id } });
    if (!existing) throw new NotFoundException("اعلان پیدا نشد.");
    const template = templateByKey(existing.templateKey);
    if (template?.financial) this.assertFinance(actor);
    else this.assertWrite(actor);
    const row = existing;
    if (row.status === "submitted" || row.status === "delivered")
      throw new ForbiddenException("اعلان ارسال‌شده را نمی‌توان حذف کرد.");
    row.status = "suppressed";
    row.errorCategory = "manual";
    row.audit = [
      ...row.audit,
      {
        action: "suppress",
        actorId: actor.user?.id ?? "",
        reason: reason.slice(0, 500),
        at: new Date().toISOString(),
      },
    ];
    await this.dataSource.getRepository(CommissionNotification).save(row);
    return { id: row.id, status: row.status };
  }

  async markDelivered(input: {
    secret: string | undefined;
    providerReference: string;
    delivered: boolean;
  }) {
    const expected = this.config
      .get<string>("RAD_COMMISSION_SMS_CALLBACK_SECRET")
      ?.trim();
    if (!expected || input.secret !== expected)
      throw new ForbiddenException("تأیید وضعیت پیامک معتبر نیست.");
    if (!/^\d{1,40}$/.test(input.providerReference))
      throw new ForbiddenException("شناسه پیامک معتبر نیست.");
    await this.dataSource.query(
      `
      UPDATE "CommissionNotification"
      SET status = CASE WHEN $2 THEN 'delivered' ELSE status END,
          "deliveredAt" = CASE WHEN $2 THEN now() ELSE "deliveredAt" END
      WHERE "providerReference"=$1 AND status='submitted'
      `,
      [input.providerReference, input.delivered],
    );
    return { ok: true };
  }

  async evaluateFor(actor: Actor, now = Date.now()) {
    this.assertWrite(actor);
    return this.evaluateSlas(now);
  }

  async evaluateSlas(now = Date.now()) {
    if (this.mode() === "off" || (this.mode() === "live" && !this.liveReady()))
      return { created: 0 };
    const config = this.slaConfig(now);
    const rows = await this.dataSource.getRepository(Commission).find();
    let created = 0;
    for (const row of rows) {
      if (
        !row.lifecycle ||
        (this.mode() === "live" && row.createdAt.getTime() < this.liveFrom()!)
      )
        continue;
      const production = await this.dataSource
        .getRepository(CommissionProductionState)
        .findOne({ where: { commissionId: row.id } });
      const payload = row.payload as {
        quotes?: Array<{ status?: string; validUntil?: number }>;
      };
      const quote = payload.quotes?.at(-1);
      const ownerUserId = row.ownerKey.startsWith("user:")
        ? row.ownerKey.slice(5)
        : null;
      const actions = dueSlaActions({
        now,
        lifecycle: row.lifecycle,
        createdAt: row.createdAt?.getTime?.() ?? now,
        ownerUserId,
        quoteValidUntil: quote?.validUntil ?? null,
        quoteStatus: quote?.status ?? null,
        productionStarted: Boolean(production?.startedAt),
        completionAt: production?.currentCompletionAt
          ? new Date(production.currentCompletionAt).getTime()
          : null,
        blockingDispute:
          row.lifecycle.blocked ||
          (
            await this.dataSource.getRepository(CommissionCase).find({
              where: { commissionId: row.id },
            })
          ).some((item) => item.blocking && item.status !== "resolved"),
        paused: row.lifecycle.blocked || production?.status === "paused",
        config,
      });
      const bucket = Math.floor(now / config.cooldownMs);
      for (const action of actions) {
        const dedupKey =
          action.action === "quote_expired"
            ? `sla:${row.id}:quote_expired:${action.recipientRole}:${action.recipientUserId ?? "role"}`
            : `sla:${row.id}:${action.action}:${action.recipientRole}:${action.recipientUserId ?? "role"}:${bucket}`;
        const existing = (await this.dataSource.query(
          `SELECT 1 FROM "CommissionNotification" WHERE "dedupKey"=$1`,
          [dedupKey],
        )) as unknown[];
        if (existing.length) continue;
        created += await this.persist(this.dataSource.manager, {
          commissionId: row.id,
          eventType: action.escalate ? "sla.escalation" : "sla.reminder",
          operationId: `${action.action}:${bucket}`,
          lifecycleRevision: row.lifecycle.revision,
          dedupKey,
          recipients: [
            {
              userId: action.recipientUserId,
              role: action.recipientRole,
              templateKey: action.templateKey,
            },
          ],
        });
      }
    }
    return { created };
  }

  private assertRead(actor: Actor) {
    if (
      actor.user?.role !== "admin" ||
      !canAdmin(actor.user.adminRole ?? undefined, "commission.read")
    )
      throw new ForbiddenException("مشاهده اعلان‌ها برای شما مجاز نیست.");
  }

  private assertWrite(actor: Actor) {
    if (
      actor.user?.role !== "admin" ||
      !canAdmin(actor.user.adminRole ?? undefined, "commission.write")
    )
      throw new ForbiddenException("تغییر اعلان‌ها برای شما مجاز نیست.");
  }

  private assertFinance(actor: Actor) {
    if (
      !canAdmin(actor.user?.adminRole ?? undefined, "commission.finance.review")
    )
      throw new ForbiddenException("تکرار اعلان مالی برای شما مجاز نیست.");
  }
}

export function maskPhone(phone: string | null) {
  const normalized = normalizeIranianMobile(phone ?? undefined);
  if (!normalized) return null;
  return `${normalized.slice(0, 4)}•••${normalized.slice(-2)}`;
}
