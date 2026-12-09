import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/** Append-only production, reveal, shipment, and feedback history. */
@Entity("CommissionProductionEvent")
@Index("IDX_CommissionProductionEvent_commission", [
  "commissionId",
  "createdAt",
])
export class CommissionProductionEvent {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("text") kind!: string;
  @Column("text") authorKey!: string;
  @Column("text") visibility!: "customer" | "internal";
  @Column("jsonb") payload!: Record<string, unknown>;
  @Column("integer") lifecycleRevision!: number;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
}
