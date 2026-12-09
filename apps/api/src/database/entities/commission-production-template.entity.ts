import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { CommissionProductionStage } from "@rad/types";

/** Reusable, category-specific production stages. Active commissions keep their own snapshot. */
@Entity("CommissionProductionTemplate")
@Index("UQ_CommissionProductionTemplate_key", ["key"], { unique: true })
export class CommissionProductionTemplate {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") key!: string;
  @Column("text", { nullable: true }) categoryId!: string | null;
  @Column("text") name!: string;
  @Column("jsonb") stages!: CommissionProductionStage[];
  @Column("boolean", { default: true }) active!: boolean;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
}
