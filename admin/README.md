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
| `/api/data-version` | Firma opaca para auto-refresh (`Cache-Control: no-store`): combina `PRAGMA data_version` con conteos y `MAX(created_at)` de `reservations`, `reservation_events`, `reservation_slots`, `profiles` y `welcome_tokens` |
| `/api/overview?date=YYYY-MM-DD` | KPIs del día, reservas, estado de PCs y próximas 5 |
| `/api/reservations?date=YYYY-MM-DD` | Reservas de la fecha con organizador, jugadores y boxes |
| `/api/boxes?date=YYYY-MM-DD` | 12 boxes (A1-A6, B1-B6) con estado libre/ocupada/mantenimiento |
| `/api/boxes/:id/day?date=YYYY-MM-DD` | Detalle de una PC en la fecha: estado y reservas con organizador, jugadores, estado y pago |
| `/api/pcs?date=YYYY-MM-DD` | 12 boxes con estado, sesión actual, próximas reservas y el bloque `pilot` (agente DarioPC: registrado/en línea, últimos comandos y controles). Los 12 boxes siguen siendo demo y de solo lectura. |
| `/api/games` | Juegos, plataformas, formatos y tarifas |
| `/api/pricing` | Tarifas por cantidad de jugadores (`pricing_tiers`, solo lectura) |
| `/api/profiles` | Perfiles con rol, correo, favoritos, flag demo y `must_change_password` (incluye PII: es local) |
| `/api/settings` | `site_settings` (horarios, duración de turno, `transfer_alias`) |
| `/api/content?includeDemo=1` | Catálogo + tarifas + top 5 favoritos + settings + contacto |
| `/api/closures?month=YYYY-MM` | Devengado del mes, conteos y detalle diario |
| `/api/closures?from=YYYY-MM-DD&to=YYYY-MM-DD` | Devengado de un rango o de un día |

## Auto-refresh (F35)

- `GET /api/data-version` es loopback-only, JSON y `Cache-Control: no-store`. Devuelve
  `{ "signature": "<hash>" }`; la firma cambia cuando otra conexión (el sitio Next) escribe una
  reserva, un alta, un slot o un evento, y también cuando escribe el propio admin. Si la lectura
  falla, el endpoint devuelve la última firma conocida o `500` si nunca la obtuvo.
- `admin/src/useDataVersion.ts` (`useDataVersion(paused?)`) consulta el endpoint cada 3000 ms solo
  con la pestaña visible, corta el polling mientras hay un modal o formulario abierto (`paused`),
  vuelve a consultar al cambiar la visibilidad o cerrar el modal, ignora errores y devuelve un
  `tick` incremental únicamente cuando la firma cambia.
- El `tick` se suma a las dependencias de `useApi` en `Dashboard.tsx` (KPIs, bienvenidas
  pendientes, próximas reservas, analítica), `Reservations.tsx` (lista de reservas) y `Users.tsx`
  (perfiles); `App.tsx` lo usa para el conteo de reservas del sidebar. Las recargas locales tras
  una escritura del admin y los modales abiertos se conservan sin cambios.

## Endpoints POST (escrituras locales)

| Ruta | Efecto |
|---|---|
| `POST /api/reservations` | Crea una reserva local (transacción única, slots al final) |
| `POST /api/reservations/:id/approve-payment` | Aprueba el pago y pasa a `reserved` |
| `POST /api/reservations/:id/complete` | Finaliza una reserva `reserved`/`occupied` |
| `POST /api/reservations/:id/status` | Cambia el estado validando las transiciones permitidas y deja un `reservation_events` de auditoría |
| `POST /api/users` | Crea un usuario real listo para login (rol `user`, con correo) |
| `POST /api/users/:id/reset-password` | Genera una contraseña temporal de 10 caracteres, la devuelve una sola vez y marca `must_change_password` |
| `POST /api/users/:id/delete` | Borra definitivamente un usuario real no admin sin reservas ni sesiones de juego; 404/409 sin borrado parcial y libera nick/correo |
| `POST /api/users/:id/phone` | Edita solo `profiles.phone` (normaliza `{ phone_area, phone_number }` o `{ phone }` a `+549...`); 400/404/409 demo, admin permitido, duplicados permitidos y `phone_verified_at` intacto |
| `POST /api/users/:id/identity` | Edita solo `profiles.username` y `profiles.full_name` (trim, nick en minúsculas `/^[a-z0-9_]{3,24}$/`, nombre 2-100); 400/404/409 demo o nick duplicado case-insensitive, admin permitido, sesiones y login por id conservados |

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

El entorno de las 12 PCs gaming está **preparado a nivel de diseño y panel**, pero **todavía no hay
12 PCs ni 12 agentes**. La pantalla **PCs** muestra los 12 boxes agrupados A/B con:

- estado de la agenda (libre, en uso, mantenimiento) y un chip de agente **No configurado/offline**;
- la sesión actual si una reserva de hoy está dentro de su franja;
- las próximas reservas de cada PC;
- los controles futuros (bloquear, iniciar/finalizar sesión, reiniciar, modo mantenimiento, recrear perfil,
  restablecer sistema, actualizar imagen) **deshabilitados** con la nota **"Requiere agente en la PC"**.
- **Piloto:** PC spare con **Windows 10 Pro**; agente **Go single binary** (tray con auto-start)
  **implementado en F19** (código, build y tests), conexión outbound al admin en la LAN por el
  puerto **3100**. La instalación del agente en DarioPC es el paso operativo pendiente; la restauración
  (reset con ACL/perfil o UWF/Deep Freeze) y el piloto de control de PCs quedan pendientes de las
  decisiones abiertas de [`docs/design/pc-control.md`](../docs/design/pc-control.md).

Los 12 boxes demo de `GET /api/pcs` siguen siendo **de solo lectura** (sin escrituras de reservas ni
cambios de hardware). Desde F19 la tarjeta **Pilot** sí puede enviar comandos a DarioPC, pero solo
cuando el agente está **en línea** (`pilot.controls.enabled`): estado, bloqueo/desbloqueo, aviso,
ping y reinicio. Sigue sin haber llamadas a `DFC.EXE`/`uwfmgr`. El diseño propuesto (VHDX descartado),
las decisiones abiertas y el checklist de compra están en
[`docs/design/pc-control.md`](../docs/design/pc-control.md).

Los 12 boxes actuales son de demostración hasta que lleguen las PCs reales; el piloto se hace
primero en **1 PC** y después se despliega en las 12.

## Agente piloto F19 / control LAN

El piloto ya tiene registro de agente y una cola de comandos persistente en SQLite. La API del
panel sigue siendo local: el admin escucha en `127.0.0.1:3001` (loopback) y **no** se expone a la
red. Para las PCs gaming se levanta un segundo listener, exclusivo del protocolo de agentes, en
`0.0.0.0:3100`.

| Variable | Default | Uso |
|---|---|---|
| `ADMIN_API_PORT` | `3001` | API local del panel (sin cambios) |
| `ADMIN_DB_PATH` | `../data/nac.db` | Base SQLite compartida (sin cambios) |
| `NAC_AGENT_HOST` | `0.0.0.0` | Bind del listener de agentes |
| `NAC_AGENT_PORT` | `3100` | Puerto del listener de agentes |

`npm run admin` (o `npm run dev:api` dentro de `admin/`) inicia **ambos** listeners. El de agentes
solo expone las rutas `/agent/*`; no da acceso a la API de administración.

La API loopback rechaza `Host` que no sean de loopback (`127.0.0.1`, `localhost`, `::1`) y exige
`Content-Type: application/json` en los POST (guardia CSRF/DNS-rebinding). El proxy de Vite
(`127.0.0.1:5173`) y la UI que envía JSON siguen funcionando sin cambios.

### Endpoints LAN para agentes

| Método | Ruta | Auth | Uso |
|---|---|---|---|
| `GET` | `/agent/health` | ninguna | Health check (`service: nac-agent-api`) |
| `POST` | `/agent/heartbeat` | `Bearer <token>` | Estado de la PC y entrega de comandos |
| `POST` | `/agent/commands/:id/ack` | `Bearer <token>` | Acuse `acked` o `failed` |

- El token es de 64 caracteres hexadecimales. La base guarda solo su hash SHA-256
  (`pc_agents.token_hash`), nunca el token en claro.
- El agente late cada **5 s**. `online` = último latido hace **≤ 15 s**.
- Ciclo de un comando: `pending -> sent -> acked | failed`. Cada heartbeat entrega hasta 10
  comandos y reintenta los `sent` sin acuse.
- Allowlist de comandos: `status`, `lock`, `unlock`, `warning` (payload exacto
  `{"text":"...","seconds":15}`, texto 1-200 y segundos 1-120), `reboot`, `ping`.
- Límites: timeout de acuse **15 s**, **3 intentos** máximo, TTL de **120 s** para comandos
  pendientes y 20 comandos en vuelo por PC. Sin acuse dentro de esos plazos quedan `failed`
  (`delivery_timeout` o `expired`).

### Endpoints locales del panel

| Método | Ruta | Uso |
|---|---|---|
| `GET` | `/api/agents` | Lista agentes (sin `token_hash`, con `online` y `pending_commands`) |
| `POST` | `/api/agents` | Registra una PC; `force: true` rota el token de una ya existente |
| `POST` | `/api/agents/:id/commands` | Encola un comando para la PC |
| `GET` | `/api/pcs` | 12 boxes demo (solo lectura) + bloque `pilot` de DarioPC |

El token se muestra **una sola vez** al registrar. Guardalo en `agent/config.json`; no se puede
recuperar desde la base.

### Registrar y conectar la PC piloto

En la PC de administración, desde la raíz del repo:

```powershell
npm run agent:register -- --id DarioPC --display-name "DarioPC" --ip 192.168.1.8
```

El comando imprime el token y un esqueleto de `agent/config.json`. Copialo a la PC piloto junto
con `nac-agent.exe` y seguí los pasos de instalación de [`agent/README.md`](../agent/README.md)
(compilar con Go, `install.ps1`, auto-start en `HKCU\...\Run`).

### Firewall

El listener es `0.0.0.0:3100`, así que el firewall de la PC de administración **debe** permitir
entrada TCP 3100 desde la LAN. En PowerShell (como administrador):

```powershell
New-NetFirewallRule -DisplayName "NAC Agent API 3100" -Direction Inbound -Protocol TCP -LocalPort 3100 -Action Allow -Profile Private -RemoteAddress 192.168.1.0/24
```

- **DarioPC no necesita ninguna regla de entrada:** el agente solo abre conexiones salientes.
- No abrir el 3100 a Internet. La LAN del local es la única red permitida.

### Tests

- `tests/f19.test.ts`: hashing/verificación del token, registro, heartbeats y límite de 15 s,
  cola/reintentos/timeouts, acuses y el listener HTTP con Bearer.
- `tests/f19-ui.test.ts`: cableado de la tarjeta Pilot en el panel.
- Comandos habituales: `npm test`, `npm run lint`, `npm run build`, `npm --prefix admin run build`;
  para el agente Go, `cd agent && go vet ./... && go test ./... && go build ...` (ver
  `agent/README.md`).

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
  devuelve 404 porque el admin corriendo es viejo, el mensaje pide reiniciarlo. **Borrar usuario**
  (F30) pide confirmación irreversible y llama a `POST /api/users/:id/delete`: solo aplica a perfiles
  reales no admin sin reservas como organizador/jugador ni `play_sessions`; un 409 explica el motivo
  y no borra nada. Al completar libera el nick y el correo para un nuevo registro. **Editar teléfono**
  (F34) aparece solo en el detalle (bloque Datos) y abre campos inline **Código de área** y **Número
  (sin 15)** con **Guardar** / **Cancelar**; llama a `POST /api/users/:id/phone`, muestra el error de
  `fields.phone` o **Teléfono actualizado.** y refresca detalle y lista para que vCard, copiar número y
  WhatsApp usen el teléfono nuevo. Los perfiles demo responden 409; el admin se puede editar y no hay
  restricción de duplicados. `phone_verified_at` no cambia.
  **Editar usuario y nombre** (F36) también vive solo en el detalle (fila Nombre del bloque Datos):
  campos inline **Usuario** y **Nombre completo**, **Guardar** / **Cancelar**, error inline de
  `fields.username` / `fields.full_name` y **Datos actualizados.** al guardar; llama a
  `POST /api/users/:id/identity` y refresca detalle y lista de Usuarios. Los perfiles demo responden 409;
  el admin se puede editar; el nick nuevo queda como identificador de login y las sesiones activas
  (indexadas por id de perfil) siguen vigentes.
- **PCs:** 12 boxes demo (solo lectura) con sesión actual y próximas reservas, más la tarjeta **Pilot** de DarioPC (registrado/en línea, últimos comandos y acciones) que envía comandos cuando el agente está online. **Dashboard / Juegos / Contenido web / Cierres:** sin cambios funcionales.

## WhatsApp y contactos (F33)

- **Pestaña nombrada:** los enlaces de WhatsApp para mensajes individuales (bienvenida,
  recuperación y mensajes de reserva) usan la pestaña nombrada `nac-whatsapp`
  (`src/whatsapp.ts`), no `_blank`. El primer clic abre esa pestaña y los siguientes reutilizan el
  mismo chat. Una pestaña de WhatsApp Web abierta a mano no tiene nombre y no puede adoptarse.
- **Enviar todos en un solo chat:** en el modal de mensajes de una reserva, **Enviar todos** abre
  el primer mensaje alcanzable (organizador y jugadores registrados; los invitados sin cuenta no
  reciben mensaje) y lo marca como enviado. El botón pasa a **Abrir siguiente (2/N)** y cada clic
  abre el siguiente mensaje en la misma pestaña, marcándolo como enviado; al terminar muestra
  **Todos abiertos ✓**. No hay timers abriendo pestañas: enviá en WhatsApp entre clics. Siguen
  disponibles **Copiar todos**, **Marcar todos como enviados** y el toggle **Enviado ✓** por
  mensaje.
- **Contacto vCard:** **Descargar contacto** (tooltip `.vcf`) y **Copiar número** aparecen en
  Bienvenidas pendientes (si la fila tiene teléfono) y en el detalle de usuario (si el perfil
  tiene teléfono). El archivo `contacto-<username>.vcf` se genera con `VERSION:3.0`, `FN` con
  nombre y `@usuario`, y `TEL` con el teléfono canónico. No se crea ninguna tabla: los perfiles
  son la lista de contactos.
- **Importación manual:** WhatsApp no puede crear contactos de la agenda desde un link. Importá
  el `.vcf` en la agenda del teléfono (o contactos del sistema) para que WhatsApp Web/Desktop
  muestre el nombre.
## Límites

- Sin autenticación: la API del panel sigue sin login y escucha solo en loopback
  (`127.0.0.1:3001`); no exponerla a la red. El listener separado de agentes (`0.0.0.0:3100`) es
  **solo LAN**, usa un token por PC y debe quedar acotado por firewall a `192.168.1.0/24`; nunca
  exponerlo a Internet.
- Hacer backup de la base antes de operar (Option A: es la base real del sitio en esta PC).
- No modificar `app/`, `lib/`, `db/` ni `scripts/` desde este shell.
- El admin no habla con Turso, Vercel ni MercadoPago; las escrituras son SQLite local.