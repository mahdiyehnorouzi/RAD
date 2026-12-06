import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { CommissionsController } from "./commissions.controller";
import { CommissionsService } from "./commissions.service";
import { CommissionAttachmentStorageService } from "./commission-attachment-storage.service";

@Module({
  imports: [NoticesModule],
  controllers: [CommissionsController],
  providers: [CommissionsService, CommissionAttachmentStorageService],
  exports: [CommissionsService],
})
export class CommissionsModule {}
