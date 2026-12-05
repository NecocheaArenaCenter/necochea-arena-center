"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import GameDetailDialog from "@/app/game-detail-dialog";
import type { Game, Platform } from "@/lib/mock-db/types";

type FavoriteItem = {
  id: string;
  title: string;
  imagePath: string;
};

type FavoritesCarouselProps = {
  favorites: readonly FavoriteItem[];
  games: readonly Game[];
  platforms: readonly Platform[];
  favoriteCounts: Record<string, number>;
  favoriteProfileId: string;
};

export default function FavoritesCarousel({
  favorites,
  games,
  platforms,
  favoriteCounts,
  favoriteProfileId,
}: FavoritesCarouselProps) {
  const trackRef = useRef<HTMLUListElement>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);

  if (favorites.length === 0) {
    return <p className="favorites-empty">Todavía no marcaste favoritos.</p>;
  }

  const gameById = new Map(games.map((game) => [game.id, game]));
  const selectedGame = selectedGameId ? gameById.get(selectedGameId) ?? null : null;
  const favoriteIds = new Set(favorites.map((favorite) => favorite.id));

  function scrollTrack(direction: -1 | 1) {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: "smooth" });
  }

  return (
    <div className="favorites-carousel" role="region" aria-label="Tus juegos favoritos">
      <div className="favorites-carousel__controls">
        <button
          type="button"
          onClick={() => scrollTrack(-1)}
          aria-label="Ver favoritos anteriores"
          title="Ver favoritos anteriores"
        >
          ←
        </button>
        <button
          type="button"
          onClick={() => scrollTrack(1)}
          aria-label="Ver más favoritos"
          title="Ver más favoritos"
        >
          →
        </button>
      </div>
      <ul ref={trackRef} className="favorites-carousel__track" tabIndex={0}>
        {favorites.map((favorite) => (
          <li className="favorite-card" key={favorite.id}>
            <button
              className="favorite-card__open"
              type="button"
              aria-label={"Ver ficha de " + favorite.title}
              onClick={() => setSelectedGameId(favorite.id)}
            >
              <Image
                className="favorite-card__image"
                src={favorite.imagePath}
                alt={favorite.title}
                width={480}
                height={270}
                sizes="(max-width:680px) 70vw, 260px"
              />
            </button>
            <span className="favorite-card__title">{favorite.title}</span>
          </li>
        ))}
      </ul>

      <GameDetailDialog
        game={selectedGame}
        platforms={platforms}
        favoriteCount={selectedGame ? favoriteCounts[selectedGame.id] ?? 0 : 0}
        isFavorite={selectedGame ? favoriteIds.has(selectedGame.id) : false}
        favoriteProfileId={favoriteProfileId}
        onClose={() => setSelectedGameId(null)}
      />
    </div>
  );
}