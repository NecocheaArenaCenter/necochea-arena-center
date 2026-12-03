"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { OPEN_AUTH_DIALOG_EVENT } from "@/app/auth-dialog-events";
import { toggleGameFavoriteAction } from "@/app/favorites/actions";
import type { Game, GameFavorite, Platform } from "@/lib/mock-db/types";

type GameCatalogProps = {
  games: readonly Game[];
  platforms: readonly Platform[];
  favorites: readonly GameFavorite[];
  favoriteProfileId: string | null;
};

function getGamesForPlatform(games: readonly Game[], platformId: string) {
  return games.filter((game) => game.platformIds.includes(platformId));
}

type GameCardArtworkProps = {
  game: Game;
  sizes: string;
  alt?: string;
};

function GameCardArtwork({ game, sizes, alt = "" }: GameCardArtworkProps) {
  return (
    <Image
      className="game-card__artwork"
      src={game.imagePath}
      alt={alt}
      fill
      sizes={sizes}
    />
  );
}

type GameFavoriteButtonProps = {
  game: Game;
  count: number;
  isFavorite: boolean;
  favoriteProfileId: string | null;
  variant?: "card" | "detail";
};

function GameFavoriteButton({
  game,
  count,
  isFavorite,
  favoriteProfileId,
  variant = "card",
}: GameFavoriteButtonProps) {
  const isEnabled = favoriteProfileId !== null;
  const favoriteCountLabel = `${count} ${count === 1 ? "favorito" : "favoritos"}`;

  return (
    <form action={toggleGameFavoriteAction}>
      <input type="hidden" name="gameId" value={game.id} />
      <button
        className={`game-favorite-button${isFavorite ? " is-favorite" : ""}${variant === "detail" ? " game-favorite-button--detail" : ""}`}
        type="submit"
        aria-label={
          isEnabled
            ? `${isFavorite ? "Quitar" : "Agregar"} ${game.title} ${isFavorite ? "de" : "a"} favoritos. ${favoriteCountLabel}`
            : `Los favoritos de ${game.title} todavía no están disponibles. ${favoriteCountLabel}`
        }
        aria-pressed={isFavorite}
        disabled={!isEnabled}
        title={isEnabled ? undefined : "Ingresá para guardar tus juegos favoritos"}
      >
        <span aria-hidden="true">{isFavorite ? "♥" : "♡"}</span>
        <span>{count}</span>
      </button>
    </form>
  );
}

export default function GameCatalog({
  games,
  platforms,
  favorites,
  favoriteProfileId,
}: GameCatalogProps) {
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const gameDialogRef = useRef<HTMLDialogElement>(null);
  const favoriteCounts = new Map<string, number>();

  for (const favorite of favorites) {
    favoriteCounts.set(favorite.gameId, (favoriteCounts.get(favorite.gameId) ?? 0) + 1);
  }

  const popularGames = games
    .map((game, index) => ({
      game,
      index,
      count: favoriteCounts.get(game.id) ?? 0,
    }))
    .sort((left, right) => right.count - left.count || left.index - right.index)
    .slice(0, 5)
    .map(({ game }) => game);
  const selectedPlatform = platforms.find(({ id }) => id === selectedPlatformId);
  const platformGames = selectedPlatform
    ? getGamesForPlatform(games, selectedPlatform.id)
    : [];
  const selectedGame = games.find(({ id }) => id === selectedGameId);

  function isGameFavorited(gameId: string) {
    return favorites.some(
      (favorite) =>
        favorite.profileId === favoriteProfileId && favorite.gameId === gameId
    );
  }

  function togglePlatform(platformId: string) {
    setSelectedPlatformId((current) =>
      current === platformId ? null : platformId
    );
    setSelectedGameId(null);
  }

  function openGameDetails(gameId: string) {
    setSelectedGameId(gameId);

    if (!gameDialogRef.current?.open) {
      gameDialogRef.current?.showModal();
    }
  }

  function closeGameDetails() {
    gameDialogRef.current?.close();
  }

  function openLoginFromGameDetails() {
    closeGameDetails();
    window.dispatchEvent(new Event(OPEN_AUTH_DIALOG_EVENT));
  }

  return (
    <>
      <div
        className="games-rail"
        role="list"
        aria-label="Los cinco juegos con más favoritos"
      >
        {popularGames.map((game, index) => {
          const favoriteCount = favoriteCounts.get(game.id) ?? 0;

          return (
            <article className="game-card" key={game.id} role="listitem">
              <button
                className="game-card__open"
                type="button"
                aria-label={`Ver ficha de ${game.title}`}
                onClick={() => openGameDetails(game.id)}
              >
                <GameCardArtwork game={game} sizes="(max-width: 680px) 78vw, 250px" />
              </button>
              <span className="game-card__index">{String(index + 1).padStart(2, "0")}</span>
              <GameFavoriteButton
                game={game}
                count={favoriteCount}
                isFavorite={isGameFavorited(game.id)}
                favoriteProfileId={favoriteProfileId}
              />
            </article>
          );
        })}
      </div>
      <div className="rail-hint"><span>DESLIZÁ PARA VER MÁS</span><i /></div>
      <aside className="game-platform-notice" aria-label="Requisito para jugar">
        <span className="game-platform-notice__icon" aria-hidden="true">i</span>
        <p>
          <strong>Antes de venir:</strong> cada jugador necesita una cuenta en la plataforma
          correspondiente y tener el juego disponible en ella. NAC no provee cuentas ni licencias.
        </p>
      </aside>

      <div className="platform-catalog">
        <div className="platform-catalog__heading">
          <p className="eyebrow">CATÁLOGO POR PLATAFORMA</p>
          <span>Encontrá tu próximo juego</span>
        </div>
        <div className="platform-grid">
          {platforms.map((platform) => {
            const gamesForPlatform = getGamesForPlatform(games, platform.id);
            const platformGameCount = gamesForPlatform.length;
            const isSelected = selectedPlatformId === platform.id;
            const gameTitles = gamesForPlatform.map(({ title }) => title).join(", ");

            return (
              <button
                className={`platform-card${isSelected ? " is-selected" : ""}`}
                type="button"
                key={platform.id}
                aria-expanded={isSelected}
                aria-controls={isSelected ? `platform-games-${platform.id}` : undefined}
                aria-label={`${isSelected ? "Ocultar" : "Ver"} juegos de ${platform.name}. ${platformGameCount} ${platformGameCount === 1 ? "juego" : "juegos"}.${gameTitles ? ` Títulos: ${gameTitles}.` : ""}`}
                onClick={() => togglePlatform(platform.id)}
              >
                <span className="platform-card__title">{platform.name}</span>
                <span className="platform-card__summary">
                  {platformGameCount} {platformGameCount === 1 ? "juego" : "juegos"}
                </span>
                {gameTitles && <span className="platform-card__games">{gameTitles}</span>}
                <span className="platform-card__arrow" aria-hidden="true">
                  {isSelected ? "−" : "+"}
                </span>
              </button>
            );
          })}
        </div>

        {selectedPlatform && (
          <section
            className="platform-game-panel"
            id={`platform-games-${selectedPlatform.id}`}
            aria-labelledby="platform-game-panel-title"
          >
            <header className="platform-game-panel__heading">
              <p className="eyebrow" id="platform-game-panel-title">
                JUEGOS EN {selectedPlatform.name.toUpperCase()}
              </p>
              <button
                className="platform-game-panel__close"
                type="button"
                onClick={() => togglePlatform(selectedPlatform.id)}
              >
                Cerrar <span aria-hidden="true">×</span>
              </button>
            </header>

            {platformGames.length > 0 ? (
              <div
                className="games-rail platform-game-rail"
                role="list"
                aria-label={`Juegos de ${selectedPlatform.name}`}
              >
                {platformGames.map((game, index) => {
                  const favoriteCount = favoriteCounts.get(game.id) ?? 0;

                  return (
                    <article
                      className="game-card platform-game-card"
                      key={game.id}
                      role="listitem"
                    >
                      <button
                        className="game-card__open"
                        type="button"
                        aria-label={`Ver ficha de ${game.title}`}
                        onClick={() => openGameDetails(game.id)}
                      >
                        <GameCardArtwork
                          game={game}
                          sizes="(max-width: 680px) 76vw, 250px"
                        />
                      </button>
                      <span className="game-card__index">0{index + 1}</span>
                      <GameFavoriteButton
                        game={game}
                        count={favoriteCount}
                        isFavorite={isGameFavorited(game.id)}
                        favoriteProfileId={favoriteProfileId}
                      />
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="platform-game-empty">
                Todavía no hay juegos cargados en esta plataforma.
              </p>
            )}

          </section>
        )}
      </div>

      <dialog
        className="game-detail-dialog"
        ref={gameDialogRef}
        aria-labelledby="game-detail-title"
        onClose={() => setSelectedGameId(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            closeGameDetails();
          }
        }}
      >
        {selectedGame && (
          <article className="game-detail-card">
            <div className="game-detail-card__artwork">
              <GameCardArtwork
                game={selectedGame}
                sizes="(max-width: 680px) 100vw, 320px"
                alt={`Portada de ${selectedGame.title}`}
              />
            </div>

            <div className="game-detail-card__content">
              <header className="game-detail-card__heading">
                <div className="game-detail-card__heading-copy">
                  <p className="eyebrow">FICHA DEL JUEGO</p>
                  <div className="game-detail-card__title-row">
                    <h3 id="game-detail-title">{selectedGame.title}</h3>
                    <GameFavoriteButton
                      game={selectedGame}
                      count={favoriteCounts.get(selectedGame.id) ?? 0}
                      isFavorite={isGameFavorited(selectedGame.id)}
                      favoriteProfileId={favoriteProfileId}
                      variant="detail"
                    />
                  </div>
                  <p className="game-detail-card__tagline">{selectedGame.tagline}</p>
                </div>
                <button
                  className="game-detail-card__close"
                  type="button"
                  aria-label={`Cerrar ficha de ${selectedGame.title}`}
                  onClick={closeGameDetails}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </header>

              <dl className="game-detail-grid">
                <div>
                  <dt>Plataforma</dt>
                  <dd>
                    {platforms
                      .filter((platform) => selectedGame.platformIds.includes(platform.id))
                      .map((platform) => platform.name)
                      .join(" · ")}
                  </dd>
                </div>
                <div>
                  <dt>Género</dt>
                  <dd>{selectedGame.genre}</dd>
                </div>
                <div>
                  <dt>Subgénero</dt>
                  <dd>{selectedGame.subgenre}</dd>
                </div>
                <div>
                  <dt>Formato de equipos</dt>
                  <dd>{selectedGame.teamFormats.join(" · ")}</dd>
                </div>
                <div>
                  <dt>Duración promedio</dt>
                  <dd>{selectedGame.averageMatchDuration}</dd>
                </div>
                <div>
                  <dt>Perspectiva</dt>
                  <dd>{selectedGame.perspectives.join(" · ")}</dd>
                </div>
                <div>
                  <dt>Curva de aprendizaje</dt>
                  <dd>{selectedGame.learningCurve}</dd>
                </div>
                <div>
                  <dt>Torneos oficiales</dt>
                  <dd>{selectedGame.officialTournaments ? "Sí" : "No"}</dd>
                </div>
              </dl>

              {selectedGame.accessNote && (
                <p className="game-detail-card__note">
                  <strong>Importante:</strong> {selectedGame.accessNote}
                </p>
              )}

              <div className="game-detail-card__actions">
                <button
                  className="game-detail-card__cta"
                  type="button"
                  aria-haspopup="dialog"
                  onClick={openLoginFromGameDetails}
                >
                  Quiero jugar <span aria-hidden="true">↗</span>
                </button>
                <p>Ingresá o creá tu cuenta para organizar tu partida.</p>
              </div>
            </div>
          </article>
        )}
      </dialog>
    </>
  );
}
