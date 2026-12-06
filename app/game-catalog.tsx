"use client";

import Image from "next/image";
import { useState } from "react";
import GameDetailDialog from "@/app/game-detail-dialog";
import GameFavoriteButton from "@/app/game-favorite-button";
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

export default function GameCatalog({
  games,
  platforms,
  favorites,
  favoriteProfileId,
}: GameCatalogProps) {
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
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

      <div className="platform-catalog" id="catalogo">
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

      <GameDetailDialog
        game={selectedGame ?? null}
        platforms={platforms}
        favoriteCount={selectedGame ? favoriteCounts.get(selectedGame.id) ?? 0 : 0}
        isFavorite={selectedGame ? isGameFavorited(selectedGame.id) : false}
        favoriteProfileId={favoriteProfileId}
        onClose={() => setSelectedGameId(null)}
      />
    </>
  );
}
