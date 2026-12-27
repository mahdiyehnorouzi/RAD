import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity("CommissionRefund")
@Index("IDX_CommissionRefund_status", ["status", "createdAt"])
@Index(
  "UQ_CommissionRefund_commission_operation",
  ["commissionId", "operationId"],
  { unique: true },
)
export class CommissionRefund {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("uuid") operationId!: string;
  @Column("text") requestHash!: string;
  @Column("uuid") paymentEventId!: string;
  @Column("integer") amountToman!: number;
  @Column("text") reason!: string;
  @Column("text") requestedBy!: string;
  @Column("text") status!: "pending" | "completed" | "rejected";
  @Column("text", { nullable: true }) reviewedBy!: string | null;
  @Column("text", { nullable: true }) providerReference!: string | null;
  @Column("text", { nullable: true }) completionEvidence!: string | null;
  @Column("text", { nullable: true }) reviewReason!: string | null;
  @Column("jsonb", { default: () => "'[]'::jsonb" }) audit!: Array<
    Record<string, unknown>
  >;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
  @UpdateDateColumn({ type: "timestamptz" }) updatedAt!: Date;
}
