"use client";
import { effectiveProductStatus } from "@rad/types";

import { Button } from "@rad/ui";
import {
  Archive,
  ChevronLeft,
  Inbox,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
} from "lucide-react";
import {
  useAdminChrome,
  type AdminWorkspace,
} from "../../components/admin-shell";
import {
  commissionStageLabels,
  productStatusLabel,
  type AdminProduct,
  type AdminSection,
} from "../../lib/admin-data";
import { StatusBadge } from "../../components/admin-list-chrome";
import { OverviewStats } from "../../components/admin-overview-stats";
import { briefExcerpt } from "../../lib/product-cover";
import { ProductThumb } from "../products/admin-products";

const number = new Intl.NumberFormat("fa-IR");
const date = (value: number) =>
  new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium" }).format(value);

function statusTone(
  product: Pick<AdminProduct, "status" | "reservedUntil">,
): "green" | "oxide" | "sand" | "muted" {
  const effective = effectiveProductStatus(product);
  if (effective === "available") return "green";
  if (effective === "reserved") return "sand";
  if (effective === "sold") return "oxide";
  return "muted";
}

const relativeUnits: [number, string][] = [
  [60, "لحظاتی پیش"],
  [3600, "دقیقه پیش"],
  [86400, "ساعت پیش"],
  [2592000, "روز پیش"],
];
function relativeTime(value: number) {
  const diff = Math.max(0, Math.floor((Date.now() - value) / 1000));
  if (diff < relativeUnits[0][0]) return relativeUnits[0][1];
  if (diff < relativeUnits[1][0])
    return `${number.format(Math.floor(diff / 60))} ${relativeUnits[1][1]}`;
  if (diff < relativeUnits[2][0])
    return `${number.format(Math.floor(diff / 3600))} ${relativeUnits[2][1]}`;
  if (diff < relativeUnits[3][0])
    return `${number.format(Math.floor(diff / 86400))} ${relativeUnits[3][1]}`;
  return date(value);
}

export function AdminDashboard() {
  const { workspace, go } = useAdminChrome();
  if (!workspace.user) return null;
  return <Overview workspace={workspace} onNavigate={go} />;
}

function Overview({
  workspace,
  onNavigate,
}: {
  workspace: AdminWorkspace;
  onNavigate: (section: AdminSection) => void;
}) {
  const recentProducts = [...workspace.products]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 6);
  const todayLabel = new Intl.DateTimeFormat("fa-IR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(Date.now());
  return (
    <div className="view-stack">
      <section className="overview-hero">
        <div>
          <span className="eyebrow">وضعیت امروز</span>
          <h2>سلام {workspace.user?.name.split(" ")[0]}،</h2>
          <p>امروز در استودیو رَد چه خبر است؟ · {todayLabel}</p>
        </div>
      </section>
      <OverviewStats
        products={workspace.products}
        loading={!workspace.loadedKeys.has("products")}
      />
      <section className="shortcut-grid">
        <ShortcutTile
          icon={<Archive />}
          label="آثار و محصولات"
          onClick={() => onNavigate("products")}
        />
        <ShortcutTile
          icon={<ShoppingBag />}
          label="سفارش‌های فروشگاه"
          onClick={() => onNavigate("orders")}
        />
        <ShortcutTile
          icon={<ScrollText />}
          label="سفارش اختصاصی"
          onClick={() => onNavigate("commissions")}
        />
        <ShortcutTile
          icon={<Inbox />}
          label="پیام‌ها"
          onClick={() => onNavigate("messages")}
        />
      </section>
      <section>
        <div className="panel-heading">
          <div>
            <span className="eyebrow">تازه‌ترین تغییرات</span>
            <h3>آخرین آثار</h3>
          </div>
          <Button
            variant="link"
            className="text-action"
            onClick={() => onNavigate("products")}
          >
            دیدن همه
          </Button>
        </div>
        <div className="recent-products">
          {recentProducts.map((product) => (
            <div className="recent-card" key={product.id}>
              <ProductThumb product={product} />
              <strong>{product.name}</strong>
              <StatusBadge
                label={productStatusLabel(product)}
                tone={statusTone(product)}
              />
            </div>
          ))}
          {!recentProducts.length && <p>هنوز اثری ثبت نشده است.</p>}
        </div>
        <div className="activity-list">
          {recentProducts.slice(0, 4).map((product) => (
            <div className="activity-row" key={`activity-${product.id}`}>
              <ProductThumb product={product} />
              <div>
                <strong>{product.name}</strong>
                <small>
                  {product.category} ·{" "}
                  {product.status === "available"
                    ? "اثر آمادهٔ فروش شد"
                    : "اطلاعات اثر به‌روزرسانی شد"}{" "}
                  · {relativeTime(product.updatedAt)}
                </small>
              </div>
              <StatusBadge
                label={productStatusLabel(product)}
                tone={statusTone(product)}
              />
            </div>
          ))}
        </div>
      </section>
      <section className="split-grid">
        <article className="paper-panel overview-commissions">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">سفارش اختصاصی</span>
              <h3>صندوق بازبینی</h3>
            </div>
            <Button
              variant="link"
              className="text-action"
              onClick={() => onNavigate("commissions")}
            >
              دیدن همه
            </Button>
          </div>
          {workspace.commissions.slice(0, 3).map((item) => (
            <Button
              variant="ghost"
              fullWidth
              className="compact-row"
              key={item.id}
              onClick={() => onNavigate("commissions")}
            >
              <div>
                <strong>{item.customerName}</strong>
                <small className="compact-row-id">{item.id}</small>
                {item.concept ? (
                  <p className="compact-row-excerpt">
                    {briefExcerpt(item.concept)}
                  </p>
                ) : null}
              </div>
              <StatusBadge
                label={commissionStageLabels[item.stage]}
                tone={
                  item.stage === "declined"
                    ? "muted"
                    : item.nextActor === "artist"
                      ? "oxide"
                      : "green"
                }
              />
            </Button>
          ))}
          {!workspace.commissions.length && (
            <p>هنوز طرح اختصاصی‌ای نرسیده است.</p>
          )}
        </article>
        <article className="dark-panel">
          <span className="eyebrow">دسترسی تیم</span>
          <ShieldCheck />
          <h3>نقش‌ها روشن، مسئولیت‌ها دقیق.</h3>
          <p>مالک، مدیر، ویرایشگر و مشاهده‌گر هرکدام سطح دسترسی مشخص دارند.</p>
          <Button
            variant="ghost"
            className="light-action"
            onClick={() => onNavigate("members")}
          >
            مدیریت افراد
          </Button>
        </article>
      </section>
    </div>
  );
}

function ShortcutTile({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      fullWidth
      className="shortcut-tile"
      onClick={onClick}
    >
      <span className="stat-icon">{icon}</span>
      <span>{label}</span>
      <ChevronLeft />
    </Button>
  );
}
