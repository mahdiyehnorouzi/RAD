import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import type { AdminRole } from "@rad/types";

export class UpdateMemberDto {
  @ApiPropertyOptional({ example: "Sara Ahmadi" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ example: "09123456789", nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  adminPhone?: string | null;

  @ApiPropertyOptional({
    example: "editor",
    enum: ["owner", "manager", "editor", "viewer", "finance"],
  })
  @IsOptional()
  @IsIn(["owner", "manager", "editor", "viewer", "finance"])
  role?: AdminRole;

  @ApiPropertyOptional({ example: "active", enum: ["active", "invited"] })
  @IsOptional()
  @IsIn(["active", "invited"])
  status?: "active" | "invited";
}
