import { fetchGames } from "../api";
import { FetchState } from "../components/FetchState";
import { Panel } from "../components/Panel";
import { money } from "../format";
import { useApi } from "../useApi";
import type { Game } from "../types";

function GameCard({ game }: { game: Game }) {
  return (
    <article className="game-card">
      <header className="game-card__header">
        <div>
          <h3 className="game-card__title">{game.title}</h3>
          <p className="game-card__tagline">{game.tagline}</p>
        </div>
        <div className="game-card__badges">
          {game.is_featured === 1 ? <span className="chip chip--accent">Destacado</span> : null}
          <span className={"chip " + (game.is_active === 1 ? "chip--ok" : "chip--muted")}>
            {game.is_active === 1 ? "Activo" : "Inactivo"}
          </span>
        </div>
      </header>

      <dl className="game-card__meta">
        <div>
          <dt>Género</dt>
          <dd>
            {game.genre} / {game.subgenre}
          </dd>
        </div>
        <div>
          <dt>Partida promedio</dt>
          <dd>{game.average_match_duration}</dd>
        </div>
        <div>
          <dt>Curva de aprendizaje</dt>
          <dd>{game.learning_curve}</dd>
        </div>
        <div>
          <dt>Torneos oficiales</dt>
          <dd>{game.official_tournaments === 1 ? "Sí" : "No"}</dd>
        </div>
      </dl>

      <div className="game-card__section">
        <span className="game-card__label">Plataformas</span>
        <div className="chips">
          {game.platforms.length > 0 ? (
            game.platforms.map((platform) => (
              <span key={platform} className="chip">
                {platform}
              </span>
            ))
          ) : (
            <span className="chip chip--muted">Sin plataformas</span>
          )}
        </div>
      </div>

      <div className="game-card__section">
        <span className="game-card__label">Formatos</span>
        <div className="chips">
          {game.formats.length > 0 ? (
            game.formats.map((format) => (
              <span key={format} className="chip">
                {format}
              </span>
            ))
          ) : (
            <span className="chip chip--muted">Sin formatos</span>
          )}
        </div>
      </div>

      {game.access_note ? <p className="game-card__note">{game.access_note}</p> : null}
    </article>
  );
}

export function Games() {
  const { data, loading, error } = useApi(fetchGames, []);

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {data ? (
        <>
          <div className="grid-2 grid-2--wide">
            <Panel
              title="Catálogo de juegos"
              subtitle={data.games.length + " juegos cargados · solo lectura"}
            >
              <div className="games-grid">
                {data.games.map((game) => (
                  <GameCard key={game.id} game={game} />
                ))}
              </div>
            </Panel>

            <div className="stack">
              <Panel title="Tarifas por jugador" subtitle="Precio por hora en ARS">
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
              </Panel>

              <Panel title="Plataformas" subtitle="Catálogo activo">
                <div className="chips">
                  {data.platforms.map((platform) => (
                    <span
                      key={platform.id}
                      className={"chip " + (platform.is_active === 1 ? "chip--ok" : "chip--muted")}
                    >
                      {platform.name}
                    </span>
                  ))}
                </div>
              </Panel>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}