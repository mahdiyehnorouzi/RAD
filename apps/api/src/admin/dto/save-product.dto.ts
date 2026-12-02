import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { PRODUCT_STATUSES } from "../../inventory/const/product-status";
import type { ProductStatus } from "../../inventory/type";
import { AdminProductImageInputDto } from "./product-image-input.dto";
import { LocalizedTextDto, SavePassportDto } from "./save-passport.dto";
import type { ProductAttributeValue } from "@rad/types";

export class SaveProductDto {
  @ApiPropertyOptional({ example: "clx123abc456" })
  @IsOptional()
  @IsString()
  id?: string;

  /** Pre-reserved RAD number. Ignored on update; the stored number stays. */
  @ApiPropertyOptional({ example: 84 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  radNumber?: number;

  @ApiProperty({ example: "moon-vase" })
  @IsString()
  @MinLength(1)
  slug!: string;

  @ApiProperty({ example: "گلدان ماه" })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ example: "سفال دست‌ساز با لعاب مات و فرم بلند." })
  @IsString()
  @MinLength(1)
  description!: string;

  @ApiPropertyOptional({
    example: "سفال دست‌ساز با لعاب مات.",
    description:
      "Short lede shown under the title on the PDP. Falls back to the " +
      "first 48 characters of `description` when left blank.",
  })
  @IsOptional()
  @IsString()
  subtitle?: string;

  /**
   * Parent category. A category slug (`ceramics`) or a legacy Persian label
   * (`گلدان`). The service resolves it to the stored parent slug.
   */
  @ApiProperty({ example: "ceramics" })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  category!: string;

  /**
   * Optional subcategory slug. Omitted keeps the stored value.
   * Null or blank clears it. When set, the API checks that the child
   * belongs to the selected parent category.
   */
  @ApiPropertyOptional({ nullable: true, example: null })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== "")
  @IsString()
  @MaxLength(64)
  subcategory?: string | null;

  @ApiProperty({ example: 8500000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  price!: number;

  @ApiProperty({
    example: "available",
    enum: PRODUCT_STATUSES,
    description:
      "draft → in_workshop → ready → available → sold → archived. Cart holds are managed by the API.",
  })
  @IsIn(PRODUCT_STATUSES)
  status!: ProductStatus;

  @ApiProperty({ example: "استودیو رَد" })
  @IsString()
  @MinLength(1)
  artist!: string;

  @ApiProperty({
    example: [],
    description:
      "Product images: legacy_base64/static/external carry `src`, seaweedfs carries " +
      "the `objectKey` (SeaweedFS object key) the signed upload from " +
      "POST /admin/products/:slug/images/sign wrote to.",
    type: [AdminProductImageInputDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AdminProductImageInputDto)
  images!: AdminProductImageInputDto[];

  @ApiPropertyOptional({
    description:
      "Attribute values keyed by attribute id. Structurally validated here " +
      "only; required/type/option checks run against the live attribute " +
      "definitions in ProductAttributesService.",
    example: { clx_attr_color: "سفید" },
  })
  @IsOptional()
  @IsObject()
  attributeValues?: Record<string, ProductAttributeValue>;

  @ApiPropertyOptional({
    example: "A hand-thrown vase with a matte glaze.",
    description:
      "English translation of the story (`description`) shown on the " +
      "English storefront. Falls back to the Persian `description` when " +
      "left blank, same as today's create-time default; an update only " +
      "overwrites the stored value when this is explicitly set.",
  })
  @IsOptional()
  @IsString()
  storyEn?: string;

  /**
   * Passport section (editorial life record). Every field left out keeps
   * its current stored value — see `SavePassportDto` and the merge in
   * `AdminService.updateProduct`. Omitting this object entirely leaves the
   * whole `passport` column untouched (e.g. a save from a flow that never
   * loaded the Passport section).
   */
  @ApiPropertyOptional({ type: SavePassportDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SavePassportDto)
  passport?: SavePassportDto;

  /** Public care-instructions tag. Falls back to a generic per-category default when unset. */
  @ApiPropertyOptional({ type: LocalizedTextDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  care?: LocalizedTextDto;
}
