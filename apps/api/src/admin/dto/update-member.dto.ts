import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional } from "class-validator";
import type { AdminRole } from "@rad/types";

export class UpdateMemberDto {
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
