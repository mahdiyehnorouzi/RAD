import type { AdminRole } from "./admin-permissions";

export * from "./commission-lifecycle";
export * from "./commission-production";
export * from "./commission-customer-presentation";
export * from "./commission-notification-labels";
export * from "./admin-permissions";
export * from "./artwork";
export * from "./rad-identity";
export * from "./contact";
export * from "./customer-address";
export * from "./content";
export * from "./damage-report";
export * from "./policy";
export * from "./product-attribute";
export * from "./category";

import type { LocalizedText, WorkMark } from "./artwork";
import type { PolicyAcceptance } from "./policy";
import type { ProductSpecAttribute } from "./product-attribute";

export type Locale = "fa" | "en";
export type ProductShape = "tall" | "round" | "wide";
export type ProductCategory =
  | "ceramics"
  | "painting"
  | "textile"
  | "woodwork"
  | "sculpture"
  | "jewelry"
  | "print"
  | "vases"
  | "tableware";
export type ProductVisual =
  | "vessel"
  | "painting"
  | "textile"
  | "wood"
  | "sculpture"
  | "jewelry"
  | "print";
/**
 * Single inventory state machine for every one-of-one work. The API owns it;
 * storefront and admin only read it.
 *
 * draft → in_workshop → ready → available → sold → archived
 *
 * A cart hold is not a separate state: the product becomes `sold` with a
 * `holdExpiresAt`, and returns to `available` if payment is not completed.
 */
export const PRODUCT_STATUSES = [
  "draft",
  "in_workshop",
  "ready",
  "available",
  "sold",
  "archived",
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Statuses the public API returns. Drafts never leave the admin. */
export const PUBLIC_PRODUCT_STATUSES: ProductStatus[] = [
  "in_workshop",
  "ready",
  "available",
  "sold",
  "archived",
];

/** Manual transitions staff may make; checkout owns available → sold. */
export const PRODUCT_STATUS_TRANSITIONS: Record<
  ProductStatus,
  ProductStatus[]
> = {
  draft: ["in_workshop", "ready", "available", "archived"],
  in_workshop: ["draft", "ready", "archived"],
  ready: ["in_workshop", "available", "archived"],
  available: ["ready", "sold", "archived"],
  sold: ["available", "archived"],
  archived: ["available", "sold"],
};

export function canTransitionProductStatus(
  from: ProductStatus,
  to: ProductStatus,
) {
  return from === to || PRODUCT_STATUS_TRANSITIONS[from].includes(to);
}

export function isPurchasableStatus(status?: ProductStatus) {
  return status === "available";
}

/**
 * What a viewer should be told, collapsing the `sold`-overloads-hold-and-sale
 * model above into one of four buckets: `available`, time-bound `reserved`
 * (cart hold or unpaid order — may return to `available`), permanently
 * `sold`, or `unavailable` (draft/in_workshop/ready/archived). Admin and
 * Storefront both resolve through this so a change to hold semantics only
 * needs updating here.
 */
export type EffectiveProductStatus =
  "available" | "reserved" | "sold" | "unavailable";

export function effectiveProductStatus(
  product: { status?: ProductStatus; reservedUntil?: number },
  now: number = Date.now(),
): EffectiveProductStatus {
  if (product.status === "available") return "available";
  if (product.status === "sold") {
    return product.reservedUntil && product.reservedUntil > now
      ? "reserved"
      : "sold";
  }
  return "unavailable";
}

const categoryVisual: Record<string, ProductVisual> = {
  ceramics: "vessel",
  vases: "vessel",
  tableware: "vessel",
  painting: "painting",
  textile: "textile",
  woodwork: "wood",
  sculpture: "sculpture",
  jewelry: "jewelry",
  print: "print",
};

export function visualForCategory(category: string): ProductVisual {
  return categoryVisual[category] ?? "vessel";
}

export interface Vendor {
  id: string;
  displayName: string;
  displayNameEn: string;
  kind: "rad" | "guest_artist";
  verified: boolean;
}

/**
 * A place on a photograph where one material of the work is seen up close.
 * `x`/`y` are % of the frame; `span` is how much of the frame's width a long
 * strip may cover around that point and still show only this material. Across
 * a work, the widest spot leads.
 */
export interface MaterialSpot {
  x: number;
  y: number;
  span?: number;
  material: LocalizedText;
}

export interface ProductImage {
  kind?: "image" | "video";
  thumbnail?: string;
  src?: string;
  alt: string;
  enAlt: string;
  color?: string;
  accent?: string;
  shape?: ProductShape;
  spots?: MaterialSpot[];
  /** Points on this photograph the maker annotated. */
  marks?: WorkMark[];
}

export interface Product {
  slug: string;
  name: string;
  subtitle: string;
  price: string;
  usdPrice: number;
  color: string;
  accent: string;
  shape: ProductShape;
  category: ProductCategory;
  /** Subcategory slug. Absent or null when the product has no subcategory. */
  subcategory?: string | null;
  visual?: ProductVisual;
  status?: ProductStatus;
  /** Epoch ms. Set while a `sold` work is only held by a cart or unpaid checkout. */
  reservedUntil?: number;
  story: string;
  details: string[];
  images?: ProductImage[];
  media?: ProductImage[];
  vendor?: Vendor;
  /** Same permanent number as `Artwork.radNumber`. */
  radNumber?: number;
  artworkNumber?: string;
  /** Epoch ms the work entered the catalogue; absent in static fallback data. */
  listedAt?: number;
  en: { name: string; subtitle: string; story: string; details: string[] };
  /** Admin-defined specs for this product's category, already formatted for display; hidden when empty. */
  attributes?: ProductSpecAttribute[];
}

export interface AuthUser {
  id: string;
  name: string;
  /** Null for a phone-only (SMS OTP) account that has never set an email. */
  email: string | null;
  /**
   * Canonical Iranian mobile (`09` and nine digits), or null when unset.
   * Absent only on responses from an API that predates contact phones.
   * Not a sign-in identifier — see `verifiedPhone` on the API-side `User`
   * entity for the OTP-verified login identifier, which is never exposed
   * to the client as part of this shared session type.
   */
  phone?: string | null;
  role: "customer" | "artist" | "admin";
  adminRole?: AdminRole | null;
}
/**
 * pending_payment → pending_verification → confirmed → packing → shipped → delivered
 *
 * A valid order reserves its works for {@link ORDER_PAYMENT_WINDOW_MINUTES};
 * without a receipt it becomes `expired`. Once a receipt is uploaded the
 * order waits in `pending_verification` without a deadline until RAD
 * confirms or rejects it. `expired`, `rejected`, `cancelled` and `returned`
 * are terminal and restock the work.
 */
export type StoreOrderStatus =
  | "pending_payment"
  | "pending_verification"
  | "confirmed"
  | "packing"
  | "shipped"
  | "delivered"
  | "expired"
  | "rejected"
  | "cancelled"
  | "returned";
export type OrderStatus = StoreOrderStatus;

export const STORE_ORDER_STATUSES: StoreOrderStatus[] = [
  "pending_payment",
  "pending_verification",
  "confirmed",
  "packing",
  "shipped",
  "delivered",
  "expired",
  "rejected",
  "cancelled",
  "returned",
];

export const STORE_ORDER_PROGRESS: StoreOrderStatus[] = [
  "pending_payment",
  "pending_verification",
  "confirmed",
  "packing",
  "shipped",
  "delivered",
];

export const TERMINAL_STORE_ORDER_STATUSES: StoreOrderStatus[] = [
  "expired",
  "rejected",
  "cancelled",
  "returned",
];

export function isTerminalStoreOrderStatus(status: StoreOrderStatus) {
  return TERMINAL_STORE_ORDER_STATUSES.includes(status);
}

/** Mirrors `ORDER_PAYMENT_WINDOW_MS` in the API. */
export const ORDER_PAYMENT_WINDOW_MINUTES = 30;

/** Mirrors `CART_HOLD_MS` in the API. */
export const CART_HOLD_MINUTES = 15;

export const storeOrderStatusLabels = {
  pending_payment: "در انتظار پرداخت",
  pending_verification: "در انتظار تأیید پرداخت",
  confirmed: "سفارش تأیید شد",
  packing: "در حال بسته‌بندی",
  shipped: "تحویل به پست",
  delivered: "تحویل داده شد",
  expired: "منقضی‌شده",
  rejected: "پرداخت رد شد",
  cancelled: "لغوشده",
  returned: "مرجوع‌شده",
} as const satisfies Record<StoreOrderStatus, string>;

const legacyStoreOrderStatus: Record<string, StoreOrderStatus> = {
  payment_pending: "pending_payment",
  received: "pending_payment",
  approved: "confirmed",
  forming: "packing",
  drying: "packing",
  firing: "packing",
  glazing: "packing",
  quality: "packing",
};

export function normalizeStoreOrderStatus(status: string): StoreOrderStatus {
  if ((STORE_ORDER_STATUSES as string[]).includes(status)) {
    return status as StoreOrderStatus;
  }
  return legacyStoreOrderStatus[status] ?? "confirmed";
}

/** Flat Express Post charge for one order, in tomans. Not derived from weight. */
export const EXPRESS_POST_FEE_TOMAN = 150_000;

export type CheckoutShippingMethod = "express" | "courier";

export interface Order {
  id: string;
  slugs: string[];
  total: number;
  usdTotal?: number;
  /**
   * Server-calculated shipping. `fee` is toman. Courier is `0` until dispatch.
   * Absent on orders placed before shipping was stored.
   */
  shipping?: {
    method: CheckoutShippingMethod;
    fee: number;
  };
  createdAt: number;
  status: StoreOrderStatus;
  delivery: { name: string; city: string; phone?: string; address?: string };
  trackingCode?: string | null;
  estimatedDeliveryAt?: number | null;
  /** Epoch ms the order was marked delivered; starts the damage-report window. */
  deliveredAt?: number;
  /** Present while payment is still open (or after confirm for history). */
  payment?: OrderPayment;
  /** Policy versions the buyer accepted at checkout. Older orders have none. */
  policyAcceptance?: PolicyAcceptance;
}
export interface Review {
  id: string;
  productSlug: string;
  author: string;
  rating: number;
  comment: string;
  image?: string;
  createdAt: number;
}
export type PaymentProvider = "sandbox" | "manual_card" | "zarinpal";
export type PaymentMode = "manual_card" | "gateway";
export type PaymentStatus =
  | "created"
  | "redirected"
  | "submitted"
  | "verified"
  | "rejected"
  | "failed"
  | "verify_error"
  | "verify_conflict";
export interface ManualCardPayment {
  cardNumber: string;
  cardHolder: string;
  bankName?: string;
}
/** How the customer should complete payment for a pending order. */
export interface OrderPayment {
  mode: PaymentMode;
  provider: PaymentProvider;
  status: PaymentStatus;
  /** Exact toman amount the customer must transfer. */
  amount?: number;
  /** Shown while the live gateway is offline — customer transfers to this card. */
  manualCard?: ManualCardPayment;
  /** When the gateway is connected, the storefront navigates here. */
  redirectUrl?: string;
  /** Receipt uploaded by the customer (data URL). */
  receiptImage?: string;
  /** Bank transfer tracking / reference number entered with the receipt. */
  trackingNumber?: string;
  /** ZarinPal reference number once a gateway payment is verified. */
  gatewayRefId?: string;
  submittedAt?: number;
  reviewedAt?: number;
  verifiedAt?: number;
  /** Why RAD refused the receipt; set when `status` is `rejected`. */
  rejectionReason?: string;
  /** `pending_payment` orders expire and restock their works after this (epoch ms). */
  dueAt?: number;
}
export interface PaymentIntent {
  id: string;
  orderId: string;
  amount: number;
  currency: "IRR" | "USD";
  provider: PaymentProvider;
  status: PaymentStatus;
  receiptImage?: string;
  submittedAt?: number;
}
export type NoticeKind =
  | "favorite"
  | "cart"
  | "welcome"
  | "order"
  | "order_confirmed"
  | "order_rejected"
  | "commission_approved"
  | "commission_declined"
  | "commission_change"
  | "commission_message"
  | "commission_quote"
  | "commission_pre_kiln"
  | "commission_firing"
  | "commission_balance"
  | "commission_shipped"
  | "commission_assigned"
  | "commission_deposit_verified"
  | "commission_receipt_submitted"
  | "commission_receipt_approved"
  | "commission_receipt_rejected"
  | "commission_payment_reconciliation"
  | "commission_settlement_requested"
  | "commission_settlement_verified"
  | "commission_refund_updated"
  | "commission_production_started"
  | "commission_production_progress"
  | "commission_feedback_requested"
  | "commission_delay_reported"
  | "commission_change_proposed"
  | "commission_change_decided"
  | "commission_production_suspended"
  | "commission_remake_requested"
  | "commission_dispute_updated"
  | "commission_artwork_ready"
  | "commission_artwork_revealed"
  | "commission_packaging_completed"
  | "commission_dispatched"
  | "commission_delivery_confirmed"
  | "commission_damage_reported"
  | "commission_completed";
export interface Notice {
  id: string;
  kind: NoticeKind;
  productSlug?: string;
  /** The specific `StageMessage.id` this notice was created for, when `kind` is `commission_message`. */
  messageId?: string;
  read: boolean;
  createdAt: number;
}

/**
 * Notices a customer should see: messages and decisions from the maker
 * or the studio. Favorite, cart, welcome, and self-checkout pings are
 * ordinary actions and stay out of this list.
 */
export const ARTIST_NOTICE_KINDS = [
  "order_confirmed",
  "order_rejected",
  "commission_approved",
  "commission_declined",
  "commission_change",
  "commission_message",
  "commission_quote",
  "commission_pre_kiln",
  "commission_firing",
  "commission_balance",
  "commission_shipped",
  "commission_assigned",
  "commission_deposit_verified",
  "commission_receipt_submitted",
  "commission_receipt_approved",
  "commission_receipt_rejected",
  "commission_payment_reconciliation",
  "commission_settlement_requested",
  "commission_settlement_verified",
  "commission_refund_updated",
  "commission_production_started",
  "commission_production_progress",
  "commission_feedback_requested",
  "commission_delay_reported",
  "commission_change_proposed",
  "commission_change_decided",
  "commission_production_suspended",
  "commission_remake_requested",
  "commission_dispute_updated",
  "commission_artwork_ready",
  "commission_artwork_revealed",
  "commission_packaging_completed",
  "commission_dispatched",
  "commission_delivery_confirmed",
  "commission_damage_reported",
  "commission_completed",
] as const satisfies readonly NoticeKind[];

export function isArtistNotice(
  kind: string,
): kind is (typeof ARTIST_NOTICE_KINDS)[number] {
  return (ARTIST_NOTICE_KINDS as readonly string[]).includes(kind);
}

/** A second unread copy of the same studio event is noise. Each artist message stays. */
export function shouldSkipDuplicateNotice(kind: string, unreadMatch: boolean) {
  if (!unreadMatch || kind === "commission_message") return false;
  return isArtistNotice(kind);
}
/** Everything the storefront shell needs about the visitor, in one request. */
export interface SessionState {
  user: AuthUser | null;
  favorites: string[];
  notices: Notice[];
  unread: number;
}
export interface CartPendingOrder {
  id: string;
  status: "pending_payment";
  /** Epoch ms. Null when an older order has no payment deadline yet. */
  paymentDueAt: number | null;
  slugs: string[];
}

export interface CartSnapshot {
  slugs: string[];
  /** Hold deadline per slug (epoch ms). Unpaid holds return to `available` after it. */
  holds: Record<string, number>;
  /** Price per slug when it entered the bag; missing for older cart rows. */
  prices?: Record<string, CartPriceAtAdd>;
  /**
   * Unpaid orders for this visitor. The bag is empty because checkout moved
   * the works here; it is not a dropped cart. Older responses may omit it.
   */
  pendingOrders?: CartPendingOrder[];
}

export interface CartPriceAtAdd {
  toman: number;
  usd: number;
}

export type FaqIcon = "shield-check" | "package-check" | "truck" | "palette";

export interface FaqItem {
  id: string;
  icon: FaqIcon;
  question: string;
  answer: string;
}

export interface FaqContent {
  eyebrow: string;
  title: string;
  items: FaqItem[];
}
