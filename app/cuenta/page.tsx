import type { ReactNode } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";

export const instant = false;

export const metadata: Metadata = {
  title: "Mi cuenta",
};

export default async function AccountPage(): Promise<ReactNode> {
  await connection();

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }

  redirect(profile.mustChangePassword ? "/?cuenta=cambiar-password" : "/?cuenta=perfil");
}