import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

/** Tracked discrepancy, dispute, failure, remake, or delivery damage. */
@Entity("CommissionCase")
@Index("IDX_CommissionCase_commission", ["commissionId", "createdAt"])
export class CommissionCase {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("text") kind!:
    | "dispute"
    | "discrepancy"
    | "delivery_issue"
    | "failure"
    | "remake"
    | "damage";
  @Column("text") status!: "open" | "info_requested" | "resolved";
  @Column("boolean", { default: true }) blocking!: boolean;
  @Column("text") reason!: string;
  @Column("text") description!: string;
  @Column("text", { nullable: true }) resolution!: string | null;
  @Column("text", { nullable: true }) managerKey!: string | null;
  @Column("text") authorKey!: string;
  @Column("jsonb", { default: () => "'[]'::jsonb" }) evidence!: string[];
  @Column("text", { nullable: true }) damageReportId!: string | null;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
  @UpdateDateColumn({ type: "timestamptz" }) updatedAt!: Date;
}
