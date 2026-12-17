"use client";

import Link from "next/link";
import { useState } from "react";
import ProfileForm from "@/app/cuenta/profile-form";
import ChangePasswordForm from "@/app/cuenta/change-password-form";
import FavoritesCarousel from "@/app/cuenta/favorites-carousel";
import type { UserFavorite, UserPlayedGame } from "@/lib/db/queries";
import { formatPhoneDisplay } from "@/lib/messages/phone.mjs";
import type { Game, Platform } from "@/lib/mock-db/types";

type AccountProfileProps = {
  profile: {
    id: string;
    username: string;
    fullName: string;
    phone: string;
    email: string;
    role: "user" | "admin";
  };
  pendingEmail: string | null;
  favorites: UserFavorite[];
  favoriteGames: Game[];
  platforms: Platform[];
  favoriteCounts: Record<string, number>;
  playedGames: UserPlayedGame[];
  notice?: string;
  onOpenReservations?: () => void;
  onClose?: () => void;
};

function formatPlayedDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) return date;
  return new Intl.DateTimeFormat("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

export default function AccountProfile({
  profile,
  pendingEmail,
  favorites,
  favoriteGames,
  platforms,
  favoriteCounts,
  playedGames,
  notice,
  onOpenReservations,
  onClose,
}: AccountProfileProps) {
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const reservationsAction = onOpenReservations ? (
    <button
      className="button button--primary"
      type="button"
      onClick={onOpenReservations}
    >
      Ver mis reservas <span aria-hidden="true">↗</span>
    </button>
  ) : (
    <Link className="button button--primary" href="/cuenta/reservas">
      Ver mis reservas <span aria-hidden="true">↗</span>
    </Link>
  );

  const homeAction = onClose ? (
    <button className="button button--ghost" type="button" onClick={onClose}>
      Volver al inicio <span aria-hidden="true">↗</span>
    </button>
  ) : (
    <Link className="button button--ghost" href="/">
      Volver al sitio <span aria-hidden="true">↗</span>
    </Link>
  );

  return (
    <section className="account-content">
      <p className="eyebrow"><span className="status-dot" /> CUENTA NAC</p>
      <h1>Hola, <span>{profile.username}</span>.</h1>
      <p className="account-intro">Tu perfil y tus datos de contacto.</p>

      {notice && (
        <p className="auth-message auth-message--error" role="alert">{notice}</p>
      )}

      <div className="account-card">
        <div className="account-card__top">
          <div>
            <span className="account-label">PERFIL</span>
            <h2>{profile.fullName}</h2>
          </div>
          <span className={`role-badge ${profile.role === "admin" ? "role-badge--admin" : ""}`}>
            {profile.role === "admin" ? "ADMINISTRADOR" : "JUGADOR"}
          </span>
        </div>

        <dl className="profile-details">
          <div><dt>Nick</dt><dd>{profile.username}</dd></div>
          <div><dt>Correo</dt><dd>{profile.email}</dd></div>
          <div><dt>Teléfono</dt><dd>{formatPhoneDisplay(profile.phone)}</dd></div>
          <div><dt>Nombre completo</dt><dd>{profile.fullName}</dd></div>
        </dl>

        {pendingEmail && (
          <p className="profile-pending-note" role="status">
            Pediste cambiar tu correo a <b>{pendingEmail}</b>. Tu correo actual{" "}
            <b>{profile.email}</b> sigue siendo el de inicio de sesión hasta que podamos
            verificar el cambio.
          </p>
        )}

        <div className="account-edit">
          {editing ? (
            <ProfileForm
              username={profile.username}
              fullName={profile.fullName}
              phone={profile.phone}
              email={profile.email}
              pendingEmail={pendingEmail}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <>
              <p>Actualizá tu nombre, teléfono, nick o correo.</p>
              <button
                className="button button--ghost"
                type="button"
                onClick={() => setEditing(true)}
              >
                Editar perfil
              </button>
            </>
          )}
        </div>

        <div className="account-edit">
          {changingPassword ? (
            <ChangePasswordForm onCancel={() => setChangingPassword(false)} />
          ) : (
            <>
              <p>¿Querés cambiar tu contraseña? Tu sesión actual seguirá activa.</p>
              <button
                className="button button--ghost"
                type="button"
                onClick={() => setChangingPassword(true)}
              >
                Cambiar contraseña
              </button>
            </>
          )}
        </div>
      </div>

      <section className="account-favorites" aria-labelledby="account-favorites-title">
        <h2 id="account-favorites-title">Tus juegos favoritos</h2>
        <FavoritesCarousel
          favorites={favorites}
          games={favoriteGames}
          platforms={platforms}
          favoriteCounts={favoriteCounts}
          favoriteProfileId={profile.id}
        />
      </section>

      <section className="account-games-played" aria-labelledby="account-games-played-title">
        <h2 id="account-games-played-title">Juegos jugados</h2>
        {playedGames.length === 0 ? (
          <p className="games-played-empty">
            Todavía no registraste juegos jugados en tus reservas.
          </p>
        ) : (
          <ul className="games-played-list">
            {playedGames.map((game) => (
              <li className="games-played-item" key={game.id}>
                <span className="games-played-item__title">{game.title}</span>
                <span className="games-played-item__meta">
                  {game.count} {game.count === 1 ? "vez" : "veces"} · Último:{" "}
                  {formatPlayedDate(game.lastPlayed)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="account-next">
        <span className="account-label">
          {profile.role === "admin" ? "PANEL ADMINISTRATIVO" : "PRÓXIMAMENTE"}
        </span>
        <p>
          {profile.role === "admin"
            ? "El acceso de administrador ya está reconocido. Las herramientas de gestión se incorporarán en la siguiente etapa."
            : "Tus juegos favoritos ya se guardan desde la sección Juegos y tus juegos jugados se arman con tus reservas."}
        </p>
        <div className="account-actions">
          {reservationsAction}
          {homeAction}
        </div>
      </div>
    </section>
  );
}
