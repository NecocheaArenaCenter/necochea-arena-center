// NAC Admin API - read-only local helper for data/nac.db.
// Binds to 127.0.0.1 only, opens SQLite with readOnly: true and never writes.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const HOST = "127.0.0.1";
const PORT = Number(process.env.ADMIN_API_PORT ?? 3001);
const DB_PATH = process.env.ADMIN_DB_PATH ?? fileURLToPath(new URL("../data/nac.db", import.meta.url));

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
    db = new DatabaseSync(DB_PATH, { readOnly: true });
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

function todayISO() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function isDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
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

const RESERVATION_COLUMNS = `
  r.id, r.date, r.start_time, r.end_time, r.duration_hours, r.status, r.payment_status,
  r.payment_method, r.visibility, r.hourly_price_ars, r.total_price_ars, r.extras_total_ars,
  r.final_amount_ars, r.source, r.notes, r.created_at,
  p.username AS organizer, p.full_name AS organizer_name
`;

function reservationRows(date) {
  const rows = all(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.date = ?
      ORDER BY r.start_time, r.end_time, p.username`,
    date
  );
  return rows.map((row) => ({
    ...row,
    players: all(
      `SELECT pr.username, pr.full_name
         FROM reservation_players rp
         JOIN profiles pr ON pr.id = rp.profile_id
        WHERE rp.reservation_id = ?
        ORDER BY rp.position`,
      row.id
    ).map((player) => player.username),
    boxes: all(
      `SELECT box_id FROM reservation_boxes WHERE reservation_id = ? ORDER BY position`,
      row.id
    ).map((box) => box.box_id),
  }));
}

function upcomingRows(limit) {
  const rows = all(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
       JOIN profiles p ON p.id = r.organizer_profile_id
      WHERE r.date >= ? AND r.status <> 'cancelled'
      ORDER BY r.date, r.start_time
      LIMIT ?`,
    todayISO(),
    limit
  );
  return rows.map((row) => ({
    ...row,
    players: all(
      `SELECT pr.username FROM reservation_players rp JOIN profiles pr ON pr.id = rp.profile_id
        WHERE rp.reservation_id = ? ORDER BY rp.position`,
      row.id
    ).map((player) => player.username),
    boxes: all(
      `SELECT box_id FROM reservation_boxes WHERE reservation_id = ? ORDER BY position`,
      row.id
    ).map((box) => box.box_id),
  }));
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
            official_tournaments, access_note, image_path, is_active, is_featured, position
       FROM games ORDER BY position, title`
  );
  const platforms = all(`SELECT game_id, platform_id FROM game_platforms`);
  const platformNames = new Map(all(`SELECT id, name FROM platforms ORDER BY position, name`).map((row) => [row.id, row.name]));
  const formats = all(`SELECT game_id, format FROM game_team_formats ORDER BY game_id, position`);
  const perspectives = all(`SELECT game_id, perspective FROM game_perspectives ORDER BY game_id, position`);
  return {
    games: list.map((game) => ({
      ...game,
      platforms: platforms
        .filter((row) => row.game_id === game.id)
        .map((row) => platformNames.get(row.platform_id) ?? row.platform_id),
      formats: formats.filter((row) => row.game_id === game.id).map((row) => row.format),
      perspectives: perspectives.filter((row) => row.game_id === game.id).map((row) => row.perspective),
    })),
    pricing: all(
      `SELECT player_count, label, hourly_price_ars, is_featured FROM pricing_tiers ORDER BY player_count`
    ),
    platforms: all(`SELECT id, name, is_active FROM platforms ORDER BY position, name`),
  };
}

function closureRows(from, to) {
  return all(
    `SELECT date,
            SUM(CASE WHEN status <> 'cancelled' THEN 1 ELSE 0 END) AS reservations,
            SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
            SUM(CASE WHEN status = 'pending_payment' THEN 1 ELSE 0 END) AS pending,
            COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total_price_ars ELSE 0 END), 0) AS revenue
       FROM reservations
      WHERE date >= ? AND date <= ?
      GROUP BY date
      ORDER BY date`,
    from,
    to
  ).map((row) => ({
    date: row.date,
    reservations: Number(row.reservations),
    cancelled: Number(row.cancelled),
    pending: Number(row.pending),
    revenue: Number(row.revenue),
  }));
}

function closures({ from, to, month = null }) {
  const byDay = closureRows(from, to);
  return {
    from,
    to,
    month,
    revenue: byDay.reduce((sum, day) => sum + day.revenue, 0),
    reservations: byDay.reduce((sum, day) => sum + day.reservations, 0),
    cancelled: byDay.reduce((sum, day) => sum + day.cancelled, 0),
    pending: byDay.reduce((sum, day) => sum + day.pending, 0),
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

// Contact values are currently hardcoded in app/page.tsx. They live here as a
// read-only constant map so the admin can display them without parsing the JSX.
const SITE_CONTACT = {
  address: "Calle 71 N° 3178, Necochea, Buenos Aires",
  hours: "Todos los días · 09:00 - 23:00",
  instagram: "Próximamente (sin perfil publicado)",
  whatsapp: "Próximamente (sin número publicado)",
  map: "71 3178, Necochea (ver en Google Maps)",
  phone: "2262-217319",
  mapsQuery: "71 3178 Necochea",
  mapsUrl: "https://maps.google.com/?q=71+3178+Necochea",
  sourceNote: "Valores actuales fijos en app/page.tsx. Edición próximamente.",
};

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
    contact: SITE_CONTACT,
  };
}

const ROUTES = {
  "/api/health": () => ({
    ok: true,
    readonly: true,
    database: DB_PATH,
    now: new Date().toISOString(),
    counts: {
      profiles: one(`SELECT COUNT(*) AS n FROM profiles`).n,
      games: one(`SELECT COUNT(*) AS n FROM games`).n,
      boxes: one(`SELECT COUNT(*) AS n FROM pc_boxes`).n,
      reservations: one(`SELECT COUNT(*) AS n FROM reservations`).n,
    },
    migrations: all(`SELECT name, applied_at FROM schema_migrations ORDER BY name`),
  }),
  "/api/reservations": (params) => reservationRows(params.date ?? todayISO()),
  "/api/boxes": (params) => boxRows(params.date ?? todayISO()),
  "/api/games": () => games(),
  "/api/profiles": () =>
    all(
      `SELECT id, username, full_name, phone, role, is_demo, created_at
         FROM profiles
        ORDER BY role = 'admin' DESC, is_demo ASC, username COLLATE NOCASE`
    ),
  "/api/settings": () =>
    one(
      `SELECT id, opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours,
              transfer_alias
         FROM site_settings WHERE id = 1`
    ),
};

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

const server = createServer((request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Solo se permiten solicitudes GET (API de solo lectura)." });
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
    if (url.pathname === "/api/closures") {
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
    if (url.pathname === "/api/content") {
      const includeDemo = url.searchParams.get("includeDemo") === "1";
      sendJson(response, 200, content(includeDemo));
      return;
    }
    const handler = ROUTES[url.pathname];
    if (!handler) {
      sendJson(response, 404, { error: `Ruta desconocida: ${url.pathname}` });
      return;
    }
    const date = url.searchParams.get("date");
    if (url.pathname === "/api/reservations" || url.pathname === "/api/boxes") {
      if (date !== null && !isDate(date)) {
        sendJson(response, 400, { error: "Parametro date invalido; se espera YYYY-MM-DD." });
        return;
      }
    }
    sendJson(response, 200, handler({ date: date ?? undefined }));
  } catch (error) {
    sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`NAC admin API (solo lectura) en http://${HOST}:${PORT}`);
  console.log(`Base: ${DB_PATH}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    try {
      db?.close();
    } catch {
      // ignore
    }
    server.close(() => process.exit(0));
  });
}