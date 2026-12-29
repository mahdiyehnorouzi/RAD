import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MinLength,
  ValidateIf,
} from "class-validator";

export class ResetPasswordDto {
  @ApiPropertyOptional({ example: "customer@example.com" })
  @ValidateIf((body: ResetPasswordDto) => !body.phone?.trim())
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: "09123456789" })
  @ValidateIf((body: ResetPasswordDto) => !body.email?.trim())
  @IsString()
  @MinLength(10)
  phone?: string;

  @ApiPropertyOptional({ example: "123456", minLength: 6, maxLength: 6 })
  @IsString()
  @Length(6, 6)
  code!: string;

  @ApiPropertyOptional({ example: "new-password123", minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;
}
