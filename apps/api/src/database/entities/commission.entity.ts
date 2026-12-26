import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from "typeorm";
import type { CommissionLifecycle } from "@rad/types";

@Entity("Commission")
export class Commission {
  @PrimaryColumn("text")
  id!: string;

  @Index()
  @Column("text")
  ownerKey!: string;

  @Column("jsonb")
  payload!: unknown;

  /** Additive, server-owned normalized lifecycle state; null only during rollout. */
  @Column("jsonb", { nullable: true })
  lifecycle!: CommissionLifecycle | null;

  @Index()
  @Column("text", { nullable: true })
  categoryId!: string | null;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updatedAt!: Date;
}
