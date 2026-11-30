import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { BEFORE_RAD_STAGES, type BeforeRadStageId } from "@rad/types";

/** `{ fa, en }` — the shape every editorial Passport text field uses. */
export class LocalizedTextDto {
  @ApiPropertyOptional({ example: "در کارگاه ثبت شد." })
  @IsString()
  @MaxLength(2000)
  fa!: string;

  @ApiPropertyOptional({ example: "Recorded in the workshop." })
  @IsString()
  @MaxLength(2000)
  en!: string;
}

export class PassportPhotoDto {
  // No length cap: this references an already-uploaded product image (a
  // short CDN URL for seaweedfs-backed storage, or a full legacy_base64
  // data URI — the same shape apps/admin/lib/admin-data.ts's `images`
  // already carries with no length limit of its own; the editor only ever
  // sets this from one of those, it is not a fresh upload needing its own
  // size validation here).
  @ApiPropertyOptional({ example: "https://cdn.rad-object.com/…" })
  @IsString()
  src!: string;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  note!: LocalizedTextDto;
}

export class BeforeRadFrameDto {
  @ApiPropertyOptional({ enum: BEFORE_RAD_STAGES })
  @IsIn(BEFORE_RAD_STAGES as unknown as string[])
  id!: BeforeRadStageId;

  // Same as PassportPhotoDto.src above: an already-uploaded image reference, no length cap.
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  src?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(32)
  color!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(32)
  accent!: string;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  caption?: LocalizedTextDto;
}

export class PassportPlaceDto {
  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  place!: LocalizedTextDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  note!: LocalizedTextDto;
}

export class PassportTransferDto {
  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  from!: LocalizedTextDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  to!: LocalizedTextDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  when!: LocalizedTextDto;
}

export class WorkMarkDto {
  @ApiPropertyOptional({ description: "Percentage of the image width, 0–100" })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  x!: number;

  @ApiPropertyOptional({ description: "Percentage of the image height, 0–100" })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  y!: number;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  title!: LocalizedTextDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  note!: LocalizedTextDto;
}

export class PassportWhereaboutsDto {
  @ApiPropertyOptional({ type: LocalizedTextDto })
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  current!: LocalizedTextDto;

  @ApiPropertyOptional({ type: [PassportPlaceDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PassportPlaceDto)
  trail!: PassportPlaceDto[];
}

/**
 * Editorial Passport content, merged onto the existing `Product.passport`
 * jsonb column field-by-field (see `AdminService.updateProduct`) — a field
 * left out of this object on save keeps whatever value it already had, and
 * any property outside this shape that the column happens to hold (future
 * fields, hand-seeded data) is preserved untouched. There is deliberately no
 * "family"/lineage field here — see ADR backlog note in the PR description;
 * the hardcoded `artworkFamilies` registry is out of scope for this change.
 */
export class SavePassportDto {
  @ApiPropertyOptional({ type: LocalizedTextDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  dateCreated?: LocalizedTextDto | null;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  city?: LocalizedTextDto;

  @ApiPropertyOptional({ type: PassportPhotoDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PassportPhotoDto)
  firstSketch?: PassportPhotoDto;

  @ApiPropertyOptional({ type: [PassportPhotoDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PassportPhotoDto)
  construction?: PassportPhotoDto[];

  @ApiPropertyOptional({ type: LocalizedTextDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  unexpectedChanges?: LocalizedTextDto | null;

  @ApiPropertyOptional({ type: [PassportTransferDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PassportTransferDto)
  transfers?: PassportTransferDto[];

  @ApiPropertyOptional({ type: [WorkMarkDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkMarkDto)
  marks?: WorkMarkDto[];

  @ApiPropertyOptional({ type: PassportWhereaboutsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PassportWhereaboutsDto)
  whereabouts?: PassportWhereaboutsDto;

  @ApiPropertyOptional({ type: [BeforeRadFrameDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BeforeRadFrameDto)
  beforeRad?: BeforeRadFrameDto[];

  /**
   * Lineage/family fields — out of scope for this PR (see the hardcoded
   * `artworkFamilies` registry backlog note in the PR description). Declared
   * here only so round-tripping a record that already has one (seeded, or
   * written by a future feature) does not fail whitelist validation; no
   * admin control here reads or writes them.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  inspiredBy?: number;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  inspiredNote?: LocalizedTextDto;

  @ApiPropertyOptional()
  @IsOptional()
  traits?: Record<string, number>;
}
