"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AdminCategory } from "@rad/types";
import { api } from "../../lib/api";
import type { AdminArtist } from "../../lib/admin-data";
import { AdminAsyncRegion } from "../../components/admin-async-region";
import { EmptyState, StatusBadge } from "../../components/admin-list-chrome";
import "./artist-management-panel.css";

function categoriesFlat(categories: AdminCategory[]) {
  return categories.flatMap((category) => [category, ...category.children]);
}

export function ArtistManagementPanel() {
  const [artists, setArtists] = useState<AdminArtist[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [savingId, setSavingId] = useState("");
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [categoryLoadError, setCategoryLoadError] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [capacity, setCapacity] = useState("3");
  const [available, setAvailable] = useState(true);
  const [unavailableUntil, setUnavailableUntil] = useState("");
  const [autoAssignEnabled, setAutoAssignEnabled] = useState(true);
  const flatCategories = useMemo(
    () => categoriesFlat(categories),
    [categories],
  );

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    setLoadError(false);
    try {
      setArtists(await api<AdminArtist[]>("/admin/artists"));
    } catch (caught) {
      setLoadError(true);
      setError(
        caught instanceof Error
          ? caught.message
          : "دریافت فهرست هنرمندان ناموفق بود.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void api<AdminCategory[]>("/admin/categories")
      .then(setCategories)
      .catch(() => setCategoryLoadError(true));
  }, []);

  function beginEdit(artist: AdminArtist) {
    setEditingId(artist.id);
    setCategoryIds((artist.specialties ?? []).map((specialty) => specialty.id));
    setCapacity(String(artist.capacity));
    setAvailable(artist.available);
    setUnavailableUntil(
      artist.unavailableUntil
        ? new Date(artist.unavailableUntil).toISOString().slice(0, 10)
        : "",
    );
    setAutoAssignEnabled(artist.autoAssignEnabled);
    setError("");
    setSuccess("");
  }

  async function save(artist: AdminArtist) {
    const cap = Number(capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 100) {
      setError("ظرفیت باید عدد صحیحی بین ۱ تا ۱۰۰ باشد.");
      return;
    }
    setSavingId(artist.id);
    setError("");
    setSuccess("");
    try {
      const updated = await api<AdminArtist[]>(`/admin/artists/${artist.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          categoryIds,
          available,
          unavailableUntil: unavailableUntil
            ? new Date(`${unavailableUntil}T23:59:59.000Z`).toISOString()
            : null,
          capacity: cap,
          autoAssignEnabled,
        }),
      });
      setArtists(updated);
      setEditingId("");
      setSuccess(`تنظیمات ${artist.name} ذخیره شد.`);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "ذخیره تنظیمات هنرمند ناموفق بود.",
      );
    } finally {
      setSavingId("");
    }
  }

  return (
    <section className="paper-panel data-view" aria-label="مدیریت هنرمندان">
      <div className="view-heading">
        <div>
          <span className="eyebrow">اعضای استودیو</span>
          <h2>هنرمندان</h2>
          <p>تخصص، ظرفیت و وضعیت پذیرش سفارش را مدیریت کنید.</p>
        </div>
        <button
          className="rad-button rad-button-secondary rad-button-md"
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          {refreshing ? "در حال تازه‌سازی…" : "تازه‌سازی"}
        </button>
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {categoryLoadError ? (
        <p className="form-error" role="alert">
          دریافت دسته‌بندی‌ها ناموفق بود. برای ویرایش تخصص دوباره تلاش کنید.
        </p>
      ) : null}
      {success ? (
        <p className="form-success" role="status">
          {success}
        </p>
      ) : null}
      <AdminAsyncRegion
        loading={loading}
        loadError={loadError}
        refreshing={refreshing}
        refreshError={false}
        onRetry={() => void load()}
        errorMessage="دریافت هنرمندان ناموفق بود."
        loadingLabel="در حال بارگذاری هنرمندان…"
        skeleton="table"
      >
        {artists.length ? (
          <div className="artist-management-list">
            {artists.map((artist) => (
              <article
                className="paper-panel artist-management-card"
                key={artist.id}
              >
                <header className="view-heading">
                  <div>
                    <h3>{artist.name}</h3>
                    <small>{artist.id}</small>
                  </div>
                  <StatusBadge
                    label={
                      artist.status !== "active"
                        ? "حساب غیرفعال"
                        : artist.available
                          ? "پذیرش فعال"
                          : "پذیرش متوقف"
                    }
                    tone={
                      artist.status === "active" && artist.available
                        ? "green"
                        : "muted"
                    }
                  />
                </header>
                <p>
                  تخصص‌ها:{" "}
                  {(artist.specialties ?? [])
                    .map((specialty) => specialty.name.fa)
                    .join("، ") || "هنوز تخصصی ثبت نشده"}
                </p>
                <p>
                  سفارش‌های فعال: {artist.workload} از {artist.capacity} · ظرفیت
                  باقی‌مانده: {Math.max(0, artist.capacity - artist.workload)}
                </p>
                <p>
                  تخصیص خودکار:{" "}
                  {artist.autoAssignEnabled ? "فعال" : "موقتاً متوقف"}
                  {artist.unavailableUntil
                    ? ` · عدم دسترسی تا ${new Date(artist.unavailableUntil).toLocaleDateString("fa-IR")}`
                    : ""}
                </p>
                {artist.commissions?.length ? (
                  <div>
                    <strong>سفارش‌های واگذارشده</strong>
                    <ul>
                      {artist.commissions.map((commission) => (
                        <li key={commission.id}>
                          <a
                            href={`/commissions#${encodeURIComponent(commission.id)}`}
                          >
                            {commission.title?.fa || commission.id}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p>سفارش فعالی به این هنرمند واگذار نشده است.</p>
                )}
                {editingId === artist.id ? (
                  <div className="artist-management-form">
                    <label>
                      ظرفیت هم‌زمان
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={capacity}
                        onChange={(event) => setCapacity(event.target.value)}
                      />
                    </label>
                    <fieldset>
                      <legend>دسته‌ها و تخصص‌ها</legend>
                      {flatCategories.map((category) => (
                        <label
                          className="artist-specialty-option"
                          key={category.id}
                        >
                          <input
                            type="checkbox"
                            checked={categoryIds.includes(category.id)}
                            onChange={(event) =>
                              setCategoryIds((current) =>
                                event.target.checked
                                  ? [...current, category.id]
                                  : current.filter((id) => id !== category.id),
                              )
                            }
                          />
                          {category.name.fa}
                          {category.parentId ? " · زیر‌دسته" : ""}
                        </label>
                      ))}
                    </fieldset>
                    <label className="artist-specialty-option">
                      <input
                        type="checkbox"
                        checked={available}
                        onChange={(event) => setAvailable(event.target.checked)}
                      />{" "}
                      پذیرش سفارش فعال باشد
                    </label>
                    <label>
                      عدم دسترسی موقت تا (اختیاری)
                      <input
                        type="date"
                        value={unavailableUntil}
                        onChange={(event) =>
                          setUnavailableUntil(event.target.value)
                        }
                      />
                    </label>
                    <label className="artist-specialty-option">
                      <input
                        type="checkbox"
                        checked={autoAssignEnabled}
                        onChange={(event) =>
                          setAutoAssignEnabled(event.target.checked)
                        }
                      />{" "}
                      امکان تخصیص خودکار
                    </label>
                    <div className="artist-management-actions">
                      <button
                        className="rad-button rad-button-primary rad-button-md"
                        type="button"
                        disabled={savingId === artist.id}
                        onClick={() => void save(artist)}
                      >
                        {savingId === artist.id
                          ? "در حال ذخیره…"
                          : "ذخیره تنظیمات"}
                      </button>
                      <button
                        className="rad-button rad-button-secondary rad-button-md"
                        type="button"
                        disabled={savingId === artist.id}
                        onClick={() => setEditingId("")}
                      >
                        انصراف
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="rad-button rad-button-secondary rad-button-md"
                    type="button"
                    onClick={() => beginEdit(artist)}
                  >
                    ویرایش تخصص و ظرفیت
                  </button>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            title="هنرمندی پیدا نشد"
            description="با ثبت حساب هنرمند، پروفایل مدیریت ظرفیت به‌صورت خودکار ایجاد می‌شود."
          />
        )}
      </AdminAsyncRegion>
    </section>
  );
}
