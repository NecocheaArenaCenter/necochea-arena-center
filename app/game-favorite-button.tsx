"use client";

import { toggleGameFavoriteAction } from "@/app/favorites/actions";
import type { Game } from "@/lib/mock-db/types";

type GameFavoriteButtonProps = {
  game: Game;
  count: number;
  isFavorite: boolean;
  favoriteProfileId: string | null;
  variant?: "card" | "detail";
};

export default function GameFavoriteButton({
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
