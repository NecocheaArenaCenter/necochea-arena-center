import type { ReactNode } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";

export const instant = false;

export const metadata: Metadata = {
  title: "Mis reservas",
};

export default async function ReservationsPage(): Promise<ReactNode> {
  await connection();

  const profile = await getCurrentProfile();
  if (!profile) {
    redirect("/login");
  }
  if (profile.mustChangePassword) {
    redirect("/?cuenta=cambiar-password");
  }

  redirect("/?cuenta=reservas");
}