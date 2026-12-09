import { Fragment, useState } from "react";
import {
  ApiError,
  fetchMessageTemplates,
  fetchSettings,
  resetMessageTemplate,
  updateMessageTemplate,
  updateSettings,
} from "../api";
import { CopyButton } from "../components/CopyButton";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { useApi } from "../useApi";
import type { MessageTemplate, SiteSettings } from "../types";

const CATEGORY_LABELS: Record<string, string> = {
  cuenta: "Cuenta",
  reservas: "Reservas",
};

const CATEGORY_ORDER = ["cuenta", "reservas"];

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function parsePlaceholders(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // fall through to the comma-separated fallback
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function copyPayload(template: MessageTemplate): string {
  if (template.channel === "email" && template.subject) {
    return "Asunto: " + template.subject + "\n\n" + template.body;
  }
  return template.body;
}

function TemplateCard({
  template,
  onSaved,
}: {
  template: MessageTemplate;
  onSaved: () => void;
}) {
  const placeholders = parsePlaceholders(template.placeholders);
  const allowed = template.allowed_placeholders ?? [];
  const required = template.required_placeholders ?? [];
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(template.body);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function startEditing() {
    setBody(template.body);
    setError(null);
    setNotice(null);
    setEditing(true);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateMessageTemplate(template.key, body);
      setBody(updated.body);
      setEditing(false);
      setNotice("Plantilla guardada.");
      onSaved();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setSaving(false);
    }
  }

  async function restore() {
    setResetting(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await resetMessageTemplate(template.key);
      setBody(updated.body);
      setEditing(false);
      setNotice("Plantilla restaurada al valor por defecto.");
      onSaved();
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setResetting(false);
    }
  }

  return (
    <article className="message-card">
      <header className="message-card__header">
        <div>
          <h3 className="message-card__title">{template.name}</h3>
          <span className="message-card__key">{template.key}</span>
        </div>
        <span
          className={"chip " + (template.channel === "email" ? "chip--muted" : "chip--accent")}
        >
          {template.channel === "email" ? "Email (solo copia)" : "Copiar / WhatsApp"}
        </span>
      </header>
      {template.channel === "email" && template.subject ? (
        <p className="message-card__subject">
          <span className="message-card__label">Asunto:</span> {template.subject}
        </p>
      ) : null}

      {editing ? (
        <label className="form-field">
          <span className="form-field__label">Cuerpo de la plantilla</span>
          <textarea
            value={body}
            rows={6}
            maxLength={4000}
            onChange={(event) => setBody(event.target.value)}
          />
        </label>
      ) : (
        <pre className="message-preview">{template.body}</pre>
      )}

      <div className="chips">
        {placeholders.map((placeholder) => (
          <span key={placeholder} className="chip chip--muted">
            {"{" + placeholder + "}"}
          </span>
        ))}
      </div>

      <p className="form-hint">
        Placeholders permitidos:{" "}
        {allowed.length === 0
          ? "ninguno"
          : allowed
              .map((placeholder) =>
                required.includes(placeholder)
                  ? "{" + placeholder + "}*"
                  : "{" + placeholder + "}"
              )
              .join(" ")}
        {required.length > 0 ? " · * obligatorio" : ""}
      </p>

      {error ? <div className="callout callout--error">{error}</div> : null}
      {notice ? <div className="callout">{notice}</div> : null}

      <div className="message-card__actions">
        {editing ? (
          <>
            <button
              type="button"
              className="button button--sm button--primary"
              onClick={save}
              disabled={saving || resetting}
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
            <button
              type="button"
              className="button button--sm"
              onClick={() => setEditing(false)}
              disabled={saving || resetting}
            >
              Cancelar
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="button button--sm"
              onClick={startEditing}
              disabled={resetting}
            >
              Editar
            </button>
            <button
              type="button"
              className="button button--sm button--ghost"
              onClick={restore}
              disabled={resetting}
            >
              {resetting ? "Restaurando..." : "Restaurar por defecto"}
            </button>
            <CopyButton text={copyPayload(template)} />
          </>
        )}
      </div>
    </article>
  );
}

function AliasForm({ settings, onSaved }: { settings: SiteSettings; onSaved: () => void }) {
  const [alias, setAlias] = useState(settings.transfer_alias);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateSettings({ transfer_alias: alias.trim() });
      onSaved();
      setSaved(true);
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setSaving(false);
    }
  }

  const empty = alias.trim().length === 0;
  return (
    <Fragment>
      <form className="form" onSubmit={save}>
        {error ? <div className="callout callout--error">{error}</div> : null}
        <label className="form-field">
          <span className="form-field__label">Alias de transferencia</span>
          <input
            value={alias}
            maxLength={100}
            placeholder="Ej. necochea.arena.mp"
            onChange={(event) => {
              setAlias(event.target.value);
              setSaved(false);
            }}
          />
        </label>
        <div className="copy-row">
          <button type="submit" className="button button--primary" disabled={saving}>
            {saving ? "Guardando..." : "Guardar alias"}
          </button>
          <span className="copy-toast" aria-live="polite">
            {saved ? "Alias guardado" : ""}
          </span>
        </div>
      </form>
      {empty ? (
        <div className="callout callout--warn">
          Sin alias configurado, el mensaje del organizador muestra "alias a configurar".
        </div>
      ) : null}
    </Fragment>
  );
}

export function Mensajes() {
  const [reloadKey, setReloadKey] = useState(0);
  const templatesState = useApi(fetchMessageTemplates, [reloadKey]);
  const settingsState = useApi(fetchSettings, [reloadKey]);
  const templates = templatesState.data ?? [];
  const settings = settingsState.data;

  function reload() {
    setReloadKey((value) => value + 1);
  }

  const categories = CATEGORY_ORDER.filter((category) =>
    templates.some((template) => template.category === category)
  ).concat(
    [...new Set(templates.map((template) => template.category))].filter(
      (category) => CATEGORY_ORDER.indexOf(category) < 0
    )
  );

  return (
    <Fragment>
      <FetchState loading={templatesState.loading} error={templatesState.error} />
      {settingsState.error ? (
        <div className="callout callout--error">
          No se pudieron leer los ajustes: {settingsState.error}
        </div>
      ) : null}

      {settings ? (
        <Panel
          title="Alias de transferencia"
          subtitle="site_settings.transfer_alias · lo usa el mensaje del organizador"
        >
          <AliasForm settings={settings} onSaved={reload} />
        </Panel>
      ) : null}

      {categories.map((category) => (
        <Panel
          key={category}
          title={"Mensajes · " + (CATEGORY_LABELS[category] ?? category)}
          subtitle="Plantillas editables de WhatsApp: corregí el cuerpo, respetá los placeholders obligatorios y restaurá el valor por defecto cuando haga falta."
        >
          <div className="message-cards">
            {templates
              .filter((template) => template.category === category)
              .sort((a, b) => a.position - b.position)
              .map((template) => (
                <TemplateCard key={template.id} template={template} onSaved={reload} />
              ))}
          </div>
        </Panel>
      ))}

      {!templatesState.loading && !templatesState.error && templates.length === 0 ? (
        <Panel title="Mensajes" subtitle="Catálogo vacío">
          <p className="panel__note">
            No hay plantillas cargadas. Verificá que las migraciones estén aplicadas (npm run
            db:setup).
          </p>
        </Panel>
      ) : null}
    </Fragment>
  );
}
