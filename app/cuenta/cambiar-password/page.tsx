import type { ReactNode } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";

export const instant = false;

export const metadata: Metadata = {
  title: "Cambiar contraseña",
};

export default async function ChangePasswordPage(): Promise<ReactNode> {
  await connection();

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }
  if (!profile.mustChangePassword) {
    redirect("/?cuenta=perfil");
  }

  redirect("/?cuenta=cambiar-password");
}