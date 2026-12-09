// Pure message rendering for the F15/F24 catalog. Kept free of database access
// so the admin server can feed it rows and tests can exercise the roster rules
// without a live connection.
//
// Placeholder rules follow docs/design/messages.md:
// - organizer message: {bloque_jugadores} renders " con <names>" or "" when the
//   organizer plays alone, so the conditional segment can never be broken by an
//   edited body. {lista_jugadores} is still available as a plain comma list.
// - player message: {bloque_otros} renders " Tambi\u00e9n van a estar <names>." or
//   " Tambi\u00e9n va a estar <name>." or "" for a team of two. {otros_jugadores} is
//   the plain list without the surrounding sentence.
// - {monto} is ARS with thousands separator and "$" (es-AR, no decimals).
// - recipient_phone is the normalized AR mobile (or null); guests never receive
//   a message even when they carry a phone.

import { normalizePhone } from "./phone.mjs";

const currency = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

export const ALIAS_PLACEHOLDER = "alias a configurar";

export function cleanText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatDate(iso) {
  if (typeof iso !== "string") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? match[3] + "/" + match[2] + "/" + match[1] : iso;
}

export function formatTime(value) {
  if (typeof value !== "string") return "";
  const match = /^(\d{2}):(\d{2})/.exec(value);
  return match ? match[1] + ":" + match[2] : value;
}

export function formatAmountArs(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return currency.format(0);
  return currency.format(value);
}

// Split/join keeps "$" sequences inside user names from being treated as
// replacement patterns, and the cleanup pass removes the double spaces left by
// a dropped template segment.
function applyValues(template, values) {
  let output = String(template ?? "");
  for (const [key, value] of Object.entries(values)) {
    output = output.split("{" + key + "}").join(value);
  }
  return output
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

export function buildOrganizerBody(template, context) {
  const others = (context.others ?? []).map(cleanText).filter(Boolean);
  const roster = others.join(", ");
  const block = others.length > 0 ? " con " + roster : "";
  let body = String(template ?? "");
  if (body.includes("{bloque_jugadores}")) {
    body = body.split("{bloque_jugadores}").join(block);
  } else if (others.length === 0) {
    // Backwards-compatible literal segment for bodies edited before the block
    // placeholder: drop " con {lista_jugadores}" when the organizer is alone.
    body = body.split(" con {lista_jugadores}").join("");
  }
  body = body.split("{lista_jugadores}").join(roster);
  return applyValues(body, {
    organizador: cleanText(context.organizer),
    fecha: context.date,
    hora: context.time,
    monto: context.amount,
    alias: cleanText(context.alias) || ALIAS_PLACEHOLDER,
  });
}

export function buildPlayerBody(template, context) {
  const others = (context.others ?? []).map(cleanText).filter(Boolean);
  const roster = others.join(", ");
  let block = "";
  if (others.length === 1) {
    block = " Tambi\u00e9n va a estar " + others[0] + ".";
  } else if (others.length > 1) {
    block = " Tambi\u00e9n van a estar " + roster + ".";
  }
  let body = String(template ?? "");
  if (body.includes("{bloque_otros}")) {
    body = body.split("{bloque_otros}").join(block);
  } else if (others.length === 0) {
    // Backwards-compatible literal segment for bodies edited before the block
    // placeholder: remove the whole sentence when nobody else remains.
    for (const segment of [
      "Tambi\u00e9n van a estar {otros_jugadores}.",
      "tambi\u00e9n van a estar {otros_jugadores}.",
      "Tambi\u00e9n van a estar {otros_jugadores}",
      "tambi\u00e9n van a estar {otros_jugadores}",
    ]) {
      body = body.split(segment).join("");
    }
  } else if (others.length === 1) {
    body = body
      .split("Tambi\u00e9n van a estar {otros_jugadores}")
      .join("Tambi\u00e9n va a estar " + others[0])
      .split("tambi\u00e9n van a estar {otros_jugadores}")
      .join("tambi\u00e9n va a estar " + others[0]);
  }
  body = body.split("{otros_jugadores}").join(roster);
  return applyValues(body, {
    invitado: cleanText(context.guest),
    organizador: cleanText(context.organizer),
    fecha: context.date,
    hora: context.time,
  });
}

export function generateReservationMessages({ reservation, templates, alias = "" }) {
  const byKey = new Map((templates ?? []).map((template) => [template.key, template]));
  const organizerTemplate = byKey.get("organizador");
  const playerTemplate = byKey.get("jugador");
  if (!organizerTemplate || !playerTemplate) {
    throw new Error("Faltan las plantillas 'organizador' o 'jugador' en el cat\u00e1logo.");
  }

  const roster = [...(reservation.roster ?? [])].sort((a, b) => a.position - b.position);
  const organizerSlot = roster.find((slot) => slot.position === 0) ?? null;
  const organizer = cleanText(reservation.organizer || organizerSlot?.name || "");
  const organizerPhone = reservation.organizer_phone ?? organizerSlot?.phone ?? null;

  const participants = roster
    .filter((slot) => slot.position > 0)
    .map((slot) => ({
      profile_id: slot.profile_id ?? null,
      name: cleanText(slot.name || slot.guest_name || ""),
      phone: slot.phone ?? null,
      is_guest: !slot.profile_id,
    }))
    .filter((participant) => participant.name.length > 0);

  const registered = participants.filter((participant) => !participant.is_guest);
  const guests = participants.filter((participant) => participant.is_guest);
  const date = formatDate(reservation.date);
  const time = formatTime(reservation.start_time);
  const amountArs = reservation.final_amount_ars ?? reservation.total_price_ars;
  const aliasValue = cleanText(alias);

  const organizerBody = buildOrganizerBody(organizerTemplate.body, {
    organizer,
    others: participants.map((participant) => participant.name),
    date,
    time,
    amount: formatAmountArs(amountArs),
    alias: aliasValue,
  });

  const messages = [
    {
      recipient_type: "organizer",
      recipient_profile_id: organizerSlot?.profile_id ?? null,
      recipient_name: organizer,
      recipient_phone: normalizePhone(organizerPhone),
      channel: "copy",
      subject: null,
      body: organizerBody,
    },
  ];

  for (const player of registered) {
    // Excluding by profile_id keeps a guest with the same display name in the
    // roster text. Guests are never recipients. The organizer is intentionally
    // left out: {organizador} already names them.
    const others = participants
      .filter((participant) => participant.profile_id !== player.profile_id)
      .map((participant) => participant.name)
      .filter(Boolean);
    messages.push({
      recipient_type: "player",
      recipient_profile_id: player.profile_id,
      recipient_name: player.name,
      recipient_phone: normalizePhone(player.phone),
      channel: "copy",
      subject: null,
      body: buildPlayerBody(playerTemplate.body, {
        guest: player.name,
        organizer,
        others,
        date,
        time,
      }),
    });
  }

  return {
    reservation_id: reservation.id,
    date: reservation.date,
    end_date: reservation.end_date,
    start_time: reservation.start_time,
    end_time: reservation.end_time,
    amount_ars: amountArs,
    alias: aliasValue,
    alias_configured: aliasValue.length > 0,
    organizer,
    registered_players: registered.map((participant) => participant.name),
    guest_names: guests.map((participant) => participant.name),
    messages,
  };
}
