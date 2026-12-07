import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";
import type {
  CommissionPaymentEvidenceStatus,
  CommissionPaymentKind,
} from "@rad/types";

/** Private, persisted receipt evidence. It never trusts legacy payment JSON. */
@Entity("CommissionPaymentEvidence")
@Index(
  "UQ_CommissionPaymentEvidence_commission_operation",
  ["commissionId", "operationId"],
  { unique: true },
)
export class CommissionPaymentEvidence {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column("text")
  commissionId!: string;

  @Column("uuid")
  operationId!: string;

  @Column("text")
  submittedBy!: string;

  @Column("text")
  requestHash!: string;

  @Column("text")
  kind!: CommissionPaymentKind;

  @Column("integer")
  amountToman!: number;

  @Column("integer")
  quoteRevision!: number;

  @Column("text")
  receiptImage!: string;

  @Column("text", { unique: true })
  receiptHash!: string;

  @Column("integer", { nullable: true })
  submittedAmountToman!: number | null;

  @Column("text", { nullable: true })
  bankReference!: string | null;

  @Column("timestamptz", { nullable: true })
  transferDate!: Date | null;

  @Column("uuid", { nullable: true })
  paymentAttemptId!: string | null;

  @Column("uuid", { nullable: true })
  receiptAttachmentId!: string | null;

  @Column("text", { default: "pending_review" })
  status!: CommissionPaymentEvidenceStatus;

  @Column("jsonb", { default: () => "'[]'::jsonb" })
  audit!: Array<Record<string, unknown>>;

  @Column("text", { nullable: true })
  reviewedBy!: string | null;

  @Column("timestamptz", { nullable: true })
  reviewedAt!: Date | null;

  @Column("jsonb", { nullable: true })
  rejectionReason!: { fa: string; en: string } | null;

  @CreateDateColumn({ type: "timestamptz" })
  submittedAt!: Date;
}
