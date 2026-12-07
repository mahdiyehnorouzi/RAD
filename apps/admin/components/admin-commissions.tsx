"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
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
import { AdminMessageComposer, AdminSearchField, Button } from "@rad/ui";
import {
  commissionStageLabels,
  commissionStageOrder,
  resolveCommissionSelection,
  stageCountLabel,
  type AdminCommission,
  type AdminCommissionArtist,
  type AdminCommissionMessage,
  type AdminCommissionPaymentEvidence,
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
  type CommissionDetailTabId,
} from "../lib/commission-detail-tabs";
import {
  commissionNoticeShouldMarkRead,
  parseCommissionHash,
  type CommissionHashFocus,
} from "../lib/commission-notice-link";
import { StageMeter } from "@rad/ui";
import { uploadCommissionConversationFile } from "../lib/commission-attachments";
import type { CommissionNegotiationCommand } from "@rad/types";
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
  if (commission.stage === "declined") return "muted";
  if (commission.nextActor === "artist") return "oxide";
  if (commission.stage === "complete") return "green";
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
  onDecide,
  onMessage,
  onBeginReview,
  onLoadArtists,
  onAssignArtist,
  onLoadPaymentEvidence,
  onReviewPaymentEvidence,
  onNegotiation,
}: {
  commissions: AdminCommission[];
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  canWrite: boolean;
  canAssign: boolean;
  canReviewFinance: boolean;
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
  const [stageFilter, setStageFilter] = useState<AdminCommissionStage | "all">(
    "all",
  );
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

  const selectedId = useMemo(
    () => resolveCommissionSelection(commissions, requestedId),
    [commissions, requestedId],
  );
  const selected = commissions.find((item) => item.id === selectedId) ?? null;

  // Same scroll-to-top-on-open / restore-on-close fix as AdminOrders: on
  // mobile, opening a Custom Order replaces the list in place rather than
  // navigating, so without this the detail pane opens at whatever
  // scrollTop the list happened to have. `selectedId` is driven identically
  // by the in-app close button (clearing `requestedId`) and by browser
  // Back (the popstate listener below, re-reading the hash) — both just
  // change this same value, so useDetailScrollRestore treats them the same
  // way and a test against one covers the other.
  const detailScrollId = isMobile && selected ? selectedId : null;
  const { saveScroll } = useDetailScrollRestore(detailScrollId);

  // BUG-03: merely opening a commission must not mark its messages read.
  // Each customer message is marked individually, only once it scrolls
  // into view. An order notice (no customer message) is marked from the
  // summary or decision tab, after that surface is actually shown.
  const filtered = useMemo(
    () =>
      commissions
        .filter((item) => stageFilter === "all" || item.stage === stageFilter)
        .filter((item) =>
          `${item.customerName} ${item.concept} ${item.id}`.includes(
            query.trim(),
          ),
        ),
    [commissions, query, stageFilter],
  );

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
      [...commissionStageOrder, "declined" as const].filter((stage) =>
        commissions.some((item) => item.stage === stage),
      ),
    [commissions],
  );

  return (
    <section
      className={`paper-panel data-view commission-view${selected ? " has-detail" : ""}`}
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
      <div className="toolbar">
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
        <Button
          variant="ghost"
          size="sm"
          className={stageFilter === "all" ? "active" : ""}
          aria-pressed={stageFilter === "all"}
          onClick={() => setStageFilter("all")}
        >
          همه
        </Button>
        {stagesWithData.map((stage) => (
          <Button
            key={stage}
            variant="ghost"
            size="sm"
            className={stageFilter === stage ? "active" : ""}
            aria-pressed={stageFilter === stage}
            onClick={() => setStageFilter(stage)}
          >
            {commissionStageLabels[stage]}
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
        <p className="admin-loading">در حال بارگذاری سفارش‌های اختصاصی…</p>
      ) : (
        <div className="commission-layout">
          <div className="commission-list">
            {filtered.length ? (
              filtered.map((item) => {
                const meter = commissionMeter(item);
                const payload = readPayload(item.payload);
                return (
                  <Button
                    key={item.id}
                    variant="ghost"
                    fullWidth
                    className={`commission-card${item.id === selectedId ? " active" : ""}`}
                    onClick={() => selectCommission(item.id)}
                  >
                    <header>
                      <span className={`status-badge ${statusTone(item)}`}>
                        {item.nextActor === "artist" &&
                        item.stage !== "declined"
                          ? "نیاز به بررسی"
                          : commissionStageLabels[item.stage]}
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
                        <CircleDollarSign /> {payload.brief.budget}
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
                );
              })
            ) : (
              <p className="commission-empty">
                {commissions.length
                  ? "سفارشی با این جست‌وجو پیدا نشد."
                  : "هنوز سفارش اختصاصی‌ای ارسال نشده است."}
              </p>
            )}
          </div>
          {selected ? (
            <CommissionDetail
              key={selected.id}
              commission={selected}
              mobile={isMobile}
              canWrite={canWrite}
              canAssign={canAssign}
              canReviewFinance={canReviewFinance}
              noticeFocus={focus?.id === selected.id ? focus : null}
              onDecide={onDecide}
              onMessage={onMessage}
              onClose={closeDetail}
              onLoadArtists={onLoadArtists}
              onAssignArtist={onAssignArtist}
              onLoadPaymentEvidence={onLoadPaymentEvidence}
              onReviewPaymentEvidence={onReviewPaymentEvidence}
              onNegotiation={onNegotiation}
            />
          ) : !isMobile ? (
            // On mobile the list is the whole screen when nothing is
            // selected — an empty placeholder panel would just be dead
            // space under it, so it only renders on desktop's two-column
            // layout, where it fills the second column.
            <div className="commission-empty-detail">
              یک سفارش را از فهرست انتخاب کنید.
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function commissionMeter(commission: AdminCommission) {
  if (commission.stage === "declined") {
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

function CommissionDetail({
  commission,
  mobile,
  canWrite,
  canAssign,
  canReviewFinance,
  noticeFocus,
  onDecide,
  onMessage,
  onClose,
  onLoadArtists,
  onAssignArtist,
  onLoadPaymentEvidence,
  onReviewPaymentEvidence,
  onNegotiation,
}: {
  commission: AdminCommission;
  mobile: boolean;
  canWrite: boolean;
  canAssign: boolean;
  canReviewFinance: boolean;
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
  onNegotiation: Parameters<typeof AdminCommissions>[0]["onNegotiation"];
}) {
  const open =
    commission.stage === "design_submitted" ||
    (commission.stage === "feasibility" && commission.nextActor === "artist");
  const [tab, setTab] = useState<CommissionDetailTabId>(() =>
    noticeFocus?.tab === "messages"
      ? "messages"
      : defaultCommissionDetailTab(commission),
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
  const payload = readPayload(commission.payload);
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
    canWrite,
  });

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
              <dd>{brief?.dimensions || "ثبت نشده"}</dd>
            </div>
            <div>
              <dt>
                <CircleDollarSign /> بودجه
              </dt>
              <dd>{brief?.budget || "ثبت نشده"}</dd>
            </div>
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

      {tab === "payments" && canReviewFinance ? (
        <CommissionPaymentReview
          commission={commission}
          onLoad={onLoadPaymentEvidence}
          onReview={onReviewPaymentEvidence}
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
          key={commission.id}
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
        let fields: Record<string, unknown>;
        try {
          fields = JSON.parse(String(form.get("fields") ?? "{}")) as Record<
            string,
            unknown
          >;
        } catch {
          throw new Error("مشخصات باید JSON معتبر باشد.");
        }
        command = { type: "submit_specification", fields };
      } else {
        const validUntil = Date.parse(String(form.get("validUntil") ?? ""));
        command = {
          type: "submit_quote",
          specificationRevision: Number(form.get("specificationRevision")),
          artworkAmount: Number(form.get("artworkAmount")),
          depositAmount: Number(form.get("depositAmount")),
          shippingAmount:
            String(form.get("shippingAmount") ?? "").trim() === ""
              ? null
              : Number(form.get("shippingAmount")),
          shippingTerms: String(form.get("shippingTerms") ?? "").trim() || null,
          productionDays: Number(form.get("productionDays")),
          deliveryWindow: String(form.get("deliveryWindow") ?? ""),
          validUntil,
          explanation:
            String(form.get("explanation") ?? "").trim() || undefined,
        };
      }
      await onSubmit(command, crypto.randomUUID());
      setSuccess("نسخه جدید با موفقیت ثبت شد.");
    } catch (reason) {
      setError(
        (reason as Error).message || "ثبت نسخه ناموفق بود. دوباره تلاش کنید.",
      );
    } finally {
      setBusy(false);
    }
  };
  const canSubmitSpec = commission.lifecycle?.phase === "review";
  const canSubmitQuote =
    ["review", "quote"].includes(commission.lifecycle?.phase ?? "") &&
    Boolean(commission.lifecycle?.acceptedSpecificationRevision);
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
            {latestSpecification.status}
          </h4>
          <pre dir="auto">
            {JSON.stringify(latestSpecification.fields, null, 2)}
          </pre>
        </article>
      ) : (
        <p className="commission-empty-detail inline">
          هنوز مشخصاتی ارسال نشده است.
        </p>
      )}
      {payload.specifications?.slice(0, -1).map((item) => (
        <p key={`spec-${item.revision}`}>
          مشخصات نسخه {item.revision} · {item.status}
        </p>
      ))}
      {canSubmitSpec ? (
        <form
          className="commission-agreement-form"
          onSubmit={(event) => void submit(event, "specification")}
        >
          <label htmlFor="agreement-fields">مشخصات ساخت (JSON)</label>
          <textarea
            id="agreement-fields"
            name="fields"
            defaultValue={JSON.stringify(
              {
                category: "",
                concept: commission.concept,
                dimensions: "",
                material: commission.material,
                colors: [],
                finish: "",
                intendedUse: commission.intendedUse,
                quantity: 1,
                specialRequirements: "",
                limitations: "",
              },
              null,
              2,
            )}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? "در حال ثبت…" : "ارسال مشخصات برای مشتری"}
          </Button>
        </form>
      ) : null}
      {latestQuote ? (
        <article className="commission-agreement-card">
          <h4>
            پیشنهاد نسخه {latestQuote.revision} · {latestQuote.status}
          </h4>
          <p>
            مبلغ کل: {toman.format(latestQuote.totalAmount)} ریال · بیعانه:{" "}
            {toman.format(latestQuote.depositAmount)} ریال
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
          پیشنهاد نسخه {item.revision} · {item.status}
        </p>
      ))}
      {canSubmitQuote ? (
        <form
          className="commission-agreement-form"
          onSubmit={(event) => void submit(event, "quote")}
        >
          <input
            type="hidden"
            name="specificationRevision"
            value={commission.lifecycle?.acceptedSpecificationRevision ?? 0}
          />
          <label htmlFor="quote-artwork">قیمت اثر (ریال)</label>
          <input
            id="quote-artwork"
            name="artworkAmount"
            type="number"
            min="1"
            step="1"
            required
          />
          <label htmlFor="quote-deposit">بیعانه (ریال)</label>
          <input
            id="quote-deposit"
            name="depositAmount"
            type="number"
            min="1"
            step="1"
            required
          />
          <label htmlFor="quote-shipping">
            هزینه ارسال (ریال؛ خالی برای شرایط توافق‌شده)
          </label>
          <input
            id="quote-shipping"
            name="shippingAmount"
            type="number"
            min="0"
            step="1"
          />
          <label htmlFor="quote-shipping-terms">شرایط ارسال</label>
          <input id="quote-shipping-terms" name="shippingTerms" />
          <label htmlFor="quote-days">مدت ساخت (روز)</label>
          <input
            id="quote-days"
            name="productionDays"
            type="number"
            min="1"
            step="1"
            required
          />
          <label htmlFor="quote-window">بازه تحویل</label>
          <input id="quote-window" name="deliveryWindow" required />
          <label htmlFor="quote-expiry">اعتبار تا</label>
          <input
            id="quote-expiry"
            name="validUntil"
            type="datetime-local"
            required
          />
          <label htmlFor="quote-explanation">توضیحات و شرایط</label>
          <textarea id="quote-explanation" name="explanation" />
          <Button type="submit" disabled={busy}>
            {busy ? "در حال ثبت…" : "ارسال پیشنهاد"}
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
          <select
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
          </select>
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
          <input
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
}: {
  commission: AdminCommission;
  onLoad: (id: string) => Promise<AdminCommissionPaymentEvidence[]>;
  onReview: (input: {
    id: string;
    evidenceId: string;
    decision: "approve" | "reject";
    reason?: { fa: string; en: string };
  }) => Promise<unknown>;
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

  const refresh = async () => {
    setLoading(true);
    setError("");
    try {
      setEvidence(await onLoad(commission.id));
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "دریافت رسیدها ناموفق بود.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    void onLoad(commission.id)
      .then((items) => {
        if (active) setEvidence(items);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "دریافت رسیدها ناموفق بود.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [commission.id, onLoad]);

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
          <p>نسخه پیشنهاد: {toman.format(item.quoteRevision)}</p>
          <p>تاریخ ثبت: {paymentDate(item.submittedAt)}</p>
          {item.receiptImage ? (
            <a
              className="commission-receipt-image"
              href={item.receiptImage}
              target="_blank"
              rel="noreferrer"
            >
              <img
                src={item.receiptImage}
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
              <textarea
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
  const currentIndex = commissionStageOrder.indexOf(commission.stage);
  const audit = [...(payload.audit ?? [])].sort((a, b) => b.at - a.at);

  return (
    <div className="commission-history">
      <div className="commission-history-stages">
        {commissionStageOrder.map((stage, index) => {
          const status =
            commission.stage === "declined"
              ? "done"
              : index < currentIndex
                ? "done"
                : index === currentIndex
                  ? "current"
                  : "pending";
          return (
            <div key={stage} className={`commission-history-stage ${status}`}>
              <span className="commission-history-stage-marker">
                {status === "done" ? <Check /> : index + 1}
              </span>
              <span>{commissionStageLabels[stage]}</span>
            </div>
          );
        })}
        {commission.stage === "declined" && (
          <div className="commission-history-stage done declined">
            <span className="commission-history-stage-marker">
              <Check />
            </span>
            <span>{commissionStageLabels.declined}</span>
          </div>
        )}
      </div>

      <p className="commission-note commission-next-action">
        {nextActionText(commission, open)}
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
  const isCustomerMessage = item.author !== "artist";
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
      <b>{item.author === "artist" ? "کارگاه" : customerName}</b>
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
  const [message, setMessage] = useState("");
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

  return (
    <div className="commission-messages-pane">
      <ol className="contact-message-thread commission-thread" dir="rtl">
        {commission.messages.length ? (
          commission.messages.map((item) => (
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
              هنوز پیامی رد و بدل نشده. تصمیم یا پیام شما برای مشتری در مسیر
              ساخت ظاهر می‌شود.
            </p>
          </li>
        )}
      </ol>
      <div className="commission-message">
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
              <button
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
              </button>
            </span>
          ))}
          <label>
            افزودن تصویر، صدا یا فایل
            <input
              type="file"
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
          </label>
          <button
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
          </button>
          {recording ? (
            <>
              <span role="timer">
                {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:
                {String(recordingSeconds % 60).padStart(2, "0")}
              </span>
              <button
                type="button"
                onClick={() => {
                  mediaRecorder.current?.stop();
                  setRecording(false);
                }}
              >
                پایان ضبط
              </button>
            </>
          ) : null}
          {uploadProgress !== null ? (
            <span role="status">
              بارگذاری {uploadProgress}%{" "}
              <button
                type="button"
                onClick={() => abortUpload.current?.abort()}
              >
                لغو
              </button>
            </span>
          ) : null}
          {recordingError ? <p role="alert">{recordingError}</p> : null}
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
        "طرح برای مشتری تأیید می‌شود و سفارش وارد مرحله‌ی پیشنهاد قیمت خواهد شد.",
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
          <label
            key={option.value}
            className={`commission-decision-card${decision === option.value ? " active" : ""}`}
          >
            <input
              type="radio"
              name="decision"
              value={option.value}
              checked={decision === option.value}
              onChange={() => setDecision(option.value)}
            />
            <strong>{option.label}</strong>
            <span>{option.note}</span>
          </label>
        ))}
      </div>
      {decision === "request_change" ? (
        <>
          <label htmlFor="what">چه چیزی عوض می‌شود</label>
          <textarea
            id="what"
            value={what}
            onChange={(event) => setWhat(event.target.value)}
          />
          <label htmlFor="why">چرا لازم است</label>
          <textarea
            id="why"
            value={why}
            onChange={(event) => setWhy(event.target.value)}
          />
          <label htmlFor="price">اثر بر قیمت</label>
          <input
            id="price"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          <label htmlFor="time">اثر بر زمان</label>
          <input
            id="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </>
      ) : null}
      {decision === "offer_alternative" ? (
        <>
          <label htmlFor="alternative">بدیل</label>
          <textarea
            id="alternative"
            value={alternative}
            onChange={(event) => setAlternative(event.target.value)}
          />
        </>
      ) : null}
      {decision === "decline" ? (
        <>
          <label htmlFor="reason">دلیل رد</label>
          <textarea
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
