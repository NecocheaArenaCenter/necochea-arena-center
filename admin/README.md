# NAC Admin (local, solo lectura)

Shell de administracion **local** para Necochea Arena Center. Es una app separada del sitio
publico Next.js: no comparte codigo, no se despliega y no altera la base.

- **Frontend:** Vite + React + TypeScript (`src/`), estilos propios en `src/styles.css`.
- **API:** Node puro en `server.mjs` con `node:sqlite` (`DatabaseSync`, `readOnly: true`).
- **Base:** `../data/nac.db` (SQLite local, con 0001-0003 aplicadas y fixtures demo).
- **Solo lectura:** ningun endpoint escribe. No hay login porque escucha solo en `127.0.0.1`.
- **No afecta a Vercel:** es una carpeta anidada con su propio `package.json`; el build del sitio
  publico sigue siendo el Next de la raiz.

## Requisitos

- Node.js >= 22.13 (usa `node:sqlite`; probado con Node 26).
- La base local creada con `npm run db:setup` en la raiz del repo.

## Como correr

```bash
cd admin
npm install
npm run dev
```

`npm run dev` levanta en paralelo:

| Proceso | URL | Que hace |
|---|---|---|
| API | `http://127.0.0.1:3001` | Lee `../data/nac.db` en modo read-only |
| Vite | `http://127.0.0.1:5173` | UI con proxy `/api` -> `127.0.0.1:3001` |

Abrir <http://127.0.0.1:5173>.

Tambien se pueden correr por separado con `npm run dev:api` y `npm run dev:web`.

## Build

```bash
npm run build
```

Corre `tsc --noEmit` y `vite build` (salida en `dist/`, ignorada por Git). No se publica.

## Endpoints (GET, JSON)

| Ruta | Contenido |
|---|---|
| `/api/health` | Estado, ruta de la base, conteos y migraciones aplicadas |
| `/api/overview?date=YYYY-MM-DD` | KPIs del dia, reservas, estado de PCs y proximas 5 |
| `/api/reservations?date=YYYY-MM-DD` | Reservas de la fecha con organizador, jugadores y boxes |
| `/api/boxes?date=YYYY-MM-DD` | 12 boxes (A1-A6, B1-B6) con estado libre/ocupada/mantenimiento |
| `/api/games` | Juegos, plataformas, formatos y tarifas |
| `/api/profiles` | Perfiles con rol y flag demo (incluye PII: es local) |
| `/api/settings` | `site_settings` (horarios, duracion de turno, `transfer_alias`) |
| `/api/content?includeDemo=1` | Catalogo + tarifas + top 5 favoritos + settings + contacto del sitio |
| `/api/closures?month=YYYY-MM` | Devengado del mes, conteos y detalle diario |
| `/api/closures?from=YYYY-MM-DD&to=YYYY-MM-DD` | Devengado de un rango o de un dia puntual |

Sin `date` se usa la fecha local de hoy. La API rechaza metodos que no sean GET y valida el
formato de fecha/mes. El devengado es la suma de `reservations.total_price_ars` de reservas no
canceladas; no implica cobro efectivo ni cierre de caja.

`includeDemo` en `/api/content` controla si el top 5 de favoritos incluye perfiles demo. Por
defecto se excluyen (`is_demo = 0`); la UI local pide `includeDemo=1` porque la base de desarrollo
es 100% demo y lo indica en pantalla.

## Pantallas

Orden del menu: Dashboard, Reservas, PCs, Juegos, Contenido web, Usuarios, Cierres.

- **Dashboard:** proximas reservas (estado, organizador y jugadores) y ocupacion de PCs.
- **Reservas:** bandeja diaria con modal de detalle de solo lectura y botones deshabilitados para
  la proxima tanda de escritura.
- **PCs:** estado de los 12 boxes por fecha.
- **Juegos:** catalogo plataforma primero (elegis una plataforma y ves sus juegos).
- **Contenido web:** tarjetas de juegos, tarifas, top 5 favoritos, contacto base (direccion,
  horario, Instagram, WhatsApp, mapa), catalogo de campos opcionales, alias de transferencia y
  preview del mensaje de reserva.
- **Usuarios:** perfiles registrados y demo.
- **Cierres:** devengado diario y mensual con detalle por dia y placeholder de gastos/inversion.

## Limites

- Sin escrituras, sin autenticacion, sin edicion de contenido (F2+).
- No modificar `app/`, `lib/`, `db/` ni `scripts/` desde este shell.
- Herramienta de desarrollo local: no exponer en red ni desplegar.