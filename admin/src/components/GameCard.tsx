import type { ReactNode } from "react";
import type { Game } from "../types";

export function GameCard({ game, actions }: { game: Game; actions?: ReactNode }) {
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
      {actions ? <div className="game-card__actions">{actions}</div> : null}
    </article>
  );
}