"use client";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { usePublicPathname } from "@/hooks/use-public-pathname";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useCart } from "@/features/cart";
import { useLocale } from "@/components/i18n";
import { useHeaderMotion } from "./hooks";
import {
  Bell,
  Heart,
  Menu as MenuIcon,
  Search,
  ShoppingBag,
  UserRound,
  X,
} from "lucide-react";
import { useCommerce } from "@/components/commerce";
import "./header.css";

export function Header() {
  const [open, setOpen] = useState(false);
  const { compact } = useHeaderMotion(open);
  const pathname = usePublicPathname();
  const router = useRouter();
  const headerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const { count } = useCart();
  const { user, unread } = useCommerce();
  const { locale, setLocale, t, href, number } = useLocale();

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    const close = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "menu") setOpen(false);
    };
    const breakpoint = window.matchMedia("(min-width: 901px)");
    const closeWide = () => {
      if (breakpoint.matches) setOpen(false);
    };
    window.addEventListener("rad:header-overlay", close);
    breakpoint.addEventListener("change", closeWide);
    return () => {
      window.removeEventListener("rad:header-overlay", close);
      breakpoint.removeEventListener("change", closeWide);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    navRef.current?.querySelector<HTMLAnchorElement>("a")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        menuRef.current?.focus();
      } else if (event.key === "Tab") {
        const controls = Array.from(
          headerRef.current?.querySelectorAll<HTMLElement>(
            "a[href], button:not([disabled]), input:not([disabled])",
          ) ?? [],
        ).filter((el) => el.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const closeMenu = () => setOpen(false);
  const dismissMenu = () => {
    closeMenu();
    menuRef.current?.focus();
  };
  const active = (path: string) => {
    const target = path;
    return pathname === target
      ? "page"
      : pathname.startsWith(target + "/")
        ? "location"
        : undefined;
  };
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("q") ?? "")
      .trim()
      .slice(0, 80);
    closeMenu();
    router.push(
      href(
        "/products" + (query ? "?" + new URLSearchParams({ q: query }) : ""),
      ),
    );
  };
  const switchLanguage = () => {
    closeMenu();
    window.dispatchEvent(
      new CustomEvent("rad:header-overlay", { detail: "language" }),
    );
    setLocale(locale === "fa" ? "en" : "fa");
  };
  const language = (className: string) => (
    <button
      type="button"
      className={className}
      dir="ltr"
      onClick={switchLanguage}
      aria-label={locale === "fa" ? "Switch to English" : "تغییر زبان به فارسی"}
    >
      <span data-active={locale === "fa"}>FA</span>
      <span data-active={locale === "en"}>EN</span>
    </button>
  );

  return (
    <header
      ref={headerRef}
      className={`header${compact ? " is-compact" : ""}${open ? " menu-is-open" : ""}`}
    >
      <Link
        href={href("/")}
        className="logo"
        aria-label={t("home")}
        onClick={() => {
          closeMenu();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      >
        <Image src="/rad-mark.webp" alt="" width={224} height={224} priority />
      </Link>
      <Link
        href={href("/studio")}
        className="header-custom mobile-custom"
        aria-current={active("/studio")}
        onClick={closeMenu}
      >
        {t("navStudio")}
      </Link>
      {open && (
        <div
          className="header-backdrop"
          aria-hidden="true"
          onClick={dismissMenu}
        />
      )}
      <nav
        ref={navRef}
        id="rad-primary-navigation"
        className={open ? "nav open" : "nav"}
        aria-label={t("navAria")}
      >
        <div className="nav-primary">
          <Link
            href={href("/studio")}
            className="header-custom"
            aria-current={active("/studio")}
            onClick={closeMenu}
          >
            {t("navStudio")}
          </Link>
          <Link
            href={href("/products")}
            className="header-ready"
            aria-current={active("/products")}
            onClick={closeMenu}
          >
            {t("navProducts")}
          </Link>
          <Link
            href={href("/about")}
            className="header-about"
            aria-current={active("/about")}
            onClick={closeMenu}
          >
            {t("navAbout")}
          </Link>
        </div>
        <form
          className="header-search"
          role="search"
          aria-label={t("catalogSearchLabel")}
          onSubmit={search}
        >
          <input
            name="q"
            type="search"
            maxLength={80}
            aria-label={t("catalogSearchLabel")}
            placeholder={t("catalogSearchLabel")}
            autoComplete="off"
          />
          <button type="submit" aria-label={t("catalogSearchLabel")}>
            <Search aria-hidden="true" />
          </button>
        </form>
        <div className="mobile-nav-links">
          <Link href={href("/account")} onClick={closeMenu}>
            <UserRound aria-hidden="true" />
            {t("profile")}
          </Link>
          <Link href={href("/orders")} onClick={closeMenu}>
            <ShoppingBag aria-hidden="true" />
            {t("orders")}
          </Link>
          <Link href={href("/favorites")} onClick={closeMenu}>
            <Heart aria-hidden="true" />
            {t("favoritesTitle")}
          </Link>
          {user && (
            <Link href={href("/account/notifications")} onClick={closeMenu}>
              <Bell aria-hidden="true" />
              {t("notifications")}
              {unread > 0 && (
                <span className="menu-unread">
                  {unread > 99 ? "99+" : number(unread)}
                </span>
              )}
            </Link>
          )}
          <Link
            className="mobile-help"
            href={href("/help")}
            onClick={closeMenu}
          >
            {t("menuHelp")}
          </Link>
          <div className="mobile-language">{language("language-switch")}</div>
        </div>
      </nav>
      <div className="header-actions">
        {language("language-switch desktop-language")}
        <Link
          href={href("/account")}
          className="utility-button header-account"
          aria-label={t("profile")}
          aria-current={active("/account")}
          onClick={closeMenu}
        >
          <UserRound aria-hidden="true" />
        </Link>
        <Link
          href={href("/favorites")}
          className="utility-button header-favorites"
          aria-label={t("favoritesTitle")}
          onClick={closeMenu}
        >
          <Heart aria-hidden="true" />
        </Link>
        {user && (
          <Link
            href={href("/account/notifications")}
            className="utility-button header-notifications"
            aria-label={t("notifications")}
            onClick={closeMenu}
          >
            <Bell aria-hidden="true" />
            {unread > 0 && <i>{unread > 99 ? "99+" : number(unread)}</i>}
          </Link>
        )}
        <Link
          href={href("/cart")}
          className="utility-button cart-button"
          aria-label={t("bagAria")}
          onClick={closeMenu}
        >
          <ShoppingBag aria-hidden="true" />
          <i>{number(count)}</i>
        </Link>
        <button
          ref={menuRef}
          type="button"
          className="menu"
          onClick={() => {
            if (open) dismissMenu();
            else {
              setOpen(true);
              window.dispatchEvent(
                new CustomEvent("rad:header-overlay", { detail: "menu" }),
              );
            }
          }}
          aria-controls="rad-primary-navigation"
          aria-expanded={open}
          aria-label={open ? t("closeMenu") : t("openMenu")}
        >
          {open ? <X aria-hidden="true" /> : <MenuIcon aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}
