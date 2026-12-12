import { ArtistApplication } from "./artist-application.entity";
import { CartItem } from "./cart-item.entity";
import { Commission } from "./commission.entity";
import { CommissionCommandReceipt } from "./commission-command-receipt.entity";
import { CommissionPaymentEvidence } from "./commission-payment-evidence.entity";
import { CommissionPaymentAttempt } from "./commission-payment-attempt.entity";
import { CommissionFinancialEvent } from "./commission-financial-event.entity";
import { CommissionRefund } from "./commission-refund.entity";
import { CommissionAttachment } from "./commission-attachment.entity";
import { CommissionProductionTemplate } from "./commission-production-template.entity";
import { CommissionProductionState } from "./commission-production-state.entity";
import { CommissionProductionEvent } from "./commission-production-event.entity";
import { CommissionAmendment } from "./commission-amendment.entity";
import { CommissionCase } from "./commission-case.entity";
import { CommissionNotification } from "./commission-notification.entity";
import { ContactMessage } from "./contact-message.entity";
import { CustomerAddress } from "./customer-address.entity";
import { DamageReport } from "./damage-report.entity";
import { Favorite } from "./favorite.entity";
import { HelpQuestion } from "./help-question.entity";
import { Notice } from "./notice.entity";
import { Order } from "./order.entity";
import { OrderItem } from "./order-item.entity";
import { OtpCode } from "./otp-code.entity";
import { OtpRequestLog } from "./otp-request-log.entity";
import { PasswordResetToken } from "./password-reset-token.entity";
import { PaymentIntent } from "./payment-intent.entity";
import { Category } from "./category.entity";
import { Product } from "./product.entity";
import { RadIdentity } from "./rad-identity.entity";
import { RadIdentityBatch } from "./rad-identity-batch.entity";
import { RadIdentityEvent } from "./rad-identity-event.entity";
import { ProductImage } from "./product-image.entity";
import { ProductAttribute } from "./product-attribute.entity";
import { ProductAttributeOption } from "./product-attribute-option.entity";
import { ProductAttributeCategory } from "./product-attribute-category.entity";
import { ProductAttributeValue } from "./product-attribute-value.entity";
import { Review } from "./review.entity";
import { ShapeQuestion } from "./shape-question.entity";
import { User } from "./user.entity";
import { Vendor } from "./vendor.entity";

export const entities = [
  User,
  PasswordResetToken,
  Vendor,
  Category,
  Product,
  RadIdentity,
  RadIdentityBatch,
  RadIdentityEvent,
  ProductImage,
  ProductAttribute,
  ProductAttributeOption,
  ProductAttributeCategory,
  ProductAttributeValue,
  CartItem,
  Favorite,
  Review,
  Order,
  OrderItem,
  OtpCode,
  OtpRequestLog,
  Notice,
  Commission,
  CommissionCommandReceipt,
  CommissionPaymentEvidence,
  CommissionPaymentAttempt,
  CommissionFinancialEvent,
  CommissionRefund,
  CommissionAttachment,
  CommissionProductionTemplate,
  CommissionProductionState,
  CommissionProductionEvent,
  CommissionAmendment,
  CommissionCase,
  CommissionNotification,
  PaymentIntent,
  ContactMessage,
  CustomerAddress,
  DamageReport,
  ShapeQuestion,
  HelpQuestion,
  ArtistApplication,
] as const;

export type EntityClass = (typeof entities)[number];

export {
  ArtistApplication,
  CartItem,
  Commission,
  CommissionCommandReceipt,
  CommissionPaymentEvidence,
  CommissionPaymentAttempt,
  CommissionFinancialEvent,
  CommissionRefund,
  CommissionAttachment,
  CommissionProductionTemplate,
  CommissionProductionState,
  CommissionProductionEvent,
  CommissionAmendment,
  CommissionCase,
  CommissionNotification,
  ContactMessage,
  CustomerAddress,
  DamageReport,
  Favorite,
  HelpQuestion,
  Notice,
  Order,
  OrderItem,
  OtpCode,
  OtpRequestLog,
  PasswordResetToken,
  PaymentIntent,
  Category,
  Product,
  RadIdentity,
  RadIdentityBatch,
  RadIdentityEvent,
  ProductImage,
  ProductAttribute,
  ProductAttributeOption,
  ProductAttributeCategory,
  ProductAttributeValue,
  Review,
  ShapeQuestion,
  User,
  Vendor,
};
