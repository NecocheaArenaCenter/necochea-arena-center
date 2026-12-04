# NAC Admin (local, solo lectura)

Shell de administración **local** para Necochea Arena Center. Es una app separada del sitio
público Next.js: no comparte código, no se despliega y no altera la base.

- **Frontend:** Vite + React + TypeScript (`src/`), estilos propios en `src/styles.css`.
- **API:** Node puro en `server.mjs` con `node:sqlite` (`DatabaseSync`, `readOnly: true`).
- **Base:** `../data/nac.db` (SQLite local, con 0001–0003 aplicadas y fixtures demo).
- **Solo lectura:** ningún endpoint escribe. No hay login porque escucha solo en `127.0.0.1`.
- **No afecta a Vercel:** es una carpeta anidada con su propio `package.json`; el build del sitio
  público sigue siendo el Next de la raíz.

## Requisitos

- Node.js >= 22.13 (usa `node:sqlite`; probado con Node 26).
- La base local creada con `npm run db:setup` en la raíz del repo.

## Cómo correr

```bash
cd admin
npm install
npm run dev
```

`npm run dev` levanta en paralelo:

| Proceso | URL | Qué hace |
|---|---|---|
| API | `http://127.0.0.1:3001` | Lee `../data/nac.db` en modo read-only |
| Vite | `http://127.0.0.1:5173` | UI con proxy `/api` -> `127.0.0.1:3001` |

Abrir <http://127.0.0.1:5173>.

También se pueden correr por separado con `npm run dev:api` y `npm run dev:web`.

## Build

```bash
npm run build
```

Corre `tsc --noEmit` y `vite build` (salida en `dist/`, ignorada por Git). No se publica.

## Endpoints (GET, JSON)

| Ruta | Contenido |
|---|---|
| `/api/health` | Estado, ruta de la base, conteos y migraciones aplicadas |
| `/api/overview?date=YYYY-MM-DD` | KPIs del día, reservas, estado de PCs y próximas 5 |
| `/api/reservations?date=YYYY-MM-DD` | Reservas de la fecha con organizador, jugadores y boxes |
| `/api/boxes?date=YYYY-MM-DD` | 12 boxes (A1–A6, B1–B6) con estado libre/ocupada/mantenimiento |
| `/api/games` | Juegos, plataformas, formatos y tarifas |
| `/api/profiles` | Perfiles con rol y flag demo (incluye PII: es local) |
| `/api/settings` | `site_settings` (horarios, duración de turno, `transfer_alias`) |

Sin `date` se usa la fecha local de hoy. La API rechaza métodos que no sean GET y valida el
formato de fecha.

## Pantallas

Dashboard, Reservas, PCs, Juegos, Usuarios, Ajustes y Contenido (placeholder F2+). Ajustes muestra
un preview del mensaje de reserva con `{alias}` resuelto desde `site_settings.transfer_alias`;
MercadoPago **no** está implementado, el cobro por transferencia sigue siendo manual.

## Límites

- Sin escrituras, sin autenticación, sin edición de contenido (F2+).
- No modificar `app/`, `lib/`, `db/` ni `scripts/` desde este shell.
- Herramienta de desarrollo local: no exponer en red ni desplegar.