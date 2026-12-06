import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { signOutAction } from "@/app/auth/actions";
import ForcedChangePasswordForm from "@/app/cuenta/cambiar-password/forced-change-password-form";
import { getCurrentProfile } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Cambiar contraseña",
};

export default function ChangePasswordPage() {
  return (
    <Suspense fallback={<main className="account-page"><p>Cargando tu cuenta...</p></main>}>
      <ChangePasswordContent />
    </Suspense>
  );
}

async function ChangePasswordContent() {
  await connection();

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }
  if (!profile.mustChangePassword) {
    redirect("/cuenta");
  }

  return (
    <main className="account-page">
      <header className="account-header">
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
        <form action={signOutAction}>
          <button className="auth-back-link account-logout" type="submit">Cerrar sesión</button>
        </form>
      </header>

      <section className="account-content">
        <p className="eyebrow"><span className="status-dot" /> CUENTA NAC</p>
        <h1>Cambiá tu <span>contraseña</span>.</h1>
        <p className="account-intro">
          Entraste con una contraseña temporal. Antes de continuar, elegí una contraseña nueva
          que solo vos conozcas. La temporal dejará de funcionar.
        </p>

        <ForcedChangePasswordForm />
      </section>
    </main>
  );
}
