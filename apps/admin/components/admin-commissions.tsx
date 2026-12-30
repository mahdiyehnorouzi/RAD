"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { api } from "../lib/api";
import {
  Boxes,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Download,
  History,
  ImageIcon,
  Mic,
  Package,
  Ruler,
  Search,
  ShieldCheck,
  Tag,
  X,
} from "lucide-react";
import {
  AdminMessageComposer,
  AdminSearchField,
  Button,
  CardListSkeleton,
  Checkbox,
  FileInput,
  NativeSelect,
  Radio,
  TextArea,
  TextField,
  Tabs,
} from "@rad/ui";
import { CommissionProductionPanel } from "./commission-production-panel";
import { CommissionNotificationPanel } from "./commission-notification-panel";
import {
  commissionStageLabels,
  commissionListStage,
  commissionStageOrder,
  resolveCommissionSelection,
  stageCountLabel,
  type AdminCommission,
  type AdminCommissionArtist,
  type AdminCommissionMessage,
  type AdminCommissionPaymentEvidence,
  type AdminCommissionFinancialSummary,
  type AdminCommissionReceiptFilters,
  type AdminCommissionReconciliation,
  type AdminCommissionStage,
} from "../lib/admin-data";
import { useOptionalAdminChrome } from "./admin-shell";
import { useDetailScrollRestore } from "../hooks/use-detail-scroll-restore";
import {
  commissionMessageNoticeKey,
  commissionNoticeKey,
} from "../lib/staff-notice-keys";
import { briefExcerpt } from "../lib/product-cover";
import {
  commissionDetailTabs,
  defaultCommissionDetailTab,
  commissionNextAction,
  parseQuoteAmountToman,
  type CommissionDetailTabId,
} from "../lib/commission-detail-tabs";
import {
  commissionNoticeShouldMarkRead,
  parseCommissionHash,
  type CommissionHashFocus,
} from "../lib/commission-notice-link";
import { StageMeter } from "@rad/ui";
import { uploadCommissionConversationFile } from "../lib/commission-attachments";
import {
  presentCustomerCommission,
  CUSTOMER_MILESTONES,
  type CommissionNegotiationCommand,
} from "@rad/types";
import {
  ConfirmDialog,
  DialogShell,
  useBodyScrollLock,
  useIsMobileViewport,
} from "./admin-dialog";

// Deep-links a selected commission as a URL hash (#commissions/RAD-M-...)
// scoped to this section only — the rest of the admin shell has no router
// integration, so this stays a local, self-contained affordance rather
// than a shell-wide routing change. It gives refresh and direct links a
// selection to restore, and the browser back button a step to land on
// (list -> detail -> back) without a full history stack per click.
const HASH_PREFIX = "#commissions/";
function readCommissionFocus(): CommissionHashFocus | null {
  if (typeof window === "undefined") return null;
  return parseCommissionHash(window.location.hash);
}

const copy = (value: { fa: string; en: string }) => value.fa;
const date = (value: number) =>
  new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
const shortDate = (value: number) =>
  new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium" }).format(value);
const paymentDate = (value: number | string) =>
  new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(typeof value === "number" ? value : new Date(value));
const toman = new Intl.NumberFormat("fa-IR");

// The commission entity stores almost everything inside a jsonb `payload`
// blob (see apps/api/src/commissions/commission.types.ts — `MakingBrief` /
// `MakingCommission`). AdminCommission only types a flat subset; this reads
// the rest of the real, already-delivered payload defensively rather than
// inventing fields that don't exist.
interface CommissionBriefPayload {
  voice?: string;
  dimensions?: string;
  budget?: string;
  permission?: string;
  category?: string;
  image?: string;
  images?: string[];
  colors?: string[];
  finish?: string;
  pattern?: string;
  size?: string;
}

const ADMIN_BUDGET_LABEL: Record<string, string> = {
  "1-2": "۱ تا ۲ میلیون تومان",
  "2-5": "۲ تا ۵ میلیون تومان",
  "5-10": "۵ تا ۱۰ میلیون تومان",
  "over-10": "بیشتر از ۱۰ میلیون تومان",
  consult: "بعد از مشورت تصمیم می‌گیرم",
  "under-3": "۲ تا ۵ میلیون تومان",
  "3-5": "۲ تا ۵ میلیون تومان",
  "5-8": "۵ تا ۱۰ میلیون تومان",
  "8-12": "بیشتر از ۱۰ میلیون تومان",
  more: "بیشتر از ۱۰ میلیون تومان",
};
const ADMIN_FINISH_LABEL: Record<string, string> = {
  matte: "مات",
  gloss: "براق",
  natural: "طبیعی",
};
const ADMIN_PATTERN_LABEL: Record<string, string> = {
  plain: "ساده",
  speckled: "خال‌دار",
  textured: "بافت‌دار",
};
const ADMIN_SIZE_LABEL: Record<string, string> = {
  small: "کوچیک",
  medium: "متوسط",
  large: "بزرگ",
  custom: "ابعاد مشخص",
  unknown: "هنوز نمی‌دونم",
};

function adminBudgetLabel(value?: string) {
  if (!value) return "";
  return ADMIN_BUDGET_LABEL[value] ?? value;
}
interface CommissionAuditEntry {
  id: string;
  at: number;
  actor: "customer" | "artist" | "system";
  stageId: AdminCommissionStage;
  action: { fa: string; en: string };
}
interface CommissionPayloadShape {
  brief?: CommissionBriefPayload;
  internalNotes?: AdminCommissionMessage[];
  deadlineAt?: number;
  estimatedCompletion?: number;
  audit?: CommissionAuditEntry[];
  specifications?: Array<{
    revision: number;
    fields: Record<string, unknown>;
    status: string;
    submittedAt: number;
  }>;
  quotes?: Array<{
    revision: number;
    specificationRevision: number;
    artworkAmount: number;
    depositAmount: number;
    totalAmount: number;
    currency: string;
    status: string;
    deliveryWindow: string;
    validUntil: number;
  }>;
}
function readPayload(payload: unknown): CommissionPayloadShape {
  if (payload && typeof payload === "object")
    return payload as CommissionPayloadShape;
  return {};
}

const auditActorLabels: Record<CommissionAuditEntry["actor"], string> = {
  artist: "کارگاه",
  customer: "مشتری",
  system: "سامانه",
};

function statusTone(commission: AdminCommission): "oxide" | "green" | "muted" {
  const stage = commissionListStage(commission).id;
  if (stage === "declined" || stage === "cancelled") return "muted";
  if (stage === "delivery") return "green";
  if (commission.nextActor === "artist") return "oxide";
  return "muted";
}

export function AdminCommissions({
  commissions,
  loading,
  loadError,
  onRetry,
  canWrite,
  canAssign,
  canReviewFinance,
  canRefundFinance,
  canReconcileFinance,
  onDecide,
  onMessage,
  onBeginReview,
  onLoadArtists,
  onAssignArtist,
  onLoadPaymentEvidence,
  onReviewPaymentEvidence,
  onLoadFinancialSummary,
  onRequestRefund,
  onReviewRefund,
  onLoadReconciliation,
  onResolveAttempt,
  onLoadFinanceReceipts,
  onNegotiation,
}: {
  commissions: AdminCommission[];
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  canWrite: boolean;
  canAssign: boolean;
  canReviewFinance: boolean;
  canRefundFinance: boolean;
  canReconcileFinance: boolean;
  onDecide: (input: {
    id: string;
    decision: "approve" | "request_change" | "offer_alternative" | "decline";
    reason?: { fa: string; en: string };
    alternative?: { fa: string; en: string };
    change?: {
      whatChanged: { fa: string; en: string };
      whyNecessary: { fa: string; en: string };
      priceImpact: { fa: string; en: string };
      timeImpact: { fa: string; en: string };
    };
  }) => Promise<unknown>;
  onMessage: (
    id: string,
    body: { fa: string; en: string },
    internal?: boolean,
    operationId?: string,
    attachmentIds?: string[],
  ) => Promise<unknown>;
  onBeginReview: (id: string) => Promise<unknown>;
  onLoadArtists: (commissionId?: string) => Promise<AdminCommissionArtist[]>;
  onAssignArtist: (
    id: string,
    artistId: string | null,
    reason: string,
  ) => Promise<unknown>;
  onLoadPaymentEvidence: (
    id: string,
  ) => Promise<AdminCommissionPaymentEvidence[]>;
  onReviewPaymentEvidence: (input: {
    id: string;
    evidenceId: string;
    decision: "approve" | "reject";
    reason?: { fa: string; en: string };
  }) => Promise<unknown>;
  onLoadFinancialSummary: (
    id: string,
  ) => Promise<AdminCommissionFinancialSummary>;
  onRequestRefund: (input: {
    id: string;
    paymentEventId: string;
    amountToman: number;
    reason: string;
  }) => Promise<unknown>;
  onReviewRefund: (input: {
    id: string;
    refundId: string;
    decision: "complete" | "reject";
    providerReference?: string;
    completionEvidence?: string;
    reason?: string;
  }) => Promise<unknown>;
  onLoadReconciliation: () => Promise<AdminCommissionReconciliation>;
  onResolveAttempt: (input: {
    attemptId: string;
    expectedRevision: number;
    decision: "confirm_payment" | "confirm_not_paid";
    providerReference?: string;
    reason: string;
  }) => Promise<unknown>;
  onLoadFinanceReceipts: (
    filters: AdminCommissionReceiptFilters,
  ) => Promise<AdminCommissionPaymentEvidence[]>;
  onNegotiation: (
    id: string,
    command: CommissionNegotiationCommand,
    operationId: string,
  ) => Promise<unknown>;
}) {
  // Opening Custom Orders always shows the list first; a selection only
  // comes from the admin tapping a card, or from a hash deep-link/refresh
  // (read synchronously at mount, below). Never auto-select "the first"
  // or "the last" order. `requestedId` is the raw intent (what was
  // clicked, or what the hash said); `selectedId` is derived from it
  // against the real list so a stale/removed id never resolves to some
  // other order.
  const [requestedId, setRequestedId] = useState<string | null>(
    () => readCommissionFocus()?.id ?? null,
  );
  const [focus, setFocus] = useState<CommissionHashFocus | null>(() =>
    readCommissionFocus(),
  );
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [artistFilter, setArtistFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [actionOnly, setActionOnly] = useState(false);
  const chrome = useOptionalAdminChrome();
  const noticeKeys = chrome?.noticeKeys;
  const noticeKeysReady = Boolean(chrome?.noticeKeysReady);
  const categories = [
    ...new Set(
      commissions
        .map((item) => readPayload(item.payload).brief?.category)
        .filter((value): value is string => Boolean(value)),
    ),
  ].sort();
  const artists = [
    ...new Map(
      commissions.flatMap((item) => {
        const id = item.lifecycle?.assignedArtistId;
        return id ? [[id, item.artistName || id] as const] : [];
      }),
    ).entries(),
  ];
  const [queueBucket, setQueueBucket] = useState("all");
  const [queueIds, setQueueIds] = useState<string[] | null>(null);
  const [stageFilter, setStageFilter] = useState("all");
  useEffect(() => {
    if (queueBucket === "all") {
      setQueueIds(null);
      return;
    }
    let cancelled = false;
    void api<{ items: Array<{ id: string }> }>(
      `/commissions/production/queue?bucket=${encodeURIComponent(queueBucket)}`,
    )
      .then((result) => {
        if (!cancelled) setQueueIds(result.items.map((item) => item.id));
      })
      .catch(() => {
        if (!cancelled) setQueueIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [queueBucket]);

  const inputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobileViewport(1100);

  useEffect(() => {
    const onPopState = () => {
      const next = readCommissionFocus();
      setFocus(next);
      setRequestedId(next?.id ?? null);
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onPopState);
    };
  }, []);

  const resolvedId = useMemo(
    () => resolveCommissionSelection(commissions, requestedId),
    [commissions, requestedId],
  );

  // Same scroll-to-top-on-open / restore-on-close fix as AdminOrders: on
  // mobile, opening a Custom Order replaces the list in place rather than
  // navigating, so without this the detail pane opens at whatever
  // scrollTop the list happened to have. `selectedId` is driven identically
  // by the in-app close button (clearing `requestedId`) and by browser
  // Back (the popstate listener below, re-reading the hash) — both just
  // change this same value, so useDetailScrollRestore treats them the same
  // way and a test against one covers the other.
  // BUG-03: merely opening a commission must not mark its messages read.
  // Each customer message is marked individually, only once it scrolls
  // into view. An order notice (no customer message) is marked from the
  // summary or decision tab, after that surface is actually shown.
  const filtered = useMemo(
    () =>
      commissions
        .filter(
          (item) =>
            stageFilter === "all" ||
            commissionListStage(item).id === stageFilter,
        )
        .filter((item) =>
          `${item.customerName} ${item.concept} ${item.id}`.includes(
            query.trim(),
          ),
        )
        .filter((item) => !queueIds || queueIds.includes(item.id))
        .filter(
          (item) =>
            !categoryFilter ||
            readPayload(item.payload).brief?.category === categoryFilter,
        )
        .filter(
          (item) =>
            !artistFilter ||
            (artistFilter === "unassigned"
              ? !item.lifecycle?.assignedArtistId
              : item.lifecycle?.assignedArtistId === artistFilter),
        )
        .filter(
          (item) =>
            !paymentFilter ||
            (item.lifecycle &&
              [item.lifecycle.depositStatus, item.lifecycle.balanceStatus].some(
                (status) => status === paymentFilter,
              )),
        )
        .filter(
          (item) =>
            !unreadOnly ||
            (noticeKeysReady &&
              item.messages.some(
                (message) =>
                  message.author !== "artist" &&
                  !message.internal &&
                  !noticeKeys?.has(
                    commissionMessageNoticeKey(item.id, message.id),
                  ),
              )),
        )
        .filter(
          (item) =>
            !actionOnly ||
            (canAssign &&
              item.lifecycle &&
              !item.lifecycle.assignedArtistId &&
              ["submitted", "review", "quote"].includes(
                item.lifecycle.phase,
              )) ||
            (canReviewFinance &&
              item.lifecycle &&
              [
                item.lifecycle.depositStatus,
                item.lifecycle.balanceStatus,
              ].includes("under_review")) ||
            (canWrite && item.lifecycle?.blocked),
        ),
    [
      commissions,
      query,
      stageFilter,
      queueIds,
      categoryFilter,
      artistFilter,
      paymentFilter,
      unreadOnly,
      actionOnly,
      noticeKeys,
      noticeKeysReady,
      canAssign,
      canReviewFinance,
      canWrite,
    ],
  );

  const activeId = useMemo(() => {
    if (resolvedId && filtered.some((item) => item.id === resolvedId)) {
      return resolvedId;
    }
    if (isMobile) return null;
    return filtered[0]?.id ?? null;
  }, [resolvedId, filtered, isMobile]);
  const selected = commissions.find((item) => item.id === activeId) ?? null;
  const showDetail =
    Boolean(selected) && (!isMobile || resolvedId === selected?.id);
  const detailScrollId = isMobile && showDetail ? activeId : null;
  const { saveScroll } = useDetailScrollRestore(detailScrollId);

  const selectCommission = (id: string) => {
    if (isMobile) saveScroll();
    setRequestedId(id);
    setFocus({ id, tab: null, messageId: null });
    window.history.pushState(
      null,
      "",
      `${HASH_PREFIX}${encodeURIComponent(id)}`,
    );
    const item = commissions.find((entry) => entry.id === id);
    if (canWrite && item?.stage === "design_submitted") {
      // Already surfaced as a toast by the onBeginReview wrapper (which
      // re-throws so a failed decide()/message() elsewhere gets its own
      // inline retry UI); this call has no such UI of its own to hand the
      // rejection to, so it's acknowledged here only to avoid an unhandled
      // promise rejection — opening the detail view still works either way.
      void onBeginReview(id).catch(() => {});
    }
  };

  const closeDetail = () => {
    setRequestedId(null);
    setFocus(null);
    // Drop back to a plain hash-less URL rather than pushing another
    // history entry, so repeated open/close doesn't pile up back-stops.
    window.history.pushState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  };

  const stagesWithData = useMemo(
    () =>
      [
        ...new Map(
          commissions.map((item) => {
            const stage = commissionListStage(item);
            return [stage.id, stage] as const;
          }),
        ).values(),
      ].sort((a, b) => a.order - b.order),
    [commissions],
  );

  return (
    <section
      className={`paper-panel data-view orders-workspace commission-view${showDetail && isMobile ? " is-detail" : ""}`}
    >
      <div className="view-heading">
        <div>
          <span className="eyebrow">دفتر کوره</span>
          <h2>سفارش اختصاصی</h2>
          <p>
            سفارش اختصاصی خرید اثر آماده نیست؛ یک قطعه‌ی یک‌به‌یک است که پس از
            تأیید شما ساخته می‌شود. پیام‌ها و تصمیم بازبینی همین‌جا ثبت می‌شوند
            و مشتری در مسیر ساخت و اعلان‌ها می‌بیند.
          </p>
        </div>
      </div>
      {canReconcileFinance ? (
        <CommissionReconciliationQueue
          onLoad={onLoadReconciliation}
          onResolve={onResolveAttempt}
        />
      ) : null}
      {canReviewFinance ? (
        <CommissionReceiptQueue onLoad={onLoadFinanceReceipts} />
      ) : null}
      <div className="toolbar">
        <label>
          صف عملیاتی
          <NativeSelect
            value={queueBucket}
            aria-label="صف عملیاتی سفارش اختصاصی"
            onChange={(event) => setQueueBucket(event.target.value)}
          >
            <option value="all">همه</option>
            <option value="awaiting_production_start">منتظر شروع تولید</option>
            <option value="in_production">در حال ساخت</option>
            <option value="awaiting_customer_decision">
              منتظر تصمیم مشتری
            </option>
            <option value="delayed">تأخیر</option>
            <option value="paused">متوقف</option>
            <option value="requires_manager">نیاز به رسیدگی</option>
            <option value="ready_for_reveal">آماده رونمایی</option>
            <option value="awaiting_settlement">منتظر تسویه</option>
            <option value="ready_for_packaging">آماده بسته‌بندی</option>
            <option value="ready_for_dispatch">آماده ارسال</option>
            <option value="dispatched">ارسال‌شده</option>
            <option value="delivery_issue">مشکل تحویل</option>
            <option value="completed">تکمیل‌شده</option>
          </NativeSelect>
        </label>
        <AdminSearchField
          ref={inputRef}
          icon={<Search />}
          value={query}
          onChange={setQuery}
          placeholder="جست‌وجو در نام سفارش، مشتری یا کد سفارش"
          aria-label="جست‌وجوی سفارش اختصاصی"
        />
      </div>
      <div className="commission-filters">
        <label>
          دسته
          <NativeSelect
            aria-label="فیلتر دسته سفارش"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
          >
            <option value="">همه دسته‌ها</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label>
          هنرمند
          <NativeSelect
            aria-label="فیلتر هنرمند سفارش"
            value={artistFilter}
            onChange={(event) => setArtistFilter(event.target.value)}
          >
            <option value="">همه هنرمندان</option>
            <option value="unassigned">بدون تخصیص</option>
            {artists.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label>
          پرداخت
          <NativeSelect
            aria-label="فیلتر پرداخت سفارش"
            value={paymentFilter}
            onChange={(event) => setPaymentFilter(event.target.value)}
          >
            <option value="">همه وضعیت‌ها</option>
            <option value="pending">در انتظار پرداخت</option>
            <option value="under_review">در انتظار بررسی رسید</option>
            <option value="processing">در حال پردازش</option>
            <option value="verified">پرداخت تأییدشده</option>
            <option value="rejected">رسید رد شده</option>
            <option value="failed">ناموفق</option>
            <option value="refunded">بازپرداخت شده</option>
          </NativeSelect>
        </label>
        <Checkbox
          checked={unreadOnly}
          disabled={!noticeKeysReady}
          onChange={(event) => setUnreadOnly(event.target.checked)}
          label="پیام خوانده‌نشده"
        />
        <Checkbox
          checked={actionOnly}
          onChange={(event) => setActionOnly(event.target.checked)}
          label="نیازمند اقدام مجاز من"
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setUnreadOnly(false);
            setActionOnly(false);
            setCategoryFilter("");
            setArtistFilter("");
            setPaymentFilter("");
            setStageFilter("all");
            setQueueBucket("all");
            setQuery("");
          }}
        >
          پاک کردن فیلترها
        </Button>
      </div>
      <p role="status">{toman.format(filtered.length)} سفارش</p>
      <div
        className="orders-filters commission-filters"
        role="toolbar"
        aria-label="فیلتر مرحله"
      >
        <Button
          variant="ghost"
          size="sm"
          className={stageFilter === "all" ? "is-active" : ""}
          aria-pressed={stageFilter === "all"}
          onClick={() => setStageFilter("all")}
        >
          همه
        </Button>
        {stagesWithData.map((stage) => (
          <Button
            key={stage.id}
            variant="ghost"
            size="sm"
            className={stageFilter === stage.id ? "is-active" : ""}
            aria-pressed={stageFilter === stage.id}
            onClick={() => setStageFilter(stage.id)}
          >
            {stage.label}
          </Button>
        ))}
      </div>
      {loadError ? (
        <div className="auth-error-state">
          <p>
            دریافت سفارش‌های اختصاصی ناموفق بود. اتصال اینترنت را بررسی و دوباره
            تلاش کنید.
          </p>
          <Button onClick={onRetry}>تلاش دوباره</Button>
        </div>
      ) : loading ? (
        <CardListSkeleton count={4} label="در حال بارگذاری سفارش‌های اختصاصی" />
      ) : (
        <div className="orders-layout commission-layout">
          <div className="orders-queue commission-list">
            {filtered.length ? (
              <ul className="orders-list">
                {filtered.map((item) => {
                  const meter = commissionMeter(item);
                  const payload = readPayload(item.payload);
                  return (
                    <li key={item.id}>
                      <Button
                        variant="ghost"
                        fullWidth
                        className={`orders-row commission-card${item.id === activeId ? " is-active" : ""}`}
                        aria-current={item.id === activeId ? "true" : undefined}
                        onClick={() => selectCommission(item.id)}
                      >
                        <header>
                          <span className={`status-badge ${statusTone(item)}`}>
                            {commissionListStage(item).label}
                          </span>
                          <small>{shortDate(item.createdAt)}</small>
                        </header>
                        <strong>{item.customerName}</strong>
                        <span className="commission-card-id">{item.id}</span>
                        <span
                          className={`commission-assignment-status${item.lifecycle?.assignedArtistId ? " assigned" : " unassigned"}`}
                        >
                          {item.lifecycle?.assignedArtistId
                            ? `هنرمند: ${item.artistName || "تخصیص‌یافته"}`
                            : "در صف تخصیص هنرمند"}
                        </span>
                        <p>{briefExcerpt(item.concept, 96)}</p>
                        {payload.brief?.budget && (
                          <span className="commission-card-budget">
                            <CircleDollarSign />{" "}
                            {adminBudgetLabel(payload.brief.budget)}
                          </span>
                        )}
                        <StageMeter
                          index={meter.index}
                          total={meter.total}
                          label={meter.label}
                          countLabel={stageCountLabel(meter.index, meter.total)}
                          kicker="مرحله فعلی"
                          nextKicker="مرحله بعد"
                          nextLabel={meter.nextLabel}
                          compact
                        />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="commission-empty">
                {commissions.length
                  ? "سفارشی با این جست‌وجو پیدا نشد."
                  : "هنوز سفارش اختصاصی‌ای ارسال نشده است."}
              </p>
            )}
          </div>
          {showDetail && selected ? (
            <CommissionDetail
              key={selected.id}
              commission={selected}
              mobile={isMobile}
              canWrite={canWrite}
              canAssign={canAssign}
              canReviewFinance={canReviewFinance}
              canRefundFinance={canRefundFinance}
              canReconcileFinance={canReconcileFinance}
              noticeFocus={focus?.id === selected.id ? focus : null}
              onDecide={onDecide}
              onMessage={onMessage}
              onClose={closeDetail}
              onLoadArtists={onLoadArtists}
              onAssignArtist={onAssignArtist}
              onLoadPaymentEvidence={onLoadPaymentEvidence}
              onReviewPaymentEvidence={onReviewPaymentEvidence}
              onLoadFinancialSummary={onLoadFinancialSummary}
              onRequestRefund={onRequestRefund}
              onReviewRefund={onReviewRefund}
              onNegotiation={onNegotiation}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

function commissionMeter(commission: AdminCommission) {
  if (
    commission.lifecycle &&
    !["cancelled", "declined"].includes(commission.lifecycle.phase)
  ) {
    const view = presentCustomerCommission({ lifecycle: commission.lifecycle });
    return {
      index: view.index - 1,
      total: 8,
      label: view.label.fa,
      nextLabel: undefined,
    };
  }
  if (commission.lifecycle?.phase === "cancelled") {
    return { index: 0, total: 1, label: "لغو شده", nextLabel: undefined };
  }
  if (
    commission.lifecycle?.phase === "declined" ||
    (!commission.lifecycle && commission.stage === "declined")
  ) {
    return { index: 2, total: 3, label: commissionStageLabels.declined };
  }
  const index = Math.max(0, commissionStageOrder.indexOf(commission.stage));
  const next = commissionStageOrder[index + 1];
  return {
    index,
    total: commissionStageOrder.length,
    label: commissionStageLabels[commission.stage],
    nextLabel: next ? commissionStageLabels[next] : undefined,
  };
}

function asCopy(value: string) {
  return { fa: value, en: value };
}

function CommissionReceiptQueue({
  onLoad,
}: {
  onLoad: (
    filters: AdminCommissionReceiptFilters,
  ) => Promise<AdminCommissionPaymentEvidence[]>;
}) {
  const [status, setStatus] = useState<
    "all" | AdminCommissionReceiptFilters["status"]
  >("pending_review");
  const [kind, setKind] = useState<
    "all" | AdminCommissionReceiptFilters["kind"]
  >("all");
  const [commissionId, setCommissionId] = useState("");
  const [rows, setRows] = useState<AdminCommissionPaymentEvidence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows(
        await onLoad({
          status: status === "all" ? undefined : status,
          kind: kind === "all" ? undefined : kind,
          commissionId: commissionId.trim() || undefined,
        }),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "بارگذاری صف رسیدها ناموفق بود.",
      );
    } finally {
      setLoading(false);
    }
  }, [commissionId, kind, onLoad, status]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return (
    <section className="commission-operations" aria-label="صف رسیدهای پرداخت">
      <h3>صف رسیدهای پرداخت</h3>
      <div className="commission-filters">
        <label>
          وضعیت
          <NativeSelect
            aria-label="فیلتر وضعیت رسید"
            value={status}
            onChange={(event) => setStatus(event.target.value as typeof status)}
          >
            <option value="pending_review">در انتظار بررسی</option>
            <option value="verified">تأییدشده</option>
            <option value="rejected">ردشده</option>
            <option value="all">همه وضعیت‌ها</option>
          </NativeSelect>
        </label>
        <label>
          هدف پرداخت
          <NativeSelect
            aria-label="فیلتر هدف پرداخت"
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            <option value="all">همه</option>
            <option value="deposit">بیعانه</option>
            <option value="balance">تسویه</option>
          </NativeSelect>
        </label>
        <label>
          شناسه سفارش
          <TextField
            aria-label="فیلتر شناسه سفارش رسید"
            value={commissionId}
            onChange={(event) => setCommissionId(event.target.value)}
          />
        </label>
      </div>
      {loading ? <p role="status">در حال بارگذاری رسیدها…</p> : null}
      {error ? (
        <p role="alert" className="admin-inline-error">
          {error}{" "}
          <Button variant="ghost" onClick={() => void refresh()}>
            تلاش دوباره
          </Button>
        </p>
      ) : null}
      {!loading && !error && rows.length === 0 ? (
        <p>رسیدی با این فیلترها پیدا نشد.</p>
      ) : null}
      {rows.map((row) => (
        <article className="commission-receipt-card" key={row.id}>
          <strong>{row.commissionId}</strong>
          <p>
            {row.kind === "deposit" ? "بیعانه" : "تسویه"} · {row.status} ·{" "}
            {toman.format(row.amountToman)} تومان
          </p>
          {row.bankReference ? <p>شناسه پیگیری: {row.bankReference}</p> : null}
          <p>تاریخ ثبت: {paymentDate(row.submittedAt)}</p>
          {row.receiptPath ? (
            <a href={row.receiptPath} target="_blank" rel="noreferrer">
              مشاهده رسید خصوصی
            </a>
          ) : null}
          <a href={`${HASH_PREFIX}${encodeURIComponent(row.commissionId)}`}>
            بازکردن و بررسی سفارش
          </a>
        </article>
      ))}
    </section>
  );
}

function CommissionReconciliationQueue({
  onLoad,
  onResolve,
}: {
  onLoad: () => Promise<AdminCommissionReconciliation>;
  onResolve: Parameters<typeof AdminCommissions>[0]["onResolveAttempt"];
}) {
  const [queue, setQueue] = useState<AdminCommissionReconciliation | null>(
    null,
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [referenceById, setReferenceById] = useState<Record<string, string>>(
    {},
  );
  const [savingId, setSavingId] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setQueue(await onLoad());
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "صف تطبیق مالی بارگذاری نشد.",
      );
    } finally {
      setLoading(false);
    }
  }, [onLoad]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  async function resolve(
    attemptId: string,
    decision: "confirm_payment" | "confirm_not_paid",
  ) {
    if (savingId) return;
    const reason = reasonById[attemptId]?.trim() ?? "";
    const providerReference = referenceById[attemptId]?.trim() ?? "";
    if (reason.length < 8) {
      setError("برای ثبت نتیجه تطبیق، توضیح حداقل ۸ نویسه‌ای لازم است.");
      return;
    }
    if (decision === "confirm_payment" && !providerReference) {
      setError("برای تأیید تراکنش، شناسه مرجع درگاه را وارد کنید.");
      return;
    }
    const question =
      decision === "confirm_payment"
        ? "آیا این تراکنش را پس از تطبیق با سوابق درگاه تأیید می‌کنید؟"
        : "آیا پس از بررسی سوابق درگاه، عدم دریافت وجه را تأیید می‌کنید؟";
    if (!window.confirm(question)) return;
    setSavingId(attemptId);
    setError("");
    try {
      await onResolve({
        attemptId,
        expectedRevision:
          queue?.attempts.find((item) => item.id === attemptId)
            ?.expectedRevision ?? -1,
        decision,
        providerReference: providerReference || undefined,
        reason,
      });
      setReasonById((items) => ({ ...items, [attemptId]: "" }));
      setReferenceById((items) => ({ ...items, [attemptId]: "" }));
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "ثبت نتیجه تطبیق مالی ناموفق بود.",
      );
    } finally {
      setSavingId(null);
    }
  }
  return (
    <section className="commission-operations" aria-label="صف تطبیق مالی">
      <h3>صف تطبیق مالی</h3>
      {loading ? <p role="status">در حال بارگذاری…</p> : null}
      {error ? (
        <p role="alert" className="admin-inline-error">
          {error}{" "}
          <Button variant="ghost" onClick={() => void refresh()}>
            تلاش دوباره
          </Button>
        </p>
      ) : null}
      {!loading &&
      queue &&
      queue.attempts.length === 0 &&
      queue.legacy.length === 0 ? (
        <p>مورد نیازمند تطبیق ثبت نشده است.</p>
      ) : null}
      {queue?.attempts.map((item) => (
        <article className="commission-receipt-card" key={item.id}>
          <strong>{item.commissionId}</strong>
          <p>
            {item.kind} · {item.status} · {toman.format(item.amountToman)} تومان
          </p>
          <p>
            {item.failureCode ?? "نیازمند بررسی نتیجه درگاه"}
            {item.providerReference ? ` · ${item.providerReference}` : ""}
          </p>
          <a href={`${HASH_PREFIX}${encodeURIComponent(item.commissionId)}`}>
            بازکردن سفارش
          </a>
          {item.method === "zarinpal" &&
          [
            "awaiting_gateway",
            "verification_pending",
            "requires_reconciliation",
          ].includes(item.status) ? (
            <div className="commission-receipt-actions">
              <p>
                نتیجه را فقط پس از تطبیق با سوابق پذیرنده درگاه ثبت کنید. تأیید،
                مبلغ را وارد دفتر مالی می‌کند.
              </p>
              <label>
                شناسه مرجع درگاه
                <TextField
                  value={referenceById[item.id] ?? ""}
                  onChange={(event) =>
                    setReferenceById((items) => ({
                      ...items,
                      [item.id]: event.target.value,
                    }))
                  }
                  disabled={savingId === item.id}
                />
              </label>
              <label>
                توضیح تطبیق
                <TextField
                  value={reasonById[item.id] ?? ""}
                  onChange={(event) =>
                    setReasonById((items) => ({
                      ...items,
                      [item.id]: event.target.value,
                    }))
                  }
                  disabled={savingId === item.id}
                />
              </label>
              <Button
                loading={savingId === item.id}
                disabled={Boolean(savingId)}
                onClick={() => void resolve(item.id, "confirm_payment")}
              >
                تأیید تراکنش دریافت‌شده
              </Button>
              <Button
                variant="danger"
                loading={savingId === item.id}
                disabled={Boolean(savingId)}
                onClick={() => void resolve(item.id, "confirm_not_paid")}
              >
                ثبت عدم دریافت وجه
              </Button>
            </div>
          ) : null}
        </article>
      ))}
      {queue?.legacy.map((item) => (
        <article className="commission-receipt-card" key={item.commissionId}>
          <strong>{item.commissionId}</strong>
          <p>پرچم پرداخت قدیمی؛ سابقه آن نیازمند تطبیق مالی است.</p>
          <a href={`${HASH_PREFIX}${encodeURIComponent(item.commissionId)}`}>
            بازکردن سفارش
          </a>
        </article>
      ))}
    </section>
  );
}

function CommissionDetail({
  commission,
  mobile,
  canWrite,
  canAssign,
  canReviewFinance,
  canRefundFinance,
  canReconcileFinance,
  noticeFocus,
  onDecide,
  onMessage,
  onClose,
  onLoadArtists,
  onAssignArtist,
  onLoadPaymentEvidence,
  onReviewPaymentEvidence,
  onLoadFinancialSummary,
  onRequestRefund,
  onReviewRefund,
  onNegotiation,
}: {
  commission: AdminCommission;
  mobile: boolean;
  canWrite: boolean;
  canAssign: boolean;
  canReviewFinance: boolean;
  canRefundFinance: boolean;
  canReconcileFinance: boolean;
  noticeFocus: CommissionHashFocus | null;
  onDecide: Parameters<typeof AdminCommissions>[0]["onDecide"];
  onMessage: Parameters<typeof AdminCommissions>[0]["onMessage"];
  onClose: () => void;
  onLoadArtists: Parameters<typeof AdminCommissions>[0]["onLoadArtists"];
  onAssignArtist: Parameters<typeof AdminCommissions>[0]["onAssignArtist"];
  onLoadPaymentEvidence: Parameters<
    typeof AdminCommissions
  >[0]["onLoadPaymentEvidence"];
  onReviewPaymentEvidence: Parameters<
    typeof AdminCommissions
  >[0]["onReviewPaymentEvidence"];
  onLoadFinancialSummary: Parameters<
    typeof AdminCommissions
  >[0]["onLoadFinancialSummary"];
  onRequestRefund: Parameters<typeof AdminCommissions>[0]["onRequestRefund"];
  onReviewRefund: Parameters<typeof AdminCommissions>[0]["onReviewRefund"];
  onNegotiation: Parameters<typeof AdminCommissions>[0]["onNegotiation"];
}) {
  const open =
    (!commission.lifecycle || commission.lifecycle.phase === "review") &&
    (commission.stage === "design_submitted" ||
      (commission.stage === "feasibility" &&
        commission.nextActor === "artist"));
  const payload = readPayload(commission.payload);
  const action = commissionNextAction({
    ...commission,
    specificationStatus: payload.specifications?.at(-1)?.status,
    quoteStatus: payload.quotes?.at(-1)?.status,
    canWrite,
    canAssign,
    canReviewFinance,
  });
  const [tab, setTab] = useState<CommissionDetailTabId>(() =>
    noticeFocus?.tab === "messages"
      ? "messages"
      : (action.tab ?? defaultCommissionDetailTab(commission)),
  );
  const tabsRef = useRef<HTMLDivElement>(null);
  const readNotice = useOptionalAdminChrome()?.readNotice;
  const noticeKey = commissionNoticeKey(commission);
  const [messageRendered, setMessageRendered] = useState(false);
  useEffect(() => {
    if (noticeFocus?.tab === "messages") setTab("messages");
  }, [noticeFocus?.tab, noticeFocus?.messageId]);
  useEffect(() => {
    tabsRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [tab]);
  useEffect(() => {
    if (tab !== "messages") {
      setMessageRendered(false);
      return;
    }
    const messageId = noticeFocus?.messageId;
    if (!messageId) {
      setMessageRendered(true);
      return;
    }
    const node = document.getElementById(`commission-message-${messageId}`);
    node?.scrollIntoView({ block: "center" });
    setMessageRendered(Boolean(node));
  }, [tab, noticeFocus?.messageId, commission.messages]);
  useEffect(() => {
    if (
      !readNotice ||
      !commissionNoticeShouldMarkRead({
        noticeKey,
        tab,
        messageId: noticeFocus?.messageId ?? null,
        messageRendered,
      })
    ) {
      return;
    }
    readNotice(noticeKey);
  }, [readNotice, noticeKey, tab, noticeFocus?.messageId, messageRendered]);
  const meter = commissionMeter(commission);
  const brief = payload.brief;
  const images = brief?.images?.length
    ? brief.images
    : brief?.image || commission.image
      ? [brief?.image ?? commission.image!]
      : [];
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const tabs = commissionDetailTabs({
    ...commission,
    canAssign,
    canReviewFinance,
    canRefundFinance,
    canReconcileFinance,
    canWrite,
    canReadNotifications: canWrite || canReviewFinance || canAssign,
  });

  useEffect(() => {
    if (!tabs.some((item) => item.id === tab)) setTab(action.tab ?? "summary");
  }, [tab, tabs, action.tab]);

  return (
    <div className="commission-detail">
      {mobile ? (
        <Button
          variant="ghost"
          className="commission-detail-close"
          onClick={onClose}
          aria-label="بازگشت به فهرست"
        >
          <ChevronRight />
          بازگشت به فهرست
        </Button>
      ) : null}
      <header>
        <span className="eyebrow">{commission.id}</span>
        <h3>{commission.customerName}</h3>
        <p>
          {commission.concept} · {commission.material || "ماده ثبت نشده"}
        </p>
      </header>
      <StageMeter
        index={meter.index}
        total={meter.total}
        label={meter.label}
        countLabel={stageCountLabel(meter.index, meter.total)}
        kicker="مرحله فعلی"
        nextKicker="مرحله بعد"
        nextLabel={meter.nextLabel}
      />
      <section className="commission-next-step" aria-label="اقدام بعدی سفارش">
        <small>اقدام بعدی · مسئول: {action.owner}</small>
        <h4>{action.title}</h4>
        <p>{action.description}</p>
        {action.tab && tabs.some((item) => item.id === action.tab) ? (
          <Button size="sm" onClick={() => setTab(action.tab!)}>
            {action.tab === "agreement" &&
            commission.lifecycle?.phase === "quote"
              ? "ثبت و ارسال پیشنهاد مالی"
              : tabs.find((item) => item.id === action.tab)?.label}
          </Button>
        ) : null}
      </section>
      <div
        ref={tabsRef}
        className="commission-tabs"
        role="tablist"
        aria-label="بخش‌های سفارش اختصاصی"
      >
        {tabs.map((item) => (
          <Button
            key={item.id}
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "active" : ""}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </div>

      {tab === "summary" && (
        <div className="commission-summary">
          <dl className="commission-facts">
            <div>
              <dt>
                <Package /> هنرمند
              </dt>
              <dd>{commission.artistName || "تعیین‌نشده"}</dd>
            </div>
            <div>
              <dt>
                <Tag /> دسته‌بندی
              </dt>
              <dd>{brief?.category || "ثبت نشده"}</dd>
            </div>
            <div>
              <dt>
                <Ruler /> اندازه
              </dt>
              <dd>
                {brief?.dimensions ||
                  ADMIN_SIZE_LABEL[brief?.size ?? ""] ||
                  "ثبت نشده"}
              </dd>
            </div>
            <div>
              <dt>
                <CircleDollarSign /> بودجه
              </dt>
              <dd>{adminBudgetLabel(brief?.budget) || "ثبت نشده"}</dd>
            </div>
            <div>
              <dt>سطح</dt>
              <dd>
                {ADMIN_FINISH_LABEL[brief?.finish ?? ""] ||
                  brief?.finish ||
                  "ثبت نشده"}
              </dd>
            </div>
            <div>
              <dt>طرح و بافت</dt>
              <dd>
                {ADMIN_PATTERN_LABEL[brief?.pattern ?? ""] ||
                  brief?.pattern ||
                  "ثبت نشده"}
              </dd>
            </div>
            {brief?.colors?.length ? (
              <div>
                <dt>رنگ</dt>
                <dd>{brief.colors.join("، ")}</dd>
              </div>
            ) : null}
            <div>
              <dt>
                <Boxes /> کاربرد و استایل
              </dt>
              <dd>{commission.intendedUse || "ثبت نشده"}</dd>
            </div>
            <div>
              <dt>
                <ShieldCheck /> اجازه بازآفرینی
              </dt>
              <dd>{brief?.permission || "ثبت نشده"}</dd>
            </div>
            {payload.estimatedCompletion && (
              <div>
                <dt>
                  <Calendar /> زمان تحویل موردنظر
                </dt>
                <dd>{shortDate(payload.estimatedCompletion)}</dd>
              </div>
            )}
            {payload.deadlineAt && (
              <div>
                <dt>
                  <Calendar /> مهلت پاسخ
                </dt>
                <dd>{shortDate(payload.deadlineAt)}</dd>
              </div>
            )}
          </dl>
          {brief?.voice && (
            <div className="commission-voice">
              <Mic />
              <audio controls src={brief.voice} />
            </div>
          )}
        </div>
      )}

      {tab === "assignment" && canAssign ? (
        <CommissionAssignment
          commission={commission}
          onLoadArtists={onLoadArtists}
          onAssignArtist={onAssignArtist}
        />
      ) : null}

      {tab === "payments" &&
      (canReviewFinance || canRefundFinance || canReconcileFinance) ? (
        <CommissionPaymentReview
          commission={commission}
          onLoad={onLoadPaymentEvidence}
          onReview={onReviewPaymentEvidence}
          canRefund={canRefundFinance}
          onLoadFinancialSummary={onLoadFinancialSummary}
          onRequestRefund={onRequestRefund}
          onReviewRefund={onReviewRefund}
          canReview={canReviewFinance}
        />
      ) : null}

      {tab === "production" ? (
        <CommissionProductionPanel
          commissionId={commission.id}
          canWrite={canWrite}
        />
      ) : null}

      {tab === "notifications" &&
      (canWrite || canReviewFinance || canAssign) ? (
        <CommissionNotificationPanel
          commissionId={commission.id}
          canWrite={canWrite}
          canReviewFinance={canReviewFinance}
        />
      ) : null}

      {tab === "agreement" && canWrite ? (
        <CommissionAgreementPanel
          commission={commission}
          payload={payload}
          onSubmit={(command, operationId) =>
            onNegotiation(commission.id, command, operationId)
          }
        />
      ) : null}

      {tab === "files" &&
        (images.length ? (
          <div className="commission-files">
            {images.map((src, index) => (
              <Button
                key={`${src}-${index}`}
                variant="ghost"
                className="commission-file"
                onClick={() => setLightboxIndex(index)}
              >
                <img src={src} alt="" />
              </Button>
            ))}
          </div>
        ) : (
          <p className="commission-empty-detail inline">
            <ImageIcon /> فایل مرجعی برای این سفارش ثبت نشده است.
          </p>
        ))}

      {lightboxIndex !== null && (
        <CommissionLightbox
          images={images}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      {tab === "messages" && (
        <CommissionMessages
          key={`${commission.id}:${noticeFocus?.messageId ?? ""}`}
          commission={commission}
          canWrite={canWrite}
          onMessage={onMessage}
        />
      )}

      {tab === "history" && (
        <CommissionHistory
          commission={commission}
          payload={payload}
          open={open}
        />
      )}

      {tab === "decision" && open && (
        <CommissionDecisionForm
          commission={commission}
          canWrite={canWrite}
          onDecide={onDecide}
        />
      )}
      {tab === "decision" && !open && (
        <p className="commission-note">
          این سفارش از مرحلهٔ بازبینی گذشته است. مشتری وضعیت را در مسیر ساخت
          می‌بیند. برای ادامه‌ی ساخت وارد{" "}
          <a
            href="https://rad-object.com/workshop"
            target="_blank"
            rel="noreferrer"
          >
            کارگاه هنرمند
          </a>{" "}
          شوید.
        </p>
      )}
    </div>
  );
}

const specificationLabels: Record<string, string> = {
  category: "دسته‌بندی",
  concept: "شرح اثر",
  dimensions: "ابعاد",
  material: "جنس و متریال",
  colors: "رنگ‌ها",
  finish: "نوع پرداخت و سطح",
  intendedUse: "کاربرد",
  quantity: "تعداد",
  specialRequirements: "نیازهای ویژه",
  limitations: "محدودیت‌های ساخت",
};

function agreementStatusLabel(status: string) {
  return (
    (
      {
        submitted: "در انتظار تأیید مشتری",
        pending: "در انتظار تأیید مشتری",
        accepted: "تأیید شده",
        changes_requested: "نیاز به اصلاح",
        expired: "منقضی شده",
        superseded: "جایگزین شده",
      } as Record<string, string>
    )[status] ?? "وضعیت نامشخص"
  );
}

function displaySpecificationValue(value: unknown): string {
  if (value == null || value === "") return "—";
  if (Array.isArray(value))
    return value.map(displaySpecificationValue).join("، ") || "—";
  if (typeof value === "object")
    return (
      Object.values(value).map(displaySpecificationValue).join("؛ ") || "—"
    );
  if (typeof value === "boolean") return value ? "بله" : "خیر";
  return String(value);
}

function SpecificationFields({ fields }: { fields: Record<string, unknown> }) {
  return (
    <div className="commission-spec-fields">
      {Object.entries(specificationLabels).map(([key, label]) => (
        <label key={key}>
          {label}
          {["concept", "specialRequirements", "limitations"].includes(key) ? (
            <TextArea
              name={key}
              defaultValue={
                fields[key] == null || fields[key] === ""
                  ? ""
                  : displaySpecificationValue(fields[key])
              }
              required={key === "concept"}
            />
          ) : (
            <TextField
              name={key}
              type={key === "quantity" ? "number" : "text"}
              min={key === "quantity" ? 1 : undefined}
              step={key === "quantity" ? 1 : undefined}
              defaultValue={
                key === "quantity"
                  ? Number(fields[key] ?? 1)
                  : fields[key] == null ||
                      fields[key] === "" ||
                      (Array.isArray(fields[key]) && !fields[key].length)
                    ? ""
                    : displaySpecificationValue(fields[key])
              }
              placeholder={
                key === "colors" ? "رنگ‌ها را با ویرگول جدا کنید" : undefined
              }
            />
          )}
        </label>
      ))}
    </div>
  );
}

function readSpecificationFields(
  form: FormData,
  previous?: Record<string, unknown>,
) {
  const fields: Record<string, unknown> = { ...previous };
  for (const key of Object.keys(specificationLabels)) {
    const value = String(form.get(key) ?? "").trim();
    fields[key] =
      key === "colors"
        ? value
            .split(/[،,]/)
            .map((color) => color.trim())
            .filter(Boolean)
        : key === "quantity"
          ? Number(value || 1)
          : value;
  }
  return fields;
}

function CommissionAgreementPanel({
  commission,
  payload,
  onSubmit,
}: {
  commission: AdminCommission;
  payload: CommissionPayloadShape;
  onSubmit: (
    command: CommissionNegotiationCommand,
    operationId: string,
  ) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const latestSpecification = payload.specifications?.at(-1);
  const latestQuote = payload.quotes?.at(-1);
  const submit = async (
    event: FormEvent<HTMLFormElement>,
    kind: "specification" | "quote",
  ) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    const form = new FormData(event.currentTarget);
    try {
      let command: CommissionNegotiationCommand;
      if (kind === "specification") {
        const fields = readSpecificationFields(
          form,
          latestSpecification?.fields,
        );
        command = { type: "submit_specification", fields };
      } else {
        const validUntil = Date.parse(String(form.get("validUntil") ?? ""));
        command = {
          type: "submit_quote",
          specificationRevision: combinedQuote
            ? (commission.lifecycle?.specificationRevision ?? 0) + 1
            : (commission.lifecycle?.acceptedSpecificationRevision ?? 0),
          ...(combinedQuote
            ? {
                specificationFields: readSpecificationFields(
                  form,
                  latestSpecification?.fields,
                ),
              }
            : {}),
          artworkAmount: parseQuoteAmountToman(form.get("artworkAmount")),
          depositAmount: parseQuoteAmountToman(form.get("depositAmount")),
          shippingAmount:
            String(form.get("shippingAmount") ?? "").trim() === ""
              ? null
              : parseQuoteAmountToman(form.get("shippingAmount")),
          shippingTerms: String(form.get("shippingTerms") ?? "").trim() || null,
          productionDays: Number(form.get("productionDays")),
          deliveryWindow: String(form.get("deliveryWindow") ?? ""),
          validUntil,
          explanation:
            String(form.get("explanation") ?? "").trim() || undefined,
        };
      }
      await onSubmit(command, crypto.randomUUID());
      setSuccess(
        kind === "quote"
          ? "پیشنهاد مالی برای مشتری ارسال شد. پس از پذیرش توافق، امکان پرداخت پیش‌پرداخت برای مشتری فعال می‌شود."
          : "نسخه جدید با موفقیت ثبت شد.",
      );
    } catch (reason) {
      setError(
        (reason as Error).message || "ثبت نسخه ناموفق بود. دوباره تلاش کنید.",
      );
    } finally {
      setBusy(false);
    }
  };
  const canSubmitSpec =
    commission.lifecycle?.phase === "review" &&
    (!latestSpecification ||
      latestSpecification.status === "changes_requested");
  const combinedQuote =
    commission.lifecycle?.phase === "quote" &&
    !commission.lifecycle.acceptedSpecificationRevision;
  const canSubmitQuote =
    ["review", "quote"].includes(commission.lifecycle?.phase ?? "") &&
    (combinedQuote ||
      Boolean(commission.lifecycle?.acceptedSpecificationRevision)) &&
    latestQuote?.status !== "pending" &&
    latestQuote?.status !== "accepted";
  return (
    <section
      className="commission-agreement"
      aria-labelledby="commission-agreement-title"
    >
      <h3 id="commission-agreement-title">نسخه مشخصات و پیشنهاد مالی</h3>
      <p>
        نسخه‌ها پس از ارسال تغییر نمی‌کنند؛ اصلاحات را در نسخه‌ی تازه ثبت کنید.
      </p>
      {latestSpecification ? (
        <article className="commission-agreement-card">
          <h4>
            مشخصات نسخه {latestSpecification.revision} ·{" "}
            {agreementStatusLabel(latestSpecification.status)}
          </h4>
          <dl className="commission-facts">
            {Object.entries(latestSpecification.fields).map(([key, value]) => (
              <div key={key}>
                <dt>{specificationLabels[key] ?? "سایر جزئیات"}</dt>
                <dd>{displaySpecificationValue(value)}</dd>
              </div>
            ))}
          </dl>
        </article>
      ) : (
        <p className="commission-empty-detail inline">
          هنوز مشخصاتی ارسال نشده است.
        </p>
      )}
      {payload.specifications?.slice(0, -1).map((item) => (
        <p key={`spec-${item.revision}`}>
          مشخصات نسخه {item.revision} · {agreementStatusLabel(item.status)}
        </p>
      ))}
      {canSubmitSpec ? (
        <form
          className="commission-agreement-form"
          onSubmit={(event) => void submit(event, "specification")}
        >
          <SpecificationFields
            key={latestSpecification?.revision ?? 0}
            fields={
              latestSpecification?.fields ?? {
                category: payload.brief?.category ?? "",
                concept: commission.concept,
                dimensions: payload.brief?.dimensions ?? "",
                material: commission.material,
                colors: payload.brief?.colors ?? [],
                finish: payload.brief?.finish ?? "",
                intendedUse: commission.intendedUse,
                quantity: 1,
              }
            }
          />
          <Button type="submit" disabled={busy}>
            {busy ? "در حال ثبت…" : "ارسال مشخصات برای مشتری"}
          </Button>
        </form>
      ) : null}
      {latestQuote ? (
        <article className="commission-agreement-card">
          <h4>
            پیشنهاد نسخه {latestQuote.revision} ·{" "}
            {agreementStatusLabel(latestQuote.status)}
          </h4>
          <p>
            مبلغ کل: {toman.format(latestQuote.totalAmount / 10)} تومان ·
            پیش‌پرداخت: {toman.format(latestQuote.depositAmount / 10)} تومان
          </p>
          <p>
            تحویل: {latestQuote.deliveryWindow} · اعتبار:{" "}
            {shortDate(latestQuote.validUntil)}
          </p>
        </article>
      ) : (
        <p className="commission-empty-detail inline">
          هنوز پیشنهاد مالی ثبت نشده است.
        </p>
      )}
      {payload.quotes?.slice(0, -1).map((item) => (
        <p key={`quote-${item.revision}`}>
          پیشنهاد نسخه {item.revision} · {agreementStatusLabel(item.status)}
        </p>
      ))}
      {latestSpecification?.status === "submitted" && !combinedQuote ? (
        <p className="commission-note">
          منتظر تأیید یا درخواست اصلاح مشخصات از طرف مشتری هستید.
        </p>
      ) : null}
      {latestQuote?.status === "pending" ? (
        <p className="commission-note">
          منتظر پاسخ مشتری به پیشنهاد مالی هستید.
        </p>
      ) : null}
      {canSubmitQuote ? (
        <form
          className="commission-agreement-form"
          onSubmit={(event) => void submit(event, "quote")}
        >
          <h4>ثبت و ارسال پیشنهاد مالی به مشتری</h4>
          <p>
            مبلغ‌ها را به تومان وارد کنید. پس از پذیرش پیشنهاد، مشتری می‌تواند
            پیش‌پرداخت را از بخش توافق و پرداخت انجام دهد.
          </p>
          {combinedQuote ? (
            <>
              <p>مشخصات همراه پیشنهاد مالی برای تأیید مشتری ارسال می‌شود.</p>
              <SpecificationFields
                fields={
                  latestSpecification?.fields ?? {
                    category: payload.brief?.category ?? "",
                    concept: commission.concept,
                    dimensions: payload.brief?.dimensions ?? "",
                    material: commission.material,
                    colors: payload.brief?.colors ?? [],
                    finish: payload.brief?.finish ?? "",
                    intendedUse: commission.intendedUse,
                    quantity: 1,
                  }
                }
              />
            </>
          ) : null}
          <label htmlFor="quote-artwork">قیمت اثر (تومان)</label>
          <TextField
            id="quote-artwork"
            name="artworkAmount"
            type="number"
            min="1"
            step="1"
            required
          />
          <label htmlFor="quote-deposit">پیش‌پرداخت (تومان)</label>
          <TextField
            id="quote-deposit"
            name="depositAmount"
            type="number"
            min="1"
            step="1"
            required
          />
          <label htmlFor="quote-shipping">
            هزینه ارسال (تومان؛ خالی برای شرایط توافق‌شده)
          </label>
          <TextField
            id="quote-shipping"
            name="shippingAmount"
            type="number"
            min="0"
            step="1"
          />
          <label htmlFor="quote-shipping-terms">شرایط ارسال</label>
          <TextField id="quote-shipping-terms" name="shippingTerms" />
          <label htmlFor="quote-days">مدت ساخت (روز)</label>
          <TextField
            id="quote-days"
            name="productionDays"
            type="number"
            min="1"
            step="1"
            required
          />
          <label htmlFor="quote-window">بازه تحویل</label>
          <TextField id="quote-window" name="deliveryWindow" required />
          <label htmlFor="quote-expiry">اعتبار تا</label>
          <TextField
            id="quote-expiry"
            name="validUntil"
            type="datetime-local"
            defaultValue={new Date(Date.now() + 72 * 60 * 60 * 1000)
              .toISOString()
              .slice(0, 16)}
            required
          />
          <label htmlFor="quote-explanation">توضیحات و شرایط</label>
          <TextArea id="quote-explanation" name="explanation" />
          <Button type="submit" disabled={busy}>
            {busy ? "در حال ثبت…" : "ارسال پیشنهاد مالی به مشتری"}
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="commission-error">
          {error}
        </p>
      ) : null}
      {success ? <p role="status">{success}</p> : null}
    </section>
  );
}

function CommissionAssignment({
  commission,
  onLoadArtists,
  onAssignArtist,
}: {
  commission: AdminCommission;
  onLoadArtists: (commissionId?: string) => Promise<AdminCommissionArtist[]>;
  onAssignArtist: (
    id: string,
    artistId: string | null,
    reason: string,
  ) => Promise<unknown>;
}) {
  const [artists, setArtists] = useState<AdminCommissionArtist[]>([]);
  const [selectedArtistId, setSelectedArtistId] = useState(
    commission.lifecycle?.assignedArtistId ?? "",
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    let active = true;
    void onLoadArtists(commission.id)
      .then((result) => {
        if (active) setArtists(result);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "دریافت فهرست هنرمندان ناموفق بود.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onLoadArtists, commission.id]);

  const assignedId = commission.lifecycle?.assignedArtistId ?? null;
  const assignedName = artists.find((artist) => artist.id === assignedId)?.name;
  const currentArtistName =
    (commission.payload as { artistName?: string } | null)?.artistName ||
    assignedName;

  async function assign() {
    if (saving || selectedArtistId === (assignedId ?? "") || !reason.trim())
      return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await onAssignArtist(commission.id, selectedArtistId || null, reason);
      setSuccess("مسئول سفارش با موفقیت به‌روز شد.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "تخصیص هنرمند ناموفق بود.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="commission-operations" aria-label="تخصیص هنرمند">
      <h4>مسئول سفارش</h4>
      <p>
        هنرمند فعلی:{" "}
        <strong>
          {assignedId
            ? currentArtistName || "هنرمند تخصیص‌یافته"
            : "تعیین‌نشده"}
        </strong>
      </p>
      {commission.lifecycle?.blocked ? (
        <p className="commission-note">
          این سفارش برای تطبیق داده‌های قدیمی در حالت بررسی باقی می‌ماند؛ تخصیص،
          موارد نیازمند تطبیق را حذف نمی‌کند.
        </p>
      ) : null}
      {loading ? <p role="status">در حال دریافت فهرست هنرمندان…</p> : null}
      {!loading && artists.length === 0 && !error ? (
        <p className="commission-empty-detail inline">
          هنرمند فعالی برای تخصیص وجود ندارد.
        </p>
      ) : null}
      {!loading && artists.length ? (
        <div className="commission-operation-form">
          <label htmlFor="commission-artist">انتخاب هنرمند</label>
          <NativeSelect
            id="commission-artist"
            value={selectedArtistId}
            onChange={(event) => setSelectedArtistId(event.target.value)}
            disabled={saving}
          >
            <option value="">بدون هنرمند</option>
            {artists.map((artist) => (
              <option
                key={artist.id}
                value={artist.id}
                disabled={!artist.eligible && artist.id !== assignedId}
              >
                {artist.name} — {artist.remainingCapacity ?? 0}/
                {artist.capacity ?? 0} ظرفیت آزاد
                {artist.ineligibleReasons?.length
                  ? ` — ${artist.ineligibleReasons.join("، ")}`
                  : ""}
              </option>
            ))}
          </NativeSelect>
          {artists.some((artist) => !artist.eligible) ? (
            <ul
              className="commission-assignment-reasons"
              aria-label="دلیل در دسترس نبودن هنرمندان"
            >
              {artists
                .filter((artist) => !artist.eligible)
                .map((artist) => (
                  <li key={artist.id}>
                    {artist.name}:{" "}
                    {artist.ineligibleReasons?.join("، ") ||
                      "هنرمند واجد شرایط نیست."}
                  </li>
                ))}
            </ul>
          ) : null}
          <label htmlFor="commission-assignment-reason">
            دلیل تخصیص یا واگذاری مجدد
          </label>
          <TextField
            id="commission-assignment-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            required
          />
          <Button
            onClick={() => void assign()}
            loading={saving}
            disabled={
              saving ||
              selectedArtistId === (assignedId ?? "") ||
              !reason.trim()
            }
          >
            {assignedId ? "به‌روزرسانی مسئول" : "تخصیص هنرمند"}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p className="admin-inline-error" role="alert">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="commission-operation-success" role="status">
          {success}
        </p>
      ) : null}
    </section>
  );
}

function CommissionPaymentReview({
  commission,
  onLoad,
  onReview,
  canReview,
  canRefund,
  onLoadFinancialSummary,
  onRequestRefund,
  onReviewRefund,
}: {
  commission: AdminCommission;
  canReview: boolean;
  canRefund: boolean;
  onLoad: (id: string) => Promise<AdminCommissionPaymentEvidence[]>;
  onReview: (input: {
    id: string;
    evidenceId: string;
    decision: "approve" | "reject";
    reason?: { fa: string; en: string };
  }) => Promise<unknown>;
  onLoadFinancialSummary: Parameters<
    typeof AdminCommissions
  >[0]["onLoadFinancialSummary"];
  onRequestRefund: Parameters<typeof AdminCommissions>[0]["onRequestRefund"];
  onReviewRefund: Parameters<typeof AdminCommissions>[0]["onReviewRefund"];
}) {
  const [evidence, setEvidence] = useState<AdminCommissionPaymentEvidence[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<{
    evidenceId: string;
    value: "approve" | "reject";
  } | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [financeSummary, setFinanceSummary] =
    useState<AdminCommissionFinancialSummary | null>(null);
  const [financeLoading, setFinanceLoading] = useState(false);
  const [refundEventId, setRefundEventId] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundDecisionId, setRefundDecisionId] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [refundEvidenceFile, setRefundEvidenceFile] = useState<File | null>(
    null,
  );
  const [refundProgress, setRefundProgress] = useState(0);
  const [refundPending, setRefundPending] = useState(false);

  const refresh = async () => {
    setLoading(true);
    setFinanceLoading(true);
    setError("");
    try {
      const [receipts, summary] = await Promise.all([
        canReview ? onLoad(commission.id) : Promise.resolve([]),
        onLoadFinancialSummary(commission.id),
      ]);
      setEvidence(receipts);
      setFinanceSummary(summary);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "دریافت رسیدها ناموفق بود.",
      );
    } finally {
      setLoading(false);
      setFinanceLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFinanceLoading(true);
    setError("");
    void Promise.all([
      canReview ? onLoad(commission.id) : Promise.resolve([]),
      onLoadFinancialSummary(commission.id),
    ])
      .then(([items, summary]) => {
        if (!active) return;
        setEvidence(items);
        setFinanceSummary(summary);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "دریافت اطلاعات مالی ناموفق بود.",
          );
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setFinanceLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [commission.id, onLoad, canReview, onLoadFinancialSummary]);

  async function submitRefundRequest(event: FormEvent) {
    event.preventDefault();
    if (!refundEventId || !refundReason.trim()) return;
    const amount = Number(refundAmount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setError("مبلغ بازپرداخت باید عدد صحیح مثبت به تومان باشد.");
      return;
    }
    if (!window.confirm("درخواست بازپرداخت با این مبلغ ثبت شود؟")) return;
    setRefundPending(true);
    setError("");
    try {
      await onRequestRefund({
        id: commission.id,
        paymentEventId: refundEventId,
        amountToman: amount,
        reason: refundReason.trim(),
      });
      setRefundAmount("");
      setRefundReason("");
      setSuccess(
        "درخواست بازپرداخت برای بررسی ثبت شد؛ وجهی هنوز بازگردانده نشده است.",
      );
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "ثبت درخواست بازپرداخت ناموفق بود.",
      );
    } finally {
      setRefundPending(false);
    }
  }

  async function decideRefund(
    refundId: string,
    decision: "complete" | "reject",
  ) {
    if (refundPending) return;
    if (decision === "reject" && !refundReason.trim()) {
      setError("برای رد بازپرداخت، دلیل الزامی است.");
      return;
    }
    if (
      decision === "complete" &&
      (!refundReference.trim() || !refundEvidenceFile)
    ) {
      setError("مرجع بانکی و فایل مدرک خصوصی لازم است.");
      return;
    }
    if (
      !window.confirm(
        decision === "complete"
          ? "بازپرداخت پس از تطبیق مدرک تکمیل شود؟"
          : "درخواست بازپرداخت رد شود؟",
      )
    )
      return;
    setRefundPending(true);
    setError("");
    try {
      let evidenceId: string | undefined;
      if (decision === "complete" && refundEvidenceFile) {
        evidenceId = await uploadCommissionConversationFile(
          commission.id,
          refundEvidenceFile,
          setRefundProgress,
          undefined,
          "refund_evidence",
        );
      }
      await onReviewRefund({
        id: commission.id,
        refundId,
        decision,
        providerReference: refundReference.trim() || undefined,
        completionEvidence: evidenceId,
        reason: refundReason.trim() || undefined,
      });
      setRefundDecisionId("");
      setRefundReference("");
      setRefundEvidenceFile(null);
      setRefundReason("");
      setRefundProgress(0);
      setSuccess(
        decision === "complete"
          ? "بازپرداخت با مدرک و مرجع ثبت شد."
          : "درخواست بازپرداخت رد شد.",
      );
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "بررسی بازپرداخت ناموفق بود.",
      );
    } finally {
      setRefundPending(false);
    }
  }

  async function confirmReview() {
    if (!decision || reviewingId) return;
    const reasonText = reason.trim();
    if (decision.value === "reject" && !reasonText) {
      setError("برای رد رسید، دلیل را بنویسید.");
      return;
    }
    setReviewingId(decision.evidenceId);
    setError("");
    setSuccess("");
    try {
      await onReview({
        id: commission.id,
        evidenceId: decision.evidenceId,
        decision: decision.value,
        reason: decision.value === "reject" ? asCopy(reasonText) : undefined,
      });
      setSuccess(
        decision.value === "approve"
          ? "رسید تأیید شد."
          : "رسید با ثبت دلیل رد شد.",
      );
      setDecision(null);
      setReason("");
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "بررسی رسید ناموفق بود.",
      );
    } finally {
      setReviewingId(null);
    }
  }

  const labels = {
    pending_review: "در انتظار بررسی",
    verified: "تأییدشده",
    rejected: "ردشده",
  } as const;

  return (
    <section
      className="commission-operations commission-payment-review"
      aria-label="بررسی رسید پرداخت"
    >
      <h4>رسیدهای پرداخت</h4>
      {financeSummary?.financial ? (
        <div className="commission-financial-summary" aria-label="خلاصه مالی">
          <p>
            مبلغ توافق‌شده: {toman.format(financeSummary.financial.totalToman)}{" "}
            تومان
          </p>
          <p>
            بیعانه تأییدشده:{" "}
            {toman.format(financeSummary.financial.verifiedDepositToman)} تومان
          </p>
          <p>
            مانده: {toman.format(financeSummary.financial.outstandingToman)}{" "}
            تومان
          </p>
          <p>
            وضعیت ساخت:{" "}
            {financeSummary.financial.productionAllowed
              ? "بیعانه تأیید شده"
              : "هنوز مجاز نیست"}
          </p>
          <p>
            وضعیت ارسال:{" "}
            {financeSummary.financial.shippingAllowed
              ? "تسویه شده"
              : "در انتظار تسویه"}
          </p>
          {financeSummary.attempts.map((attempt) => (
            <p key={attempt.id}>
              تلاش {attempt.kind === "deposit" ? "بیعانه" : "تسویه"}:{" "}
              {attempt.status}
              {attempt.failureCode ? ` · ${attempt.failureCode}` : ""}
              {attempt.providerReference
                ? ` · ${attempt.providerReference}`
                : ""}
            </p>
          ))}
          {financeSummary.events.map((entry) => (
            <p key={entry.id}>
              رویداد مالی: {entry.eventType} · {toman.format(entry.amountToman)}{" "}
              تومان · {entry.providerReference ?? "بدون شناسه"}
            </p>
          ))}
          {financeSummary.refunds.map((refund) => (
            <article className="commission-receipt-card" key={refund.id}>
              <p>
                بازپرداخت {refund.status}: {toman.format(refund.amountToman)}{" "}
                تومان · {refund.reason}
              </p>
              {refund.reviewedBy ? (
                <p>بررسی‌کننده: {refund.reviewedBy}</p>
              ) : null}
              {refund.reviewReason ? <p>دلیل: {refund.reviewReason}</p> : null}
              {refund.providerReference ? (
                <p>مرجع بانکی: {refund.providerReference}</p>
              ) : null}
              {refund.completionEvidence ? (
                <a
                  href={`/backend/commissions/${encodeURIComponent(commission.id)}/payment-attachments/${encodeURIComponent(refund.completionEvidence)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  مشاهده مدرک خصوصی بازپرداخت
                </a>
              ) : null}
              {canRefund && refund.status === "pending" ? (
                <div className="commission-receipt-actions">
                  <label>
                    مرجع بانکی تکمیل بازپرداخت
                    <TextField
                      value={refundReference}
                      onChange={(event) =>
                        setRefundReference(event.target.value)
                      }
                      disabled={refundPending}
                    />
                  </label>
                  <FileInput
                    label="مدرک خصوصی بازپرداخت"
                    accept="image/*,.pdf"
                    onChange={(event) =>
                      setRefundEvidenceFile(event.target.files?.[0] ?? null)
                    }
                    disabled={refundPending}
                  />
                  {refundProgress > 0 ? (
                    <progress max={100} value={refundProgress}>
                      {refundProgress}%
                    </progress>
                  ) : null}
                  <label>
                    دلیل رد (در صورت رد)
                    <TextField
                      value={refundReason}
                      onChange={(event) => setRefundReason(event.target.value)}
                      disabled={refundPending}
                    />
                  </label>
                  <Button
                    loading={refundPending}
                    disabled={
                      refundPending ||
                      !refundReference.trim() ||
                      !refundEvidenceFile
                    }
                    onClick={() => void decideRefund(refund.id, "complete")}
                  >
                    ثبت تکمیل دستی
                  </Button>
                  <Button
                    variant="danger"
                    loading={refundPending}
                    disabled={refundPending || !refundReason.trim()}
                    onClick={() => void decideRefund(refund.id, "reject")}
                  >
                    رد درخواست
                  </Button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <p role="status">
          {financeLoading
            ? "در حال بارگذاری وضعیت مالی…"
            : financeSummary
              ? "تا ثبت توافق نهایی، تعهد مالی فعالی وجود ندارد."
              : "خلاصه مالی در دسترس نیست."}
        </p>
      )}
      {canRefund &&
      financeSummary?.financial &&
      financeSummary.events.some(
        (item) => item.eventType === "payment_verified",
      ) ? (
        <form
          className="commission-receipt-actions"
          onSubmit={(event) => void submitRefundRequest(event)}
        >
          <h5>درخواست بازپرداخت دستی</h5>
          <label>
            تراکنش تأییدشده
            <NativeSelect
              required
              value={refundEventId}
              onChange={(event) => setRefundEventId(event.target.value)}
            >
              <option value="">انتخاب تراکنش</option>
              {financeSummary.events
                .filter((item) => item.eventType === "payment_verified")
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.kind === "deposit" ? "بیعانه" : "تسویه"} ·{" "}
                    {toman.format(item.amountToman)} تومان ·{" "}
                    {item.providerReference ?? item.id}
                  </option>
                ))}
            </NativeSelect>
          </label>
          <label>
            مبلغ به تومان
            <TextField
              type="number"
              min="1"
              step="1"
              required
              value={refundAmount}
              onChange={(event) => setRefundAmount(event.target.value)}
            />
          </label>
          <label>
            دلیل
            <TextField
              required
              minLength={5}
              maxLength={500}
              value={refundReason}
              onChange={(event) => setRefundReason(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            loading={refundPending}
            disabled={refundPending || !refundEventId}
          >
            ثبت درخواست بازپرداخت
          </Button>
        </form>
      ) : null}
      {loading ? <p role="status">در حال دریافت رسیدها…</p> : null}
      {error ? (
        <div className="admin-inline-error" role="alert">
          {error}
          <Button variant="ghost" onClick={() => void refresh()}>
            تلاش دوباره
          </Button>
        </div>
      ) : null}
      {!loading && !error && evidence.length === 0 ? (
        <p className="commission-empty-detail inline">
          هنوز رسیدی برای این سفارش ثبت نشده است.
        </p>
      ) : null}
      {evidence.map((item) => (
        <article className="commission-receipt-card" key={item.id}>
          <header>
            <strong>
              {item.kind === "deposit" ? "بیعانه" : "مانده پرداخت"}
            </strong>
            <span
              className={`status-badge ${item.status === "verified" ? "green" : item.status === "pending_review" ? "oxide" : "muted"}`}
            >
              {labels[item.status]}
            </span>
          </header>
          <p>مبلغ: {toman.format(item.amountToman)} تومان</p>
          {item.submittedAmountToman !== null &&
          item.submittedAmountToman !== undefined ? (
            <p>
              مبلغ اعلام‌شده: {toman.format(item.submittedAmountToman)} تومان
            </p>
          ) : null}
          {item.bankReference ? (
            <p>شناسه پیگیری: {item.bankReference}</p>
          ) : null}
          {item.transferDate ? (
            <p>تاریخ انتقال: {paymentDate(item.transferDate)}</p>
          ) : null}
          <p>نسخه پیشنهاد: {toman.format(item.quoteRevision)}</p>
          <p>تاریخ ثبت: {paymentDate(item.submittedAt)}</p>
          {item.receiptPath || item.receiptImage ? (
            <a
              className="commission-receipt-image"
              href={item.receiptPath || item.receiptImage}
              target="_blank"
              rel="noreferrer"
            >
              <img
                src={item.receiptPath || item.receiptImage}
                alt={`رسید ${item.kind === "deposit" ? "بیعانه" : "مانده پرداخت"}`}
              />
              <span>مشاهده تصویر رسید</span>
            </a>
          ) : null}
          {item.reviewedBy ? <p>بررسی‌کننده: {item.reviewedBy}</p> : null}
          {item.reviewedAt ? (
            <p>تاریخ بررسی: {paymentDate(item.reviewedAt)}</p>
          ) : null}
          {item.rejectionReason ? (
            <p>دلیل رد: {copy(item.rejectionReason)}</p>
          ) : null}
          {item.audit.length ? (
            <details>
              <summary>تاریخچه بررسی</summary>
              <ol>
                {item.audit.map((entry, index) => (
                  <li key={`${entry.operationId}-${entry.at}-${index}`}>
                    {entry.action === "receipt_verified"
                      ? "تأیید رسید"
                      : "رد رسید"}{" "}
                    · {entry.actorKey} · {paymentDate(entry.at)}
                    {entry.reason?.fa ? ` · ${entry.reason.fa}` : ""}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
          {item.status === "pending_review" ? (
            <div className="commission-receipt-actions">
              <label htmlFor={`receipt-reason-${item.id}`}>
                دلیل رد (برای رد الزامی است)
              </label>
              <TextArea
                id={`receipt-reason-${item.id}`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={2}
                maxLength={500}
                placeholder="دلیل رد رسید را بنویسید"
                disabled={reviewingId === item.id}
              />
              <Button
                disabled={reviewingId === item.id}
                onClick={() =>
                  setDecision({ evidenceId: item.id, value: "approve" })
                }
              >
                تأیید رسید
              </Button>
              <Button
                variant="danger"
                disabled={reviewingId === item.id || !reason.trim()}
                onClick={() =>
                  setDecision({ evidenceId: item.id, value: "reject" })
                }
              >
                رد رسید
              </Button>
            </div>
          ) : null}
        </article>
      ))}
      {success ? (
        <p className="commission-operation-success" role="status">
          {success}
        </p>
      ) : null}
      {decision ? (
        <ReviewConfirmation
          title={decision.value === "approve" ? "تأیید رسید؟" : "رد رسید؟"}
          description={
            decision.value === "approve"
              ? "این رسید به‌عنوان مدرک پرداخت تأیید و در تاریخچه ثبت می‌شود."
              : `رسید با این دلیل رد می‌شود: ${reason.trim()}`
          }
          confirmLabel={
            decision.value === "approve" ? "تأیید پرداخت" : "ثبت رد رسید"
          }
          rejecting={decision.value === "reject"}
          pending={reviewingId === decision.evidenceId}
          error={error}
          onCancel={() => setDecision(null)}
          onConfirm={() => void confirmReview()}
        />
      ) : null}
    </section>
  );
}

function ReviewConfirmation({
  title,
  description,
  confirmLabel,
  rejecting,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  rejecting: boolean;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <DialogShell
      title={title}
      description={description}
      onClose={onCancel}
      compact
    >
      {error ? (
        <p className="admin-inline-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dialog-actions">
        <Button variant="secondary" onClick={onCancel} disabled={pending}>
          انصراف
        </Button>
        <Button
          variant={rejecting ? "danger" : "primary"}
          loading={pending}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </DialogShell>
  );
}

function nextActionText(commission: AdminCommission, open: boolean): string {
  if (commission.stage === "declined") {
    return "این سفارش رد شده و اقدام بعدی ندارد.";
  }
  if (open) {
    return "در انتظار تصمیم شماست — از تب «تصمیم» طرح را تأیید، رد یا برای آن تغییر/بدیل ثبت کنید.";
  }
  if (
    commission.stage === "feasibility" &&
    commission.nextActor === "customer"
  ) {
    return "تغییر یا بدیل پیشنهادی برای مشتری ارسال شده؛ تا پاسخ مشتری منتظر می‌مانید.";
  }
  const index = commissionStageOrder.indexOf(commission.stage);
  const next = commissionStageOrder[index + 1];
  return next
    ? `ادامه و پیشرفت تا مرحله‌ی «${commissionStageLabels[next]}» از طریق کارگاه هنرمند ثبت می‌شود؛ پیام‌رسانی با مشتری همچنان از همین‌جا در دسترس است.`
    : "این سفارش به آخرین مرحله رسیده است.";
}

function CommissionHistory({
  commission,
  payload,
  open,
}: {
  commission: AdminCommission;
  payload: CommissionPayloadShape;
  open: boolean;
}) {
  const lifecycleView = commission.lifecycle
    ? presentCustomerCommission({ lifecycle: commission.lifecycle })
    : null;
  const currentIndex = lifecycleView
    ? lifecycleView.index - 1
    : commissionStageOrder.indexOf(commission.stage);
  const stages = lifecycleView
    ? CUSTOMER_MILESTONES.map((item) => ({ id: item.id, label: item.fa }))
    : commissionStageOrder.map((stage) => ({
        id: stage,
        label: commissionStageLabels[stage],
      }));
  const terminal =
    commission.lifecycle?.phase === "declined" ||
    commission.lifecycle?.phase === "cancelled" ||
    commission.stage === "declined";
  const audit = [...(payload.audit ?? [])].sort((a, b) => b.at - a.at);

  return (
    <div className="commission-history">
      <div className="commission-history-stages">
        {stages.map((stage, index) => {
          const status = terminal
            ? "pending"
            : index < currentIndex
              ? "done"
              : index === currentIndex
                ? "current"
                : "pending";
          return (
            <div
              key={stage.id}
              className={`commission-history-stage ${status}`}
            >
              <span className="commission-history-stage-marker">
                {status === "done" ? <Check /> : index + 1}
              </span>
              <span>{stage.label}</span>
            </div>
          );
        })}
        {terminal && (
          <div className="commission-history-stage done declined">
            <span className="commission-history-stage-marker">
              <Check />
            </span>
            <span>
              {commission.lifecycle?.phase === "cancelled"
                ? "لغو شده"
                : commissionStageLabels.declined}
            </span>
          </div>
        )}
      </div>

      <p className="commission-note commission-next-action">
        {commission.lifecycle
          ? commissionNextAction({
              ...commission,
              specificationStatus: payload.specifications?.at(-1)?.status,
              quoteStatus: payload.quotes?.at(-1)?.status,
            }).description
          : nextActionText(commission, open)}
      </p>

      <h4 className="commission-history-heading">
        <History /> رویدادهای ثبت‌شده
      </h4>
      {audit.length ? (
        <ol className="commission-audit-trail">
          {audit.map((entry) => (
            <li key={entry.id}>
              <div className="commission-audit-entry-head">
                <b>{auditActorLabels[entry.actor]}</b>
                <span>{date(entry.at)}</span>
              </div>
              <p>{copy(entry.action)}</p>
              <span className="commission-audit-stage">
                {commissionStageLabels[entry.stageId]}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="commission-empty-detail inline">
          هنوز رویدادی برای این سفارش ثبت نشده است.
        </p>
      )}
    </div>
  );
}

const faNumber = (value: number) =>
  new Intl.NumberFormat("fa-IR").format(value);

function CommissionLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: string[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  useBodyScrollLock(true);
  const hasPrev = index > 0;
  const hasNext = index < images.length - 1;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight" && hasPrev) onIndexChange(index - 1);
      else if (event.key === "ArrowLeft" && hasNext) onIndexChange(index + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [index, hasPrev, hasNext, onIndexChange, onClose]);

  return (
    <div
      className="commission-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="پیش‌نمایش فایل مرجع"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="commission-lightbox-bar">
        <span>
          {faNumber(index + 1)} از {faNumber(images.length)}
        </span>
        <div className="commission-lightbox-actions">
          <a
            href={images[index]}
            target="_blank"
            rel="noreferrer"
            aria-label="دانلود یا بازکردن در تب جدید"
          >
            <Download />
          </a>
          <Button
            variant="ghost"
            shape="icon"
            onClick={onClose}
            aria-label="بستن پیش‌نمایش"
          >
            <X />
          </Button>
        </div>
      </div>
      <div
        className="commission-lightbox-stage"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {hasPrev && (
          <Button
            variant="ghost"
            shape="icon"
            className="commission-lightbox-nav prev"
            onClick={() => onIndexChange(index - 1)}
            aria-label="فایل قبلی"
          >
            <ChevronRight />
          </Button>
        )}
        <img src={images[index]} alt="" />
        {hasNext && (
          <Button
            variant="ghost"
            shape="icon"
            className="commission-lightbox-nav next"
            onClick={() => onIndexChange(index + 1)}
            aria-label="فایل بعدی"
          >
            <ChevronLeft />
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * One message bubble in the staff thread. Unread (BUG-03) is per message,
 * not per conversation: a customer message is only marked read once it
 * actually scrolls into view while the tab is visible, the same pattern
 * `AdminContactMessageItem` already uses for contact messages - never
 * just because the commission was opened.
 */
function CommissionMessageItem({
  commissionId,
  item,
  customerName,
}: {
  commissionId: string;
  item: AdminCommissionMessage;
  customerName: string;
}) {
  const chrome = useOptionalAdminChrome();
  const noticeKey = commissionMessageNoticeKey(commissionId, item.id);
  const isCustomerMessage = item.author !== "artist" && !item.internal;
  const unread =
    isCustomerMessage &&
    Boolean(chrome?.noticeKeysReady) &&
    !chrome?.noticeKeys?.has(noticeKey);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !isCustomerMessage || !chrome?.readNotice) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (
        document.visibilityState === "visible" &&
        entries.some((entry) => entry.isIntersecting)
      ) {
        chrome.readNotice(noticeKey);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [chrome, isCustomerMessage, noticeKey]);

  return (
    <li
      ref={ref}
      id={`commission-message-${item.id}`}
      className={`${item.author === "artist" ? "from-admin" : "from-customer"}${unread ? " unread" : ""}`}
    >
      <b>
        {item.internal
          ? "یادداشت داخلی — غیرقابل مشاهده برای مشتری"
          : item.author === "artist"
            ? "کارگاه"
            : customerName}
      </b>
      {unread ? <span className="sr-only">پیام خوانده‌نشده</span> : null}
      <span>{date(item.createdAt)}</span>
      <p>{copy(item.body)}</p>
      {item.attachments?.length ? (
        <ul className="commission-message-attachments">
          {item.attachments.map((file) => (
            <li key={file.id}>
              {file.mediaKind === "image" ? (
                <a
                  href={file.downloadPath}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`نمایش تصویر ${file.fileName}`}
                >
                  <span
                    role="img"
                    aria-label={file.fileName}
                    style={{ backgroundImage: `url("${file.downloadPath}")` }}
                  />
                </a>
              ) : null}
              {file.mediaKind === "audio" ? (
                <audio
                  controls
                  preload="none"
                  src={file.downloadPath}
                  aria-label={file.fileName}
                />
              ) : null}
              <a href={file.downloadPath} download={file.fileName}>
                {file.fileName} · {Math.ceil(file.sizeBytes / 1024)} KB
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function CommissionMessages({
  commission,
  canWrite,
  onMessage,
}: {
  commission: AdminCommission;
  canWrite: boolean;
  onMessage: Parameters<typeof AdminCommissions>[0]["onMessage"];
}) {
  const [messageTab, setMessageTab] = useState<"customer" | "internal">(
    "customer",
  );
  const [message, setMessage] = useState("");
  const [privateNote, setPrivateNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [noteSending, setNoteSending] = useState(false);
  const noteOperation = useRef<string | null>(null);
  const noteInFlight = useRef(false);
  const pending = useRef<string | null>(null);
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState("");
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const mediaStream = useRef<MediaStream | null>(null);
  const abortUpload = useRef<AbortController | null>(null);
  const uploadedAttachmentIds = useRef<string[]>([]);
  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(
      () => setRecordingSeconds((seconds) => seconds + 1),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [recording]);

  const send = () => {
    const body = message.trim();
    if ((!body && !files.length) || !canWrite || inFlight.current) return;
    const operationId = pending.current ?? crypto.randomUUID();
    pending.current = operationId;
    inFlight.current = true;
    setSending(true);
    setError("");
    abortUpload.current = new AbortController();
    void Promise.resolve()
      .then(async () => {
        const ids = [...uploadedAttachmentIds.current];
        for (let index = 0; index < files.length; index += 1) {
          if (ids[index]) continue;
          ids[index] = await uploadCommissionConversationFile(
            commission.id,
            files[index]!,
            (value) =>
              setUploadProgress(
                Math.round(((index + value / 100) / files.length) * 100),
              ),
            abortUpload.current?.signal,
          );
          uploadedAttachmentIds.current = ids;
        }
        await onMessage(
          commission.id,
          asCopy(body || "فایل پیوست"),
          false,
          operationId,
          ids,
        );
      })
      .then(() => {
        pending.current = null;
        uploadedAttachmentIds.current = [];
        setMessage("");
        setFiles([]);
      })
      .catch((err) =>
        setError((err as Error).message || "ارسال پیام ناموفق بود."),
      )
      .finally(() => {
        inFlight.current = false;
        abortUpload.current = null;
        setUploadProgress(null);
        setSending(false);
      });
  };

  const thread = [
    ...new Map(
      [
        ...commission.messages,
        ...(readPayload(commission.payload).internalNotes ?? []).map(
          (note) => ({
            ...note,
            internal: true,
          }),
        ),
      ].map((item) => [item.id, item]),
    ).values(),
  ]
    .sort((a, b) => a.createdAt - b.createdAt)
    .filter((item) =>
      messageTab === "internal"
        ? item.internal === true
        : item.internal !== true,
    );

  return (
    <div className="commission-messages-pane">
      <Tabs<"customer" | "internal">
        items={[
          { id: "customer", label: "گفتگو با مشتری" },
          { id: "internal", label: "یادداشت‌های داخلی" },
        ]}
        value={messageTab}
        onChange={(next) => setMessageTab(next)}
        ariaLabel="نوع گفتگو"
      />
      <div
        role="tabpanel"
        id={`panel-${messageTab}`}
        aria-labelledby={`tab-${messageTab}`}
      >
        <ol className="contact-message-thread commission-thread" dir="rtl">
          {thread.length ? (
            thread.map((item) => (
              <CommissionMessageItem
                key={item.id}
                commissionId={commission.id}
                item={item}
                customerName={commission.customerName}
              />
            ))
          ) : (
            <li>
              <p>
                {messageTab === "internal"
                  ? "هنوز یادداشت داخلی ثبت نشده است."
                  : "هنوز پیامی با مشتری رد و بدل نشده است."}
              </p>
            </li>
          )}
        </ol>
        {messageTab === "internal" && canWrite ? (
          <section className="commission-message" aria-label="یادداشت داخلی">
            <label htmlFor="studio-private-note">
              یادداشت داخلی (برای مشتری ارسال نمی‌شود)
            </label>
            <TextArea
              id="studio-private-note"
              value={privateNote}
              disabled={noteSending}
              onChange={(event) => {
                noteOperation.current = null;
                setPrivateNote(event.target.value);
              }}
            />
            <Button
              disabled={noteSending || !privateNote.trim()}
              onClick={() => {
                if (noteInFlight.current || !privateNote.trim()) return;
                noteInFlight.current = true;
                setNoteSending(true);
                setNoteError("");
                const operationId =
                  noteOperation.current ?? crypto.randomUUID();
                noteOperation.current = operationId;
                void onMessage(
                  commission.id,
                  asCopy(privateNote.trim()),
                  true,
                  operationId,
                  [],
                )
                  .then(() => {
                    setPrivateNote("");
                    noteOperation.current = null;
                  })
                  .catch((error: unknown) =>
                    setNoteError(
                      error instanceof Error
                        ? error.message
                        : "ثبت یادداشت ناموفق بود.",
                    ),
                  )
                  .finally(() => {
                    noteInFlight.current = false;
                    setNoteSending(false);
                  });
              }}
            >
              ثبت یادداشت داخلی
            </Button>
            {noteError ? <p role="alert">{noteError}</p> : null}
          </section>
        ) : null}
        <div
          className="commission-message"
          style={messageTab !== "customer" ? { display: "none" } : undefined}
        >
          <label htmlFor="studio-message">پیام به مشتری</label>
          <AdminMessageComposer
            id="studio-message"
            placeholder="پیام کارگاه را بنویسید"
            value={message}
            canSendWhenEmpty={files.length > 0}
            onChange={(next) => {
              pending.current = null;
              setMessage(next);
            }}
            onSend={send}
            disabled={!canWrite}
            sending={sending}
            sendLabel="ارسال پیام"
            error={error || undefined}
            errorAction={
              error ? { label: "تلاش دوباره", onClick: send } : undefined
            }
          />
          <div className="commission-message-media">
            {files.map((file, index) => (
              <span key={`${file.name}-${index}`}>
                {file.type.startsWith("image/") ? (
                  <span
                    role="img"
                    aria-label={file.name}
                    style={{
                      backgroundImage: `url("${previewUrls[index] ?? ""}")`,
                      display: "inline-block",
                      width: 48,
                      height: 48,
                      backgroundSize: "cover",
                    }}
                  />
                ) : null}
                {file.type.startsWith("audio/") ? (
                  <audio controls src={previewUrls[index]} />
                ) : null}
                {file.name} · {Math.ceil(file.size / 1024)} KB{" "}
                <Button
                  type="button"
                  disabled={sending}
                  onClick={() => {
                    uploadedAttachmentIds.current = [];
                    setFiles((items) =>
                      items.filter((_, current) => current !== index),
                    );
                  }}
                >
                  حذف
                </Button>
              </span>
            ))}
            <FileInput
              label="افزودن تصویر، صدا یا فایل"
              accept="image/jpeg,image/png,image/webp,audio/webm,audio/wav,audio/mpeg,audio/mp4,audio/ogg,application/pdf,text/plain"
              multiple
              disabled={sending || !canWrite}
              onChange={(event) => {
                const selected = Array.from(event.currentTarget.files ?? []);
                uploadedAttachmentIds.current = [];
                setFiles((items) => [...items, ...selected].slice(0, 8));
                event.currentTarget.value = "";
              }}
            />
            <Button
              type="button"
              disabled={sending || recording || !canWrite}
              onClick={async () => {
                setRecordingError("");
                if (
                  !navigator.mediaDevices?.getUserMedia ||
                  typeof MediaRecorder === "undefined"
                ) {
                  setRecordingError(
                    "ضبط صدا پشتیبانی نمی‌شود؛ فایل صوتی انتخاب کنید.",
                  );
                  return;
                }
                try {
                  const stream = await navigator.mediaDevices.getUserMedia({
                    audio: true,
                  });
                  mediaStream.current = stream;
                  const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find(
                    (type) => MediaRecorder.isTypeSupported(type),
                  );
                  const recorder = new MediaRecorder(
                    stream,
                    mime ? { mimeType: mime } : undefined,
                  );
                  const chunks: BlobPart[] = [];
                  recorder.ondataavailable = (event) => {
                    if (event.data.size) chunks.push(event.data);
                  };
                  recorder.onstop = () => {
                    const type = (recorder.mimeType || "audio/webm").split(
                      ";",
                    )[0]!;
                    setFiles((items) => [
                      ...items,
                      new File(
                        [new Blob(chunks, { type })],
                        `voice-${Date.now()}.${type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`,
                        { type },
                      ),
                    ]);
                    stream.getTracks().forEach((track) => track.stop());
                    mediaStream.current = null;
                    mediaRecorder.current = null;
                  };
                  recorder.start();
                  mediaRecorder.current = recorder;
                  setRecordingSeconds(0);
                  setRecording(true);
                } catch {
                  setRecordingError(
                    "دسترسی میکروفون داده نشد. مجوز مرورگر را بررسی کنید.",
                  );
                }
              }}
            >
              {recording ? "در حال ضبط" : "ضبط پیام صوتی"}
            </Button>
            {recording ? (
              <>
                <span role="timer">
                  {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:
                  {String(recordingSeconds % 60).padStart(2, "0")}
                </span>
                <Button
                  type="button"
                  onClick={() => {
                    mediaRecorder.current?.stop();
                    setRecording(false);
                  }}
                >
                  پایان ضبط
                </Button>
              </>
            ) : null}
            {uploadProgress !== null ? (
              <span role="status">
                بارگذاری {uploadProgress}%{" "}
                <Button
                  type="button"
                  onClick={() => abortUpload.current?.abort()}
                >
                  لغو
                </Button>
              </span>
            ) : null}
            {recordingError ? <p role="alert">{recordingError}</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function CommissionDecisionForm({
  commission,
  canWrite,
  onDecide,
}: {
  commission: AdminCommission;
  canWrite: boolean;
  onDecide: Parameters<typeof AdminCommissions>[0]["onDecide"];
}) {
  const [decision, setDecision] = useState<
    "approve" | "request_change" | "offer_alternative" | "decline"
  >("approve");
  const [reason, setReason] = useState("");
  const [alternative, setAlternative] = useState("");
  const [what, setWhat] = useState("");
  const [why, setWhy] = useState("");
  const [price, setPrice] = useState("");
  const [time, setTime] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  const decisionOptions: {
    value: typeof decision;
    label: string;
    note: string;
  }[] = [
    {
      value: "approve",
      label: "تأیید طرح",
      note: "طرح تأیید شده و می‌توان وارد مرحله بعد شد.",
    },
    {
      value: "request_change",
      label: "نیاز به اصلاح",
      note: "درخواست تغییرات از مشتری و ادامه بررسی.",
    },
    {
      value: "offer_alternative",
      label: "پیشنهاد بدیل",
      note: "امکان‌پذیری بررسی شد و قیمت پیشنهادی ارسال می‌شود.",
    },
    {
      value: "decline",
      label: "رد سفارش",
      note: "امکان اجرای سفارش وجود ندارد.",
    },
  ];

  const submit = () => {
    if (!canWrite || submitting) return;
    setConfirming(false);
    setSubmitting(true);
    setError("");
    void onDecide({
      id: commission.id,
      decision,
      reason: reason.trim() ? asCopy(reason.trim()) : undefined,
      alternative: alternative.trim() ? asCopy(alternative.trim()) : undefined,
      change:
        decision === "request_change"
          ? {
              whatChanged: asCopy(what.trim() || "جزئیات ساخت باید عوض شود."),
              whyNecessary: asCopy(
                why.trim() || "با ماده فعلی قابل ساخت نیست.",
              ),
              priceImpact: asCopy(price.trim() || "بدون تغییر قیمت"),
              timeImpact: asCopy(time.trim() || "بدون تغییر زمان"),
            }
          : undefined,
    })
      .catch((err) =>
        setError((err as Error).message || "ثبت تصمیم ناموفق بود."),
      )
      .finally(() => setSubmitting(false));
  };

  const confirmCopy: Record<
    typeof decision,
    { title: string; description: string; confirmLabel: string }
  > = {
    approve: {
      title: "تأیید طرح؟",
      confirmLabel: "تأیید طرح",
      description:
        "طرح برای مشتری تأیید می‌شود. در گام بعد قیمت، پیش‌پرداخت و زمان ساخت را در تب مشخصات و پیشنهاد ثبت و برای مشتری ارسال کنید.",
    },
    request_change: {
      title: "درخواست اصلاح؟",
      confirmLabel: "ثبت درخواست اصلاح",
      description:
        "این تغییرات برای مشتری ارسال می‌شود و پاسخ او منتظر می‌ماند.",
    },
    offer_alternative: {
      title: "ارسال بدیل؟",
      confirmLabel: "ارسال بدیل",
      description:
        "بدیل پیشنهادی برای مشتری ارسال می‌شود و پاسخ او منتظر می‌ماند.",
    },
    decline: {
      title: "رد سفارش؟",
      confirmLabel: "رد سفارش",
      description:
        "این سفارش رد می‌شود، به مشتری اطلاع داده می‌شود و این اقدام قابل بازگشت نیست.",
    },
  };

  return (
    <form
      className="commission-decide"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canWrite || submitting) return;
        setConfirming(true);
      }}
    >
      {confirming && (
        <ConfirmDialog
          title={confirmCopy[decision].title}
          description={confirmCopy[decision].description}
          confirmLabel={confirmCopy[decision].confirmLabel}
          onCancel={() => setConfirming(false)}
          onConfirm={submit}
        />
      )}
      <div className="commission-decision-grid">
        {decisionOptions.map((option) => (
          <Radio
            key={option.value}
            className={`commission-decision-card${decision === option.value ? " active" : ""}`}
            name="decision"
            value={option.value}
            checked={decision === option.value}
            onChange={() => setDecision(option.value)}
            label={
              <>
                <strong>{option.label}</strong>
                <span>{option.note}</span>
              </>
            }
          />
        ))}
      </div>
      {decision === "request_change" ? (
        <>
          <label htmlFor="what">چه چیزی عوض می‌شود</label>
          <TextArea
            id="what"
            value={what}
            onChange={(event) => setWhat(event.target.value)}
          />
          <label htmlFor="why">چرا لازم است</label>
          <TextArea
            id="why"
            value={why}
            onChange={(event) => setWhy(event.target.value)}
          />
          <label htmlFor="price">اثر بر قیمت</label>
          <TextField
            id="price"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          <label htmlFor="time">اثر بر زمان</label>
          <TextField
            id="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </>
      ) : null}
      {decision === "offer_alternative" ? (
        <>
          <label htmlFor="alternative">بدیل</label>
          <TextArea
            id="alternative"
            value={alternative}
            onChange={(event) => setAlternative(event.target.value)}
          />
        </>
      ) : null}
      {decision === "decline" ? (
        <>
          <label htmlFor="reason">دلیل رد</label>
          <TextArea
            id="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </>
      ) : null}
      {error && (
        <p className="commission-message-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" disabled={!canWrite} loading={submitting}>
        ثبت تصمیم و اطلاع به مشتری
      </Button>
    </form>
  );
}
