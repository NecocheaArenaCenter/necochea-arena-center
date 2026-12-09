"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  requestPasswordResetAction,
  type ForgotPasswordState,
} from "@/app/recuperar/actions";

const initialState: ForgotPasswordState = {};

type RequestPasswordResetFormProps = {
  notice?: string;
};

export default function RequestPasswordResetForm({ notice }: RequestPasswordResetFormProps) {
  const [state, formAction, pending] = useActionState(
    requestPasswordResetAction,
    initialState
  );

  return (
    <>
      {notice && !state.success && (
        <p className="auth-message auth-message--error" role="alert">
          {notice}
        </p>
      )}
      {state.error && (
        <p className="auth-message auth-message--error" role="alert">
          {state.error}
        </p>
      )}
      {state.success && (
        <p className="auth-message auth-message--success" role="status">
          {state.success}
        </p>
      )}
      {state.resetUrl && (
        <a className="button button--primary auth-submit" href={state.resetUrl}>
          Abrir enlace local de desarrollo <span aria-hidden="true">↗</span>
        </a>
      )}

      {!state.success && (
        <form action={formAction} className="auth-form">
          <label>
            Nick o correo electrónico
            <input
              name="identifier"
              type="text"
              placeholder="Tu nick o correo (el enlace llega por WhatsApp)"
              autoComplete="username"
              maxLength={254}
              required
              aria-invalid={state.error ? true : undefined}
            />
          </label>

          <button className="button button--primary auth-submit" type="submit" disabled={pending}>
            {pending ? "Enviando..." : "Solicitar enlace"}
            {!pending && <span aria-hidden="true">↗</span>}
          </button>
        </form>
      )}

      {state.success && (
        <p className="auth-switch">
          <Link href="/login">Volver a iniciar sesión</Link>
        </p>
      )}
    </>
  );
}
