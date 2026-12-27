import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  Res,
  Query,
} from "@nestjs/common";
import { CommissionsService } from "./commissions.service";
import {
  CommissionCommandDto,
  CommissionProductionCommandDto,
  CommissionNegotiationDto,
  CommissionMessageDto,
  CreateCommissionDto,
  SaveCommissionDto,
  SubmitCommissionPaymentEvidenceDto,
  CommissionAttachmentSignDto,
  CommissionAttachmentVerifyDto,
  CommissionAttachmentLinkDto,
  StartCommissionPaymentDto,
  RequestCommissionSettlementDto,
  CreateCommissionRefundDto,
  ReviewCommissionRefundDto,
  ResolveCommissionPaymentAttemptDto,
} from "./dto";
import type {
  CommissionCommandInput,
  CommissionProductionCommand,
} from "@rad/types";
import { IdentityService } from "../common/identity.service";
import type { AuthedRequest } from "../common/session.middleware";
import type { Response } from "express";
import { CommissionPaymentsService } from "./commission-payments.service";
import { CommissionProductionService } from "./commission-production.service";

@Controller("commissions")
export class CommissionsController {
  constructor(
    private readonly commissions: CommissionsService,
    private readonly identity: IdentityService,
    private readonly payments: CommissionPaymentsService,
    private readonly production: CommissionProductionService,
  ) {}

  @Get()
  async list(@Req() request: AuthedRequest) {
    return this.commissions.listMine(await this.identity.fromRequest(request));
  }

  @Get("production/queue")
  async productionQueue(
    @Query("bucket") bucket: string | undefined,
    @Req() request: AuthedRequest,
  ) {
    return this.production.queue(
      await this.identity.fromRequest(request),
      bucket,
    );
  }

  @Get("workshop")
  async listWorkshop(@Req() request: AuthedRequest) {
    return this.commissions.listWorkshop(
      await this.identity.fromRequest(request),
    );
  }

  @Post(":id/attachments/sign")
  async signAttachment(
    @Param("id") id: string,
    @Body() body: CommissionAttachmentSignDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.signConversationAttachment(
      await this.identity.fromRequest(request),
      id,
      body,
    );
  }

  @Post(":id/attachments/verify")
  async verifyAttachment(
    @Param("id") id: string,
    @Body() body: CommissionAttachmentVerifyDto,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.verifyConversationAttachment(
      await this.identity.fromRequest(request),
      id,
      body.attachmentId,
    );
  }

  @Post(":id/messages/:messageId/attachments")
  async linkAttachments(
    @Param("id") id: string,
    @Param("messageId") messageId: string,
    @Body() body: CommissionAttachmentLinkDto,
    @Req() request: AuthedRequest,
  ) {
    if (messageId !== body.messageId)
      throw new BadRequestException("شناسه پیام معتبر نیست.");
    return this.commissions.linkConversationAttachments(
      await this.identity.fromRequest(request),
      id,
      messageId,
      body.attachmentIds,
    );
  }

  @Get(":id/attachments/:attachmentId")
  async getAttachment(
    @Param("id") id: string,
    @Param("attachmentId") attachmentId: string,
    @Req() request: AuthedRequest,
    @Res() response: Response,
  ) {
    const file = await this.commissions.getConversationAttachment(
      await this.identity.fromRequest(request),
      id,
      attachmentId,
    );
    const disposition = file.mediaKind === "document" ? "attachment" : "inline";
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader(
      "Content-Disposition",
      `${disposition}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    (
      file.body as NodeJS.ReadableStream & {
        pipe: (target: Response) => unknown;
      }
    ).pipe(response);
  }

  @Get(":id/payment-attachments/:attachmentId")
  async getPaymentAttachment(
    @Param("id") id: string,
    @Param("attachmentId") attachmentId: string,
    @Req() request: AuthedRequest,
    @Res() response: Response,
  ) {
    const file = await this.commissions.getPaymentAttachment(
      await this.identity.fromRequest(request),
      id,
      attachmentId,
    );
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader(
      "Content-Disposition",
      `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    (
      file.body as NodeJS.ReadableStream & {
        pipe: (target: Response) => unknown;
      }
    ).pipe(response);
  }

  @Get("workshop/capacity")
  async workshopCapacity(@Req() request: AuthedRequest) {
    return this.commissions.ownWorkshopCapacity(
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

  @Get("finance/reconciliation")
  async listFinancialReconciliation(@Req() request: AuthedRequest) {
    return this.payments.listReconciliation(
      await this.identity.fromRequest(request),
    );
  }

  @Post("finance/attempts/:attemptId/resolve")
  async resolveFinancialAttempt(
    @Param("attemptId") attemptId: string,
    @Body() body: ResolveCommissionPaymentAttemptDto,
    @Req() request: AuthedRequest,
  ) {
    return this.payments.resolveAttempt(
      await this.identity.fromRequest(request),
      attemptId,
      body,
    );
  }

  @Get("finance/receipts")
  async listFinanceReceipts(
    @Query("status") status: string | undefined,
    @Query("kind") kind: string | undefined,
    @Query("commissionId") commissionId: string | undefined,
    @Req() request: AuthedRequest,
  ) {
    return this.commissions.listFinanceReceipts(
      await this.identity.fromRequest(request),
      {
        status: status as
          "pending_review" | "verified" | "rejected" | undefined,
        kind: kind as "deposit" | "balance" | undefined,
        commissionId,
      },
    );
  }

  @Get(":id/payments")
  async getPayments(@Param("id") id: string, @Req() request: AuthedRequest) {
    return this.payments.summary(await this.identity.fromRequest(request), id);
  }

  @Get(":id/payment-instructions")
  async getPaymentInstructions(
    @Param("id") id: string,
    @Req() request: AuthedRequest,
  ) {
    return this.payments.paymentInstructions(
      await this.identity.fromRequest(request),
      id,
    );
  }

  @Post(":id/payments/start")
  async startPayment(
    @Param("id") id: string,
    @Body() body: StartCommissionPaymentDto,
    @Req() request: AuthedRequest,
  ) {
    return this.payments.start(
      await this.identity.fromRequest(request),
      id,
      body,
    );
  }

  @Get(":id/payments/callback")
  async paymentCallback(
    @Param("id") id: string,
    @Query("attempt") attemptId: string,
    @Query("Authority") authority: string,
    @Query("Status") status: string,
    @Res() response: Response,
  ) {
    const target = await this.payments.gatewayCallback(
      id,
      attemptId,
      authority,
      status,
    );
    return response.redirect(303, target);
  }

  @Get(":id/production")
  async productionView(@Param("id") id: string, @Req() request: AuthedRequest) {
    return this.production.view(await this.identity.fromRequest(request), id);
  }

  @Post(":id/production")
  async productionCommand(
    @Param("id") id: string,
    @Body() body: CommissionProductionCommandDto,
    @Req() request: AuthedRequest,
  ) {
    return this.production.execute(
      await this.identity.fromRequest(request),
      id,
      {
        operationId: body.operationId,
        expectedRevision: body.expectedRevision,
        command: {
          type: body.type,
          ...(body.data ?? {}),
        } as CommissionProductionCommand,
      },
    );
  }

  @Get(":id/production-attachments/:attachmentId")
  async productionAttachment(
    @Param("id") id: string,
    @Param("attachmentId") attachmentId: string,
    @Req() request: AuthedRequest,
    @Res() response: Response,
  ) {
    const file = await this.production.openAttachment(
      await this.identity.fromRequest(request),
      id,
      attachmentId,
    );
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader(
      "Content-Disposition",
      `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    (
      file.body as NodeJS.ReadableStream & {
        pipe: (target: Response) => unknown;
      }
    ).pipe(response);
  }

  @Post(":id/settlement/request")
  async requestSettlement(
    @Param("id") id: string,
    @Body() body: RequestCommissionSettlementDto,
    @Req() request: AuthedRequest,
  ) {
    const actor = await this.identity.fromRequest(request);
    return this.payments.requestSettlement(
      actor,
      id,
      body.operationId,
      body.expectedRevision,
    );
  }

  @Post(":id/refunds")
  async requestRefund(
    @Param("id") id: string,
    @Body() body: CreateCommissionRefundDto,
    @Req() request: AuthedRequest,
  ) {
    return this.payments.requestRefund(
      await this.identity.fromRequest(request),
      id,
      body,
    );
  }

  @Post(":id/refunds/:refundId/review")
  async reviewRefund(
    @Param("id") id: string,
    @Param("refundId") refundId: string,
    @Body() body: ReviewCommissionRefundDto,
    @Req() request: AuthedRequest,
  ) {
    return this.payments.reviewRefund(
      await this.identity.fromRequest(request),
      id,
      refundId,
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
