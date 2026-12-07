"use client";

import { useActionState } from "react";
import { splitStoredPhone } from "@/lib/messages/phone.mjs";
import { updateProfileAction, type ProfileFormState } from "@/app/cuenta/actions";

type ProfileFormProps = {
  username: string;
  fullName: string;
  phone: string;
  email: string;
  pendingEmail: string | null;
  onCancel: () => void;
};

const initialState: ProfileFormState = {};

export default function ProfileForm({
  username,
  fullName,
  phone,
  email,
  pendingEmail,
  onCancel,
}: ProfileFormProps) {
  const [state, formAction, pending] = useActionState(updateProfileAction, initialState);
  const fieldErrors = state.fieldErrors ?? {};
  const phoneParts = splitStoredPhone(phone);

  return (
    <form action={formAction} className="profile-form">
      <div className="profile-form__grid">
        <label className="profile-field">
          Nombre y apellido
          <input
            name="fullName"
            type="text"
            defaultValue={fullName}
            autoComplete="name"
            minLength={2}
            maxLength={100}
            required
            aria-invalid={fieldErrors.fullName ? true : undefined}
          />
          {fieldErrors.fullName && (
            <span className="profile-field__error" role="alert">{fieldErrors.fullName}</span>
          )}
        </label>

        <label className="profile-field">
          Nick
          <input
            name="username"
            type="text"
            defaultValue={username}
            autoComplete="username"
            minLength={3}
            maxLength={24}
            pattern="[A-Za-z0-9_]{3,24}"
            title="Usá entre 3 y 24 letras, números o guion bajo."
            required
            aria-invalid={fieldErrors.username ? true : undefined}
          />
          <span className="profile-field__hint">Único en toda la casa; letras, números o guion bajo.</span>
          {fieldErrors.username && (
            <span className="profile-field__error" role="alert">{fieldErrors.username}</span>
          )}
        </label>

        <label className="profile-field">
          Código de área
          <input
            name="phoneArea"
            type="tel"
            inputMode="numeric"
            defaultValue={phoneParts?.area ?? ""}
            placeholder="2262"
            autoComplete="tel-area-code"
            maxLength={4}
            required
            aria-invalid={fieldErrors.phone ? true : undefined}
          />
          <span className="profile-field__hint">Prefijo +54 9. Ej. 2262</span>
          {fieldErrors.phone && (
            <span className="profile-field__error" role="alert">{fieldErrors.phone}</span>
          )}
        </label>

        <label className="profile-field">
          Número (sin 15)
          <input
            name="phoneNumber"
            type="tel"
            inputMode="numeric"
            defaultValue={phoneParts?.number ?? ""}
            placeholder="217319"
            autoComplete="tel-national"
            maxLength={8}
            required
            aria-invalid={fieldErrors.phone ? true : undefined}
          />
          <span className="profile-field__hint">Sin el 15, ej. 217319</span>
          {!phoneParts && phone && (
            <span className="profile-field__hint">Valor guardado: {phone}</span>
          )}
        </label>

        <label className="profile-field profile-field--wide">
          Correo electrónico
          <input
            name="email"
            type="email"
            defaultValue={pendingEmail ?? email}
            autoComplete="email"
            maxLength={254}
            required
            aria-invalid={fieldErrors.email ? true : undefined}
          />
          <span className="profile-field__hint">
            Tu correo actual <b>{email}</b> sigue siendo el de inicio de sesión.
            {pendingEmail ? ` Cambio pendiente de verificación: ${pendingEmail}.` : ""}
          </span>
          {fieldErrors.email && (
            <span className="profile-field__error" role="alert">{fieldErrors.email}</span>
          )}
        </label>
      </div>

      {state.error && <p className="auth-message auth-message--error" role="alert">{state.error}</p>}
      {state.success && <p className="auth-message auth-message--success" role="status">{state.success}</p>}

      <div className="profile-form__actions">
        <button className="button button--primary" type="submit" disabled={pending}>
          {pending ? "Guardando..." : "Guardar cambios"} {!pending && <span aria-hidden="true">↗</span>}
        </button>
        <button className="button button--ghost" type="button" onClick={onCancel} disabled={pending}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
