import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import { AdminGuard } from "../common/guards/admin.guard";
import type { AuthedRequest } from "../common/session.middleware";
import { IdentityService } from "../common/identity.service";
import { CommissionNotificationsService } from "./commission-notifications.service";

class TestResultDto {
  @IsString()
  outcome!: "submitted" | "transient" | "permanent" | "ambiguous";

  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  reference?: string;
}
class NotificationActionDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

class ProviderStatusDto {
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  secret!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  providerReference!: string;

  @IsOptional()
  @IsBoolean()
  delivered?: boolean;
}

@Controller("admin/commission-notifications")
@UseGuards(AdminGuard)
export class CommissionNotificationsController {
  constructor(
    private readonly notifications: CommissionNotificationsService,
    private readonly identity: IdentityService,
  ) {}

  @Get()
  async list(
    @Req() request: AuthedRequest,
    @Query("commissionId") commissionId?: string,
    @Query("status") status?: string,
    @Query("eventType") eventType?: string,
  ) {
    return this.notifications.list(await this.identity.fromRequest(request), {
      commissionId,
      status,
      eventType,
    });
  }

  @Post("process")
  async process(@Req() request: AuthedRequest) {
    return this.notifications.processFor(
      await this.identity.fromRequest(request),
    );
  }

  @Post("evaluate-sla")
  async evaluate(@Req() request: AuthedRequest) {
    return this.notifications.evaluateFor(
      await this.identity.fromRequest(request),
    );
  }

  @Post("test-result")
  async testResult(@Req() request: AuthedRequest, @Body() body: TestResultDto) {
    const outcome = body.outcome;
    const result =
      outcome === "submitted"
        ? { outcome, reference: body.reference ?? "test-receipt" }
        : { outcome, category: body.category ?? outcome };
    return this.notifications.setTestResult(
      await this.identity.fromRequest(request),
      result,
    );
  }

  @Post(":id/retry")
  async retry(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body() body: NotificationActionDto,
  ) {
    return this.notifications.retry(
      await this.identity.fromRequest(request),
      id,
      body.reason,
    );
  }

  @Post(":id/suppress")
  async suppress(
    @Req() request: AuthedRequest,
    @Param("id") id: string,
    @Body() body: NotificationActionDto,
  ) {
    return this.notifications.suppress(
      await this.identity.fromRequest(request),
      id,
      body.reason,
    );
  }
}

@Controller("commission-notifications")
export class CommissionNotificationCallbackController {
  constructor(private readonly notifications: CommissionNotificationsService) {}

  @Post("provider-status")
  status(@Body() body: ProviderStatusDto) {
    return this.notifications.markDelivered({
      secret: body.secret,
      providerReference: body.providerReference,
      delivered: Boolean(body.delivered),
    });
  }
}
