import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/** Durable idempotency receipt and normalized accepted command for a commission. */
@Entity("CommissionCommandReceipt")
@Index(
  "UQ_CommissionCommandReceipt_commission_operation",
  ["commissionId", "operationId"],
  { unique: true },
)
export class CommissionCommandReceipt {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column("text")
  commissionId!: string;

  @Column("uuid")
  operationId!: string;

  @Column("text")
  actorKey!: string;

  @Column("text")
  requestHash!: string;

  @Column("jsonb")
  command!: unknown;

  @Column("jsonb")
  result!: unknown;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date;
}
