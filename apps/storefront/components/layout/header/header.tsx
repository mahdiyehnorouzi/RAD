"use client";
import Link from "next/link";
import Image from "next/image";
import { usePublicPathname } from "@/hooks/use-public-pathname";
import { useEffect, useRef, useState } from "react";
import { useCart } from "@/features/cart";
import { useLocale } from "@/components/i18n";
import { JourneyNav } from "./journey-nav";
import { useHeaderMotion } from "./hooks";
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Heart,
  Menu as MenuIcon,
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
  const headerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const { count } = useCart();
  const { user, unread } = useCommerce();
  const { locale, setLocale, t, href, number } = useLocale();
  const Chevron = locale === "fa" ? ChevronLeft : ChevronRight;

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
    <>
      <header
        ref={headerRef}
        className={`header${compact ? " is-compact" : ""}${open ? " menu-is-open" : ""}`}
      >
        <JourneyNav placement="header" />
        <Link
          href={href("/")}
          className="logo"
          aria-label={t("home")}
          onClick={() => {
            closeMenu();
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        >
          <Image
            src="/rad-mark.webp"
            alt=""
            width={224}
            height={224}
            priority
          />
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
          <div className="mobile-nav-links">
            <Link href={href("/account")} onClick={closeMenu}>
              <span className="mobile-nav-lead">
                <UserRound aria-hidden="true" />
                {t("profile")}
              </span>
              <Chevron className="mobile-nav-chevron" aria-hidden="true" />
            </Link>
            <Link href={href("/orders")} onClick={closeMenu}>
              <span className="mobile-nav-lead">
                <ShoppingBag aria-hidden="true" />
                {t("orders")}
              </span>
              <Chevron className="mobile-nav-chevron" aria-hidden="true" />
            </Link>
            <Link href={href("/favorites")} onClick={closeMenu}>
              <span className="mobile-nav-lead">
                <Heart aria-hidden="true" />
                {t("favoritesTitle")}
              </span>
              <Chevron className="mobile-nav-chevron" aria-hidden="true" />
            </Link>
            {user && (
              <Link href={href("/account/notifications")} onClick={closeMenu}>
                <span className="mobile-nav-lead">
                  <Bell aria-hidden="true" />
                  {t("notifications")}
                  {unread > 0 && (
                    <span className="menu-unread">
                      {unread > 99 ? "99+" : number(unread)}
                    </span>
                  )}
                </span>
                <Chevron className="mobile-nav-chevron" aria-hidden="true" />
              </Link>
            )}
            <Link href={href("/help")} onClick={closeMenu}>
              <span className="mobile-nav-lead">
                <CircleHelp aria-hidden="true" />
                {t("menuHelp")}
              </span>
              <Chevron className="mobile-nav-chevron" aria-hidden="true" />
            </Link>
          </div>
          <div className="mobile-language">{language("language-switch")}</div>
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
      <JourneyNav placement="bar" />
    </>
  );
}
