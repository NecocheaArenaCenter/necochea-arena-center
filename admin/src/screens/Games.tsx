import { useState } from "react";
import { fetchGames } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { GameCard } from "../components/GameCard";
import { Panel } from "../components/Panel";
import { useApi } from "../useApi";

export function Games() {
  const { data, loading, error } = useApi(fetchGames, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const platforms = data?.platforms ?? [];
  const activeId = selectedId ?? platforms[0]?.id ?? null;
  const activePlatform = platforms.find((platform) => platform.id === activeId) ?? null;
  const gamesForPlatform =
    data && activePlatform
      ? data.games.filter((game) => game.platforms.includes(activePlatform.name))
      : [];

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {data ? (
        <div className="platform-layout">
          <Panel
            title="Plataformas"
            subtitle={platforms.length + " plataformas · elegí una para ver sus juegos"}
          >
            <div className="platform-list" role="tablist" aria-label="Plataformas">
              {platforms.map((platform) => {
                const count = data.games.filter((game) =>
                  game.platforms.includes(platform.name)
                ).length;
                const isActive = platform.id === activeId;
                return (
                  <button
                    key={platform.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={"platform-item" + (isActive ? " platform-item--active" : "")}
                    onClick={() => setSelectedId(platform.id)}
                  >
                    <span className="platform-item__name">{platform.name}</span>
                    <span className="platform-item__meta">
                      {count} {count === 1 ? "juego" : "juegos"}
                      {platform.is_active === 0 ? " · inactiva" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="panel__note">
              Vista de solo lectura sobre el catálogo local. Las plataformas agrupan los juegos
              cargados en la base.
            </p>
          </Panel>

          <Panel
            title={activePlatform ? activePlatform.name : "Juegos"}
            subtitle={
              activePlatform
                ? gamesForPlatform.length +
                  (gamesForPlatform.length === 1 ? " juego" : " juegos") +
                  " en esta plataforma"
                : "Sin plataformas"
            }
            actions={
              <div className="button-row">
                <button type="button" className="button" disabled aria-disabled="true">
                  Agregar juego
                </button>
                <button type="button" className="button" disabled aria-disabled="true">
                  Crear plataforma
                </button>
              </div>
            }
          >
            <p className="inline-note">
              Próxima tanda: requiere API de escritura. No se pueden agregar juegos ni crear
              plataformas desde este panel.
            </p>
            {gamesForPlatform.length === 0 ? (
              <EmptyState
                title="Sin juegos en esta plataforma"
                hint="El catálogo local no tiene juegos asociados a esta plataforma."
              />
            ) : (
              <div className="games-grid">
                {gamesForPlatform.map((game) => (
                  <GameCard key={game.id} game={game} />
                ))}
              </div>
            )}
          </Panel>
        </div>
      ) : null}
    </div>
  );
}