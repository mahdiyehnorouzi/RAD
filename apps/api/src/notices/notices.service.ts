import { Injectable, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsNull, Repository } from "typeorm";
import { createHash } from "node:crypto";
import { isArtistNotice, shouldSkipDuplicateNotice } from "@rad/types";
import { Notice, User } from "../database/entities";
import { IdentityService } from "../common/identity.service";
import type { Actor } from "../common/identity";
import type { StoredNoticeKind } from "./notice-kinds";
import { canAdmin } from "../admin/permissions";

@Injectable()
export class NoticesService {
  constructor(
    @InjectRepository(Notice)
    private readonly notices: Repository<Notice>,
    private readonly identity: IdentityService,
    @Optional()
    @InjectRepository(User)
    private readonly users?: Repository<User>,
  ) {}

  async list(actor: Actor) {
    return this.snapshot(this.identity.key(actor));
  }

  private async snapshot(ownerKey: string) {
    const notices = await this.notices.find({
      where: { ownerKey },
      order: { createdAt: "DESC" },
      take: 50,
    });
    const visible = notices
      .filter((notice) => isArtistNotice(notice.kind))
      .slice(0, 20);
    return {
      notices: visible.map((notice) => this.toNotice(notice)),
      unread: visible.filter((notice) => !notice.read).length,
    };
  }

  private toNotice(notice: {
    id: string;
    kind: string;
    productSlug: string | null;
    messageId: string | null;
    read: boolean;
    createdAt: Date;
  }) {
    return {
      id: notice.id,
      kind: notice.kind as StoredNoticeKind,
      productSlug: notice.productSlug ?? undefined,
      messageId: notice.messageId ?? undefined,
      read: notice.read,
      createdAt: notice.createdAt.getTime(),
    };
  }

  /**
   * Public create is a no-op. Favorite, cart, and checkout notices are the
   * customer's own actions. Studio events go through `createForOwner`.
   */
  async create(actor: Actor, kind?: StoredNoticeKind, productSlug?: string) {
    void kind;
    void productSlug;
    return this.list(actor);
  }

  async createForOwner(
    ownerKey: string,
    kind: StoredNoticeKind,
    productSlug?: string,
    messageId?: string,
  ) {
    if (!isArtistNotice(kind)) return this.snapshot(ownerKey);
    if (kind !== "commission_message") {
      const existing = await this.notices.findOne({
        where: {
          ownerKey,
          kind,
          read: false,
          productSlug: productSlug ? productSlug : IsNull(),
        },
      });
      if (shouldSkipDuplicateNotice(kind, Boolean(existing))) {
        return this.snapshot(ownerKey);
      }
    }
    await this.notices.save(
      this.notices.create({
        ownerKey,
        kind,
        productSlug: productSlug ?? null,
        messageId: messageId ?? null,
      }),
    );
    return this.snapshot(ownerKey);
  }

  /** Best-effort notification fan-out after a committed commission event. */
  async createCommissionFinancialEvent(
    commissionId: string,
    customerKey: string,
    assignedArtistId: string | null | undefined,
    kind: Extract<StoredNoticeKind, `commission_${string}`>,
    targets: { customer?: boolean; artist?: boolean; finance?: boolean } = {},
  ) {
    const recipients = new Set<string>();
    if (targets.customer) recipients.add(customerKey);
    if (targets.artist && assignedArtistId)
      recipients.add(`user:${assignedArtistId}`);
    if (targets.finance) {
      const users = await this.users?.find({
        where: { role: "admin", status: "active" },
        select: { id: true, adminRole: true },
      });
      for (const user of users ?? []) {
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
        this.createForOwner(ownerKey, kind, commissionId),
      ),
    );
  }

  /** Marks exactly one commission message's notice read, not the whole conversation (BUG-03). */
  async markCommissionMessageRead(
    actor: Actor,
    commissionId: string,
    messageId: string,
  ) {
    await this.notices.update(
      {
        ownerKey: this.identity.key(actor),
        kind: "commission_message",
        productSlug: commissionId,
        messageId,
        read: false,
      },
      { read: true },
    );
    return this.list(actor);
  }

  async staffReadKeys(userId: string) {
    const rows = await this.notices.find({
      where: { ownerKey: `staff:${userId}`, kind: "staff_read" },
      select: { productSlug: true },
    });
    return rows.flatMap((row) => (row.productSlug ? [row.productSlug] : []));
  }

  async markStaffRead(userId: string, key: string) {
    const ownerKey = `staff:${userId}`;
    const id = createHash("sha256")
      .update(JSON.stringify([ownerKey, key]))
      .digest("hex");
    await this.notices.upsert(
      { id, ownerKey, kind: "staff_read", productSlug: key, read: true },
      ["id"],
    );
    return { key };
  }

  async markRead(actor: Actor, id: string) {
    await this.notices.update(
      { ownerKey: this.identity.key(actor), id, read: false },
      { read: true },
    );
    return this.list(actor);
  }

  async markAllRead(actor: Actor) {
    await this.notices.update(
      { ownerKey: this.identity.key(actor), read: false },
      { read: true },
    );
    return this.list(actor);
  }
}
