import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { CommissionsController } from "./commissions.controller";
import { CommissionsService } from "./commissions.service";
import { CommissionAttachmentStorageService } from "./commission-attachment-storage.service";
import { CommissionPaymentsService } from "./commission-payments.service";
import { CommissionProductionService } from "./commission-production.service";
import { CommissionNotificationsModule } from "../commission-notifications/commission-notifications.module";

@Module({
  imports: [NoticesModule, CommissionNotificationsModule],
  controllers: [CommissionsController],
  providers: [
    CommissionsService,
    CommissionAttachmentStorageService,
    CommissionPaymentsService,
    CommissionProductionService,
  ],
  exports: [CommissionsService],
})
export class CommissionsModule {}
