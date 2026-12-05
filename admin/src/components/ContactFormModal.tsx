import { useState } from "react";
import { ApiError, updateContact, upsertContact } from "../api";
import type { SiteContactRow } from "../types";
import { Modal } from "./Modal";

export type ContactOption = { key: string; label: string };

export function ContactFormModal({
  contact,
  options,
  onClose,
  onSaved,
}: {
  contact?: SiteContactRow | null;
  options: ContactOption[];
  onClose: () => void;
  onSaved: (contact: SiteContactRow) => void;
}) {
  const editing = Boolean(contact);
  const [key, setKey] = useState(contact?.key ?? options[0]?.key ?? "");
  const [label, setLabel] = useState(contact?.label ?? options[0]?.label ?? "");
  const [value, setValue] = useState(contact?.value ?? "");
  const [isActive, setIsActive] = useState((contact?.is_active ?? 1) === 1);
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

  function pickKey(nextKey: string) {
    setKey(nextKey);
    const option = options.find((item) => item.key === nextKey);
    if (option) setLabel(option.label);
    clearField("key");
    clearField("label");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    setSubmitting(true);
    try {
      const saved = contact
        ? await updateContact(contact.id, {
            label: label.trim(),
            value: value.trim(),
            is_active: isActive ? 1 : 0,
          })
        : await upsertContact({
            key,
            label: label.trim(),
            value: value.trim(),
            is_active: isActive ? 1 : 0,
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
      title={editing ? "Editar contacto" : "Agregar campo de contacto"}
      subtitle="Los campos activos se muestran en el sitio público"
      onClose={onClose}
      footer={
        <div className="modal__actions">
          <button type="button" className="button" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="contact-form"
            className="button button--primary"
            disabled={submitting || (!editing && options.length === 0)}
          >
            {submitting ? "Guardando..." : editing ? "Guardar cambios" : "Agregar campo"}
          </button>
        </div>
      }
    >
      <form id="contact-form" className="form" onSubmit={submit}>
        {error ? <div className="callout callout--error">{error}</div> : null}
        {!editing && options.length === 0 ? (
          <div className="callout callout--warn">
            Ya agregaste todos los campos opcionales disponibles.
          </div>
        ) : null}

        {editing ? (
          <div className="form-field">
            <span className="form-field__label">Campo</span>
            <p className="form-static">
              <strong>{contact?.label}</strong> ({contact?.key})
            </p>
          </div>
        ) : (
          <label className="form-field">
            <span className="form-field__label">Campo opcional</span>
            <select value={key} onChange={(event) => pickKey(event.target.value)}>
              {options.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
            {fields.key ? <span className="field-error">{fields.key}</span> : null}
          </label>
        )}

        <label className="form-field">
          <span className="form-field__label">Etiqueta visible</span>
          <input
            value={label}
            maxLength={60}
            required
            onChange={(event) => {
              setLabel(event.target.value);
              clearField("label");
            }}
          />
          {fields.label ? <span className="field-error">{fields.label}</span> : null}
        </label>

        <label className="form-field">
          <span className="form-field__label">Valor</span>
          <textarea
            rows={3}
            maxLength={500}
            required
            value={value}
            placeholder="URL, usuario, correo, número o texto"
            onChange={(event) => {
              setValue(event.target.value);
              clearField("value");
            }}
          />
          {fields.value ? <span className="field-error">{fields.value}</span> : null}
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          Visible en el sitio
        </label>
      </form>
    </Modal>
  );
}
