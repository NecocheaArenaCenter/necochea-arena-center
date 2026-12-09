import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import RequestPasswordResetForm from "@/app/recuperar/request-form";

export const metadata: Metadata = {
  title: "Recuperar contraseña",
};

type ForgotPasswordPageProps = {
  searchParams: Promise<{ error?: string }>;
};

export default function ForgotPasswordPage({ searchParams }: ForgotPasswordPageProps) {
  return (
    <Suspense fallback={<main className="auth-page" aria-busy="true" />}>
      <ForgotPasswordContent searchParams={searchParams} />
    </Suspense>
  );
}

async function ForgotPasswordContent({ searchParams }: ForgotPasswordPageProps) {
  const { error } = await searchParams;
  const notice =
    error === "invalid" ? "El enlace no es válido o venció. Pedí uno nuevo." : undefined;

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
          Volver a iniciar sesión <span aria-hidden="true">↗</span>
        </Link>
      </header>

      <section className="auth-panel auth-panel--login" aria-labelledby="forgot-password-title">
        <div className="auth-card">
          <div className="auth-card__heading">
            <h2 id="forgot-password-title">Recuperar contraseña</h2>
            <p>
              Ingresá tu nick o correo. Si la cuenta existe, un administrador te va a enviar
              por WhatsApp un enlace para elegir una contraseña nueva.
            </p>
          </div>
          <RequestPasswordResetForm notice={notice} />
        </div>
      </section>

      <footer className="auth-footer">
        <span>NECOCHEA ARENA CENTER</span>
        <span>EL JUEGO SE VIVE MEJOR EN EQUIPO.</span>
      </footer>
    </main>
  );
}
