import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { signOutAction } from "@/app/auth/actions";
import AccountProfile from "@/app/cuenta/account-profile";
import { getCurrentProfile } from "@/lib/auth/session";
import { getUserAreaData } from "@/lib/db/queries";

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
  if (profile.mustChangePassword) {
    redirect("/cuenta/cambiar-password");
  }

  const userArea = await getUserAreaData(profile.id);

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

      <AccountProfile
        profile={profile}
        pendingEmail={userArea.pendingEmail}
        favorites={userArea.favorites}
        favoriteGames={userArea.favoriteGames}
        platforms={userArea.platforms}
        favoriteCounts={userArea.favoriteCounts}
        notice={
          queryError === "logout"
            ? "No se pudo cerrar la sesión. Volvé a intentarlo."
            : undefined
        }
      />
    </main>
  );
}