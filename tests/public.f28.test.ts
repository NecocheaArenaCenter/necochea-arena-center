import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

describe("F28/F29 public nav scrollspy", () => {
  it("mounts the client scrollspy for all five nav links", () => {
    const page = readSource("app/page.tsx");
    expect(page.includes("NavScrollSpy")).toBe(true);
    expect(page.includes('<a href="#home">Home</a>')).toBe(false);
    expect(page.includes('<a href="#catalogo">Juegos</a>')).toBe(false);
    expect(page.includes('<a href="#reservas">Reservas</a>')).toBe(false);
    expect(page.includes('<a href="#precios">Precios</a>')).toBe(false);
    expect(page.includes('<a href="#contacto">Contacto</a>')).toBe(false);
    expect(page).toMatch(/<nav className="main-nav" aria-label="Navegación principal">\s*<NavScrollSpy \/>\s*<\/nav>/);

    const scrollspy = readSource("app/nav-scrollspy.tsx");
    expect(scrollspy.includes('"use client"')).toBe(true);
    expect(scrollspy.includes('"juegos"')).toBe(true);
    expect(scrollspy.includes('href="#catalogo"')).toBe(true);
    expect(scrollspy.includes("is-active")).toBe(true);
    expect(scrollspy.includes("aria-current")).toBe(true);
    expect(scrollspy.includes("scroll")).toBe(true);
  });

  it("maps each of the five nav links to its section in order", () => {
    const scrollspy = readSource("app/nav-scrollspy.tsx");
    const mappings = [
      ["home", "#home", "Home"],
      ["juegos", "#catalogo", "Juegos"],
      ["reservas", "#reservas", "Reservas"],
      ["precios", "#precios", "Precios"],
      ["contacto", "#contacto", "Contacto"],
    ] as const;
    let previous = -1;
    for (const [sectionId, href, label] of mappings) {
      const entry = `<NavLink sectionId="${sectionId}" href="${href}" label="${label}" activeId={activeId} />`;
      const index = scrollspy.indexOf(entry);
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    expect(scrollspy.includes('href="#juegos"')).toBe(false);
  });

  it("tracks sections with the fixed header offset and forces the last link at the bottom", () => {
    const scrollspy = readSource("app/nav-scrollspy.tsx");
    expect(scrollspy.includes('querySelector<HTMLElement>(".site-header")')).toBe(true);
    expect(scrollspy.includes("getBoundingClientRect")).toBe(true);
    expect(scrollspy.includes("rect.top <= offset && rect.bottom > offset")).toBe(true);
    expect(scrollspy.includes("scrollY + window.innerHeight")).toBe(true);
    expect(scrollspy.includes("scrollHeight")).toBe(true);
    expect(scrollspy.includes("setActiveId(LAST_SECTION_ID)")).toBe(true);
    expect(scrollspy.includes("root.scrollHeight > window.innerHeight + 1")).toBe(true);
    expect(scrollspy.includes("useState<string | null>(null)")).toBe(true);
    expect(scrollspy.includes("requestAnimationFrame")).toBe(true);
    expect(scrollspy.includes("cancelAnimationFrame")).toBe(true);
    expect(scrollspy.includes('addEventListener("scroll"')).toBe(true);
    expect(scrollspy.includes('addEventListener("resize"')).toBe(true);
    expect(scrollspy.includes('addEventListener("hashchange"')).toBe(true);
    expect(scrollspy.includes('removeEventListener("scroll"')).toBe(true);
    expect(scrollspy.includes('removeEventListener("resize"')).toBe(true);
    expect(scrollspy.includes('removeEventListener("hashchange"')).toBe(true);
    expect(scrollspy.includes('active ? "is-active" : undefined')).toBe(true);
    expect(scrollspy.includes('active ? "location" : undefined')).toBe(true);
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
    const whatsapp = readSource("admin/src/whatsapp.ts");
    expect(whatsapp.includes("https://web.whatsapp.com/send?phone=")).toBe(true);
    expect(whatsapp.includes("wa.me")).toBe(false);
    for (const file of [
      "admin/src/components/WelcomePendingModal.tsx",
      "admin/src/components/RecoveryLinkModal.tsx",
      "admin/src/components/ReservationMessagesModal.tsx",
    ]) {
      const source = readSource(file);
      expect(source.includes("../whatsapp")).toBe(true);
      expect(source.includes("wa.me")).toBe(false);
      expect(source.includes("_blank")).toBe(false);
      expect(source.includes("noopener noreferrer")).toBe(false);
    }
  });
});