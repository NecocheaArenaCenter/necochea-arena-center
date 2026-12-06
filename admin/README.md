# NAC Admin (local, lecturas + escrituras)

Panel de administración **local** para Necochea Arena Center. Es una app separada del sitio
público Next.js: no comparte código ni se despliega, pero en **Option A** sí comparte la base
SQLite con el sitio.

- **Frontend:** Vite + React + TypeScript (`src/`), estilos propios en `src/styles.css`.
- **API:** Node puro en `server.mjs` con `node:sqlite` (`DatabaseSync`, lectura/escritura).
- **Base:** `../data/nac.db` (SQLite local, con las migraciones aplicadas y fixtures demo).

- **Option A:** el sitio Next y este admin corren en la misma PC contra `../data/nac.db`. Las
  escrituras del admin son escrituras reales que el calendario público lee al instante.
- **Solo 127.0.0.1:** no hay login; el servidor escucha únicamente en loopback. **No exponer el
  admin en la red ni en Internet.**
- **No afecta a Vercel:** es una carpeta anidada con su propio `package.json`; el build del sitio
  público sigue siendo el Next de la raíz. Turso/Vercel quedan fuera de esta operación local.

## Option A: una sola PC, una sola base

- La API abre la SQLite en modo lectura/escritura con `PRAGMA journal_mode=WAL`,
  `PRAGMA busy_timeout=5000` y `PRAGMA foreign_keys=ON` (mismo criterio que el driver F1).
- Cada escritura usa `BEGIN IMMEDIATE`, mantiene la transacción corta y hace `COMMIT` antes de
  responder. Así el sitio Next ve el cambio de inmediato y se evita bloquear lecturas.
- El claim de `reservation_slots` (PK `date, box_id, slot_start`) es el último paso: un conflicto
  de PK aborta toda la reserva y devuelve `409`.
- **Backup:** antes de operar, copiá `data/nac.db` (con la app detenida) o usá
  `sqlite3 data/nac.db ".backup 'backup-nac.db'"`. WAL mantiene `-wal` y `-shm` al lado del archivo.

## Requisitos

- Node.js >= 22.13 (usa `node:sqlite`; probado con Node 26).
- La base local creada con `npm run db:setup` en la raíz del repo.

## Cómo correr

```bash
cd admin
npm install
npm run dev
```

| Proceso | URL | Qué hace |
|---|---|---|
| API | `http://127.0.0.1:3001` | Lee y escribe `../data/nac.db` |
| Vite | `http://127.0.0.1:5173` | UI con proxy `/api` -> `127.0.0.1:3001` |

Abrir <http://127.0.0.1:5173>. También se pueden correr por separado con `npm run dev:api` y
`npm run dev:web`.

## Build

```bash
npm run build
```

Corre `tsc --noEmit` y `vite build` (salida en `dist/`, ignorada por Git). No se publica.

## Endpoints GET

| Ruta | Contenido |
|---|---|
| `/api/health` | Estado, ruta de la base, WAL/busy_timeout, conteos y migraciones |
| `/api/overview?date=YYYY-MM-DD` | KPIs del día, reservas, estado de PCs y próximas 5 |
| `/api/reservations?date=YYYY-MM-DD` | Reservas de la fecha con organizador, jugadores y boxes |
| `/api/boxes?date=YYYY-MM-DD` | 12 boxes (A1-A6, B1-B6) con estado libre/ocupada/mantenimiento |
| `/api/boxes/:id/day?date=YYYY-MM-DD` | Detalle de una PC en la fecha: estado y reservas con organizador, jugadores, estado y pago |
| `/api/pcs?date=YYYY-MM-DD` | 12 boxes con estado, sesión actual, próximas reservas, agente (no configurado/offline) y controles deshabilitados. Solo lectura. |
| `/api/games` | Juegos, plataformas, formatos y tarifas |
| `/api/pricing` | Tarifas por cantidad de jugadores (`pricing_tiers`, solo lectura) |
| `/api/profiles` | Perfiles con rol, correo, favoritos, flag demo y `must_change_password` (incluye PII: es local) |
| `/api/settings` | `site_settings` (horarios, duración de turno, `transfer_alias`) |
| `/api/content?includeDemo=1` | Catálogo + tarifas + top 5 favoritos + settings + contacto |
| `/api/closures?month=YYYY-MM` | Devengado del mes, conteos y detalle diario |
| `/api/closures?from=YYYY-MM-DD&to=YYYY-MM-DD` | Devengado de un rango o de un día |

## Endpoints POST (escrituras locales)

| Ruta | Efecto |
|---|---|
| `POST /api/reservations` | Crea una reserva local (transacción única, slots al final) |
| `POST /api/reservations/:id/approve-payment` | Aprueba el pago y pasa a `reserved` |
| `POST /api/reservations/:id/complete` | Finaliza una reserva `reserved`/`occupied` |
| `POST /api/reservations/:id/status` | Cambia el estado validando las transiciones permitidas y deja un `reservation_events` de auditoría |
| `POST /api/users` | Crea un usuario real listo para login (rol `user`, sin correo) |
| `POST /api/users/:id/reset-password` | Genera una contraseña temporal de 10 caracteres, la devuelve una sola vez y marca `must_change_password` |

Las respuestas de escritura de reservas devuelven la reserva con la misma forma que
`GET /api/reservations` (incluye `players[]`, `boxes[]`, `end_date` y datos de confirmación).

### Crear reserva

```http
POST /api/reservations
Content-Type: application/json

{
  "date": "2026-12-20",
  "start_time": "18:00",
  "duration_hours": 2,
  "organizer_username": "ana",
  "player_usernames": ["ana", "jose", "luis"],
  "team_size": 3,
  "box_ids": ["A1", "A2", "A3"],
  "payment_approved": false,
  "notes": "Reserva tomada por teléfono"
}
```
`box_ids` es opcional: si falta, el servidor elige PCs libres. Si se envía, debe traer exactamente
una PC por jugador (el organizador siempre cuenta como jugador; si no aparece en
`player_usernames`, se agrega primero).

Reglas principales:

- `date` `YYYY-MM-DD`; `start_time` `HH:mm`; `duration_hours` entero 1-6 alineado a la grilla de
  `slot_duration_minutes`.
- El inicio debe caer dentro del horario de atención y en la grilla. Una reserva del mismo día no
  puede terminar después del cierre.
- Las reservas que cruzan medianoche se permiten desde el admin: se guarda `end_date` y se escriben
  slots en ambos días calendario.
- Jugadores: 1-6 en total, sin repetir; se aceptan perfiles registrados y demo.
- `team_size` es opcional: si se envía, debe ser un entero 1-6 y coincidir con la cantidad de
  jugadores resueltos (incluido el organizador). Si no coincide, la API responde `422` con
  `fields.team_size` y `fields.player_usernames`.
- Disponibilidad: se validan mantenimiento, reservas no canceladas y slots ya tomados, para todo el
  intervalo. Sin PCs libres suficientes o con una PC ocupada -> `409`.
- Precio: se busca `pricing_tiers.hourly_price_ars` por cantidad de jugadores, se guarda el snapshot
  y `total_price_ars = hourly_price_ars * duration_hours`.
- Estado inicial: `payment_approved ? "reserved" : "pending_payment"`; `payment_status`
  `approved|pending`; `visibility='public'`; `source='admin'`; con pago aprobado se completan
  `confirmed_by='admin-local'`, `confirmed_at`, `confirmation_source='admin_manual'`.
- Errores: `400` body/forma inválida con `fields`, `404` ruta/reserva inexistente, `409` conflicto
  de disponibilidad/slots, `422` validación semántica, `503` base ocupada.

### Aprobar pago

```http
POST /api/reservations/<id>/approve-payment
Content-Type: application/json

{ "proof_reference": "transferencia 1234" }
```

Idempotente: si el pago ya estaba aprobado devuelve la reserva sin cambios. Si estaba
`pending_payment`, la pasa a `reserved`, setea `payment_status='approved'`, `confirmed_by`,
`confirmed_at`, `confirmation_source` y `updated_at`. `proof_reference` es opcional.

### Finalizar

```http
POST /api/reservations/<id>/complete
```

Solo desde `reserved` o `occupied`; setea `status='completed'` y `updated_at`. Otro estado -> `422`.

### Cambiar estado (dashboard)

```http
POST /api/reservations/<id>/status
Content-Type: application/json

{ "status": "occupied" }
```

Transiciones permitidas: `pending_payment -> reserved | cancelled` (aprobar pago setea
`payment_status='approved'`, `confirmed_*`), `reserved -> occupied | completed | cancelled`,
`occupied -> completed | cancelled`. Cada cambio escribe `updated_at` y un evento en
`reservation_events`; una transición inválida devuelve `422`.


## Entorno de PCs (F18)

El entorno de las 12 PCs está **preparado a nivel de diseño y panel**, pero **todavía no hay PCs ni
agentes**. La pantalla **PCs** muestra los 12 boxes agrupados A/B con:

- estado de la agenda (libre, en uso, mantenimiento) y un chip de agente **No configurado/offline**;
- la sesión actual si una reserva de hoy está dentro de su franja;
- las próximas reservas de cada PC;
- los controles futuros (bloquear, iniciar/finalizar sesión, reiniciar, modo mantenimiento, recrear hijo,
  restablecer sistema, actualizar imagen) **deshabilitados** con la nota **"Requiere agente en la PC"**.
- **Piloto:** PC spare con **Windows 10 Pro**; agente **Go single binary** (tray con auto-start) en
  preparación, conexión outbound al admin en la LAN por el puerto **3100**. Todavía no hay comandos
  ni VHDX implementados.

`GET /api/pcs` es **de solo lectura**. No existe ningún endpoint de escritura hacia un agente, ni
llamadas a `DFC.EXE`/`uwfmgr`, ni cambios de hardware. El diseño completo, la decisión de restauración (VHDX con differencing elegido) y el checklist de compra están en
[`docs/design/pc-control.md`](../docs/design/pc-control.md).

Los 12 boxes actuales son de demostración hasta que lleguen las PCs reales; el piloto se hace
primero en **1 PC** y después se despliega en las 12.

## Tests / verificación

Los tests de escritura **nunca** deben correr contra `data/nac.db`. Usar una copia y apuntar la API
con `ADMIN_DB_PATH`:

```powershell
$tmp = Join-Path $env:TEMP "nac-admin-test"
New-Item -ItemType Directory -Force $tmp | Out-Null
Copy-Item data/nac.db $tmp
$env:ADMIN_DB_PATH = Join-Path $tmp "nac.db"
$env:ADMIN_API_PORT = 3999
node admin/server.mjs
```

Verificar: crear -> aparece en `GET /api/reservations`; aprobar -> `reserved/approved`; finalizar ->
`completed`; doble reserva de la misma PC/slot -> `409`; snapshot de precio correcto; reserva
nocturna con slots en ambos días. Al terminar, detener el server y borrar la copia.

## Pantallas

- **Reservas:** bandeja diaria con detalle, botón **"Se aprobó el pago"**, **"Finalizar"** y el
  modal **"+ Nueva reserva"** con **tamaño de equipo (1-6)**, celdas de autocompletado para el
  organizador y cada jugador (perfiles reales y demo, sin repetir), resumen de tarifa por hora y
  total estimado, fecha/hora/duración, PCs (automáticas u opcionales), pago aprobado y notas.
  Después de cada escritura se refresca la lista.
- **Usuarios:** alta con una sola contraseña; lista con correo, teléfono, favoritos y contraseña enmascarada.
  El badge **Admin** queda solo en la fila del dueño. **Resetear contraseña** genera una temporal
  que se muestra una única vez (copiar + aviso) y obliga al usuario a cambiarla al ingresar. Si un POST
  devuelve 404 porque el admin corriendo es viejo, el mensaje pide reiniciarlo.
- **PCs:** esqueleto de control (F18): 12 boxes, sesión actual, próximas reservas, agente no configurado y controles deshabilitados. **Dashboard / Juegos / Contenido web / Cierres:** sin cambios funcionales.

## Límites

- Sin autenticación: es una herramienta local. El bind es `127.0.0.1`; no exponerla.
- Hacer backup de la base antes de operar (Option A: es la base real del sitio en esta PC).
- No modificar `app/`, `lib/`, `db/` ni `scripts/` desde este shell.
- El admin no habla con Turso, Vercel ni MercadoPago; las escrituras son SQLite local.