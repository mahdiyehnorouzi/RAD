import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  commissionsHashRedirect,
  initialDashboardSection,
  isHelpPath,
  isMessagesPath,
  isReviewsPath,
  isShapePath,
  planHistoryNavigation,
  planSectionSelect,
  sectionDataTarget,
  sectionForCommittedPath,
  settleStudioPath,
  staffGate,
  startHelpLink,
  startMessagesLink,
  startReviewsLink,
  startSectionSelect,
  startShapeLink,
  studioHistoryHref,
  withOrderFocus,
  type PendingNavigation,
  type StudioAuth,
  type StudioView,
} from "./staff-navigation";

test("a commissions hash on / redirects to the commissions route", () => {
  assert.equal(
    commissionsHashRedirect("/", "#commissions/c1"),
    "/commissions#commissions/c1",
  );
  assert.equal(commissionsHashRedirect("/orders", "#commissions/c1"), null);
});

test("reviews is a path, and a commissions hash still opens that section on /", () => {
  assert.equal(isReviewsPath("/reviews"), true);
  assert.equal(isReviewsPath("/reviews/"), true);
  assert.equal(isReviewsPath("/"), false);
  assert.equal(isReviewsPath("/reset-password"), false);

  assert.equal(initialDashboardSection(""), "overview");
  assert.equal(initialDashboardSection("#commissions/c1"), "commissions");
  assert.equal(initialDashboardSection("#reviews"), "overview");
});

test("direct /reviews loads reviews and does not let a stale hash replace it", () => {
  assert.equal(sectionDataTarget("/reviews", "overview"), "reviews");
  assert.equal(sectionDataTarget("/reviews", "commissions"), "reviews");
  assert.equal(sectionDataTarget("/", "overview"), "overview");
  assert.equal(sectionDataTarget("/", "orders"), "orders");
  assert.equal(
    sectionDataTarget("/", initialDashboardSection("#commissions/c1")),
    "commissions",
  );
});

test("the studio shell owns the one workspace hook for /, /reviews, /help, and /messages", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const read = (relative: string) => readFileSync(join(root, relative), "utf8");
  const calls = (source: string) =>
    source.match(/useAdminWorkspace\(/g)?.length ?? 0;
  assert.equal(calls(read("components/admin-shell.tsx")), 1);
  assert.equal(calls(read("components/admin-dashboard.tsx")), 0);
  assert.equal(calls(read("features/reviews/reviews-page.tsx")), 0);
  assert.equal(calls(read("features/help/help-page.tsx")), 0);
  assert.equal(calls(read("features/messages/messages-page.tsx")), 0);
  assert.match(read("components/admin-shell.tsx"), /studioNavHref\(id\)/);
  const shell = read("components/admin-shell.tsx");
  assert.match(shell, /aria-expanded=\{noticesOpen\}/);
  assert.match(shell, /className="admin-notice-panel"/);
  assert.match(shell, /go\("messages"\)/);
  assert.match(read("app/(studio)/reviews/page.tsx"), /ReviewsPage/);
  assert.match(read("app/(studio)/help/page.tsx"), /HelpPage/);
  assert.match(read("app/(studio)/messages/page.tsx"), /MessagesPage/);
  for (const route of [
    "orders",
    "damage",
    "commissions",
    "attributes",
    "users",
    "members",
    "account",
  ]) {
    assert.match(read(`app/(studio)/${route}/page.tsx`), /Page/);
  }
  assert.match(
    read("features/overview/overview-page.tsx"),
    /function Overview/,
  );
  assert.match(
    read("features/orders/orders-page.tsx"),
    /workspace\.approvePayment/,
  );
  assert.doesNotMatch(read("components/admin-dashboard.tsx"), /AdminReviews/);
  assert.doesNotMatch(
    read("components/admin-dashboard.tsx"),
    /AdminHelpQuestions/,
  );
  assert.doesNotMatch(read("components/admin-dashboard.tsx"), /AdminMessages/);
  assert.doesNotMatch(
    read("features/messages/messages-page.tsx"),
    /loadSection\(/,
  );
  assert.match(
    read("features/messages/messages-page.tsx"),
    /workspace\.can\("order\.write"\)/,
  );
});

test("explicit section choices replace memory, and history back restores it", () => {
  const overview: StudioView = { pathname: "/", section: "overview" };
  const toReviews = planSectionSelect(overview, "reviews");
  assert.deepEqual(toReviews, {
    view: { pathname: "/reviews", section: "overview" },
    load: "reviews",
  });

  const orders: StudioView = { pathname: "/", section: "orders" };
  const ordersToReviews = planSectionSelect(orders, "reviews");
  assert.equal(ordersToReviews.view.section, "orders");
  assert.equal(ordersToReviews.load, "reviews");
  const backToOrders = planHistoryNavigation(ordersToReviews.view, "/");
  assert.deepEqual(backToOrders, {
    view: { pathname: "/", section: "orders" },
    load: "orders",
  });
  const forwardToReviews = planHistoryNavigation(backToOrders.view, "/reviews");
  assert.deepEqual(forwardToReviews, {
    view: { pathname: "/reviews", section: "orders" },
    load: "reviews",
  });

  const chooseOverview = planSectionSelect(ordersToReviews.view, "overview");
  assert.deepEqual(chooseOverview.view, { pathname: "/", section: "overview" });
  assert.equal(chooseOverview.load, "overview");
  const chooseOrders = planSectionSelect(ordersToReviews.view, "orders");
  assert.deepEqual(chooseOrders.view, {
    pathname: "/orders",
    section: "orders",
  });
  assert.equal(chooseOrders.load, "orders");
  const chooseMessages = planSectionSelect(ordersToReviews.view, "messages");
  assert.deepEqual(chooseMessages.view, {
    pathname: "/messages",
    section: "orders",
  });
  assert.equal(chooseMessages.load, "messages");

  assert.equal(planSectionSelect(overview, "overview").load, null);
  assert.equal(planSectionSelect(toReviews.view, "reviews").load, null);
  assert.equal(planHistoryNavigation(toReviews.view, "/reviews").load, null);
});

test("a commissions hash is read on mount and does not retarget the shell later", () => {
  assert.equal(initialDashboardSection("#commissions/RAD-M-1"), "commissions");
  assert.equal(initialDashboardSection("#commissions/"), "commissions");
  const mounted: StudioView = { pathname: "/", section: "commissions" };
  const toReviews = planSectionSelect(mounted, "reviews");
  const back = planHistoryNavigation(toReviews.view, "/");
  assert.equal(back.view.section, "commissions");
  assert.equal(back.load, "commissions");

  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const shell = readFileSync(join(root, "components/admin-shell.tsx"), "utf8");
  const commissions = readFileSync(
    join(root, "components/admin-commissions.tsx"),
    "utf8",
  );
  assert.doesNotMatch(shell, /hashchange/);
  assert.match(shell, /initialDashboardSection\(/);
  assert.match(commissions, /window\.addEventListener\("popstate"/);
  assert.match(commissions, /#commissions\//);
  assert.match(commissions, /window\.history\.pushState/);
});

test("reviews wiring keeps permission, mutation, failure, and success copy", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const page = readFileSync(
    join(root, "features/reviews/reviews-page.tsx"),
    "utf8",
  );
  const panel = readFileSync(
    join(root, "features/reviews/admin-reviews.tsx"),
    "utf8",
  );
  assert.match(page, /workspace\.can\("content\.write"\)/);
  assert.match(page, /workspace\.setReviewHidden\(id, hidden\)/);
  assert.match(page, /workspace\.deleteReview\(id\)/);
  assert.match(page, /نظر از فروشگاه پنهان شد/);
  assert.match(page, /نظر دوباره در فروشگاه دیده می‌شود/);
  assert.match(page, /نظر حذف شد/);
  assert.match(panel, /تغییر نمایش نظر ناموفق بود/);
  assert.match(panel, /await onDelete\(deleteTarget\.id\)/);
  assert.match(panel, /حذف نظر /);
});

test("the shell gates session restore and logs out through the one workspace", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const shell = readFileSync(join(root, "components/admin-shell.tsx"), "utf8");
  assert.match(shell, /staffGate\(/);
  assert.match(shell, /workspace\.retryAuth\(\)/);
  assert.match(shell, /workspace\.logout\(\)/);
  assert.match(shell, /startSectionSelect\(/);
  assert.match(
    shell,
    /startStudioRoute\(visible, route, pendingNav\.current\)/,
  );
  assert.match(
    shell,
    /if \(action\.replace\) router\.replace\(action\.replace\)/,
  );
  assert.match(shell, /settleStudioPath\(/);
  assert.match(shell, /withOrderFocus\(action\.pending, orderId\)/);
  assert.match(shell, /setHandedOrderId\(null\)/);
  assert.match(
    readFileSync(join(root, "features/orders/orders-page.tsx"), "utf8"),
    /handedOrderId/,
  );
  assert.match(shell, /addEventListener\("popstate"/);
  assert.equal(shell.match(/useAdminWorkspace\(/g)?.length ?? 0, 1);
});

type RaceShell = {
  auth: StudioAuth;
  pathname: string;
  section: StudioView["section"];
  /** Section a click handler can read before the next render. */
  sectionNow: StudioView["section"];
  /** Pathname and section from the last render. A second click in the same turn still sees these. */
  renderedPath: string;
  renderedSection: StudioView["section"];
  seen: string | null;
  skip: StudioView["section"] | null;
  pending: PendingNavigation | null;
  inFlight: string | null;
  loaded: StudioView["section"][];
  /** Every fetch request, including a repeat of a section already loaded. */
  loads: StudioView["section"][];
  /** Order id delivered when the navigation that carried it commits. */
  focus: string | null;
};

function remember(shell: RaceShell, load: StudioView["section"] | null) {
  if (!load) return;
  shell.loads.push(load);
  if (!shell.loaded.includes(load)) shell.loaded.push(load);
}

function paint(shell: RaceShell) {
  const committed = sectionForCommittedPath(
    shell.pathname,
    shell.section,
    shell.pending,
  );
  shell.section = committed;
  shell.sectionNow = committed;
  shell.renderedPath = shell.pathname;
  shell.renderedSection = committed;
}

function settle(shell: RaceShell) {
  const settled = settleStudioPath({
    auth: shell.auth,
    pathname: shell.pathname,
    section: shell.section,
    seen: shell.seen,
    skip: shell.skip,
    pending: shell.pending,
  });
  shell.seen = settled.seen;
  shell.skip = settled.skip;
  shell.pending = settled.pending;
  shell.section = settled.section;
  shell.sectionNow = settled.section;
  shell.focus = settled.focusOrderId;
  remember(shell, settled.load);
}

function boot(pathname: string, section: StudioView["section"]): RaceShell {
  const shell: RaceShell = {
    auth: "initializing",
    pathname,
    section,
    sectionNow: section,
    renderedPath: pathname,
    renderedSection: section,
    seen: null,
    skip: null,
    pending: null,
    inFlight: null,
    loaded: [],
    loads: [],
    focus: null,
  };
  settle(shell);
  shell.auth = "authenticated";
  settle(shell);
  return shell;
}

function select(shell: RaceShell, next: StudioView["section"]) {
  const action = startSectionSelect(
    { pathname: shell.renderedPath, section: shell.renderedSection },
    shell.pending,
    next,
  );
  shell.pending = action.pending;
  shell.skip = action.skip;
  shell.section = action.section;
  shell.sectionNow = action.section;
  remember(shell, action.load);
  if (action.push) shell.inFlight = action.push;
  else if (action.replace) shell.inFlight = action.replace;
}

function openReviews(shell: RaceShell) {
  const action = startReviewsLink(
    { pathname: shell.renderedPath, section: shell.sectionNow },
    shell.pending,
  );
  shell.pending = action.pending;
  shell.skip = action.skip;
  shell.inFlight = action.replace ?? "/reviews";
}

function openHelp(shell: RaceShell) {
  const action = startHelpLink(
    { pathname: shell.renderedPath, section: shell.sectionNow },
    shell.pending,
  );
  shell.pending = action.pending;
  shell.skip = action.skip;
  shell.inFlight = action.replace ?? "/help";
}

function openMessages(shell: RaceShell) {
  const action = startMessagesLink(
    { pathname: shell.renderedPath, section: shell.sectionNow },
    shell.pending,
  );
  shell.pending = action.pending;
  shell.skip = action.skip;
  shell.inFlight = action.replace ?? "/messages";
}

function openShape(shell: RaceShell) {
  const action = startShapeLink(
    { pathname: shell.renderedPath, section: shell.sectionNow },
    shell.pending,
  );
  shell.pending = action.pending;
  shell.skip = action.skip;
  shell.inFlight = action.replace ?? "/shape";
}

function commit(shell: RaceShell) {
  if (!shell.inFlight || shell.inFlight === shell.pathname) {
    shell.inFlight = null;
    return;
  }
  arrive(shell, shell.inFlight);
  shell.inFlight = null;
}

/** An older navigation can still commit after a newer click replaced it. */
function arrive(shell: RaceShell, pathname: string) {
  shell.pathname = pathname;
  paint(shell);
  settle(shell);
}

function pop(shell: RaceShell, pathname: string) {
  shell.inFlight = null;
  shell.pending = null;
  shell.skip = null;
  shell.pathname = pathname;
  paint(shell);
  settle(shell);
}

function setAuth(shell: RaceShell, auth: StudioAuth) {
  shell.auth = auth;
  if (auth === "unauthenticated") {
    shell.loaded = [];
    shell.loads = [];
  }
  settle(shell);
}

function visible(shell: RaceShell) {
  return sectionDataTarget(shell.pathname, shell.section);
}

function openOrderFromMessages(shell: RaceShell, orderId: string) {
  select(shell, "orders");
  shell.pending = withOrderFocus(shell.pending, orderId);
}

function consumeFocus(shell: RaceShell) {
  if (visible(shell) !== "orders") return null;
  const id = shell.focus;
  shell.focus = null;
  return id;
}

test("navigation races still load the section that remains on screen", () => {
  const rapid = boot("/", "overview");
  openReviews(rapid);
  paint(rapid);
  select(rapid, "orders");
  paint(rapid);
  openReviews(rapid);
  commit(rapid);
  assert.equal(rapid.pathname, "/reviews");
  assert.equal(rapid.section, "overview");
  assert.ok(rapid.loaded.includes("reviews"));

  const burst = boot("/reviews", "overview");
  select(burst, "orders");
  select(burst, "messages");
  commit(burst);
  assert.equal(burst.pathname, "/messages");
  assert.equal(burst.section, "overview");
  assert.equal(visible(burst), "messages");
  assert.ok(burst.loaded.includes("messages"));

  const cancelled = boot("/reviews", "overview");
  select(cancelled, "orders");
  pop(cancelled, "/");
  assert.equal(cancelled.pathname, "/");
  assert.equal(cancelled.section, "overview");
  assert.equal(visible(cancelled), "overview");
  assert.ok(cancelled.loaded.includes("overview"));

  const signedOut = boot("/reviews", "overview");
  select(signedOut, "orders");
  setAuth(signedOut, "unauthenticated");
  commit(signedOut);
  setAuth(signedOut, "authenticated");
  assert.equal(visible(signedOut), "orders");
  assert.ok(signedOut.loaded.includes("orders"));

  const restored = settleStudioPath({
    auth: "authenticated",
    pathname: "/",
    section: "orders",
    seen: "/reviews",
    skip: null,
    pending: null,
  });
  assert.equal(restored.load, "orders");

  const reloaded = boot("/reviews", "overview");
  select(reloaded, "overview");
  commit(reloaded);
  assert.equal(reloaded.pathname, "/");
  assert.equal(reloaded.section, "overview");
  assert.ok(reloaded.loaded.includes("overview"));

  const hashed = boot("/", "commissions");
  assert.ok(hashed.loaded.includes("commissions"));
  openReviews(hashed);
  commit(hashed);
  pop(hashed, "/");
  assert.equal(hashed.section, "commissions");
  assert.ok(hashed.loaded.includes("commissions"));
  const leaveHash = startSectionSelect(
    { pathname: "/", section: "commissions" },
    null,
    "overview",
  );
  assert.equal(leaveHash.push, null);
  assert.equal(leaveHash.replace, null);
  assert.equal(
    studioHistoryHref("/", "#commissions/RAD-M-1"),
    "/#commissions/RAD-M-1",
  );
  assert.equal(
    studioHistoryHref("/reviews", "#commissions/RAD-M-1"),
    "/reviews",
  );
});

test("help keeps the dashboard section and moves between /, /reviews, and /help", () => {
  assert.equal(isHelpPath("/help"), true);
  assert.equal(isHelpPath("/help/"), true);
  assert.equal(isHelpPath("/"), false);
  assert.equal(isHelpPath("/reviews"), false);
  assert.equal(sectionDataTarget("/help", "overview"), "help");
  assert.equal(sectionDataTarget("/help", "commissions"), "help");
  assert.equal(initialDashboardSection("#help"), "overview");
  assert.equal(initialDashboardSection("#commissions/c1"), "commissions");

  const orders: StudioView = { pathname: "/", section: "orders" };
  const toHelp = planSectionSelect(orders, "help");
  assert.deepEqual(toHelp, {
    view: { pathname: "/help", section: "orders" },
    load: "help",
  });
  const toReviews = planSectionSelect(toHelp.view, "reviews");
  assert.deepEqual(toReviews, {
    view: { pathname: "/reviews", section: "orders" },
    load: "reviews",
  });
  const backToHelp = planHistoryNavigation(toReviews.view, "/help");
  assert.deepEqual(backToHelp, {
    view: { pathname: "/help", section: "orders" },
    load: "help",
  });
  const forwardToReviews = planHistoryNavigation(backToHelp.view, "/reviews");
  assert.equal(forwardToReviews.load, "reviews");
  const backToOrders = planHistoryNavigation(toHelp.view, "/");
  assert.deepEqual(backToOrders, {
    view: { pathname: "/", section: "orders" },
    load: "orders",
  });

  assert.equal(planSectionSelect(toHelp.view, "help").load, null);
  assert.equal(planHistoryNavigation(toHelp.view, "/help/").load, null);
  assert.equal(studioHistoryHref("/help", "#commissions/c1"), "/help");
  assert.equal(studioHistoryHref("/", "#commissions/c1"), "/#commissions/c1");

  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const page = readFileSync(join(root, "features/help/help-page.tsx"), "utf8");
  const panel = readFileSync(
    join(root, "features/help/admin-help-questions.tsx"),
    "utf8",
  );
  assert.match(page, /workspace\.can\("content\.write"\)/);
  assert.match(page, /workspace\.saveHelpQuestion\(input, id\)/);
  assert.match(page, /workspace\.deleteHelpQuestion\(id\)/);
  assert.match(page, /workspace\.reorderHelpQuestions\(ids\)/);
  assert.match(page, /workspace\.retryResource\("helpQuestions"\)/);
  assert.match(page, /سؤال تازه به صفحه‌ی راهنما اضافه شد/);
  assert.match(page, /سؤال ذخیره شد/);
  assert.match(page, /سؤال از صفحه‌ی راهنما حذف شد/);
  assert.match(panel, /storefrontUrl\("\/help"\)/);
  assert.match(panel, /content\.write|canWrite/);
  assert.doesNotMatch(page, /useAdminWorkspace\(/);
});

test("help navigation fetches once, and logout does not keep a stale skip", () => {
  const direct = boot("/help", "overview");
  assert.deepEqual(
    direct.loads.filter((section) => section === "help"),
    ["help"],
  );
  assert.equal(visible(direct), "help");
  assert.equal(direct.section, "overview");

  const fromHome = boot("/", "orders");
  openHelp(fromHome);
  commit(fromHome);
  assert.equal(fromHome.pathname, "/help");
  assert.equal(fromHome.section, "orders");
  assert.deepEqual(
    fromHome.loads.filter((section) => section === "help"),
    ["help"],
  );
  pop(fromHome, "/");
  assert.equal(fromHome.pathname, "/");
  assert.equal(fromHome.section, "orders");
  assert.equal(visible(fromHome), "orders");

  const fromReviews = boot("/reviews", "messages");
  openHelp(fromReviews);
  commit(fromReviews);
  assert.equal(fromReviews.pathname, "/help");
  assert.equal(fromReviews.section, "messages");
  pop(fromReviews, "/reviews");
  assert.equal(visible(fromReviews), "reviews");
  assert.equal(fromReviews.section, "messages");
  pop(fromReviews, "/help");
  assert.equal(visible(fromReviews), "help");

  const explicit = boot("/", "overview");
  const before = explicit.loads.length;
  select(explicit, "help");
  commit(explicit);
  assert.equal(explicit.pathname, "/help");
  assert.equal(explicit.loads.length - before, 1);
  assert.equal(explicit.loads.at(-1), "help");

  const signedOut = boot("/help", "overview");
  select(signedOut, "orders");
  setAuth(signedOut, "unauthenticated");
  assert.equal(signedOut.skip, null);
  assert.equal(signedOut.pending, null);
  commit(signedOut);
  setAuth(signedOut, "authenticated");
  assert.equal(visible(signedOut), "orders");
  assert.ok(signedOut.loads.includes("orders"));

  const hashed = boot("/", "commissions");
  openHelp(hashed);
  commit(hashed);
  pop(hashed, "/");
  assert.equal(hashed.section, "commissions");
  assert.equal(visible(hashed), "commissions");
});

function count(shell: RaceShell, section: StudioView["section"]) {
  return shell.loads.filter((loaded) => loaded === section).length;
}

test("pending help and reviews navigation cannot overwrite a newer choice", () => {
  const reviewsHelpReviews = boot("/", "orders");
  openReviews(reviewsHelpReviews);
  openHelp(reviewsHelpReviews);
  openReviews(reviewsHelpReviews);
  commit(reviewsHelpReviews);
  assert.equal(reviewsHelpReviews.pathname, "/reviews");
  assert.equal(reviewsHelpReviews.section, "orders");
  assert.equal(reviewsHelpReviews.pending, null);
  assert.equal(count(reviewsHelpReviews, "reviews"), 1);
  assert.equal(count(reviewsHelpReviews, "help"), 0);

  const helpReviewsHelp = boot("/", "messages");
  openHelp(helpReviewsHelp);
  openReviews(helpReviewsHelp);
  openHelp(helpReviewsHelp);
  commit(helpReviewsHelp);
  assert.equal(helpReviewsHelp.pathname, "/help");
  assert.equal(helpReviewsHelp.section, "messages");
  assert.equal(helpReviewsHelp.pending, null);
  assert.equal(count(helpReviewsHelp, "help"), 1);
  assert.equal(count(helpReviewsHelp, "reviews"), 0);

  // The rendered URL is still Reviews. Help is pending. Clicking Reviews
  // again must cancel that pending choice. If the older Help URL lands
  // first, it must not stay stuck behind a no-load Reviews pending.
  const cancelHelp = boot("/reviews", "orders");
  openHelp(cancelHelp);
  openReviews(cancelHelp);
  assert.equal(cancelHelp.pending, null);
  assert.equal(cancelHelp.inFlight, "/reviews");
  arrive(cancelHelp, "/help");
  assert.equal(cancelHelp.pending, null);
  assert.ok(cancelHelp.loads.includes("help"));
  commit(cancelHelp);
  assert.equal(cancelHelp.pathname, "/reviews");
  assert.equal(cancelHelp.section, "orders");
  assert.equal(visible(cancelHelp), "reviews");
  assert.equal(cancelHelp.pending, null);

  const cancelReviews = boot("/help", "orders");
  openReviews(cancelReviews);
  openHelp(cancelReviews);
  assert.equal(cancelReviews.pending, null);
  assert.equal(cancelReviews.inFlight, "/help");
  arrive(cancelReviews, "/reviews");
  assert.equal(cancelReviews.pending, null);
  assert.ok(cancelReviews.loads.includes("reviews"));
  commit(cancelReviews);
  assert.equal(cancelReviews.pathname, "/help");
  assert.equal(visible(cancelReviews), "help");
  assert.equal(cancelReviews.pending, null);

  const duringHelp = boot("/", "overview");
  openHelp(duringHelp);
  select(duringHelp, "orders");
  assert.equal(duringHelp.section, "overview");
  assert.equal(duringHelp.pending?.pathname, "/orders");
  assert.equal(duringHelp.inFlight, "/orders");
  arrive(duringHelp, "/help");
  commit(duringHelp);
  assert.equal(duringHelp.pathname, "/orders");
  assert.equal(duringHelp.section, "overview");
  assert.equal(visible(duringHelp), "orders");
  assert.equal(duringHelp.pending, null);

  const fromReviews = boot("/reviews", "overview");
  openHelp(fromReviews);
  select(fromReviews, "messages");
  assert.equal(fromReviews.pending?.pathname, "/messages");
  assert.equal(fromReviews.pending?.section, "overview");
  arrive(fromReviews, "/help");
  assert.equal(fromReviews.pending?.pathname, "/messages");
  assert.equal(count(fromReviews, "help"), 0);
  commit(fromReviews);
  assert.equal(fromReviews.pathname, "/messages");
  assert.equal(fromReviews.section, "overview");
  assert.equal(visible(fromReviews), "messages");

  const backSame = boot("/reviews", "orders");
  const beforeBack = backSame.loads.length;
  openHelp(backSame);
  backSame.inFlight = null;
  backSame.pending = null;
  backSame.skip = null;
  assert.equal(backSame.pathname, "/reviews");
  assert.equal(backSame.loads.length, beforeBack);
  assert.equal(count(backSame, "help"), 0);

  const back = boot("/help", "orders");
  openReviews(back);
  pop(back, "/");
  assert.equal(back.pending, null);
  assert.equal(back.skip, null);
  assert.equal(back.pathname, "/");
  assert.equal(back.section, "orders");
  assert.equal(visible(back), "orders");
  assert.equal(count(back, "reviews"), 0);

  const logout = boot("/reviews", "messages");
  openHelp(logout);
  setAuth(logout, "unauthenticated");
  assert.equal(logout.pending, null);
  assert.equal(logout.skip, null);
  commit(logout);
  assert.equal(logout.loads.length, 0);
  setAuth(logout, "authenticated");
  assert.equal(logout.pathname, "/help");
  assert.equal(visible(logout), "help");
  assert.ok(logout.loads.includes("help"));

  const refresh = boot("/help", "overview");
  assert.deepEqual(
    refresh.loads.filter((section) => section === "help"),
    ["help"],
  );
  select(refresh, "reviews");
  commit(refresh);
  assert.equal(refresh.pathname, "/reviews");
  assert.equal(refresh.section, "overview");
  assert.equal(count(refresh, "reviews"), 1);
  assert.equal(count(refresh, "help"), 1);
});

test("messages is a route, and one entry does not fetch it twice", () => {
  assert.equal(isMessagesPath("/messages"), true);
  assert.equal(isMessagesPath("/messages/"), true);
  assert.equal(isMessagesPath("/"), false);
  assert.equal(isMessagesPath("/help"), false);
  assert.equal(sectionDataTarget("/messages", "orders"), "messages");
  assert.equal(sectionDataTarget("/messages", "commissions"), "messages");
  assert.equal(initialDashboardSection("#messages"), "overview");
  assert.equal(initialDashboardSection("#commissions/c1"), "commissions");
  assert.equal(studioHistoryHref("/messages", "#commissions/c1"), "/messages");
  assert.equal(studioHistoryHref("/", "#commissions/c1"), "/#commissions/c1");

  const direct = boot("/messages", "overview");
  assert.deepEqual(
    direct.loads.filter((section) => section === "messages"),
    ["messages"],
  );
  assert.equal(direct.section, "overview");
  assert.equal(visible(direct), "messages");
  openMessages(direct);
  commit(direct);
  assert.equal(count(direct, "messages"), 1);

  const fromOrders = boot("/", "orders");
  openMessages(fromOrders);
  commit(fromOrders);
  assert.equal(fromOrders.pathname, "/messages");
  assert.equal(fromOrders.section, "orders");
  assert.equal(count(fromOrders, "messages"), 1);
  pop(fromOrders, "/");
  assert.equal(fromOrders.pathname, "/");
  assert.equal(fromOrders.section, "orders");
  assert.equal(visible(fromOrders), "orders");
  pop(fromOrders, "/messages");
  assert.equal(visible(fromOrders), "messages");
  assert.equal(fromOrders.section, "orders");

  const rapid = boot("/", "orders");
  openMessages(rapid);
  openHelp(rapid);
  openMessages(rapid);
  commit(rapid);
  assert.equal(rapid.pathname, "/messages");
  assert.equal(rapid.section, "orders");
  assert.equal(rapid.pending, null);
  assert.equal(count(rapid, "messages"), 1);
  assert.equal(count(rapid, "help"), 0);

  const cancelHelp = boot("/messages", "orders");
  openHelp(cancelHelp);
  openMessages(cancelHelp);
  assert.equal(cancelHelp.pending, null);
  assert.equal(cancelHelp.inFlight, "/messages");
  arrive(cancelHelp, "/help");
  assert.equal(cancelHelp.pending, null);
  assert.ok(cancelHelp.loads.includes("help"));
  commit(cancelHelp);
  assert.equal(cancelHelp.pathname, "/messages");
  assert.equal(visible(cancelHelp), "messages");
  assert.equal(cancelHelp.section, "orders");
  assert.equal(cancelHelp.pending, null);

  const logout = boot("/reviews", "orders");
  openMessages(logout);
  setAuth(logout, "unauthenticated");
  assert.equal(logout.pending, null);
  assert.equal(logout.skip, null);
  commit(logout);
  assert.equal(logout.loads.length, 0);
  setAuth(logout, "authenticated");
  assert.equal(logout.pathname, "/messages");
  assert.equal(visible(logout), "messages");
  assert.equal(count(logout, "messages"), 1);
});

test("an order handoff from messages is kept only for that navigation", () => {
  const done = boot("/messages", "overview");
  openOrderFromMessages(done, "ord-9");
  assert.equal(done.pending?.focusOrderId, "ord-9");
  assert.equal(done.focus, null);
  commit(done);
  assert.equal(done.pathname, "/orders");
  assert.equal(done.section, "overview");
  assert.equal(done.pending, null);
  assert.equal(consumeFocus(done), "ord-9");
  assert.equal(done.focus, null);
  select(done, "damage");
  select(done, "orders");
  assert.equal(done.section, "overview");
  assert.equal(done.focus, null);
  assert.equal(consumeFocus(done), null);

  const replaced = boot("/messages", "overview");
  openOrderFromMessages(replaced, "ord-9");
  select(replaced, "damage");
  assert.equal(replaced.pending?.pathname, "/damage");
  assert.equal(replaced.pending?.focusOrderId, undefined);
  commit(replaced);
  assert.equal(replaced.focus, null);
  select(replaced, "orders");
  assert.equal(replaced.focus, null);
  assert.equal(consumeFocus(replaced), null);

  const backed = boot("/messages", "overview");
  openOrderFromMessages(backed, "ord-9");
  pop(backed, "/messages");
  assert.equal(backed.pending, null);
  assert.equal(backed.focus, null);
  select(backed, "orders");
  commit(backed);
  assert.equal(backed.pathname, "/orders");
  assert.equal(backed.section, "overview");
  assert.equal(backed.focus, null);
  assert.equal(consumeFocus(backed), null);

  const signedOut = boot("/messages", "overview");
  openOrderFromMessages(signedOut, "ord-9");
  setAuth(signedOut, "unauthenticated");
  assert.equal(signedOut.pending, null);
  assert.equal(signedOut.focus, null);
  commit(signedOut);
  setAuth(signedOut, "authenticated");
  select(signedOut, "orders");
  commit(signedOut);
  assert.equal(signedOut.focus, null);
  assert.equal(consumeFocus(signedOut), null);

  const reset = boot("/messages", "overview");
  openOrderFromMessages(reset, "ord-9");
  setAuth(reset, "error");
  assert.equal(reset.pending, null);
  assert.equal(reset.focus, null);
});

test("shape is a route, and direct entry or refresh loads it once without a duplicate request", () => {
  assert.equal(isShapePath("/shape"), true);
  assert.equal(isShapePath("/shape/"), true);
  assert.equal(isShapePath("/"), false);
  assert.equal(isShapePath("/help"), false);
  assert.equal(sectionDataTarget("/shape", "orders"), "shape");
  assert.equal(sectionDataTarget("/shape", "commissions"), "shape");
  assert.equal(initialDashboardSection("#shape"), "overview");
  assert.equal(studioHistoryHref("/shape", "#commissions/c1"), "/shape");
  assert.equal(studioHistoryHref("/", "#commissions/c1"), "/#commissions/c1");

  // Direct entry: one request, no duplicate.
  const direct = boot("/shape", "overview");
  assert.deepEqual(
    direct.loads.filter((section) => section === "shape"),
    ["shape"],
  );
  assert.equal(direct.section, "overview");
  assert.equal(visible(direct), "shape");
});

test("shape keeps the dashboard section across back/forward and other independent routes", () => {
  const fromOrders = boot("/", "orders");
  openShape(fromOrders);
  commit(fromOrders);
  assert.equal(fromOrders.pathname, "/shape");
  assert.equal(fromOrders.section, "orders");
  assert.equal(count(fromOrders, "shape"), 1);
  pop(fromOrders, "/");
  assert.equal(fromOrders.pathname, "/");
  assert.equal(fromOrders.section, "orders");
  assert.equal(visible(fromOrders), "orders");
  pop(fromOrders, "/shape");
  assert.equal(visible(fromOrders), "shape");
  assert.equal(fromOrders.section, "orders");

  // Back/Forward between Shape and another independent route (Help).
  const shapeHelp = boot("/shape", "messages");
  openHelp(shapeHelp);
  commit(shapeHelp);
  assert.equal(shapeHelp.pathname, "/help");
  pop(shapeHelp, "/shape");
  assert.equal(visible(shapeHelp), "shape");
  assert.equal(shapeHelp.section, "messages");
  pop(shapeHelp, "/help");
  assert.equal(visible(shapeHelp), "help");
});

test("rapid Shape<->Help clicks settle on the last choice and fetch it only once", () => {
  const shapeThenHelp = boot("/", "orders");
  openShape(shapeThenHelp);
  openHelp(shapeThenHelp);
  openShape(shapeThenHelp);
  commit(shapeThenHelp);
  assert.equal(shapeThenHelp.pathname, "/shape");
  assert.equal(shapeThenHelp.section, "orders");
  assert.equal(shapeThenHelp.pending, null);
  assert.equal(count(shapeThenHelp, "shape"), 1);
  assert.equal(count(shapeThenHelp, "help"), 0);

  const helpThenShape = boot("/", "messages");
  openHelp(helpThenShape);
  openShape(helpThenShape);
  openHelp(helpThenShape);
  commit(helpThenShape);
  assert.equal(helpThenShape.pathname, "/help");
  assert.equal(helpThenShape.section, "messages");
  assert.equal(helpThenShape.pending, null);
  assert.equal(count(helpThenShape, "help"), 1);
  assert.equal(count(helpThenShape, "shape"), 0);

  // The rendered URL is already Help, but Shape has not committed yet.
  // A second click back to Help must cancel the pending Shape choice so an
  // older Shape arrival cannot land and get stuck.
  const cancelShape = boot("/help", "orders");
  openShape(cancelShape);
  openHelp(cancelShape);
  assert.equal(cancelShape.pending, null);
  assert.equal(cancelShape.inFlight, "/help");
  arrive(cancelShape, "/shape");
  assert.equal(cancelShape.pending, null);
  assert.ok(cancelShape.loads.includes("shape"));
  commit(cancelShape);
  assert.equal(cancelShape.pathname, "/help");
  assert.equal(visible(cancelShape), "help");
  assert.equal(cancelShape.section, "orders");
  assert.equal(cancelShape.pending, null);
});

test("a dashboard selection or Back/Forward supersedes a pending Shape navigation", () => {
  // An explicit dashboard choice (Orders) made while Shape is still
  // in flight must win, and the superseded Shape arrival must not reopen it.
  const supersededByDashboard = boot("/", "overview");
  openShape(supersededByDashboard);
  select(supersededByDashboard, "orders");
  // Orders is its own URL, so it replaces the in-flight Shape navigation.
  assert.equal(supersededByDashboard.pending?.pathname, "/orders");
  assert.equal(supersededByDashboard.pathname, "/");
  assert.equal(supersededByDashboard.section, "overview");
  // If the superseded Shape navigation still arrives, it must not reopen.
  arrive(supersededByDashboard, "/shape");
  commit(supersededByDashboard);
  // The visible section is never left unloaded by the superseded choice.
  assert.ok(supersededByDashboard.loaded.includes("orders"));

  // Back/Forward cancels an uncommitted Shape choice outright.
  const supersededByPop = boot("/", "overview");
  openShape(supersededByPop);
  pop(supersededByPop, "/");
  assert.equal(supersededByPop.pending, null);
  assert.equal(visible(supersededByPop), "overview");
  assert.ok(supersededByPop.loaded.includes("overview"));
});

test("logout or a failed session restore during a pending Shape navigation clears it cleanly", () => {
  const logout = boot("/reviews", "orders");
  openShape(logout);
  setAuth(logout, "unauthenticated");
  assert.equal(logout.pending, null);
  assert.equal(logout.skip, null);
  commit(logout);
  assert.equal(logout.loads.length, 0);
  setAuth(logout, "authenticated");
  assert.equal(logout.pathname, "/shape");
  assert.equal(visible(logout), "shape");
  assert.equal(count(logout, "shape"), 1);

  const failedRestore = boot("/", "overview");
  openShape(failedRestore);
  setAuth(failedRestore, "error");
  assert.equal(failedRestore.pending, null);
  assert.equal(failedRestore.skip, null);
});

test("navigating through Shape cannot resurrect a canceled order focus from Messages", () => {
  const shell = boot("/messages", "overview");
  openOrderFromMessages(shell, "ord-9");
  // Before that handoff commits, the admin instead follows Shape.
  openShape(shell);
  assert.equal(shell.pending?.focusOrderId, undefined);
  commit(shell);
  assert.equal(shell.pathname, "/shape");
  assert.equal(shell.focus, null);
  // Landing on Orders afterward must not reveal a focus the superseded
  // Messages handoff tried to carry.
  select(shell, "orders");
  commit(shell);
  assert.equal(shell.pathname, "/orders");
  assert.equal(shell.section, "overview");
  assert.equal(shell.focus, null);
  assert.equal(consumeFocus(shell), null);
});

test("session restore stays on the loading gate, and a failed restore is not the login screen", () => {
  assert.equal(staffGate("initializing", false), "loading");
  assert.equal(staffGate("error", true), "error");
  assert.equal(staffGate("unauthenticated", false), "login");
  assert.equal(staffGate("authenticated", false), "login");
  assert.equal(staffGate("authenticated", true), "app");
});
