import { useState } from "react";
import { ApiError, updateUserIdentity, updateUserPhone } from "../api";
import { downloadContact, normalizeContactPhone } from "../contact";
import { shortDate } from "../format";
import type { Profile, UpdateUserIdentityResult, UpdateUserPhoneResult } from "../types";
import { Modal } from "./Modal";

// Mirrors lib/messages/phone.mjs splitStoredPhone for prefilling the edit form.
const AREA_CODES_4 = new Set([
  "2261", "2262", "2264", "2265", "2266", "2267", "2268",
  "2202", "2203", "2221", "2224", "2225", "2226", "2227", "2228",
  "2231", "2232", "2233", "2234", "2235", "2236",
]);

const AREA_CODES_3 = new Set([
  "220", "221", "223", "230", "236", "237", "249",
  "260", "261", "263", "264", "266", "280", "291", "292", "294", "297", "298", "299",
  "341", "342", "343", "345", "348", "349", "351", "353", "358",
  "362", "364", "370", "371", "372", "376", "379", "380", "381", "383", "385", "387", "388", "389",
]);

function splitStoredPhone(value: string | null | undefined): { area: string; number: string } | null {
  if (!value) return null;
  let digits = String(value).replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("54")) {
    digits = digits.slice(2);
    if (digits.startsWith("9")) digits = digits.slice(1);
  } else if (digits.startsWith("0")) {
    const local = /^(\d{2,4})15(\d{6,8})$/.exec(digits.slice(1));
    digits = local ? local[1] + local[2] : digits.slice(1);
  } else if (digits.startsWith("9") && digits.length === 11) {
    digits = digits.slice(1);
  }
  if (digits.length !== 10) return null;
  const area4 = digits.slice(0, 4);
  if (AREA_CODES_4.has(area4)) return { area: area4, number: digits.slice(4) };
  const area3 = digits.slice(0, 3);
  if (AREA_CODES_3.has(area3)) return { area: area3, number: digits.slice(3) };
  if (digits.startsWith("11")) return { area: "11", number: digits.slice(2) };
  return { area: area3, number: digits.slice(3) };
}

function countLabel(count: number): string {
  return count === 1 ? "1 reserva" : count + " reservas";
}

export function UserDetailModal({
  profile,
  onClose,
  onReset,
  onRecover,
  onPhoneUpdated,
  onIdentityUpdated,
}: {
  profile: Profile;
  onClose: () => void;
  onReset: (profile: Profile) => void;
  onRecover: (profile: Profile) => void;
  onPhoneUpdated: (result: UpdateUserPhoneResult) => void;
  onIdentityUpdated: (result: UpdateUserIdentityResult) => void;
}) {
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneArea, setPhoneArea] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneSaved, setPhoneSaved] = useState(false);
  const [editingIdentity, setEditingIdentity] = useState(false);
  const [identityUsername, setIdentityUsername] = useState("");
  const [identityFullName, setIdentityFullName] = useState("");
  const [savingIdentity, setSavingIdentity] = useState(false);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [identityErrorField, setIdentityErrorField] = useState<
    "username" | "full_name" | null
  >(null);
  const [identitySaved, setIdentitySaved] = useState(false);
  const played = profile.games_played ?? [];
  const contactPhone = normalizeContactPhone(profile.phone);

  function startEditIdentity() {
    setIdentityUsername(profile.username);
    setIdentityFullName(profile.full_name);
    setIdentityError(null);
    setIdentityErrorField(null);
    setIdentitySaved(false);
    setEditingIdentity(true);
  }

  function cancelEditIdentity() {
    setEditingIdentity(false);
    setIdentityError(null);
    setIdentityErrorField(null);
  }

  function clearIdentityError(field: "username" | "full_name") {
    if (identityErrorField === null || identityErrorField === field) {
      setIdentityError(null);
      setIdentityErrorField(null);
    }
  }

  async function saveIdentity(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingIdentity(true);
    setIdentityError(null);
    setIdentityErrorField(null);
    try {
      const result = await updateUserIdentity(profile.id, {
        username: identityUsername.trim(),
        full_name: identityFullName.trim(),
      });
      onIdentityUpdated(result);
      setEditingIdentity(false);
      setIdentitySaved(true);
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.fields?.username) {
          setIdentityErrorField("username");
          setIdentityError(caught.fields.username);
        } else if (caught.fields?.full_name) {
          setIdentityErrorField("full_name");
          setIdentityError(caught.fields.full_name);
        } else {
          setIdentityErrorField(null);
          setIdentityError(caught.message);
        }
      } else {
        setIdentityErrorField(null);
        setIdentityError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setSavingIdentity(false);
    }
  }

  function startEditPhone() {
    const parts = splitStoredPhone(profile.phone);
    setPhoneArea(parts?.area ?? "");
    setPhoneNumber(parts?.number ?? "");
    setPhoneError(null);
    setPhoneSaved(false);
    setEditingPhone(true);
  }

  function cancelEditPhone() {
    setEditingPhone(false);
    setPhoneError(null);
  }

  async function savePhone(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPhone(true);
    setPhoneError(null);
    try {
      const result = await updateUserPhone(profile.id, {
        phone_area: phoneArea.trim(),
        phone_number: phoneNumber.trim(),
      });
      onPhoneUpdated(result);
      setEditingPhone(false);
      setPhoneSaved(true);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setPhoneError(caught.fields?.phone ?? caught.message);
      } else {
        setPhoneError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setSavingPhone(false);
    }
  }

  async function copyPhone() {
    if (!contactPhone) return;
    try {
      await navigator.clipboard.writeText("+" + contactPhone);
      setCopiedPhone(true);
      window.setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      setCopiedPhone(false);
    }
  }
  const favorites = profile.favorite_games ?? [];
  const hasAccount = profile.is_demo !== 1 && profile.email !== null;

  return (
    <Modal
      title={"@" + profile.username}
      subtitle={profile.full_name}
      onClose={onClose}
      className="modal--wide"
    >
      <div className="user-detail">
        <section className="user-detail__block" aria-labelledby="user-detail-data">
          <h3 className="user-detail__title" id="user-detail-data">
            Datos
          </h3>
          <dl className="user-detail__dl">
            <div className="user-detail__row">
              <dt>Usuario</dt>
              <dd>
                <span className="table__primary">@{profile.username}</span>
                {profile.role === "admin" ? (
                  <span className="chip chip--accent chip--inline">Admin</span>
                ) : null}
                {profile.is_demo === 1 ? (
                  <span className="chip chip--muted chip--inline">demo</span>
                ) : null}
              </dd>
            </div>
            <div className="user-detail__row">
              <dt>Nombre</dt>
              <dd>
                <div className="user-detail__identity">
                  <span>{profile.full_name}</span>
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={startEditIdentity}
                    disabled={editingIdentity || savingIdentity}
                  >
                    Editar usuario y nombre
                  </button>
                </div>
                {editingIdentity ? (
                  <form className="user-detail__identity-form" onSubmit={saveIdentity}>
                    <div className="form-grid">
                      <div className="form-field">
                        <label className="form-field__label" htmlFor="user-identity-username">
                          Usuario
                        </label>
                        <input
                          id="user-identity-username"
                          value={identityUsername}
                          maxLength={24}
                          required
                          autoComplete="username"
                          disabled={savingIdentity}
                          onChange={(event) => {
                            setIdentityUsername(event.target.value);
                            clearIdentityError("username");
                          }}
                        />
                      </div>
                      <div className="form-field">
                        <label className="form-field__label" htmlFor="user-identity-full-name">
                          Nombre completo
                        </label>
                        <input
                          id="user-identity-full-name"
                          value={identityFullName}
                          maxLength={100}
                          required
                          autoComplete="name"
                          disabled={savingIdentity}
                          onChange={(event) => {
                            setIdentityFullName(event.target.value);
                            clearIdentityError("full_name");
                          }}
                        />
                      </div>
                    </div>
                    {identityError ? (
                      <p className="field-error" role="alert">
                        {identityError}
                      </p>
                    ) : null}
                    <div className="user-detail__actions">
                      <button
                        type="submit"
                        className="button button--primary button--sm"
                        disabled={savingIdentity}
                      >
                        {savingIdentity ? "Guardando..." : "Guardar"}
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--sm"
                        onClick={cancelEditIdentity}
                        disabled={savingIdentity}
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                ) : null}
                {identitySaved ? (
                  <p className="form-hint" role="status">
                    Datos actualizados.
                  </p>
                ) : null}
              </dd>
            </div>
            <div className="user-detail__row">
              <dt>Correo</dt>
              <dd>{profile.email ?? "-"}</dd>
            </div>
            <div className="user-detail__row">
              <dt>Teléfono</dt>
              <dd>
                <div className="user-detail__phone">
                  <span>{profile.phone_display || "-"}</span>
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={startEditPhone}
                    disabled={editingPhone || savingPhone}
                  >
                    Editar teléfono
                  </button>
                </div>
                {editingPhone ? (
                  <form className="user-detail__phone-form" onSubmit={savePhone}>
                    <div className="form-grid">
                      <div className="form-field">
                        <label className="form-field__label" htmlFor="user-phone-area">
                          Código de área
                        </label>
                        <input
                          id="user-phone-area"
                          value={phoneArea}
                          maxLength={4}
                          required
                          placeholder="2262"
                          inputMode="numeric"
                          autoComplete="tel-area-code"
                          disabled={savingPhone}
                          onChange={(event) => {
                            setPhoneArea(event.target.value);
                            setPhoneError(null);
                          }}
                        />
                      </div>
                      <div className="form-field">
                        <label className="form-field__label" htmlFor="user-phone-number">
                          Número (sin 15)
                        </label>
                        <input
                          id="user-phone-number"
                          value={phoneNumber}
                          maxLength={8}
                          required
                          placeholder="217319"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          disabled={savingPhone}
                          onChange={(event) => {
                            setPhoneNumber(event.target.value);
                            setPhoneError(null);
                          }}
                        />
                      </div>
                    </div>
                    {phoneError ? (
                      <p className="field-error" role="alert">
                        {phoneError}
                      </p>
                    ) : null}
                    <div className="user-detail__actions">
                      <button
                        type="submit"
                        className="button button--primary button--sm"
                        disabled={savingPhone}
                      >
                        {savingPhone ? "Guardando..." : "Guardar"}
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--sm"
                        onClick={cancelEditPhone}
                        disabled={savingPhone}
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                ) : null}
                {phoneSaved ? (
                  <p className="form-hint" role="status">
                    Teléfono actualizado.
                  </p>
                ) : null}
              </dd>
            </div>
            <div className="user-detail__row">
              <dt>Alta</dt>
              <dd>{shortDate(profile.created_at.slice(0, 10))}</dd>
            </div>
          </dl>

          {contactPhone ? (
            <div className="user-detail__actions">
              <button
                type="button"
                className="button button--sm"
                title="Descargar contacto (.vcf)"
                onClick={() =>
                  downloadContact({
                    fullName: profile.full_name,
                    username: profile.username,
                    phone: profile.phone,
                  })
                }
              >
                Descargar contacto
              </button>
              <button type="button" className="button button--sm" onClick={copyPhone}>
                {copiedPhone ? "Copiado ✓" : "Copiar número"}
              </button>
            </div>
          ) : null}
          {contactPhone ? (
            <p className="form-hint">
              Importá el .vcf en la agenda del teléfono para que WhatsApp Web/Desktop muestre el
              nombre: WhatsApp no crea contactos desde un link.
            </p>
          ) : null}

          <div className="user-detail__password">
            <span className="form-field__label">Contraseña</span>
            <div className="password-cell">
              {hasAccount ? (
                <span className="password-mask">{"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"}</span>
              ) : (
                <span className="detail-muted">Sin contraseña (perfil demo)</span>
              )}
              {profile.must_change_password === 1 ? (
                <span className="chip chip--warn">cambio pendiente</span>
              ) : null}
            </div>
            {hasAccount ? (
              <div className="user-detail__actions">
                <button
                  type="button"
                  className="button button--ghost button--sm"
                  onClick={() => onReset(profile)}
                >
                  Resetear contraseña
                </button>
                <button
                  type="button"
                  className="button button--ghost button--sm"
                  onClick={() => onRecover(profile)}
                >
                  Enviar recuperación
                </button>
              </div>
            ) : (
              <p className="form-hint">Los perfiles demo no tienen cuenta ni contraseña.</p>
            )}
          </div>
        </section>

        <section className="user-detail__block" aria-labelledby="user-detail-games">
          <h3 className="user-detail__title" id="user-detail-games">
            Juegos
          </h3>

          <div className="user-detail__games">
            <h4 className="user-detail__subtitle">Jugados</h4>
            {played.length > 0 ? (
              <table className="user-games">
                <thead>
                  <tr>
                    <th>Juego</th>
                    <th>Reservas</th>
                    <th>Último</th>
                  </tr>
                </thead>
                <tbody>
                  {played.map((game) => (
                    <tr key={game.game_id}>
                      <td>
                        <span className="user-games__title">{game.title}</span>
                        {game.is_active === 0 ? (
                          <span className="chip chip--muted chip--inline">archivado</span>
                        ) : null}
                      </td>
                      <td className="table__nowrap">{countLabel(game.count)}</td>
                      <td className="table__nowrap">
                        {game.last_played ? shortDate(game.last_played.slice(0, 10)) : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="detail-muted">Todavía no jugó ningún juego en reservas.</p>
            )}
          </div>

          <div className="user-detail__games">
            <h4 className="user-detail__subtitle">Favoritos</h4>
            {favorites.length > 0 ? (
              <div className="chip-list">
                {favorites.map((game) => (
                  <span key={game.game_id} className="chip">
                    {game.title}
                    {game.is_active === 0 ? (
                      <span className="chip chip--muted chip--inline">archivado</span>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : (
              <p className="detail-muted">Sin juegos favoritos.</p>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}