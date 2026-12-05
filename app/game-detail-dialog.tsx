"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import { OPEN_AUTH_DIALOG_EVENT } from "@/app/auth-dialog-events";
import GameFavoriteButton from "@/app/game-favorite-button";
import type { Game, Platform } from "@/lib/mock-db/types";

type GameDetailDialogProps = {
  game: Game | null;
  platforms: readonly Platform[];
  favoriteCount: number;
  isFavorite: boolean;
  favoriteProfileId: string | null;
  onClose: () => void;
};

// Shared ficha: the catalog and the user-area favorites both open this sheet so
// the game detail stays identical everywhere.
export default function GameDetailDialog({
  game,
  platforms,
  favoriteCount,
  isFavorite,
  favoriteProfileId,
  onClose,
}: GameDetailDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (game && !dialog.open) dialog.showModal();
    if (!game && dialog.open) dialog.close();
  }, [game]);

  function handleNativeClose() {
    if (game) onClose();
  }

  function openLogin() {
    dialogRef.current?.close();
    window.dispatchEvent(new Event(OPEN_AUTH_DIALOG_EVENT));
  }

  return (
    <dialog
      className="game-detail-dialog"
      ref={dialogRef}
      aria-labelledby="game-detail-title"
      onClose={handleNativeClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          dialogRef.current?.close();
        }
      }}
    >
      {game && (
        <article className="game-detail-card">
          <div className="game-detail-card__artwork">
            <Image
              className="game-card__artwork"
              src={game.imagePath}
              alt={`Portada de ${game.title}`}
              fill
              sizes="(max-width: 680px) 100vw, 320px"
            />
          </div>

          <div className="game-detail-card__content">
            <header className="game-detail-card__heading">
              <div className="game-detail-card__heading-copy">
                <p className="eyebrow">FICHA DEL JUEGO</p>
                <div className="game-detail-card__title-row">
                  <h3 id="game-detail-title">{game.title}</h3>
                  <GameFavoriteButton
                    game={game}
                    count={favoriteCount}
                    isFavorite={isFavorite}
                    favoriteProfileId={favoriteProfileId}
                    variant="detail"
                  />
                </div>
                <p className="game-detail-card__tagline">{game.tagline}</p>
              </div>
              <button
                className="game-detail-card__close"
                type="button"
                aria-label={`Cerrar ficha de ${game.title}`}
                onClick={() => dialogRef.current?.close()}
              >
                <span aria-hidden="true">×</span>
              </button>
            </header>

            <dl className="game-detail-grid">
              <div>
                <dt>Plataforma</dt>
                <dd>
                  {platforms
                    .filter((platform) => game.platformIds.includes(platform.id))
                    .map((platform) => platform.name)
                    .join(" · ")}
                </dd>
              </div>
              <div>
                <dt>Género</dt>
                <dd>{game.genre}</dd>
              </div>
              <div>
                <dt>Subgénero</dt>
                <dd>{game.subgenre}</dd>
              </div>
              <div>
                <dt>Formato de equipos</dt>
                <dd>{game.teamFormats.join(" · ")}</dd>
              </div>
              <div>
                <dt>Duración promedio</dt>
                <dd>{game.averageMatchDuration}</dd>
              </div>
              <div>
                <dt>Perspectiva</dt>
                <dd>{game.perspectives.join(" · ")}</dd>
              </div>
              <div>
                <dt>Curva de aprendizaje</dt>
                <dd>{game.learningCurve}</dd>
              </div>
              <div>
                <dt>Torneos oficiales</dt>
                <dd>{game.officialTournaments ? "Sí" : "No"}</dd>
              </div>
            </dl>

            {game.accessNote && (
              <p className="game-detail-card__note">
                <strong>Importante:</strong> {game.accessNote}
              </p>
            )}

            <div className="game-detail-card__actions">
              <button
                className="game-detail-card__cta"
                type="button"
                aria-haspopup="dialog"
                onClick={openLogin}
              >
                Quiero jugar <span aria-hidden="true">↗</span>
              </button>
              <p>Ingresá o creá tu cuenta para organizar tu partida.</p>
            </div>
          </div>
        </article>
      )}
    </dialog>
  );
}
