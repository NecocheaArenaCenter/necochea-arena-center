import { useState } from "react";
import { archiveGame, fetchGames } from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { GameCard } from "../components/GameCard";
import { GameFormModal } from "../components/GameFormModal";
import { Panel } from "../components/Panel";
import { PlatformFormModal } from "../components/PlatformFormModal";
import { useApi } from "../useApi";
import type { Game, Platform } from "../types";

export function Games() {
  const [reloadKey, setReloadKey] = useState(0);
  const { data, loading, error } = useApi(fetchGames, [reloadKey]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gameModal, setGameModal] = useState<{ game: Game | null } | null>(null);
  const [platformModal, setPlatformModal] = useState<{ platform: Platform | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const platforms = data?.platforms ?? [];
  const activeId = selectedId ?? platforms[0]?.id ?? null;
  const activePlatform = platforms.find((platform) => platform.id === activeId) ?? null;
  const gamesForPlatform =
    data && activePlatform
      ? data.games.filter((game) => game.platform_ids.includes(activePlatform.id))
      : [];

  function reload() {
    setReloadKey((value) => value + 1);
  }

  function handlePlatformSaved(platform: Platform) {
    setPlatformModal(null);
    setSelectedId(platform.id);
    reload();
  }

  function handleGameSaved() {
    setGameModal(null);
    reload();
  }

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
      setActionError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <FetchState loading={loading} error={error} />
      {actionError ? <div className="callout callout--error">{actionError}</div> : null}
      {data ? (
        <div className="platform-layout">
          <Panel
            title="Plataformas"
            subtitle={platforms.length + " plataformas · elegí una para ver sus juegos"}
            actions={
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={() => setPlatformModal({ platform: null })}
              >
                <span className="button__plus">+</span> Crear plataforma
              </button>
            }
          >
            <div className="platform-list" role="tablist" aria-label="Plataformas">
              {platforms.map((platform) => {
                const count = data.games.filter((game) =>
                  game.platform_ids.includes(platform.id)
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
              Creá plataformas y agregá juegos con sus formatos, perspectivas y precio. Los cambios
              se guardan en la base compartida y el sitio público los lee al refrescar.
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
                <button
                  type="button"
                  className="button button--primary button--sm"
                  disabled={!activePlatform}
                  onClick={() => setGameModal({ game: null })}
                >
                  <span className="button__plus">+</span> Agregar juego
                </button>
                <button
                  type="button"
                  className="button button--sm"
                  disabled={!activePlatform}
                  onClick={() => activePlatform && setPlatformModal({ platform: activePlatform })}
                >
                  Editar plataforma
                </button>
              </div>
            }
          >
            {gamesForPlatform.length === 0 ? (
              <EmptyState
                title="Sin juegos en esta plataforma"
                hint="Agregá el primer juego con el botón de arriba."
              />
            ) : (
              <div className="games-grid">
                {gamesForPlatform.map((game) => (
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
              Archivar conserva la fila y los favoritos, pero oculta el juego del sitio público.
              Para volver a mostrarlo, editá el juego y marcá "Activo en el sitio".
            </p>
          </Panel>
        </div>
      ) : null}

      {gameModal && data ? (
        <GameFormModal
          game={gameModal.game}
          platforms={data.platforms}
          defaultPlatformId={activePlatform?.id ?? null}
          onClose={() => setGameModal(null)}
          onSaved={handleGameSaved}
        />
      ) : null}

      {platformModal ? (
        <PlatformFormModal
          platform={platformModal.platform}
          onClose={() => setPlatformModal(null)}
          onSaved={handlePlatformSaved}
        />
      ) : null}
    </div>
  );
}
