import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { activateWelcomeAction } from "./actions";

export const metadata: Metadata = {
  title: "Activar cuenta",
  robots: { index: false, follow: false },
};

type WelcomePageProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export default function WelcomePage({ searchParams }: WelcomePageProps) {
  return (
    <Suspense fallback={<main className="auth-page" aria-busy="true" />}>
      <WelcomeContent searchParams={searchParams} />
    </Suspense>
  );
}

async function WelcomeContent({ searchParams }: WelcomePageProps) {
  const params = await searchParams;
  const rawToken = params.token;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token) {
    redirect("/login?error=confirmation");
  }

  return (
    <main className="auth-page">
      <header className="auth-header">
        <Link className="brand" href="/" aria-label="Necochea Arena Center, inicio">
          <Image
            className="brand__logo brand__logo--account"
            src="/images/logo-nac.png"
            alt="Necochea Arena Center"
            width={2156}
            height={729}
            sizes="(max-width: 680px) 120px, 150px"
          />
        </Link>
        <Link className="auth-back-link" href="/login">
          Volver a iniciar sesión <span aria-hidden="true">→</span>
        </Link>
      </header>

      <section className="auth-panel auth-panel--login" aria-labelledby="welcome-title">
        <div className="auth-card">
          <div className="auth-card__heading">
            <h2 id="welcome-title">Activar cuenta</h2>
            <p>
              Confirmá que sos vos para terminar de activar tu cuenta de Necochea Arena Center.
            </p>
          </div>
          <form action={activateWelcomeAction} className="auth-form">
            <input type="hidden" name="token" value={token} />
            <p className="auth-privacy-note">
              Al activar tu cuenta se marca este enlace como usado y vas a entrar directamente al
              sitio.
            </p>
            <button className="button button--primary auth-submit" type="submit">
              Activar mi cuenta
            </button>
          </form>
        </div>
      </section>

      <footer className="auth-footer">
        <span>NECOCHEA ARENA CENTER</span>
        <span>EL JUEGO SE VIVE MEJOR EN EQUIPO.</span>
      </footer>
    </main>
  );
}
