import { Fragment } from "react";
import { fetchContent } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { GameCard } from "../components/GameCard";
import { Panel } from "../components/Panel";
import { SettingRow } from "../components/SettingRow";
import { money } from "../format";
import { useApi } from "../useApi";

const OPTIONAL_CONTACT_FIELDS = [
  "Facebook",
  "TikTok",
  "Email",
  "YouTube",
  "Discord",
  "Steam",
  "X/Twitter",
];

export function Content() {
  const { data, loading, error } = useApi(() => fetchContent(true), []);

  const alias = data?.site_settings.transfer_alias.trim() ?? "";
  const aliasLabel = alias.length > 0 ? alias : "sin configurar";
  const message =
    "Buenos días! juan, realizaste una reserva para jugar con pedro, luis. " +
    "Te recordamos que para confirmar la reserva tenés que abonar " +
    money(20000) +
    " a este alias: " +
    aliasLabel +
    ". Una vez confirmada la misma se cambiará el estado de las PCs en el calendario " +
    "online. Gracias por elegirnos.";

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {data ? (
        <Fragment>
          <div className="grid-2">
            <Panel
              title="Datos de contacto y horarios"
              subtitle="Campos base del sitio público · solo lectura"
            >
              <div className="settings-list">
                <SettingRow label="Dirección" value={data.contact.address} />
                <SettingRow label="Horario" value={data.contact.hours} />
                <SettingRow label="Instagram" value={data.contact.instagram} />
                <SettingRow label="WhatsApp" value={data.contact.whatsapp} />
                <SettingRow label="Mapa" value={data.contact.map} />
              </div>

              <div className="optional-fields">
                <div className="button-row">
                  <button type="button" className="button" disabled aria-disabled="true">
                    Agregar campo
                  </button>
                </div>
                <p className="optional-fields__label">Campos opcionales disponibles</p>
                <div className="chips">
                  {OPTIONAL_CONTACT_FIELDS.map((field) => (
                    <span key={field} className="chip chip--muted">
                      {field}
                    </span>
                  ))}
                </div>
                <p className="panel__note">
                  Próxima tanda: modelo flexible de contactos. No se guardan campos adicionales
                  en esta versión de solo lectura.
                </p>
              </div>
            </Panel>

            <Panel
              title="Top 5 juegos favoritos"
              subtitle="Agregado de favoritos de perfiles"
            >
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
          </div>

          <div className="grid-2">
            <Panel
              title="Alias de transferencia"
              subtitle="site_settings.transfer_alias · solo lectura"
            >
              <div className="settings-list">
                <SettingRow
                  label="Alias"
                  value={aliasLabel}
                  hint={alias.length === 0 ? "Configurar para habilitar transferencias" : undefined}
                />
              </div>
              <p className="panel__note">
                MercadoPago no está implementado: el pago por transferencia se coordina
                manualmente. La carga del alias llega con el admin completo de F2+.
              </p>
            </Panel>

            <Panel
              title="Mensaje de reserva"
              subtitle="Preview de la plantilla de copiar/pegar del organizador"
            >
              <pre className="message-preview">{message}</pre>
              <div className="message-meta">
                <span className="chip chip--muted">{"{organizador}"}</span>
                <span className="chip chip--muted">{"{lista_jugadores}"}</span>
                <span className="chip chip--muted">{"{monto}"}</span>
                <span className={"chip " + (alias.length > 0 ? "chip--ok" : "chip--warn")}>
                  {"{alias}"} = {aliasLabel}
                </span>
              </div>
              {alias.length === 0 ? (
                <p className="callout callout--warn">
                  El alias está vacío: la plantilla lo muestra como "sin configurar" y la opción
                  transferencia permanece deshabilitada.
                </p>
              ) : null}
            </Panel>
          </div>

          <Panel title="Tarifas por jugador" subtitle="Precio por hora en ARS · movido desde Juegos">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Jugadores</th>
                    <th className="table__num">Por hora</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pricing.map((tier) => (
                    <tr key={tier.player_count}>
                      <td>
                        <span className="table__primary">{tier.label}</span>
                        {tier.is_featured === 1 ? (
                          <span className="chip chip--accent chip--inline">Destacada</span>
                        ) : null}
                      </td>
                      <td className="table__num table__nowrap">{money(tier.hourly_price_ars)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="panel__note">
              Las tarifas se guardan en pricing_tiers. La edición llega con el CMS (F2+); acá
              solo se muestran los valores vigentes.
            </p>
          </Panel>

          <Panel
            title="Juegos del catálogo"
            subtitle={data.games.length + " juegos cargados · solo lectura"}
          >
            <div className="games-grid">
              {data.games.map((game) => (
                <GameCard key={game.id} game={game} />
              ))}
            </div>
            <p className="panel__note">
              Las tarjetas de juego se mostrarán en el sitio público. La edición de textos,
              imágenes y orden llega con el CMS de F2+.
            </p>
          </Panel>
        </Fragment>
      ) : null}
    </div>
  );
}