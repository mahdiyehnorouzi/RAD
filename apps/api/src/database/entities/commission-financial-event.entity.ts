import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/** Append-only customer-funds ledger. Corrections use compensating rows. */
@Entity("CommissionFinancialEvent")
@Index("UQ_CommissionFinancialEvent_idempotency", ["idempotencyKey"], {
  unique: true,
})
@Index("UQ_CommissionFinancialEvent_providerReference", ["providerReference"], {
  unique: true,
})
@Index("IDX_CommissionFinancialEvent_commission", ["commissionId", "createdAt"])
export class CommissionFinancialEvent {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("text") eventType!:
    "payment_verified" | "refund_completed" | "adjustment";
  @Column("text") kind!: "deposit" | "balance" | "adjustment";
  @Column("integer") amountToman!: number;
  @Column("text") idempotencyKey!: string;
  @Column("text", { nullable: true }) providerReference!: string | null;
  @Column("uuid", { nullable: true }) attemptId!: string | null;
  @Column("uuid", { nullable: true }) evidenceId!: string | null;
  @Column("uuid", { nullable: true }) refundId!: string | null;
  @Column("text") actorKey!: string;
  @Column("text", { nullable: true }) reason!: string | null;
  @Column("jsonb", { default: () => "'{}'::jsonb" }) details!: Record<
    string,
    unknown
  >;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
}
