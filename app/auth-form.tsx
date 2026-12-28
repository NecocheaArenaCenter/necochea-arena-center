"use client";

import Image from "next/image";
import Link from "next/link";
import { useActionState } from "react";
import { signInAction, signUpAction, type AuthFormState } from "@/app/auth/actions";
import PasswordInput from "@/app/password-input";

type AuthFormProps = {
  mode: "login" | "register";
  notice?: string;
  noticeIsSuccess?: boolean;
  presentation?: "page" | "modal";
  onModeChange?: (mode: "login" | "register") => void;
};

const initialState: AuthFormState = {};

export default function AuthForm({
  mode,
  notice,
  noticeIsSuccess = false,
  presentation = "page",
  onModeChange,
}: AuthFormProps) {
  const isRegister = mode === "register";
  const isModal = presentation === "modal";
  const action = isRegister ? signUpAction : signInAction;
  const [state, formAction, pending] = useActionState(action, initialState);

  const switchAction = isRegister ? "login" : "register";
  const switchText = isRegister ? "Iniciar sesión" : "Crear cuenta";
  const switchControl = onModeChange ? (
    <button
      className="auth-switch__button"
      type="button"
      onClick={() => onModeChange(switchAction)}
    >
      {switchText}
    </button>
  ) : (
    <Link href={isRegister ? "/login" : "/registro"}>{switchText}</Link>
  );

  const card = (
    <div className={`auth-card ${isModal ? "auth-card--modal" : ""}`}>
      <div className="auth-card__heading">
        <h2 id={isModal ? "auth-dialog-title" : "auth-card-title"}>
          {isRegister ? "Crear cuenta" : "Ingresar"}
        </h2>
        {isRegister && <p>Completá tus datos para registrarte.</p>}
      </div>

      {notice && (
        <p className={`auth-message ${noticeIsSuccess ? "auth-message--success" : "auth-message--error"}`} role="status">
          {notice}
        </p>
      )}
      {state.error && <p className="auth-message auth-message--error" role="alert">{state.error}</p>}
      {state.success && <p className="auth-message auth-message--success" role="status">{state.success}</p>}
      {state.confirmationUrl && (
        <a className="button button--primary auth-submit" href={state.confirmationUrl}>
          Abrir enlace de bienvenida (desarrollo) <span aria-hidden="true">↗</span>
        </a>
      )}

      {!state.success && (
        <form action={formAction} className="auth-form">
          {isRegister ? (
            <>
              <label>
                Nick
                <input
                  name="username"
                  type="text"
                  placeholder="tu_nick"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  minLength={3}
                  maxLength={24}
                  pattern="[A-Za-z0-9_]{3,24}"
                  title="Usá entre 3 y 24 letras, números o guion bajo."
                  required
                />
                <span className="auth-field-hint">Único; usá letras, números o guion bajo.</span>
              </label>
              <label>
                Nombre y apellido
                <input
                  name="fullName"
                  type="text"
                  placeholder="Tu nombre completo"
                  autoComplete="name"
                  minLength={2}
                  maxLength={100}
                  required
                />
              </label>
              <div className="auth-phone-field">
                <span className="auth-phone-prefix">+54 9</span>
                <label>
                  Código de área
                  <input
                    name="phoneArea"
                    type="tel"
                    inputMode="numeric"
                    placeholder="2262"
                    autoComplete="tel-area-code"
                    maxLength={4}
                    required
                  />
                  <span className="auth-field-hint">Ej. 2262</span>
                </label>
                <label>
                  Número (sin 15)
                  <input
                    name="phoneNumber"
                    type="tel"
                    inputMode="numeric"
                    placeholder="217319"
                    autoComplete="tel-national"
                    maxLength={8}
                    required
                  />
                  <span className="auth-field-hint">Sin el 15, ej. 217319</span>
                </label>
              </div>
              <label>
                Correo electrónico
                <input
                  name="email"
                  type="email"
                  placeholder="nombre@correo.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={254}
                  required
                />
              </label>
            </>
          ) : (
            <label>
              Nick o correo electrónico
              <input
                name="identifier"
                type="text"
                placeholder="Tu nick o correo"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={254}
                required
              />
            </label>
          )}
          <label>
            Contraseña
            <PasswordInput
              name="password"
              placeholder={isRegister ? "Al menos 8 caracteres" : "Tu contraseña"}
              autoComplete={isRegister ? "new-password" : "current-password"}
              minLength={isRegister ? 8 : undefined}
              maxLength={128}
              required
            />
          </label>

          {isRegister && (
            <p className="auth-privacy-note">
              Un administrador te envía la bienvenida por WhatsApp para activar la cuenta.
            </p>
          )}

          <button className="button button--primary auth-submit" type="submit" disabled={pending}>
            {pending ? "Un momento..." : isRegister ? "Crear cuenta" : "Ingresar"}
            {!pending && <span aria-hidden="true">↗</span>}
          </button>
        </form>
      )}

      <p className="auth-switch">
        {isRegister ? "¿Ya tenés cuenta?" : "¿No tenés cuenta?"} {switchControl}
      </p>
      {!isRegister && (
        <p className="auth-switch auth-switch--forgot">
          <Link href="/recuperar">Olvidé mi contraseña</Link>
        </p>
      )}
    </div>
  );

  if (isModal) {
    return <div className="auth-dialog__form">{card}</div>;
  }

  return (
    <main className="auth-page">
      <header className="auth-header">
        <Link className="brand" href="/" aria-label="Necochea Arena Center, inicio">
          <Image
            className="brand__logo brand__logo--account"
            src="/images/logo-nac.png"
            alt="Necochea Arena Center"
            width={2156}
            height={729}
            sizes="(max-width: 680px) 120px, 150px"
          />
        </Link>
        <Link className="auth-back-link" href="/">Volver al sitio <span aria-hidden="true">↗</span></Link>
      </header>

      <section
        className={`auth-panel ${isRegister ? "" : "auth-panel--login"}`}
        aria-labelledby={isRegister ? "auth-title" : "auth-card-title"}
      >
        {isRegister && (
          <div className="auth-panel__intro">
            <p className="eyebrow"><span className="status-dot" /> CUENTA NAC</p>
            <h1 id="auth-title">Sumate a<br /><span>la arena.</span></h1>
            <p>Creá tu cuenta para guardar tus juegos favoritos y organizar tus próximas partidas.</p>
          </div>
        )}
        {card}
      </section>

      <footer className="auth-footer">
        <span>NECOCHEA ARENA CENTER</span>
        <span>EL JUEGO SE VIVE MEJOR EN EQUIPO.</span>
      </footer>
    </main>
  );
}
