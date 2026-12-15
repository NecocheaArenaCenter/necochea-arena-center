import { Fragment, useState } from "react";
import {
  ApiError,
  archiveGame,
  fetchContent,
  reorderContacts,
  setContactActive,
  updatePricing,
  updateSettings,
} from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { GameCard } from "../components/GameCard";
import { GameFormModal } from "../components/GameFormModal";
import { Panel } from "../components/Panel";
import { ContactFormModal, type ContactOption } from "../components/ContactFormModal";
import { useApi } from "../useApi";
import type { Game, PricingTier, SiteContactRow, SiteSettings } from "../types";

const BASE_CONTACT_KEYS = ["address", "hours", "instagram", "whatsapp", "map"];

const OPTIONAL_CATALOG: ContactOption[] = [
  { key: "facebook", label: "Facebook" },
  { key: "tiktok", label: "TikTok" },
  { key: "email", label: "Email" },
  { key: "youtube", label: "YouTube" },
  { key: "discord", label: "Discord" },
  { key: "steam", label: "Steam" },
  { key: "x", label: "X (Twitter)" },
];

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function PricingRow({ tier, onSaved }: { tier: PricingTier; onSaved: () => void }) {
  const [label, setLabel] = useState(tier.label);
  const [price, setPrice] = useState(String(tier.hourly_price_ars));
  const [featured, setFeatured] = useState(tier.is_featured === 1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function save() {
    setSaving(true);
    setError(null);
    setFields({});
    try {
      await updatePricing(tier.player_count, {
        label: label.trim(),
        hourly_price_ars: Number(price),
        is_featured: featured ? 1 : 0,
      });
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Fragment>
      <tr>
        <td className="table__num">{tier.player_count}</td>
        <td>
          <input
            className="inline-input"
            value={label}
            maxLength={60}
            onChange={(event) => setLabel(event.target.value)}
          />
          {fields.label ? <span className="field-error">{fields.label}</span> : null}
        </td>
        <td className="table__num">
          <input
            className="inline-input inline-input--num"
            type="number"
            min={0}
            step={1}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          {fields.hourly_price_ars ? (
            <span className="field-error">{fields.hourly_price_ars}</span>
          ) : null}
        </td>
        <td>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={featured}
              onChange={(event) => setFeatured(event.target.checked)}
            />
            Destacada
          </label>
        </td>
        <td className="table__num">
          <button
            type="button"
            className="button button--sm button--primary"
            onClick={save}
            disabled={saving}
          >
            {saving ? "Guardando..." : "Guardar"}
          </button>
        </td>
      </tr>
      {error ? (
        <tr>
          <td colSpan={5}>
            <span className="field-error">{error}</span>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function SettingsForm({ settings, onSaved }: { settings: SiteSettings; onSaved: () => void }) {
  const [opening, setOpening] = useState(settings.opening_time);
  const [closing, setClosing] = useState(settings.closing_time);
  const [slot, setSlot] = useState(String(settings.slot_duration_minutes));
  const [extraHours, setExtraHours] = useState(settings.allow_admin_extra_hours === 1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFields({});
    try {
      await updateSettings({
        opening_time: opening,
        closing_time: closing,
        slot_duration_minutes: Number(slot),
        allow_admin_extra_hours: extraHours ? 1 : 0,
      });
      onSaved();
    } catch (caught) {
      if (caught instanceof ApiError) setFields(caught.fields ?? {});
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form" onSubmit={save}>
      {error ? <div className="callout callout--error">{error}</div> : null}
      <div className="form-grid">
        <label className="form-field">
          <span className="form-field__label">Apertura</span>
          <input
            type="time"
            value={opening}
            required
            onChange={(event) => setOpening(event.target.value)}
          />
          {fields.opening_time ? <span className="field-error">{fields.opening_time}</span> : null}
        </label>
        <label className="form-field">
          <span className="form-field__label">Cierre</span>
          <input
            type="time"
            value={closing}
            required
            onChange={(event) => setClosing(event.target.value)}
          />
          {fields.closing_time ? <span className="field-error">{fields.closing_time}</span> : null}
        </label>
        <label className="form-field">
          <span className="form-field__label">Duración del turno</span>
          <select value={slot} onChange={(event) => setSlot(event.target.value)}>
            <option value="30">30 minutos</option>
            <option value="45">45 minutos</option>
            <option value="60">60 minutos</option>
          </select>
          {fields.slot_duration_minutes ? (
            <span className="field-error">{fields.slot_duration_minutes}</span>
          ) : null}
        </label>
        <label className="checkbox-row checkbox-row--end">
          <input
            type="checkbox"
            checked={extraHours}
            onChange={(event) => setExtraHours(event.target.checked)}
          />
          Permitir horas extra del admin
        </label>
      </div>
      <div className="button-row">
        <button type="submit" className="button button--primary" disabled={saving}>
          {saving ? "Guardando..." : "Guardar horario"}
        </button>
      </div>
    </form>
  );
}

function TransferAliasForm({
  settings,
  onSaved,
}: {
  settings: SiteSettings;
  onSaved: () => void;
}) {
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
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  const empty = alias.trim().length === 0;

  return (
    <form className="form alias-form" onSubmit={save}>
      {error ? <div className="callout callout--error">{error}</div> : null}
      <div className="alias-form__row">
        <label className="form-field alias-form__field">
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
        <button type="submit" className="button button--primary button--sm" disabled={saving}>
          {saving ? "Guardando..." : "Guardar alias"}
        </button>
        <span className="copy-toast" aria-live="polite">
          {saved ? "Alias guardado" : ""}
        </span>
      </div>
      {empty ? (
        <p className="form-hint">
          Sin configurar · el mensaje del organizador muestra "alias a configurar".
        </p>
      ) : null}
    </form>
  );
}

export function Content() {
  const [reloadKey, setReloadKey] = useState(0);
  const { data, loading, error } = useApi(() => fetchContent(true), [reloadKey]);
  const [gameModal, setGameModal] = useState<{ game: Game | null } | null>(null);
  const [contactModal, setContactModal] = useState<{ contact: SiteContactRow | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function reload() {
    setReloadKey((value) => value + 1);
  }

  const contacts = data?.contacts ?? [];
  const availableOptional = OPTIONAL_CATALOG.filter(
    (option) => !contacts.some((contact) => contact.key === option.key)
  );

  async function handleArchive(game: Game) {
    if (!window.confirm(`Archivar "${game.title}"? La fila se conserva y solo se oculta del sitio.`)) {
      return;
    }
    setActionError(null);
    setBusyId(game.id);
    try {
      await archiveGame(game.id);
      reload();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleContact(contact: SiteContactRow) {
    setActionError(null);
    setBusyId(contact.id);
    try {
      await setContactActive(contact.id, contact.is_active === 0);
      reload();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveContact(id: string, direction: -1 | 1) {
    const index = contacts.findIndex((contact) => contact.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= contacts.length) return;
    const order = contacts.map((contact) => contact.id);
    [order[index], order[target]] = [order[target], order[index]];
    setActionError(null);
    setBusyId(id);
    try {
      await reorderContacts(order);
      reload();
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {actionError ? <div className="callout callout--error">{actionError}</div> : null}
      {data ? (
        <Fragment>
          <Panel
            title="Horario y turnos"
            subtitle="Fuente única del hero, el calendario y el bloque HORARIO"
          >
            <SettingsForm settings={data.site_settings} onSaved={reload} />
            <p className="panel__note">
              El bloque HORARIO del sitio público se deriva de estos valores. No se edita como
              texto libre en la lista de contactos.
            </p>
          </Panel>

          <div className="grid-2">
            <Panel
              title="Datos de contacto"
              subtitle="Campos base y opcionales del sitio público. El horario se edita arriba."
              actions={
                <button
                  type="button"
                  className="button button--primary button--sm"
                  disabled={availableOptional.length === 0}
                  onClick={() => setContactModal({ contact: null })}
                >
                  <span className="button__plus">+</span> Agregar campo
                </button>
              }
            >
              <div className="contact-list">
                {contacts.map((contact, index) => {
                  const isBase = BASE_CONTACT_KEYS.includes(contact.key);
                  const isDerived = contact.derived === true || contact.key === "hours";
                  return (
                    <div className="contact-row" key={contact.id}>
                      <div className="contact-row__main">
                        <div className="contact-row__heading">
                          <span className="contact-row__label">{contact.label}</span>
                          <span className="chip chip--muted">{contact.key}</span>
                          {isBase ? <span className="chip chip--accent">Base</span> : null}
                          {isDerived ? <span className="chip chip--accent">Derivado</span> : null}
                          <span
                            className={
                              "chip " + (contact.is_active === 1 ? "chip--ok" : "chip--muted")
                            }
                          >
                            {contact.is_active === 1 ? "Visible" : "Oculto"}
                          </span>
                        </div>
                        <p className="contact-row__value">{contact.value}</p>
                      </div>
                      {isDerived ? (
                        <div className="contact-row__actions">
                          <span className="contact-row__derived">Se edita en Horario y turnos</span>
                        </div>
                      ) : (
                        <div className="contact-row__actions">
                          <button
                            type="button"
                            className="icon-button"
                            aria-label="Subir"
                            disabled={index === 0 || busyId === contact.id}
                            onClick={() => handleMoveContact(contact.id, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label="Bajar"
                            disabled={index === contacts.length - 1 || busyId === contact.id}
                            onClick={() => handleMoveContact(contact.id, 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="button button--sm"
                            disabled={busyId === contact.id}
                            onClick={() => handleToggleContact(contact)}
                          >
                            {contact.is_active === 1 ? "Ocultar" : "Mostrar"}
                          </button>
                          <button
                            type="button"
                            className="button button--sm"
                            onClick={() => setContactModal({ contact })}
                          >
                            Editar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="optional-fields">
                <p className="optional-fields__label">Campos opcionales disponibles</p>
                <div className="chips">
                  {availableOptional.length === 0 ? (
                    <span className="chip chip--muted">Todos agregados</span>
                  ) : (
                    availableOptional.map((field) => (
                      <span key={field.key} className="chip chip--muted">
                        {field.label}
                      </span>
                    ))
                  )}
                </div>
                <p className="panel__note">
                  Los cinco campos base siempre existen: se pueden editar u ocultar, nunca borrar.
                  Los opcionales se agregan desde el catálogo y se ocultan sin eliminarse.
                </p>
              </div>
            </Panel>

            <div className="stack">
              <Panel title="Top 5 juegos favoritos" subtitle="Agregado de favoritos de perfiles">
              {data.favorites.length === 0 ? (
                <EmptyState
                  title="Sin favoritos registrados"
                  hint="Cuando los perfiles marquen juegos favoritos, el ranking aparece acá."
                />
              ) : (
                <ol className="favorites-list">
                  {data.favorites.map((favorite, index) => (
                    <li key={favorite.game_id} className="favorite-row">
                      <span className="favorite-rank">{index + 1}</span>
                      <span className="favorite-title">{favorite.title}</span>
                      <span className="favorite-count">
                        {favorite.count} {favorite.count === 1 ? "favorito" : "favoritos"}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
                <p className="panel__note">
                  {data.favoritesIncludeDemo
                    ? "La base local es 100% demo: este agregado incluye perfiles demo. En producción se excluyen por defecto."
                    : "Agregado sobre perfiles reales (los demo se excluyen)."}
                </p>
              </Panel>
              <Panel
                title="Alias de transferencia"
                subtitle="site_settings.transfer_alias · lo usa el mensaje del organizador"
              >
                <TransferAliasForm settings={data.site_settings} onSaved={reload} />
              </Panel>
            </div>
          </div>

          <Panel title="Tarifas por jugador" subtitle="Precio por hora en ARS · editá y destacá una">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th className="table__num">Jugadores</th>
                    <th>Etiqueta</th>
                    <th className="table__num">Por hora</th>
                    <th>Destacada</th>
                    <th className="table__num">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pricing.map((tier) => (
                    <PricingRow
                      key={`${tier.player_count}:${tier.label}:${tier.hourly_price_ars}:${tier.is_featured}`}
                      tier={tier}
                      onSaved={reload}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="panel__note">
              Solo una tarifa puede estar destacada. Al destacar otra, la anterior se desmarca
              automáticamente. Las reservas históricas conservan su precio aplicado.
            </p>
          </Panel>

          <Panel
            title="Juegos del catálogo"
            subtitle={data.games.length + " juegos cargados · edición y archivo"}
            actions={
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={() => setGameModal({ game: null })}
              >
                <span className="button__plus">+</span> Agregar juego
              </button>
            }
          >
            {data.games.length === 0 ? (
              <EmptyState title="Sin juegos" hint="Agregá el primer juego del catálogo." />
            ) : (
              <div className="games-grid">
                {data.games.map((game) => (
                  <GameCard
                    key={game.id}
                    game={game}
                    actions={
                      <div className="game-card__actions-row">
                        <button
                          type="button"
                          className="button button--sm"
                          onClick={() => setGameModal({ game })}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="button button--sm button--danger"
                          disabled={game.is_active === 0 || busyId === game.id}
                          onClick={() => handleArchive(game)}
                        >
                          {busyId === game.id ? "Archivando..." : "Archivar"}
                        </button>
                      </div>
                    }
                  />
                ))}
              </div>
            )}
            <p className="panel__note">
              Archivar oculta el juego del sitio sin borrar la fila. El catálogo público se actualiza
              al refrescar la página.
            </p>
          </Panel>


        </Fragment>
      ) : null}

      {gameModal && data ? (
        <GameFormModal
          game={gameModal.game}
          platforms={data.platforms}
          defaultPlatformId={null}
          onClose={() => setGameModal(null)}
          onSaved={() => {
            setGameModal(null);
            reload();
          }}
        />
      ) : null}

      {contactModal ? (
        <ContactFormModal
          contact={contactModal.contact}
          options={availableOptional}
          onClose={() => setContactModal(null)}
          onSaved={() => {
            setContactModal(null);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
