import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { signOutAction } from "@/app/auth/actions";
import AccountReservations from "@/app/cuenta/account-reservations";
import { getCurrentProfile } from "@/lib/auth/session";
import { getUserReservations } from "@/lib/db/queries";

export const metadata: Metadata = {
  title: "Mis reservas",
};

export default function ReservationsPage() {
  return (
    <Suspense fallback={<main className="account-page"><p>Cargando tus reservas...</p></main>}>
      <ReservationsContent />
    </Suspense>
  );
}

async function ReservationsContent() {
  await connection();

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }
  if (profile.mustChangePassword) {
    redirect("/cuenta/cambiar-password");
  }

  const reservations = await getUserReservations(profile.id);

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
        <div className="account-header__actions">
          <Link className="auth-back-link" href="/cuenta">Mi perfil</Link>
          <form action={signOutAction}>
            <button className="auth-back-link account-logout" type="submit">Cerrar sesión</button>
          </form>
        </div>
      </header>

      <AccountReservations profileId={profile.id} reservations={reservations} />
    </main>
  );
}