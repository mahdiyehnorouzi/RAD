import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  commissionDetailTabs,
  defaultCommissionDetailTab,
  commissionNextAction,
  parseQuoteAmountToman,
} from "./commission-detail-tabs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("permitted Custom Order tabs always include summary, files, messages, and history", () => {
  const tabs = commissionDetailTabs({
    stage: "in_production",
    nextActor: "studio",
  });
  assert.deepEqual(
    tabs.map((tab) => tab.id),
    ["summary", "files", "messages", "history", "production"],
  );
  assert.deepEqual(
    tabs.map((tab) => tab.label),
    ["خلاصه", "فایل‌ها", "پیام‌ها", "تاریخچه مراحل", "تولید و ارسال"],
  );
});

test("the decision tab is added only for the existing review gate, not every stage", () => {
  assert.ok(
    commissionDetailTabs({
      stage: "design_submitted",
      nextActor: "artist",
    }).some((tab) => tab.id === "decision"),
  );
  assert.ok(
    commissionDetailTabs({
      stage: "feasibility",
      nextActor: "artist",
    }).some((tab) => tab.id === "decision"),
  );
  assert.ok(
    !commissionDetailTabs({
      stage: "feasibility",
      nextActor: "customer",
    }).some((tab) => tab.id === "decision"),
  );
  assert.equal(
    defaultCommissionDetailTab({
      stage: "design_submitted",
      nextActor: "artist",
    }),
    "decision",
  );
  assert.equal(
    defaultCommissionDetailTab({
      stage: "in_production",
      nextActor: "studio",
    }),
    "summary",
  );
});

test("assignment and receipt-review tabs follow their independent permissions", () => {
  const stage = { stage: "making", nextActor: "artist" };
  assert.deepEqual(
    commissionDetailTabs({ ...stage, canAssign: true }).map((tab) => tab.id),
    ["summary", "files", "messages", "history", "production", "assignment"],
  );
  assert.deepEqual(
    commissionDetailTabs({ ...stage, canReviewFinance: true }).map(
      (tab) => tab.id,
    ),
    ["summary", "files", "messages", "history", "production", "payments"],
  );
  assert.deepEqual(
    commissionDetailTabs({
      ...stage,
      canAssign: true,
      canReviewFinance: true,
    }).map((tab) => tab.id),
    [
      "summary",
      "files",
      "messages",
      "history",
      "production",
      "assignment",
      "payments",
    ],
  );
  assert.ok(
    commissionDetailTabs({ ...stage, canWrite: true }).some(
      (tab) => tab.id === "agreement",
    ),
    "agreement authoring is gated independently by commission.write",
  );
  assert.ok(
    !commissionDetailTabs({
      ...stage,
      canAssign: true,
      canReviewFinance: true,
    }).some((tab) => tab.id === "agreement"),
    "assignment and finance permissions do not reveal agreement authoring",
  );
  assert.deepEqual(
    commissionDetailTabs(stage).map((tab) => tab.id),
    ["summary", "files", "messages", "history", "production"],
  );
});

test("the detail view renders the tablist between StageMeter and the summary pane", () => {
  const source = readFileSync(
    join(root, "components/admin-commissions.tsx"),
    "utf8",
  );
  const detail = source.slice(source.indexOf("function CommissionDetail"));
  const stage = detail.indexOf("<StageMeter");
  const tabs = detail.indexOf('className="commission-tabs"');
  const summary = detail.indexOf('className="commission-summary"');
  assert.ok(stage > 0, "expected StageMeter in the detail view");
  assert.ok(tabs > stage, "tablist must come after StageMeter, not before it");
  assert.ok(
    summary > tabs,
    "summary facts must come after the tablist so they cannot replace it",
  );
  assert.match(detail, /role="tablist"/);
  assert.match(detail, /commissionDetailTabs\(/);
});

test("mobile CSS keeps the tab strip a real scrollport instead of clipping it on the page", () => {
  const css = readFileSync(join(root, "app/globals.css"), "utf8");
  assert.doesNotMatch(
    css,
    /\.commission-tabs[^{]*\{[^}]*display:\s*none/,
    "tabs must not be display:none",
  );
  assert.match(
    css,
    /\.commission-detail[\s\S]{0,280}overflow-x:\s*hidden/,
    "the fixed mobile detail pane must not become a horizontal scroller that hides the tab row",
  );
  assert.match(
    css,
    /\.commission-tabs[\s\S]{0,400}min-height:\s*44px/,
    "Safari collapses overflow-x flex rows without an explicit min-height",
  );
  assert.match(css, /\.commission-tabs[\s\S]{0,400}overflow-x:\s*auto/);
});

test("notification monitoring is a separate tab and does not replace the base tabs", () => {
  const without = commissionDetailTabs({
    stage: "in_production",
    nextActor: "studio",
    canWrite: true,
  }).map((tab) => tab.id);
  assert.equal(without.includes("notifications"), false);
  const withAccess = commissionDetailTabs({
    stage: "in_production",
    nextActor: "studio",
    canWrite: true,
    canReadNotifications: true,
  }).map((tab) => tab.id);
  assert.ok(withAccess.includes("notifications"));
  assert.deepEqual(withAccess.slice(0, 5), [
    "summary",
    "files",
    "messages",
    "history",
    "production",
  ]);
});

const lifecycle = {
  version: 1 as const,
  phase: "review" as const,
  assignedArtistId: "artist-1",
  specificationRevision: 0,
  acceptedSpecificationRevision: null,
  quoteRevision: 0,
  acceptedQuoteRevision: null,
  depositStatus: "pending" as const,
  balanceStatus: "pending" as const,
  shipmentStatus: "not_ready" as const,
  blocked: false,
  reconciliation: [],
  revision: 1,
};
const actionInput = {
  stage: "feasibility",
  nextActor: "artist",
  canWrite: true,
  lifecycle,
};
test("next action uses lifecycle and immutable version statuses", () => {
  assert.equal(commissionNextAction(actionInput).tab, "agreement");
  assert.equal(
    commissionNextAction({ ...actionInput, specificationStatus: "submitted" })
      .owner,
    "مشتری",
  );
  assert.equal(
    commissionNextAction({
      ...actionInput,
      specificationStatus: "changes_requested",
    }).tab,
    "agreement",
  );
  assert.equal(
    commissionNextAction({ ...actionInput, canWrite: false }).tab,
    undefined,
  );
  assert.equal(
    commissionNextAction({
      ...actionInput,
      lifecycle: {
        ...lifecycle,
        phase: "deposit",
        depositStatus: "under_review",
      },
      canReviewFinance: true,
    }).tab,
    "payments",
  );
  assert.equal(
    commissionNextAction({
      ...actionInput,
      lifecycle: {
        ...lifecycle,
        phase: "deposit",
        depositStatus: "under_review",
      },
    }).tab,
    undefined,
  );
  assert.equal(
    commissionNextAction({
      ...actionInput,
      lifecycle: { ...lifecycle, phase: "making" },
    }).tab,
    "production",
  );
  assert.equal(
    commissionNextAction({
      ...actionInput,
      lifecycle: { ...lifecycle, phase: "making", blocked: true },
    }).tab,
    undefined,
  );
  assert.equal(
    commissionNextAction({
      ...actionInput,
      lifecycle: { ...lifecycle, phase: "cancelled", blocked: true },
    }).owner,
    "—",
  );
});
test("admin custom-order forms do not render feature-local native controls or raw specification JSON", () => {
  const files = [
    "admin-commissions.tsx",
    "commission-production-panel.tsx",
    "commission-notification-panel.tsx",
  ];
  for (const file of files) {
    const source = readFileSync(join(root, "components", file), "utf8");
    assert.doesNotMatch(source, /<(input|textarea|button|select)\b/, file);
  }
  const source = readFileSync(
    join(root, "components/admin-commissions.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /مشخصات ساخت \(JSON\)|JSON\.stringify\(latestSpecification\.fields/,
  );
  assert.match(source, /<SpecificationFields/);
});

test("approved request without accepted specification still directs artist to quote", () => {
  const action = commissionNextAction({
    ...actionInput,
    lifecycle: { ...lifecycle, phase: "quote" },
  });
  assert.equal(action.tab, "agreement");
  assert.match(action.title, /پیشنهاد مالی/);
});
test("whole toman is converted to rial exactly once for the wire contract", () => {
  assert.equal(parseQuoteAmountToman("7000000"), 70000000);
  assert.equal(parseQuoteAmountToman("3500000"), 35000000);
  assert.equal(parseQuoteAmountToman("0"), 0);
  for (const raw of ["", "1.5", "-1", "9007199254740991", null])
    assert.throws(() => parseQuoteAmountToman(raw));
});
