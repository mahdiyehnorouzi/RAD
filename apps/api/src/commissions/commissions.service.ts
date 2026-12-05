import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
  Commission,
  CommissionCommandReceipt,
  User,
} from "../database/entities";
import { IdentityService } from "../common/identity.service";
import { NoticesService } from "../notices/notices.service";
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
} from "@rad/types";
import { createSubmittedCommission } from "./commission.factory";
import {
  addCommissionMessage,
  artistDecideCommission,
  beginCommissionReview,
} from "./commission.mutate";
import type { LocaleCopy, MakingCommission } from "./commission.types";
import type { CommissionDecideDto, CreateCommissionDto } from "./dto";
import { classifyLegacyCommission } from "./commission-lifecycle";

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
export class CommissionsService {
  private readonly logger = new Logger(CommissionsService.name);

  constructor(
    @InjectRepository(Commission)
    private readonly commissions: Repository<Commission>,
    private readonly identity: IdentityService,
    private readonly notices: NoticesService,
  ) {}

  async listMine(actor: Actor) {
    if (!actor.user) return [];
    const rows = await this.commissions.find({
      where: { ownerKey: this.identity.key(actor) },
      order: { updatedAt: "DESC" },
    });
    return rows.map((row) => this.toCustomer(row.payload, this.lifecycle(row)));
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
    return visible.map((row) => ({
      ...this.toCommission(row.payload),
      lifecycle: this.lifecycle(row),
    }));
  }

  async getMine(actor: Actor, id: string) {
    this.requireSignedIn(actor);
    const row = await this.requireOwned(actor, id);
    return this.toCustomer(row.payload, this.lifecycle(row));
  }

  async create(actor: Actor, input: CreateCommissionDto) {
    this.requireSignedIn(actor);
    const versions = acceptedPolicyVersions(
      input.acceptedPolicies,
      COMMISSION_POLICY_SLUGS,
      "برای ارسال سفارش، شرایط سفارش اختصاصی را بخوان و تیک پذیرش را بزن.",
    );
    const payload = createSubmittedCommission({
      customerName: input.customerName,
      brief: input.brief,
      title: input.title,
      policyAcceptance: { versions, acceptedAt: Date.now() },
    });
    await this.commissions.save(
      this.commissions.create({
        id: payload.id,
        ownerKey: this.identity.key(actor),
        payload,
        lifecycle: submittedLifecycle(),
      }),
    );
    return this.toCustomer(payload, submittedLifecycle());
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
    return { ...next, lifecycle: this.lifecycle(row) };
  }

  async addMineMessage(
    actor: Actor,
    id: string,
    body: LocaleCopy,
    operationId?: string,
  ) {
    this.requireSignedIn(actor);
    const { next, row } = await this.mutateCommission(
      id,
      (current) =>
        addCommissionMessage(current, {
          author: "customer",
          body,
          operationId,
        }),
      (currentRow) => this.requireOwnedActor(actor, currentRow),
    );
    return this.toCustomer(next, this.lifecycle(row));
  }

  async listAll(actor: Actor) {
    this.requireAdminPermission(actor, "commission.read");
    const rows = await this.commissions.find({ order: { updatedAt: "DESC" } });
    return rows.map((row) => this.toAdmin(row));
  }

  async getAdmin(actor: Actor, id: string) {
    this.requireAdminPermission(actor, "commission.read");
    const row = await this.commissions.findOne({ where: { id } });
    if (!row) throw new NotFoundException("سفارش اختصاصی پیدا نشد.");
    return this.toAdmin(row);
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
    const { row, previous, next } = await this.mutateCommission(id, (current) =>
      addCommissionMessage(current, {
        author: "artist",
        body,
        internal,
        operationId,
      }),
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
    return { ...next, lifecycle: this.lifecycle(row) };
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
    const result = await this.commissions.manager.transaction(
      async (manager) => {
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
            const isUnassignedLegacyCommission =
              lifecycle.assignedArtistId === null &&
              lifecycle.reconciliation.includes("assignment_unverified");
            if (
              !["submitted", "review"].includes(lifecycle.phase) &&
              !isUnassignedLegacyCommission
            ) {
              throw new ConflictException(
                "در این مرحله امکان تغییر مسئول سفارش وجود ندارد.",
              );
            }
            if (command.artistId) {
              const artist = await manager.getRepository(User).findOne({
                where: {
                  id: command.artistId,
                  role: "artist",
                  status: "active",
                },
              });
              if (!artist)
                throw new BadRequestException(
                  "هنرمند فعال و معتبری انتخاب نشده است.",
                );
              payload = { ...payload, artistName: artist.name };
            }
            nextLifecycle.assignedArtistId = command.artistId;
            nextLifecycle.reconciliation = nextLifecycle.reconciliation.filter(
              (item) => item !== "assignment_unverified",
            );
            if (!command.artistId)
              nextLifecycle.reconciliation.push("assignment_unverified");
            nextLifecycle.blocked = nextLifecycle.reconciliation.length > 0;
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
    return result;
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
  ): Promise<{
    row: Commission;
    previous: MakingCommission;
    next: MakingCommission;
  }> {
    return this.commissions.manager.transaction(async (manager) => {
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
        await manager
          .getRepository(Commission)
          .update({ id }, { payload: next });
      }
      return { row, previous: current, next };
    });
  }

  private lifecycle(
    row: Pick<Commission, "lifecycle" | "payload">,
  ): CommissionLifecycle {
    return row.lifecycle ?? classifyLegacyCommission(row.payload).lifecycle;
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
    return {
      ...customerPayload,
      messages: commission.messages.filter((message) => !message.internal),
      lifecycle: lifecycle ?? submittedLifecycle(),
    };
  }

  private toAdmin(row: {
    id: string;
    ownerKey: string;
    payload: unknown;
    createdAt: Date;
    updatedAt: Date;
    lifecycle?: CommissionLifecycle | null;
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
      payload,
    };
  }
}
