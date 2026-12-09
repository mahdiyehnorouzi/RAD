import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";
import type { CommissionProductionStage } from "@rad/types";

export type CommissionAddressSnapshot = {
  addressId: string;
  recipientName: string;
  phone: string;
  provinceId: string;
  cityId: string;
  provinceLabel: string;
  cityLabel: string;
  address: string;
  postalCode: string | null;
  instructions: string | null;
  confirmedAt: number;
};

@Entity("CommissionProductionState")
export class CommissionProductionState {
  @PrimaryColumn("text") commissionId!: string;
  @Column("text") templateKey!: string;
  @Column("text", { nullable: true }) categoryId!: string | null;
  @Column("jsonb") stages!: CommissionProductionStage[];
  @Column("text") status!:
    | "in_progress"
    | "paused"
    | "qc_passed"
    | "revealed";
  @Column("integer") stageIndex!: number;
  @Column("jsonb", { default: () => "'[]'::jsonb" })
  completedStageIds!: string[];
  @Column("timestamptz") startedAt!: Date;
  @Column("text") startedBy!: string;
  @Column("text") artistId!: string;
  @Column("integer") acceptedQuoteRevision!: number;
  @Column("integer", { nullable: true }) productionDays!: number | null;
  @Column("text", { nullable: true }) deliveryWindow!: string | null;
  @Column("timestamptz", { nullable: true }) originalCompletionAt!: Date | null;
  @Column("timestamptz", { nullable: true }) currentCompletionAt!: Date | null;
  @Column("integer", { nullable: true }) shippingAmountToman!: number | null;
  @Column("text", { nullable: true }) shippingTerms!: string | null;
  @Column("jsonb", { nullable: true }) qc!: {
    notes: string;
    matchesSpecification: boolean;
    attachmentIds: string[];
    at: number;
  } | null;
  @Column("text", { nullable: true }) feedbackHoldEventId!: string | null;
  @Column("text", { default: "none" }) packagingStatus!: "none" | "completed";
  @Column("jsonb", { nullable: true }) packaging!: {
    notes: string | null;
    weightGrams: number | null;
    dimensions: string | null;
    attachmentIds: string[];
    at: number;
  } | null;
  @Column("jsonb", { nullable: true }) addressSnapshot!:
    | CommissionAddressSnapshot
    | null;
  @Column("jsonb", { nullable: true }) shipment!: {
    methodId: "agreed_post" | "studio_handoff";
    carrierName: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    reference: string;
    actorKey: string;
    dispatchedAt: number;
  } | null;
  @Column("jsonb", { nullable: true }) delivery!: {
    mode: "customer" | "manager";
    note: string | null;
    attachmentIds: string[];
    actorKey: string;
    confirmedAt: number;
  } | null;
  @Column("timestamptz", { nullable: true }) completedAt!: Date | null;
  @UpdateDateColumn({ type: "timestamptz" }) updatedAt!: Date;
}
