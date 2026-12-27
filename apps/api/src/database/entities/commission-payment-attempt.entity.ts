import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

/** Durable attempt row is created before an external gateway can be opened. */
@Entity("CommissionPaymentAttempt")
@Index(
  "UQ_CommissionPaymentAttempt_operation",
  ["commissionId", "operationId"],
  { unique: true },
)
@Index("UQ_CommissionPaymentAttempt_authority", ["authority"], { unique: true })
@Index("UQ_CommissionPaymentAttempt_providerReference", ["providerReference"], {
  unique: true,
})
@Index("IDX_CommissionPaymentAttempt_queue", ["status", "createdAt"])
export class CommissionPaymentAttempt {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("text") customerKey!: string;
  @Column("uuid") operationId!: string;
  @Column("text") requestHash!: string;
  @Column("text") kind!: "deposit" | "balance";
  @Column("text") method!: "zarinpal" | "card_to_card";
  @Column("integer") amountToman!: number;
  @Column("integer") quoteRevision!: number;
  @Column("text") status!: string;
  @Column("text", { nullable: true }) authority!: string | null;
  @Column("text", { nullable: true }) providerReference!: string | null;
  @Column("jsonb", { default: () => "'{}'::jsonb" }) providerEvidence!: Record<
    string,
    unknown
  >;
  @Column("text", { nullable: true }) failureCode!: string | null;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
  @UpdateDateColumn({ type: "timestamptz" }) updatedAt!: Date;
}
