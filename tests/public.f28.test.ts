import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

describe("F28 public nav scrollspy", () => {
  it("mounts the client scrollspy for the Juegos link", () => {
    const page = readSource("app/page.tsx");
    expect(page.includes("NavScrollSpy")).toBe(true);
    expect(page.includes('<a href="#catalogo">Juegos</a>')).toBe(false);

    const scrollspy = readSource("app/nav-scrollspy.tsx");
    expect(scrollspy.includes('"use client"')).toBe(true);
    expect(scrollspy.includes('"juegos"')).toBe(true);
    expect(scrollspy.includes('href="#catalogo"')).toBe(true);
    expect(scrollspy.includes("is-active")).toBe(true);
    expect(scrollspy.includes("aria-current")).toBe(true);
    expect(scrollspy.includes("scroll")).toBe(true);
  });

  it("styles the active nav link with the accent color", () => {
    const css = readSource("app/globals.css");
    expect(css).toMatch(/\.main-nav a\.is-active\s*\{\s*color:\s*var\(--accent\)/);
  });
});

describe("F28 admin content and messages wiring", () => {
  it("keeps alias editing in Contenido web only", () => {
    const content = readSource("admin/src/screens/Content.tsx");
    expect(content.includes("TransferAliasForm")).toBe(true);
    expect(content.includes("transfer_alias")).toBe(true);
    expect(content.includes("Sin configurar")).toBe(true);
    expect(content.includes("Mensaje de reserva")).toBe(false);

    const mensajes = readSource("admin/src/screens/Mensajes.tsx");
    expect(mensajes.includes("AliasForm")).toBe(false);
    expect(mensajes.includes("fetchSettings")).toBe(false);
    expect(mensajes.includes("Restaurar por defecto")).toBe(true);

    const app = readSource("admin/src/App.tsx");
    expect(app.includes("alias de transferencia")).toBe(false);
  });

  it("opens WhatsApp Web links in welcome, recovery and reservation flows", () => {
    for (const file of [
      "admin/src/components/WelcomePendingModal.tsx",
      "admin/src/components/RecoveryLinkModal.tsx",
      "admin/src/components/ReservationMessagesModal.tsx",
    ]) {
      const source = readSource(file);
      expect(source.includes("https://web.whatsapp.com/send?phone=")).toBe(true);
      expect(source.includes("wa.me")).toBe(false);
    }
  });
});