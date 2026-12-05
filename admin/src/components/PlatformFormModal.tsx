import { useState } from "react";
import { ApiError, createPlatform, updatePlatform } from "../api";
import type { Platform } from "../types";
import { Modal } from "./Modal";

export function PlatformFormModal({
  platform,
  onClose,
  onSaved,
}: {
  platform?: Platform | null;
  onClose: () => void;
  onSaved: (platform: Platform) => void;
}) {
  const editing = Boolean(platform);
  const [name, setName] = useState(platform?.name ?? "");
  const [position, setPosition] = useState(platform ? String(platform.position) : "");
  const [isActive, setIsActive] = useState((platform?.is_active ?? 1) === 1);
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
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        ...(position.trim() === "" ? {} : { position: Number(position) }),
        is_active: isActive ? 1 : 0,
      };
      const saved = platform
        ? await updatePlatform(platform.id, payload)
        : await createPlatform(payload);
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
      title={editing ? "Editar plataforma" : "Crear plataforma"}
      subtitle="Agrupa juegos en el catálogo público"
      onClose={onClose}
      footer={
        <div className="modal__actions">
          <button type="button" className="button" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="platform-form"
            className="button button--primary"
            disabled={submitting}
          >
            {submitting ? "Guardando..." : editing ? "Guardar cambios" : "Crear plataforma"}
          </button>
        </div>
      }
    >
      <form id="platform-form" className="form" onSubmit={submit}>
        {error ? <div className="callout callout--error">{error}</div> : null}
        <label className="form-field">
          <span className="form-field__label">Nombre</span>
          <input
            value={name}
            maxLength={80}
            required
            placeholder="Ej. Steam"
            onChange={(event) => {
              setName(event.target.value);
              clearField("name");
            }}
          />
          {fields.name ? <span className="field-error">{fields.name}</span> : null}
        </label>
        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Posición</span>
            <input
              type="number"
              min={0}
              value={position}
              onChange={(event) => {
                setPosition(event.target.value);
                clearField("position");
              }}
            />
            {fields.position ? <span className="field-error">{fields.position}</span> : null}
          </label>
          <label className="checkbox-row checkbox-row--end">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
            />
            Activa en el sitio
          </label>
        </div>
        {editing ? (
          <p className="form-hint">
            El identificador <strong>{platform?.id}</strong> no cambia.
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
