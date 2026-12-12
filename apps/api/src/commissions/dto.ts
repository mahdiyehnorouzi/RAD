import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import {
  Allow,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsInt,
  Min,
  IsString,
  IsUUID,
  MinLength,
  IsArray,
  ArrayUnique,
  IsDateString,
  MaxLength,
} from "class-validator";
import { COMMISSION_COMMANDS, type CommissionCommandInput } from "@rad/types";
import type { CommissionNegotiationCommand } from "@rad/types";
import type {
  LocaleCopy,
  MakingBrief,
  MakingCommission,
} from "./commission.types";

const localeCopyExample = {
  fa: "متن فارسی",
  en: "English text",
};

const briefExample: MakingBrief = {
  concept: "A hand-thrown bowl with matte glaze",
  dimensions: "20cm diameter, 8cm height",
  material: "Stoneware",
  intendedUse: "Daily dining",
  budget: "5-8 million toman",
  permission: "Artist may suggest material changes",
  category: "tableware",
};

export class CreateCommissionDto {
  @ApiPropertyOptional({
    description: "Stable UUIDv4 reused for safe registration retries",
  })
  @IsOptional()
  @IsUUID("4")
  operationId?: string;

  @ApiProperty({ example: "Mahdiyeh Norozi" })
  @IsString()
  @MinLength(1)
  customerName!: string;

  @ApiProperty({ example: briefExample })
  @IsObject()
  brief!: MakingBrief;

  @ApiPropertyOptional({
    example: { fa: "کاسه سفارشی", en: "Custom bowl" },
  })
  @IsOptional()
  @IsObject()
  title?: LocaleCopy;

  @ApiPropertyOptional({
    description: "Version of each custom-order rule the customer accepted",
    example: {
      custom: "2026-11-09",
      terms: "2026-11-09",
      privacy: "2026-09-27",
    },
  })
  @IsOptional()
  @IsObject()
  acceptedPolicies?: Record<string, string>;
}

export class UpdateArtistManagementDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  categoryIds!: string[];

  @IsBoolean()
  available!: boolean;

  @IsOptional()
  @IsDateString()
  unavailableUntil!: string | null;

  @IsInt()
  @Min(1)
  capacity!: number;

  @IsBoolean()
  autoAssignEnabled!: boolean;
}

export class SaveCommissionDto {
  @ApiProperty({
    description: "Full commission payload as returned by GET /commissions/:id",
    example: {
      id: "cm-abc123",
      title: { fa: "کاسه سفارشی", en: "Custom bowl" },
      customerName: "Mahdiyeh Norozi",
      artistName: "RAD Studio",
      brief: briefExample,
      stage: "design_submitted",
      nextActor: "artist",
      estimatedCompletion: 1_700_000_000_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      kilnLocked: false,
      messages: [],
      changeRequests: [],
      updates: [],
      payments: [],
      audit: [],
      internalNotes: [],
    },
  })
  @Allow()
  payload!: MakingCommission;
}

export class CommissionMessageDto {
  @ApiProperty({
    example: {
      fa: "سلام، لطفاً ابعاد نهایی را تأیید کنید.",
      en: "Hello, please confirm the final dimensions.",
    },
  })
  @IsObject()
  body!: LocaleCopy;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  internal?: boolean;

  @ApiPropertyOptional({ description: "Stable UUID for message retries" })
  @IsOptional()
  @IsUUID("4")
  operationId?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  attachmentIds?: string[];
}

export class CommissionAttachmentSignDto {
  @IsString() @MinLength(1) @MaxLength(180) fileName!: string;
  @IsString() @MinLength(1) @MaxLength(120) mimeType!: string;
  @IsInt() @Min(1) sizeBytes!: number;
  @IsOptional()
  @IsIn([
    "conversation",
    "payment_receipt",
    "refund_evidence",
    "production_media",
    "dispute_evidence",
  ])
  purpose?:
    | "conversation"
    | "payment_receipt"
    | "refund_evidence"
    | "production_media"
    | "dispute_evidence";
}

export class CommissionAttachmentVerifyDto {
  @IsUUID("4") attachmentId!: string;
}

export class CommissionAttachmentLinkDto {
  @IsString() @MinLength(3) @MaxLength(100) messageId!: string;
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  attachmentIds!: string[];
}

export class CommissionDecideDto {
  @ApiProperty({
    example: "approve",
    enum: ["approve", "request_change", "offer_alternative", "decline"],
  })
  @IsIn(["approve", "request_change", "offer_alternative", "decline"])
  decision!: "approve" | "request_change" | "offer_alternative" | "decline";

  @ApiPropertyOptional({ example: localeCopyExample })
  @IsOptional()
  @IsObject()
  reason?: LocaleCopy;

  @ApiPropertyOptional({ example: localeCopyExample })
  @IsOptional()
  @IsObject()
  alternative?: LocaleCopy;

  @ApiPropertyOptional({
    example: {
      whatChanged: localeCopyExample,
      whyNecessary: localeCopyExample,
      priceImpact: localeCopyExample,
      timeImpact: localeCopyExample,
    },
  })
  @IsOptional()
  @IsObject()
  change?: {
    whatChanged: LocaleCopy;
    whyNecessary: LocaleCopy;
    priceImpact: LocaleCopy;
    timeImpact: LocaleCopy;
  };
}

/** Versioned command envelope; command-specific business validation is server-side. */
export class CommissionCommandDto {
  @ApiProperty({ description: "Stable UUIDv4 reused for safe retries" })
  @IsUUID("4")
  operationId!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @ApiProperty({ enum: COMMISSION_COMMANDS })
  @IsString()
  @IsIn(COMMISSION_COMMANDS)
  type!: CommissionCommandInput["type"];

  @ApiPropertyOptional({ description: "Command-specific intent fields" })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class CommissionNegotiationDto {
  @IsUUID("4")
  operationId!: string;

  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @IsObject()
  command!: CommissionNegotiationCommand;
}

export class SubmitCommissionPaymentEvidenceDto {
  @ApiProperty({ description: "Stable UUIDv4 reused for safe receipt retries" })
  @IsUUID("4")
  operationId!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @ApiProperty({ enum: ["deposit", "balance"] })
  @IsIn(["deposit", "balance"])
  kind!: "deposit" | "balance";

  @ApiProperty({ description: "JPEG, PNG, or WebP receipt image data URL" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  receiptImage?: string;

  @IsOptional()
  @IsUUID("4")
  receiptAttachmentId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  submittedAmountToman?: number;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(80)
  bankReference?: string;

  @IsOptional()
  @IsDateString()
  transferDate?: string;

  @IsOptional()
  @IsUUID("4")
  paymentAttemptId?: string;
}

export class StartCommissionPaymentDto {
  @IsUUID("4") operationId!: string;
  @IsInt() @Min(0) expectedRevision!: number;
  @IsIn(["deposit", "balance"]) kind!: "deposit" | "balance";
  @IsIn(["zarinpal", "card_to_card"]) method!: "zarinpal" | "card_to_card";
}

export class RequestCommissionSettlementDto {
  @IsUUID("4") operationId!: string;
  @IsInt() @Min(0) expectedRevision!: number;
}

export class ResolveCommissionPaymentAttemptDto {
  @IsUUID("4")
  operationId!: string;

  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @IsIn(["confirm_payment", "confirm_not_paid"])
  decision!: "confirm_payment" | "confirm_not_paid";

  @IsOptional()
  @IsString()
  @MaxLength(120)
  providerReference?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(500)
  reason!: string;
}

export class CreateCommissionRefundDto {
  @IsUUID("4") operationId!: string;
  @IsUUID("4") paymentEventId!: string;
  @IsInt() @Min(1) amountToman!: number;
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}

export class CompleteCommissionRefundDto {
  @IsString() @MinLength(4) @MaxLength(120) providerReference!: string;
  @IsString() @MinLength(8) @MaxLength(500) completionEvidence!: string;
}

export class ReviewCommissionRefundDto {
  @IsUUID("4") operationId!: string;
  @IsIn(["complete", "reject"]) decision!: "complete" | "reject";
  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(120)
  providerReference?: string;
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  completionEvidence?: string;
  @IsOptional() @IsString() @MinLength(5) @MaxLength(500) reason?: string;
}

export class CommissionProductionCommandDto {
  @IsUUID("4") operationId!: string;
  @IsInt() @Min(0) expectedRevision!: number;
  @IsString() @MinLength(3) @MaxLength(80) type!: string;
  @IsOptional() @IsObject() data?: Record<string, unknown>;
}

export class ReviewCommissionPaymentEvidenceDto {
  @ApiProperty({ description: "Stable UUIDv4 reused for safe review retries" })
  @IsUUID("4")
  operationId!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @ApiProperty({ enum: ["approve", "reject"] })
  @IsIn(["approve", "reject"])
  decision!: "approve" | "reject";

  @ApiPropertyOptional({ example: localeCopyExample })
  @IsOptional()
  @IsObject()
  reason?: LocaleCopy;
}
