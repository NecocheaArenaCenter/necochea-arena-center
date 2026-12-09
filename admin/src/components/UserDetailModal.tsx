import { shortDate } from "../format";
import type { Profile } from "../types";
import { Modal } from "./Modal";

function countLabel(count: number): string {
  return count === 1 ? "1 reserva" : count + " reservas";
}

export function UserDetailModal({
  profile,
  onClose,
  onReset,
  onRecover,
}: {
  profile: Profile;
  onClose: () => void;
  onReset: (profile: Profile) => void;
  onRecover: (profile: Profile) => void;
}) {
  const played = profile.games_played ?? [];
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
              <dd>{profile.full_name}</dd>
            </div>
            <div className="user-detail__row">
              <dt>Correo</dt>
              <dd>{profile.email ?? "-"}</dd>
            </div>
            <div className="user-detail__row">
              <dt>Teléfono</dt>
              <dd>{profile.phone_display || "-"}</dd>
            </div>
            <div className="user-detail__row">
              <dt>Alta</dt>
              <dd>{shortDate(profile.created_at.slice(0, 10))}</dd>
            </div>
          </dl>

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