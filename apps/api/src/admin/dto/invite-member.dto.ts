import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
} from "class-validator";
import type { AdminRole } from "@rad/types";

export class InviteMemberDto {
  @ApiPropertyOptional({ example: "Sara Ahmadi" })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional({ example: "editor@rad.studio" })
  @ValidateIf((body: InviteMemberDto) => !body.phone?.trim())
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: "09123456789" })
  @ValidateIf((body: InviteMemberDto) => !body.email?.trim())
  @IsString()
  @MinLength(10)
  phone?: string;

  @ApiPropertyOptional({
    example: "editor",
    enum: ["manager", "editor", "viewer", "finance"],
  })
  @IsIn(["manager", "editor", "viewer", "finance"])
  role!: Exclude<AdminRole, "owner">;
}
