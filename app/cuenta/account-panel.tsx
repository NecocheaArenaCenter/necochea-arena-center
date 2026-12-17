"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AccountProfile from "@/app/cuenta/account-profile";
import AccountReservations from "@/app/cuenta/account-reservations";
import ForcedChangePasswordForm from "@/app/cuenta/cambiar-password/forced-change-password-form";
import ResetPasswordForm from "@/app/recuperar/reset-password-form";
import type { UserAreaData } from "@/lib/db/queries";
import type { CurrentProfile } from "@/lib/auth/session";

type AccountTab = "perfil" | "reservas";

export type AccountPanelView = AccountTab | "cambiar-password";

type AccountPanelProps = {
  initialView: AccountPanelView;
  onClose: () => void;
  profile: CurrentProfile;
  userArea: UserAreaData;
  resetMode?: boolean;
};

export default function AccountPanel({
  initialView,
  onClose,
  profile,
  userArea,
  resetMode = false,
}: AccountPanelProps) {
  const forcedPasswordChange = initialView === "cambiar-password";
  const [tab, setTab] = useState<AccountTab>(
    initialView === "reservas" ? "reservas" : "perfil"
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Mount-only: the panel owns body lock and the focus trap for its whole life.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const initialFocus =
      panelRef.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      panelRef.current?.querySelector<HTMLElement>("input");
    initialFocus?.focus();

    function onKeyDown(event: KeyboardEvent) {
      // A nested native <dialog> (the shared game ficha) owns Esc and Tab while open.
      if (document.querySelector("dialog[open]")) return;

      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;

      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  function handleNewReservation() {
    onClose();
    window.setTimeout(() => {
      document
        .getElementById("reservas")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  return createPortal(
    <div
      className="account-panel-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        className="account-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-panel-title"
      >
        <header className="account-panel__top">
          <span className="account-panel__brand">
            <Image
              className="account-panel__logo"
              src="/images/logo-nac.png"
              alt="Necochea Arena Center"
              width={2156}
              height={729}
              sizes="120px"
            />
            <i aria-hidden="true" />
            <span id="account-panel-title">MI CUENTA</span>
          </span>

          {!forcedPasswordChange && (
            <div className="account-panel__tabs" role="tablist" aria-label="Secciones de la cuenta">
              <button
                id="account-tab-perfil"
                className="account-panel__tab"
                type="button"
                role="tab"
                aria-selected={tab === "perfil"}
                aria-controls="account-tabpanel-perfil"
                data-autofocus={tab === "perfil" ? "true" : undefined}
                onClick={() => setTab("perfil")}
              >
                Perfil
              </button>
              <button
                id="account-tab-reservas"
                className="account-panel__tab"
                type="button"
                role="tab"
                aria-selected={tab === "reservas"}
                aria-controls="account-tabpanel-reservas"
                data-autofocus={tab === "reservas" ? "true" : undefined}
                onClick={() => setTab("reservas")}
              >
                Reservas
              </button>
            </div>
          )}

          <button
            className="account-panel__close"
            type="button"
            aria-label="Cerrar mi cuenta"
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <div className="account-panel__body">
          {forcedPasswordChange ? (
            <section className="account-content">
              <p className="eyebrow"><span className="status-dot" /> CUENTA NAC</p>
              {resetMode ? (
                <>
                  <h1>Ingrese nueva <span>contraseña</span>.</h1>
                  <p className="account-intro">
                    Usá el enlace que te enviamos para elegir una contraseña nueva. Al guardar,
                    cerramos las otras sesiones de tu cuenta.
                  </p>
                  <ResetPasswordForm />
                </>
              ) : (
                <>
                  <h1>Cambiá tu <span>contraseña</span>.</h1>
                  <p className="account-intro">
                    Entraste con una contraseña temporal. Antes de continuar, elegí una contraseña
                    nueva que solo vos conozcas. La temporal dejará de funcionar.
                  </p>
                  <ForcedChangePasswordForm />
                </>
              )}
            </section>
          ) : (
            <>
              <div
                id="account-tabpanel-perfil"
                role="tabpanel"
                aria-labelledby="account-tab-perfil"
                hidden={tab !== "perfil"}
              >
                {tab === "perfil" && (
                  <AccountProfile
                    profile={profile}
                    pendingEmail={userArea.pendingEmail}
                    favorites={userArea.favorites}
                    favoriteGames={userArea.favoriteGames}
                    platforms={userArea.platforms}
                    favoriteCounts={userArea.favoriteCounts}
                    playedGames={userArea.playedGames}
                    onOpenReservations={() => setTab("reservas")}
                    onClose={onClose}
                  />
                )}
              </div>

              <div
                id="account-tabpanel-reservas"
                role="tabpanel"
                aria-labelledby="account-tab-reservas"
                hidden={tab !== "reservas"}
              >
                {tab === "reservas" && (
                  <AccountReservations
                    profileId={profile.id}
                    reservations={userArea.reservations}
                    onNewReservation={handleNewReservation}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>,
    document.body
  );
}