import { useState } from "react";
import { ApiError, createUser } from "../api";
import type { Profile } from "../types";
import { Modal } from "./Modal";

export function CreateUserModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (profile: Profile) => void;
}) {
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  function clearField(name: string) {
    setFields((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    if (confirmPassword !== "" && confirmPassword !== password) {
      setFields({ password: "Las contraseñas no coinciden." });
      return;
    }
    setSubmitting(true);
    try {
      const saved = await createUser({
        username: username.trim(),
        full_name: fullName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        password,
      });
      onSaved(saved);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setFields(caught.fields ?? {});
      } else {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title="Crear usuario"
      subtitle="Se crea listo para iniciar sesión, sin verificación de correo"
      onClose={onClose}
      footer={
        <div className="modal__actions">
          <button type="button" className="button" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="create-user-form"
            className="button button--primary"
            disabled={submitting}
          >
            {submitting ? "Creando..." : "Crear usuario"}
          </button>
        </div>
      }
    >
      <form id="create-user-form" className="form" onSubmit={submit}>
        {error ? <div className="callout callout--error">{error}</div> : null}
        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Nick</span>
            <input
              value={username}
              maxLength={24}
              required
              placeholder="Ej. jugador_nac"
              autoComplete="off"
              onChange={(event) => {
                setUsername(event.target.value);
                clearField("username");
              }}
            />
            <span className="form-hint">Único en toda la casa; letras, números o guion bajo.</span>
            {fields.username ? <span className="field-error">{fields.username}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Nombre completo</span>
            <input
              value={fullName}
              maxLength={100}
              required
              placeholder="Nombre y apellido"
              onChange={(event) => {
                setFullName(event.target.value);
                clearField("full_name");
              }}
            />
            {fields.full_name ? <span className="field-error">{fields.full_name}</span> : null}
          </label>
        </div>
        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Teléfono</span>
            <input
              value={phone}
              maxLength={30}
              required
              placeholder="+54 9 ..."
              onChange={(event) => {
                setPhone(event.target.value);
                clearField("phone");
              }}
            />
            {fields.phone ? <span className="field-error">{fields.phone}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Correo electrónico</span>
            <input
              type="email"
              value={email}
              maxLength={254}
              required
              placeholder="correo@ejemplo.com"
              onChange={(event) => {
                setEmail(event.target.value);
                clearField("email");
              }}
            />
            {fields.email ? <span className="field-error">{fields.email}</span> : null}
          </label>
        </div>
        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Contraseña inicial</span>
            <input
              type="password"
              value={password}
              minLength={8}
              maxLength={128}
              required
              autoComplete="new-password"
              onChange={(event) => {
                setPassword(event.target.value);
                clearField("password");
              }}
            />
            <span className="form-hint">Entre 8 y 128 caracteres.</span>
            {fields.password ? <span className="field-error">{fields.password}</span> : null}
          </label>
          <label className="form-field">
            <span className="form-field__label">Repetir contraseña (opcional)</span>
            <input
              type="password"
              value={confirmPassword}
              maxLength={128}
              autoComplete="new-password"
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                clearField("password");
              }}
            />
          </label>
        </div>
        <p className="form-hint">
          El usuario se crea con rol <strong>user</strong> y correo ya verificado. No se envía ningún
          email.
        </p>
      </form>
    </Modal>
  );
}
