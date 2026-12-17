---
last_updated: 2026-12-17
status: active
description: Diseño del programa de administración de NAC (F2): opciones de arquitectura, outbox, API, correo y módulos.
tags: [design, admin, api, outbox, correo, f2]
version: 1.8
doc_language: spanish
---

# Programa de administración NAC — Diseño (F2)

Este documento diseña el **programa de administración** de Necochea Arena Center y la superficie
HTTP que consume. Complementa —no reemplaza— el diseño de reservas
([reservations-backend.md](reservations-backend.md)) y el plan por fases
([plan-phases.md](../plan-phases.md)). El contrato de reservas, pagos, disponibilidad y visibilidad
ya está congelado allí; acá se define cómo se opera ese sistema desde la PC del local, cómo se
entregan los correos y qué falta decidir antes de implementar.

**Alcance.** Solo diseño. No modifica `app/`, `lib/`, `db/`, `scripts/`, migraciones ni el sitio.
Las tablas y los DDL son propuestas para discutir, no para aplicar.

## 1. Propósito y alcance

### 1.1 Qué hace el programa

- **Reservas:** ver la bandeja del día, confirmar transferencias, cancelar, hacer check-in
  (`occupied`), completar y crear reservas internas o que cruzan medianoche.
- **Cierre diario:** previsualizar la caja del día, contar efectivo/transferencias y cerrar. La
  conciliación completa con MercadoPago y extras es F3; F2 deja la superficie y el preview.
- **Estado de PCs:** consultar disponibilidad, cargar mantenimiento y forzar ocupación con nota.
- **Usuarios:** buscar por nick o correo, ver si el correo está confirmado, reenviar la verificación
  y consultar historial. No cambia roles en v1.
- **Plantillas y notificaciones no críticas:** consumir el outbox, renderizar plantillas, enviar,
  reintentar y revisar la cola de fallos.
- **Operación del local:** una sola aplicación en la PC de administración, con conexiones salientes
  HTTPS. Las 12 PCs de juego no hablan con la API ni con la base.

### 1.2 Qué no hace

- No es el sitio público ni reemplaza la landing, el catálogo o el calendario.
- No es un gateway de autenticación de usuarios: no emite ni valida cookies `nac_session`.
- **No envía correo crítico** (verificación, reset). Eso lo hace la app web, en el momento, con el
  proveedor transaccional. El programa admin no puede bloquear ni retrasar una verificación.
- No accede directo a Turso. No guarda `LIBSQL_URL` ni `LIBSQL_AUTH_TOKEN` en la LAN.
- No reimplementa disponibilidad: consume el servicio y la capa de lectura de F1 a través de la API.
- No implementa avatar, chat ni presencia: son módulos futuros (§9).
- No es un `/admin` dentro del Next.js app; el admin separado es el camino principal.

### 1.3 Relación con las fases

| Fase | Aporte |
|---|---|
| F1 | Servicio de dominio, claim atómico, pagos, capa de lectura y API base. |
| **F2** | Este diseño: API de administración, tokens/scopes, programa, outbox y correo. |
| F3 | Extras de mostrador y conciliación completa del cierre diario. |
| F5 | Auditoría de estados, backups, monitoreo y operación. |

F2 no puede empezar antes de que exista el claim atómico de F1. La API de F2 es un adaptador fino:
no duplica la lógica de disponibilidad ni la de precios.

### 1.4 Principios de diseño

1. **La PC inicia todas las conexiones.** No hay puertos abiertos, túneles ni IP pública en la LAN.
2. **El estado se lee de la API; los eventos son notificaciones.** El programa reconcilia reservas,
   pagos y cierres contra los endpoints de lectura, no contra el outbox.
3. **Outbox transaccional.** El evento se escribe en la misma transacción que el cambio de dominio.
4. **Crítico desde la web, no crítico desde el admin.** La verificación no depende de que la PC esté
   encendida.
5. **Privilegio mínimo.** Un token por función, scopes acotados y ninguna credencial de base en la PC.
6. **PII mínima.** El payload del evento lleva ids; los datos personales se resuelven por endpoint
   auditado y solo cuando la notificación los necesita.

### 1.5 Pantalla Usuarios (F26)

La pantalla Usuarios mantiene la lista escaneable y abre un detalle por fila con dos bloques bien
separados:

- **Datos:** usuario (con rol y demo), nombre, correo, teléfono, alta y el estado de la contraseña.
  Nunca se muestra el hash: solo un valor enmascarado, el chip `must_change_password` y las acciones
  existentes de reset y recuperación. Los perfiles demo, que no tienen cuenta, ocultan esas acciones.
- **Juegos:** **Jugados** (juego, cantidad de reservas distintas y último día jugado, con etiqueta
  `archivado` cuando `games.is_active = 0`) y **Favoritos** (chips, solo lectura en esta iteración).

`GET /api/profiles` devuelve `games_played` y `favorite_games` además del `favorites: string[]`
histórico, de modo que el detalle se arma sin llamadas adicionales por usuario.

**Borrar usuario (F30).** La celda de acciones de cada fila ofrece **Borrar usuario** junto a
**Ver detalle**, habilitado solo para perfiles reales no admin. Los perfiles admin o demo muestran
el botón deshabilitado con una explicación en el `title`. Al hacer clic se abre un modal de
confirmación con el nick y la advertencia `Se eliminarán la cuenta, sesiones, tokens y favoritos.
No se puede deshacer.` (`Cancelar` / `Borrar usuario`). Al confirmar se llama a
`POST /api/users/:id/delete`; si responde 200 se refresca la lista, se cierra el detalle si estaba
abierto y se muestra `Usuario borrado`. Ante 404/409/error se muestra el mensaje sin refrescar la
lista.

`POST /api/users/:id/delete` sigue el patrón de las acciones administrativas (loopback, JSON) y
corre dentro de `withWriteTransaction` (`BEGIN IMMEDIATE`) con `PRAGMA foreign_keys = ON`:

- `404` si el perfil no existe.
- `409` con mensaje en español si el perfil es `admin`, si es demo (`is_demo = 1`), si es
  organizador de alguna reserva (`reservations.organizer_profile_id`), si figura en
  `reservation_players.profile_id` o si tiene filas en `play_sessions.profile_id`. Todas las
  validaciones se hacen dentro de la misma transacción antes de borrar, así que no hay borrado
  parcial.
- En caso contrario borra explícitamente `auth_sessions`, `auth_accounts`,
  `email_verification_tokens`, `game_favorites`, `welcome_tokens`,
  `password_reset_tokens` (`account_id`) y la fila de `profiles`, y responde `200` con un JSON
  compacto (`id`, `username`, `deleted` y conteos `removed`) sin más PII. Al desaparecer el
  perfil se liberan `lower(username)` y `email`, por lo que el mismo nick y correo pueden
  registrarse de nuevo con el flujo existente de alta.
- `reservation_events.actor_profile_id` y `expenses.created_by` no tienen FK: los ids históricos
  se dejan intactos y no bloquean el borrado.

**Editar teléfono (F34).** La fila Teléfono del bloque Datos del detalle agrega **Editar teléfono**:
abre un formulario inline con **Código de área** y **Número (sin 15)** (precargados desde
`profiles.phone`), botones **Guardar** / **Cancelar**, error inline desde `fields.phone` y mensaje
**Teléfono actualizado.** al guardar. Solo existe en el detalle (no en las filas de la lista).
`POST /api/users/:id/phone` acepta `{ phone_area, phone_number }` (o `{ phone }`) y normaliza a
`+549...`; responde `{ id, username, phone, phone_display, phone_verified_at }`; la UI actualiza el
detalle y recarga la lista para que vCard, copiar número y WhatsApp usen el teléfono nuevo. Es
admin-only y de loopback, igual que el resto del panel.

**Editar usuario y nombre (F36).** La fila Nombre del bloque Datos del detalle agrega **Editar
usuario y nombre**: abre un formulario inline con **Usuario** y **Nombre completo**, botones
**Guardar** / **Cancelar**, error inline desde `fields.username` o `fields.full_name` y mensaje
**Datos actualizados.** al guardar. Solo existe en el detalle (no en las filas de la lista).
`POST /api/users/:id/identity` acepta `{ username, full_name }` (trim; username en minúsculas y
`/^[a-z0-9_]{3,24}$/`; `full_name` de 2 a 100 caracteres) y responde `{ id, username, full_name }`;
la UI actualiza el detalle y recarga la lista de Usuarios. Es admin-only y de loopback, igual que
el resto del panel.

## 2. Opciones de arquitectura

> **Decisión (2026-12-05): Opción A elegida.** El sitio público corre en la PC del local, contra la
> misma base SQLite que el admin, expuesto por Cloudflare Tunnel. La **Opción B** (Vercel + Turso)
> queda como **fallback/rollback**; la **Opción C** (híbrida) queda **rechazada**. Razón: la PC está
> pensada para estar encendida, el admin y el sitio comparten la misma base local y el modelo es
> local-first. El costo aceptado es el punto único de falla y la operación (UPS, backups, monitoreo).

### 2.1 Opción A — PC admin como servidor (todo local) — ELEGIDA

**Estado:** elegida el **2026-12-05**. Es la arquitectura primaria de este documento.

La PC del local corre el Next.js app + SQLite + el programa admin + el emisor de correo. El sitio
público se publica con **Cloudflare Tunnel** (TLS) y las 12 PCs usan la LAN.

**Requisitos:**

- UPS y apagado ordenado.
- Backup nocturno (`sqlite3 .backup` o `VACUUM INTO`) + copia fuera del local.
- Monitoreo/alertas: sitio caído, disco lleno, backup fallido.
- Seguridad del túnel: Cloudflare Access/WAF si hace falta, sin puertos abiertos, TLS obligatorio.
- Correo saliente por **API de un proveedor transaccional** desde la PC. No conviene SMTP directo
  desde una IP residencial: PTR, blocklists y entregabilidad.
- Admin atado a `127.0.0.1`; no se publica por el túnel.

**Consecuencias:**

- Un solo punto de falla: energía, internet, disco o Windows.
- Si la PC está apagada, el sitio está caído. No hay "cola esperando": **no hay altas mientras está
  apagada**, así que no existe el problema de un correo demorado 8 horas.
- Modelo mental simple y sin dependencia de nube.
- SQLite local con `BEGIN IMMEDIATE` serializa escritores; alcanza para decenas de reservas/día.
- El costo es operativo (UPS, backups, monitoreo), no de suscripciones.

**Por qué se eligió:** la PC ya está pensada para estar encendida; el admin y el sitio comparten la
misma base y no hay que sincronizar dos almacenes; el sitio no depende de Vercel/Turso para operar;
y el negocio acepta que la disponibilidad quede atada a la PC y a su internet.

```mermaid
flowchart LR
  subgraph LAN["LAN del local"]
    direction TB
    PC["PC del local<br/>Next.js + SQLite<br/>admin 127.0.0.1"]
    PCS["12 PCs de juego"]
  end

  CF["Cloudflare edge<br/>Tunnel + Universal SSL"]
  PEOPLE["Usuarios<br/>navegador"]
  MAIL["Proveedor de correo<br/>Resend o Brevo"]

  PEOPLE -->|HTTPS| CF
  PC <-->|túnel| CF
  PC -->|API del proveedor| MAIL
  MAIL -->|correo| PEOPLE
  PCS -.->|LAN, sin admin| PC
```

`cloudflared` abre la conexión **desde la PC hacia el edge**: no se expone un puerto entrante en la
LAN. El sitio sigue siendo público, con la PC como origen.

### 2.2 Opción B — Gestionado (fallback/rollback)

**Estado:** **fallback/rollback**. No es la arquitectura primaria. Se conserva para volver
temporalmente si la PC falla o durante el cutover.

Web en Vercel, base en Turso, API en la web, programa admin en la PC que **sale** a buscar eventos,
correo crítico desde la nube y no crítico desde la PC.

**Requisitos:**

- Cuenta Vercel + Turso + proveedor de correo.
- Plan de backups de Turso: el free **no** trae backups automáticos; verificar el plan contratado.
- Monitoreo de la API y del worker de la PC.
- Token del admin y API key del correo en la PC, cifrados y revocables.

**Consecuencias:**

- El sitio sigue arriba si la PC está apagada; solo se pausan tareas admin y notificaciones no
  críticas.
- TLS y deploy gestionados; menos operación de servidor.
- Dependencia de proveedores y de la red del local para operar.
- Costo de suscripción + transferencia; el free de Turso tiene límites.

**Límite del fallback:** tras el cutover, Turso queda congelado/read-only. Volver a B pierde los
datos posteriores al cutover o exige restaurar un backup de la PC en Turso. B sirve para un rollback
corto, no para operar en paralelo.

### 2.3 Opción C — Híbrido (rechazada)

**Estado:** rechazada el **2026-12-05**.

Web en la nube + base/emisor en la PC. La app de Vercel necesita llegar a la base local por túnel.

**Por qué se rechazó:**

- La disponibilidad se parte: Vercel está arriba pero la base no; el sitio falla igual.
- Túnel + IP dinámica + latencia + nueva superficie de ataque.
- El emisor de correo en la PC separa secretos y logs de la web; depurar un envío cruza dos mundos.
- No da ninguna ventaja sobre A o B: si la base debe ser local, A es más simple; si el sitio debe
  estar arriba, B es más simple.
- Peores modos de falla: timeouts de Vercel contra el túnel, reconexión y doble health check.

```mermaid
flowchart LR
  PEOPLE["Usuarios"] --> WEB["Web en Vercel"]
  WEB -->|túnel| PC["PC local<br/>SQLite + emisor"]
  WEB -.->|si el túnel cae: 503| PEOPLE
```

### 2.4 Comparación

| Criterio | A — Todo local | B — Gestionado | C — Híbrido |
|---|---|---|---|
| Estado | **Elegida** | Fallback/rollback | Rechazada |
| Costo | Hardware/UPS/backup + luz | Suscripciones Vercel/Turso/correo | Suma de ambos |
| Uptime del sitio | Atado a la PC | Alto (gestionado) | Peor: web + túnel + PC |
| Carga operativa | Alta: backups, UPS, monitoreo, Windows | Media: deploy, DB, backups, tokens | Alta + complejidad de túnel |
| Seguridad | Túnel bien configurado; superficie local | Gestionada; tokens en la PC | Túnel + secretos repartidos |
| Correo crítico | Desde la PC (si está encendida) | Desde la nube | Desde la PC |
| Complejidad mental | Baja | Media | Alta |
| Dependencia de proveedor | Baja | Media/alta | Media/alta |

### 2.5 Decisión y criterios

- **Decisión:** Opción A.
- **Fecha:** 2026-12-05.
- **Alternativas:** B queda como fallback/rollback; C queda rechazada.
- **Criterios que pesaron:** PC pensada para estar siempre encendida; una sola base para admin y
  sitio; local-first y sin sincronización; se acepta que la disponibilidad dependa de la PC y de su
  internet; la operación (UPS, backups, monitoreo) es asumible.
- **Reversión:** si la PC no puede sostener energía/internet/uptime o la operación se vuelve
  inmanejable, se reabre B. C sigue rechazada porque no resuelve disponibilidad y agrega túnel +
  secretos repartidos.
- **Implementación:** el runbook está en [ops/pc-hosting.md](../ops/pc-hosting.md).

## 3. Topología de la Opción A (elegida)

La Opción A es la topología primaria. La Opción B queda como referencia de fallback en §3.4.

```mermaid
flowchart LR
  subgraph LAN["LAN del local"]
    direction TB
    PC["PC del local<br/>Next.js en 127.0.0.1:3000"]
    DB[("SQLite<br/>data/nac.db")]
    ADMIN["Admin local<br/>127.0.0.1"]
    PCS["12 PCs de juego"]
  end

  CF["Cloudflare edge<br/>Tunnel + Universal SSL"]
  PEOPLE["Usuarios<br/>navegador"]
  MAIL["Proveedor de correo<br/>Resend o Brevo"]

  PEOPLE -->|HTTPS| CF
  PC <-->|túnel| CF
  PC <--> DB
  ADMIN -->|loopback| PC
  PC -->|API del proveedor| MAIL
  MAIL -->|correo| PEOPLE
  PCS -.->|LAN, sin admin| PC
```

### 3.1 Componentes (A)

| Componente | Dónde vive | Rol | Acceso |
|---|---|---|---|
| App web | PC del local | Sitio, Server Actions, API `/api/v1`, correo crítico | `127.0.0.1:3000` + Cloudflare Tunnel |
| Base | PC del local | Dominio, tokens, outbox (`data/nac.db`, WAL) | App y admin local |
| Admin | PC del local | Operación y outbox | `127.0.0.1` only; nunca por el túnel |
| Cloudflare | Edge | DNS, TLS, túnel, WAF/rate limit | Público |
| 12 PCs | LAN | Jugar | Sin admin, sin base, sin tokens |
| Proveedor de correo | Nube | Entrega de correos | API key por emisor |

### 3.2 Dirección de las conexiones (A)

- `cloudflared` **sale** de la PC hacia Cloudflare; no hay puertos entrantes en la LAN.
- Next escucha en `127.0.0.1:3000`; solo `cloudflared` lo alcanza. Si la LAN necesita el sitio, se
  decide aparte (IP local + firewall), no abriendo el admin.
- El admin escucha en `127.0.0.1:<puerto>`; no se rutea por el túnel.
- Las 12 PCs no reciben `LIBSQL_AUTH_TOKEN`, ni el token del admin, ni la API key del correo.
- Si la PC se apaga, el sitio se cae. Es el costo aceptado de A; no hay failover automático.

### 3.3 Forma del programa (A)

El programa puede ser desktop (Tauri/Electron), una app web local (`localhost`) o un CLI. En A corre
en la misma PC que el sitio; la API puede ser loopback. La decisión de stack queda abierta (D10),
pero no cambia el contrato.

### 3.4 Opción B como fallback

Solo para rollback de corto plazo. La web vive en Vercel, la base en Turso y el admin, en la PC, sale a
buscar eventos; el correo crítico sale de la nube.

```mermaid
flowchart LR
  subgraph LAN["LAN del local"]
    ADMIN["PC admin<br/>programa admin"]
    PCS["12 PCs de juego"]
  end
  WEB["App web Next.js<br/>Vercel"]
  DB[("Turso / libSQL")]
  MAIL["Proveedor de correo"]
  PEOPLE["Usuarios"]

  PEOPLE -->|HTTPS| WEB
  WEB <-->|HTTPS / libSQL| DB
  WEB -->|API del proveedor| MAIL
  MAIL -->|correo| PEOPLE
  ADMIN -->|HTTPS saliente /api/v1| WEB
  ADMIN -->|API del proveedor| MAIL
  PCS -.->|sin acceso a API ni base| ADMIN
```

Si se vuelve a B, Turso debe restaurarse desde el último backup de la PC o aceptar la pérdida de
datos posteriores al cutover. El runbook de cutover y rollback está en
[ops/pc-hosting.md](../ops/pc-hosting.md).

## 4. Modelo de eventos (outbox)

### 4.1 Por qué un outbox

El patrón es **transactional outbox**: la fila de `outbox_events` se inserta en la misma
`transaction("write")` que crea o cambia la reserva, el pago o el cierre. Si la transacción revierte,
no hay evento; si commitea, el evento existe. Así no se pierden notificaciones ni se emiten eventos
de cambios que nunca ocurrieron.

El outbox desacopla tres cosas que tienen relojes distintos:

- La app web escribe el hecho de dominio y sigue.
- El programa admin reclama el evento cuando está encendido.
- El proveedor de correo entrega cuando puede.

La entrega es **at-least-once**. El programa debe ser idempotente: si reclama dos veces el mismo
evento, no debe mandar dos correos si el proveedor permite deduplicar; si no, acepta el duplicado
como costo de la simplicidad. La idempotencia fuerte se apoya en `idempotency_key`.

En la Opción A el outbox no cruza máquinas: sigue sirviendo como cola local de reintentos y
observabilidad, pero no hay un consumidor remoto.

### 4.2 DDL propuesto (no aplicar)

```sql
CREATE TABLE outbox_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN (
    'user.registered',
    'user.login',
    'reservation.created',
    'reservation.confirmed',
    'reservation.cancelled',
    'reservation.completed',
    'payment.recorded',
    'daily_close.requested',
    'maintenance.created'
  )),
  payload TEXT NOT NULL,              -- JSON serializado; la forma se valida en la app
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  available_at TEXT NOT NULL,         -- ISO-8601 UTC; no antes de
  idempotency_key TEXT NOT NULL UNIQUE,
  claimed_by TEXT,                    -- identificador del worker/instalación
  claim_token TEXT,                   -- token efímero del lease
  claimed_at TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT
);

CREATE INDEX outbox_events_claim_idx
  ON outbox_events (status, available_at, created_at);

CREATE INDEX outbox_events_type_idx
  ON outbox_events (type, created_at);
```

| Campo | Para qué |
|---|---|
| `type` | Discriminador del catálogo (§4.4). |
| `payload` | Datos mínimos para renderizar; no es la fuente de verdad. |
| `status` | `pending` -> `processing` -> `done` o `failed` (dead-letter). |
| `attempts` | Se incrementa al reclamar; corta los bucles de crash. |
| `last_error` | Último error legible; se muestra en la consola admin. |
| `available_at` | Backoff y programación diferida (`welcome_extra` a 24 h). |
| `idempotency_key` | Evita duplicados por reintento o replay. |
| `claimed_by` / `claim_token` | Quién tomó el evento y con qué lease. |
| `lease_expires_at` | Si el worker muere, el evento vuelve a `pending`. |
| `processed_at` | Cierre terminal (`done` o `failed`). |

No se agrega `CHECK (json_valid(payload))` para no depender de la extensión JSON1 en todos los
drivers; la validación de forma vive en la app y en los tests.

### 4.3 Reclamo, idempotencia y reintentos

**Reclamo por lote.** El programa llama `GET /api/v1/events?limit=10&leaseSeconds=120`. El servidor
hace, en una sola sentencia atómica:

```sql
-- 1) Recuperar leases vencidos (barrido perezoso)
UPDATE outbox_events
SET status = 'pending', claimed_by = NULL, claim_token = NULL,
    lease_expires_at = NULL
WHERE status = 'processing' AND lease_expires_at < :now;

-- 2) Reclamar el lote
UPDATE outbox_events
SET status = 'processing',
    attempts = attempts + 1,
    claimed_by = :worker,
    claim_token = :claim_token,
    claimed_at = :now,
    lease_expires_at = :lease_until
WHERE id IN (
  SELECT id FROM outbox_events
  WHERE status = 'pending' AND available_at <= :now
  ORDER BY created_at
  LIMIT :limit
)
AND status = 'pending'
RETURNING id, type, payload, attempts, idempotency_key;
```

La subconsulta y el `UPDATE` son una sola sentencia: en SQLite/libSQL el escritor se serializa y dos
workers no pueden reclamar la misma fila. El `AND status = 'pending'` exterior es la segunda
verificación por si otra instancia ganó la carrera.

**Ack.** `POST /api/v1/events/{id}/ack` con `{ claimToken, result: 'done' | 'failed', error? }`.
El servidor exige `id`, `status = 'processing'` y `claim_token` coincidente:

```sql
-- done
UPDATE outbox_events
SET status = 'done', processed_at = :now, last_error = NULL
WHERE id = :id AND status = 'processing' AND claim_token = :claim_token;
```

Si el ack llega tarde (lease vencido y otro worker ya tomó el evento), no afecta filas y devuelve
`409 claim_expired`. El cliente vuelve a leer; no reintenta a ciegas.

**Reintento con backoff.** Ante `failed`, el servidor calcula el próximo `available_at`:

| Intento fallido | Espera antes del próximo |
|---|---|
| 1 | 1 minuto |
| 2 | 5 minutos |
| 3 | 15 minutos |
| 4 | 1 hora |
| 5 | 6 horas |
| 6 | `status = 'failed'` (dead-letter) |

El ack fallido actualiza `status = 'pending'`, `available_at = :next_at`, `last_error = :error` y
limpia el lease mientras `attempts < 5`; al llegar a 5 deja `failed` y `processed_at`. Un reintento
manual (`POST /events/{id}/retry`, scope `events:ack`) pasa un `failed` a `pending`, resetea
`attempts` a 0 y deja una nota en `last_error` para auditoría.

**Idempotencia.** `idempotency_key` se elige por hecho de dominio:

- `user.registered:<profile_id>`
- `reservation.created:<reservation_id>`
- `reservation.confirmed:<reservation_id>`
- `reservation.cancelled:<reservation_id>`
- `payment.recorded:<payment_id>`
- `daily_close.requested:<business_date>`
- `maintenance.created:<maintenance_id>`

El `UNIQUE` impide duplicar el evento si la app reintenta la transacción o si un replay vuelve a
insertar. La clave no reemplaza el idempotency key del proveedor de correo: si el proveedor lo
soporta, el worker lo pasa; si no, el duplicado es posible y aceptable en no crítico (**por
validar** por proveedor).

**Lease y crash.** El worker que reclama y muere deja `processing` hasta que vence el lease; el
siguiente reclamo lo devuelve a `pending` e incrementa `attempts`. Por eso `attempts` se incrementa
al reclamar, no al fallar: un crash también cuenta como intento y evita un bucle infinito.

### 4.4 Catálogo de eventos

Todos son **no críticos**. El correo crítico de verificación no pasa por acá.

| Tipo | Cuándo se emite | Payload mínimo | Consumidor |
|---|---|---|---|
| `user.registered` | Después del commit del registro | `profileId`, `username` | Bienvenida extendida (opcional, diferida). |
| `user.login` | Futuro: login exitoso | `profileId`, `at` | Aviso de login (decisión abierta). |
| `reservation.created` | En la transacción de creación | `reservationId`, `date`, `startTime`, `status`, `paymentMethod` | Aviso al admin si es transferencia pendiente. |
| `reservation.confirmed` | Al confirmar pago/transferencia | `reservationId`, `confirmedBy` | Resumen al organizador. |
| `reservation.cancelled` | Al cancelar | `reservationId`, `reason` | Aviso a jugadores. |
| `reservation.completed` | Al completar | `reservationId` | Resumen/cierre. |
| `payment.recorded` | Al insertar un pago | `reservationId`, `paymentId`, `method`, `grossArs` | Aviso al admin y cierre. |
| `daily_close.requested` | Recordatorio o pedido manual | `businessDate` | Recordatorio de cierre. |
| `maintenance.created` | Al crear mantenimiento | `maintenanceId`, `date`, `boxIds` | Aviso a reservas afectadas. |

Regla: el payload lleva **ids y datos de renderizado mínimos**, no el directorio de usuarios ni el
detalle completo de la reserva. La plantilla resuelve nick/correo con `GET /users/{id}` cuando hace
falta. Así el outbox no se convierte en una copia de PII.

### 4.5 Por qué la API no debe leer la tabla `users` directamente

La tentación es que el programa admin consulte `profiles`/`auth_accounts` para detectar altas
nuevas. No conviene:

1. **Credenciales en la LAN.** Habría que poner `LIBSQL_AUTH_TOKEN` en la PC; el robo de esa máquina
   compromete toda la base, no solo las notificaciones.
2. **Sin scopes ni auditoría.** Una consulta SQL directa no pasa por `api_tokens`, no respeta
   `users:read`, no deja `last_used_at` ni actor.
3. **Sin estado de entrega.** "Leer usuarios nuevos" no dice a quién ya se le avisó, qué falló ni
   cuántas veces; el outbox sí.
4. **Acoplamiento al esquema.** Cualquier migración de `profiles` rompe la PC. La API es el contrato
   estable.
5. **Duplicados y carreras.** Filtrar por `created_at` depende de relojes y de una ventana; un
   reinicio o un rango mal calculado pierde o repite filas.
6. **PII masiva.** Un `SELECT *` de perfiles en la PC es exactamente la fuga C2 que el diseño de
   reservas quiere evitar.

El outbox es la frontera: la web decide **qué** pasó; el admin decide **cómo** notificarlo.

### 4.6 Retención

- `done`: 90 días y se purga con un job de la app web o un script operativo.
- `failed`: se conserva hasta que se resuelve o se descarta explícitamente; luego 1 año.
- `payload`: solo ids y datos mínimos; nunca contraseñas, tokens ni el texto completo de un correo.
- La purga no toca `reservations`, `payments` ni `reservation_status_events`.

### 4.7 Esquema propuesto y fase

| Tabla | Migración | Fase | Estado |
|---|---|---|---|
| `api_tokens` | `0004_api_tokens.sql` | F2 | Ya prevista por el plan. |
| `outbox_events` | Nueva migración de F2 (p. ej. `0011_outbox_events.sql`) | F2 | Propuesta de este documento. |

El número exacto se asigna al implementar. No se renumera `0004`; si se prefiere un solo bloque de
F2, puede ir como archivo separado con orden posterior.

## 5. API de administración

### 5.1 Autenticación

Se reutiliza el modelo de token de
[reservations-backend.md §5](reservations-backend.md):
token opaco de 32 bytes en base64url con prefijo `nac_live_`, guardado solo como `sha256`, con
`scopes`, `expires_at` y `revoked_at`. El token en claro se muestra una vez y nunca se loguea.

Reglas adicionales para F2:

- **Un token por función y por instalación.** El operador usa un token con scopes de reservas; el
  worker de notificaciones usa otro con `events:pull`/`events:ack` y `users:read`. No se usa un
  supertoken `admin` en la PC.
- **Sin cookies.** Los Route Handlers de `/api/v1` resuelven el actor solo por bearer; no leen
  `nac_session`. El helper `resolveApiActor(request)` valida hash, vencimiento, revocación y scope.
- **TLS obligatorio.** El token viaja en `Authorization: Bearer`; sin HTTPS no se acepta.
- **CORS.** Solo el origen configurado en `ADMIN_APP_ORIGIN` (o ninguno, si el cliente es desktop).
  Sin wildcard. Como no hay cookies, no hay CSRF de cookie.
- **Rotación y revocación.** `UPDATE api_tokens SET revoked_at = ...`; el chequeo es por request.
  Si se pierde la PC, se revoca ese token y se emite otro.

### 5.2 Scopes

| Scope | Permite |
|---|---|
| `availability:read` | `GET /availability` |
| `reservations:read` | Listar y ver reservas. |
| `reservations:write` | Crear reservas y cambiar estado. |
| `reservations:confirm` | Confirmar transferencias con evidencia best-effort. |
| `payments:write` | Registrar pagos, extras, ajustes y devoluciones. |
| `close:write` | Leer y cerrar caja. |
| `catalog:read` | Leer tiers, boxes y settings. |
| `users:read` | Buscar/leer el perfil mínimo para una notificación. |
| `events:pull` | Reclamar eventos pendientes del outbox. |
| `events:ack` | Confirmar, fallar o reintentar eventos. |
| `admin` | Todos los anteriores (desaconsejado en la PC). |

`reservations:read` implica `availability:read`. Un token sin el scope requerido devuelve `403`.
`users:read` no habilita un listado masivo: solo búsqueda acotada o lectura por id (§8.4).

### 5.3 Endpoints

Los de reservas, pagos y cierre ya están definidos en el diseño de reservas §5. F2 agrega los de
eventos y usuarios.

| Método | Ruta | Scope | Descripción |
|---|---|---|---|
| GET | `/api/v1/availability?date=` | `availability:read` | Disponibilidad por box/franja, sin PII. |
| GET | `/api/v1/reservations?from=&to=&status=` | `reservations:read` | Listado por rango. |
| POST | `/api/v1/reservations` | `reservations:write` | Crear reserva; admin puede `internal`/cruzar medianoche. |
| GET | `/api/v1/reservations/{id}` | `reservations:read` | Detalle. |
| PATCH | `/api/v1/reservations/{id}/status` | `reservations:write` | Transición validada. |
| POST | `/api/v1/reservations/{id}/confirm` | `reservations:confirm` | Confirmar transferencia. |
| POST | `/api/v1/reservations/{id}/payments` | `payments:write` | Registrar cobro de mostrador. |
| POST | `/api/v1/reservations/{id}/extras` | `payments:write` | Registrar extras/ajustes. |
| POST | `/api/v1/reservations/{id}/refunds` | `payments:write` | Registrar devolución. |
| GET | `/api/v1/daily-close?date=` | `close:write` | Previsualizar cierre. |
| POST | `/api/v1/daily-close` | `close:write` | Cerrar caja del día. |
| GET | `/api/v1/catalog` | `catalog:read` | Tiers, boxes y horarios. |
| **GET** | **`/api/v1/events?limit=&leaseSeconds=`** | **`events:pull`** | **NUEVO: reclamar lote de eventos.** |
| **POST** | **`/api/v1/events/{id}/ack`** | **`events:ack`** | **NUEVO: confirmar o fallar un evento.** |
| **POST** | **`/api/v1/events/{id}/retry`** | **`events:ack`** | **NUEVO: reintentar un dead-letter.** |
| **GET** | **`/api/v1/users/{id}`** | **`users:read`** | **NUEVO: perfil mínimo para notificar.** |
| **GET** | **`/api/v1/users?q=`** | **`users:read`** | **NUEVO: búsqueda acotada, máximo 20.** |

El webhook de MercadoPago queda fuera de esta superficie: lo autentica la firma, no un token.

### 5.4 Modelo pull de eventos

`GET /api/v1/events` devuelve un lote reclamado con lease:

```json
{
  "events": [
    {
      "id": "evt_...",
      "type": "reservation.created",
      "payload": { "reservationId": "res_...", "status": "pending_payment" },
      "attempts": 1,
      "idempotencyKey": "reservation.created:res_..."
    }
  ],
  "claimToken": "clm_...",
  "leaseExpiresAt": "2026-12-04T21:05:00.000Z"
}
```

`POST /events/{id}/ack`:

```json
{ "claimToken": "clm_...", "result": "done" }
```

o `{ "claimToken": "clm_...", "result": "failed", "error": "smtp_timeout" }`. El servidor calcula
el backoff; el cliente no decide `available_at`. Si el evento ya fue procesado por otro worker,
devuelve `409 claim_expired` y el cliente refresca.

**Reconciliación al arrancar.** El programa no reconstruye estado desde los eventos. Al abrir, llama
`GET /reservations?status=pending_payment`, `GET /daily-close?date=hoy` y `GET /availability` para
pintar la operación real. Los eventos solo disparan notificaciones; si se pierden, la operación no se
pierde.

### 5.5 Modelo de errores

Se reutiliza el formato de `reservations-backend.md` §5:

```json
{
  "error": {
    "code": "claim_expired",
    "message": "El lease venció; volvé a reclamar.",
    "details": {}
  },
  "request_id": "..."
}
```

Códigos: `unauthorized` (401), `forbidden` (403), `not_found` (404), `validation_error` (422),
`slot_conflict` (409), `invalid_transition` (409), `insufficient_boxes` (409), `claim_expired` (409),
`lease_conflict` (409), `rate_limited` (429), `internal_error` (500), `unavailable` (503).

### 5.6 Límites, auditoría y CORS

- Rate limit por token y por IP: 120 req/min general; 60/min para `events` pull; 120/min para ack.
  `429` con `Retry-After`. En v1 puede ser en memoria por instancia; con varias instancias hay que
  moverlo a base o a un servicio compartido (F5).
- Auditoría: `reservation_status_events` con `actor_type='api'` y `api_token_id`;
  `payments.recorded_via='api'`; `outbox_events.claimed_by` para saber qué worker tomó cada evento;
  `api_tokens.last_used_at` con throttle (60 s).
- Las lecturas de `users:read` se registran en el log de acceso de la API (sin PII en el log).
- CORS: solo `ADMIN_APP_ORIGIN`, sin wildcard. Sin cookies, no hay CSRF de cookie; el token exige TLS.

## 6. Correo

### 6.1 Corrección importante: TTL vs. demora

Un retraso **menor** que el TTL **no vence el token**. Si el TTL es de 24 h y el envío se demora 8 h,
el enlace sigue siendo válido: el token no expira por esperar 8 h. Por lo tanto, la expiración **no**
es el argumento contra un envío diferido.

El argumento real para enviar el correo crítico desde la web es otro:

1. **Identidad del remitente y entregabilidad.** Un proveedor transaccional con dominio autenticado
   (SPF/DKIM/DMARC) entrega distinto que Gmail o una cuenta personal: límites, reputación, "enviado
   vía", spam y falta de control. Ese es el problema real, no el TTL.
2. **Disponibilidad.** En la Opción A (primaria) la PC es el servidor: si está apagada, el sitio está
   caído y no hay altas. En la Opción B (fallback) el sitio sigue arriba si la PC está apagada, pero
   el admin no opera.
3. **Experiencia.** El usuario que se registra de noche quiere entrar a reservar, no esperar hasta la
   mañana. Si el negocio acepta la espera (público técnico, "el que quiere puede", puede recrear la
   cuenta o ir al local), el envío diferido es válido; no se descarta por el TTL.

Si se acepta la demora, un envío diferido sigue siendo **técnicamente válido dentro del TTL**. En la
Opción A (primaria) el emisor y el sitio son el mismo proceso; si la PC está apagada, no hay altas.
En la Opción B (fallback), la verificación no debe depender de que la PC esté encendida.

### 6.2 Split: crítico vs. no crítico

| Tipo | Quién lo envía | Cuándo | Transporte | Reintentos |
|---|---|---|---|---|
| **Crítico** | App web | Inmediato, tras el commit | API del proveedor | Proveedor + reenvío |
| **No crítico** | Programa admin (B) o mismo proceso (A) | Cuando hay worker/PC | Outbox + proveedor | Backoff + dead-letter |

El **lado admin** (el programa y su API local) es dueño de las plantillas no críticas, el registro de envíos y los reintentos; la web solo encola el evento. No hay forma de que el lado admin bloquee una verificación.

**Críticos:**

- Bienvenida + verificación combinada (registro).
- Reset de contraseña (futuro).
- Cambio de correo (futuro).
- Aviso de seguridad por login nuevo (futuro, opcional).

**No críticos:**

- Bienvenida extendida (tips, horarios, comunidad). Opcional y diferida 24 h para no duplicar el
  correo de bienvenida.
- Recordatorio de reserva (24 h antes).
- Aviso al admin por transferencia pendiente.
- Recordatorio de cierre diario.
- Aviso de mantenimiento a reservas afectadas.
- Aviso de login (futuro; ver D1).

En la Opción A el programa admin y el sitio conviven en la misma PC y base: el "no crítico" puede usar un
outbox local o un envío directo con reintentos. En la Opción B el outbox es el canal entre la web y
la PC.

### 6.3 Correo combinado de bienvenida + verificación

**Asunto:** `Bienvenido a Necochea Arena Center: confirmá tu cuenta`

```text
Hola {nick}:

Gracias por sumarte a la comunidad de Necochea Arena Center. Ya podés reservar tu PC.

Para activar tu cuenta y quedar con la sesión iniciada, hacé clic acá:
{link}

El enlace vence en {expiryHours} horas y se puede usar una sola vez.
Si no creaste esta cuenta, ignorá este correo.

Nos vemos en el local.
```

Placeholders: `{nick}`, `{link}`, `{expiryHours}`, `{siteName}` (opcional). El enlace se arma como
`${NEXT_PUBLIC_SITE_URL}/auth/welcome?token=...`. El GET de `/auth/welcome` solo muestra una página
de confirmación (`robots: noindex`) con el botón **Activar mi cuenta** y no consume el token, no
crea sesión ni modifica la base; el formulario envía una Server Action que consume el token, marca
`email_verified_at` (y `phone_verified_at` en la bienvenida asistida) y crea la sesión. En
producción el flujo de bienvenida por WhatsApp usa el mismo enlace; `/auth/callback?token=...` queda
como compatibilidad y redirige a `/auth/welcome` sin consumir. Es un **auto-login**: el usuario no
vuelve a escribir la contraseña.

Reglas:

- Un solo correo en el registro. No se manda "bienvenida" y "verificación" por separado.
- El enlace es una credencial bearer: HTTPS, un solo uso, TTL de 24 h, sin logs de la URL completa,
  `Referrer-Policy: no-referrer` en el callback.
- Si el proveedor falla, el alta ya está commiteada: se ofrece reenvío, no se revierte la cuenta.
- El texto no incluye HTML controlado por el usuario; se escapa todo lo que venga de `profiles`.

### 6.4 Plantillas y placeholders

| Plantilla | Emisor | Placeholders |
|---|---|---|
| `welcome_verify` | Web (crítico) | `{nick}`, `{link}`, `{expiryHours}`, `{siteName}` |
| `password_reset` (futuro) | Web (crítico) | `{nick}`, `{link}`, `{expiryHours}` |
| `welcome_extra` | Admin / local | `{nick}`, `{siteName}`, `{schedule}` |
| `reservation_reminder` | Admin / local | `{nick}`, `{date}`, `{time}`, `{boxIds}` |
| `admin_alert` | Admin / local | `{reservationId}`, `{amount}`, `{method}` |
| `daily_close_reminder` | Admin / local | `{businessDate}`, `{pendingCount}` |
| `maintenance_notice` | Admin / local | `{date}`, `{startTime}`, `{endTime}`, `{boxIds}` |
| `login_notice` (futuro) | Admin / local | `{nick}`, `{at}`, `{device}` |

Reglas de renderizado:

- Escapar HTML; no interpolar HTML del usuario.
- Enlaces absolutos con `NEXT_PUBLIC_SITE_URL`.
- Fechas `dd/mm/yyyy` y horas `HH:mm` en `America/Argentina/Buenos_Aires`.
- Montos en ARS con separador de miles, sin decimales.
- Si un placeholder opcional falta, se elimina el segmento, no se imprime `{placeholder}`.

### 6.5 Proveedor

La elección ya está encaminada y no se re-litiga acá: **Resend** (free con dominio propio) o
**Brevo** (free sin dominio propio, remitente en dominio compartido). La diferencia práctica es el
dominio y la entregabilidad, no el precio inicial.

Variables por nombre, sin valores en el repo:

- `EMAIL_PROVIDER=resend|brevo`
- `EMAIL_CRITICAL_API_KEY` (solo Vercel)
- `EMAIL_BULK_API_KEY` (solo PC admin; permisos de envío, revocable)
- `EMAIL_FROM`, `EMAIL_REPLY_TO`

El correo crítico y el no crítico usan **claves separadas**: si se compromete la PC, no se
compromete el envío de verificaciones. El dominio necesita SPF, DKIM y DMARC antes de habilitar el
registro en producción. Si no hay dominio, Brevo permite empezar; migrar a dominio propio después.

### 6.6 Reintentos y rebotes

**Crítico:**

- Timeout corto del request (5-10 s) para no colgar el registro.
- El proveedor reintenta; la app no hace un bucle propio.
- Si falla, se loguea un evento estructurado (`critical_email_failed`) y la UI ofrece "reenviar".
  No se revierte el alta.
- Webhook de rebote del proveedor: futuro. En v1, el rebote se ve en el panel del proveedor y en el
  log; un rebote duro requiere corregir el correo (edición de perfil, fuera de v1).

**No crítico:**

- Backoff del outbox (§4.3); `failed` es dead-letter.
- Rebote duro: `failed` + aviso al admin. Rebote blando: reintento.
- Sin reintentos infinitos. Sin marketing masivo en v1; si se agrega, requiere opt-in y baja.

**Observabilidad:** panel del proveedor + log local del worker. Una tabla `email_deliveries` para
historial canónico queda como decisión abierta (D7); no es requisito de v1.

### 6.7 Secuencia de registro

```mermaid
sequenceDiagram
  autonumber
  actor U as Usuario
  participant W as App web Vercel
  participant DB as Turso
  participant P as Proveedor
  participant C as Callback auth
  participant S as Sesión

  U->>W: POST /registro
  W->>DB: INSERT profile + auth_account + token 24 h
  DB-->>W: commit
  W->>P: correo crítico (bienvenida + enlace)
  P-->>U: correo con enlace
  Note over W,U: si el proveedor falla, el alta sigue y se ofrece reenvío
  U->>C: clic en el enlace /auth/welcome?token=...
  C-->>U: confirmación (no consume)
  U->>C: enviar "Activar mi cuenta"
  C->>DB: consumir token y marcar email_verified_at
  C->>S: createSession (cookie HttpOnly)
  S-->>U: redirect /
  U->>W: reservar (ya logueado)
```

## 7. Flujo de registro end-to-end

### 7.1 Lo que ya existe

El flujo de token y sesión ya está implementado; lo que falta es la entrega del correo.

| Paso | Código actual |
|---|---|
| Validación y alta | `app/auth/actions.ts` -> `signUpAction` |
| Token de 24 h | `randomBytes(32)`, `sha256`, fila en `email_verification_tokens` |
| Consumo | `lib/auth/session.ts` -> `consumeEmailVerificationToken` |
| Confirmación | `app/auth/welcome/page.tsx` (GET sin consumo) y `app/auth/welcome/actions.ts` (Server Action) |
| Callback legado | `app/auth/callback/route.ts` (redirige a `/auth/welcome` sin consumir) |
| Sesión | `lib/auth/session.ts` -> `createSession` (cookie HttpOnly `nac_session`) |
| Login bloqueado sin verificar | `signInAction` exige `email_verified_at` no nulo |

Detalles verificados:

- `signUpAction` crea `profiles`, `auth_accounts` (`email_verified_at = NULL`) y el token en **una**
  transacción `write`.
- En desarrollo devuelve `confirmationUrl` con `?token=...`; en producción hoy **bloquea el registro**
  con un error explícito.
- `consumeEmailVerificationToken` borra el token, valida vencimiento y marca `email_verified_at`.
- El GET de `/auth/welcome` no consume ni muta la base; el botón **Activar mi cuenta** envía la
  Server Action que consume el token, llama `createSession` y redirige a `/` (o
  `/?cuenta=cambiar-password`); si falla, va a `/login?error=confirmation`. El viejo
  `/auth/callback?token=...` solo redirige a `/auth/welcome?token=...` sin consumir.
- `createSession` guarda solo el hash en `auth_sessions` y setea la cookie HttpOnly, `SameSite=Lax`,
  `Secure` en producción, 30 días.
- El calendario sigue siendo de prueba (`draftReservations`, "Confirmar reserva de prueba"); este
  flujo habilita el "después reservo" con sesión, no cambia el formulario por sí solo.

### 7.2 Lo que falta agregar

1. **Cliente de correo crítico** en `lib/email/` con timeout, API key y renderer de plantilla.
2. **Llamada después del commit** de `signUpAction`: si el proveedor falla, el alta ya existe; se
   devuelve éxito con opción de reenvío, no un rollback.
3. **Reenvío**: Server Action o `POST /api/auth/resend-verification`, con rate limit y respuesta
   genérica para no enumerar cuentas.
4. **Quitar el guard de producción** solo cuando estén el proveedor, el dominio y el arreglo C4.
5. **Logs estructurados** de envío/fallo, sin token ni URL completa.
6. **Política de rotación**: al reenviar, invalidar los tokens anteriores del perfil y emitir uno
   nuevo (la tabla permite varios; la app debe limitarlo).
7. **Opcional futuro**: `email_deliveries` para historial canónico (D7).

### 7.3 Paso a paso propuesto

1. El usuario completa `/registro`; `signUpAction` valida nick, nombre, teléfono, correo y contraseña.
2. En una transacción `write`: inserta `profiles`, `auth_accounts` y `email_verification_tokens`
   (hash, 24 h).
3. Commit. Si el commit falla, no hay correo ni cuenta.
4. Renderiza `welcome_verify` con el enlace absoluto y llama al proveedor con timeout corto.
5. Devuelve un mensaje genérico ("te enviamos un correo") y, si el envío falló, un botón de reenvío.
6. El usuario abre el enlace; `/auth/welcome` muestra la confirmación sin consumir el token. Al
   pulsar **Activar mi cuenta**, la Server Action consume el token, marca `email_verified_at` y crea la
   sesión. El legado `/auth/callback` solo redirige a `/auth/welcome`.
7. Redirige a `/` (o `/?cuenta=cambiar-password`); desde ahí puede reservar.
8. Si el enlace venció o ya se usó, `/login?error=confirmation` ofrece reenviar.

### 7.4 TTL y política de reenvío

- **TTL:** 24 h, igual que hoy. Un retraso menor al TTL no invalida el enlace.
- **Un token activo por perfil:** al reenviar, borrar los tokens previos de ese `profile_id` y emitir
  uno nuevo. La tabla admite varios; la app impone la regla.
- **Rate limit:** 1 reenvío/minuto y 5/día por correo e IP. Respuesta genérica siempre, para no
  revelar si el correo existe.
- **Rotación:** el enlace viejo deja de servir cuando se emite uno nuevo.
- **Vencido o usado:** error de confirmación + reenvío; no se reutiliza el token.
- **Seguridad del enlace:** HTTPS, un solo uso, sin logs de la URL completa,
  Referrer-Policy: no-referrer en el callback, sin scripts de terceros en esa página.

### 7.5 Hoy vs. falta

| Pieza | Hoy | Falta |
|---|---|---|
| Alta | `signUpAction` persiste perfil, cuenta y token. | Nada. |
| Envío | Enlace local solo en desarrollo. | Enviar por proveedor en producción. |
| Confirmación | `/auth/welcome` GET no consume; la Server Action consume el token y crea sesión. | Nada. |
| Reenvío | No existe. | Acción/endpoint con rate limit y rotación. |
| Producción | Bloqueada por `NODE_ENV !== 'development'`. | Habilitar con proveedor + dominio + C4. |
| Observabilidad | `console.error`. | Log estructurado de envío/fallo. |

## 8. Módulos del admin v1 (F2)

El programa v1 tiene cinco módulos. La lógica de reservas, precios y disponibilidad sigue en el
servicio de F1; el admin solo orquesta y presenta. El cierre completo con extras es F3; F2 entrega
la superficie y el preview. El módulo 8.6 (contenido/CMS) es una extensión **F2+**: se documenta acá
para no perder el hilo, pero no forma parte de v1.

### 8.1 Reservas

- **Responsabilidad:** bandeja del día, pendientes de transferencia, confirmar/cancelar, check-in
  (`occupied`), completar, crear reservas `internal` o que cruzan medianoche.
- **Eventos que consume:** `reservation.created`, `reservation.confirmed`, `reservation.cancelled`,
  `reservation.completed`, `payment.recorded`.
- **Datos que toca:** `reservations`, `reservation_players`, `reservation_boxes`,
  `reservation_slots`, `payments`, `reservation_status_events` (F5).
- **Brechas de esquema:** I3 (auditoría de estados, 0007); C2 (la lectura pública no debe exponer
  nicks, pero el admin sí los ve); C1 (el seed demo no debe aparecer como reserva real); I6 (orden
  por `(reservation_id, position)` para no cruzar jugador y box); C4 (resolver un nick no debe ser
  ambiguo entre demo y real).
- **APIs:** §5.3; la confirmación de transferencia usa `reservations:confirm` y evidencia
  best-effort.

**Regla operativa:** al abrir, reconcilia con `GET /reservations?status=pending_payment`; no confía
en que el evento llegó. Un evento perdido no debe ocultar una transferencia pendiente.

### 8.2 Cierre diario

- **Responsabilidad:** previsualizar el día, contar efectivo y transferencias, cerrar y guardar la
  diferencia. La conciliación completa con MercadoPago, extras y devoluciones es F3.
- **F2 vs. F3:** F2 deja `GET/POST /daily-close` y el preview; F3 agrega `reservation_extras`,
  `daily_closes`/`daily_close_lines` y la conciliación fina.
- **Eventos que consume:** `payment.recorded`, `daily_close.requested`.
- **Datos que toca:** `payments`, `refunds`, `daily_closes`, `daily_close_lines`.
- **Brechas de esquema:** C1 (demo contamina totales); I3 (quién cerró y cuándo); C2 (reportes con
  PII solo para admin); migración `0006_daily_close.sql` en F3.
- **APIs:** §5.3; el cierre es idempotente por `business_date` (`UNIQUE`).

### 8.3 Estado de PCs

- **Responsabilidad:** ver disponibilidad por franja, cargar mantenimiento, forzar ocupación con
  nota y liberar cuando corresponda.
- **Eventos que consume:** `maintenance.created`, `reservation.created`, `reservation.cancelled`.
- **Datos que toca:** `pc_boxes`, `box_maintenance`, `maintenance_boxes`, `reservation_slots`.
- **Brechas de esquema:** I5 (índices por `box_id` y `date`); I6 (orden por lado/número); C2 (sin
  nicks en la vista pública). El mantenimiento **no** está en `reservation_slots`: al crearlo hay que
  rechazar boxes con franjas en ese intervalo, y la creación de reservas revalida mantenimiento.
- **APIs:** `availability:read`, `catalog:read`, `reservations:write` para el forzado.

### 8.4 Usuarios

- **Responsabilidad:** buscar por nick o correo, ver `email_verified_at`, reenviar la verificación,
  ver historial de reservas. **No** cambia roles en v1.
- **Eventos que consume:** `user.registered`.
- **Datos que toca:** `profiles`, `auth_accounts`, `reservations`; el reenvío usa el flujo de §7.
- **Brechas de esquema:** C2 (PII mínima y sin listado masivo); C4 (unicidad global de username
  antes de habilitar registro real); I3 (auditar quién reenvió o consultó); I8 (no hay baja lógica).
- **APIs:** `GET /users/{id}` y `GET /users?q=` con máximo 20 resultados; sin exportación masiva.
  La búsqueda exige al menos 3 caracteres y queda auditada. El rol `admin` se asigna por SQL, nunca
  desde esta pantalla.

### 8.5 Plantillas y notificaciones

- **Responsabilidad:** monitorear el outbox, reintentar dead-letters, editar plantillas no críticas,
  ver el log local de envíos y programar diferidos (`welcome_extra` a 24 h).
- **Eventos que consume:** todos los del catálogo (§4.4).
- **Datos que toca:** `outbox_events` (status, attempts, last_error) y el log local del programa.
- **Brechas de esquema:** `outbox_events` es nueva; no hay historial canónico de entregas (D7);
  I3 para auditar reintentos manuales. Las plantillas no críticas viven en el programa admin; la
  crítica (`welcome_verify`) vive en la web y no se edita desde acá.
- **APIs:** `events:pull`, `events:ack`, `users:read`.

### 8.6 Contenido del sitio (CMS) — F2+ (no v1)

Esta sección describe una extensión **F2+**: que el admin pueda hacer cambios rápidos en el sitio
público sin un deploy. No es parte de v1 y no se implementa en F1. Se documenta acá porque reutiliza
la API, los tokens y el programa admin, pero agrega scopes, tablas de auditoría y una capa de tema.

**Objetivo:** que una persona del local pueda agregar un juego (con plataformas, formatos,
perspectivas y precio), editar horarios/contacto y cambiar colores del tema, con validación,
auditoría y rollback. El programa debe poder sumar o quitar módulos sin romper los demás.

#### 8.6.1 Alcance

| Área | Qué edita | Dónde | Notas |
|---|---|---|---|
| Catálogo | Juegos, plataformas, formatos, perspectivas, tarifas | `games`, `platforms`, `game_platforms`, `game_team_formats`, `game_perspectives`, `pricing_tiers` | CRUD con validación, orden y archivo. |
| Configuración | Horarios, duración de franja, contacto | `site_settings` (singleton) | Hoy no hay columnas de contacto; se proponen. |
| Tema | Colores del sitio | `site_theme` (nueva) | Tokens que se traducen a CSS variables. |
| Media | Imágenes de juegos | Object storage | `games.image_path` guarda URL/clave, no el binario. |
| Extensibilidad | Módulos del admin | Programa admin | Registro de módulos + flags; agregar/quitar sin tocar los demás. |

**No incluye:** reservas, pagos, usuarios, cierre ni notificaciones; esos tienen sus módulos. Tampoco
incluye editar el HTML de la landing: el contenido editorial libre queda fuera hasta definir
sanitización y moderación.

#### 8.6.2 Modelo

**Catálogo.** Se escriben las tablas existentes, sin duplicar el modelo:

- `games` (`id` slug estable, `title`, `tagline`, `genre`, `subgenre`, `average_match_duration`,
  `learning_curve`, `official_tournaments`, `access_note`, `image_path`, `is_active`,
  `is_featured`, `position`).
- `platforms` y `game_platforms` (N a N).
- `game_team_formats` y `game_perspectives` (`(game_id, position)` como PK).
- `pricing_tiers` (`player_count` 1-6, `hourly_price_ars`, `is_featured`).

Reglas de modelo:

- El `id` de un juego es **inmutable** una vez creado: `game_favorites` y `play_sessions` lo
  referencian. El título se puede editar; el slug no se regenera solo. Si se necesita cambiar la
  URL, se agrega una columna `slug` separada y se redirige la vieja.
- `position` se reordena en una transacción y se ordena por `(parent_id, position)`, no solo por
  `position` (I6/I10).
- Un juego no se borra si tiene historial (`play_sessions`) o favoritos: se **archiva** con
  `is_active = 0`. El borrado físico queda para entidades nunca usadas y con confirmación.
- Las tarifas se editan, pero **no** reescriben reservas: la reserva guarda snapshot de
  `hourly_price_ars` y `total_price_ars` (diseño de reservas §8). `pricing_tiers` no tiene
  `is_active`; retirar un tier sin borrar la fila requiere agregar el flag o dejar la fila y
  documentarlo.

**Configuración.** `site_settings` sigue siendo el singleton (`id = 1`). Se agregan, si no existen:
`contact_phone`, `contact_email`, `contact_whatsapp`, `address`, `instagram_url`, `updated_at`,
`updated_by_profile_id`. `transfer_alias` ya está previsto en 0003.

**Tema.** Propuesta de tabla singleton:

```sql
CREATE TABLE site_theme (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tokens TEXT NOT NULL,              -- JSON: { "background": "#...", "accent": "#..." }
  version INTEGER NOT NULL DEFAULT 1,
  published_at TEXT,
  updated_at TEXT NOT NULL,
  updated_by_profile_id TEXT REFERENCES profiles(id)
);
```

Los tokens permitidos se mapean a las CSS variables que ya usa el sitio en `app/globals.css`:
`--background`, `--foreground`, `--muted`, `--accent`, `--line` (`--foreground` y `--muted` son los
colores de texto). Se agrega `--accent-contrast` para el texto sobre `--accent` (hoy `::selection`
usa `#090b0b` fijo). El layout raíz (`app/layout.tsx`) debe inyectar los valores como estilo inline
en `<html>`; si la lectura falla o no hay tema publicado, usa los defaults de `:root`. El sitio
nunca debe quedar sin render por un tema inválido.

**Draft vs. published y preview.** Dos niveles, para no sobrediseñar:

- **Mínimo (recomendado para "cambios rápidos"):** escribir directo en las tablas live, con
  `is_active`/`published_at` como control de visibilidad. El preview se hace con un token firmado
  de corta vida (`?preview=<token>`) que solo el admin autenticado puede obtener; la ruta de preview
  no se indexa y no usa caché.
- **Completo (si hay varios editores o programación):** `content_revisions` con
  `entity`, `entity_id`, `payload` JSON, `status` (`draft | published`), `created_by`, `created_at`;
  un puntero `published_revision_id`. Publicar aplica la revisión en una transacción y revalida.
  Rollback = publicar una revisión anterior.

No se agrega un `status` a `games` en v1 del CMS: `is_active` ya existe y filtrar por un estado
nuevo obligaría a tocar todas las lecturas públicas. La revisión completa queda como decisión
(CMS-2).

**Auditoría (I3).** Las tablas de catálogo no tienen `updated_at`/`updated_by`. Se proponen:

- `updated_at TEXT` y `updated_by_profile_id TEXT REFERENCES profiles(id)` en `games`,
  `platforms`, `pricing_tiers` y `site_settings` (y `site_theme`).
- `content_changes` para el historial antes/después:

```sql
CREATE TABLE content_changes (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,              -- 'game', 'platform', 'pricing_tier', 'site_settings', 'theme'
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'archive', 'delete', 'publish', 'rollback')),
  before_json TEXT,
  after_json TEXT,
  actor_profile_id TEXT REFERENCES profiles(id),
  api_token_id TEXT REFERENCES api_tokens(id),
  created_at TEXT NOT NULL
);
CREATE INDEX content_changes_entity_idx
  ON content_changes (entity, entity_id, created_at);
```

Esto responde quién cambió un precio, quién publicó un tema y a qué valores volver. El actor puede
ser una persona (programa admin) o un token (API); se guardan ambos cuando aplique.

**Media.** `games.image_path` hoy apunta a `/images/games/...` (archivos estáticos). Para subir
desde el admin hace falta **object storage** (Vercel Blob, Cloudflare R2 o Supabase Storage), no
Turso. La base guarda la URL/clave; el binario vive en el storage. Validar MIME, tamaño y
dimensiones, quitar EXIF, generar variantes y limpiar huérfanos. Es una decisión aparte (CMS-3).

#### 8.6.3 API y scopes

Se agregan scopes al modelo de §5.2:

| Scope | Permite |
|---|---|
| `content:read` | Leer catálogo, settings y tema (incluye inactivos para el admin). |
| `content:write` | Crear, editar y archivar catálogo/settings. |
| `theme:write` | Cambiar los tokens del tema. |

`content:write` y `theme:write` implican `content:read`. Se usan tokens separados de los de reservas:
un editor de contenido no necesita `reservations:confirm` ni `payments:write`.

| Método | Ruta | Scope | Descripción |
|---|---|---|---|
| GET | `/api/v1/content/games?includeInactive=` | `content:read` | Listar juegos. |
| POST | `/api/v1/content/games` | `content:write` | Crear juego. |
| PATCH | `/api/v1/content/games/{id}` | `content:write` | Editar campos; `id` inmutable. |
| POST | `/api/v1/content/games/{id}/archive` | `content:write` | Archivar (`is_active=0`). |
| POST | `/api/v1/content/games/{id}/restore` | `content:write` | Restaurar. |
| GET/POST/PATCH | `/api/v1/content/platforms` | `content:read` / `content:write` | Plataformas. |
| GET/POST/PATCH | `/api/v1/content/games/{id}/formats` | `content:read` / `content:write` | Formatos ordenados. |
| GET/POST/PATCH | `/api/v1/content/games/{id}/perspectives` | `content:read` / `content:write` | Perspectivas ordenadas. |
| GET/PUT | `/api/v1/content/pricing` | `content:read` / `content:write` | Tarifas 1-6. |
| GET/PUT | `/api/v1/content/site-settings` | `content:read` / `content:write` | Horarios y contacto. |
| GET/PUT | `/api/v1/content/theme` | `content:read` / `theme:write` | Tokens de color. |
| POST | `/api/v1/content/theme/rollback` | `theme:write` | Volver a una versión. |
| POST | `/api/v1/content/preview` | `content:read` | Emitir token de preview. |
| GET | `/api/v1/content/changes?entity=&id=` | `content:read` | Historial de cambios. |

**Validación.** Slugs `[a-z0-9-]`, títulos con longitud máxima, `position` entero, `player_count`
1-6 y `hourly_price_ars >= 0`, un solo `is_featured` por índice parcial, tokens de tema contra una
allowlist, colores en formato válido (hex/rgba/oklch), contraste mínimo, payload máximo. Nada de HTML
libre: si se permite texto enriquecido, se sanitiza con allowlist en el servidor (XSS). Las
escrituras usan `If-Match` con `updated_at` (o `version` en el tema) para detectar ediciones
concurrentes (`409`).

**Caché y revalidación.** Después del commit, el Route Handler invalida lo que usa el sitio público:
`revalidatePath("/")` (hoy la landing es la única página pública) y `revalidateTag("catalog")` /
`revalidateTag("theme")` si las lecturas usan `unstable_cache`/`cacheTag`. El layout raíz que
inyecta el tema también se revalida. Si la revalidación falla, se loguea y se reintenta; no se
revierte la escritura por un fallo de caché. El preview usa `noStore`/`dynamic` y `noindex`.

**Rollback.** `content_changes` guarda `before_json`; un rollback reaplica ese snapshot en una
transacción, incrementa `version` y revalida. Para el tema, se puede volver a la versión anterior
(`site_theme.version`). El rollback también se audita (`action='rollback'`).

#### 8.6.4 Riesgos

- **Borrado destructivo.** Borrar un juego con historial de reservas (`play_sessions`) falla por la
  FK restrictiva; con `game_favorites` borra favoritos en cascada. Borrar una plataforma borra
  `game_platforms` en cascada. Recomendación: archivar (`is_active=0`) y reservar el `DELETE` para entidades sin uso,
  con confirmación y auditoría.
- **Precios e historia.** Cambiar `pricing_tiers` solo afecta reservas futuras; `reservations`
  conserva el snapshot. Nunca recalcular `total_price_ars` de una reserva vieja.
- **Contraste y accesibilidad.** Validar WCAG AA (4.5:1 texto normal, 3:1 grande), estados hover,
  foco, `::selection` y modo claro/oscuro si existe. Un color lindo puede volver ilegible el sitio.
- **XSS.** Si se permite HTML en descripciones, sanitizar con allowlist; preferir texto plano o
  Markdown seguro. React escapa por defecto, pero `dangerouslySetInnerHTML` no.
- **Imágenes.** Cuotas, tamaño, MIME, EXIF, alt text, CDN, costo y limpieza de huérfanos. Un archivo
  enorme o un SVG con script es un riesgo.
- **Caché obsoleta.** El sitio puede mostrar contenido viejo hasta la revalidación; el tema debe
  inyectarse en el servidor para evitar "flash" de colores.
- **Concurrencia.** Dos editores pueden pisarse; `version`/`If-Match` y `409` evitan el
  last-write-wins silencioso.
- **Seed demo (C1).** Las filas demo no deben mezclarse con el contenido real ni reaparecer al
  editar; el CMS opera solo sobre contenido real.

#### 8.6.5 Fase y dependencias

**Fase:** F2+ / módulo futuro. **No** es F1 y no se implementa en v1. Depende de:

- F2: programa admin, API y tokens/scopes.
- Esquema de catálogo existente (`games`, `platforms`, `pricing_tiers`, etc.).
- Campos de auditoría I3 y migración de `site_theme`/`content_changes`/contacto.
- Capa de tema del sitio público (`app/globals.css` + `app/layout.tsx`).
- Object storage para imágenes (decisión separada).

**Secuencia recomendada:** catálogo (juegos/tarifas) -> settings -> tema -> media -> draft/publish y
rollback. Empezar por lo que más duele: cargar juegos y precios sin deploy.

**Decisiones abiertas:**

| # | Decisión | Recomendación |
|---|---|---|
| CMS-1 | Alcance del tema | Global (un tema) en v1; por sección o dark/light después. |
| CMS-2 | Draft/publish | Directo + auditoría + preview en v1; revisiones si hay varios editores. |
| CMS-3 | Storage de imágenes | Vercel Blob/R2/Supabase; binarios fuera de Turso. |
| CMS-4 | Quién edita | Rol/permiso `content_editor`; token separado; aprobación si hay más de uno. |
| CMS-5 | Texto enriquecido | Plano/Markdown seguro; HTML solo con sanitización. |
| CMS-6 | Borrar vs. archivar | Archivar por defecto; borrado físico solo sin uso. |
| CMS-7 | Retención de historial | 1 año de `content_changes`; rollback disponible. |
| CMS-8 | Cuotas de imágenes | Límite por juego y total; limpieza de huérfanos. |
| CMS-9 | ID/slug | `id` inmutable; `slug` separado si se necesita URL. |
| CMS-10 | Auditoría | `updated_by`/`updated_at` + `content_changes` (I3). |

#### 8.6.6 Trazabilidad

- [database-schema.md](database-schema.md) §3.2: `games`, `platforms`, `game_platforms`,
  `game_team_formats`, `game_perspectives`, `pricing_tiers`.
- [database-schema.md](database-schema.md) §3.5: `site_settings`.
- [database-schema.md](database-schema.md) I3 (auditoría), I6/I10 (orden), I7 (invariantes),
  C1 (seed demo).
- [reservations-backend.md](reservations-backend.md) §8: snapshots de precio y
  `site_settings.transfer_alias`.
- `app/globals.css`: variables `--background`, `--foreground`, `--muted`, `--accent`, `--line`.
- `app/layout.tsx`: inyección del tema en `<html>`.
- [plan-phases.md](../plan-phases.md): F2 (admin) y F5 (auditoría).

## 9. Módulos futuros (no v1)

Estos módulos **no** son v1. Cada uno agrega infraestructura nueva; no se resuelven con una columna
en SQLite. Se documentan para que la decisión sea explícita y no se cuele en F2.

### 9.1 Avatar

- **Prerrequisito:** almacenamiento de objetos. Opciones: Vercel Blob, Cloudflare R2 o Supabase
  Storage. **No** guardar binarios en Turso/libSQL.
- La base guarda una clave/ruta (`avatar_key`) y el programa resuelve la URL; el binario vive en el
  storage.
- Subida por URL firmada; validar MIME, tamaño y dimensiones; quitar EXIF; redimensionar; CDN.
- **Riesgos:** abuso (contenido), costo de transferencia, imágenes de menores, borrado y retención.
- **Decisión abierta:** proveedor de storage (D3).

### 9.2 Chat para usuarios logueados

- **Prerrequisito:** tiempo real. Turso **no** ofrece realtime. Opciones: polling, SSE, Pusher,
  Ably o Supabase Realtime. Es una decisión de infraestructura, no un endpoint más.
- Necesita, además: moderación, retención, privacidad, rate limit, bloqueo de usuarios, reportes,
  y un esquema de mensajes/canales.
- Adjuntos (imágenes) reutilizan el storage del avatar; si no hay storage, no hay adjuntos.
- **Riesgos:** acoso, spam, contenido ilegal, carga de moderación, costo de conexiones concurrentes.
  No se construye sin política de moderación y retención.
- **Decisión abierta:** proveedor de realtime (D4).

### 9.3 Presencia ("quién está online")

- Se puede resolver con un `last_seen_at` actualizado con throttle (p. ej. cada 60 s) y una consulta
  de "activos en los últimos 2 minutos"; o con canales de presencia del proveedor de realtime.
- Es **aproximada**: no promete que la persona esté mirando la pantalla.
- **Riesgos:** escritura amplificada si no hay throttle, falsos positivos, privacidad (no mostrar
  quién está en el local sin consentimiento).
- No confundir presencia con ocupación de PCs ni con reservas.

### 9.4 Secuencia recomendada

1. **Avatar** (menor riesgo; fuerza la decisión de storage y el flujo de subida).
2. **Presencia** (barata si ya hay heartbeat o realtime; no requiere mensajes).
3. **Chat** (mayor riesgo; exige realtime, moderación y retención).

Si el negocio quiere chat primero, se puede, pero hay que aceptar que la moderación y el costo de
realtime llegan antes que el valor.

### 9.5 Prerrequisitos comunes

- Autenticación y roles estables (F1/F2).
- Storage de objetos decidido (D3) si hay imágenes.
- Realtime decidido (D4) si hay chat/presencia.
- Política de moderación, retención y privacidad escrita.
- Herramientas de moderación en el admin (bloquear, borrar, reportar).
- Modelo de costos (transferencia, conexiones, almacenamiento).
- Esquema nuevo (`avatars`, `messages`, `presence`) en una fase posterior, no en F2.

## 10. Seguridad y privacidad

### 10.1 Secretos y tokens

- El token del admin y la API key del correo no crítico viven en la PC, cifrados (DPAPI/Keychain) y
  fuera del repositorio. Si se pierde la PC, se revocan ambos.
- La API key del correo crítico vive **solo** en Vercel; nunca en la LAN.
- `LIBSQL_AUTH_TOKEN` no se distribuye a la PC ni a las 12 PCs.
- No se loguean tokens, URLs completas de verificación ni cuerpos de correo con PII.

### 10.2 PII (hallazgo C2)

- El calendario público muestra "Reservada", no el nick de cada box. El admin sí ve el detalle.
- `GET /users/{id}` devuelve solo lo necesario para notificar (nick, correo, estado de verificación);
  no el perfil completo.
- `GET /users?q=` exige 3 caracteres, devuelve máximo 20 y queda auditado. Sin exportación masiva.
- El payload del outbox no incluye correo ni teléfono; la plantilla resuelve el correo por endpoint.
- Los logs no guardan correo completo ni teléfono; se enmascaran.

### 10.3 Auditoría (hallazgo I3)

- Toda transición de reserva deja `reservation_status_events` con `actor_type='api'` y
  `api_token_id` (F5, 0007).
- Todo pago deja `payments.recorded_via` y `recorded_by_token_id` (F1/F3).
- Todo claim/ack del outbox deja `claimed_by`, `claimed_at` y `last_error`.
- Los reintentos manuales de notificaciones dejan nota y actor.
- Sin esta auditoría no se puede responder quién confirmó una transferencia o quién cerró la caja.

### 10.4 Privilegio mínimo y roles

- Un token por función; no un supertoken `admin` en la PC.
- El programa no cambia roles. El rol `admin` se asigna por SQL, nunca por formulario.
- C4: antes de habilitar registro real, un único índice global de username (o nicks demo
  reservados). Hoy un usuario real puede registrarse como un nick demo y generar ambigüedad.
- C1: el seed demo no debe correr en producción; si corre, el admin y los reportes muestran datos
  ficticios como reales.

### 10.5 Enlaces y correo

- El enlace de verificación es una credencial bearer: HTTPS, un solo uso, TTL, sin logs.
- El callback no carga scripts de terceros ni filtra el `Referer`.
- El correo crítico sale de un dominio autenticado (SPF/DKIM/DMARC); el no crítico usa una clave
  separada.
- Un rebote duro no se reintenta para siempre; se marca y se avisa.

### 10.6 Superficie de red

- Sin puertos entrantes en la LAN; la PC inicia todas las conexiones.
- En la Opción A, Cloudflare Tunnel con Access/WAF y sin exponer el admin local.
- En la Opción B, la API es pública pero autenticada; el admin no expone nada.
- Rate limit por token e IP; TLS obligatorio; CORS sin wildcard.

### 10.7 Operador humano

Falta definir **cómo la persona del local entra al programa admin** (D5). No es lo mismo que el token
máquina-a-máquina: el token autentica la instalación, no a la persona. Opciones: contraseña local +
keychain del SO, sesión corta con PIN, SSO del negocio o usuario de Windows. Sea cual sea, debe
quedar auditado quién hizo cada acción y debe poder revocarse sin rotar el token de la API.

## 11. Dependencias y decisiones abiertas

### 11.1 Dependencias

- F1: servicio de dominio, claim atómico, capa de lectura y API base.
- `api_tokens` (`0004`) para autenticar la API.
- `outbox_events` (migración nueva de F2) para las notificaciones no críticas.
- Proveedor de correo y dominio (o Brevo sin dominio) para el correo crítico.
- C4 y C1 resueltos antes de habilitar registro real en producción.
- La arquitectura ya está decidida: A (§2.5); B queda como fallback. El runbook es `docs/ops/pc-hosting.md`.

### 11.2 Decisiones abiertas

| # | Decisión | Estado | Recomendación |
|---|---|---|---|
| D1 | Aviso de login | Fuera de v1 | Diferir; `user.login` futuro, opt-in y con privacidad. |
| D2 | Proveedor y dominio de correo | Abierta | Resend con dominio propio o Brevo sin dominio; no re-litigar. |
| D3 | Storage de avatares | Futuro | Vercel Blob, R2 o Supabase Storage; binarios fuera de Turso. |
| D4 | Realtime para chat | Futuro | Polling/SSE si es simple; Pusher/Ably/Supabase si hay concurrencia. |
| D5 | Login del operador humano | Abierta | Sesión local corta + auditoría; separada del token de API. |
| D6 | Comportamiento offline | Abierta | v1: solo lectura/caché y reintento explícito; no escribir offline. |
| D7 | Historial canónico de correos | Abierta | Panel del proveedor en v1; `email_deliveries` si hace falta auditoría. |
| D8 | Unicidad global de username (C4) | Bloqueante | Índice global o nicks demo reservados antes del registro real. |
| D9 | Seed demo en producción (C1) | Bloqueante | Excluir de `prebuild` o condicionar con `SEED_DEMO=1`. |
| D10 | Stack del programa admin | Abierta | Desktop o web local; la API no cambia. |
| D11 | Retención del outbox | Abierta | 90 días `done`; `failed` hasta resolver + 1 año. |
| D12 | Reloj/zona del local | Abierta | NTP en la PC; `America/Argentina/Buenos_Aires` en toda la UI. |

## 12. Trazabilidad

| Documento | Sección | Qué aporta |
|---|---|---|
| [plan-phases.md](../plan-phases.md) | F2 | Alcance de la API, tokens, cliente admin y criterios de salida. |
| [ops/pc-hosting.md](../ops/pc-hosting.md) | - | Runbook de self-hosting (Opción A): túnel, dominio, backups y cutover. |
| [reservations-backend.md](reservations-backend.md) | §5 | Modelo de tokens, scopes, endpoints y errores. |
| [reservations-backend.md](reservations-backend.md) | §6 | Pagos, confirmación de transferencia y plantillas copiar/pegar. |
| [reservations-backend.md](reservations-backend.md) | §7 | Cierre diario y conciliación. |
| [reservations-backend.md](reservations-backend.md) | §8 | Mapa de tablas y migraciones. |
| [database-schema.md](database-schema.md) | C1, C2, C4, I3, I6 | Seed demo, PII, usernames, auditoría y orden. |
| [accounts-slice.md](../context/accounts-slice.md) | Auth | Registro, token, callback y sesión existentes. |

### 12.1 Qué debe decidirse antes de implementar

1. **Arquitectura:** A ya elegida (§2.5); B fallback, C rechazada. El runbook es `docs/ops/pc-hosting.md`.
2. **Proveedor y dominio de correo** (D2), con SPF/DKIM/DMARC si hay dominio.
3. **Login del operador humano** (D5), separado del token de API.
4. **C4** (unicidad global de username) y **C1** (seed demo fuera de producción).
5. **Offline** (D6): qué puede hacer el admin sin internet.
6. **Retención del outbox** (D11) y **migración** exacta de `outbox_events`.

### 12.2 Qué no cambia

- No se modifica `app/`, `lib/`, `db/`, `scripts/` ni migraciones en este entregable.
- No se modifica `reservations-backend.md`; `plan-phases.md` se referencia y registra la decisión de despliegue en v1.3.
- El sitio público no cambia: este documento es de diseño.
- La lógica de disponibilidad sigue siendo una sola, en F1.

### 12.3 Supuestos y no verificados

- No se verificó el plan de Turso contratado ni si incluye backups automáticos.
- No se verificaron los límites free de Resend/Brevo ni su soporte de idempotency keys.
- Se asume Windows para la PC (servicios/NSSM); no se verificó edición ni licencia.
- No se definió el stack del programa admin ni cómo se autentica el operador.
- No se midió la calidad de la red del local ni la frecuencia de cortes.
- No se validó la entregabilidad real del dominio; SPF/DKIM/DMARC quedan como requisito.
- No se definió la política de moderación/retención para chat, avatar o presencia.
- La Opción A asume que Cloudflare Tunnel y SQLite local alcanzan para el tráfico real; no se midió.
- El dominio aún no está comprado y el UPS/hardware no están definidos; ver runbook OPS-1/OPS-2.


## Anexo F25 - Juegos por reserva, API y UI

**Alcance implementado en el admin local.** La selección de juegos es opcional, multi-juego y no
afecta precio ni disponibilidad. La elige el organizador por todo el grupo; la selección por jugador
queda como trabajo futuro.

- **Alta de reserva.** `POST /api/reservations` acepta `game_ids` ordenados (0 a 15, deduplicados
  conservando la primera aparición, solo juegos activos) y la respuesta incluye `games` con
  `id/title/is_active/position`. La selección se escribe en la misma transacción que la reserva.
- **Edición.** `POST /api/reservations/:id/games` reemplaza la selección en una transacción (rechaza reservas canceladas o completadas y conserva los juegos archivados ya asociados) y registra
  el cambio de primario en `reservation_events`. No emite comandos de PCs.
- **UI.** `ReservationForm` muestra el selector debajo de Duración (antes del callout de
  disponibilidad), marca el primero como **Primario** y permite limpiar. El detalle renderiza chips e
  incluye juegos archivados que ya forman parte de la reserva.
- **Analítica.** `GET /api/analytics/games?days=30` devuelve un JSON compacto con `top` (máximo 5
  juegos por reservas no canceladas), `zero` (activos sin reservas) y `platform_share` (join
  `game_platforms`/`platforms`). Las reservas canceladas conservan sus filas pero no cuentan.
  La tarjeta **Juegos** del Dashboard muestra el top 5 y los activos sin uso sin agregar un ítem de
  navegación nuevo.
- **Regla operativa.** El juego primario (posición 0) es el contrato de precarga futura del servicio
  de PCs; F25 solo lo persiste y audita.


## Anexo F30 - Borrado administrativo de usuarios

**Alcance implementado en el admin local.** `POST /api/users/:id/delete` permite dar de baja
definitivamente una cuenta real no admin sin huella de reservas ni sesiones de juego. La UI de
Usuarios agrega el botón rojo **Borrar usuario** junto a **Ver detalle**, con modal de confirmación
irreversible y mensaje `Usuario borrado` al completar.

- **Integridad primero:** 404 si el perfil no existe; 409 si es `admin`, demo, organizador de una
  reserva, jugador en `reservation_players` o tiene `play_sessions`. Validación y borrado ocurren
  en la misma transacción `BEGIN IMMEDIATE` con `PRAGMA foreign_keys = ON`; un 409 o un error de
  base hacen rollback completo sin borrado parcial.
- **Qué borra:** `auth_sessions`, `auth_accounts`, `email_verification_tokens`,
  `game_favorites`, `welcome_tokens`, `password_reset_tokens` y `profiles`. La respuesta 200 es
  un JSON compacto con `id`, `username`, `deleted` y conteos por tabla, sin correo ni teléfono.
- **Re-alta:** al liberar `profiles_username_global` (`lower(username)`) y
  `auth_accounts.email`, el mismo nick y correo se pueden registrar otra vez.
- **Historial sin FK:** `reservation_events.actor_profile_id` y `expenses.created_by` conservan
  sus ids históricos tal cual estaban.
- **Pruebas:** `tests/admin.f30.test.ts` cubre borrado completo, re-alta, 404, los cinco casos 409,
  ausencia de borrado parcial, rollback transaccional y verificaciones estáticas de la UI.

## Anexo F33 - Pestaña de WhatsApp reutilizable y contacto vCard

**Alcance implementado en el admin local.** Las acciones de WhatsApp para mensajes
individuales reutilizan una única pestaña nombrada del navegador y los perfiles pueden descargarse
como contacto vCard. No toca el sitio público, la base ni Cloudflare.

- **Pestaña nombrada (`admin/src/whatsapp.ts`).** `WHATSAPP_WINDOW_NAME = "nac-whatsapp"` y
  `openWhatsApp(url)` usan `window.open(url, WHATSAPP_WINDOW_NAME)` en lugar de `_blank`. Los
  enlaces/anclas de `WelcomePendingModal`, `RecoveryLinkModal` y `ReservationMessagesModal`
  apuntan a `target="nac-whatsapp"` (sin `rel="noopener noreferrer"` en estos destinos fijos de
  `web.whatsapp.com`, para que el navegador reutilice el nombre). `WelcomePendingModal` preabre
  la pestaña nombrada con `about:blank` dentro del gesto del clic (Firefox) y luego reemplaza la
  URL; si el popup se bloquea, hace el fallback a la misma pestaña nombrada y conserva el estado
  **Enviado ✓**. Una pestaña abierta manualmente por el usuario no tiene nombre y no se adopta:
  el primer clic abre la pestaña `nac-whatsapp`.
- **Cola "Enviar todos" de un solo chat.** En `ReservationMessagesModal`, cada clic abre
  exactamente un mensaje alcanzable (organizador y jugadores registrados; los invitados sin
  cuenta ya quedan excluidos) en la pestaña nombrada y lo marca como enviado. El botón pasa a
  **Abrir siguiente (2/N)** y avanza en orden; al abrir el último muestra **Todos abiertos ✓**.
  Los mensajes sin teléfono válido se saltean. No hay timers que disparen varias URLs: el
  operador envía en WhatsApp entre clics. Se mantienen **Copiar todos**, **Marcar todos como
  enviados** y el toggle **Enviado ✓** por mensaje; si el popup está bloqueado se muestra el
  aviso y no se avanza la cola.
- **Contacto vCard (`admin/src/contact.ts`).** `buildContactVCard({ fullName, username, phone })`
  genera un vCard `VERSION:3.0` con fin de línea CRLF, valores escapados, `FN` igual a
  `fullName (@username)` (o `@username` si falta el nombre), `N` razonable y
  `TEL;TYPE=CELL;TYPE=VOICE:+<dígitos>` desde el teléfono canónico; devuelve `null` si no hay un
  teléfono válido de 11-15 dígitos. `downloadContact(...)` arma un Blob
  `text/vcard;charset=utf-8` y descarga `contacto-<username>.vcf`. Los botones compactos
  **Descargar contacto** (tooltip `.vcf`) y **Copiar número** aparecen en `WelcomePendingModal`
  (por fila pendiente, si hay teléfono) y en `UserDetailModal` (si el perfil tiene teléfono).
  No se agrega ninguna tabla: los perfiles son la lista de contactos.
- **Importación manual.** WhatsApp no puede crear contactos de la agenda desde un link. La UI y
  `admin/README.md` indican que el dueño importe el `.vcf` en la agenda del teléfono para que
  WhatsApp Web/Desktop muestre el nombre.
- **Pruebas.** `tests/admin.f33.test.ts` cubre el helper de pestaña nombrada (sin `_blank`),
  objetivos en los modales, la cola de envío sin timers, `FN`/`TEL`/CRLF/escape y teléfono
  faltante del vCard, la descarga del Blob y la presencia de los botones en ambos modales.

## Anexo F34 - Edición administrativa de teléfono

**Alcance implementado en el admin local.** `POST /api/users/:id/phone` permite corregir el
teléfono de un perfil desde el detalle de Usuarios, sin tocar el sitio público, la base de
producción ni Cloudflare. La operación es solo loopback + JSON como el resto de las escrituras del
panel.

- **Entrada y normalización.** Acepta `{ phone_area, phone_number }` (forma preferida, p. ej.
  `2262` + `217319`) y, si faltan ambos, `{ phone }` completo (`+54 9 ...`, local `0<área>15<número>`
  o nacional). Usa `lib/messages/phone.mjs` (`normalizePhoneParts` / `normalizePhone`) y guarda el
  canónico `+549<área><número>` de 10 dígitos nacionales. Un valor inválido o vacío responde `400`
  con `fields.phone` y un mensaje en español.
- **Reglas de perfil.** `404` si el perfil no existe; `409` para perfiles demo (`is_demo = 1`);
  los perfiles `admin` se pueden editar; no hay restricción de teléfono duplicado (no existe índice
  único, no se responde `409`).
- **Escritura mínima.** La transacción `BEGIN IMMEDIATE` (`withWriteTransaction`) actualiza solo
  `profiles.phone`. No cambia `phone_verified_at`: un teléfono pendiente sigue pendiente y uno
  verificado sigue verificado. No hay cambio de esquema ni envío automático de mensajes; la
  bienvenida pendiente, el vCard y los links de WhatsApp derivan del `profile.phone` actualizado.
- **Respuesta compacta.** `200` con `{ id, username, phone, phone_display, phone_verified_at }`.
- **UI (`UserDetailModal`).** En el bloque Datos, la fila Teléfono agrega **Editar teléfono**, que
  abre campos inline **Código de área** y **Número (sin 15)** con etiquetas accesibles,
  **Guardar** / **Cancelar**, error inline (mensaje de `fields.phone`) y éxito **Teléfono
  actualizado.** Mientras guarda, los controles se deshabilitan. Al guardar se refresca el detalle
  y la lista de Usuarios para que **Descargar contacto**, **Copiar número** y los links de WhatsApp
  usen el teléfono nuevo. No se agrega edición inline en la lista; se mantienen las acciones F33 y
  el borrado F30.
- **Pruebas.** `tests/admin.f34.test.ts` cubre normalización de área+número y formatos completos,
  `400` inválido/vacío, `404`, `409` demo, admin permitido, `phone_verified_at` intacto en
  verificados y pendientes, duplicados permitidos, forma de la respuesta, filas de bienvenida
  pendiente y verificaciones estáticas de ruta, API y UI.

## Anexo F35 - Auto-refresh del admin y favicon del sitio

**Admin local.** `GET /api/data-version` (loopback-only, JSON, `Cache-Control: no-store`) devuelve
una firma opaca `{ signature }` que combina `PRAGMA data_version` (cambia cuando otra conexión,
como el sitio Next, confirma una escritura) con conteos y `MAX(created_at)` de `reservations`,
`reservation_events`, `reservation_slots`, `profiles` y `welcome_tokens` (cubre también las
escrituras del propio admin). Ante un error devuelve la última firma conocida o `500`. El hook
`admin/src/useDataVersion.ts` hace polling cada 3000 ms solo con la pestaña visible, pausa cuando
hay un modal/formulario abierto, consulta al cambiar la visibilidad y devuelve un `tick` solo si
la firma cambió. El `tick` se suma a las dependencias de `useApi` en Dashboard (KPIs, bienvenidas
pendientes, próximas reservas y analítica), Reservas (lista) y Usuarios (lista), y en `App.tsx`
para el conteo del sidebar. Los modales abiertos no se cierran ni se resetean porque el polling
se pausa mientras están abiertos y se mantiene la recarga local existente.

**Favicon del sitio público.** Se usa `public/images/favicon.png` (512x512, imagen del dueño) como
fuente. Se agregaron `app/icon.png` (512x512) y `app/apple-icon.png` (180x180) y se reemplazó el
`app/favicon.ico` por defecto de Next.js por un ICO multi-tamaño válido (16/32/48) generado desde
el PNG. `app/layout.tsx` no necesita `metadata.icons`: las convenciones de archivo de App Router
publican `/icon.png`, `/apple-icon.png` y `/favicon.ico`. No se toca Cloudflare, HSTS, la base ni
el acceso al admin.

- **Pruebas.** `tests/admin.f35.test.ts` cubre el cambio de firma tras escrituras externas
  (perfil, token de bienvenida, reserva, slot y evento), el endpoint HTTP con `no-store`, el
  cableado estático del hook y las pantallas (incluidas las pausas por modal), y la validez/tamaños
  de los archivos de favicon.

## Anexo F36 - Edición administrativa de usuario y nombre

**Alcance implementado en el admin local.** `POST /api/users/:id/identity` permite corregir el nick
(`profiles.username`) y el nombre completo (`profiles.full_name`) de un perfil real desde el detalle
de Usuarios. La operación es solo loopback + JSON como el resto de las escrituras del panel; no
requiere migración porque la unicidad global case-insensitive del nick ya existe
(`profiles_username_global`). No se tocan otros datos de la base, ni Cloudflare/HSTS.

- **Entrada y validación.** Acepta `{ username, full_name }`; ambos se recortan (`trim`) y el nick se
  pasa a minúsculas. El nick debe cumplir `/^[a-z0-9_]{3,24}$/` y `full_name` debe tener entre 2 y
  100 caracteres. Un fallo de validación responde `400` con `fields.username` o
  `fields.full_name` y un mensaje en español.
- **Reglas de perfil y unicidad.** `404` si el perfil no existe; `409` para perfiles demo
  (`is_demo = 1`); los perfiles `admin` se pueden editar. Si otro perfil ya usa el mismo nick sin
  distinguir mayúsculas/minúsculas, responde `409` con `fields.username` `Ese nick ya está en uso.`
  (mismo mensaje si el índice único lo detecta al escribir).
- **Escritura mínima.** La transacción `BEGIN IMMEDIATE` (`withWriteTransaction`) actualiza solo
  `profiles.username` y `profiles.full_name` en una única escritura. No cambia `phone`, `email`,
  `role`, contraseña ni `phone_verified_at`. Las sesiones activas (indexadas por id de perfil)
  siguen vigentes y el nick nuevo pasa a ser el identificador de login.
- **Respuesta compacta.** `200` con `{ id, username, full_name }`. La UI actualiza el detalle y
  recarga la lista de Usuarios.
- **UI (`UserDetailModal`).** En el bloque Datos, la fila Nombre agrega **Editar usuario y nombre**,
  que abre campos inline **Usuario** y **Nombre completo** con etiquetas accesibles, botones
  **Guardar** / **Cancelar**, error inline (mensaje de `fields.username` o `fields.full_name`) y
  éxito **Datos actualizados.** Mientras guarda, los controles se deshabilitan. No se agrega
  edición inline en la lista; se mantienen las acciones F30/F34.
- **Pruebas.** `tests/admin.f36.test.ts` cubre validación `400` con mensajes en español, `404`,
  `409` demo y nick duplicado case-insensitive (incluido el usado por un perfil demo), admin
  permitido, forma compacta de la respuesta, `phone`/`email`/`role`/hash/`phone_verified_at`
  intactos, cambios no-op y solo de mayúsculas, propagación a la lista y bienvenidas pendientes, y
  el cableado estático de ruta, API y UI.
