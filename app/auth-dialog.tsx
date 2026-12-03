"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AuthForm from "@/app/auth-form";
import { OPEN_AUTH_DIALOG_EVENT } from "@/app/auth-dialog-events";

type AuthMode = "login" | "register";

export default function AuthDialog() {
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<AuthMode>("login");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function openLoginDialog() {
      setMode("login");
      setIsOpen(true);
    }

    window.addEventListener(OPEN_AUTH_DIALOG_EVENT, openLoginDialog);

    return () => {
      window.removeEventListener(OPEN_AUTH_DIALOG_EVENT, openLoginDialog);
    };
  }, []);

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

  function toggleDialog() {
    if (isOpen) {
      setIsOpen(false);
      return;
    }

    setMode("login");
    setIsOpen(true);
  }

  return (
    <>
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
    </>
  );
}
