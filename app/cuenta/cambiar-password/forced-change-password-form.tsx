"use client";

import { useActionState } from "react";
import {
  completePasswordChangeAction,
  type PasswordFormState,
} from "@/app/cuenta/actions";
import PasswordInput from "@/app/password-input";

const initialState: PasswordFormState = {};

// Standalone form for the forced change after an admin reset. It never asks for
// the current password: the temporary one only grants access to this step.
export default function ForcedChangePasswordForm() {
  const [state, formAction, pending] = useActionState(
    completePasswordChangeAction,
    initialState
  );
  const fieldErrors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="profile-form">
      <div className="profile-form__grid">
        <label className="profile-field">
          Contraseña nueva
          <PasswordInput
            name="new_password"
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            required
            aria-invalid={fieldErrors.new_password ? true : undefined}
          />
          <span className="profile-field__hint">Entre 8 y 128 caracteres.</span>
          {fieldErrors.new_password && (
            <span className="profile-field__error" role="alert">{fieldErrors.new_password}</span>
          )}
        </label>

        <label className="profile-field">
          Repetir contraseña nueva
          <PasswordInput
            name="repeat_password"
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            required
            aria-invalid={fieldErrors.repeat_password ? true : undefined}
          />
          {fieldErrors.repeat_password && (
            <span className="profile-field__error" role="alert">{fieldErrors.repeat_password}</span>
          )}
        </label>
      </div>

      {state.error && <p className="auth-message auth-message--error" role="alert">{state.error}</p>}
      {state.success && <p className="auth-message auth-message--success" role="status">{state.success}</p>}

      <div className="profile-form__actions">
        <button className="button button--primary" type="submit" disabled={pending}>
          {pending ? "Guardando..." : "Guardar contraseña"}
        </button>
      </div>
    </form>
  );
}
