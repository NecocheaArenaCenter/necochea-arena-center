"use client";

import { useActionState } from "react";
import { changePasswordAction, type PasswordFormState } from "@/app/cuenta/actions";

type ChangePasswordFormProps = {
  onCancel: () => void;
};

const initialState: PasswordFormState = {};

export default function ChangePasswordForm({ onCancel }: ChangePasswordFormProps) {
  const [state, formAction, pending] = useActionState(changePasswordAction, initialState);
  const fieldErrors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="profile-form">
      <div className="profile-form__grid">
        <label className="profile-field profile-field--wide">
          Contraseña actual
          <input
            name="current_password"
            type="password"
            autoComplete="current-password"
            maxLength={128}
            required
            aria-invalid={fieldErrors.current_password ? true : undefined}
          />
          {fieldErrors.current_password && (
            <span className="profile-field__error" role="alert">{fieldErrors.current_password}</span>
          )}
        </label>

        <label className="profile-field">
          Contraseña nueva
          <input
            name="new_password"
            type="password"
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
          <input
            name="repeat_password"
            type="password"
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
          {pending ? "Actualizando..." : "Cambiar contraseña"}
        </button>
        <button className="button button--ghost" type="button" onClick={onCancel} disabled={pending}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
