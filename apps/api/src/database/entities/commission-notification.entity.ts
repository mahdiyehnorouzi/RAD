import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

export type CommissionNotificationStatus =
  | "pending"
  | "processing"
  | "submitted"
  | "delivered"
  | "retry_scheduled"
  | "failed"
  | "suppressed"
  | "reconciliation_required";

@Entity("CommissionNotification")
@Index("IDX_CommissionNotification_claim", ["status", "nextAttemptAt"])
@Index("IDX_CommissionNotification_commission", ["commissionId", "createdAt"])
export class CommissionNotification {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column("text")
  commissionId!: string;

  @Column("text")
  eventType!: string;

  @Column("integer", { nullable: true })
  lifecycleRevision!: number | null;

  @Column("text", { nullable: true })
  recipientUserId!: string | null;

  @Column("text")
  recipientRole!: string;

  @Column("text")
  channel!: string;

  @Column("text")
  templateKey!: string;

  @Column("integer")
  templateVersion!: number;

  @Column("jsonb")
  variables!: Record<string, string>;

  @Column("text", { unique: true })
  dedupKey!: string;

  @Column("text")
  status!: CommissionNotificationStatus;

  @Column("integer", { default: 0 })
  attemptCount!: number;

  @Column("timestamptz", { default: () => "now()" })
  nextAttemptAt!: Date;

  @Column("timestamptz", { nullable: true })
  leaseUntil!: Date | null;

  @Column("text", { nullable: true })
  providerReference!: string | null;

  @Column("text", { nullable: true })
  errorCategory!: string | null;

  @Column("uuid")
  correlationId!: string;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date;

  @Column("timestamptz", { nullable: true })
  submittedAt!: Date | null;

  @Column("timestamptz", { nullable: true })
  deliveredAt!: Date | null;

  @Column("jsonb", { default: () => "'[]'::jsonb" })
  audit!: Array<Record<string, string>>;
}
