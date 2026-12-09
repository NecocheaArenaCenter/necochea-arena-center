// Canonical message template definitions for the NAC WhatsApp catalog (F24).
//
// This module is the single source of truth for:
// - the default body of every editable template (used by "restaurar por defecto"),
// - the placeholders each template may use,
// - the placeholders a body must keep so the generator can never silently lose
//   required reservation data.
//
// It is free of database and Next imports so the admin server and tests can use
// it directly. Template bodies avoid semicolons because the migration runner
// naively splits migrations on semicolons.

export const WELCOME_FALLBACK_BODY =
  "\u00a1Hola {nick}! Creaste una cuenta en Necochea Arena Center. Apret\u00e1 este link para terminar el armado: {link}. Necochea Arena Center \u00b7 {sitio}";

export const RECOVERY_FALLBACK_BODY =
  "Hola {nick}, recibimos un pedido para recuperar tu contrase\u00f1a. Us\u00e1 este enlace: {link}. Si no fuiste vos, ignor\u00e1 este mensaje. Necochea Arena Center \u00b7 {sitio}";

export const TEMPLATE_DEFINITIONS = {
  bienvenida: {
    key: "bienvenida",
    category: "cuenta",
    name: "Bienvenida por WhatsApp",
    channel: "copy",
    subject: null,
    position: 0,
    body: WELCOME_FALLBACK_BODY,
    allowed: ["nick", "link", "sitio"],
    required: ["nick", "link"],
    requiredGroups: [],
  },
  olvido: {
    key: "olvido",
    category: "cuenta",
    name: "Recuperaci\u00f3n de contrase\u00f1a por WhatsApp",
    channel: "copy",
    subject: null,
    position: 1,
    body: RECOVERY_FALLBACK_BODY,
    allowed: ["nick", "link", "sitio"],
    required: ["nick", "link"],
    requiredGroups: [],
  },
  organizador: {
    key: "organizador",
    category: "reservas",
    name: "Organizador",
    channel: "copy",
    subject: null,
    position: 0,
    body:
      "Buenos d\u00edas! {organizador}, realizaste una reserva para jugar{bloque_jugadores} el d\u00eda {fecha} a las {hora}. Te recordamos que para confirmar la reserva ten\u00e9s que abonar {monto} a este alias: {alias}. Una vez confirmada la misma se cambiar\u00e1 el estado de las PCs en el calendario online. Gracias por elegirnos.",
    allowed: [
      "organizador",
      "bloque_jugadores",
      "lista_jugadores",
      "fecha",
      "hora",
      "monto",
      "alias",
    ],
    required: ["organizador", "fecha", "hora", "monto", "alias"],
    // Either the conditional block or the plain list keeps the roster visible.
    requiredGroups: [["bloque_jugadores", "lista_jugadores"]],
  },
  jugador: {
    key: "jugador",
    category: "reservas",
    name: "Jugador invitado",
    channel: "copy",
    subject: null,
    position: 1,
    body:
      "Buenos d\u00edas {invitado}, fuiste invitado a jugar en Necochea Arena Center el d\u00eda {fecha} a las {hora} por parte de {organizador}.{bloque_otros} Habl\u00e1 con ellos para organizar. \u00a1Te esperamos!",
    allowed: [
      "invitado",
      "organizador",
      "bloque_otros",
      "otros_jugadores",
      "fecha",
      "hora",
    ],
    required: ["invitado", "organizador", "fecha", "hora"],
    requiredGroups: [["bloque_otros", "otros_jugadores"]],
  },
};

export function templateDefinition(key) {
  return TEMPLATE_DEFINITIONS[key] ?? null;
}

// Split/join keeps "$" sequences inside user values from being treated as
// replacement patterns.
export function renderTemplate(body, values) {
  let output = String(body ?? "");
  for (const [key, value] of Object.entries(values ?? {})) {
    output = output.split("{" + key + "}").join(String(value ?? ""));
  }
  return output;
}

export function parseTemplatePlaceholders(body) {
  const raw = [];
  const source = String(body ?? "");
  const regex = /\{([^{}]*)\}/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    raw.push(match[1]);
  }
  const leftover = source.replace(/\{[^{}]*\}/g, "");
  if (/[{}]/.test(leftover)) {
    return { ok: false, error: "Hay llaves sueltas o placeholders sin cerrar." };
  }

  const placeholders = [];
  for (const token of raw) {
    if (!/^[a-z_]+$/.test(token)) {
      return { ok: false, error: "Placeholder inv\u00e1lido: {" + token + "}." };
    }
    if (!placeholders.includes(token)) placeholders.push(token);
  }
  return { ok: true, placeholders };
}

// Validates an edited body against the template contract. Returns
// { ok: true, body, placeholders } or { ok: false, error }.
export function validateTemplateBody(key, body) {
  const definition = templateDefinition(key);
  if (!definition) return { ok: false, error: "Plantilla desconocida." };
  if (typeof body !== "string") {
    return { ok: false, error: "El cuerpo debe ser texto." };
  }
  const trimmed = body.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "El cuerpo no puede estar vac\u00edo." };
  }
  if (trimmed.length > 4000) {
    return { ok: false, error: "El cuerpo no puede superar los 4000 caracteres." };
  }

  const parsed = parseTemplatePlaceholders(trimmed);
  if (!parsed.ok) return parsed;

  const used = new Set(parsed.placeholders);
  for (const token of used) {
    if (!definition.allowed.includes(token)) {
      return { ok: false, error: "Placeholder no permitido: {" + token + "}." };
    }
  }
  for (const required of definition.required) {
    if (!used.has(required)) {
      return {
        ok: false,
        error: "Falta el placeholder obligatorio {" + required + "}.",
      };
    }
  }
  for (const group of definition.requiredGroups) {
    if (!group.some((token) => used.has(token))) {
      return {
        ok: false,
        error:
          "Falta uno de los placeholders obligatorios: " +
          group.map((token) => "{" + token + "}").join(" o ") +
          ".",
      };
    }
  }

  return {
    ok: true,
    body: trimmed,
    placeholders: definition.allowed.filter((token) => used.has(token)),
  };
}
