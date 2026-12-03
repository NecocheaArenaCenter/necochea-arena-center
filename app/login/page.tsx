import { Suspense } from "react";
import type { Metadata } from "next";
import AuthForm from "@/app/auth-form";

export const metadata: Metadata = {
  title: "Iniciar sesión",
};

type LoginPageProps = {
  searchParams: Promise<{ error?: string; confirmed?: string }>;
};

export default function LoginPage({ searchParams }: LoginPageProps) {
  return (
    <Suspense fallback={<main className="auth-page" />}>
      <LoginForm searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginForm({ searchParams }: LoginPageProps) {
  const { error, confirmed } = await searchParams;
  const notice = error === "confirmation"
    ? "No pudimos confirmar el correo. Pedí un nuevo enlace o intentá registrarte otra vez."
    : confirmed === "1"
      ? "Tu correo quedó confirmado. Ya podés ingresar."
      : undefined;

  return <AuthForm mode="login" notice={notice} noticeIsSuccess={confirmed === "1"} />;
}
