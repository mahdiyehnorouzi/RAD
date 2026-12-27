import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/** Versioned change to an accepted agreement. The accepted snapshot is not edited. */
@Entity("CommissionAmendment")
@Index("IDX_CommissionAmendment_commission", ["commissionId", "createdAt"])
export class CommissionAmendment {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("text") status!: "proposed" | "accepted" | "rejected" | "superseded";
  @Column("text") summary!: string;
  @Column("jsonb", { nullable: true }) specificationFields!: Record<
    string,
    unknown
  > | null;
  @Column("integer") originalTotalToman!: number;
  @Column("integer", { nullable: true }) proposedTotalToman!: number | null;
  @Column("integer", { nullable: true }) differenceToman!: number | null;
  @Column("boolean", { default: false }) blocking!: boolean;
  @Column("text") authorKey!: string;
  @Column("text", { nullable: true }) decidedBy!: string | null;
  @Column("timestamptz", { nullable: true }) decidedAt!: Date | null;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
}
