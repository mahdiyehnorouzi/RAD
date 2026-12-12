import { Module } from "@nestjs/common";
import {
  CommissionNotificationCallbackController,
  CommissionNotificationsController,
} from "./commission-notifications.controller";
import { CommissionNotificationsService } from "./commission-notifications.service";

@Module({
  controllers: [
    CommissionNotificationsController,
    CommissionNotificationCallbackController,
  ],
  providers: [CommissionNotificationsService],
  exports: [CommissionNotificationsService],
})
export class CommissionNotificationsModule {}
