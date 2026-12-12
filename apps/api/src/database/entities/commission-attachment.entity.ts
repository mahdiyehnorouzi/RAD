import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/** Durable ownership and lifecycle record for private commission conversation media. */
@Entity("CommissionAttachment")
@Index("IDX_CommissionAttachment_commission", ["commissionId", "createdAt"])
@Index("UQ_CommissionAttachment_objectKey", ["objectKey"], { unique: true })
export class CommissionAttachment {
  @PrimaryGeneratedColumn("uuid") id!: string;
  @Column("text") commissionId!: string;
  @Column("text") ownerKey!: string;
  @Column("text", { default: "conversation" }) purpose!:
    | "conversation"
    | "payment_receipt"
    | "refund_evidence"
    | "production_media"
    | "dispute_evidence";
  @Column("text") objectKey!: string;
  @Column("text") fileName!: string;
  @Column("text") mimeType!: string;
  @Column("integer") sizeBytes!: number;
  @Column("text") mediaKind!: "image" | "audio" | "document";
  @Column("text", { default: "pending" }) status!:
    "pending" | "ready" | "linked" | "deleting";
  @Column("text", { nullable: true }) messageId!: string | null;
  @Column("text", { nullable: true }) contentHash!: string | null;
  @Column("jsonb", { nullable: true }) messageSnapshot!: unknown | null;
  @Column("timestamptz") expiresAt!: Date;
  @CreateDateColumn({ type: "timestamptz" }) createdAt!: Date;
}
