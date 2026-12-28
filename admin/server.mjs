// NAC Admin API - local helper for data/nac.db (reads + local writes).
// Option A: the Next.js site and this admin run on the same PC and share the
// same SQLite file. Writes use BEGIN IMMEDIATE and commit before responding so
// the public calendar sees them immediately. The admin API stays bound to
// 127.0.0.1. F19 adds a separate LAN listener on 0.0.0.0:3100 for the pilot
// agent (it is the only network surface the gaming PC can reach); never expose
// the loopback admin API on a network.
import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  allocateBoxes,
  evaluateAllocation,
  summarizeFreeBoxes,
  CONTIGUITY_WARNING,
} from "../lib/reservations/allocation.mjs";
import { generateReservationMessages } from "../lib/messages/generation.mjs";
import {
  RECOVERY_FALLBACK_BODY,
  TEMPLATE_DEFINITIONS,
  renderTemplate,
  validateTemplateBody,
} from "../lib/messages/templates.mjs";
import { normalizePhone, normalizePhoneParts, formatPhoneDisplay } from "../lib/messages/phone.mjs";
import {
  createWelcomeToken,
  buildWelcomeLink,
  renderWelcomeBody,
  resolveSiteUrl,
  WELCOME_TEMPLATE_KEY,
} from "../lib/auth/welcome-token.mjs";
import { AgentError, createAgentService } from "./agents.mjs";

// The admin is usually launched from `admin/`, so process.cwd() does not point
// at the repo root. Load the root .env.local without overriding variables that
// are already set (tests and CI configure their own environment).
function loadRootEnv() {
  try {
    const text = readFileSync(fileURLToPath(new URL("../.env.local", import.meta.url)), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match || process.env[match[1]] !== undefined) continue;
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    // .env.local is optional (tests and CI set env explicitly).
  }
}
loadRootEnv();

const HOST = "127.0.0.1";
const PORT = Number(process.env.ADMIN_API_PORT ?? 3001);
const DB_PATH = process.env.ADMIN_DB_PATH ?? fileURLToPath(new URL("../data/nac.db", import.meta.url));
const MAX_PLAYERS = 6;
const MAX_BODY_BYTES = 64 * 1024;
const ADMIN_API_VERSION = "f19";
const AGENT_HOST = process.env.NAC_AGENT_HOST ?? "0.0.0.0";
const AGENT_PORT = Number(process.env.NAC_AGENT_PORT ?? 3100);
const MAX_AGENT_BODY_BYTES = 16 * 1024;
const DB_PRAGMAS = "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;";

let db = null;
let dbError = null;

function getDb() {
  if (db) return db;
  if (dbError) throw dbError;
  if (!existsSync(DB_PATH)) {
    dbError = new Error(`No se encontro la base SQLite en ${DB_PATH}. Ejecuta "npm run db:setup" en la raiz del repo.`);
    throw dbError;
  }
  try {
    db = new DatabaseSync(DB_PATH);
    db.exec(DB_PRAGMAS);
  } catch (error) {
    dbError = error instanceof Error ? error : new Error(String(error));
    throw dbError;
  }
  return db;
}

function all(sql, ...params) {
  return getDb().prepare(sql).all(...params);
}

function one(sql, ...params) {
  return getDb().prepare(sql).get(...params) ?? null;
}

function run(sql, ...params) {
  return getDb().prepare(sql).run(...params);
}

const agentService = createAgentService({ all, one, run, getDb });

function todayISO() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function isDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isCalendarDate(value) {
  if (!isDate(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function isMonth(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

function monthRange(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, "0")}`,
  };
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function minutesFromTime(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function shiftDateTime(date, time, deltaMinutes) {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  const base = Date.UTC(year, month - 1, day, hours, minutes) + deltaMinutes * 60_000;
  const shifted = new Date(base);
  return {
    date: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`,
  };
}

function dateTimeKey(date, time) {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return Date.UTC(year, month - 1, day, hours, minutes);
}

class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    if (fields && Object.keys(fields).length > 0) this.fields = fields;
  }
}

function fail(status, message, fields) {
  throw new HttpError(status, message, fields);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function sqliteKind(error) {
  const message = errorMessage(error);
  const code =
    error && typeof error === "object" && typeof error.code === "string" ? error.code : "";
  const errcode =
    error && typeof error === "object" && typeof error.errcode === "number" ? error.errcode : undefined;
  if (code === "SQLITE_BUSY" || errcode === 5 || message.includes("database is locked")) return "busy";
  if (
    code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    errcode === 1555 ||
    errcode === 2067 ||
    message.includes("UNIQUE constraint failed") ||
    message.includes("PRIMARY KEY constraint failed")
  ) {
    return "unique";
  }
  if (
    code === "SQLITE_CONSTRAINT_FOREIGNKEY" ||
    errcode === 787 ||
    message.includes("FOREIGN KEY constraint failed")
  ) {
    return "foreign_key";
  }
  if (code === "SQLITE_CONSTRAINT_CHECK" || errcode === 275 || message.includes("CHECK constraint failed")) {
    return "check";
  }
  if (
    code === "SQLITE_CONSTRAINT_NOTNULL" ||
    errcode === 1299 ||
    message.includes("NOT NULL constraint failed")
  ) {
    return "not_null";
  }
  return "unknown";
}

function isSlotConflict(error) {
  return sqliteKind(error) === "unique" && errorMessage(error).includes("reservation_slots");
}

const RESERVATION_COLUMNS = `
  r.id, r.date, r.end_date, r.start_time, r.end_time, r.duration_hours, r.status, r.payment_status,
  r.payment_method, r.visibility, r.hourly_price_ars, r.total_price_ars, r.extras_total_ars,
  r.final_amount_ars, r.source, r.notes, r.created_at, r.updated_at,
  r.confirmed_by, r.confirmed_at, r.confirmation_source, r.proof_reference,
  p.username AS organizer, p.full_name AS organizer_name, p.phone AS organizer_phone
`;

function decorateReservation(row) {
  const boxRows = all(
    `SELECT rb.box_id, b.side, b.number
       FROM reservation_boxes rb
       JOIN pc_boxes b ON b.id = rb.box_id
      WHERE rb.reservation_id = ?
      ORDER BY rb.position`,
    row.id
  );
  const boxes = boxRows.map((box) => ({
    id: box.box_id,
    side: box.side,
    number: box.number,
  }));
  // One row per roster slot so the admin detail can render positions and offer
  // a replacement in an empty slot. Guests carry guest_name and a NULL profile_id.
  const roster = all(
    `SELECT rp.position, rp.profile_id, rp.guest_name, rp.attendance_status,
            COALESCE(pr.username, rp.guest_name) AS name,
            COALESCE(pr.phone, rp.guest_phone) AS phone
       FROM reservation_players rp
       LEFT JOIN profiles pr ON pr.id = rp.profile_id
      WHERE rp.reservation_id = ?
      ORDER BY rp.position`,
    row.id
  ).map((player) => ({
    position: player.position,
    profile_id: player.profile_id,
    guest_name: player.guest_name,
    name: player.name,
    phone: player.phone,
    attendance_status: player.attendance_status,
  }));
  return {
    ...row,
    players: roster
      .map((player) => player.name)
      .filter((name) => typeof name === "string" && name.length > 0),
    roster,
    games: all(
      `SELECT rg.game_id, rg.position, g.title, g.is_active
         FROM reservation_games rg
         JOIN games g ON g.id = rg.game_id
        WHERE rg.reservation_id = ?
        ORDER BY rg.position`,
      row.id
    ).map((game) => ({
      id: game.game_id,
      title: game.title,
      is_active: game.is_active,
      position: game.position,
    })),
    events: all(
      `SELECT id, type, actor_profile_id, actor_role, message, created_at, read_at
         FROM reservation_events
        WHERE reservation_id = ?
        ORDER BY created_at`,
      row.id
    ),
    boxes: boxes.map((box) => box.id),
    allocation: evaluateAllocation(boxes),
  };
}

function reservationById(id) {
  const row = one(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.id = ?`,
    id
  );
  return row ? decorateReservation(row) : null;
}

function reservationRows(date) {
  return all(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.date = ?
      ORDER BY r.start_time, r.end_time, p.username`,
    date
  ).map(decorateReservation);
}

function reservationRowsRange(from, to) {
  return all(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.date >= ? AND r.date <= ?
      ORDER BY r.date, r.start_time, r.end_time, p.username`,
    from,
    to
  ).map(decorateReservation);
}

function upcomingRows(limit) {
  return all(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.date >= ? AND r.status <> 'cancelled'
      ORDER BY r.date, r.start_time
      LIMIT ?`,
    todayISO(),
    limit
  ).map(decorateReservation);
}

function boxRows(date) {
  const boxes = all(`SELECT id, side, number FROM pc_boxes ORDER BY side, number`);
  const occupied = all(
    `SELECT rb.box_id, r.id AS reservation_id, r.start_time, r.end_time, r.status, r.payment_status,
            p.username AS organizer
       FROM reservation_boxes rb
       JOIN reservations r ON r.id = rb.reservation_id
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.date = ? AND r.status <> 'cancelled'
      ORDER BY r.start_time`,
    date
  );
  const maintenance = all(
    `SELECT mb.box_id, bm.start_time, bm.end_time, bm.id AS maintenance_id
       FROM maintenance_boxes mb
       JOIN box_maintenance bm ON bm.id = mb.maintenance_id
      WHERE bm.date = ?`,
    date
  );

  const byBox = new Map(boxes.map((box) => [box.id, { windows: [], maintenance: [] }]));
  for (const row of occupied) {
    byBox.get(row.box_id)?.windows.push({
      reservation_id: row.reservation_id,
      start_time: row.start_time,
      end_time: row.end_time,
      status: row.status,
      payment_status: row.payment_status,
      organizer: row.organizer,
    });
  }
  for (const row of maintenance) {
    byBox.get(row.box_id)?.maintenance.push({
      maintenance_id: row.maintenance_id,
      start_time: row.start_time,
      end_time: row.end_time,
    });
  }

  return boxes.map((box) => {
    const info = byBox.get(box.id);
    const state = info.windows.length > 0 ? "occupied" : info.maintenance.length > 0 ? "maintenance" : "free";
    return {
      id: box.id,
      side: box.side,
      number: box.number,
      state,
      windows: info.windows,
      maintenance: info.maintenance,
    };
  });
}

function boxDayDetail(boxId, date) {
  const info = boxRows(date).find((box) => box.id === boxId);
  if (!info) fail(404, `No existe la PC ${boxId}.`);
  // Full decorated rows so the admin modal can show organizer, roster (guests
  // included), status and payment for every reservation touching this PC.
  const reservations = reservationRows(date).filter((row) => row.boxes.includes(boxId));
  return {
    date,
    box: { id: info.id, side: info.side, number: info.number },
    state: info.state,
    free: info.state === "free",
    reservations,
    maintenance: info.maintenance,
  };
}

const PC_AGENT_NOTE =
  "Agente no configurado: la PC todavía no está conectada al panel.";
const PC_CONTROL_NOTE = "Requiere agente en la PC";
const PC_CONTROL_ACTIONS = [
  { id: "lock", label: "Bloquear" },
  { id: "unlock", label: "Desbloquear" },
  { id: "session_start", label: "Iniciar sesión" },
  { id: "session_end", label: "Finalizar sesión" },
  { id: "reboot", label: "Reiniciar" },
  { id: "maintenance", label: "Modo mantenimiento" },
  { id: "recreate_child", label: "Recrear hijo" },
  { id: "reset_system", label: "Restablecer sistema" },
  { id: "update_image", label: "Actualizar imagen" },
];

function addDaysISO(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

function localDateISO(now) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function nowMinuteKey(now) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
}

function isWithinWindow(row, moment) {
  const start = dateTimeKey(row.date, row.start_time);
  const end = dateTimeKey(row.end_date || row.date, row.end_time);
  return start <= moment && moment < end;
}

function sessionSummary(row) {
  return {
    reservation_id: row.id,
    date: row.date,
    end_date: row.end_date,
    start_time: row.start_time,
    end_time: row.end_time,
    status: row.status,
    payment_status: row.payment_status,
    organizer: row.organizer,
  };
}

// F18 read-only skeleton: the 12 boxes stay schedule-driven demo rows and the
// visible controls remain disabled. F19 adds the pilot agent snapshot on the
// `pilot` field instead of changing the box payload.
function pcsOverview(date = todayISO(), now = new Date()) {
  const boxes = all(`SELECT id, side, number FROM pc_boxes ORDER BY side, number`);
  const dayRows = reservationRows(date).filter((row) => row.status !== "cancelled");
  const upcoming = reservationRowsRange(date, addDaysISO(date, 30)).filter(
    (row) => row.status !== "cancelled"
  );
  const maintenance = all(
    `SELECT mb.box_id, bm.start_time, bm.end_time
       FROM maintenance_boxes mb
       JOIN box_maintenance bm ON bm.id = mb.maintenance_id
      WHERE bm.date = ?`,
    date
  );
  const moment = nowMinuteKey(now);
  const isToday = localDateISO(now) === date;

  return {
    date,
    now: now.toISOString(),
    source: "demo",
    note:
      "Los 12 boxes son de demostración hasta que lleguen las PCs reales. " +
      "El entorno está preparado; los agentes se instalan en el piloto.",
    agent: {
      mode: "not_configured",
      note: PC_AGENT_NOTE,
    },
    pilot: agentService.pilotSnapshot(now),
    boxes: boxes.map((box) => {
      const day = dayRows.filter((row) => row.boxes.includes(box.id));
      const maintenanceWindows = maintenance
        .filter((row) => row.box_id === box.id)
        .map((row) => ({ start_time: row.start_time, end_time: row.end_time }));
      const current = isToday
        ? day.find((row) => isWithinWindow(row, moment)) ?? null
        : null;
      const next = upcoming
        .filter((row) => row.boxes.includes(box.id))
        .filter((row) => (isToday ? dateTimeKey(row.date, row.start_time) > moment : true))
        .slice(0, 3)
        .map(sessionSummary);
      const scheduleState =
        maintenanceWindows.length > 0
          ? "maintenance"
          : current || day.some((row) => row.status === "occupied")
            ? "in_use"
            : "free";
      return {
        id: box.id,
        side: box.side,
        number: box.number,
        state: scheduleState,
        schedule_state: scheduleState,
        agent: {
          status: "not_configured",
          online: false,
          last_seen: null,
          note: PC_AGENT_NOTE,
        },
        current_session: current ? sessionSummary(current) : null,
        next_reservations: next,
        maintenance: maintenanceWindows,
        controls: {
          enabled: false,
          requires_agent: true,
          note: PC_CONTROL_NOTE,
          actions: PC_CONTROL_ACTIONS,
        },
      };
    }),
  };
}
function overview(date) {
  const reservations = reservationRows(date);
  const boxes = boxRows(date);
  const active = reservations.filter((row) => row.status !== "cancelled");
  const revenue = active.reduce((sum, row) => sum + row.total_price_ars, 0);
  return {
    date,
    today: todayISO(),
    reservations,
    boxes,
    kpis: {
      reservations: active.length,
      cancelled: reservations.filter((row) => row.status === "cancelled").length,
      pending: active.filter((row) => row.status === "pending_payment").length,
      revenue,
      occupied: boxes.filter((box) => box.state === "occupied").length,
      maintenance: boxes.filter((box) => box.state === "maintenance").length,
      free: boxes.filter((box) => box.state === "free").length,
      totalBoxes: boxes.length,
    },
    upcoming: upcomingRows(5),
  };
}

function games() {
  const list = all(
    `SELECT id, title, tagline, genre, subgenre, average_match_duration, learning_curve,
            official_tournaments, access_note, image_path, is_active, is_featured, position, updated_at
       FROM games ORDER BY position, title`
  );
  const platforms = all(`SELECT game_id, platform_id FROM game_platforms`);
  const platformRows = all(
    `SELECT id, name, is_active, position, updated_at FROM platforms ORDER BY position, name`
  );
  const platformNames = new Map(platformRows.map((row) => [row.id, row.name]));
  const formats = all(`SELECT game_id, format FROM game_team_formats ORDER BY game_id, position`);
  const perspectives = all(`SELECT game_id, perspective FROM game_perspectives ORDER BY game_id, position`);
  return {
    games: list.map((game) => ({
      ...game,
      platform_ids: platforms.filter((row) => row.game_id === game.id).map((row) => row.platform_id),
      platforms: platforms
        .filter((row) => row.game_id === game.id)
        .map((row) => platformNames.get(row.platform_id) ?? row.platform_id),
      formats: formats.filter((row) => row.game_id === game.id).map((row) => row.format),
      perspectives: perspectives.filter((row) => row.game_id === game.id).map((row) => row.perspective),
    })),
    pricing: all(
      `SELECT player_count, label, hourly_price_ars, is_featured FROM pricing_tiers ORDER BY player_count`
    ),
    platforms: platformRows,
  };
}

function isoDaysAgo(days) {
  return addDaysISO(localDateISO(new Date()), -(days - 1));
}

// F25 game analytics: counts only non-cancelled reservations in the window so a
// cancelled reservation keeps its audit rows but does not inflate usage.
function gamesAnalytics(days = 30) {
  const windowDays = Number.isInteger(days) && days >= 1 && days <= 365 ? days : 30;
  const since = isoDaysAgo(windowDays);
  const until = todayISO();
  const totals = one(
    `SELECT COUNT(*) AS selections,
            COUNT(DISTINCT rg.reservation_id) AS reservations
       FROM reservation_games rg
       JOIN reservations r ON r.id = rg.reservation_id
      WHERE r.status <> 'cancelled' AND r.date >= ? AND r.date <= ?`,
    since,
    until
  );
  const totalSelections = Number(totals.selections);
  const top = all(
    `SELECT rg.game_id AS game_id, COALESCE(g.title, rg.game_id) AS title,
            COALESCE(g.is_active, 0) AS is_active, COUNT(*) AS count
       FROM reservation_games rg
       JOIN reservations r ON r.id = rg.reservation_id
       LEFT JOIN games g ON g.id = rg.game_id
      WHERE r.status <> 'cancelled' AND r.date >= ? AND r.date <= ?
      GROUP BY rg.game_id
      ORDER BY count DESC, title COLLATE NOCASE
      LIMIT 5`,
    since,
    until
  ).map((row) => ({
    game_id: row.game_id,
    title: row.title,
    is_active: Number(row.is_active),
    count: Number(row.count),
  }));
  const zero = all(
    `SELECT g.id AS game_id, g.title AS title
       FROM games g
      WHERE g.is_active = 1
        AND NOT EXISTS (
          SELECT 1
            FROM reservation_games rg
            JOIN reservations r ON r.id = rg.reservation_id
           WHERE rg.game_id = g.id AND r.status <> 'cancelled' AND r.date >= ? AND r.date <= ?
        )
      ORDER BY g.position, g.title`,
    since,
    until
  ).map((row) => ({ game_id: row.game_id, title: row.title }));
  const platformShare = all(
    `SELECT p.id AS platform_id, p.name AS name, COUNT(*) AS count
       FROM reservation_games rg
       JOIN reservations r ON r.id = rg.reservation_id
       JOIN game_platforms gp ON gp.game_id = rg.game_id
       JOIN platforms p ON p.id = gp.platform_id
      WHERE r.status <> 'cancelled' AND r.date >= ? AND r.date <= ?
      GROUP BY p.id
      ORDER BY count DESC, p.name`,
    since,
    until
  ).map((row) => ({
    platform_id: row.platform_id,
    name: row.name,
    count: Number(row.count),
    share:
      totalSelections > 0
        ? Math.round((Number(row.count) / totalSelections) * 1000) / 1000
        : 0,
  }));
  return {
    days: windowDays,
    since,
    until,
    total_selections: totalSelections,
    total_reservations: Number(totals.reservations),
    top,
    zero,
    platform_share: platformShare,
  };
}

// Closures merge two independent daily aggregates: collected revenue from
// reservations (approved and not cancelled) and expenses. Revenue is recognized by
// the reservation start date. Days that only carry expenses still show up.
function closureRows(from, to) {
  const revenueRows = all(
    `SELECT date,
            SUM(CASE WHEN payment_status = 'approved' AND status <> 'cancelled' THEN total_price_ars ELSE 0 END) AS revenue,
            SUM(CASE WHEN payment_status = 'approved' AND status <> 'cancelled' THEN 1 ELSE 0 END) AS approved_count,
            SUM(CASE WHEN status <> 'cancelled' AND payment_status <> 'approved' THEN 1 ELSE 0 END) AS pending_count,
            SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count
       FROM reservations
      WHERE date >= ? AND date <= ?
      GROUP BY date`,
    from,
    to
  );
  const expenseRows = all(
    `SELECT date, COALESCE(SUM(amount_ars), 0) AS expenses
       FROM expenses
      WHERE date >= ? AND date <= ?
      GROUP BY date`,
    from,
    to
  );

  const byDate = new Map();
  for (const row of revenueRows) {
    byDate.set(row.date, {
      date: row.date,
      revenue: Number(row.revenue),
      expenses: 0,
      reservations: Number(row.approved_count),
      pending: Number(row.pending_count),
      cancelled: Number(row.cancelled_count),
    });
  }
  for (const row of expenseRows) {
    const current = byDate.get(row.date);
    if (current) {
      current.expenses = Number(row.expenses);
      continue;
    }
    byDate.set(row.date, {
      date: row.date,
      revenue: 0,
      expenses: Number(row.expenses),
      reservations: 0,
      pending: 0,
      cancelled: 0,
    });
  }

  return Array.from(byDate.values())
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0))
    .map((day) => ({
      date: day.date,
      revenue: day.revenue,
      expenses: day.expenses,
      net: day.revenue - day.expenses,
      reservations: day.reservations,
      pending: day.pending,
      cancelled: day.cancelled,
    }));
}

function closures({ from, to, month = null }) {
  const byDay = closureRows(from, to);
  const totals = byDay.reduce(
    (sum, day) => ({
      revenue: sum.revenue + day.revenue,
      expenses: sum.expenses + day.expenses,
      reservations: sum.reservations + day.reservations,
      pending: sum.pending + day.pending,
      cancelled: sum.cancelled + day.cancelled,
    }),
    { revenue: 0, expenses: 0, reservations: 0, pending: 0, cancelled: 0 }
  );
  return {
    from,
    to,
    month,
    revenue: totals.revenue,
    expenses: totals.expenses,
    net: totals.revenue - totals.expenses,
    reservations: totals.reservations,
    pending: totals.pending,
    cancelled: totals.cancelled,
    byDay,
  };
}

function topFavorites(includeDemo) {
  const filter = includeDemo ? "" : "WHERE p.is_demo = 0";
  return all(
    `SELECT gf.game_id AS game_id,
            COALESCE(g.title, gf.game_id) AS title,
            COUNT(*) AS count
       FROM game_favorites gf
       JOIN profiles p ON p.id = gf.profile_id
       LEFT JOIN games g ON g.id = gf.game_id
       ${filter}
      GROUP BY gf.game_id
      ORDER BY count DESC, title COLLATE NOCASE
      LIMIT 5`
  ).map((row) => ({ game_id: row.game_id, title: row.title, count: Number(row.count) }));
}

function formatHours(openingTime, closingTime) {
  return `Todos los días · ${openingTime} - ${closingTime}`;
}

function allContacts() {
  const settings = one(`SELECT opening_time, closing_time FROM site_settings WHERE id = 1`);
  return all(
    `SELECT id, key, label, value, position, is_active, updated_at
       FROM site_contacts ORDER BY position, key`
  ).map((row) =>
    row.key === "hours" && settings
      ? { ...row, value: formatHours(settings.opening_time, settings.closing_time), derived: true }
      : { ...row, derived: false }
  );
}

function content(includeDemo) {
  const catalog = games();
  return {
    ...catalog,
    favorites: topFavorites(includeDemo),
    favoritesIncludeDemo: includeDemo,
    site_settings: one(
      `SELECT id, opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours,
              transfer_alias
         FROM site_settings WHERE id = 1`
    ),
    contacts: allContacts(),
  };
}

// F7 content CMS: catalog, pricing and site contact writes. All writes run inside
// BEGIN IMMEDIATE (WAL + busy_timeout are set on the connection) and commit before
// responding so the public site sees them on the next request.
const BASE_CONTACT_KEYS = ["address", "hours", "instagram", "whatsapp", "map"];
const OPTIONAL_CONTACT_KEYS = [
  "facebook",
  "tiktok",
  "email",
  "youtube",
  "discord",
  "steam",
  "x",
];
const LEARNING_CURVES = ["Baja", "Media", "Alta", "Muy alta", "Variable"];
const CONTACT_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;

// F12 accounts: admin-created users. The password hash mirrors the app format in
// lib/auth/session.ts (scrypt N=16384 r=8 p=1, 64-byte key, base64url) so the
// public login keeps working for accounts created from this local admin.
const SCRYPT_PARAMETERS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createPasswordHashSync(password) {
  const salt = randomBytes(16);
  const derivedKey = scryptSync(password, salt, 64, SCRYPT_PARAMETERS);
  return "scrypt$16384$8$1$" + salt.toString("base64url") + "$" + derivedKey.toString("base64url");
}

function validateCreateUserBody(body) {
  plainBody(body);
  const fields = {};
  const username =
    typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!USERNAME_PATTERN.test(username)) {
    fields.username =
      "El nick debe tener entre 3 y 24 caracteres: letras, números o guion bajo.";
  }
  const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
  if (fullName.length < 2 || fullName.length > 100) {
    fields.full_name = "Ingresá nombre y apellido (2 a 100 caracteres).";
  }
  const phoneArea = typeof body.phone_area === "string" ? body.phone_area.trim() : "";
  const phoneNumber = typeof body.phone_number === "string" ? body.phone_number.trim() : "";
  let phone;
  if (phoneArea !== "" || phoneNumber !== "") {
    // Preferred shape: the admin gathers the area code and the subscriber
    // number separately so the stored value is the canonical "+549...".
    const normalized = normalizePhoneParts(phoneArea, phoneNumber);
    if (!normalized) {
      fields.phone = "Ingresá código de área y número sin 15 (ej. 2262 y 217319).";
    } else {
      phone = normalized;
    }
  } else {
    // Legacy raw phone, kept so older callers and tests keep working.
    const legacy = typeof body.phone === "string" ? body.phone.trim() : "";
    if (legacy.length < 7 || legacy.length > 30) {
      fields.phone = "Ingresá un teléfono válido (7 a 30 caracteres).";
    } else {
      phone = legacy;
    }
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    fields.email = "Ingresá un correo electrónico válido.";
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < 8 || password.length > 128) {
    fields.password = "La contraseña debe tener entre 8 y 128 caracteres.";
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { username, fullName, phone, email, password };
}

function createUserRecord(body) {
  const input = validateCreateUserBody(body);

  if (one("SELECT id FROM profiles WHERE lower(username) = ? LIMIT 1", input.username)) {
    fail(409, "Ese nick ya está en uso.", {
      username: "Ese nick ya está en uso. Elegí otro.",
    });
  }
  if (one("SELECT profile_id FROM auth_accounts WHERE lower(email) = ? LIMIT 1", input.email)) {
    fail(409, "Ese correo ya tiene una cuenta.", {
      email: "Ese correo ya tiene una cuenta. Probá con otro.",
    });
  }

  const id = randomUUID();
  const timestamp = nowIso();
  const passwordHash = createPasswordHashSync(input.password);

  try {
    withWriteTransaction(() => {
      // Admin-created accounts are considered verified: the operator already
      // knows the person, so phone_verified_at is set with the same timestamp.
      run(
        "INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at, phone_verified_at) VALUES (?, ?, ?, ?, 'user', 0, ?, ?)",
        id,
        input.username,
        input.fullName,
        input.phone,
        timestamp,
        timestamp
      );
      // No email is sent: the address is marked verified immediately so the
      // account is login-ready. Demo fixtures are never mixed in (is_demo=0).
      run(
        "INSERT INTO auth_accounts (profile_id, email, password_hash, email_verified_at, created_at) VALUES (?, ?, ?, ?, ?)",
        id,
        input.email,
        passwordHash,
        timestamp,
        timestamp
      );
    });
  } catch (error) {
    if (sqliteKind(error) === "unique") {
      const message = errorMessage(error);
      if (message.includes("profiles_username_global") || message.includes("profiles.username")) {
        fail(409, "Ese nick ya está en uso.", {
          username: "Ese nick ya está en uso. Elegí otro.",
        });
      }
      if (message.includes("auth_accounts.email")) {
        fail(409, "Ese correo ya tiene una cuenta.", {
          email: "Ese correo ya tiene una cuenta. Probá con otro.",
        });
      }
      fail(409, "Ya existe una cuenta con esos datos.");
    }
    mapWriteError(error);
  }

  const created = one(
    "SELECT id, username, full_name, phone, role, is_demo, created_at, phone_verified_at FROM profiles WHERE id = ?",
    id
  );
  // Match the /api/profiles row shape so callers can rely on the same type.
  return {
    ...created,
    email: input.email,
    favorites: [],
    must_change_password: 0,
    phone_display: formatPhoneDisplay(created.phone),
  };
}

function listProfiles() {
  const rows = all(
    `SELECT p.id, p.username, p.full_name, p.phone, p.role, p.is_demo, p.created_at,
            p.phone_verified_at,
            a.email, COALESCE(a.must_change_password, 0) AS must_change_password
       FROM profiles p
       LEFT JOIN auth_accounts a ON a.profile_id = p.id
      ORDER BY p.role = 'admin' DESC, p.is_demo ASC, p.username COLLATE NOCASE`
  );
  // F26: favorites stay read-only here. Keep the legacy title list and add the
  // structured rows (with the archived flag) that the user detail renders.
  const favoritesByProfile = new Map();
  for (const favorite of all(
    `SELECT gf.profile_id, gf.game_id, COALESCE(g.title, gf.game_id) AS title,
            COALESCE(g.is_active, 0) AS is_active
       FROM game_favorites gf
       LEFT JOIN games g ON g.id = gf.game_id
      ORDER BY title COLLATE NOCASE`
  )) {
    const list = favoritesByProfile.get(favorite.profile_id);
    if (list) list.push(favorite);
    else favoritesByProfile.set(favorite.profile_id, [favorite]);
  }
  // F26: games played = every non-cancelled reservation where the profile is
  // the organizer or a registered player, joined to reservation_games. The
  // UNION collapses organizer+player duplicates so a multi-player reservation
  // counts once per game. Guests (NULL profile_id) never enter the set.
  const playedByProfile = new Map();
  for (const game of all(
    `WITH participant AS (
       SELECT r.id AS reservation_id, r.organizer_profile_id AS profile_id, r.date AS date
         FROM reservations r
        WHERE r.status <> 'cancelled'
       UNION
       SELECT rp.reservation_id, rp.profile_id, r.date
         FROM reservation_players rp
         JOIN reservations r ON r.id = rp.reservation_id
        WHERE r.status <> 'cancelled' AND rp.profile_id IS NOT NULL
     )
     SELECT pa.profile_id, rg.game_id, COALESCE(g.title, rg.game_id) AS title,
            COALESCE(g.is_active, 0) AS is_active,
            COUNT(DISTINCT pa.reservation_id) AS count, MAX(pa.date) AS last_played
       FROM participant pa
       JOIN reservation_games rg ON rg.reservation_id = pa.reservation_id
       LEFT JOIN games g ON g.id = rg.game_id
      GROUP BY pa.profile_id, rg.game_id
      ORDER BY pa.profile_id, count DESC, last_played DESC, title COLLATE NOCASE`
  )) {
    const entry = {
      game_id: game.game_id,
      title: game.title,
      count: Number(game.count),
      last_played: game.last_played,
      is_active: Number(game.is_active),
    };
    const list = playedByProfile.get(game.profile_id);
    if (list) list.push(entry);
    else playedByProfile.set(game.profile_id, [entry]);
  }
  return rows.map((row) => {
    const favoriteGames = (favoritesByProfile.get(row.id) ?? []).map((favorite) => ({
      game_id: favorite.game_id,
      title: favorite.title,
      is_active: Number(favorite.is_active),
    }));
    return {
      ...row,
      email: row.email ?? null,
      favorites: favoriteGames.map((favorite) => favorite.title),
      favorite_games: favoriteGames,
      games_played: playedByProfile.get(row.id) ?? [],
      phone_display: formatPhoneDisplay(row.phone),
    };
  });
}
// F22B assisted welcome: real accounts that signed up but have not validated
// their phone yet. The admin sends the single-use link over WhatsApp.
function listPendingWelcomes() {
  const rows = all(
    `SELECT p.id, p.username, p.full_name, p.phone, p.created_at, a.email,
            (SELECT MAX(w.sent_at) FROM welcome_tokens w WHERE w.profile_id = p.id) AS last_sent_at
       FROM profiles p
       JOIN auth_accounts a ON a.profile_id = p.id
      WHERE p.is_demo = 0 AND p.phone_verified_at IS NULL
      ORDER BY p.created_at ASC`
  );
  return rows.map((row) => ({
    profile_id: row.id,
    username: row.username,
    full_name: row.full_name,
    phone: row.phone,
    phone_display: formatPhoneDisplay(row.phone),
    email: row.email ?? null,
    created_at: row.created_at,
    last_sent_at: row.last_sent_at ?? null,
  }));
}

function sendWelcomeRecord(id) {
  const profile = one(
    `SELECT p.id, p.username, p.full_name, p.phone, p.phone_verified_at, p.is_demo, a.email
       FROM profiles p
       JOIN auth_accounts a ON a.profile_id = p.id
      WHERE p.id = ?`,
    id
  );
  // Only real accounts with credentials can be activated by a welcome link.
  if (!profile || Number(profile.is_demo) !== 0) fail(404, "No existe el usuario.");
  if (profile.phone_verified_at !== null) fail(409, "Ese usuario ya tiene el teléfono verificado.");
  const contact = normalizePhone(profile.phone);
  if (!contact) fail(400, "El teléfono del usuario no es un móvil válido para WhatsApp.");
  const template = one(
    "SELECT body FROM message_templates WHERE key = ? AND is_active = 1 LIMIT 1",
    WELCOME_TEMPLATE_KEY
  );
  const welcome = createWelcomeToken();
  const link = buildWelcomeLink(resolveSiteUrl(), welcome.token);
  const siteUrl = resolveSiteUrl();
  const message = renderWelcomeBody(template?.body, link, {
    nick: profile.username,
    siteUrl,
  });
  const sentAt = nowIso();
  withWriteTransaction(() => {
    // Resend rotates: any still-unused token for this profile is invalidated.
    run("UPDATE welcome_tokens SET used_at = ? WHERE profile_id = ? AND used_at IS NULL", sentAt, id);
    run(
      `INSERT INTO welcome_tokens
         (id, profile_id, token_hash, expires_at, used_at, sent_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      welcome.id, id, welcome.tokenHash, welcome.expiresAt, sentAt, welcome.createdAt
    );
  });
  return {
    profile_id: id,
    username: profile.username,
    full_name: profile.full_name,
    phone: profile.phone,
    phone_display: formatPhoneDisplay(profile.phone),
    email: profile.email ?? null,
    link,
    message,
    sent_at: sentAt,
    whatsapp_digits: contact,
  };
}

// Temporary passwords are shown once in the admin UI. Only their scrypt hash is
// persisted; the plaintext never touches the database or the server logs.
const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const TEMP_PASSWORD_BYTE_LIMIT =
  Math.floor(256 / TEMP_PASSWORD_ALPHABET.length) * TEMP_PASSWORD_ALPHABET.length;

function generateTemporaryPassword(length = 10) {
  let password = "";
  while (password.length < length) {
    // Rejection sampling keeps the distribution uniform over the alphabet.
    for (const byte of randomBytes(length - password.length)) {
      if (byte >= TEMP_PASSWORD_BYTE_LIMIT) continue;
      password += TEMP_PASSWORD_ALPHABET[byte % TEMP_PASSWORD_ALPHABET.length];
      if (password.length === length) break;
    }
  }
  return password;
}

function resetUserPasswordRecord(id) {
  const current = one(
    `SELECT p.id, p.username, p.is_demo, a.profile_id
       FROM profiles p
       LEFT JOIN auth_accounts a ON a.profile_id = p.id
      WHERE p.id = ?`,
    id
  );
  if (!current) fail(404, "No existe el usuario.");
  if (current.profile_id === null) {
    fail(404, "Ese perfil no tiene una cuenta con contraseña.");
  }

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = createPasswordHashSync(temporaryPassword);
  try {
    withWriteTransaction(() => {
      // Revoke every open session for the account: a reset is also the recovery
      // path for a possibly compromised session, not just a forgotten password.
      run("DELETE FROM auth_sessions WHERE profile_id = ?", id);
      run(
        "UPDATE auth_accounts SET password_hash = ?, must_change_password = 1 WHERE profile_id = ?",
        passwordHash,
        id
      );
    });
  } catch (error) {
    mapWriteError(error);
  }

  return {
    profile_id: current.id,
    username: current.username,
    temporary_password: temporaryPassword,
    must_change_password: 1,
  };
}


// F30 admin delete-user: hard delete only for real non-admin profiles with no
// reservation or play-session footprint. All checks and deletes run in the same
// BEGIN IMMEDIATE transaction so a 409 never leaves a partial delete behind.
// reservation_events.actor_profile_id and expenses.created_by have no FK, so
// their historical ids are intentionally left untouched.
function deleteUserRecord(id) {
  try {
    return withWriteTransaction(() => {
      const profile = one(
        "SELECT id, username, role, is_demo FROM profiles WHERE id = ?",
        id
      );
      if (!profile) fail(404, "No existe el usuario.");
      if (profile.role === "admin") {
        fail(409, "No se puede borrar una cuenta de administrador.");
      }
      if (Number(profile.is_demo) === 1) {
        fail(409, "No se puede borrar un perfil demo.");
      }
      if (one("SELECT 1 AS found FROM reservations WHERE organizer_profile_id = ? LIMIT 1", id)) {
        fail(409, "No se puede borrar el usuario porque es organizador de una reserva.");
      }
      if (one("SELECT 1 AS found FROM reservation_players WHERE profile_id = ? LIMIT 1", id)) {
        fail(409, "No se puede borrar el usuario porque figura como jugador en una reserva.");
      }
      if (one("SELECT 1 AS found FROM play_sessions WHERE profile_id = ? LIMIT 1", id)) {
        fail(409, "No se puede borrar el usuario porque tiene sesiones de juego registradas.");
      }

      // Explicit deletes keep the behavior independent of cascade order, while
      // PRAGMA foreign_keys=ON still guards any unexpected reference.
      const removed = {
        auth_sessions: Number(run("DELETE FROM auth_sessions WHERE profile_id = ?", id).changes),
        auth_accounts: Number(run("DELETE FROM auth_accounts WHERE profile_id = ?", id).changes),
        email_verification_tokens: Number(
          run("DELETE FROM email_verification_tokens WHERE profile_id = ?", id).changes
        ),
        game_favorites: Number(run("DELETE FROM game_favorites WHERE profile_id = ?", id).changes),
        welcome_tokens: Number(run("DELETE FROM welcome_tokens WHERE profile_id = ?", id).changes),
        password_reset_tokens: Number(
          run("DELETE FROM password_reset_tokens WHERE account_id = ?", id).changes
        ),
      };
      run("DELETE FROM profiles WHERE id = ?", id);

      return {
        id: profile.id,
        username: profile.username,
        deleted: true,
        removed,
      };
    });
  } catch (error) {
    mapWriteError(error);
  }
}

// F34 admin edit-phone: only profiles.phone changes. phone_verified_at is
// intentionally left untouched (pending stays pending, verified stays
// verified), there is no unique phone constraint, and no message is sent.
function validateUpdateUserPhoneBody(body) {
  plainBody(body);
  const fields = {};
  const phoneArea = typeof body.phone_area === "string" ? body.phone_area.trim() : "";
  const phoneNumber = typeof body.phone_number === "string" ? body.phone_number.trim() : "";
  let phone = null;
  if (phoneArea !== "" || phoneNumber !== "") {
    const normalized = normalizePhoneParts(phoneArea, phoneNumber);
    if (!normalized) {
      fields.phone = "Ingresá código de área y número sin 15 (ej. 2262 y 217319).";
    } else {
      phone = normalized;
    }
  } else {
    const raw = typeof body.phone === "string" ? body.phone.trim() : "";
    const normalized = raw === "" || raw.length > 40 ? null : normalizePhone(raw);
    // Only canonical AR mobiles: 549 + 10-digit national number.
    if (!normalized || normalized.length !== 13) {
      fields.phone = "Ingresá un teléfono válido (ej. +54 9 2262 217319).";
    } else {
      phone = "+" + normalized;
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { phone };
}

function updateUserPhoneRecord(id, body) {
  const input = validateUpdateUserPhoneBody(body);
  try {
    return withWriteTransaction(() => {
      const profile = one(
        "SELECT id, username, is_demo, phone_verified_at FROM profiles WHERE id = ?",
        id
      );
      if (!profile) fail(404, "No existe el usuario.");
      if (Number(profile.is_demo) === 1) {
        fail(409, "No se puede editar el teléfono de un perfil demo.");
      }
      run("UPDATE profiles SET phone = ? WHERE id = ?", input.phone, id);
      return {
        id: profile.id,
        username: profile.username,
        phone: input.phone,
        phone_display: formatPhoneDisplay(input.phone),
        phone_verified_at: profile.phone_verified_at,
      };
    });
  } catch (error) {
    mapWriteError(error);
  }
}

// F36 admin edit-identity: only profiles.username and profiles.full_name change.
// Demo profiles stay read-only, admin profiles are allowed, phone/email/role/
// password/phone_verified_at are never touched and the nick stays globally
// unique (case-insensitive, like the profiles_username_global index).
function validateUpdateUserIdentityBody(body) {
  plainBody(body);
  const fields = {};
  const username =
    typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!USERNAME_PATTERN.test(username)) {
    fields.username =
      "El nick debe tener entre 3 y 24 caracteres: letras, números o guion bajo.";
  }
  const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
  if (fullName.length < 2 || fullName.length > 100) {
    fields.full_name = "Ingresá nombre y apellido (2 a 100 caracteres).";
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { username, fullName };
}

function updateUserIdentityRecord(id, body) {
  const input = validateUpdateUserIdentityBody(body);
  try {
    return withWriteTransaction(() => {
      const profile = one(
        "SELECT id, username, full_name, is_demo FROM profiles WHERE id = ?",
        id
      );
      if (!profile) fail(404, "No existe el usuario.");
      if (Number(profile.is_demo) === 1) {
        fail(409, "No se puede editar el usuario de un perfil demo.");
      }
      const duplicate = one(
        "SELECT id FROM profiles WHERE lower(username) = ? AND id <> ? LIMIT 1",
        input.username,
        id
      );
      if (duplicate) {
        fail(409, "Ese nick ya está en uso.", {
          username: "Ese nick ya está en uso.",
        });
      }
      run(
        "UPDATE profiles SET username = ?, full_name = ? WHERE id = ?",
        input.username,
        input.fullName,
        id
      );
      return {
        id: profile.id,
        username: input.username,
        full_name: input.fullName,
      };
    });
  } catch (error) {
    if (sqliteKind(error) === "unique") {
      const message = errorMessage(error);
      if (message.includes("profiles_username_global") || message.includes("profiles.username")) {
        fail(409, "Ese nick ya está en uso.", {
          username: "Ese nick ya está en uso.",
        });
      }
    }
    mapWriteError(error);
  }
}

function nowIso() {
  return new Date().toISOString();
}

function plainBody(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "El cuerpo debe ser un objeto JSON.");
  }
}

function slugify(value) {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "item"
  );
}

function uniqueSlug(table, base) {
  let candidate = base;
  let suffix = 2;
  while (one(`SELECT id FROM ${table} WHERE id = ?`, candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
    if (suffix > 1000) throw new Error("No se pudo generar un identificador único.");
  }
  return candidate;
}

function routeId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    fail(400, "Identificador inválido.");
  }
  if (id.length === 0 || id.length > 200) fail(400, "Identificador inválido.");
  return id;
}

function booleanInt(value, field, fields) {
  if (value === undefined || value === null) return undefined;
  if (value === true || value === 1) return 1;
  if (value === false || value === 0) return 0;
  fields[field] = "Debe ser 0 o 1.";
  return undefined;
}

function positivePosition(value, field, fields) {
  if (value === undefined || value === null) return undefined;
  if (!Number.isInteger(value) || value < 0) {
    fields[field] = "La posición debe ser un entero mayor o igual a 0.";
    return undefined;
  }
  return value;
}

function textField(body, name, label, fields, options = {}) {
  const { required = false, max = 200, min = 1 } = options;
  if (body[name] === undefined || body[name] === null) {
    if (required) fields[name] = `${label} es obligatorio.`;
    return undefined;
  }
  if (typeof body[name] !== "string") {
    fields[name] = `${label} debe ser texto.`;
    return undefined;
  }
  const value = body[name].trim();
  if (required && value.length < min) {
    fields[name] = `${label} es obligatorio.`;
    return undefined;
  }
  if (value.length > max) {
    fields[name] = `${label} no puede superar ${max} caracteres.`;
    return undefined;
  }
  return value;
}

function stringArray(body, name, label, fields, options = {}) {
  const { maxItems = 12, maxLength = 40 } = options;
  if (body[name] === undefined || body[name] === null) return undefined;
  if (!Array.isArray(body[name])) {
    fields[name] = `${label} debe ser una lista.`;
    return undefined;
  }
  const result = [];
  for (const item of body[name]) {
    if (typeof item !== "string" || item.trim().length === 0 || item.trim().length > maxLength) {
      fields[name] = `${label} contiene un valor inválido.`;
      return undefined;
    }
    result.push(item.trim());
  }
  if (result.length > maxItems) {
    fields[name] = `${label} admite hasta ${maxItems} valores.`;
    return undefined;
  }
  return result;
}

function validatePlatformBody(body, { partial }) {
  plainBody(body);
  const fields = {};
  let name;
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length === 0 || body.name.trim().length > 80) {
      fields.name = "El nombre es obligatorio (máx. 80 caracteres).";
    } else {
      name = body.name.trim();
    }
  }
  let id;
  if (!partial && body.id !== undefined && body.id !== null && body.id !== "") {
    if (typeof body.id !== "string" || !SLUG_RE.test(body.id)) {
      fields.id = "El identificador debe ser un slug (a-z, 0-9, guiones).";
    } else {
      id = body.id;
    }
  }
  const position = positivePosition(body.position, "position", fields);
  const isActive = booleanInt(body.is_active, "is_active", fields);
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { name, id, position, isActive };
}

function validateGameBody(body, { partial }) {
  plainBody(body);
  const fields = {};
  const title = textField(body, "title", "El título", fields, { required: !partial, max: 120 });
  const tagline = textField(body, "tagline", "El eslogan", fields, { max: 160 });
  const genre = textField(body, "genre", "El género", fields, { required: !partial, max: 60 });
  const subgenre = textField(body, "subgenre", "El subgénero", fields, { max: 60 });
  const average = textField(body, "average_match_duration", "La duración promedio", fields, { max: 40 });
  const imagePath = textField(body, "image_path", "La ruta de imagen", fields, { max: 300 });
  const accessNote = textField(body, "access_note", "La nota de acceso", fields, { max: 300 });
  let id;
  if (!partial && body.id !== undefined && body.id !== null && body.id !== "") {
    if (typeof body.id !== "string" || !SLUG_RE.test(body.id)) {
      fields.id = "El identificador debe ser un slug (a-z, 0-9, guiones).";
    } else {
      id = body.id;
    }
  }
  let learningCurve;
  if (!partial || body.learning_curve !== undefined) {
    const value = body.learning_curve === undefined ? "Media" : body.learning_curve;
    if (typeof value !== "string" || !LEARNING_CURVES.includes(value)) {
      fields.learning_curve = `Curva inválida (${LEARNING_CURVES.join(", ")}).`;
    } else {
      learningCurve = value;
    }
  }
  const official = booleanInt(body.official_tournaments, "official_tournaments", fields);
  const isActive = booleanInt(body.is_active, "is_active", fields);
  const isFeatured = booleanInt(body.is_featured, "is_featured", fields);
  const position = positivePosition(body.position, "position", fields);
  let platformIds;
  if (!partial || body.platform_ids !== undefined) {
    if (!Array.isArray(body.platform_ids) || body.platform_ids.length === 0) {
      fields.platform_ids = "Elegí al menos una plataforma.";
    } else {
      const seen = new Set();
      platformIds = [];
      for (const value of body.platform_ids) {
        if (typeof value !== "string" || value.length === 0 || value.length > 80) {
          fields.platform_ids = "Hay una plataforma inválida.";
          break;
        }
        if (seen.has(value)) continue;
        seen.add(value);
        platformIds.push(value);
      }
    }
  }
  const formats = stringArray(body, "formats", "Los formatos", fields);
  const perspectives = stringArray(body, "perspectives", "Las perspectivas", fields);
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return {
    id,
    title,
    tagline,
    genre,
    subgenre,
    average,
    imagePath,
    accessNote,
    learningCurve,
    official,
    isActive,
    isFeatured,
    position,
    platformIds,
    formats,
    perspectives,
  };
}

function validatePricingBody(body, { partial }) {
  plainBody(body);
  const fields = {};
  let price;
  if (!partial || body.hourly_price_ars !== undefined) {
    if (!Number.isInteger(body.hourly_price_ars) || body.hourly_price_ars < 0) {
      fields.hourly_price_ars = "El precio debe ser un entero mayor o igual a 0.";
    } else {
      price = body.hourly_price_ars;
    }
  }
  const label = textField(body, "label", "La etiqueta", fields, { required: !partial, max: 60 });
  const featured = booleanInt(body.is_featured, "is_featured", fields);
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { price, label, featured };
}

function validateContactBody(body, { partial }) {
  plainBody(body);
  const fields = {};
  let key;
  if (!partial) {
    if (typeof body.key !== "string" || !CONTACT_KEY_RE.test(body.key)) {
      fields.key = "La clave del campo es inválida.";
    } else if (!BASE_CONTACT_KEYS.includes(body.key) && !OPTIONAL_CONTACT_KEYS.includes(body.key)) {
      fields.key = "Campo no permitido.";
    } else {
      key = body.key;
    }
  }
  const label = textField(body, "label", "La etiqueta", fields, { required: !partial, max: 60 });
  const value = textField(body, "value", "El valor", fields, {
    required: !partial,
    min: partial ? 0 : 1,
    max: 500,
  });
  const position = positivePosition(body.position, "position", fields);
  const isActive = booleanInt(body.is_active, "is_active", fields);
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { key, label, value, position, isActive };
}

function validateSettingsBody(body, { partial = false } = {}) {
  plainBody(body);
  const fields = {};
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  let opening;
  let closing;
  let slot;
  if (!partial || body.opening_time !== undefined) {
    if (typeof body.opening_time !== "string" || !timePattern.test(body.opening_time)) {
      fields.opening_time = "Horario inválido; se espera HH:mm.";
    } else {
      opening = body.opening_time;
    }
  }
  if (!partial || body.closing_time !== undefined) {
    if (typeof body.closing_time !== "string" || !timePattern.test(body.closing_time)) {
      fields.closing_time = "Horario inválido; se espera HH:mm.";
    } else {
      closing = body.closing_time;
    }
  }
  if (!partial || body.slot_duration_minutes !== undefined) {
    if (![30, 45, 60].includes(body.slot_duration_minutes)) {
      fields.slot_duration_minutes = "La duración del turno debe ser 30, 45 o 60 minutos.";
    } else {
      slot = body.slot_duration_minutes;
    }
  }
  const extra = booleanInt(body.allow_admin_extra_hours, "allow_admin_extra_hours", fields);
  let alias;
  if (body.transfer_alias !== undefined) {
    if (typeof body.transfer_alias !== "string") {
      fields.transfer_alias = "El alias debe ser texto.";
    } else if (body.transfer_alias.trim().length > 100) {
      fields.transfer_alias = "El alias no puede superar los 100 caracteres.";
    } else {
      alias = body.transfer_alias.trim();
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { opening, closing, slot, extra, alias };
}

function updateSettingsRecord(body) {
  const current = settingsRow();
  const input = validateSettingsBody(body, { partial: true });
  const opening = input.opening ?? current.opening_time;
  const closing = input.closing ?? current.closing_time;
  const slot = input.slot ?? current.slot_duration_minutes;
  const extra = input.extra ?? current.allow_admin_extra_hours;
  const alias = input.alias ?? current.transfer_alias;
  if (opening >= closing) {
    fail(400, "Datos inválidos.", {
      closing_time: "El cierre debe ser posterior a la apertura.",
    });
  }
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE site_settings
            SET opening_time = ?, closing_time = ?, slot_duration_minutes = ?,
                allow_admin_extra_hours = ?, transfer_alias = ?
          WHERE id = 1`,
        opening,
        closing,
        slot,
        extra,
        alias
      );
      // The hours contact is derived: keep its cached text in sync so any
      // consumer that reads the row directly sees the same schedule.
      run(
        `UPDATE site_contacts SET value = ?, updated_at = ? WHERE key = 'hours'`,
        formatHours(opening, closing),
        nowIso()
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return one(
    `SELECT id, opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours,
            transfer_alias
       FROM site_settings WHERE id = 1`
  );
}

function platformById(id) {
  return one(
    `SELECT id, name, is_active, position, updated_at FROM platforms WHERE id = ?`,
    id
  );
}

function contactById(id) {
  return one(
    `SELECT id, key, label, value, position, is_active, updated_at FROM site_contacts WHERE id = ?`,
    id
  );
}

function contactByKey(key) {
  return one(
    `SELECT id, key, label, value, position, is_active, updated_at FROM site_contacts WHERE key = ?`,
    key
  );
}

function gameById(id) {
  const game = one(`SELECT * FROM games WHERE id = ?`, id);
  if (!game) return null;
  const rows = all(`SELECT platform_id FROM game_platforms WHERE game_id = ?`, id);
  const names = new Map(all(`SELECT id, name FROM platforms`).map((row) => [row.id, row.name]));
  return {
    ...game,
    platform_ids: rows.map((row) => row.platform_id),
    platforms: rows.map((row) => names.get(row.platform_id) ?? row.platform_id),
    formats: all(`SELECT format FROM game_team_formats WHERE game_id = ? ORDER BY position`, id).map(
      (row) => row.format
    ),
    perspectives: all(
      `SELECT perspective FROM game_perspectives WHERE game_id = ? ORDER BY position`,
      id
    ).map((row) => row.perspective),
  };
}

function assertPlatformsExist(platformIds) {
  if (!platformIds) return;
  for (const platformId of platformIds) {
    if (!platformById(platformId)) {
      fail(422, `La plataforma "${platformId}" no existe.`, {
        platform_ids: `La plataforma "${platformId}" no existe.`,
      });
    }
  }
}

function replaceGamePlatforms(id, platformIds) {
  run(`DELETE FROM game_platforms WHERE game_id = ?`, id);
  for (const platformId of platformIds) {
    run(`INSERT INTO game_platforms (game_id, platform_id) VALUES (?, ?)`, id, platformId);
  }
}

function replaceGameFormats(id, formats) {
  run(`DELETE FROM game_team_formats WHERE game_id = ?`, id);
  formats.forEach((format, position) => {
    run(
      `INSERT INTO game_team_formats (game_id, position, format) VALUES (?, ?, ?)`,
      id,
      position,
      format
    );
  });
}

function replaceGamePerspectives(id, perspectives) {
  run(`DELETE FROM game_perspectives WHERE game_id = ?`, id);
  perspectives.forEach((perspective, position) => {
    run(
      `INSERT INTO game_perspectives (game_id, position, perspective) VALUES (?, ?, ?)`,
      id,
      position,
      perspective
    );
  });
}

function createPlatformRecord(body) {
  const input = validatePlatformBody(body, { partial: false });
  const id = input.id ?? uniqueSlug("platforms", slugify(input.name));
  try {
    withWriteTransaction(() => {
      const position =
        input.position ??
        Number(one(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM platforms`).next);
      run(
        `INSERT INTO platforms (id, name, is_active, position, updated_at) VALUES (?, ?, ?, ?, ?)`,
        id,
        input.name,
        input.isActive ?? 1,
        position,
        nowIso()
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return platformById(id);
}

function updatePlatformRecord(id, body) {
  const current = platformById(id);
  if (!current) fail(404, `No existe la plataforma ${id}.`);
  const input = validatePlatformBody(body, { partial: true });
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE platforms SET name = ?, is_active = ?, position = ?, updated_at = ? WHERE id = ?`,
        input.name ?? current.name,
        input.isActive ?? current.is_active,
        input.position ?? current.position,
        nowIso(),
        id
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return platformById(id);
}

function createGameRecord(body) {
  const input = validateGameBody(body, { partial: false });
  const id = input.id ?? uniqueSlug("games", slugify(input.title));
  assertPlatformsExist(input.platformIds);
  try {
    withWriteTransaction(() => {
      const position =
        input.position ??
        Number(one(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM games`).next);
      run(
        `INSERT INTO games (
           id, title, tagline, genre, subgenre, average_match_duration, learning_curve,
           official_tournaments, access_note, image_path, is_active, is_featured, position, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.title,
        input.tagline ?? "",
        input.genre,
        input.subgenre ?? "",
        input.average ?? "",
        input.learningCurve ?? "Media",
        input.official ?? 0,
        input.accessNote ?? null,
        input.imagePath ?? "/images/games/placeholder.svg",
        input.isActive ?? 1,
        input.isFeatured ?? 0,
        position,
        nowIso()
      );
      replaceGamePlatforms(id, input.platformIds);
      replaceGameFormats(id, input.formats ?? []);
      replaceGamePerspectives(id, input.perspectives ?? []);
    });
  } catch (error) {
    mapWriteError(error);
  }
  return gameById(id);
}

function updateGameRecord(id, body) {
  const current = gameById(id);
  if (!current) fail(404, `No existe el juego ${id}.`);
  const input = validateGameBody(body, { partial: true });
  assertPlatformsExist(input.platformIds);
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE games SET
           title = ?, tagline = ?, genre = ?, subgenre = ?, average_match_duration = ?,
           learning_curve = ?, official_tournaments = ?, access_note = ?, image_path = ?,
           is_active = ?, is_featured = ?, position = ?, updated_at = ?
         WHERE id = ?`,
        input.title ?? current.title,
        input.tagline ?? current.tagline,
        input.genre ?? current.genre,
        input.subgenre ?? current.subgenre,
        input.average ?? current.average_match_duration,
        input.learningCurve ?? current.learning_curve,
        input.official ?? current.official_tournaments,
        input.accessNote === undefined ? current.access_note : input.accessNote,
        input.imagePath ?? current.image_path,
        input.isActive ?? current.is_active,
        input.isFeatured ?? current.is_featured,
        input.position ?? current.position,
        nowIso(),
        id
      );
      if (input.platformIds) replaceGamePlatforms(id, input.platformIds);
      if (input.formats) replaceGameFormats(id, input.formats);
      if (input.perspectives) replaceGamePerspectives(id, input.perspectives);
    });
  } catch (error) {
    mapWriteError(error);
  }
  return gameById(id);
}

function archiveGameRecord(id) {
  const current = gameById(id);
  if (!current) fail(404, `No existe el juego ${id}.`);
  try {
    withWriteTransaction(() => {
      run(`UPDATE games SET is_active = 0, updated_at = ? WHERE id = ?`, nowIso(), id);
    });
  } catch (error) {
    mapWriteError(error);
  }
  return gameById(id);
}

function updatePricingRecord(playerCount, body) {
  if (!Number.isInteger(playerCount) || playerCount < 1 || playerCount > 6) {
    fail(400, "La cantidad de jugadores debe ser un entero entre 1 y 6.");
  }
  const current = one(
    `SELECT player_count, label, hourly_price_ars, is_featured FROM pricing_tiers WHERE player_count = ?`,
    playerCount
  );
  if (!current) fail(404, `No existe la tarifa para ${playerCount} jugador(es).`);
  const input = validatePricingBody(body, { partial: true });
  try {
    withWriteTransaction(() => {
      const featured = input.featured ?? current.is_featured;
      if (featured === 1) {
        run(
          `UPDATE pricing_tiers SET is_featured = 0, updated_at = ?
            WHERE is_featured = 1 AND player_count <> ?`,
          nowIso(),
          playerCount
        );
      }
      run(
        `UPDATE pricing_tiers SET label = ?, hourly_price_ars = ?, is_featured = ?, updated_at = ?
          WHERE player_count = ?`,
        input.label ?? current.label,
        input.price ?? current.hourly_price_ars,
        featured,
        nowIso(),
        playerCount
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return one(
    `SELECT player_count, label, hourly_price_ars, is_featured FROM pricing_tiers WHERE player_count = ?`,
    playerCount
  );
}

function upsertContactRecord(body) {
  const input = validateContactBody(body, { partial: false });
  if (input.key === "hours") {
    fail(400, "El horario se edita en el editor de Horario.", {
      key: "El horario se edita en el editor de Horario.",
    });
  }
  const existing = contactByKey(input.key);
  try {
    withWriteTransaction(() => {
      if (existing) {
        run(
          `UPDATE site_contacts SET label = ?, value = ?, position = ?, is_active = ?, updated_at = ?
            WHERE id = ?`,
          input.label,
          input.value,
          input.position ?? existing.position,
          input.isActive ?? existing.is_active,
          nowIso(),
          existing.id
        );
        return;
      }
      const id = randomUUID();
      const position =
        input.position ??
        Number(one(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM site_contacts`).next);
      run(
        `INSERT INTO site_contacts (id, key, label, value, position, is_active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.key,
        input.label,
        input.value,
        position,
        input.isActive ?? 1,
        nowIso()
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return contactByKey(input.key);
}

function updateContactRecord(id, body) {
  const current = contactById(id);
  if (!current) fail(404, `No existe el contacto ${id}.`);
  if (current.key === "hours") {
    fail(400, "El horario se edita en el editor de Horario.", {
      value: "El horario se edita en el editor de Horario.",
    });
  }
  const input = validateContactBody(body, { partial: true });
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE site_contacts SET label = ?, value = ?, position = ?, is_active = ?, updated_at = ?
          WHERE id = ?`,
        input.label ?? current.label,
        input.value ?? current.value,
        input.position ?? current.position,
        input.isActive ?? current.is_active,
        nowIso(),
        id
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return contactById(id);
}

function setContactActive(id, active) {
  return updateContactRecord(id, { is_active: active });
}

function reorderContacts(body) {
  plainBody(body);
  if (!Array.isArray(body.order) || body.order.length === 0) {
    fail(400, "Enviá el orden de los contactos.", { order: "Falta la lista de contactos." });
  }
  const ids = body.order;
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0) {
      fail(400, "El orden contiene un identificador inválido.", { order: "Identificador inválido." });
    }
  }
  try {
    withWriteTransaction(() => {
      ids.forEach((id, index) => {
        if (!contactById(id)) fail(404, `No existe el contacto ${id}.`);
        run(
          `UPDATE site_contacts SET position = ?, updated_at = ? WHERE id = ?`,
          index,
          nowIso(),
          id
        );
      });
    });
  } catch (error) {
    mapWriteError(error);
  }
  return allContacts();
}

// F8 expenses: editable categories plus dated expense rows. Category names are
// unique (case-sensitive, matching the table UNIQUE constraint) and expenses only
// accept active categories so retired buckets stay visible in history.
const EXPENSE_COLUMNS = `
  e.id, e.date, e.category_id, c.name AS category_name, e.description, e.amount_ars,
  e.created_by, e.created_at, e.updated_at
`;

function listExpenseCategories() {
  return all(
    `SELECT id, name, position, is_active, created_at, updated_at
       FROM expense_categories
      ORDER BY position, name`
  );
}

function expenseCategoryById(id) {
  return one(
    `SELECT id, name, position, is_active, created_at, updated_at
       FROM expense_categories WHERE id = ?`,
    id
  );
}

function validateExpenseCategoryBody(body, { partial, excludeId = null }) {
  plainBody(body);
  const fields = {};
  let name;
  if (!partial || body.name !== undefined) {
    name = textField(body, "name", "El nombre", fields, { required: true, max: 80 });
  }
  const position = positivePosition(body.position, "position", fields);
  const isActive = booleanInt(body.is_active, "is_active", fields);
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  if (name !== undefined) {
    const duplicate = one(
      `SELECT id FROM expense_categories WHERE name = ? AND id <> ?`,
      name,
      excludeId ?? ""
    );
    if (duplicate) {
      fail(422, "Ya existe una categoría con ese nombre.", {
        name: "Ya existe una categoría con ese nombre.",
      });
    }
  }
  return { name, position, isActive };
}

function createExpenseCategoryRecord(body) {
  const input = validateExpenseCategoryBody(body, { partial: false });
  const id = randomUUID();
  const timestamp = nowIso();
  try {
    withWriteTransaction(() => {
      const position =
        input.position ??
        Number(one(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM expense_categories`).next);
      run(
        `INSERT INTO expense_categories (id, name, position, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        input.name,
        position,
        input.isActive ?? 1,
        timestamp,
        timestamp
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return expenseCategoryById(id);
}

function updateExpenseCategoryRecord(id, body) {
  const current = expenseCategoryById(id);
  if (!current) fail(404, `No existe la categoría ${id}.`);
  const input = validateExpenseCategoryBody(body, { partial: true, excludeId: id });
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE expense_categories SET name = ?, position = ?, is_active = ?, updated_at = ?
          WHERE id = ?`,
        input.name ?? current.name,
        input.position ?? current.position,
        input.isActive ?? current.is_active,
        nowIso(),
        id
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return expenseCategoryById(id);
}

function reorderExpenseCategories(body) {
  plainBody(body);
  if (!Array.isArray(body.order) || body.order.length === 0) {
    fail(400, "Enviá el orden de las categorías.", { order: "Falta la lista de categorías." });
  }
  const ids = body.order;
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0) {
      fail(400, "El orden contiene un identificador inválido.", {
        order: "Identificador inválido.",
      });
    }
  }
  try {
    withWriteTransaction(() => {
      ids.forEach((id, index) => {
        if (!expenseCategoryById(id)) fail(404, `No existe la categoría ${id}.`);
        run(
          `UPDATE expense_categories SET position = ?, updated_at = ? WHERE id = ?`,
          index,
          nowIso(),
          id
        );
      });
    });
  } catch (error) {
    mapWriteError(error);
  }
  return listExpenseCategories();
}

function listExpenseRows(from, to) {
  return all(
    `SELECT ${EXPENSE_COLUMNS}
       FROM expenses e
       JOIN expense_categories c ON c.id = e.category_id
      WHERE e.date >= ? AND e.date <= ?
      ORDER BY e.date, e.created_at`,
    from,
    to
  );
}

const listExpenses = listExpenseRows;

function expenseById(id) {
  return one(
    `SELECT ${EXPENSE_COLUMNS}
       FROM expenses e
       JOIN expense_categories c ON c.id = e.category_id
      WHERE e.id = ?`,
    id
  );
}

function validateExpenseBody(body, { partial }) {
  plainBody(body);
  const fields = {};
  let date;
  if (!partial || body.date !== undefined) {
    if (typeof body.date !== "string" || !isCalendarDate(body.date)) {
      fields.date = "Fecha inválida; se espera YYYY-MM-DD.";
    } else {
      date = body.date;
    }
  }
  let categoryId;
  if (!partial || body.category_id !== undefined) {
    if (
      typeof body.category_id !== "string" ||
      body.category_id.length === 0 ||
      !one(`SELECT id FROM expense_categories WHERE id = ? AND is_active = 1`, body.category_id)
    ) {
      fields.category_id = "La categoría no existe o está inactiva.";
    } else {
      categoryId = body.category_id;
    }
  }
  let description;
  if (!partial || body.description !== undefined) {
    description = textField(body, "description", "La descripción", fields, {
      required: true,
      max: 200,
    });
  }
  let amountArs;
  if (!partial || body.amount_ars !== undefined) {
    if (!Number.isInteger(body.amount_ars) || body.amount_ars < 0) {
      fields.amount_ars = "El importe debe ser un entero mayor o igual a 0.";
    } else {
      amountArs = body.amount_ars;
    }
  }
  const createdBy = textField(body, "created_by", "El autor", fields, { max: 80 });
  if (Object.keys(fields).length > 0) {
    // A bad category reference is a semantic conflict (422); the remaining shape
    // errors keep the usual 400 response used across the admin API.
    const otherFields = Object.keys(fields).filter((key) => key !== "category_id");
    if (otherFields.length === 0) fail(422, "Datos inválidos.", fields);
    fail(400, "Datos inválidos.", fields);
  }
  return { date, categoryId, description, amountArs, createdBy };
}

function createExpenseRecord(body) {
  const input = validateExpenseBody(body, { partial: false });
  const id = randomUUID();
  const timestamp = nowIso();
  try {
    withWriteTransaction(() => {
      run(
        `INSERT INTO expenses (id, date, category_id, description, amount_ars, created_by,
                               created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.date,
        input.categoryId,
        input.description,
        input.amountArs,
        input.createdBy ?? "admin-local",
        timestamp,
        timestamp
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return expenseById(id);
}

function updateExpenseRecord(id, body) {
  const current = expenseById(id);
  if (!current) fail(404, `No existe el gasto ${id}.`);
  const input = validateExpenseBody(body, { partial: true });
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE expenses SET date = ?, category_id = ?, description = ?, amount_ars = ?,
                             created_by = ?, updated_at = ?
          WHERE id = ?`,
        input.date ?? current.date,
        input.categoryId ?? current.category_id,
        input.description ?? current.description,
        input.amountArs ?? current.amount_ars,
        input.createdBy === undefined ? current.created_by : input.createdBy,
        nowIso(),
        id
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return expenseById(id);
}

// Deletes are hard in v1: there is no expenses audit table yet, so removing a row
// is final. The admin UI asks for confirmation before calling this route.
function deleteExpenseRecord(id) {
  const current = expenseById(id);
  if (!current) fail(404, `No existe el gasto ${id}.`);
  try {
    withWriteTransaction(() => {
      run(`DELETE FROM expenses WHERE id = ?`, id);
    });
  } catch (error) {
    mapWriteError(error);
  }
  return { id, deleted: true };
}

const ROUTES = {
  "/api/health": () => ({
    ok: true,
    version: ADMIN_API_VERSION,
    readonly: false,
    writes: true,
    database: DB_PATH,
    now: new Date().toISOString(),
    pragma: {
      journal_mode: one(`PRAGMA journal_mode`).journal_mode,
      busy_timeout: one(`PRAGMA busy_timeout`).timeout,
    },
    counts: {
      profiles: one(`SELECT COUNT(*) AS n FROM profiles`).n,
      games: one(`SELECT COUNT(*) AS n FROM games`).n,
      boxes: one(`SELECT COUNT(*) AS n FROM pc_boxes`).n,
      reservations: one(`SELECT COUNT(*) AS n FROM reservations`).n,
    },
    migrations: all(`SELECT name, applied_at FROM schema_migrations ORDER BY name`),
  }),
  "/api/reservations": (params) =>
    params.from && params.to
      ? reservationRowsRange(params.from, params.to)
      : reservationRows(params.date ?? todayISO()),
  "/api/boxes": (params) => boxRows(params.date ?? todayISO()),
  "/api/games": () => games(),
  "/api/contacts": () => allContacts(),
  "/api/pricing": () =>
    all(
      `SELECT player_count, label, hourly_price_ars, is_featured
         FROM pricing_tiers
        ORDER BY player_count`
    ),
  "/api/profiles": () => listProfiles(),
  "/api/settings": () =>
    one(
      `SELECT id, opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours,
              transfer_alias
         FROM site_settings WHERE id = 1`
    ),
  "/api/messages": () => listMessageTemplates(),
};
function settingsRow() {
  const settings = one(
    `SELECT opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours, transfer_alias
       FROM site_settings WHERE id = 1`
  );
  if (!settings) throw new Error("La tabla site_settings no tiene la fila id = 1.");
  return settings;
}

function enrichMessageTemplate(row) {
  const definition = TEMPLATE_DEFINITIONS[row.key] ?? null;
  return {
    ...row,
    allowed_placeholders: definition ? [...definition.allowed] : [],
    required_placeholders: definition ? [...definition.required] : [],
  };
}

function listMessageTemplates() {
  return all(
    `SELECT id, key, category, name, channel, subject, body, placeholders, is_active, position,
            updated_at
       FROM message_templates
      WHERE is_active = 1
      ORDER BY CASE category WHEN 'cuenta' THEN 0 WHEN 'reservas' THEN 1 ELSE 2 END,
               position, key`
  ).map(enrichMessageTemplate);
}

function messageTemplateByKey(key) {
  return one(
    `SELECT id, key, category, name, channel, subject, body, placeholders, is_active, position,
            updated_at
       FROM message_templates
      WHERE key = ?
      LIMIT 1`,
    key
  );
}

function updateMessageTemplateRecord(key, body) {
  const existing = messageTemplateByKey(key);
  if (!existing || Number(existing.is_active) !== 1) {
    fail(404, "No existe la plantilla.");
  }
  const definition = TEMPLATE_DEFINITIONS[key];
  if (!definition) fail(400, "Esa plantilla no se puede editar.");
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "El cuerpo debe ser un objeto JSON.");
  }
  const validation = validateTemplateBody(key, body.body);
  if (!validation.ok) fail(400, validation.error, { body: validation.error });

  run(
    "UPDATE message_templates SET body = ?, placeholders = ?, updated_at = ? WHERE key = ?",
    validation.body,
    JSON.stringify(validation.placeholders),
    nowIso(),
    key
  );
  return enrichMessageTemplate(messageTemplateByKey(key));
}

function resetMessageTemplateRecord(key) {
  const definition = TEMPLATE_DEFINITIONS[key];
  if (!definition) fail(404, "No existe la plantilla.");
  const existing = messageTemplateByKey(key);
  if (!existing) fail(404, "No existe la plantilla.");

  run(
    `UPDATE message_templates
        SET category = ?, name = ?, channel = ?, subject = ?, body = ?, placeholders = ?,
            is_active = 1, position = ?, updated_at = ?
      WHERE key = ?`,
    definition.category,
    definition.name,
    definition.channel,
    definition.subject,
    definition.body,
    JSON.stringify(definition.allowed),
    definition.position,
    nowIso(),
    key
  );
  return enrichMessageTemplate(messageTemplateByKey(key));
}

function createRecoveryLinkRecord(id) {
  const profile = one(
    `SELECT p.id, p.username, p.full_name, p.phone, p.is_demo, a.email
       FROM profiles p
       JOIN auth_accounts a ON a.profile_id = p.id
      WHERE p.id = ?`,
    id
  );
  if (!profile || Number(profile.is_demo) !== 0) fail(404, "No existe el usuario.");

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  withWriteTransaction(() => {
    run(
      "UPDATE password_reset_tokens SET used_at = ? WHERE account_id = ? AND used_at IS NULL",
      createdAt,
      id
    );
    run(
      `INSERT INTO password_reset_tokens
         (id, account_id, token_hash, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`,
      randomUUID(),
      id,
      tokenHash,
      expiresAt,
      createdAt
    );
  });

  const siteUrl = resolveSiteUrl();
  const link = new URL("/recuperar/" + encodeURIComponent(token), siteUrl).toString();
  const template = one(
    "SELECT body FROM message_templates WHERE key = 'olvido' AND is_active = 1 LIMIT 1"
  );
  const message = renderTemplate(template?.body || RECOVERY_FALLBACK_BODY, {
    nick: profile.username,
    link,
    sitio: siteUrl,
  });
  const contact = normalizePhone(profile.phone);
  return {
    profile_id: id,
    username: profile.username,
    full_name: profile.full_name,
    phone: profile.phone,
    phone_display: formatPhoneDisplay(profile.phone),
    email: profile.email ?? null,
    link,
    message,
    sent_at: createdAt,
    whatsapp_digits: contact ?? "",
  };
}

function reservationMessages(id) {
  const reservation = reservationById(id);
  if (!reservation) fail(404, "No existe la reserva.");
  const settings = settingsRow();
  return generateReservationMessages({
    reservation,
    templates: listMessageTemplates().filter((template) => template.is_active === 1),
    alias: settings.transfer_alias,
  });
}

function findProfile(username) {
  return one(
    `SELECT id, username, is_demo
       FROM profiles
      WHERE username = ? COLLATE NOCASE
      ORDER BY is_demo ASC, created_at ASC
      LIMIT 1`,
    username
  );
}

function validateCreateBody(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "El cuerpo debe ser un objeto JSON.");
  }
  const fields = {};

  if (typeof body.date !== "string" || !isCalendarDate(body.date)) {
    fields.date = "Fecha inválida; se espera YYYY-MM-DD.";
  }
  if (
    typeof body.start_time !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.start_time)
  ) {
    fields.start_time = "Hora inválida; se espera HH:mm (00:00-23:59).";
  }
  if (typeof body.duration_hours !== "number" || !Number.isFinite(body.duration_hours)) {
    fields.duration_hours = "La duración debe ser un número.";
  }
  if (
    typeof body.organizer_username !== "string" ||
    body.organizer_username.trim().length === 0 ||
    body.organizer_username.length > 80
  ) {
    fields.organizer_username = "Elegí un organizador válido.";
  }

  let teamSize = null;
  if (body.team_size !== undefined && body.team_size !== null) {
    if (
      typeof body.team_size !== "number" ||
      !Number.isInteger(body.team_size) ||
      body.team_size < 1 ||
      body.team_size > MAX_PLAYERS
    ) {
      fields.team_size = `El tamaño del equipo debe ser un entero entre 1 y ${MAX_PLAYERS}.`;
    } else {
      teamSize = body.team_size;
    }
  }

  let players = [];
  let teamPlayers = null;
  const hasTeamPlayers = body.team_players !== undefined && body.team_players !== null;
  if (hasTeamPlayers) {
    if (!Array.isArray(body.team_players)) {
      fields.team_players = "team_players debe ser un arreglo.";
    } else {
      teamPlayers = [];
      const registeredSeen = new Set();
      for (const value of body.team_players) {
        if (value === null || typeof value !== "object" || Array.isArray(value)) {
          fields.team_players = "Cada jugador debe ser un objeto.";
          break;
        }
        const kind =
          value.kind === "guest" ? "guest" : value.kind === "registered" ? "registered" : null;
        if (kind === null) {
          fields.team_players = 'Cada jugador debe indicar kind "registered" o "guest".';
          break;
        }
        if (kind === "guest") {
          const name = typeof value.name === "string" ? value.name.trim() : "";
          if (name.length === 0 || name.length > 80) {
            fields.team_players = "Cada invitado necesita un nombre (máx. 80 caracteres).";
            break;
          }
          let phone = null;
          if (value.phone !== undefined && value.phone !== null) {
            if (typeof value.phone !== "string" || value.phone.length > 40) {
              fields.team_players = "El teléfono del invitado es inválido.";
              break;
            }
            phone = value.phone.trim() || null;
          }
          teamPlayers.push({ kind: "guest", name, phone });
        } else {
          const username = typeof value.username === "string" ? value.username.trim() : "";
          if (username.length === 0 || username.length > 80) {
            fields.team_players = "Cada jugador registrado debe tener un usuario válido.";
            break;
          }
          const key = username.toLowerCase();
          if (registeredSeen.has(key)) {
            fields.team_players = `El jugador "${username}" está repetido.`;
            break;
          }
          registeredSeen.add(key);
          teamPlayers.push({ kind: "registered", username });
        }
      }
      if (teamPlayers && teamPlayers.length > 20) {
        fields.team_players = "Demasiados jugadores en la lista.";
      }
    }
  } else if (body.player_usernames !== undefined && body.player_usernames !== null) {
    if (!Array.isArray(body.player_usernames)) {
      fields.player_usernames = "player_usernames debe ser un arreglo.";
    } else {
      const seen = new Set();
      for (const value of body.player_usernames) {
        if (typeof value !== "string" || value.trim().length === 0 || value.length > 80) {
          fields.player_usernames = "Cada jugador debe ser un usuario válido.";
          break;
        }
        const key = value.trim().toLowerCase();
        if (seen.has(key)) {
          fields.player_usernames = `El jugador "${value}" está repetido.`;
          break;
        }
        seen.add(key);
        players.push(value.trim());
      }
      if (players.length > 20) fields.player_usernames = "Demasiados jugadores en la lista.";
    }
  } else {
    fields.player_usernames = "Enviá la lista de jugadores (registrados o invitados).";
  }

  let gameIds = [];
  if (body.game_ids !== undefined && body.game_ids !== null) {
    if (!Array.isArray(body.game_ids)) {
      fields.game_ids = "game_ids debe ser un arreglo.";
    } else {
      const seen = new Set();
      for (const value of body.game_ids) {
        if (typeof value !== "string" || value.trim().length === 0 || value.length > 120) {
          fields.game_ids = "Cada juego debe ser un identificador válido.";
          break;
        }
        const id = value.trim();
        if (seen.has(id)) continue;
        seen.add(id);
        gameIds.push(id);
      }
      if (gameIds.length > 15) {
        fields.game_ids = "Como máximo se pueden elegir 15 juegos por reserva.";
      }
    }
  }

  let boxIds = null;
  if (body.box_ids !== undefined && body.box_ids !== null) {
    if (!Array.isArray(body.box_ids)) {
      fields.box_ids = "box_ids debe ser un arreglo.";
    } else {
      boxIds = [];
      const seen = new Set();
      for (const value of body.box_ids) {
        if (typeof value !== "string" || value.length === 0 || value.length > 40) {
          fields.box_ids = "Cada box debe ser un identificador válido.";
          break;
        }
        if (seen.has(value)) {
          fields.box_ids = `El box "${value}" está repetido.`;
          break;
        }
        seen.add(value);
        boxIds.push(value);
      }
      if (boxIds.length > 12) fields.box_ids = "Como máximo se pueden elegir 12 boxes.";
    }
  }

  const paymentApproved = body.payment_approved === undefined ? false : body.payment_approved;
  if (typeof paymentApproved !== "boolean") {
    fields.payment_approved = "payment_approved debe ser true o false.";
  }

  let notes = null;
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== "string") {
      fields.notes = "Las notas deben ser texto.";
    } else if (body.notes.length > 500) {
      fields.notes = "Las notas no pueden superar 500 caracteres.";
    } else {
      notes = body.notes.trim() || null;
    }
  }

  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return {
    date: body.date,
    startTime: body.start_time,
    duration: body.duration_hours,
    organizer: body.organizer_username.trim(),
    players,
    teamPlayers,
    teamSize,
    gameIds,
    boxIds,
    paymentApproved,
    notes,
  };
}

function boxConflict(boxId, slots, slotDurationMinutes) {
  const dates = Array.from(new Set(slots.map((slot) => slot.date)));
  const placeholders = dates.map(() => "?").join(", ");

  const claimed = new Set(
    all(
      `SELECT date, slot_start FROM reservation_slots
        WHERE box_id = ? AND date IN (${placeholders})`,
      boxId,
      ...dates
    ).map((row) => `${row.date}|${row.slot_start}`)
  );

  const maintenance = all(
    `SELECT m.date, m.start_time, m.end_time
       FROM box_maintenance m
       JOIN maintenance_boxes mb ON mb.maintenance_id = m.id
      WHERE mb.box_id = ? AND m.date IN (${placeholders})`,
    boxId,
    ...dates
  );

  const reservations = all(
    `SELECT r.date, r.end_date, r.start_time, r.end_time
       FROM reservations r
       JOIN reservation_boxes rb ON rb.reservation_id = r.id
      WHERE rb.box_id = ? AND r.status <> 'cancelled'`,
    boxId
  );

  for (const slot of slots) {
    if (claimed.has(`${slot.date}|${slot.time}`)) return true;
    const slotStart = dateTimeKey(slot.date, slot.time);
    const slotEnd = slotStart + slotDurationMinutes * 60_000;

    for (const window of maintenance) {
      const windowStart = dateTimeKey(window.date, window.start_time);
      const windowEnd = dateTimeKey(window.date, window.end_time);
      if (windowStart < slotEnd && windowEnd > slotStart) return true;
    }
    for (const reservation of reservations) {
      const reservationStart = dateTimeKey(reservation.date, reservation.start_time);
      const reservationEnd = dateTimeKey(
        reservation.end_date || reservation.date,
        reservation.end_time
      );
      if (reservationStart < slotEnd && reservationEnd > slotStart) return true;
    }
  }
  return false;
}

function prepareReservation(input) {
  const settings = settingsRow();
  const slotDurationMinutes = Number(settings.slot_duration_minutes);
  if (!Number.isInteger(slotDurationMinutes) || slotDurationMinutes <= 0) {
    throw new Error("site_settings.slot_duration_minutes inválido.");
  }

  if (!Number.isInteger(input.duration)) {
    fail(422, "La duración debe ser un número entero de horas.", {
      duration_hours: "La duración debe ser un número entero.",
    });
  }
  if (input.duration < 1 || input.duration > 6) {
    fail(422, "La duración debe estar entre 1 y 6 horas.", {
      duration_hours: "Elegí entre 1 y 6 horas.",
    });
  }
  const totalMinutes = input.duration * 60;
  if (totalMinutes % slotDurationMinutes !== 0) {
    fail(422, "La duración no se alinea con la grilla de turnos.", {
      duration_hours: "La duración no coincide con la grilla de turnos.",
    });
  }

  const openingMinute = minutesFromTime(settings.opening_time);
  const closingMinute = minutesFromTime(settings.closing_time);
  const startMinute = minutesFromTime(input.startTime);
  if (startMinute < openingMinute || startMinute >= closingMinute) {
    fail(422, "El horario de inicio está fuera del horario de atención.", {
      start_time: `El horario de atención es ${settings.opening_time} a ${settings.closing_time}.`,
    });
  }
  if ((startMinute - openingMinute) % slotDurationMinutes !== 0) {
    fail(422, "El horario de inicio no cae en la grilla de turnos.", {
      start_time: "Elegí un horario que coincida con la grilla.",
    });
  }

  const end = shiftDateTime(input.date, input.startTime, totalMinutes);
  if (end.date < input.date) throw new Error("El fin de la reserva quedó antes del inicio.");
  if (end.date === input.date && minutesFromTime(end.time) > closingMinute) {
    fail(422, "La reserva termina después del horario de cierre.", {
      duration_hours: "Acortá la duración o elegí un horario más temprano.",
    });
  }

  const organizer = findProfile(input.organizer);
  if (!organizer) {
    fail(422, `El organizador "${input.organizer}" no existe.`, {
      organizer_username: "El organizador no existe o no está registrado.",
    });
  }

  // Position 0 is always the registered organizer. Remaining slots may be
  // registered profiles or guests (name + optional phone).
  const members = [{ profileId: organizer.id }];
  const seenRegistered = new Set([organizer.id]);

  if (input.teamPlayers) {
    for (const member of input.teamPlayers) {
      if (member.kind === "guest") {
        members.push({ guestName: member.name, guestPhone: member.phone ?? null });
        continue;
      }
      const profile = findProfile(member.username);
      if (!profile) {
        fail(422, `El jugador "${member.username}" no existe.`, {
          player_usernames: `El jugador "${member.username}" no existe.`,
        });
      }
      if (seenRegistered.has(profile.id)) {
        fail(422, `El jugador "${member.username}" está repetido.`, {
          player_usernames: `El jugador "${member.username}" está repetido.`,
        });
      }
      seenRegistered.add(profile.id);
      members.push({ profileId: profile.id });
    }
  } else {
    // Legacy payload: the list may already include the organizer.
    for (const username of input.players) {
      const profile = findProfile(username);
      if (!profile) {
        fail(422, `El jugador "${username}" no existe.`, {
          player_usernames: `El jugador "${username}" no existe.`,
        });
      }
      if (profile.id === organizer.id) continue;
      if (seenRegistered.has(profile.id)) {
        fail(422, `El jugador "${username}" está repetido.`, {
          player_usernames: `El jugador "${username}" está repetido.`,
        });
      }
      seenRegistered.add(profile.id);
      members.push({ profileId: profile.id });
    }
  }

  const playerCount = members.length;
  if (playerCount > MAX_PLAYERS) {
    fail(422, `La reserva admite como máximo ${MAX_PLAYERS} jugadores (incluido el organizador).`, {
      player_usernames: `Máximo ${MAX_PLAYERS} jugadores en total.`,
    });
  }
  if (input.teamSize !== null && input.teamSize !== undefined && playerCount !== input.teamSize) {
    fail(
      422,
      `El equipo declarado tiene ${input.teamSize} jugador(es) pero se enviaron ${playerCount}.`,
      {
        player_usernames: `Se esperaban ${input.teamSize} jugadores en total (incluido el organizador).`,
        team_size: "El tamaño del equipo no coincide con la cantidad de jugadores.",
      }
    );
  }

  const games = [];
  if (input.gameIds && input.gameIds.length > 0) {
    const placeholders = input.gameIds.map(() => "?").join(", ");
    const rows = all(
      "SELECT id, title, is_active FROM games WHERE id IN (" + placeholders + ")",
      ...input.gameIds
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const [position, gameId] of input.gameIds.entries()) {
      const game = byId.get(gameId);
      if (!game) {
        fail(422, "El juego \"" + gameId + "\" no existe.", {
          game_ids: "El juego seleccionado no existe.",
        });
      }
      if (Number(game.is_active) !== 1) {
        fail(422, "El juego \"" + gameId + "\" está archivado y no puede seleccionarse.", {
          game_ids: "No se puede elegir un juego archivado.",
        });
      }
      games.push({ id: gameId, title: game.title, is_active: 1, position });
    }
  }

  const slots = [];
  for (let index = 0; index < totalMinutes / slotDurationMinutes; index += 1) {
    const shifted = shiftDateTime(input.date, input.startTime, index * slotDurationMinutes);
    slots.push({ date: shifted.date, time: shifted.time });
  }

  const boxes = all(`SELECT id, side, number FROM pc_boxes ORDER BY side, number`).map((row) => ({
    id: row.id,
    side: row.side,
    number: row.number,
  }));

  let boxIds;
  let allocation;
  if (input.boxIds) {
    if (input.boxIds.length !== playerCount) {
      fail(422, `Elegí exactamente ${playerCount} PC(s), una por jugador.`, {
        box_ids: `Se esperaban ${playerCount} PC(s).`,
      });
    }
    const known = new Set(boxes.map((box) => box.id));
    for (const boxId of input.boxIds) {
      if (!known.has(boxId)) {
        fail(422, `El box "${boxId}" no existe.`, { box_ids: `El box "${boxId}" no existe.` });
      }
    }
    boxIds = [...input.boxIds];
    for (const boxId of boxIds) {
      if (boxConflict(boxId, slots, slotDurationMinutes)) {
        fail(409, `La PC ${boxId} ya está ocupada o en mantenimiento en ese horario.`, {
          box_ids: `La PC ${boxId} no está libre.`,
        });
      }
    }
    allocation = evaluateAllocation(
      boxIds.map((boxId) => boxes.find((box) => box.id === boxId)).filter(Boolean)
    );
  } else {
    const free = boxes
      .filter((box) => !boxConflict(box.id, slots, slotDurationMinutes))
      .map((box) => ({ id: box.id, side: box.side, number: box.number }));
    if (free.length < playerCount) {
      fail(
        409,
        `No hay suficientes PCs libres para ese horario (se necesitan ${playerCount}, hay ${free.length}).`,
        { box_ids: "No hay PCs libres suficientes para ese horario." }
      );
    }
    allocation = allocateBoxes({ freeBoxes: free, teamSize: playerCount });
    boxIds = allocation.boxes;
  }

  const tier = one(`SELECT hourly_price_ars FROM pricing_tiers WHERE player_count = ?`, playerCount);
  if (!tier) {
    fail(422, "No hay tarifa configurada para esa cantidad de jugadores.", {
      player_usernames: "No hay tarifa para esa cantidad de jugadores.",
    });
  }
  const hourlyPriceArs = Number(tier.hourly_price_ars);
  const totalPriceArs = hourlyPriceArs * input.duration;

  return {
    ...input,
    end,
    slots,
    boxIds,
    allocation,
    organizerId: organizer.id,
    players: members,
    playerCount,
    games,
    hourlyPriceArs,
    totalPriceArs,
    settings,
  };
}
function availabilityFor(date, startTime, durationHours, teamSize) {
  const settings = settingsRow();
  const slotDurationMinutes = Number(settings.slot_duration_minutes);
  if (!Number.isInteger(slotDurationMinutes) || slotDurationMinutes <= 0) {
    throw new Error("site_settings.slot_duration_minutes inválido.");
  }
  if (!Number.isInteger(durationHours) || durationHours < 1 || durationHours > 6) {
    fail(422, "La duración debe estar entre 1 y 6 horas.", {
      duration_hours: "Elegí entre 1 y 6 horas.",
    });
  }
  const totalMinutes = durationHours * 60;
  if (totalMinutes % slotDurationMinutes !== 0) {
    fail(422, "La duración no se alinea con la grilla de turnos.", {
      duration_hours: "La duración no coincide con la grilla de turnos.",
    });
  }
  const openingMinute = minutesFromTime(settings.opening_time);
  const closingMinute = minutesFromTime(settings.closing_time);
  const startMinute = minutesFromTime(startTime);
  if (startMinute < openingMinute || startMinute >= closingMinute) {
    fail(422, "El horario de inicio está fuera del horario de atención.", {
      start_time: `El horario de atención es ${settings.opening_time} a ${settings.closing_time}.`,
    });
  }
  if ((startMinute - openingMinute) % slotDurationMinutes !== 0) {
    fail(422, "El horario de inicio no cae en la grilla de turnos.", {
      start_time: "Elegí un horario que coincida con la grilla.",
    });
  }
  const end = shiftDateTime(date, startTime, totalMinutes);
  if (end.date === date && minutesFromTime(end.time) > closingMinute) {
    fail(422, "La reserva termina después del horario de cierre.", {
      duration_hours: "Acortá la duración o elegí un horario más temprano.",
    });
  }

  const slots = [];
  for (let index = 0; index < totalMinutes / slotDurationMinutes; index += 1) {
    const shifted = shiftDateTime(date, startTime, index * slotDurationMinutes);
    slots.push({ date: shifted.date, time: shifted.time });
  }

  const boxes = all(`SELECT id, side, number FROM pc_boxes ORDER BY side, number`).map((row) => ({
    id: row.id,
    side: row.side,
    number: row.number,
  }));
  const freeBoxes = boxes
    .filter((box) => !boxConflict(box.id, slots, slotDurationMinutes))
    .map((box) => ({ id: box.id, side: box.side, number: box.number }));
  const summary = summarizeFreeBoxes(freeBoxes);
  const requested = Number.isInteger(teamSize) ? teamSize : summary.maxTeamSize;
  const allocation = allocateBoxes({ freeBoxes, teamSize: requested });
  return {
    date,
    start: startTime,
    durationHours,
    openingTime: settings.opening_time,
    closingTime: settings.closing_time,
    slotDurationMinutes,
    freeCount: summary.freeCount,
    totalBoxes: boxes.length,
    perSide: summary.perSide,
    bestRun: summary.bestRun,
    maxTeamSize: summary.maxTeamSize,
    freeBoxes,
    suggestedBoxes: allocation.boxes,
    contiguous: allocation.contiguous,
    warning: allocation.warning,
  };
}

function withWriteTransaction(work) {
  const database = getDb();
  let open = false;
  try {
    database.exec("BEGIN IMMEDIATE");
    open = true;
    const result = work();
    database.exec("COMMIT");
    open = false;
    return result;
  } catch (error) {
    if (open) {
      try {
        database.exec("ROLLBACK");
      } catch {
        // ignore rollback failures
      }
    }
    throw error;
  }
}

function mapWriteError(error) {
  if (error instanceof HttpError) throw error;
  const kind = sqliteKind(error);
  if (kind === "busy") fail(503, "La base está ocupada; reintentá en unos segundos.");
  if (kind !== "unknown") fail(422, "No se pudo guardar el cambio.");
  throw error;
}

function createReservationRecord(body) {
  const input = validateCreateBody(body);
  try {
    return withWriteTransaction(() => {
      const prepared = prepareReservation(input);
      const id = randomUUID();
      const nowIso = new Date().toISOString();
      const status = prepared.paymentApproved ? "reserved" : "pending_payment";
      const paymentStatus = prepared.paymentApproved ? "approved" : "pending";

      run(
        `INSERT INTO reservations (
           id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id, status,
           payment_method, payment_status, visibility, hourly_price_ars, total_price_ars,
           extras_total_ars, final_amount_ars, payment_preference_id, confirmed_by, confirmed_at,
           confirmation_source, proof_reference, notes, source, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'cash', ?, 'public', ?, ?, 0, NULL, NULL,
                   ?, ?, ?, NULL, ?, 'admin', ?, ?)`,
        id,
        prepared.date,
        prepared.end.date,
        prepared.startTime,
        prepared.end.time,
        prepared.duration,
        prepared.organizerId,
        status,
        paymentStatus,
        prepared.hourlyPriceArs,
        prepared.totalPriceArs,
        prepared.paymentApproved ? "admin-local" : null,
        prepared.paymentApproved ? nowIso : null,
        prepared.paymentApproved ? "admin_manual" : null,
        prepared.notes,
        nowIso,
        nowIso
      );

      for (const [position, member] of prepared.players.entries()) {
        if (member.profileId) {
          run(
            `INSERT INTO reservation_players (reservation_id, profile_id, position) VALUES (?, ?, ?)`,
            id,
            member.profileId,
            position
          );
        } else {
          run(
            `INSERT INTO reservation_players (reservation_id, guest_name, guest_phone, position)
             VALUES (?, ?, ?, ?)`,
            id,
            member.guestName,
            member.guestPhone,
            position
          );
        }
      }

      for (const [position, boxId] of prepared.boxIds.entries()) {
        run(
          `INSERT INTO reservation_boxes (reservation_id, box_id, position) VALUES (?, ?, ?)`,
          id,
          boxId,
          position
        );
      }

      for (const game of prepared.games) {
        run(
          `INSERT INTO reservation_games (reservation_id, game_id, position, created_at)
           VALUES (?, ?, ?, ?)`,
          id,
          game.id,
          game.position,
          nowIso
        );
      }

      // The claim runs last: a PK conflict aborts the whole reservation.
      try {
        for (const boxId of prepared.boxIds) {
          for (const slot of prepared.slots) {
            run(
              `INSERT INTO reservation_slots (date, box_id, slot_start, reservation_id) VALUES (?, ?, ?, ?)`,
              slot.date,
              boxId,
              slot.time,
              id
            );
          }
        }
      } catch (error) {
        if (isSlotConflict(error)) {
          fail(409, "Otra reserva acaba de tomar una de las PCs elegidas. Reintentá con otro horario o PC.", {
            box_ids: "Conflicto de disponibilidad.",
          });
        }
        throw error;
      }

      const created = reservationById(id);
      if (created && created.allocation && !created.allocation.contiguous) {
        run(
          `INSERT INTO reservation_events
             (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
           VALUES (?, ?, 'reservation.contiguity_warning', 'admin-local', 'admin', ?, ?, NULL)`,
          randomUUID(),
          id,
          created.allocation.warning ?? CONTIGUITY_WARNING,
          nowIso
        );
      }
      return created;
    });
  } catch (error) {
    mapWriteError(error);
  }
}

function validateGameIdsBody(body) {
  if (body.game_ids === undefined || body.game_ids === null) return [];
  if (!Array.isArray(body.game_ids)) {
    fail(400, "game_ids debe ser un arreglo.", { game_ids: "game_ids debe ser un arreglo." });
  }
  const seen = new Set();
  const ids = [];
  for (const value of body.game_ids) {
    if (typeof value !== "string" || value.trim().length === 0 || value.length > 120) {
      fail(400, "Cada juego debe ser un identificador válido.", {
        game_ids: "Cada juego debe ser un identificador válido.",
      });
    }
    const id = value.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length > 15) {
    fail(400, "Como máximo se pueden elegir 15 juegos por reserva.", {
      game_ids: "Máximo 15 juegos.",
    });
  }
  return ids;
}

function replaceReservationGames(id, gameIds, actor) {
  const previous = all(
    "SELECT game_id FROM reservation_games WHERE reservation_id = ? ORDER BY position",
    id
  );
  const previousPrimary = previous.length > 0 ? previous[0].game_id : null;
  const previousIds = new Set(previous.map((row) => row.game_id));
  const selected = [];
  if (gameIds.length > 0) {
    const placeholders = gameIds.map(() => "?").join(", ");
    const rows = all(
      "SELECT id, title, is_active FROM games WHERE id IN (" + placeholders + ")",
      ...gameIds
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const [position, gameId] of gameIds.entries()) {
      const game = byId.get(gameId);
      if (!game) {
        fail(422, "El juego \"" + gameId + "\" no existe.", {
          game_ids: "El juego seleccionado no existe.",
        });
      }
      if (Number(game.is_active) !== 1 && !previousIds.has(gameId)) {
        fail(422, "El juego \"" + gameId + "\" está archivado y no puede seleccionarse.", {
          game_ids: "No se puede elegir un juego archivado.",
        });
      }
      selected.push({ id: gameId, title: game.title, is_active: 1, position });
    }
  }
  const nowIso = new Date().toISOString();
  run("DELETE FROM reservation_games WHERE reservation_id = ?", id);
  for (const game of selected) {
    run(
      `INSERT INTO reservation_games (reservation_id, game_id, position, created_at)
       VALUES (?, ?, ?, ?)`,
      id,
      game.id,
      game.position,
      nowIso
    );
  }
  const nextPrimary = selected.length > 0 ? selected[0].id : null;
  if ((previousPrimary ?? "") !== (nextPrimary ?? "")) {
    run(
      `INSERT INTO reservation_events
         (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
       VALUES (?, ?, 'reservation.primary_game_changed', ?, ?, ?, ?, NULL)`,
      randomUUID(),
      id,
      actor === "admin" ? "admin-local" : null,
      actor === "admin" ? "admin" : null,
      "Juego primario: " + (previousPrimary ?? "ninguno") + " -> " + (nextPrimary ?? "ninguno"),
      nowIso
    );
  }
  return selected;
}

function updateReservationGamesRecord(id, body) {
  const current = reservationById(id);
  if (!current) fail(404, "No existe la reserva " + id + ".");
  if (current.status === "cancelled" || current.status === "completed") {
    fail(422, "No se pueden editar los juegos de una reserva cancelada o completada.", {
      status: "Estado no permitido.",
    });
  }
  const gameIds = validateGameIdsBody(body);
  try {
    withWriteTransaction(() => {
      replaceReservationGames(id, gameIds, "admin");
    });
  } catch (error) {
    mapWriteError(error);
  }
  return reservationById(id);
}

function approveReservationPayment(id, body) {
  const fields = {};
  let proofReference = null;
  if (body.proof_reference !== undefined && body.proof_reference !== null) {
    if (typeof body.proof_reference !== "string") {
      fields.proof_reference = "La referencia debe ser texto.";
    } else if (body.proof_reference.length > 200) {
      fields.proof_reference = "La referencia no puede superar 200 caracteres.";
    } else {
      proofReference = body.proof_reference.trim() || null;
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);

  const current = reservationById(id);
  if (!current) fail(404, `No existe la reserva ${id}.`);
  // Idempotent only when the payment AND the lifecycle state are already final.
  // A pending_payment row with an approved payment still needs to move to reserved.
  if (current.payment_status === "approved" && current.status !== "pending_payment") return current;

  const nowIso = new Date().toISOString();
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE reservations
            SET payment_status = 'approved',
                status = CASE WHEN status = 'pending_payment' THEN 'reserved' ELSE status END,
                confirmed_by = 'admin-local',
                confirmed_at = ?,
                confirmation_source = 'admin_manual',
                proof_reference = COALESCE(?, proof_reference),
                updated_at = ?
          WHERE id = ?`,
        nowIso,
        proofReference,
        nowIso,
        id
      );
      run(
        `INSERT INTO reservation_events
           (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
         VALUES (?, ?, 'reservation.payment_approved', 'admin-local', 'admin', ?, ?, NULL)`,
        randomUUID(),
        id,
        proofReference
          ? `Pago aprobado. Comprobante: ${proofReference}. Reserva confirmada.`
          : "Pago aprobado; reserva confirmada.",
        nowIso
      );
    });
  } catch (error) {
    mapWriteError(error);
  }

  const updated = reservationById(id);
  if (!updated) throw new Error(`La reserva ${id} desapareció después de aprobar el pago.`);
  return updated;
}

function completeReservation(id) {
  const current = reservationById(id);
  if (!current) fail(404, `No existe la reserva ${id}.`);
  if (current.status !== "reserved" && current.status !== "occupied") {
    fail(
      422,
      `Solo se puede finalizar una reserva reservada o en curso (estado actual: ${current.status}).`,
      { status: "Estado no permitido para finalizar." }
    );
  }

  const nowIso = new Date().toISOString();
  try {
    withWriteTransaction(() => {
      run(`UPDATE reservations SET status = 'completed', updated_at = ? WHERE id = ?`, nowIso, id);
      run(
        `INSERT INTO reservation_events
           (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
         VALUES (?, ?, 'reservation.completed', 'admin-local', 'admin', ?, ?, NULL)`,
        randomUUID(),
        id,
        "Reserva finalizada.",
        nowIso
      );
    });
  } catch (error) {
    mapWriteError(error);
  }

  const updated = reservationById(id);
  if (!updated) throw new Error(`La reserva ${id} desapareció después de finalizarla.`);
  return updated;
}

function occupyReservation(id) {
  const current = reservationById(id);
  if (!current) fail(404, `No existe la reserva ${id}.`);
  if (current.status !== "reserved") {
    fail(422, `Solo una reserva reservada puede pasar a en curso (estado actual: ${current.status}).`, {
      status: "Estado no permitido para iniciar.",
    });
  }

  const nowIso = new Date().toISOString();
  try {
    withWriteTransaction(() => {
      run(`UPDATE reservations SET status = 'occupied', updated_at = ? WHERE id = ?`, nowIso, id);
      run(
        `INSERT INTO reservation_events
           (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
         VALUES (?, ?, 'reservation.occupied', 'admin-local', 'admin', ?, ?, NULL)`,
        randomUUID(),
        id,
        "Reserva en curso.",
        nowIso
      );
    });
  } catch (error) {
    mapWriteError(error);
  }

  const updated = reservationById(id);
  if (!updated) throw new Error(`La reserva ${id} desapareció después de iniciarla.`);
  return updated;
}

const RESERVATION_STATUS_VALUES = new Set([
  "pending_payment",
  "reserved",
  "occupied",
  "completed",
  "cancelled",
]);

const RESERVATION_STATUS_TRANSITIONS = {
  pending_payment: new Set(["reserved", "cancelled"]),
  reserved: new Set(["occupied", "completed", "cancelled"]),
  occupied: new Set(["completed", "cancelled"]),
  completed: new Set(),
  cancelled: new Set(),
};

// Single entry point for the dashboard's inline status control. It validates the
// transition, then reuses the existing audited write paths (approve/complete/
// cancel) or the new occupy helper. Every path writes updated_at and an event.
function changeReservationStatus(id, body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "El cuerpo debe ser un objeto JSON.");
  }
  const target = body.status;
  if (typeof target !== "string" || !RESERVATION_STATUS_VALUES.has(target)) {
    fail(400, "Estado inválido.", {
      status: "Se espera pending_payment, reserved, occupied, completed o cancelled.",
    });
  }

  const current = reservationById(id);
  if (!current) fail(404, `No existe la reserva ${id}.`);
  if (current.status === target) return current;

  const allowed = RESERVATION_STATUS_TRANSITIONS[current.status];
  if (!allowed || !allowed.has(target)) {
    fail(422, `No se puede cambiar una reserva de "${current.status}" a "${target}".`, {
      status: "Transición de estado no permitida.",
    });
  }

  if (target === "reserved") {
    return approveReservationPayment(id, { proof_reference: body.proof_reference });
  }
  if (target === "occupied") return occupyReservation(id);
  if (target === "completed") return completeReservation(id);
  return cancelReservation(id, { reason: body.reason });
}

function cancelReservation(id, body = {}) {
  const fields = {};
  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string") {
      fields.reason = "El motivo debe ser texto.";
    } else if (body.reason.length > 500) {
      fields.reason = "El motivo no puede superar 500 caracteres.";
    } else {
      reason = body.reason.trim() || null;
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);

  const current = reservationById(id);
  if (!current) fail(404, `No existe la reserva ${id}.`);
  // Idempotent: a second cancel returns the same cancelled reservation and does
  // not write another audit event.
  if (current.status === "cancelled") return current;
  if (current.status === "completed") {
    fail(422, "Una reserva completada no se puede cancelar.", {
      status: "Estado no permitido para cancelar.",
    });
  }

  const nowIso = new Date().toISOString();
  try {
    withWriteTransaction(() => {
      const update = run(
        `UPDATE reservations
            SET status = 'cancelled', updated_at = ?
          WHERE id = ? AND status <> 'cancelled'`,
        nowIso,
        id
      );
      if (update.changes === 0) return;
      // Soft cancel: the reservation row (and its players/boxes) stays as
      // history, but the slot claims are released so the PCs become available.
      run(`DELETE FROM reservation_slots WHERE reservation_id = ?`, id);
      run(
        `INSERT INTO reservation_events
           (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
         VALUES (?, ?, 'reservation.cancelled', 'admin-local', 'admin', ?, ?, NULL)`,
        randomUUID(),
        id,
        reason ?? "Cancelación administrativa (soft cancel).",
        nowIso
      );
    });
  } catch (error) {
    mapWriteError(error);
  }

  const updated = reservationById(id);
  if (!updated) throw new Error(`La reserva ${id} desapareció después de cancelarla.`);
  return updated;
}

function validateAddPlayerBody(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "El cuerpo debe ser un objeto JSON.");
  }
  const fields = {};
  const position = body.position;
  if (
    typeof position !== "number" ||
    !Number.isInteger(position) ||
    position < 0 ||
    position > MAX_PLAYERS - 1
  ) {
    fields.position = `La posición debe ser un entero entre 0 y ${MAX_PLAYERS - 1}.`;
  }
  const kind = body.kind === "registered" || body.kind === "guest" ? body.kind : null;
  if (kind === null) {
    fields.kind = 'El tipo debe ser "registered" o "guest".';
  }
  let username = null;
  let guestName = null;
  let guestPhone = null;
  if (kind === "registered") {
    if (
      typeof body.username !== "string" ||
      body.username.trim().length === 0 ||
      body.username.length > 80
    ) {
      fields.username = "Elegí un usuario registrado válido.";
    } else {
      username = body.username.trim();
    }
  } else if (kind === "guest") {
    if (
      typeof body.guest_name !== "string" ||
      body.guest_name.trim().length === 0 ||
      body.guest_name.length > 80
    ) {
      fields.guest_name = "Cada invitado necesita un nombre (máx. 80 caracteres).";
    } else {
      guestName = body.guest_name.trim();
    }
    if (body.guest_phone !== undefined && body.guest_phone !== null) {
      if (typeof body.guest_phone !== "string" || body.guest_phone.length > 40) {
        fields.guest_phone = "El teléfono del invitado es inválido.";
      } else {
        guestPhone = body.guest_phone.trim() || null;
      }
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return { position, kind, username, guestName, guestPhone };
}

function addReservationPlayer(id, body) {
  const input = validateAddPlayerBody(body);
  const current = reservationById(id);
  if (!current) fail(404, `No existe la reserva ${id}.`);
  if (current.status === "cancelled" || current.status === "completed") {
    fail(422, "No se pueden agregar jugadores a una reserva cancelada o completada.", {
      status: "Estado no permitido.",
    });
  }

  // A roster slot must be an existing PC position of the reservation, empty now.
  const boxPositions = all(
    `SELECT position FROM reservation_boxes WHERE reservation_id = ? ORDER BY position`,
    id
  ).map((row) => row.position);
  if (!boxPositions.includes(input.position)) {
    fail(422, `La posición ${input.position} no es una PC de esta reserva.`, {
      position: "Elegí un puesto que exista en la reserva.",
    });
  }
  const occupied = one(
    `SELECT 1 AS present FROM reservation_players WHERE reservation_id = ? AND position = ?`,
    id,
    input.position
  );
  if (occupied) {
    fail(409, "Ese puesto ya está ocupado.", { position: "El puesto ya tiene un jugador." });
  }

  let profileId = null;
  let guestName = null;
  let guestPhone = null;
  let displayName = "";
  if (input.kind === "registered") {
    const profile = findProfile(input.username);
    if (!profile) {
      fail(422, `El jugador "${input.username}" no existe.`, {
        username: "El usuario no existe o no está registrado.",
      });
    }
    const already = one(
      `SELECT 1 AS present FROM reservation_players WHERE reservation_id = ? AND profile_id = ?`,
      id,
      profile.id
    );
    if (already) {
      fail(409, "El jugador ya está en la reserva.", {
        username: "Ese jugador ya está en el team.",
      });
    }
    profileId = profile.id;
    displayName = profile.username;
  } else {
    guestName = input.guestName;
    guestPhone = input.guestPhone;
    displayName = guestName;
  }

  const nowIso = new Date().toISOString();
  try {
    withWriteTransaction(() => {
      // No price change: the team size tier was fixed when the reservation was
      // created, so a replacement fills the paid slot without touching amounts.
      run(
        `INSERT INTO reservation_players
           (reservation_id, profile_id, guest_name, guest_phone, position, attendance_status)
         VALUES (?, ?, ?, ?, ?, 'pending')`,
        id,
        profileId,
        guestName,
        guestPhone,
        input.position
      );
      // Filling the empty slot resolves the organizer's "player left" notice.
      run(
        `UPDATE reservation_events
            SET read_at = ?
          WHERE reservation_id = ? AND type = 'reservation.player_left' AND read_at IS NULL`,
        nowIso,
        id
      );
      run(
        `INSERT INTO reservation_events
           (id, reservation_id, type, actor_profile_id, actor_role, message, created_at, read_at)
         VALUES (?, ?, 'reservation.player_added', 'admin-local', 'admin', ?, ?, NULL)`,
        randomUUID(),
        id,
        `Se agregó a ${displayName} en el puesto ${input.position + 1}.`,
        nowIso
      );
    });
  } catch (error) {
    mapWriteError(error);
  }

  const updated = reservationById(id);
  if (!updated) throw new Error(`La reserva ${id} desapareció después de agregar el jugador.`);
  return updated;
}

// ---------------------------------------------------------------------------
// F43: Buffet MVP (productos, stock, ventas y reporte separado de Cierres)
// ---------------------------------------------------------------------------

const ARGENTINA_TZ = "America/Argentina/Buenos_Aires";

function argentinaDateISO(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ARGENTINA_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = {};
  for (const part of parts) values[part.type] = part.value;
  return `${values.year}-${values.month}-${values.day}`;
}

function roundTo(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

function suggestedPriceArs(costPriceArs, marginPercent) {
  const cost = Number(costPriceArs) || 0;
  const margin = Number(marginPercent) || 0;
  return Math.max(0, Math.round(cost * (1 + margin / 100)));
}

function buffetUnitsSold30dByProduct(today = argentinaDateISO()) {
  const from = addDaysISO(today, -29);
  const rows = all(
    `SELECT i.product_id AS product_id, SUM(i.quantity) AS units
       FROM buffet_sale_items i
       JOIN buffet_sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND s.business_date >= ? AND s.business_date <= ?
      GROUP BY i.product_id`,
    from,
    today
  );
  const map = new Map();
  for (const row of rows) map.set(row.product_id, Number(row.units) || 0);
  return map;
}

function decorateBuffetProduct(row, unitsSold30 = 0) {
  const cost = Number(row.cost_price_ars) || 0;
  const sale = Number(row.sale_price_ars) || 0;
  const stock = Number(row.stock_quantity) || 0;
  const minStock = Number(row.min_stock) || 0;
  const maxStock =
    row.max_stock === null || row.max_stock === undefined ? null : Number(row.max_stock);
  const marginPercent = Number(row.margin_percent) || 0;
  const suggested = suggestedPriceArs(cost, marginPercent);
  const actualMargin = cost > 0 ? roundTo(((sale - cost) / cost) * 100, 2) : null;
  const units = Number(unitsSold30) || 0;
  const avgDaily = units / 30;
  const rawDaysCover = avgDaily > 0 ? stock / avgDaily : null;
  const daysCover = rawDaysCover === null ? null : roundTo(rawDaysCover, 1);
  let stockStatus = "ok";
  if (stock <= 0) stockStatus = "out";
  else if (stock <= minStock) stockStatus = "low";
  else if (
    (maxStock !== null && maxStock > 0 && stock >= maxStock) ||
    (rawDaysCover !== null && rawDaysCover > 60)
  ) {
    stockStatus = "over";
  }
  // units is the exact 30-day total, avoiding floating drift from (units / 30) * 30.
  const suggestedPurchase = Math.max(0, Math.ceil(units + minStock - stock));
  return {
    ...row,
    cost_price_ars: cost,
    margin_percent: marginPercent,
    sale_price_ars: sale,
    stock_quantity: stock,
    min_stock: minStock,
    max_stock: maxStock,
    is_active: Number(row.is_active) === 1 ? 1 : 0,
    suggested_price_ars: suggested,
    actual_margin_percent: actualMargin,
    units_sold_30d: units,
    avg_daily_sales: roundTo(avgDaily, 4),
    days_cover: daysCover,
    stock_status: stockStatus,
    suggested_purchase: suggestedPurchase,
  };
}

function buffetProductRow(id) {
  return one(`SELECT * FROM buffet_products WHERE id = ?`, id);
}

function buffetProductById(id, today = argentinaDateISO()) {
  const row = buffetProductRow(id);
  if (!row) return null;
  const units = buffetUnitsSold30dByProduct(today);
  return decorateBuffetProduct(row, units.get(id) ?? 0);
}

function listBuffetProducts({ includeArchived = true, today = argentinaDateISO() } = {}) {
  const rows = includeArchived
    ? all(
        `SELECT * FROM buffet_products
          ORDER BY is_active DESC, name COLLATE NOCASE, created_at`
      )
    : all(
        `SELECT * FROM buffet_products
          WHERE is_active = 1
          ORDER BY name COLLATE NOCASE, created_at`
      );
  const units = buffetUnitsSold30dByProduct(today);
  return rows.map((row) => decorateBuffetProduct(row, units.get(row.id) ?? 0));
}

function validateBuffetProductBody(body, { partial = false } = {}) {
  plainBody(body);
  const fields = {};
  let name;
  if (!partial || body.name !== undefined) {
    name = textField(body, "name", "El nombre", fields, { required: true, max: 120 });
  }
  let category;
  if (!partial || body.category !== undefined) {
    if (body.category === undefined || body.category === null) category = "";
    else if (typeof body.category !== "string") fields.category = "La categoría debe ser texto.";
    else if (body.category.trim().length > 60)
      fields.category = "La categoría no puede superar 60 caracteres.";
    else category = body.category.trim();
  }
  let barcode;
  if (!partial || body.barcode !== undefined) {
    if (body.barcode === undefined || body.barcode === null) barcode = null;
    else if (typeof body.barcode !== "string")
      fields.barcode = "El código de barras debe ser texto.";
    else {
      const trimmed = body.barcode.trim();
      if (trimmed.length > 64)
        fields.barcode = "El código de barras no puede superar 64 caracteres.";
      else barcode = trimmed.length > 0 ? trimmed : null;
    }
  }
  let unit;
  if (!partial || body.unit !== undefined) {
    if (body.unit === undefined || body.unit === null) unit = null;
    else if (typeof body.unit !== "string") fields.unit = "La unidad debe ser texto.";
    else {
      const trimmed = body.unit.trim();
      if (trimmed.length > 20) fields.unit = "La unidad no puede superar 20 caracteres.";
      else unit = trimmed.length > 0 ? trimmed : null;
    }
  }
  let costPriceArs;
  if (!partial || body.cost_price_ars !== undefined) {
    const value =
      body.cost_price_ars === undefined || body.cost_price_ars === null
        ? 0
        : body.cost_price_ars;
    if (!Number.isInteger(value) || value < 0)
      fields.cost_price_ars = "El costo debe ser un entero mayor o igual a 0.";
    else costPriceArs = value;
  }
  let marginPercent;
  if (!partial || body.margin_percent !== undefined) {
    const value =
      body.margin_percent === undefined || body.margin_percent === null ? 0 : body.margin_percent;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      fields.margin_percent = "El margen debe ser un número mayor o igual a 0.";
    else marginPercent = value;
  }
  let salePriceArs;
  if (body.sale_price_ars !== undefined && body.sale_price_ars !== null) {
    if (!Number.isInteger(body.sale_price_ars) || body.sale_price_ars < 0)
      fields.sale_price_ars = "El precio de venta debe ser un entero mayor o igual a 0.";
    else salePriceArs = body.sale_price_ars;
  } else if (body.sale_price_ars === null) {
    fields.sale_price_ars = "El precio de venta debe ser un entero mayor o igual a 0.";
  }
  let minStock;
  if (!partial || body.min_stock !== undefined) {
    const value = body.min_stock === undefined || body.min_stock === null ? 0 : body.min_stock;
    if (!Number.isInteger(value) || value < 0)
      fields.min_stock = "El stock mínimo debe ser un entero mayor o igual a 0.";
    else minStock = value;
  }
  let maxStock;
  if (!partial || body.max_stock !== undefined) {
    if (body.max_stock === undefined || body.max_stock === null || body.max_stock === "") {
      maxStock = null;
    } else if (!Number.isInteger(body.max_stock) || body.max_stock < 0) {
      fields.max_stock =
        "El stock máximo debe ser un entero mayor o igual a 0 o quedar vacío.";
    } else maxStock = body.max_stock;
  }
  let isActive;
  if (!partial || body.is_active !== undefined) {
    if (body.is_active === undefined || body.is_active === null) {
      isActive = partial ? undefined : 1;
    } else if (body.is_active === true || body.is_active === 1) isActive = 1;
    else if (body.is_active === false || body.is_active === 0) isActive = 0;
    else fields.is_active = "is_active debe ser 0 o 1.";
  }
  let initialStock;
  if (!partial) {
    const raw = body.initial_stock !== undefined ? body.initial_stock : body.stock_quantity;
    if (raw === undefined || raw === null) initialStock = 0;
    else if (!Number.isInteger(raw) || raw < 0)
      fields.initial_stock = "El stock inicial debe ser un entero mayor o igual a 0.";
    else initialStock = raw;
  } else if (body.stock_quantity !== undefined) {
    fields.stock_quantity =
      "El stock se modifica con un ajuste de stock, no al editar el producto.";
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  return {
    name,
    category,
    barcode,
    unit,
    costPriceArs,
    marginPercent,
    salePriceArs,
    minStock,
    maxStock,
    isActive,
    initialStock,
  };
}

function assertBuffetBarcodeAvailable(barcode, excludeId = null) {
  if (!barcode) return;
  const existing = excludeId
    ? one(
        `SELECT id FROM buffet_products WHERE barcode = ? AND id <> ? LIMIT 1`,
        barcode,
        excludeId
      )
    : one(`SELECT id FROM buffet_products WHERE barcode = ? LIMIT 1`, barcode);
  if (existing) {
    fail(409, "Ya existe un producto con ese código de barras.", {
      barcode: "Ese código de barras ya está en uso.",
    });
  }
}

function createBuffetProductRecord(body) {
  const input = validateBuffetProductBody(body, { partial: false });
  const id = randomUUID();
  const timestamp = nowIso();
  const salePrice =
    input.salePriceArs === undefined
      ? suggestedPriceArs(input.costPriceArs, input.marginPercent)
      : input.salePriceArs;
  try {
    withWriteTransaction(() => {
      assertBuffetBarcodeAvailable(input.barcode);
      run(
        `INSERT INTO buffet_products (
           id, name, category, barcode, unit, cost_price_ars, margin_percent, sale_price_ars,
           stock_quantity, min_stock, max_stock, is_active, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.name,
        input.category ?? "",
        input.barcode ?? null,
        input.unit ?? null,
        input.costPriceArs,
        input.marginPercent,
        salePrice,
        input.initialStock,
        input.minStock,
        input.maxStock ?? null,
        input.isActive ?? 1,
        timestamp,
        timestamp
      );
      if (input.initialStock > 0) {
        run(
          `INSERT INTO buffet_stock_movements
             (id, product_id, movement_type, quantity_delta, unit_cost_ars, reason, sale_id, created_at)
           VALUES (?, ?, 'initial', ?, ?, ?, NULL, ?)`,
          randomUUID(),
          id,
          input.initialStock,
          input.costPriceArs,
          "Stock inicial",
          timestamp
        );
      }
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (sqliteKind(error) === "unique") {
      fail(409, "Ya existe un producto con ese código de barras.", {
        barcode: "Ese código de barras ya está en uso.",
      });
    }
    mapWriteError(error);
  }
  return buffetProductById(id);
}

function updateBuffetProductRecord(id, body) {
  const current = buffetProductRow(id);
  if (!current) fail(404, `No existe el producto ${id}.`);
  const input = validateBuffetProductBody(body, { partial: true });
  const changed = [
    input.name,
    input.category,
    input.barcode,
    input.unit,
    input.costPriceArs,
    input.marginPercent,
    input.salePriceArs,
    input.minStock,
    input.maxStock,
    input.isActive,
  ].some((value) => value !== undefined);
  if (!changed) return buffetProductById(id);
  try {
    withWriteTransaction(() => {
      if (input.barcode !== undefined) assertBuffetBarcodeAvailable(input.barcode, id);
      run(
        `UPDATE buffet_products
            SET name = ?, category = ?, barcode = ?, unit = ?, cost_price_ars = ?,
                margin_percent = ?, sale_price_ars = ?, min_stock = ?, max_stock = ?,
                is_active = ?, updated_at = ?
          WHERE id = ?`,
        input.name ?? current.name,
        input.category ?? current.category,
        input.barcode === undefined ? current.barcode : input.barcode,
        input.unit === undefined ? current.unit : input.unit,
        input.costPriceArs ?? current.cost_price_ars,
        input.marginPercent ?? current.margin_percent,
        input.salePriceArs ?? current.sale_price_ars,
        input.minStock ?? current.min_stock,
        input.maxStock === undefined ? current.max_stock : input.maxStock,
        input.isActive ?? current.is_active,
        nowIso(),
        id
      );
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (sqliteKind(error) === "unique") {
      fail(409, "Ya existe un producto con ese código de barras.", {
        barcode: "Ese código de barras ya está en uso.",
      });
    }
    mapWriteError(error);
  }
  return buffetProductById(id);
}

function adjustBuffetStockRecord(id, body) {
  const current = buffetProductRow(id);
  if (!current) fail(404, `No existe el producto ${id}.`);
  plainBody(body);
  const fields = {};
  const mode = body.mode;
  if (mode !== "purchase" && mode !== "adjustment" && mode !== "waste") {
    fields.mode = "El modo debe ser purchase, adjustment o waste.";
  }
  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string") fields.reason = "El motivo debe ser texto.";
    else {
      const trimmed = body.reason.trim();
      if (trimmed.length > 200) fields.reason = "El motivo no puede superar 200 caracteres.";
      else reason = trimmed.length > 0 ? trimmed : null;
    }
  }
  let quantity;
  let delta;
  let newStock;
  let unitCostArs;
  if (mode === "purchase" || mode === "waste") {
    if (!Number.isInteger(body.quantity) || body.quantity <= 0) {
      fields.quantity = "La cantidad debe ser un entero mayor a 0.";
    } else quantity = body.quantity;
    if (
      mode === "purchase" &&
      body.unit_cost_ars !== undefined &&
      body.unit_cost_ars !== null
    ) {
      if (!Number.isInteger(body.unit_cost_ars) || body.unit_cost_ars < 0) {
        fields.unit_cost_ars = "El costo unitario debe ser un entero mayor o igual a 0.";
      } else unitCostArs = body.unit_cost_ars;
    }
    if (mode === "waste" && reason === null && !fields.reason) {
      fields.reason = "El motivo es obligatorio para descartar stock.";
    }
  }
  if (mode === "adjustment") {
    if (reason === null && !fields.reason) {
      fields.reason = "El motivo es obligatorio para ajustar el stock.";
    }
    const hasNewStock = body.new_stock !== undefined && body.new_stock !== null;
    const rawDelta = body.delta !== undefined ? body.delta : body.quantity_delta;
    const hasDelta = rawDelta !== undefined && rawDelta !== null;
    if (hasNewStock && hasDelta) {
      fields.new_stock = "Indicá stock nuevo o delta, no ambos.";
    } else if (hasNewStock) {
      if (!Number.isInteger(body.new_stock) || body.new_stock < 0) {
        fields.new_stock = "El stock nuevo debe ser un entero mayor o igual a 0.";
      } else newStock = body.new_stock;
    } else if (hasDelta) {
      if (!Number.isInteger(rawDelta) || rawDelta === 0) {
        fields.delta = "El ajuste debe ser un entero distinto de 0.";
      } else delta = rawDelta;
    } else {
      fields.new_stock = "Indicá el stock nuevo o el ajuste (delta).";
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);

  const currentStock = Number(current.stock_quantity) || 0;
  let movementDelta;
  let movementType;
  let movementUnitCost = null;
  let movementReason = reason;
  if (mode === "purchase") {
    movementDelta = quantity;
    movementType = "purchase";
    movementUnitCost = unitCostArs ?? null;
    if (movementReason === null) movementReason = "Compra";
  } else if (mode === "waste") {
    if (currentStock - quantity < 0) {
      fail(
        409,
        `Stock insuficiente para descartar "${current.name}": disponible ${currentStock}, cantidad ${quantity}.`
      );
    }
    movementDelta = -quantity;
    movementType = "waste";
  } else {
    const resultStock = newStock !== undefined ? newStock : currentStock + delta;
    if (resultStock < 0) {
      fail(
        409,
        `El ajuste deja el stock de "${current.name}" en negativo (disponible ${currentStock}).`
      );
    }
    movementDelta = resultStock - currentStock;
    if (movementDelta === 0) fail(400, "El stock no cambia con ese ajuste.");
    movementType = "adjustment";
  }
  const resultStock = currentStock + movementDelta;
  const movementId = randomUUID();
  const timestamp = nowIso();
  try {
    withWriteTransaction(() => {
      run(
        `UPDATE buffet_products
            SET stock_quantity = ?, cost_price_ars = ?, updated_at = ?
          WHERE id = ?`,
        resultStock,
        unitCostArs !== undefined ? unitCostArs : current.cost_price_ars,
        timestamp,
        id
      );
      run(
        `INSERT INTO buffet_stock_movements
           (id, product_id, movement_type, quantity_delta, unit_cost_ars, reason, sale_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        movementId,
        id,
        movementType,
        movementDelta,
        movementUnitCost,
        movementReason,
        timestamp
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return {
    product: buffetProductById(id),
    movement: one(`SELECT * FROM buffet_stock_movements WHERE id = ?`, movementId),
  };
}

function decorateBuffetSale(saleRow) {
  return {
    ...saleRow,
    items: all(
      `SELECT id, sale_id, product_id, product_name, quantity, unit_price_ars, unit_cost_ars,
              subtotal_ars, cost_subtotal_ars
         FROM buffet_sale_items
        WHERE sale_id = ?
        ORDER BY rowid`,
      saleRow.id
    ),
  };
}

function buffetSaleById(id) {
  const row = one(`SELECT * FROM buffet_sales WHERE id = ?`, id);
  return row ? decorateBuffetSale(row) : null;
}

function listBuffetSales({ date = null, from = null, to = null, today = argentinaDateISO() } = {}) {
  const hasFrom = from !== null && from !== undefined;
  const hasTo = to !== null && to !== undefined;
  let start;
  let end;
  if (hasFrom && hasTo) {
    if (!isCalendarDate(from) || !isCalendarDate(to)) {
      fail(400, "Parámetros from/to inválidos; se espera YYYY-MM-DD.");
    }
    if (from > to) fail(400, "from no puede ser mayor que to.");
    start = from;
    end = to;
  } else if (hasFrom || hasTo) {
    fail(400, "Los parámetros from y to deben venir juntos; se espera YYYY-MM-DD.");
  } else {
    const day = date ?? today;
    if (!isCalendarDate(day)) fail(400, "Parámetro date inválido; se espera YYYY-MM-DD.");
    start = day;
    end = day;
  }
  return all(
    `SELECT * FROM buffet_sales
      WHERE business_date >= ? AND business_date <= ?
      ORDER BY sold_at DESC, created_at DESC, rowid DESC`,
    start,
    end
  ).map(decorateBuffetSale);
}

function createBuffetSaleRecord(body, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  plainBody(body);
  const fields = {};
  const paymentMethod = body.payment_method;
  if (paymentMethod !== "cash" && paymentMethod !== "transfer") {
    fields.payment_method = "El método de pago debe ser Efectivo (cash) o Transferencia (transfer).";
  }
  let notes = null;
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== "string") fields.notes = "Las notas deben ser texto.";
    else {
      const trimmed = body.notes.trim();
      if (trimmed.length > 500) fields.notes = "Las notas no pueden superar 500 caracteres.";
      else notes = trimmed.length > 0 ? trimmed : null;
    }
  }
  const rawItems = body.items;
  const items = [];
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    fields.items = "Agregá al menos un producto a la venta.";
  } else if (rawItems.length > 100) {
    fields.items = "La venta admite hasta 100 líneas.";
  } else {
    const byProduct = new Map();
    for (const [index, item] of rawItems.entries()) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        fields.items = "Cada ítem debe ser un objeto con product_id y quantity.";
        break;
      }
      const productId = typeof item.product_id === "string" ? item.product_id.trim() : "";
      if (productId.length === 0) {
        fields.items = `El ítem ${index + 1} no tiene product_id.`;
        break;
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        fields.items = `La cantidad del ítem ${index + 1} debe ser un entero mayor a 0.`;
        break;
      }
      const existing = byProduct.get(productId);
      if (existing) existing.quantity += item.quantity;
      else byProduct.set(productId, { product_id: productId, quantity: item.quantity });
    }
    if (!fields.items) items.push(...byProduct.values());
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);

  const saleId = randomUUID();
  const timestamp = now.toISOString();
  const businessDate = argentinaDateISO(now);
  const touchedAt = nowIso();
  try {
    withWriteTransaction(() => {
      const lines = [];
      let total = 0;
      for (const item of items) {
        const product = buffetProductRow(item.product_id);
        if (!product) fail(422, `No existe el producto ${item.product_id}.`);
        if (Number(product.is_active) !== 1) {
          fail(422, `El producto "${product.name}" está archivado y no se puede vender.`);
        }
        const stock = Number(product.stock_quantity) || 0;
        if (stock < item.quantity) {
          fail(
            409,
            `Stock insuficiente para "${product.name}": disponible ${stock}, pedido ${item.quantity}.`
          );
        }
        const unitPrice = Number(product.sale_price_ars) || 0;
        const unitCost = Number(product.cost_price_ars) || 0;
        const subtotal = unitPrice * item.quantity;
        const costSubtotal = unitCost * item.quantity;
        total += subtotal;
        lines.push({
          id: randomUUID(),
          product,
          quantity: item.quantity,
          unitPrice,
          unitCost,
          subtotal,
          costSubtotal,
        });
      }
      run(
        `INSERT INTO buffet_sales
           (id, sold_at, business_date, total_ars, payment_method, notes, status, voided_at,
            void_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'completed', NULL, NULL, ?)`,
        saleId,
        timestamp,
        businessDate,
        total,
        paymentMethod,
        notes,
        timestamp
      );
      for (const line of lines) {
        run(
          `INSERT INTO buffet_sale_items
             (id, sale_id, product_id, product_name, quantity, unit_price_ars, unit_cost_ars,
              subtotal_ars, cost_subtotal_ars)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          line.id,
          saleId,
          line.product.id,
          line.product.name,
          line.quantity,
          line.unitPrice,
          line.unitCost,
          line.subtotal,
          line.costSubtotal
        );
        run(
          `UPDATE buffet_products SET stock_quantity = ?, updated_at = ? WHERE id = ?`,
          Number(line.product.stock_quantity) - line.quantity,
          touchedAt,
          line.product.id
        );
        run(
          `INSERT INTO buffet_stock_movements
             (id, product_id, movement_type, quantity_delta, unit_cost_ars, reason, sale_id, created_at)
           VALUES (?, ?, 'sale', ?, ?, NULL, ?, ?)`,
          randomUUID(),
          line.product.id,
          -line.quantity,
          line.unitCost,
          saleId,
          timestamp
        );
      }
    });
  } catch (error) {
    mapWriteError(error);
  }
  return buffetSaleById(saleId);
}

function voidBuffetSaleRecord(id, body = {}) {
  plainBody(body);
  const fields = {};
  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string") fields.reason = "El motivo debe ser texto.";
    else {
      const trimmed = body.reason.trim();
      if (trimmed.length > 200) fields.reason = "El motivo no puede superar 200 caracteres.";
      else reason = trimmed.length > 0 ? trimmed : null;
    }
  }
  if (Object.keys(fields).length > 0) fail(400, "Datos inválidos.", fields);
  const current = buffetSaleById(id);
  if (!current) fail(404, `No existe la venta ${id}.`);
  if (current.status === "voided") fail(409, "La venta ya fue anulada.");
  const timestamp = nowIso();
  try {
    withWriteTransaction(() => {
      const fresh = one(`SELECT status FROM buffet_sales WHERE id = ?`, id);
      if (!fresh) fail(404, `No existe la venta ${id}.`);
      if (fresh.status === "voided") fail(409, "La venta ya fue anulada.");
      const items = all(`SELECT * FROM buffet_sale_items WHERE sale_id = ? ORDER BY rowid`, id);
      for (const item of items) {
        run(
          `UPDATE buffet_products SET stock_quantity = stock_quantity + ?, updated_at = ?
            WHERE id = ?`,
          item.quantity,
          timestamp,
          item.product_id
        );
        run(
          `INSERT INTO buffet_stock_movements
             (id, product_id, movement_type, quantity_delta, unit_cost_ars, reason, sale_id, created_at)
           VALUES (?, ?, 'void_sale', ?, ?, ?, ?, ?)`,
          randomUUID(),
          item.product_id,
          item.quantity,
          item.unit_cost_ars,
          reason ?? "Anulación de venta",
          id,
          timestamp
        );
      }
      run(
        `UPDATE buffet_sales SET status = 'voided', voided_at = ?, void_reason = ? WHERE id = ?`,
        timestamp,
        reason,
        id
      );
    });
  } catch (error) {
    mapWriteError(error);
  }
  return buffetSaleById(id);
}

function buffetReport(params = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const today = argentinaDateISO(now);
  const hasFrom = params.from !== undefined && params.from !== null;
  const hasTo = params.to !== undefined && params.to !== null;
  let from;
  let to;
  let resolvedPeriod;
  if (hasFrom || hasTo) {
    if (hasFrom !== hasTo) fail(400, "Los parámetros from y to deben venir juntos; se espera YYYY-MM-DD.");
    if (!isCalendarDate(params.from) || !isCalendarDate(params.to)) {
      fail(400, "Parámetros from/to inválidos; se espera YYYY-MM-DD.");
    }
    if (params.from > params.to) fail(400, "from no puede ser mayor que to.");
    from = params.from;
    to = params.to;
    resolvedPeriod = "custom";
  } else {
    const requested = params.period ?? "today";
    if (requested === "today") {
      resolvedPeriod = "today";
      from = today;
      to = today;
    } else if (requested === "month") {
      resolvedPeriod = "month";
      const range = monthRange(today.slice(0, 7));
      from = range.from;
      to = range.to;
    } else if (requested === "30d") {
      resolvedPeriod = "30d";
      from = addDaysISO(today, -29);
      to = today;
    } else {
      fail(400, "Período inválido; usá today, month, 30d o from/to.");
    }
  }
  const totals = one(
    `SELECT COUNT(*) AS sales_count, COALESCE(SUM(total_ars), 0) AS revenue_ars
       FROM buffet_sales
      WHERE status = 'completed' AND business_date >= ? AND business_date <= ?`,
    from,
    to
  );
  const costRow = one(
    `SELECT COALESCE(SUM(i.cost_subtotal_ars), 0) AS cost_ars
       FROM buffet_sale_items i
       JOIN buffet_sales s ON s.id = i.sale_id
      WHERE s.status = 'completed' AND s.business_date >= ? AND s.business_date <= ?`,
    from,
    to
  );
  const salesCount = Number(totals.sales_count) || 0;
  const revenue = Number(totals.revenue_ars) || 0;
  const cost = Number(costRow.cost_ars) || 0;
  const grossProfit = revenue - cost;
  const topProducts = all(
    `SELECT i.product_id AS product_id,
            COALESCE(p.name, MAX(i.product_name)) AS product_name,
            SUM(i.quantity) AS quantity,
            SUM(i.subtotal_ars) AS revenue_ars,
            SUM(i.cost_subtotal_ars) AS cost_ars,
            SUM(i.subtotal_ars) - SUM(i.cost_subtotal_ars) AS profit_ars
       FROM buffet_sale_items i
       JOIN buffet_sales s ON s.id = i.sale_id
       LEFT JOIN buffet_products p ON p.id = i.product_id
      WHERE s.status = 'completed' AND s.business_date >= ? AND s.business_date <= ?
      GROUP BY i.product_id
      ORDER BY revenue_ars DESC, quantity DESC, product_name COLLATE NOCASE
      LIMIT 10`,
    from,
    to
  ).map((row) => ({
    product_id: row.product_id,
    product_name: row.product_name,
    quantity: Number(row.quantity) || 0,
    revenue_ars: Number(row.revenue_ars) || 0,
    cost_ars: Number(row.cost_ars) || 0,
    profit_ars: Number(row.profit_ars) || 0,
  }));
  const metrics = listBuffetProducts({ includeArchived: false, today });
  const valueCost = metrics.reduce(
    (sum, product) => sum + product.stock_quantity * product.cost_price_ars,
    0
  );
  const valueSale = metrics.reduce(
    (sum, product) => sum + product.stock_quantity * product.sale_price_ars,
    0
  );
  const suggestedPurchases = metrics
    .filter((product) => product.suggested_purchase > 0)
    .sort(
      (a, b) =>
        b.suggested_purchase - a.suggested_purchase || a.name.localeCompare(b.name)
    );
  return {
    period: resolvedPeriod,
    from,
    to,
    business_date: today,
    sales_count: salesCount,
    revenue_ars: revenue,
    cost_ars: cost,
    gross_profit_ars: grossProfit,
    top_products: topProducts,
    inventory: {
      active_products: metrics.length,
      value_cost_ars: valueCost,
      value_sale_ars: valueSale,
    },
    alerts: {
      out_of_stock: metrics.filter((product) => product.stock_status === "out"),
      low_stock: metrics.filter((product) => product.stock_status === "low"),
      overstock: metrics.filter((product) => product.stock_status === "over"),
    },
    suggested_purchases: suggestedPurchases,
  };
}
// F35: opaque signature for the admin auto-refresh poll. PRAGMA data_version
// changes when another connection (the Next.js site) commits, while the counts
// and MAX(created_at) cover writes made through this same connection too.
let lastDataVersionSignature = null;

function dataVersion() {
  const pragma = one("PRAGMA data_version");
  const row = one(
    `SELECT
       (SELECT COUNT(*) FROM reservations) AS reservations,
       (SELECT COUNT(*) FROM reservation_events) AS reservation_events,
       (SELECT COUNT(*) FROM reservation_slots) AS reservation_slots,
       (SELECT COUNT(*) FROM profiles) AS profiles,
       (SELECT COUNT(*) FROM welcome_tokens) AS welcome_tokens,
       (SELECT COUNT(*) FROM buffet_products) AS buffet_products,
       (SELECT COUNT(*) FROM buffet_sales) AS buffet_sales,
       (SELECT COUNT(*) FROM buffet_stock_movements) AS buffet_stock_movements,
       (SELECT COALESCE(MAX(created_at), '') FROM reservation_events) AS last_event_at,
       (SELECT COALESCE(MAX(created_at), '') FROM profiles) AS last_profile_at,
       (SELECT COALESCE(MAX(created_at), '') FROM welcome_tokens) AS last_welcome_at,
       (SELECT COALESCE(MAX(updated_at), '') FROM buffet_products) AS last_buffet_product_at,
       (SELECT COALESCE(MAX(created_at), '') FROM buffet_sales) AS last_buffet_sale_at,
       (SELECT COALESCE(MAX(created_at), '') FROM buffet_stock_movements) AS last_buffet_movement_at`
  );
  const raw = [
    pragma && pragma.data_version !== undefined ? pragma.data_version : 0,
    row && row.reservations !== undefined ? row.reservations : 0,
    row && row.reservation_events !== undefined ? row.reservation_events : 0,
    row && row.reservation_slots !== undefined ? row.reservation_slots : 0,
    row && row.profiles !== undefined ? row.profiles : 0,
    row && row.welcome_tokens !== undefined ? row.welcome_tokens : 0,
    row && row.buffet_products !== undefined ? row.buffet_products : 0,
    row && row.buffet_sales !== undefined ? row.buffet_sales : 0,
    row && row.buffet_stock_movements !== undefined ? row.buffet_stock_movements : 0,
    row && row.last_event_at !== undefined ? row.last_event_at : "",
    row && row.last_profile_at !== undefined ? row.last_profile_at : "",
    row && row.last_welcome_at !== undefined ? row.last_welcome_at : "",
    row && row.last_buffet_product_at !== undefined ? row.last_buffet_product_at : "",
    row && row.last_buffet_sale_at !== undefined ? row.last_buffet_sale_at : "",
    row && row.last_buffet_movement_at !== undefined ? row.last_buffet_movement_at : "",
  ].join("|");
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  response.end(body);
}

function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        finish(reject, new HttpError(413, "El cuerpo de la solicitud es demasiado grande."));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (raw.length === 0) {
        finish(resolve, {});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          finish(reject, new HttpError(400, "El cuerpo debe ser un objeto JSON."));
          return;
        }
        finish(resolve, parsed);
      } catch {
        finish(reject, new HttpError(400, "JSON inválido."));
      }
    });
    request.on("error", (error) => finish(reject, error));
  });
}

function handleGet(url, response) {
  if (url.pathname === "/api/data-version") {
    try {
      const signature = dataVersion();
      lastDataVersionSignature = signature;
      sendJson(response, 200, { signature });
    } catch (error) {
      console.error("data-version error:", errorMessage(error));
      if (lastDataVersionSignature !== null) {
        sendJson(response, 200, { signature: lastDataVersionSignature, stale: true });
      } else {
        sendJson(response, 500, {
          error: "No se pudo leer la versión de datos.",
          code: "data_version_failed",
        });
      }
    }
    return;
  }
  if (url.pathname === "/api/buffet/products") {
    const includeArchivedParam = url.searchParams.get("include_archived");
    const includeArchived =
      includeArchivedParam === null
        ? true
        : !(includeArchivedParam === "0" || includeArchivedParam === "false");
    sendJson(response, 200, listBuffetProducts({ includeArchived }));
    return;
  }
  if (url.pathname === "/api/buffet/sales") {
    sendJson(response, 200, listBuffetSales({
      date: url.searchParams.get("date"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    }));
    return;
  }
  if (url.pathname === "/api/buffet/report") {
    sendJson(response, 200, buffetReport({
      period: url.searchParams.get("period"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    }));
    return;
  }
  if (url.pathname === "/api/agents") {
    sendJson(response, 200, agentService.listAgents(new Date()));
    return;
  }
  if (url.pathname === "/api/overview") {
    const date = url.searchParams.get("date") ?? todayISO();
    if (!isDate(date)) {
      sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
      return;
    }
    sendJson(response, 200, overview(date));
    return;
  }
  if (url.pathname === "/api/pcs") {
    const date = url.searchParams.get("date") ?? todayISO();
    if (!isDate(date)) {
      sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
      return;
    }
    sendJson(response, 200, pcsOverview(date));
    return;
  }  if (url.pathname === "/api/closures") {
    const month = url.searchParams.get("month");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (month !== null) {
      if (!isMonth(month)) {
        sendJson(response, 400, { error: "Parametro month invalido; se espera YYYY-MM." });
        return;
      }
      const range = monthRange(month);
      sendJson(response, 200, closures({ from: range.from, to: range.to, month }));
      return;
    }
    if (from === null || to === null) {
      sendJson(response, 400, { error: "Envia month=YYYY-MM o from/to=YYYY-MM-DD." });
      return;
    }
    if (!isDate(from) || !isDate(to)) {
      sendJson(response, 400, { error: "Parametros from/to invalidos; se espera YYYY-MM-DD." });
      return;
    }
    if (from > to) {
      sendJson(response, 400, { error: "from no puede ser mayor que to." });
      return;
    }
    sendJson(response, 200, closures({ from, to, month: null }));
    return;
  }
  if (url.pathname === "/api/expense-categories") {
    sendJson(response, 200, listExpenseCategories());
    return;
  }
  if (url.pathname === "/api/expenses") {
    const month = url.searchParams.get("month");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (month !== null) {
      if (!isMonth(month)) {
        sendJson(response, 400, { error: "Parametro month invalido; se espera YYYY-MM." });
        return;
      }
      const range = monthRange(month);
      sendJson(response, 200, listExpenses(range.from, range.to));
      return;
    }
    if (from === null || to === null) {
      sendJson(response, 400, { error: "Envia month=YYYY-MM o from/to=YYYY-MM-DD." });
      return;
    }
    if (!isDate(from) || !isDate(to)) {
      sendJson(response, 400, { error: "Parametros from/to invalidos; se espera YYYY-MM-DD." });
      return;
    }
    if (from > to) {
      sendJson(response, 400, { error: "from no puede ser mayor que to." });
      return;
    }
    sendJson(response, 200, listExpenses(from, to));
    return;
  }
  if (url.pathname === "/api/content") {
    const includeDemo = url.searchParams.get("includeDemo") === "1";
    sendJson(response, 200, content(includeDemo));
    return;
  }
  if (url.pathname === "/api/welcome/pending") {
    sendJson(response, 200, listPendingWelcomes());
    return;
  }

  const boxDayMatch = /^\/api\/boxes\/([^/]+)\/day$/.exec(url.pathname);
  if (boxDayMatch) {
    const day = url.searchParams.get("date") ?? todayISO();
    if (!isDate(day)) {
      sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
      return;
    }
    sendJson(response, 200, boxDayDetail(routeId(boxDayMatch[1]), day));
    return;
  }

  if (url.pathname === "/api/availability") {
    const date = url.searchParams.get("date");
    const start = url.searchParams.get("start");
    const durationRaw = url.searchParams.get("duration");
    const teamRaw = url.searchParams.get("teamSize");
    if (date === null || !isDate(date)) {
      sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
      return;
    }
    if (start === null || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) {
      sendJson(response, 400, { error: "Parametro start invalido; se espera HH:mm." });
      return;
    }
    const duration = Number(durationRaw);
    if (!Number.isInteger(duration) || duration < 1 || duration > 6) {
      sendJson(response, 400, { error: "Parametro duration invalido; se espera 1..6." });
      return;
    }
    let teamSize;
    if (teamRaw !== null) {
      const parsed = Number(teamRaw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_PLAYERS) {
        sendJson(response, 400, {
          error: `Parametro teamSize invalido; se espera 1..${MAX_PLAYERS}.`,
        });
        return;
      }
      teamSize = parsed;
    }
    sendJson(response, 200, availabilityFor(date, start, duration, teamSize));
    return;
  }
  if (url.pathname === "/api/analytics/games") {
    const daysRaw = url.searchParams.get("days");
    let days = 30;
    if (daysRaw !== null) {
      const parsed = Number(daysRaw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
        sendJson(response, 400, { error: "Parametro days invalido; se espera 1..365." });
        return;
      }
      days = parsed;
    }
    sendJson(response, 200, gamesAnalytics(days));
    return;
  }
  const messagesMatch = /^\/api\/reservations\/([^/]+)\/messages$/.exec(url.pathname);
  if (messagesMatch) {
    sendJson(response, 200, reservationMessages(routeId(messagesMatch[1])));
    return;
  }
  const handler = ROUTES[url.pathname];
  if (!handler) {
    sendJson(response, 404, { error: `Ruta desconocida: ${url.pathname}` });
    return;
  }
  const date = url.searchParams.get("date");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (url.pathname === "/api/reservations") {
    if (from !== null || to !== null) {
      if (from === null || to === null) {
        sendJson(response, 400, {
          error: "Los parametros from y to deben venir juntos; se espera YYYY-MM-DD.",
        });
        return;
      }
      if (!isCalendarDate(from) || !isCalendarDate(to)) {
        sendJson(response, 400, {
          error: "Parametros from/to invalidos; se espera YYYY-MM-DD.",
        });
        return;
      }
      if (from > to) {
        sendJson(response, 400, {
          error: "El parametro from no puede ser posterior a to.",
        });
        return;
      }
    } else if (date !== null && !isDate(date)) {
      sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
      return;
    }
  }
  if (url.pathname === "/api/boxes") {
    if (date !== null && !isDate(date)) {
      sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
      return;
    }
  }
  sendJson(
    response,
    200,
    handler({ date: date ?? undefined, from: from ?? undefined, to: to ?? undefined })
  );
}

async function handlePost(request, url, response) {
  const body = await readJsonBody(request);
  const pathname = url.pathname;

  if (pathname === "/api/buffet/products") {
    sendJson(response, 201, createBuffetProductRecord(body));
    return;
  }

  const buffetStockMatch = /^\/api\/buffet\/products\/([^/]+)\/stock$/.exec(pathname);
  if (buffetStockMatch) {
    sendJson(response, 200, adjustBuffetStockRecord(routeId(buffetStockMatch[1]), body));
    return;
  }

  const buffetProductMatch = /^\/api\/buffet\/products\/([^/]+)$/.exec(pathname);
  if (buffetProductMatch) {
    sendJson(response, 200, updateBuffetProductRecord(routeId(buffetProductMatch[1]), body));
    return;
  }

  if (pathname === "/api/buffet/sales") {
    sendJson(response, 201, createBuffetSaleRecord(body));
    return;
  }

  const buffetVoidMatch = /^\/api\/buffet\/sales\/([^/]+)\/void$/.exec(pathname);
  if (buffetVoidMatch) {
    sendJson(response, 200, voidBuffetSaleRecord(routeId(buffetVoidMatch[1]), body));
    return;
  }
  if (pathname === "/api/agents") {
    const result = agentService.registerAgentRecord(body);
    sendJson(response, body.force === true ? 200 : 201, result);
    return;
  }

  const agentCommandsMatch = /^\/api\/agents\/([^/]+)\/commands$/.exec(pathname);
  if (agentCommandsMatch) {
    const result = agentService.enqueueCommand(
      routeId(agentCommandsMatch[1]),
      body,
      new Date()
    );
    if (result && result.replayed === true) {
      sendJson(response, 200, result.command);
    } else {
      sendJson(response, 201, result);
    }
    return;
  }

  if (pathname === "/api/users") {
    sendJson(response, 201, createUserRecord(body));
    return;
  }

  const deleteUserMatch = /^\/api\/users\/([^/]+)\/delete$/.exec(pathname);
  if (deleteUserMatch) {
    sendJson(response, 200, deleteUserRecord(routeId(deleteUserMatch[1])));
    return;
  }

  const userPhoneMatch = /^\/api\/users\/([^/]+)\/phone$/.exec(pathname);
  if (userPhoneMatch) {
    sendJson(response, 200, updateUserPhoneRecord(routeId(userPhoneMatch[1]), body));
    return;
  }

  const userIdentityMatch = /^\/api\/users\/([^/]+)\/identity$/.exec(pathname);
  if (userIdentityMatch) {
    sendJson(response, 200, updateUserIdentityRecord(routeId(userIdentityMatch[1]), body));
    return;
  }

  const resetPasswordMatch = /^\/api\/users\/([^/]+)\/reset-password$/.exec(pathname);
  if (resetPasswordMatch) {
    sendJson(response, 200, resetUserPasswordRecord(routeId(resetPasswordMatch[1])));
    return;
  }

  const recoveryLinkMatch = /^\/api\/users\/([^/]+)\/recovery-link$/.exec(pathname);
  if (recoveryLinkMatch) {
    sendJson(response, 200, createRecoveryLinkRecord(routeId(recoveryLinkMatch[1])));
    return;
  }

  const templateResetMatch = /^\/api\/messages\/([^/]+)\/reset$/.exec(pathname);
  if (templateResetMatch) {
    sendJson(response, 200, resetMessageTemplateRecord(routeId(templateResetMatch[1])));
    return;
  }

  const templateUpdateMatch = /^\/api\/messages\/([^/]+)$/.exec(pathname);
  if (templateUpdateMatch) {
    sendJson(response, 200, updateMessageTemplateRecord(routeId(templateUpdateMatch[1]), body));
    return;
  }

  const welcomeSendMatch = /^\/api\/welcome\/([^/]+)\/send$/.exec(pathname);
  if (welcomeSendMatch) {
    sendJson(response, 200, sendWelcomeRecord(routeId(welcomeSendMatch[1])));
    return;
  }

  if (pathname === "/api/reservations") {
    sendJson(response, 201, createReservationRecord(body));
    return;
  }

  const playerMatch = /^\/api\/reservations\/([^/]+)\/players$/.exec(pathname);
  if (playerMatch) {
    let id;
    try {
      id = decodeURIComponent(playerMatch[1]);
    } catch {
      fail(400, "Identificador de reserva inválido.");
    }
    if (id.length === 0 || id.length > 200) fail(400, "Identificador de reserva inválido.");
    sendJson(response, 201, addReservationPlayer(id, body));
    return;
  }

  const gamesMatch = /^\/api\/reservations\/([^/]+)\/games$/.exec(pathname);
  if (gamesMatch) {
    sendJson(response, 200, updateReservationGamesRecord(routeId(gamesMatch[1]), body));
    return;
  }

  const statusMatch = /^\/api\/reservations\/([^/]+)\/status$/.exec(pathname);
  if (statusMatch) {
    sendJson(response, 200, changeReservationStatus(routeId(statusMatch[1]), body));
    return;
  }

  const match = /^\/api\/reservations\/([^/]+)\/(approve-payment|complete|cancel)$/.exec(pathname);
  if (match) {
    let id;
    try {
      id = decodeURIComponent(match[1]);
    } catch {
      fail(400, "Identificador de reserva inválido.");
    }
    if (id.length === 0 || id.length > 200) fail(400, "Identificador de reserva inválido.");
    if (match[2] === "approve-payment") {
      sendJson(response, 200, approveReservationPayment(id, body));
      return;
    }
    if (match[2] === "cancel") {
      sendJson(response, 200, cancelReservation(id, body));
      return;
    }
    sendJson(response, 200, completeReservation(id));
    return;
  }

  if (pathname === "/api/platforms") {
    sendJson(response, 201, createPlatformRecord(body));
    return;
  }
  let contentMatch = /^\/api\/platforms\/([^/]+)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, updatePlatformRecord(routeId(contentMatch[1]), body));
    return;
  }
  if (pathname === "/api/games") {
    sendJson(response, 201, createGameRecord(body));
    return;
  }
  contentMatch = /^\/api\/games\/([^/]+)\/archive$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, archiveGameRecord(routeId(contentMatch[1])));
    return;
  }
  contentMatch = /^\/api\/games\/([^/]+)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, updateGameRecord(routeId(contentMatch[1]), body));
    return;
  }
  contentMatch = /^\/api\/pricing\/(\d+)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, updatePricingRecord(Number(contentMatch[1]), body));
    return;
  }
  if (pathname === "/api/contacts") {
    sendJson(response, 201, upsertContactRecord(body));
    return;
  }
  if (pathname === "/api/contacts/reorder") {
    sendJson(response, 200, reorderContacts(body));
    return;
  }
  contentMatch = /^\/api\/contacts\/([^/]+)\/(activate|deactivate)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, setContactActive(routeId(contentMatch[1]), contentMatch[2] === "activate" ? 1 : 0));
    return;
  }
  contentMatch = /^\/api\/contacts\/([^/]+)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, updateContactRecord(routeId(contentMatch[1]), body));
    return;
  }

  if (pathname === "/api/expense-categories") {
    sendJson(response, 201, createExpenseCategoryRecord(body));
    return;
  }
  if (pathname === "/api/expense-categories/reorder") {
    sendJson(response, 200, reorderExpenseCategories(body));
    return;
  }
  contentMatch = /^\/api\/expense-categories\/([^/]+)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, updateExpenseCategoryRecord(routeId(contentMatch[1]), body));
    return;
  }
  if (pathname === "/api/expenses") {
    sendJson(response, 201, createExpenseRecord(body));
    return;
  }
  contentMatch = /^\/api\/expenses\/([^/]+)\/delete$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, deleteExpenseRecord(routeId(contentMatch[1])));
    return;
  }
  contentMatch = /^\/api\/expenses\/([^/]+)$/.exec(pathname);
  if (contentMatch) {
    sendJson(response, 200, updateExpenseRecord(routeId(contentMatch[1]), body));
    return;
  }

  if (pathname === "/api/settings") {
    sendJson(response, 200, updateSettingsRecord(body));
    return;
  }

  fail(404, `Ruta desconocida: ${pathname}`);
}

function isLoopbackHostHeader(value) {
  if (typeof value !== "string") return false;
  const host = value.trim().toLowerCase();
  if (host.length === 0) return false;
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    if (end === -1) return false;
    if (host.slice(1, end) !== "::1") return false;
    const rest = host.slice(end + 1);
    return rest.length === 0 || /^:\d+$/.test(rest);
  }
  if (host === "::1") return true;
  let name = host;
  const colon = host.lastIndexOf(":");
  if (colon !== -1) {
    if (host.indexOf(":") !== colon) return false;
    const port = host.slice(colon + 1);
    if (!/^\d+$/.test(port)) return false;
    name = host.slice(0, colon);
  }
  return name === "127.0.0.1" || name === "localhost";
}

function isJsonContentType(value) {
  if (typeof value !== "string") return false;
  return /^application\/json\s*(?:;\s*charset\s*=\s*[^;]+)?$/i.test(value.trim());
}

async function handleRequest(request, response) {
  if (!isLoopbackHostHeader(request.headers.host)) {
    sendJson(response, 403, { error: "Host no permitido.", code: "forbidden_host" });
    return;
  }
  if (request.method === "POST" && !isJsonContentType(request.headers["content-type"])) {
    sendJson(response, 415, {
      error: "Content-Type debe ser application/json.",
      code: "unsupported_media_type",
    });
    return;
  }
  const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);
  if (request.method === "GET") {
    handleGet(url, response);
    return;
  }
  if (request.method === "POST") {
    await handlePost(request, url, response);
    return;
  }
  sendJson(response, 405, { error: "Método no permitido; se aceptan GET y POST." }, { Allow: "GET, POST" });
}

function bearerToken(request) {
  const header = request.headers.authorization;
  if (typeof header !== "string") return "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

function sendMethodNotAllowed(response, allow) {
  sendJson(
    response,
    405,
    { error: "Método no permitido.", code: "method_not_allowed" },
    { Allow: allow }
  );
}

function sendAgentError(response, error) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  if (error instanceof AgentError) {
    sendJson(response, error.status, {
      error: error.message,
      code: error.code,
      ...(error.fields ? { fields: error.fields } : {}),
    });
    return;
  }
  if (error instanceof HttpError) {
    sendJson(response, error.status, {
      error: error.message,
      code: error.status === 413 ? "payload_too_large" : "invalid_body",
      ...(error.fields ? { fields: error.fields } : {}),
    });
    return;
  }
  if (sqliteKind(error) === "busy") {
    sendJson(response, 503, {
      error: "La base está ocupada; reintentá en unos segundos.",
      code: "database_busy",
    });
    return;
  }
  console.error(error);
  sendJson(response, 500, { error: "Error interno del servidor.", code: "internal" });
}

async function handleAgentRequest(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const pathname = url.pathname;

  if (pathname === "/agent/health") {
    if (request.method !== "GET") {
      sendMethodNotAllowed(response, "GET");
      return;
    }
    sendJson(response, 200, {
      ok: true,
      service: "nac-agent-api",
      version: ADMIN_API_VERSION,
      server_time: new Date().toISOString(),
    });
    return;
  }

  if (pathname === "/agent/heartbeat") {
    if (request.method !== "POST") {
      sendMethodNotAllowed(response, "POST");
      return;
    }
    const token = bearerToken(request);
    const body = await readJsonBody(request, MAX_AGENT_BODY_BYTES);
    const result = agentService.recordHeartbeat(
      token,
      body,
      { remoteAddress: request.socket.remoteAddress },
      new Date()
    );
    sendJson(response, 200, result);
    return;
  }

  const ackMatch = /^\/agent\/commands\/([^/]+)\/ack$/.exec(pathname);
  if (ackMatch) {
    if (request.method !== "POST") {
      sendMethodNotAllowed(response, "POST");
      return;
    }
    const token = bearerToken(request);
    const body = await readJsonBody(request, MAX_AGENT_BODY_BYTES);
    const result = agentService.ackCommand(
      routeId(ackMatch[1]),
      token,
      body,
      new Date()
    );
    sendJson(response, 200, result);
    return;
  }

  sendJson(response, 404, { error: "Ruta desconocida.", code: "unknown_route" });
}

let agentServer = null;

function startAgentServer({ host = AGENT_HOST, port = AGENT_PORT } = {}) {
  if (agentServer) return agentServer;
  agentServer = createServer((request, response) => {
    handleAgentRequest(request, response).catch((error) => sendAgentError(response, error));
  });
  agentServer.on("error", (error) => {
    console.error("NAC agent API error:", errorMessage(error));
  });
  agentServer.listen(port, host, () => {
    const address = agentServer?.address();
    const actualPort = address && typeof address === "object" ? address.port : port;
    console.log(`NAC agent API en http://${host}:${actualPort} (LAN)`);
  });
  return agentServer;
}

function stopAgentServer() {
  return new Promise((resolve) => {
    const current = agentServer;
    if (!current) {
      resolve();
      return;
    }
    agentServer = null;
    try {
      current.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

function createAdminServer() {
  return createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(response, error.status, {
          error: error.message,
          ...(error.fields ? { fields: error.fields } : {}),
        });
        return;
      }
      if (error instanceof AgentError) {
        sendJson(response, error.status, {
          error: error.message,
          code: error.code,
          ...(error.fields ? { fields: error.fields } : {}),
        });
        return;
      }
      if (sqliteKind(error) === "busy") {
        sendJson(response, 503, { error: "La base está ocupada; reintentá en unos segundos." });
        return;
      }
      console.error(error);
      sendJson(response, 500, { error: errorMessage(error) });
    });
  });
}

let adminServer = null;
let adminServerStarting = false;

function startAdminServer({ host = HOST, port = PORT } = {}) {
  if (adminServerStarting) return adminServer;
  if (adminServer?.listening) return adminServer;
  adminServerStarting = true;
  if (!adminServer) adminServer = createAdminServer();
  adminServer.once("error", () => {
    adminServerStarting = false;
  });
  adminServer.listen(port, host, () => {
    adminServerStarting = false;
    const address = adminServer?.address();
    const actualPort = address && typeof address === "object" ? address.port : port;
    console.log(`NAC admin API (lecturas + escrituras locales) en http://${host}:${actualPort}`);
    console.log(`Base: ${DB_PATH}`);
    console.log("WAL activo · busy_timeout 5000 ms · escrituras con BEGIN IMMEDIATE");
  });
  return adminServer;
}

function stopAdminServer() {
  return new Promise((resolve) => {
    adminServerStarting = false;
    const current = adminServer;
    if (!current || !current.listening) {
      resolve();
      return;
    }
    try {
      current.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

function closeAdminDb() {
  try {
    db?.close();
  } catch {
    // ignore
  }
  db = null;
  dbError = null;
}

// When imported by tests we only expose the helpers. The HTTP listeners and
// signal handlers run for direct execution (`node server.mjs`) only. The LAN
// agent listener is the single network surface; the admin API stays loopback.
if (!process.env.VITEST) {
  startAgentServer();
  startAdminServer();

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      stopAgentServer()
        .then(() => stopAdminServer())
        .finally(() => {
          closeAdminDb();
          process.exit(0);
        });
    });
  }
}

function listAgents(now = new Date()) {
  return agentService.listAgents(now);
}

function registerAgentRecord(body) {
  return agentService.registerAgentRecord(body);
}

function enqueueAgentCommand(agentId, body, now = new Date()) {
  return agentService.enqueueCommand(agentId, body, now);
}

function recordAgentHeartbeat(token, body, meta = {}, now = new Date()) {
  return agentService.recordHeartbeat(token, body, meta, now);
}

function ackAgentCommand(commandId, token, body, now = new Date()) {
  return agentService.ackCommand(commandId, token, body, now);
}

function pilotSnapshot(now = new Date()) {
  return agentService.pilotSnapshot(now);
}

export {
  createReservationRecord,
  cancelReservation,
  changeReservationStatus,
  boxDayDetail,
  pcsOverview,
  addReservationPlayer,
  createPlatformRecord,
  updatePlatformRecord,
  createGameRecord,
  updateGameRecord,
  archiveGameRecord,
  updatePricingRecord,
  upsertContactRecord,
  updateContactRecord,
  setContactActive,
  reorderContacts,
  allContacts,
  content,
  closures,
  listExpenseCategories,
  createExpenseCategoryRecord,
  updateExpenseCategoryRecord,
  reorderExpenseCategories,
  listExpenses,
  createExpenseRecord,
  updateExpenseRecord,
  deleteExpenseRecord,
  updateSettingsRecord,
  listMessageTemplates,
  updateMessageTemplateRecord,
  resetMessageTemplateRecord,
  createRecoveryLinkRecord,
  reservationMessages,
  createUserRecord,
  listProfiles,
  listPendingWelcomes,
  sendWelcomeRecord,
  resetUserPasswordRecord,
  deleteUserRecord,
  updateUserPhoneRecord,
  updateUserIdentityRecord,
  validateUpdateUserIdentityBody,
  validateCreateUserBody,
  validateSettingsBody,
  validateCreateBody,
  prepareReservation,
  availabilityFor,
  reservationRows,
  reservationRowsRange,
  gamesAnalytics,
  updateReservationGamesRecord,
  dataVersion,
  argentinaDateISO,
  suggestedPriceArs,
  listBuffetProducts,
  buffetProductById,
  createBuffetProductRecord,
  updateBuffetProductRecord,
  adjustBuffetStockRecord,
  listBuffetSales,
  createBuffetSaleRecord,
  voidBuffetSaleRecord,
  buffetReport,
  closeAdminDb,
  HttpError,
  AgentError,
  listAgents,
  registerAgentRecord,
  enqueueAgentCommand,
  recordAgentHeartbeat,
  ackAgentCommand,
  pilotSnapshot,
  startAgentServer,
  stopAgentServer,
  startAdminServer,
  stopAdminServer,
  isLoopbackHostHeader,
  isJsonContentType,
};
