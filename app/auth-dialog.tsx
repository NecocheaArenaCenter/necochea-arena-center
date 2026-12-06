"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import AccountPanel, { type AccountPanelView } from "@/app/cuenta/account-panel";
import AuthForm from "@/app/auth-form";
import { signOutAction } from "@/app/auth/actions";
import { OPEN_AUTH_DIALOG_EVENT } from "@/app/auth-dialog-events";
import type { UserAreaData } from "@/lib/db/queries";
import type { CurrentProfile } from "@/lib/auth/session";

type AuthMode = "login" | "register";

type AccountTab = "perfil" | "reservas";

type AuthDialogProps = {
  profile: CurrentProfile | null;
  userArea: UserAreaData | null;
  initialAccountView?: AccountPanelView | null;
  initialResetMode?: boolean;
};

const ACCOUNT_TABS: ReadonlyArray<{ label: string; tab: AccountTab }> = [
  { label: "Perfil", tab: "perfil" },
  { label: "Reservas", tab: "reservas" },
];

const subscribeToClient = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function getMenuItems(menu: HTMLElement | null) {
  if (!menu) return [];
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
}

export default function AuthDialog({
  profile,
  userArea,
  initialAccountView = null,
  initialResetMode = false,
}: AuthDialogProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [accountView, setAccountView] = useState<AccountPanelView | null>(initialAccountView);
  const [mode, setMode] = useState<AuthMode>("login");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const menuWrapperRef = useRef<HTMLDivElement>(null);
  const menuListRef = useRef<HTMLDivElement>(null);
  const pendingMenuFocusRef = useRef<"first" | "last" | null>(null);
  const menuId = useId();
  const isAuthenticated = profile !== null;
  const isClient = useSyncExternalStore(
    subscribeToClient,
    getClientSnapshot,
    getServerSnapshot
  );


  useEffect(() => {
    function openLoginDialog() {
      if (isAuthenticated) {
        setIsMenuOpen(false);
        // Logged-in users must not see the login dialog. The catalog Quiero jugar
        // action routes them to the reservation section instead. Always scroll so a
        // repeat click after scrolling back up still works; only update the hash when
        // it would change to avoid extra history entries.
        document.getElementById("reservas")?.scrollIntoView({ behavior: "smooth", block: "start" });
        if (window.location.hash !== "#reservas") {
          window.location.hash = "reservas";
        }
        return;
      }

      setMode("login");
      setIsOpen(true);
    }

    window.addEventListener(OPEN_AUTH_DIALOG_EVENT, openLoginDialog);

    return () => {
      window.removeEventListener(OPEN_AUTH_DIALOG_EVENT, openLoginDialog);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isOpen) return;

    const trigger = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), a[href]'
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      trigger?.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      dialogRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    }
  }, [isOpen, mode]);

  useEffect(() => {
    if (!isMenuOpen) return;

    const pending = pendingMenuFocusRef.current;
    pendingMenuFocusRef.current = null;
    if (!pending) return;

    const items = getMenuItems(menuListRef.current);
    const target = pending === "first" ? items[0] : items[items.length - 1];
    target?.focus();
  }, [isMenuOpen]);

  useEffect(() => {
    if (!isMenuOpen) return;

    function onPointerDown(event: PointerEvent) {
      const wrapper = menuWrapperRef.current;
      if (!wrapper || !(event.target instanceof Node)) return;
      if (wrapper.contains(event.target)) return;

      setIsMenuOpen(false);
    }

    document.addEventListener("pointerdown", onPointerDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [isMenuOpen]);

  function toggleDialog() {
    if (isOpen) {
      setIsOpen(false);
      return;
    }

    setMode("login");
    setIsOpen(true);
  }

  function openMenu(focus: "first" | "last") {
    pendingMenuFocusRef.current = focus;
    setIsMenuOpen(true);
  }

  function closeMenu(returnFocus = false) {
    setIsMenuOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function toggleMenu() {
    setIsMenuOpen((open) => !open);
  }

  function openPanel(tab: AccountTab) {
    setIsMenuOpen(false);
    setAccountView(tab);
  }

  function closePanel() {
    setAccountView(null);
    triggerRef.current?.focus();
    if (new URLSearchParams(window.location.search).has("cuenta")) {
      router.replace("/", { scroll: false });
    }
  }

  function handleMenuEscapeAndTab(event: ReactKeyboardEvent<HTMLElement>) {
    if (!isMenuOpen) return false;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return true;
    }

    if (event.key === "Tab") {
      if (document.activeElement !== triggerRef.current) {
        triggerRef.current?.focus();
      }
      setIsMenuOpen(false);
      return true;
    }

    return false;
  }

  function onTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (handleMenuEscapeAndTab(event)) return;

    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (isMenuOpen) {
        getMenuItems(menuListRef.current)[0]?.focus();
      } else {
        openMenu("first");
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (isMenuOpen) {
        const items = getMenuItems(menuListRef.current);
        items[items.length - 1]?.focus();
      } else {
        openMenu("last");
      }
    }
  }

  function onMenuListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (handleMenuEscapeAndTab(event)) return;

    const items = getMenuItems(menuListRef.current);
    if (!items.length) return;

    const currentIndex = items.indexOf(document.activeElement as HTMLElement);

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        items[nextIndex]?.focus();
        break;
      }

      case "ArrowUp": {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
        items[nextIndex]?.focus();
        break;
      }

      case "Home":
        event.preventDefault();
        items[0]?.focus();
        break;

      case "End":
        event.preventDefault();
        items[items.length - 1]?.focus();
        break;
    }
  }

  return (
    <>
      {profile ? (
        <div className="account-menu" ref={menuWrapperRef}>
          <button
            ref={triggerRef}
            className="header-cta account-menu__trigger"
            type="button"
            aria-haspopup="menu"
            aria-expanded={isMenuOpen}
            aria-controls={menuId}
            onClick={toggleMenu}
            onKeyDown={onTriggerKeyDown}
          >
            <span className="account-menu__label">{profile.username}</span>
            <span className="account-menu__caret" aria-hidden="true">▾</span>
          </button>

          {isMenuOpen && (
            <div
              ref={menuListRef}
              id={menuId}
              className="account-menu__list"
              role="menu"
              aria-label="Cuenta"
              onKeyDown={onMenuListKeyDown}
            >
              {profile.mustChangePassword ? (
                <Link
                  className="account-menu__item"
                  role="menuitem"
                  href="/?cuenta=cambiar-password"
                  onClick={() => setIsMenuOpen(false)}
                >
                  Cambiar contraseña
                </Link>
              ) : (
                ACCOUNT_TABS.map((item) => (
                  <button
                    key={item.tab}
                    className="account-menu__item"
                    type="button"
                    role="menuitem"
                    onClick={() => openPanel(item.tab)}
                  >
                    {item.label}
                  </button>
                ))
              )}
              <form action={signOutAction} className="account-menu__form">
                <button className="account-menu__item" type="submit" role="menuitem">
                  Cerrar sesión
                </button>
              </form>
            </div>
          )}
        </div>
      ) : (
        <button
          ref={triggerRef}
          className="header-cta"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={toggleDialog}
        >
          Ingresar <span aria-hidden="true">↗</span>
        </button>
      )}

      {isOpen && createPortal(
        <div
          className="auth-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <section
            ref={dialogRef}
            className={`auth-dialog auth-dialog--${mode}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-dialog-title"
          >
            <div className="auth-dialog__top">
              <span className="auth-dialog__brand">
                <Image
                  className="auth-dialog__brand-logo"
                  src="/images/logo-nac.png"
                  alt="Necochea Arena Center"
                  width={2156}
                  height={729}
                  sizes="44px"
                />
                <i aria-hidden="true" />
                CUENTA
              </span>
              <button
                className="auth-dialog__close"
                type="button"
                aria-label="Cerrar ventana"
                onClick={() => setIsOpen(false)}
              >
                ×
              </button>
            </div>
            <AuthForm
              key={mode}
              mode={mode}
              presentation="modal"
              onModeChange={setMode}
            />
          </section>
        </div>,
        document.body
      )}

      {isClient && accountView && profile && userArea && (
        <AccountPanel
          key={`${accountView}-${initialResetMode ? "reset" : "normal"}`}
          initialView={accountView}
          onClose={closePanel}
          profile={profile}
          userArea={userArea}
          resetMode={initialResetMode}
        />
      )}
    </>
  );
}
