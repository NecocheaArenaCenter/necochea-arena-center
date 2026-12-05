"use client";

import Image from "next/image";
import { useRef } from "react";

type FavoriteItem = {
  id: string;
  title: string;
  imagePath: string;
};

type FavoritesCarouselProps = {
  favorites: readonly FavoriteItem[];
};

export default function FavoritesCarousel({ favorites }: FavoritesCarouselProps) {
  const trackRef = useRef<HTMLUListElement>(null);

  if (favorites.length === 0) {
    return <p className="favorites-empty">Todavía no marcaste favoritos.</p>;
  }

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
            <Image
              className="favorite-card__image"
              src={favorite.imagePath}
              alt={favorite.title}
              width={480}
              height={270}
              sizes="(max-width:680px) 70vw, 260px"
            />
            <span className="favorite-card__title">{favorite.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
