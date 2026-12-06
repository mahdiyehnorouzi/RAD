import { Body, Controller, Get, Param, Post, Put, Req } from "@nestjs/common";
import { CommissionsService } from "./commissions.service";
import {
  CommissionCommandDto,
  CommissionNegotiationDto,
  CommissionMessageDto,
  CreateCommissionDto,
  SaveCommissionDto,
  SubmitCommissionPaymentEvidenceDto,
} from "./dto";
import type { CommissionCommandInput } from "@rad/types";
import { IdentityService } from "../common/identity.service";
import type { AuthedRequest } from "../common/session.middleware";

@Controller("commissions")
export class CommissionsController {
  constructor(
    private readonly commissions: CommissionsService,
    private readonly identity: IdentityService,
  ) {}

  @Get()
  async list(@Req() request: AuthedRequest) {
    return this.commissions.listMine(await this.identity.fromRequest(request));
  }

  @Get("workshop")
  async listWorkshop(@Req() request: AuthedRequest) {
    return this.commissions.listWorkshop(
      await this.identity.fromRequest(request),
    );
  }

  @Get("workshop/:id")
  async getWorkshop(@Param("id") id: string, @Req() request: AuthedRequest) {
    return this.commissions.getWorkshopCommission(
      await this.identity.fromRequest(request),
      id,
    );
  }

  @Put("workshop/:id")
  async saveWorkshop(
    @Param("id") id: string,
    @Body() body: SaveCommissionDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.saveWorkshop(
      await this.identity.fromRequest(request),
      id,
      body.payload,
    );
  }

  @Get(":id")
  async get(@Param("id") id: string, @Req() request: AuthedRequest) {
    return this.commissions.getMine(
      await this.identity.fromRequest(request),
      id,
    );
  }

  @Post()
  async create(
    @Body() body: CreateCommissionDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.create(
      await this.identity.fromRequest(request),
      body,
    );
  }

  @Put(":id")
  async save(
    @Param("id") id: string,
    @Body() body: SaveCommissionDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.saveMine(
      await this.identity.fromRequest(request),
      id,
      body.payload,
    );
  }

  @Post(":id/messages")
  async message(
    @Param("id") id: string,
    @Body() body: CommissionMessageDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.addMineMessage(
      await this.identity.fromRequest(request),
      id,
      body.body,
      body.operationId,
    );
  }

  @Post(":id/commands")
  async command(
    @Param("id") id: string,
    @Body() body: CommissionCommandDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.executeCommand(
      await this.identity.fromRequest(request),
      id,
      {
        operationId: body.operationId,
        expectedRevision: body.expectedRevision,
        command: {
          type: body.type,
          ...(body.data ?? {}),
        } as CommissionCommandInput,
      },
    );
  }

  @Post(":id/negotiation")
  async negotiation(
    @Param("id") id: string,
    @Body() body: CommissionNegotiationDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.executeNegotiation(
      await this.identity.fromRequest(request),
      id,
      body,
    );
  }

  @Post(":id/payment-evidence")
  async submitPaymentEvidence(
    @Param("id") id: string,
    @Body() body: SubmitCommissionPaymentEvidenceDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.submitPaymentEvidence(
      await this.identity.fromRequest(request),
      id,
      body,
    );
  }

  @Post("workshop/:id/messages")
  async workshopMessage(
    @Param("id") id: string,
    @Body() body: CommissionMessageDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.addWorkshopMessage(
      await this.identity.fromRequest(request),
      id,
      body.body,
      body.internal,
      body.operationId,
    );
  }
}
