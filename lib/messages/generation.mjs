// Pure message rendering for the F15 catalog. Kept free of database access so
// the admin server can feed it rows and tests can exercise the roster rules
// without a live connection.
//
// Placeholder rules follow docs/design/reservations-backend.md:
// - organizer message: {lista_jugadores} excludes the organizer; when empty the
//   " con {lista_jugadores}" segment is dropped ("para jugar.").
// - player message: {otros_jugadores} is the other roster participants (nicks +
//   guests) minus both the organizer and the recipient — the organizer is
//   already named by {organizador}. With one remaining participant it is
//   rendered as "también va a estar <name>"; with none (team of 2) the whole
//   "También van a estar …" segment is dropped.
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
  return match ? `${match[3]}/${match[2]}/${match[1]}` : iso;
}

export function formatTime(value) {
  if (typeof value !== "string") return "";
  const match = /^(\d{2}):(\d{2})/.exec(value);
  return match ? `${match[1]}:${match[2]}` : value;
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
    output = output.split(`{${key}}`).join(value);
  }
  return output
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

export function buildOrganizerBody(template, context) {
  const others = (context.others ?? []).map(cleanText).filter(Boolean);
  let body = String(template ?? "");
  if (others.length > 0) {
    body = body.split("{lista_jugadores}").join(others.join(", "));
  } else {
    body = body.split(" con {lista_jugadores}").join("");
    body = body.split("{lista_jugadores}").join("");
  }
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
  let body = String(template ?? "");
  if (others.length === 0) {
    // Team of 2 (organizer + recipient): the organizer is already named by
    // {organizador}, so the whole "También van a estar …" sentence disappears.
    for (const segment of [
      "También van a estar {otros_jugadores}.",
      "también van a estar {otros_jugadores}.",
      "También van a estar {otros_jugadores}",
      "también van a estar {otros_jugadores}",
    ]) {
      body = body.split(segment).join("");
    }
    body = body.split("{otros_jugadores}").join("");
  } else if (others.length === 1) {
    body = body
      .split("También van a estar {otros_jugadores}")
      .join(`También va a estar ${others[0]}`)
      .split("también van a estar {otros_jugadores}")
      .join(`también va a estar ${others[0]}`);
    body = body.split("{otros_jugadores}").join(others[0]);
  } else {
    body = body.split("{otros_jugadores}").join(others.join(", "));
  }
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
    throw new Error("Faltan las plantillas 'organizador' o 'jugador' en el catálogo.");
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