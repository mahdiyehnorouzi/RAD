import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { CommissionsModule } from "../commissions/commissions.module";
import { OrdersModule } from "../orders/orders.module";
import { ContactModule } from "../contact/contact.module";
import { DamageReportsModule } from "../damage/damage-reports.module";
import { ArtistApplicationsModule } from "../artist-applications/artist-applications.module";
import { HelpModule } from "../help/help.module";
import { ReviewsModule } from "../reviews/reviews.module";
import { ShapeModule } from "../shape/shape.module";
import { ProductAttributesModule } from "../product-attributes/product-attributes.module";
import { AdminController } from "./admin.controller";
import { AdminService } from "./admin.service";
import { AdminGuard } from "../common/guards/admin.guard";
import { StorageModule } from "../storage/storage.module";
import { CatalogRevalidationService } from "../catalog/catalog-revalidation.service";
import { SmsModule } from "../sms/sms.module";

@Module({
  imports: [
    SmsModule,
    NoticesModule,
    CommissionsModule,
    OrdersModule,
    ContactModule,
    DamageReportsModule,
    ArtistApplicationsModule,
    ReviewsModule,
    ShapeModule,
    HelpModule,
    StorageModule,
    ProductAttributesModule,
  ],
  controllers: [AdminController],
  providers: [AdminService, AdminGuard, CatalogRevalidationService],
})
export class AdminModule {}
