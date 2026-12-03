import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { signOutAction } from "@/app/auth/actions";
import { getCurrentProfile } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Mi cuenta",
};

type AccountPageProps = {
  searchParams: Promise<{ error?: string }>;
};

export default function AccountPage({ searchParams }: AccountPageProps) {
  return (
    <Suspense fallback={<main className="account-page"><p>Cargando tu cuenta...</p></main>}>
      <AccountDetails searchParams={searchParams} />
    </Suspense>
  );
}

async function AccountDetails({ searchParams }: AccountPageProps) {
  await connection();
  const { error: queryError } = await searchParams;

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }

  return (
    <main className="account-page">
      <header className="account-header">
        <Link className="brand" href="/" aria-label="Necochea Arena Center, inicio">
          <span className="brand__mark">N<span>A</span>C</span>
          <span className="brand__name">NECOCHEA<br />ARENA CENTER</span>
        </Link>
        <form action={signOutAction}>
          <button className="auth-back-link account-logout" type="submit">Cerrar sesión</button>
        </form>
      </header>

      <section className="account-content">
        <p className="eyebrow"><span className="status-dot" /> CUENTA NAC</p>
        <h1>Hola, <span>{profile.username}</span>.</h1>
        <p className="account-intro">Tu cuenta está lista. Desde acá vas a poder organizar tus partidas en NAC.</p>
        {queryError === "logout" && (
          <p className="auth-message auth-message--error" role="alert">
            No se pudo cerrar la sesión. Volvé a intentarlo.
          </p>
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
            <div><dt>Teléfono</dt><dd>{profile.phone}</dd></div>
          </dl>
        </div>

        <div className="account-next">
          <span className="account-label">{profile.role === "admin" ? "PANEL ADMINISTRATIVO" : "PRÓXIMAMENTE"}</span>
          <p>
            {profile.role === "admin"
              ? "El acceso de administrador ya está reconocido. Las herramientas de gestión se incorporarán en la siguiente etapa."
              : "Tus juegos favoritos ya se guardan desde la sección Juegos. En una próxima etapa vas a poder consultar tu historial de horas jugadas."}
          </p>
          <Link className="button button--ghost" href="/">Volver al sitio <span aria-hidden="true">↗</span></Link>
        </div>
      </section>
    </main>
  );
}
