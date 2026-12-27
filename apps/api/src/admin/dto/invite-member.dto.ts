import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsIn, IsString, MinLength } from "class-validator";
import type { AdminRole } from "@rad/types";

export class InviteMemberDto {
  @ApiProperty({ example: "Sara Ahmadi" })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ example: "editor@rad.studio" })
  @IsEmail()
  email!: string;

  @ApiProperty({
    example: "editor",
    enum: ["manager", "editor", "viewer", "finance"],
  })
  @IsIn(["manager", "editor", "viewer", "finance"])
  role!: Exclude<AdminRole, "owner">;
}
