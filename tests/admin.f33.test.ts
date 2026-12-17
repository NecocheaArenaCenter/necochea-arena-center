import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildContactVCard,
  contactFileName,
  downloadContact,
  escapeVCardValue,
  normalizeContactPhone,
} from "../admin/src/contact";
import {
  buildWhatsAppUrl,
  normalizeWhatsAppPhone,
  openWhatsApp,
  preopenWhatsAppTab,
  WHATSAPP_URL_PREFIX,
  WHATSAPP_WINDOW_NAME,
} from "../admin/src/whatsapp";

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL("../" + relativePath, import.meta.url)), "utf8");
}

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

describe("F33 named WhatsApp tab helper", () => {
  it("uses a single named target instead of _blank", () => {
    expect(WHATSAPP_WINDOW_NAME).toBe("nac-whatsapp");
    expect(WHATSAPP_URL_PREFIX).toBe("https://web.whatsapp.com/send?phone=");

    const open = vi.fn<(...args: unknown[]) => null>(() => null);
    (globalThis as { window?: unknown }).window = { open };

    openWhatsApp("https://web.whatsapp.com/send?phone=5492262123456&text=hola");
    expect(open).toHaveBeenLastCalledWith(
      "https://web.whatsapp.com/send?phone=5492262123456&text=hola",
      "nac-whatsapp"
    );

    preopenWhatsAppTab();
    expect(open).toHaveBeenLastCalledWith("about:blank", "nac-whatsapp");
    for (const call of open.mock.calls) {
      expect(call[1]).not.toBe("_blank");
    }
  });

  it("builds and normalizes validated WhatsApp Web URLs", () => {
    expect(normalizeWhatsAppPhone("+54 9 2262 12-3456")).toBe("5492262123456");
    expect(normalizeWhatsAppPhone("123")).toBeNull();
    expect(normalizeWhatsAppPhone(null)).toBeNull();
    expect(buildWhatsAppUrl("+54 9 2262 12-3456", "Hola & chau")).toBe(
      "https://web.whatsapp.com/send?phone=5492262123456&text=Hola%20%26%20chau"
    );
    expect(buildWhatsAppUrl("bad", "Hola")).toBeNull();
  });

  it("reuses the named target in welcome, recovery and reservation modals", () => {
    const whatsapp = readSource("admin/src/whatsapp.ts");
    expect(whatsapp.includes("WHATSAPP_WINDOW_NAME = \"nac-whatsapp\"")).toBe(true);
    expect(whatsapp.includes("window.open(url, WHATSAPP_WINDOW_NAME)")).toBe(true);
    expect(whatsapp.includes("_blank")).toBe(false);

    const welcome = readSource("admin/src/components/WelcomePendingModal.tsx");
    expect(welcome.includes("preopenWhatsAppTab")).toBe(true);
    expect(welcome.includes("openWhatsApp(")).toBe(true);
    expect(welcome.includes("target={WHATSAPP_WINDOW_NAME}")).toBe(true);
    expect(welcome.includes("_blank")).toBe(false);
    expect(welcome.includes("noopener noreferrer")).toBe(false);
    expect(welcome.includes("Enviado ✓")).toBe(true);

    const recovery = readSource("admin/src/components/RecoveryLinkModal.tsx");
    expect(recovery.includes("buildWhatsAppUrl")).toBe(true);
    expect(recovery.includes("target={WHATSAPP_WINDOW_NAME}")).toBe(true);
    expect(recovery.includes("_blank")).toBe(false);
    expect(recovery.includes("noopener noreferrer")).toBe(false);

    const messages = readSource("admin/src/components/ReservationMessagesModal.tsx");
    expect(messages.includes("target={WHATSAPP_WINDOW_NAME}")).toBe(true);
    expect(messages.includes("openWhatsApp(url)")).toBe(true);
    expect(messages.includes("_blank")).toBe(false);
    expect(messages.includes("noopener noreferrer")).toBe(false);
  });
});

describe("F33 send-all single-tab queue", () => {
  it("guides one message per click without timers or multiple tabs", () => {
    const source = readSource("admin/src/components/ReservationMessagesModal.tsx");
    expect(source.includes("Enviar todos")).toBe(true);
    expect(source.includes("Abrir siguiente (")).toBe(true);
    expect(source.includes("Todos abiertos ✓")).toBe(true);
    expect(source.includes("queueNext")).toBe(true);
    expect(source.includes("function openNext()")).toBe(true);
    expect(source.includes("setSentKeys((previous) => new Set(previous).add(messageKey(message)))")).toBe(true);
    expect(source.includes("Copiar todos")).toBe(true);
    expect(source.includes("Marcar todos como enviados")).toBe(true);
    expect(source.includes("Enviado ✓")).toBe(true);
    expect(source.includes("setTimeout")).toBe(false);
    expect(source.includes("delay(")).toBe(false);
    expect(source.includes("window.open")).toBe(false);
  });
});

describe("F33 contact vCard", () => {
  it("builds a VERSION:3.0 vCard with CRLF, FN and TEL", () => {
    const vcard = buildContactVCard({
      fullName: "Ana Pérez",
      username: "ana",
      phone: "+54 9 2262 123456",
    });
    expect(vcard).toBe(
      [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "FN:Ana Pérez (@ana)",
        "N:Pérez;Ana;;;",
        "TEL;TYPE=CELL;TYPE=VOICE:+5492262123456",
        "END:VCARD",
        "",
      ].join("\r\n")
    );
    expect(vcard?.includes("\r\n")).toBe(true);
    expect(vcard?.replace(/\r\n/g, "").includes("\n")).toBe(false);
    expect(vcard?.replace(/\r\n/g, "").includes("\r")).toBe(false);
  });

  it("falls back to username and escapes vCard special values", () => {
    const fallback = buildContactVCard({
      fullName: "",
      username: "ana",
      phone: "+5492262123456",
    });
    expect(fallback?.includes("FN:@ana\r\n")).toBe(true);

    const escaped = buildContactVCard({
      fullName: "Pérez, Ana; B\nC",
      username: "ana;x",
      phone: "+5492262123456",
    });
    expect(escaped?.includes("FN:Pérez\\, Ana\\; B\\nC (@ana\\;x)\r\n")).toBe(true);
    expect(escaped?.includes("N:Pérez\\, Ana\\; B\\nC;Ana;;;\r\n")).toBe(false);
    expect(escapeVCardValue("a\\b,c;d\ne")).toBe("a\\\\b\\,c\\;d\\ne");
  });

  it("returns null when the phone is missing or invalid and sanitizes filenames", () => {
    expect(buildContactVCard({ fullName: "Ana", username: "ana", phone: "" })).toBeNull();
    expect(buildContactVCard({ fullName: "Ana", username: "ana", phone: null })).toBeNull();
    expect(buildContactVCard({ fullName: "Ana", username: "ana", phone: "123" })).toBeNull();
    expect(normalizeContactPhone("+54 9 2262 123456")).toBe("5492262123456");
    expect(contactFileName("ana")).toBe("contacto-ana.vcf");
    expect(contactFileName("@ana/../x")).toBe("contacto-ana_.._x.vcf");
  });

  it("downloads a text/vcard Blob as contacto-<username>.vcf", async () => {
    vi.useFakeTimers();
    const anchor = {
      href: "",
      download: "",
      click: vi.fn(),
      remove: vi.fn(),
    };
    let blob: Blob | null = null;
    const urlApi = URL as unknown as {
      createObjectURL: (value: Blob) => string;
      revokeObjectURL: (value: string) => void;
    };
    const originalCreate = urlApi.createObjectURL;
    const originalRevoke = urlApi.revokeObjectURL;
    urlApi.createObjectURL = (value: Blob) => {
      blob = value;
      return "blob:f33-test";
    };
    urlApi.revokeObjectURL = vi.fn();
    (globalThis as { document?: unknown }).document = {
      createElement: () => anchor,
      body: { appendChild: vi.fn() },
    };
    try {
      const ok = downloadContact({
        fullName: "Ana Pérez",
        username: "ana",
        phone: "+5492262123456",
      });
      expect(ok).toBe(true);
      expect(anchor.href).toBe("blob:f33-test");
      expect(anchor.download).toBe("contacto-ana.vcf");
      expect(anchor.click).toHaveBeenCalledTimes(1);
      expect(blob).not.toBeNull();
      const captured = blob as unknown as Blob;
      expect(captured.type).toBe("text/vcard;charset=utf-8");
      expect(await captured.text()).toContain("TEL;TYPE=CELL;TYPE=VOICE:+5492262123456");
      vi.runAllTimers();

      expect(downloadContact({ fullName: "Ana", username: "ana", phone: "" })).toBe(false);
    } finally {
      urlApi.createObjectURL = originalCreate;
      urlApi.revokeObjectURL = originalRevoke;
    }
  });

  it("offers Descargar contacto in welcome and user detail when a phone exists", () => {
    const welcome = readSource("admin/src/components/WelcomePendingModal.tsx");
    expect(welcome.includes("Descargar contacto")).toBe(true);
    expect(welcome.includes("Descargar contacto (.vcf)")).toBe(true);
    expect(welcome.includes("Copiar número")).toBe(true);
    expect(welcome.includes("downloadContact")).toBe(true);
    expect(welcome.includes("normalizeContactPhone(row.phone)")).toBe(true);
    expect(welcome.includes(".vcf")).toBe(true);

    const detail = readSource("admin/src/components/UserDetailModal.tsx");
    expect(detail.includes("Descargar contacto")).toBe(true);
    expect(detail.includes("Descargar contacto (.vcf)")).toBe(true);
    expect(detail.includes("Copiar número")).toBe(true);
    expect(detail.includes("downloadContact")).toBe(true);
    expect(detail.includes("contactPhone ?")).toBe(true);
    expect(detail.includes("Importá el .vcf")).toBe(true);
    expect(detail.includes("WhatsApp no crea contactos desde un link")).toBe(true);
  });
});