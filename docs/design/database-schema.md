---
last_updated: 2026-12-17
status: active
description: Referencia completa del esquema SQLite/libSQL de NAC, ERD por dominio y revisión de diseño priorizada.
tags: [design, base-de-datos, erd, sqlite, libsql, revision]
version: 1.4
doc_language: spanish
---

# Esquema de base de datos - Referencia, ERD y revisión de diseño

Este documento describe **lo que existe hoy** en la base de Necochea Arena Center: 21 tablas de
dominio, sus relaciones, sus índices y el uso real que hace el código de cada una. Cierra con una
revisión de diseño honesta y priorizada, y con el mapa de lo que todavía falta respecto del plan de
reservas (`docs/design/reservations-backend.md`).

**Alcance.** Solo lectura. No propone DDL ejecutable ni modifica el esquema, el código, las
migraciones ni el sitio. Las sugerencias son de diseño, para decidir antes de implementar.

**Fuentes verificadas (2026-12-04).**

- `db/migrations/0001_initial.sql` (21 tablas) y `db/migrations/0002_catalog_order.sql`.
- `lib/db/driver.ts` (drivers local y remoto, PRAGMAs), `lib/db/queries.ts` (lecturas).
- `lib/auth/session.ts`, `app/auth/actions.ts`, `app/favorites/actions.ts` (escrituras).
- `scripts/setup-db.ts` (runner de migraciones y seed) y `lib/mock-db/{types,seed}.ts`.
- Introspección **read-only** de `data/nac.db` con `node:sqlite` (`sqlite_master`, `PRAGMA
  table_info`, `foreign_key_list`, `index_list`), más conteo de filas por tabla.

Las cifras de filas corresponden a la base local con los fixtures cargados; no representan
producción.

> **Estado de migraciones (2026-12-07).** Este documento es una foto del esquema en `0001`–`0002`.
> Los archivos aplicados hoy son trece: `0001_initial`, `0002_catalog_order`,
> `0003_reservation_support`, `0004_guest_players`, `0005_user_area`, `0006_content_settings`,
> `0007_expenses`, `0008_reservation_events`, `0009_password_reset`, `0010_message_templates`,
> `0011_pc_agents`, `0012_password_reset_requests` y `0013_phone_welcome`. Las referencias del texto
> del tipo "previsto en 0003/0004/…" y la tabla de §6 son del plan original y **no** coinciden con
> esos archivos; hay que renumerar los ítems pendientes antes de implementarlos. Este documento no
> se reescribió para reflejar cada migración posterior.

## 1. Resumen

### 1.1 Motor y topología

| Entorno | Driver | URL | Particularidades |
|---|---|---|---|
| Desarrollo / build local | `node:sqlite` (`DatabaseSync`) | `file:./data/nac.db` (default) | `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`, `journal_mode = WAL`; cada transacción abre su propia conexión y usa `BEGIN IMMEDIATE`. |
| Producción | `@libsql/client/web` | `LIBSQL_URL` (`libsql://tu-base...`) + `LIBSQL_AUTH_TOKEN` | El driver remoto **no** ejecuta los PRAGMAs; el comportamiento de FK depende del servidor. |

Archivo local: `data/nac.db` (ignorado por Git junto con `*.db`, `*.db-wal`, `*.db-shm`). En Vercel
el archivo local no persiste: `scripts/setup-db.ts` falla a propósito si detecta `file:` con
`VERCEL=1` o si falta `LIBSQL_URL` en producción.

### 1.2 Cómo se aplica el esquema

1. `npm run db:setup` ejecuta `tsx scripts/setup-db.ts`. Los hooks `predev` y `prebuild` lo invocan
   automáticamente, así que **cada build de Vercel aplica migraciones y seed**.
2. El runner crea `schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)` si no existe.
   Esa tabla es infraestructura: **no** está en `0001_initial.sql` y por eso la base terminada tiene
   22 tablas, no 21.
3. Lee `db/migrations/*.sql`, los ordena por nombre y salta los que ya figuran en
   `schema_migrations`.
4. Parte cada archivo con `split(";")`, arma un `batch` que incluye el `INSERT` en
   `schema_migrations` y lo ejecuta en modo `write` (atómico por archivo en el driver local).
5. Después aplica el seed una sola vez: si `database_seeds` contiene `initial-nac-fixtures`, no hace
   nada; si no, inserta todos los fixtures con `INSERT OR IGNORE` y registra la marca.

`0002_catalog_order.sql` agrega `position INTEGER NOT NULL DEFAULT 0` a `platforms` y `games`, y
backfillea posiciones con un `CASE` sobre IDs de fixture. En una base nueva las tablas están vacías
cuando corre 0002, así que las posiciones reales las escribe el seed; el `UPDATE` solo importa en la
ruta de actualización de una base preexistente.

### 1.3 Convenciones del esquema

- Tablas en plural y `snake_case`; columnas `snake_case`.
- Claves primarias `TEXT` salvo dos claves naturales (`pricing_tiers.player_count`,
  `site_settings.id`).
- Sufijos: `_id` para referencias, `_at` para instantes ISO-8601 UTC en `TEXT`, `_ars` para importes
  enteros en pesos, `is_`/`official_` para booleanos `INTEGER` 0/1 con `CHECK`.
- Fechas `YYYY-MM-DD` y horas `HH:mm` como `TEXT` (se comparan lexicográficamente).
- Booleanos como `INTEGER` con `CHECK (col IN (0,1))`: idioma de SQLite, no un tipo nativo.
- Dinero como `INTEGER` en ARS, sin decimales ni formato localizado.
- Snapshots de precio en la reserva; el catálogo se lee de las tablas de pricing.
- `COLLATE NOCASE` se aplica en el índice de `profiles.username` y en la columna
  `auth_accounts.email`; el resto de las comparaciones sin mayúsculas se resuelve con `COLLATE` en
  la consulta.

### 1.4 Foto del estado actual

| Métrica | Valor |
|---|---|
| Tablas de dominio en `0001_initial.sql` | 21 |
| Tablas totales en la base local | 22 (21 + `schema_migrations`) |
| Migraciones aplicadas | 2 al momento de la foto (`0001`, `0002`); 13 en la actualidad (ver estado arriba) |
| Índices explícitos (`CREATE INDEX`) | 10 |
| Índices implícitos | PK, `UNIQUE` y la clave `rowid` de las PK `INTEGER` |
| Cuentas reales | 0 (`auth_accounts` y `auth_sessions` vacías) |
| Perfiles | 7 (todos `is_demo = 1`) |
| Reservas | 4 (todas de fixture) |
| `reservation_slots` | 13 filas en la foto; el seed las carga y el servicio F1 las escribe en runtime |

## 2. ERD

Los diagramas usan la notación de Mermaid: `||` = exactamente uno, `o` = cero, `{` = muchos. Cada
dominio tiene su diagrama; el primero muestra el mapa completo.

### 2.1 Vista general (21 tablas)

```mermaid
erDiagram
  profiles ||--o| auth_accounts : "credenciales"
  profiles ||--o{ auth_sessions : "sesiones"
  profiles ||--o{ email_verification_tokens : "confirmacion"
  profiles ||--o{ game_favorites : "favoritos"
  games ||--o{ game_favorites : "favoritos"
  platforms ||--o{ game_platforms : "publica"
  games ||--o{ game_platforms : "disponible_en"
  games ||--o{ game_team_formats : "formatos"
  games ||--o{ game_perspectives : "perspectivas"
  profiles ||--o{ reservations : "organiza"
  reservations ||--o{ reservation_players : "roster"
  profiles ||--o{ reservation_players : "integra"
  reservations ||--o{ reservation_boxes : "asigna"
  pc_boxes ||--o{ reservation_boxes : "asignado"
  reservations ||--o{ reservation_slots : "bloquea"
  pc_boxes ||--o{ reservation_slots : "bloqueado"
  box_maintenance ||--o{ maintenance_boxes : "afecta"
  pc_boxes ||--o{ maintenance_boxes : "en_mantenimiento"
  games ||--o{ play_sessions : "jugado"
  profiles ||--o{ play_sessions : "juega"
  pc_boxes ||--o{ play_sessions : "en_pc"
  reservations ||--o{ play_sessions : "origina"
  pricing_tiers {
    INTEGER player_count PK
  }
  site_settings {
    INTEGER id PK
  }
  database_seeds {
    TEXT name PK
  }
  schema_migrations {
    TEXT name PK
  }
```

### 2.2 Dominio cuentas

```mermaid
erDiagram
  profiles {
    TEXT id PK
    TEXT username
    TEXT full_name
    TEXT phone
    TEXT role
    INTEGER is_demo
    TEXT created_at
  }
  auth_accounts {
    TEXT profile_id PK
    TEXT email
    TEXT password_hash
    TEXT email_verified_at
    TEXT pending_email
    INTEGER must_change_password
    TEXT created_at
  }
  auth_sessions {
    TEXT token_hash PK
    TEXT profile_id FK
    TEXT expires_at
    TEXT created_at
  }
  email_verification_tokens {
    TEXT token_hash PK
    TEXT profile_id FK
    TEXT expires_at
    TEXT created_at
  }
  profiles ||--o| auth_accounts : "1 a 0..1"
  profiles ||--o{ auth_sessions : "1 a N"
  profiles ||--o{ email_verification_tokens : "1 a N"
```

Un perfil demo no tiene credenciales: por eso la relación con `auth_accounts` es `0..1` y no `1..1`.
Las sesiones y los tokens de confirmación cuelgan del perfil con `ON DELETE CASCADE`.

### 2.3 Dominio catálogo

```mermaid
erDiagram
  platforms {
    TEXT id PK
    TEXT name
    INTEGER is_active
    INTEGER position
  }
  games {
    TEXT id PK
    TEXT title
    TEXT genre
    TEXT subgenre
    TEXT learning_curve
    INTEGER official_tournaments
    INTEGER is_active
    INTEGER is_featured
    INTEGER position
  }
  game_platforms {
    TEXT game_id PK
    TEXT platform_id PK
  }
  game_team_formats {
    TEXT game_id PK
    INTEGER position PK
    TEXT format
  }
  game_perspectives {
    TEXT game_id PK
    INTEGER position PK
    TEXT perspective
  }
  pricing_tiers {
    INTEGER player_count PK
    TEXT label
    INTEGER hourly_price_ars
    INTEGER is_featured
  }
  game_favorites {
    TEXT profile_id PK
    TEXT game_id PK
    TEXT created_at
  }
  profiles {
    TEXT id PK
  }
  games ||--o{ game_platforms : "N a N"
  platforms ||--o{ game_platforms : "N a N"
  games ||--o{ game_team_formats : "1 a N"
  games ||--o{ game_perspectives : "1 a N"
  profiles ||--o{ game_favorites : "1 a N"
  games ||--o{ game_favorites : "1 a N"
```

`pricing_tiers` no tiene relación con `games` ni con `reservations`: es una tabla de tarifas por
cantidad de jugadores, y la reserva copia el precio en vez de referenciarlo. Los dos joins de
atributos multivaluados (`game_team_formats`, `game_perspectives`) usan `(game_id, position)` como PK
para preservar el orden de presentación.

### 2.4 Dominio inventario

```mermaid
erDiagram
  pc_boxes {
    TEXT id PK
    TEXT side
    INTEGER number
  }
  box_maintenance {
    TEXT id PK
    TEXT date
    TEXT start_time
    TEXT end_time
  }
  maintenance_boxes {
    TEXT maintenance_id PK
    TEXT box_id PK
  }
  box_maintenance ||--o{ maintenance_boxes : "1 a N"
  pc_boxes ||--o{ maintenance_boxes : "1 a N"
```

Un bloque de mantenimiento es cabecera + detalle: `box_maintenance` guarda el intervalo y
`maintenance_boxes` los boxes afectados. No hay solapamiento de mantenimiento modelado en
`reservation_slots`; se revalida en la capa de aplicación.

### 2.5 Dominio reservas

```mermaid
erDiagram
  reservations {
    TEXT id PK
    TEXT date
    TEXT start_time
    TEXT end_time
    INTEGER duration_hours
    TEXT organizer_profile_id FK
    TEXT status
    TEXT payment_method
    INTEGER hourly_price_ars
    INTEGER total_price_ars
    TEXT source
    TEXT created_at
  }
  reservation_players {
    TEXT reservation_id PK
    TEXT profile_id PK
    INTEGER position
  }
  reservation_boxes {
    TEXT reservation_id PK
    TEXT box_id PK
    INTEGER position
  }
  reservation_slots {
    TEXT date PK
    TEXT box_id PK
    TEXT slot_start PK
    TEXT reservation_id FK
  }
  play_sessions {
    TEXT id PK
    TEXT profile_id FK
    TEXT game_id FK
    TEXT reservation_id FK
    TEXT date
    INTEGER duration_minutes
    TEXT box_id FK
  }
  profiles {
    TEXT id PK
  }
  pc_boxes {
    TEXT id PK
  }
  games {
    TEXT id PK
  }
  profiles ||--o{ reservations : "organiza"
  reservations ||--o{ reservation_players : "1 a N"
  profiles ||--o{ reservation_players : "1 a N"
  reservations ||--o{ reservation_boxes : "1 a N"
  pc_boxes ||--o{ reservation_boxes : "1 a N"
  reservations ||--o{ reservation_slots : "1 a N"
  pc_boxes ||--o{ reservation_slots : "1 a N"
  reservations ||--o{ play_sessions : "1 a N"
  profiles ||--o{ play_sessions : "1 a N"
  games ||--o{ play_sessions : "1 a N"
  pc_boxes ||--o{ play_sessions : "1 a N"
```

`reservation_slots` es la tabla de bloqueo: su PK `(date, box_id, slot_start)` es el único árbitro de
doble reserva. `reservation_players` y `reservation_boxes` llevan `position` para reconstruir el
orden, pero **no** hay una FK que una cada box con su jugador: el vínculo se infiere por índice de
posición en el cliente (ver sección 5).

### 2.6 Operación y configuración

```mermaid
erDiagram
  site_settings {
    INTEGER id PK
    TEXT opening_time
    TEXT closing_time
    INTEGER slot_duration_minutes
    INTEGER allow_admin_extra_hours
  }
  database_seeds {
    TEXT name PK
    TEXT applied_at
  }
  schema_migrations {
    TEXT name PK
    TEXT applied_at
  }
```

Estas tres tablas no tienen relaciones. `site_settings` es un singleton (`CHECK (id = 1)`);
`database_seeds` y `schema_migrations` son marcas de infraestructura del runner.

## 3. Referencia tabla por tabla

Cada ficha indica propósito, claves, columnas, restricciones e índices, y quién la lee o escribe hoy.
La columna "Uso" distingue lecturas de escrituras reales (`lib/` y `app/`) del seed
(`scripts/setup-db.ts`). Si una tabla solo la escribe el seed, se dice explícitamente.

> **Nota sobre «Uso» (2026-12-07).** Las notas de uso de las fichas y los hallazgos de §5 describen la
> foto `0001`–`0002`. Las features posteriores (F1+) agregaron escrituras de runtime: `lib/reservations/`
> crea reservas, jugadores, boxes y franjas de `reservation_slots` en una sola transacción. Ver el
> estado de migraciones al inicio del documento.

### 3.1 Cuentas y autenticación

#### `profiles`

**Propósito.** Identidad de una persona en NAC: nick público, nombre, teléfono y rol. Es el ancla de
todas las relaciones de personas (organizador, jugador, favoritos, sesiones).

**PK/FK.** `id TEXT PRIMARY KEY`. No tiene FK salientes.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `id` | TEXT | NO | - | UUID v4 para cuentas reales; IDs semánticos (`profile-juan`) en fixtures. |
| `username` | TEXT | NO | - | Nick público; 3-24 caracteres `[a-z0-9_]` (validado en la app). |
| `full_name` | TEXT | NO | - | Nombre y apellido. |
| `phone` | TEXT | NO | - | Teléfono de contacto; no se muestra en el calendario. |
| `role` | TEXT | NO | `'user'` | `CHECK (role IN ('user','admin'))`; el admin se asigna por SQL, nunca por formulario. |
| `is_demo` | INTEGER | NO | `0` | `CHECK (is_demo IN (0,1))`. Separa fixtures de cuentas reales. |
| `created_at` | TEXT | NO | - | ISO-8601 UTC generado por la app. |

**Restricciones e índices.** Dos índices únicos **parciales** sobre `username COLLATE NOCASE`:
`profiles_real_username_unique WHERE is_demo = 0` y `profiles_demo_username_unique WHERE is_demo = 1`.
No hay unicidad entre ambos espacios (ver hallazgo C4).

**Uso.** `signUpAction` inserta; `signInAction` busca por nick o correo con `is_demo = 0`;
`getCurrentProfile` hace join con `auth_accounts`; `getCalendarData` lee **todos** los perfiles
(ver hallazgo C2). No hay endpoint de actualización ni de baja. El seed inserta los 7 perfiles demo.

#### `auth_accounts`

**Propósito.** Credenciales y correo de una cuenta real. Separar el correo de `profiles` permite que
los perfiles demo existan sin credenciales.

**PK/FK.** `profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE`. Relación 1 a 0..1
con `profiles`.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `profile_id` | TEXT | NO | - | PK y FK; un perfil tiene como máximo una credencial. |
| `email` | TEXT | NO | - | `COLLATE NOCASE UNIQUE`; el login acepta correo o nick. |
| `password_hash` | TEXT | NO | - | Formato `scrypt$16384$8$1$<salt>$<hash>` en base64url. |
| `email_verified_at` | TEXT | SÍ | NULL | `NULL` bloquea el login hasta confirmar el correo. |
| `pending_email` | TEXT | SÍ | NULL | Correo nuevo pendiente de verificación; no cambia el login. |
| `must_change_password` | INTEGER | NO | 0 | 1 fuerza el cambio tras un reset; se limpia al guardar. |
| `created_at` | TEXT | NO | - | ISO-8601 UTC. |

**Restricciones e índices.** `UNIQUE(email)` implícito con collation NOCASE; PK en `profile_id`.
Cascada al borrar el perfil.

**Uso.** `signUpAction` inserta; `consumeEmailVerificationToken` actualiza `email_verified_at`;
`signInAction` y `getCurrentProfile` leen; un reset del admin fija `must_change_password` y revoca las sesiones. Los perfiles demo no tienen fila acá.

#### `auth_sessions`

**Propósito.** Sesiones de cookie `nac_session`. La base guarda **solo el hash SHA-256** del token,
nunca el valor en claro.

**PK/FK.** `token_hash TEXT PRIMARY KEY`; `profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE
CASCADE`.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `token_hash` | TEXT | NO | - | SHA-256 hex de 32 bytes aleatorios. |
| `profile_id` | TEXT | NO | - | Dueño de la sesión. |
| `expires_at` | TEXT | NO | - | TTL de 30 días desde la creación. |
| `created_at` | TEXT | NO | - | ISO-8601 UTC. |

**Restricciones e índices.** `auth_sessions_profile_id_idx`, `auth_sessions_expires_at_idx`.
No hay barrido de sesiones vencidas: se filtran por `expires_at > now` al leer y quedan acumuladas.

**Uso.** `createSession` inserta; `getCurrentProfile` lee y valida vencimiento y correo confirmado;
`destroySession` borra la fila del token actual.

#### `email_verification_tokens`

**Propósito.** Tokens de confirmación de correo, de un solo uso, con vencimiento de 24 horas.

**PK/FK.** `token_hash TEXT PRIMARY KEY`; `profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE
CASCADE`.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `token_hash` | TEXT | NO | - | SHA-256 hex del token enviado. |
| `profile_id` | TEXT | NO | - | Perfil a confirmar. |
| `expires_at` | TEXT | NO | - | 24 horas. |
| `created_at` | TEXT | NO | - | ISO-8601 UTC. |

**Restricciones e índices.** `email_verification_profile_id_idx`. No hay unicidad por perfil: pueden
coexistir varios tokens vigentes.

**Uso.** `signUpAction` inserta; `consumeEmailVerificationToken` lee, borra el token y marca
`auth_accounts.email_verified_at` en una transacción. El seed no la toca.

### 3.2 Catálogo

#### `platforms`

**Propósito.** Tienda o launcher que agrupa juegos (Steam, Riot, Epic, Battle.net, Otros).

**PK/FK.** `id TEXT PRIMARY KEY` (slug: `steam`, `riot`). Sin FKs salientes.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `id` | TEXT | NO | - | Slug estable usado por `game_platforms`. |
| `name` | TEXT | NO | - | `UNIQUE`; nombre visible. |
| `is_active` | INTEGER | NO | `1` | `CHECK (0,1)`; el catálogo filtra por activo. |
| `position` | INTEGER | NO | `0` | Agregada en 0002; orden de presentación. Sin `UNIQUE`. |

**Restricciones e índices.** PK y `UNIQUE(name)`. No hay timestamps.

**Uso.** `getCatalogData` lee `WHERE is_active = 1 ORDER BY position`; el seed inserta 5 filas; 0002
backfillea posiciones.

#### `games`

**Propósito.** Ficha del juego: texto comercial, género, formatos, perspectivas, duración y flags de
vitrina.

**PK/FK.** `id TEXT PRIMARY KEY` (slug: `counter-strike-2`). Sin FKs salientes; las relaciones viven
en las tablas puente.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `id` | TEXT | NO | - | Slug estable; es el que usa la acción de favoritos. |
| `title` | TEXT | NO | - | Nombre visible. |
| `tagline` | TEXT | NO | - | Frase corta de tarjeta. |
| `genre` / `subgenre` | TEXT | NO | - | Texto libre, sin tabla de taxonomía. |
| `average_match_duration` | TEXT | NO | - | Texto orientativo (`"30-45 min"`). |
| `learning_curve` | TEXT | NO | - | `CHECK` entre `Baja`, `Media`, `Alta`, `Muy alta`, `Variable`. |
| `official_tournaments` | INTEGER | NO | - | `CHECK (0,1)`; sin default. |
| `access_note` | TEXT | SÍ | NULL | Solo Roblox la usa hoy. |
| `image_path` | TEXT | NO | - | Ruta pública en `/images/games/`. |
| `is_active` | INTEGER | NO | `1` | `CHECK (0,1)`; filtra el catálogo y la acción de favoritos. |
| `is_featured` | INTEGER | NO | `0` | `CHECK (0,1)`; destacado en la home. |
| `position` | INTEGER | NO | `0` | Agregada en 0002; orden del catálogo. Sin `UNIQUE`. |

**Restricciones e índices.** Solo PK. No hay timestamps ni índice por `is_active`/`position`.

**Uso.** `getCatalogData` lee `WHERE is_active = 1 ORDER BY position`; `toggleGameFavoriteAction`
valida `id` + `is_active`; el seed inserta 15 juegos.

#### `game_platforms`

**Propósito.** Relación N a N entre juegos y plataformas (un juego puede estar en Steam y Battle.net).

**PK/FK.** `PRIMARY KEY (game_id, platform_id)`; ambas columnas con FK `ON DELETE CASCADE`.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `game_id` | TEXT | NO | FK a `games.id`. |
| `platform_id` | TEXT | NO | FK a `platforms.id`. |

**Restricciones e índices.** La PK compuesta evita duplicados y sirve de índice por `game_id`. No hay
índice inverso por `platform_id` (no se consulta hoy). 16 filas.

**Uso.** `getCatalogData` hace un `SELECT` completo y agrupa en memoria; el seed inserta.

#### `game_team_formats` y `game_perspectives`

**Propósito.** Atributos multivaluados **ordenados** de un juego (`2v2 (Wingman)`, `5v5`, `Primera
persona (FPS)`, etc.). Se modelan como tablas hijas en vez de JSON o texto separado por comas.

**PK/FK.** `PRIMARY KEY (game_id, position)`; `game_id` con FK `ON DELETE CASCADE`.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `game_id` | TEXT | NO | FK a `games.id`. |
| `position` | INTEGER | NO | Orden dentro del juego; parte de la PK. |
| `format` / `perspective` | TEXT | NO | Valor. Sin `UNIQUE (game_id, valor)`. |

**Restricciones e índices.** PK compuesta. `position` no es contiguo ni único global; la PK solo
garantiza unicidad por juego. 33 formatos y 16 perspectivas.

**Uso.** `getCatalogData` lee con `ORDER BY position` (ver hallazgo I6 sobre el orden por grupo); el
seed inserta.

#### `pricing_tiers`

**Propósito.** Tarifa por hora según cantidad de jugadores (1 a 6). Es la fuente del precio que la
reserva copia como snapshot.

**PK/FK.** `player_count INTEGER PRIMARY KEY` (clave natural); sin FKs.

| Columna | Tipo | Nulo | Default | Notas |
|---|---|---|---|---|
| `player_count` | INTEGER | NO | - | PK con `CHECK (player_count BETWEEN 1 AND 6)`: máximo 6 filas. |
| `label` | TEXT | NO | - | `UNIQUE`; etiqueta comercial (`"Team 5"`). |
| `hourly_price_ars` | INTEGER | NO | - | `CHECK (>= 0)`; ARS por hora. |
| `is_featured` | INTEGER | NO | `0` | `CHECK (0,1)`; un solo destacado por índice parcial. |

**Restricciones e índices.** `pricing_one_featured_tier UNIQUE (is_featured) WHERE is_featured = 1`.
No hay timestamps ni historial de precios.

**Uso.** `getCatalogData` y `getCalendarData` leen ordenado por `player_count`; el seed inserta 6
tarifas (5.000 a 24.000 ARS/hora). Ninguna reserva referencia esta tabla por FK.

#### `game_favorites`

**Propósito.** Juegos favoritos por perfil; alimenta el conteo global por juego que muestran las
tarjetas, la ficha de juego y el panel admin, y el estado del botón de favorito. El sitio público no
tiene carrusel de favoritos.

**PK/FK.** `PRIMARY KEY (profile_id, game_id)`; `profile_id` y `game_id` con FK `ON DELETE CASCADE`.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `profile_id` | TEXT | NO | FK a `profiles.id`. |
| `game_id` | TEXT | NO | FK a `games.id`. |
| `created_at` | TEXT | NO | ISO-8601 UTC; lo pone la app o el fixture. |

**Restricciones e índices.** PK compuesta (evita duplicados, sirve búsquedas por perfil) y
`game_favorites_game_id_idx` para agregar por juego.

**Uso.** `getCatalogData` lee toda la tabla (sin filtro por perfil) para ranking; `getCurrentProfile`
aporta el perfil; `toggleGameFavoriteAction` inserta o borra; el seed inserta 15 filas.

### 3.3 Inventario

#### `pc_boxes`

**Propósito.** Los 12 puestos físicos: lado A/B por número 1-6.

**PK/FK.** `id TEXT PRIMARY KEY` (`A1`...`B6`); `UNIQUE (side, number)`.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `id` | TEXT | NO | Identificador visible; codifica side+number (redundancia, ver N4). |
| `side` | TEXT | NO | `CHECK (side IN ('A','B'))`. |
| `number` | INTEGER | NO | `CHECK (number BETWEEN 1 AND 6)`. |

**Restricciones e índices.** PK, `UNIQUE(side, number)` y un máximo estructural de 12 filas por los
dos CHECK. No hay `is_active` (previsto en 0011).

**Uso.** `getCalendarData` lee ordenado por `side, number`; el seed inserta 12 boxes. Las reservas y
el mantenimiento lo referencian con FK.

#### `box_maintenance`

**Propósito.** Cabecera de un bloqueo de mantenimiento: fecha e intervalo.

**PK/FK.** `id TEXT PRIMARY KEY`; sin FKs salientes.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `id` | TEXT | NO | ID semántico en fixtures (`maintenance-b6-dec-19`). |
| `date` | TEXT | NO | `YYYY-MM-DD`. |
| `start_time` / `end_time` | TEXT | NO | `HH:mm`. |

**Restricciones e índices.** Solo PK. Sin índice por `date`, sin `created_at`, sin `reason` ni
`created_by` (previstos en 0003/0004).

**Uso.** `getCalendarData` lee todo o `WHERE date >= today`; el seed inserta 1 bloque.

#### `maintenance_boxes`

**Propósito.** Detalle del mantenimiento: qué boxes afecta cada bloque.

**PK/FK.** `PRIMARY KEY (maintenance_id, box_id)`; `maintenance_id` con FK `ON DELETE CASCADE`;
`box_id` con FK a `pc_boxes` sin cascada (restrictiva por defecto).

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `maintenance_id` | TEXT | NO | FK a `box_maintenance.id`. |
| `box_id` | TEXT | NO | FK a `pc_boxes.id`. |

**Restricciones e índices.** PK compuesta. No hay índice por `box_id`, que es justo la columna que
usará la consulta de disponibilidad.

**Uso.** `getCalendarData` lee toda la tabla y agrupa en memoria; el seed inserta 1 fila.

### 3.4 Reservas y juego

#### `reservations`

**Propósito.** Cabecera de la reserva: intervalo, organizador, estado, método de pago, snapshot de
precio y origen. Es la entidad central del negocio.

**PK/FK.** `id TEXT PRIMARY KEY`; `organizer_profile_id TEXT NOT NULL REFERENCES profiles(id)` sin
cascada.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `id` | TEXT | NO | UUID para reservas reales; IDs semánticos en fixtures. |
| `date` | TEXT | NO | Fecha de inicio `YYYY-MM-DD`. |
| `start_time` / `end_time` | TEXT | NO | `HH:mm`; `end_time` es derivable de start + duration. |
| `duration_hours` | INTEGER | NO | `CHECK (> 0)`; no hay CHECK contra end_time. |
| `organizer_profile_id` | TEXT | NO | FK a `profiles.id`; quién reserva. |
| `status` | TEXT | NO | `CHECK` en `pending_payment`, `reserved`, `occupied`, `completed`, `cancelled`. |
| `payment_method` | TEXT | SÍ | `CHECK` en `cash` o `transfer`; **no** admite `mercadopago` todavía (0003). |
| `hourly_price_ars` | INTEGER | NO | `CHECK (>= 0)`; precio aplicado al crear. |
| `total_price_ars` | INTEGER | NO | `CHECK (>= 0)`; snapshot; no se recalcula. |
| `source` | TEXT | NO | `CHECK` en `online` o `admin`. |
| `created_at` | TEXT | NO | ISO-8601 UTC. |

**Restricciones e índices.** `reservations_date_idx`, `reservations_organizer_idx`. No hay índice por
`status` (aún no se filtra por estado). Faltan `updated_at`, `cancelled_at`, `visibility`,
`payment_status` y `end_date` (0003).

**Uso.** `getCalendarData` la lee completa (o desde hoy) y expone organizador e integrantes (C2); el
seed inserta 4 filas. Desde F1, `lib/reservations/service.ts` (`createReservation`) escribe la reserva
junto con jugadores, boxes y slots en una sola transacción, y el panel local (`admin/`) las crea. El
formulario público sigue siendo de prueba y no persiste.

#### `reservation_players`

**Propósito.** Roster de la reserva, con posición estable para mapear jugador con box.

**PK/FK.** `PRIMARY KEY (reservation_id, profile_id)`; `UNIQUE (reservation_id, position)`;
`reservation_id` con FK `ON DELETE CASCADE`; `profile_id` con FK restrictiva.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `reservation_id` | TEXT | NO | FK a `reservations.id`. |
| `profile_id` | TEXT | NO | FK a `profiles.id`; integrante. |
| `position` | INTEGER | NO | `CHECK (>= 0)`; por convención el organizador va en 0. |

**Restricciones e índices.** PK y UNIQUE por posición. No hay índice por `profile_id` (historial por
jugador) ni CHECK de contigüidad. No se exige que el organizador esté en el roster.

**Uso.** `getCalendarData` lee con `ORDER BY position` (orden global, ver I6); el seed inserta 11
filas, siempre con el organizador primero.

#### `reservation_boxes`

**Propósito.** Boxes asignados a una reserva, con posición paralela al roster.

**PK/FK.** `PRIMARY KEY (reservation_id, box_id)`; `UNIQUE (reservation_id, position)`;
`reservation_id` con FK `ON DELETE CASCADE`; `box_id` con FK restrictiva.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `reservation_id` | TEXT | NO | FK a `reservations.id`. |
| `box_id` | TEXT | NO | FK a `pc_boxes.id`. |
| `position` | INTEGER | NO | `CHECK (>= 0)`; se usa para emparejar con `reservation_players.position`. |

**Restricciones e índices.** PK, UNIQUE por posición, sin índice por `box_id`. No hay
`player_profile_id`: el vínculo box-jugador es por orden de array en el cliente, no por FK (0008 lo
propone).

**Uso.** `getCalendarData` lee con `ORDER BY position`; el seed inserta 11 filas. La consulta de
disponibilidad futura necesitará un índice por `box_id` (o apoyarse en `reservation_slots`).

#### `reservation_slots`

**Propósito.** **Candado de franjas**: la fuente de verdad de ocupación. Cada fila es una franja
`(fecha, box, hora)` reclamada por una reserva. La PK es el mecanismo anti-doble-reserva.

**PK/FK.** `PRIMARY KEY (date, box_id, slot_start)`; `reservation_id` con FK `ON DELETE CASCADE`;
`box_id` con FK restrictiva. Índice `reservation_slots_reservation_idx`.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `date` | TEXT | NO | Fecha calendario real de la franja (`YYYY-MM-DD`). |
| `box_id` | TEXT | NO | FK a `pc_boxes.id`. |
| `slot_start` | TEXT | NO | `HH:mm`; sin CHECK de formato ni de alineación con `slot_duration_minutes`. |
| `reservation_id` | TEXT | NO | FK a `reservations.id`; dueño del bloqueo. |

**Restricciones e índices.** La PK compuesta garantiza que dos reservas no puedan reclamar la misma
franja. No hay trigger que valide que el box pertenezca a `reservation_boxes` ni que `slot_start`
caiga en la grilla; tampoco hay limpieza automática al cancelar.

**Uso.** El seed carga 13 filas. Desde F1, `lib/reservations/service.ts` inserta y borra estas franjas
dentro de la transacción de `createReservation` (claim atómico: la violación de PK se traduce en
`409`) y `lib/reservations/read.ts` (`getAvailability`) las lee. El calendario público todavía calcula
la ocupación en el cliente a partir de `reservations` y `reservation_boxes`, sin usar
`getAvailability`.

#### `play_sessions`

**Propósito.** Registro de tiempo jugado por perfil, juego, reserva y box. Es analítica/historial, no
participa del booking.

**PK/FK.** `id TEXT PRIMARY KEY`; FKs a `profiles`, `games`, `reservations` y `pc_boxes` (todas sin
cascada).

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `id` | TEXT | NO | ID semántico en el fixture. |
| `profile_id` | TEXT | NO | FK a `profiles.id`. |
| `game_id` | TEXT | NO | FK a `games.id`. |
| `reservation_id` | TEXT | NO | FK a `reservations.id`; impide sesiones sin reserva (walk-in). |
| `date` | TEXT | NO | `YYYY-MM-DD`. |
| `duration_minutes` | INTEGER | NO | `CHECK (> 0)`. |
| `box_id` | TEXT | NO | FK a `pc_boxes.id`. |

**Restricciones e índices.** Solo PK; sin índices por `profile_id`, `game_id` ni `reservation_id`.
No hay CHECK de coherencia con la reserva (que el box o el perfil pertenezcan a ella).

**Uso.** El seed inserta 1 fila (`play-session-jose-cs2`); **ningún código la lee**. Es una tabla
muerta hoy (ver N3).

### 3.5 Operación y configuración

#### `site_settings`

**Propósito.** Configuración global del sitio: horario de apertura/cierre y duración de la franja.
Singleton de una sola fila.

**PK/FK.** `id INTEGER PRIMARY KEY CHECK (id = 1)`; sin FKs.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `id` | INTEGER | NO | Fijo en 1. |
| `opening_time` | TEXT | NO | `HH:mm`. |
| `closing_time` | TEXT | NO | `HH:mm`; sin CHECK `closing > opening`. |
| `slot_duration_minutes` | INTEGER | NO | `CHECK (> 0)`; hoy 60. |
| `allow_admin_extra_hours` | INTEGER | NO | `CHECK (0,1)`; **no se lee en ningún lado**. |

**Restricciones e índices.** Solo PK. Sin `updated_at` ni `transfer_alias` (0003).

**Uso.** `getCalendarData` lee opening/closing/slot; el seed inserta la fila con
`allowAdminExtraHours: true`. `allow_admin_extra_hours` es deuda muerta (N3).

#### `database_seeds`

**Propósito.** Marca de seed aplicado, para que `setup-db` no reinserte fixtures en cada build.

**PK/FK.** `name TEXT PRIMARY KEY`; sin FKs.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `name` | TEXT | NO | Hoy solo `initial-nac-fixtures`. |
| `applied_at` | TEXT | NO | ISO-8601 UTC. |

**Uso.** `setup-db.ts` consulta e inserta. Un solo nombre y sin checksum del contenido: cambiar
`seed.ts` no reaplica nada (N10).

#### `schema_migrations`

**Propósito.** Registro de migraciones aplicadas. La crea el runner, no una migración.

**PK/FK.** `name TEXT PRIMARY KEY`; sin FKs.

| Columna | Tipo | Nulo | Notas |
|---|---|---|---|
| `name` | TEXT | NO | Nombre de archivo (`0001_initial.sql`). |
| `applied_at` | TEXT | NO | ISO-8601 UTC. |

**Uso.** Solo `scripts/setup-db.ts`. Dos filas en la base local. No guarda checksum ni versión de
esquema, así que editar una migración ya aplicada no se detecta (C5).

## 4. Relaciones y cardinalidades

La tabla resume cada relación, su cardinalidad real y **quién la hace cumplir**. "FK" significa que
la base la impone; "app" que solo la convención o el servicio la respetan (y hoy, en reservas, el
servicio todavía no existe).

| Relación | Cardinalidad | Implementación | Nota |
|---|---|---|---|
| `profiles` - `auth_accounts` | 1 a 0..1 | FK `profile_id` PK, `ON DELETE CASCADE` | Los perfiles demo no tienen credenciales; por eso es 0..1. |
| `profiles` - `auth_sessions` | 1 a 0..N | FK `profile_id`, cascada | Sesiones vencidas no se borran hasta el logout. |
| `profiles` - `email_verification_tokens` | 1 a 0..N | FK `profile_id`, cascada | Puede haber varios tokens vigentes. |
| `games` - `platforms` | N a N | `game_platforms` (PK compuesta, FKs en cascada) | Un juego puede estar en varias tiendas. |
| `games` - `game_team_formats` / `game_perspectives` | 1 a 0..N | FK `game_id`, cascada, PK `(game_id, position)` | Posición ordena; no hay mínimo de filas. |
| `profiles` - `games` (favoritos) | N a N | `game_favorites` (PK compuesta, cascada) | Ranking global por juego; se lee sin filtrar por perfil. |
| `pricing_tiers` - `reservations` | 1 a N (lógica) | **Sin FK**; snapshot en la reserva | Correcto: editar la tarifa no debe reescribir reservas. |
| `pc_boxes` - `box_maintenance` | N a N | `maintenance_boxes` (PK compuesta) | `box_id` sin cascada: no se puede borrar un box en mantenimiento. |
| `reservations` - `pc_boxes` (asignación) | N a N | `reservation_boxes` (PK, UNIQUE posición) | Falta el vínculo explícito box-jugador (0008). |
| `reservations` - `profiles` (roster) | N a N | `reservation_players` (PK, UNIQUE posición) | El organizador también suele estar en el roster, pero no se exige. |
| `profiles` - `reservations` (organizador) | 1 a 0..N | FK `organizer_profile_id` | Sin cascada: preserva historia; no hay baja de perfil. |
| `reservations` - `reservation_slots` | 1 a 0..N | FK `reservation_id`, cascada | En la práctica debería ser 1 a exactamente `duration_hours x boxes`. |
| `pc_boxes` - `reservation_slots` | 1 a 0..N | FK `box_id` | Un box acumula franjas de muchas reservas en el tiempo. |
| `reservations` - `play_sessions` | 1 a 0..N | FK `reservation_id` | `NOT NULL`: no hay sesiones walk-in. |
| `profiles` / `games` / `pc_boxes` - `play_sessions` | 1 a 0..N | FKs | Sin cascada; hoy no hay lecturas. |
| `site_settings` | 1 fila | `CHECK (id = 1)` | Singleton por convención, no por trigger. |
| `database_seeds`, `schema_migrations` | independientes | PK `name` | Marcas de infraestructura. |

**Lo que la base no puede garantizar.** Que una reserva tenga al menos un jugador y un box, que la
cantidad de jugadores coincida con la de boxes y con el tier, que el organizador esté en el roster, que
`total_price_ars = hourly_price_ars * duration_hours`, que `end_time` cierre con `duration_hours` y que
cada slot corresponda a un box de la reserva. Todo eso vive (o vivirá) en el servicio de reservas; el
esquema actual no lo refuerza con CHECK ni triggers.

**Lectura pública.** `getCalendarData` entrega perfiles, reservas e integrantes a cualquier visitante,
sin `visibility` ni filtro por sesión. Es la relación más expuesta hoy y no está mediada por la base
(hallazgo C2).

## 5. Revisión de diseño

Método: contraste del DDL con el uso real en `lib/` y `app/`, el driver y el runner, más
introspección de la base local. La prioridad es de negocio: **crítico** = bloquea un lanzamiento con
datos reales o puede producir pérdida/exposición; **importante** = deuda que se paga caro si se
posterga; **deseable** = mejora barata sin urgencia.

### 5.1 Fortalezas

- **Integridad declarativa amplia.** Casi todos los enums tienen `CHECK` (rol, estado, método de pago,
  origen, lado, curva de aprendizaje), y los importes y duraciones tienen `CHECK` de rango. Es más de
  lo que suele verse en un esquema inicial.
- **Identidad separada de credenciales.** `profiles` (persona) y `auth_accounts` (credenciales) se
  relacionan 1 a 0..1; los perfiles demo existen sin cuenta. Esa separación es correcta y facilita
  migrar de proveedor de auth.
- **Secretos bien guardados.** Contraseñas scrypt con salt por usuario, sesiones y tokens de
  confirmación como SHA-256; la cookie es HttpOnly. El diseño de seguridad es sólido.
- **Cascadas con criterio.** Los datos de autenticación y los hijos de catálogo se borran en cascada;
  las referencias a perfiles, reservas y boxes desde la historia son restrictivas. La base protege el
  historial.
- **Join tables bien hechas.** `game_platforms`, `game_favorites`, `maintenance_boxes`,
  `reservation_players` y `reservation_boxes` usan PK compuestas; las dos últimas agregan `position`
  con UNIQUE por padre.
- **Snapshot de precio.** `reservations.hourly_price_ars` y `total_price_ars` congelan el precio
  aplicado, y ninguna FK apunta a `pricing_tiers`. Es la decisión correcta para un negocio que cambia
  tarifas.
- **La primitiva anti-doble-reserva existe y es la correcta.** PK `(date, box_id, slot_start)` en
  `reservation_slots` es exactamente el candado que el diseño de reservas necesita.
- **Convenciones consistentes.** Dinero entero en ARS, fechas ISO, `_id`/`_at`, plurales, y catálogo
  con `is_active` en vez de borrados físicos.
- **Índices alineados a las lecturas de hoy.** `reservations(date)`, `reservations(organizer)`,
  `game_favorites(game_id)`, `auth_sessions(expires_at)` y la PK de slots cubren las consultas
  actuales y la futura consulta de disponibilidad.

### 5.2 Hallazgos críticos

| ID | Hallazgo | Por qué importa | Arreglo sugerido |
|---|---|---|---|
| **C1** | **El seed demo corre en producción.** `prebuild` ejecuta `db:setup`, que inserta 7 perfiles demo, 4 reservas, 15 favoritos y 1 mantenimiento en la base Turso la primera vez. | El calendario público muestra reservas y nicks ficticios como si fueran reales; los reportes y la ocupación quedan contaminados desde el día uno. La marca `database_seeds` impide corregirlo con otro seed. | Condicionar el seed con una variable explícita (`SEED_DEMO=1`) y excluirlo de `prebuild` en producción; o separar `db:migrate` de `db:seed:demo`. Documentar el borrado de filas demo antes del lanzamiento. |
| **C2** | **El calendario público expone el directorio completo.** `getCalendarData` devuelve todos los `profiles` (incluido el admin), `inviteOptions` con perfiles reales y todas las reservas con organizador e integrantes; el cliente muestra el nick de cada box ocupado. | Un visitante anónimo obtiene usernames reales, quién juega, cuándo y en qué PC. Es enumeración de usuarios y un problema de privacidad, no solo de UI. | Servir disponibilidad sin identidades ("Reservada"), exigir sesión para `playerOptions`/`inviteOptions`, y filtrar por `visibility` en una capa de lectura única (como propone el diseño de reservas). |
| **C3** | **La primitiva anti-doble-reserva no se usa.** `reservation_slots` solo la escribe el seed; ningún código de runtime la lee ni la escribe, y la ocupación se calcula en el cliente desde `reservations`. | La invariante central del negocio es hoy aspiracional. Cuando se conecte el formulario, si no se implementa el claim atómico, dos usuarios podrán reservar el mismo box. | Implementar la creación con `transaction("write")` y el claim de slots como último paso (diseño de reservas, secciones 1-2), con test de concurrencia. No usar `batch()` para el claim. |
| **C4** | **Los espacios de nombres de username están separados.** Hay dos índices únicos parciales (`is_demo=0` y `is_demo=1`), así que un usuario real puede registrarse como `admin`, `juan` o cualquier nick demo. | El registro solo comprueba el espacio real: el nick demo sigue libre. Se generan dos "admin" en la base, ambigüedad en el calendario, en soporte y en cualquier operación por nick; el costo de corregirlo crece con cada alta real. | Un único índice único global sobre `lower(username)` (o reservar los nicks demo) y validar el alta contra ambos espacios. Hacerlo **antes** de habilitar el registro en producción. |

### 5.3 Hallazgos importantes

| ID | Hallazgo | Por qué importa | Arreglo sugerido |
|---|---|---|---|
| **I1** | **Fechas y horas son TEXT sin CHECK de formato.** `date`, `start_time`, `end_time` y `slot_start` no validan `YYYY-MM-DD` ni `HH:mm`. | La comparación es lexicográfica: `"9:00"` ordena después de `"10:00"` y una fecha sin cero a la izquierda rompe los rangos. Basta un import o un admin externo para meter datos que el resto del sistema no puede ordenar. | `CHECK` con `GLOB` de formato (`[0-9][0-9]:[0-9][0-9]`) en las columnas nuevas o en el rebuild; normalizar en el servicio y testear el padding. |
| **I2** | **El runner parte por `;` y no guarda checksum.** `split(";")` rompe triggers, cuerpos `BEGIN ... END` y literales con punto y coma; editar una migración ya aplicada no se detecta. | La próxima migración es un **rebuild** de `reservations` (0003) con `PRAGMA` y posibles triggers: el runner actual es el eslabón más frágil justo cuando más se lo necesita. | Usar un parser/statement splitter real (o `database.exec` por archivo), guardar `checksum` en `schema_migrations` y fallar si el archivo cambió; agregar un modo `--dry-run`. |
| **I3** | **No hay auditoría ni `updated_at`.** `profiles` y `reservations` solo tienen `created_at`; el catálogo no tiene timestamps; no hay historial de estados ni `created_by`. | No se puede responder quién canceló, quién confirmó un pago o cuándo cambió un precio. Para caja y reclamos es información indispensable. | `updated_at` en las tablas mutables y `reservation_status_events` con actor y timestamp (ya diseñada para 0007). |
| **I4** | **`payment_method` no admite `mercadopago`.** El CHECK actual solo permite `cash` y `transfer`. | El flujo de pago online del plan F1 no se puede persistir sin rebuild. Es una limitación conocida, pero hoy el esquema está un paso atrás del diseño. | 0003: rebuild de `reservations` con `('mercadopago','transfer','cash')` y `payment_status` separado. |
| **I5** | **Faltan índices para las consultas del plan.** `maintenance_boxes(box_id)`, `box_maintenance(date)`, `reservation_players(profile_id)`, `reservation_boxes(box_id)` y todas las de `play_sessions`. | La consulta de disponibilidad (NOT EXISTS sobre slots y mantenimiento) y el historial por jugador van a escanear tablas. Con 12 boxes y pocas reservas no duele; con meses de historia sí. | Índices en 0003/0004 según el plan (ya listados en `reservations-backend.md`, sección 8). |
| **I6** | **`ORDER BY position` sin la clave del padre.** `getCatalogData` ordena formatos/perspectivas solo por `position`; `getCalendarData` ordena roster y boxes solo por `position`. | El orden dentro de cada juego/reserva no está garantizado por SQL. El calendario empareja jugador y box por índice de array: si el orden se mezcla, muestra el nick equivocado en una PC. | Ordenar por `(game_id, position)` y `(reservation_id, position)`; agregar un test que verifique el mapeo box-jugador. |
| **I7** | **Invariantes cruzadas solo en la app.** No se exige jugadores = boxes = tier, organizador en el roster, `total = hourly * duration`, `end_time` coherente, ni que los slots pertenezcan a los boxes de la reserva. | Cualquier bug o escritura manual deja una reserva inconsistente que el calendario y la caja no pueden reconciliar. | Validar en el servicio y, donde se pueda, con CHECK/trigger; tests de integridad por reserva. |
| **I8** | **No hay baja lógica de perfiles.** `profiles` no tiene `is_active`/`deleted_at` y las FKs desde reservas y roster son restrictivas. | Un pedido de baja o un perfil duplicado no se puede resolver sin borrar historia o dejar la fila para siempre. | `is_active`/`deleted_at` y anonimización de PII conservando IDs; definir política de retención. |
| **I9** | **La aplicación de FKs depende del driver.** El driver local hace `PRAGMA foreign_keys = ON`; el remoto no lo ejecuta y el default de Turso/libSQL no está verificado en este repo. | La misma migración o escritura puede violar FKs en producción sin error y pasar los tests locales. | Ejecutar `PRAGMA foreign_keys = ON` en cada conexión remota (si el servidor lo permite) y verificarlo con un test de FK contra Turso. |
| **I10** | **`position` no es único y el backfill de 0002 usa IDs de fixture.** En una base nueva el orden real lo pone el seed; cualquier fila agregada por SQL queda en 0 y empata. | El orden del catálogo es arbitrario ante empates; el `CASE` de 0002 solo sirve para una actualización desde la base vieja. | Índice único por `position` (o `(parent_id, position)`) y backfill determinista por nombre/fecha, no por ID. |

### 5.4 Mejoras deseables

| ID | Hallazgo | Por qué importa | Arreglo sugerido |
|---|---|---|---|
| **N1** | Sin `UNIQUE (game_id, format)` ni `(game_id, perspective)`. | Se pueden duplicar "5v5" o "FPS" en el mismo juego; el catálogo los muestra repetidos. | Índice único por `(game_id, valor)` y conservar `position` solo para ordenar. |
| **N2** | La reserva no guarda `player_count`/tier aplicado. | El precio queda, pero no se puede reconstruir qué tarifa se usó si dos tiers comparten importe o si el precio cambió. | Columna `pricing_player_count` (snapshot) en el rebuild de 0003. |
| **N3** | Esquema muerto: `site_settings.allow_admin_extra_hours` y `play_sessions` no se leen en runtime. | Confunden a quien lee el esquema y sugieren features que no existen. | Documentarlas como reservadas o eliminarlas en una migración de limpieza; no dejarlas sin dueño. |
| **N4** | `pc_boxes.id` codifica `side` y `number` (`A1`) sin CHECK de coherencia. | Un `id` que no coincida con sus columnas rompe el mapeo y los reportes. | CHECK `id = side || number` o generar el ID desde las columnas. |
| **N5** | `MockProfile.email` existe en `types.ts` pero no hay columna `profiles.email`. | El tipo promete un dato que la tabla no guarda; el seed lo ignora y el correo vive en `auth_accounts`. | Quitar `email` de `MockProfile` o documentar que solo aplica a cuentas reales. |
| **N6** | El seed genera slots con un loop de `durationHours` pasos de `slot_duration_minutes`. | Hoy funciona porque la franja es de 60 minutos; con franjas de 30 o 45 reclamaría menos slots de los necesarios. | Calcular `duration_hours * 60 / slot_duration_minutes` franjas. |
| **N7** | El fixture `reservation-completed-solo` tiene `status = 'reserved'`. | El nombre y la sesión de juego sugieren `completed`; los datos de ejemplo enseñan un estado inconsistente. | Corregir el fixture o renombrarlo. |
| **N8** | Sin índice para `ORDER BY username` en `profiles`. | Hoy son 7 filas; con cientos de cuentas el listado ordena en memoria. | Aprovechar el índice parcial o agregar uno por `username` si el listado crece. |
| **N9** | Las sesiones vencidas no se barren. | `auth_sessions` crece indefinidamente; el índice por `expires_at` ayuda a limpiar pero nadie lo usa. | Barrido perezoso o job periódico `DELETE WHERE expires_at < now`. |
| **N10** | El seed es de una sola pasada y sin checksum. | Cambiar `seed.ts` no actualiza la base; `INSERT OR IGNORE` oculta diferencias y borrar un fixture no lo quita. | Versionar seeds (`initial-nac-fixtures-v2`) o un comando de re-seed explícito e idempotente por clave. |

### 5.5 Temas puntuales

#### Normalización y join tables

El esquema está en tercera forma normal en lo esencial: no hay grupos repetidos, cada hecho vive en
una tabla y las relaciones N a N usan tablas puente con PK compuesta. Las dos decisiones que más se
discuten:

- **Formatos y perspectivas como tablas hijas** (en vez de JSON o una columna separada por comas) es
  lo correcto: se ordenan, se indexan y se pueden filtrar. El precio es dos joins y dos tablas más.
- **`reservation_players` + `reservation_boxes` por separado** es correcto para el modelo actual (un
  box por jugador), pero deja el vínculo box-jugador **implícito por posición**. La alternativa
  normalizada es `reservation_box_players (reservation_id, box_id, profile_id)`, que expresa un box
  compartido o un jugador con varios boxes y no depende del orden. Para v1 alcanza con
  `reservation_boxes.player_profile_id` (0008), pero conviene decidirlo antes de escribir el servicio.

No hay redundancia grave. Las duplicaciones que existen son deliberadas (precio congelado) o
inofensivas (`end_time` derivable, `pc_boxes.id` que codifica side+number).

#### IDs, timestamps y booleanos

- **IDs `TEXT`.** Los slugs del catálogo son legibles y estables; los UUID de usuarios y reservas
  funcionan bien en un esquema replicado porque no dependen de una secuencia central. El costo es
  índices más grandes. La debilidad es que un slug **deriva del título**: si mañana se renombra un
  juego, el ID queda desalineado (no rompe nada, pero confunde). Los IDs semánticos de fixtures
  (`reservation-pending-team-5`) son útiles para depurar y peligrosos si se confunden con datos
  reales.
- **Timestamps `TEXT` ISO-8601 UTC.** Ordenan lexicográficamente y son legibles; el costo es que la
  base no valida el formato ni la zona. Todos los escribe la app con `toISOString()`, así que hoy son
  consistentes. No hay `DEFAULT` en la base: una inserción manual sin `created_at` falla, lo cual es
  aceptable.
- **Booleanos `INTEGER`.** Es el idioma de SQLite y todos tienen `CHECK (0,1)`. Correcto. No se usan
  tablas `STRICT`, así que una columna `INTEGER` puede guardar texto si una migración lo permite; es
  una mejora opcional, no un problema actual.
- **`COLLATE NOCASE`.** Está en el índice de username y en la columna email, pero no en la columna
  `username`. Las consultas que comparan username deben recordar el `COLLATE` (el login lo hace). Un
  `COLLATE NOCASE` a nivel de columna sería más difícil de olvidar.

#### El índice parcial de username y el espacio demo

El par de índices parciales (`WHERE is_demo = 0` / `= 1`) implementa dos directorios separados. La
intención es buena: los fixtures no bloquean nicks reales. El efecto secundario es que **la unicidad
no es global** (C4): un usuario real puede registrarse como `admin` porque el chequeo de alta solo
mira el espacio real. Además, `profiles.username` no es único en general, así que cualquier código
futuro que resuelva un perfil por nick (invitaciones, soporte, plantillas de mensajes) necesita
`is_demo` para desempatar. Es una decisión para tomar ahora: unicidad global con nicks demo
reservados, o un prefijo/namespace explícito para demo (por ejemplo `demo_`), no dos índices que
permiten colisión.

#### `reservation_slots` como primitiva anti-doble-reserva

La PK `(date, box_id, slot_start)` es la pieza más valiosa del esquema y la más subutilizada. Cuando
se implemente el alta:

- El claim debe ser el **último** paso de una transacción `write`; una violación de PK aborta todo.
- `cancelar` debe **borrar** las filas (el slot es un candado, no un historial); `completed` las
  conserva.
- Falta un CHECK de formato/alineación de `slot_start`, y un trigger (o validación de servicio) que
  impida insertar un slot para un box que no está en `reservation_boxes`.
- El mantenimiento **no** está en slots: hay que revalidarlo dentro de la transacción, como indica el
  diseño de reservas.

Sin esas piezas, la tabla es correcta pero inerte: hoy solo la escribe el seed (C3).

#### FKs y `PRAGMA foreign_keys`

La cobertura de FKs es buena: todas las relaciones importantes están declaradas y las acciones de
borrado son razonables. Dos matices:

1. El `PRAGMA foreign_keys = ON` vive en el driver **local**; el remoto no lo ejecuta. Si Turso no lo
   tiene activo por defecto, las FKs no se aplican en producción (I9).
2. No se usan FKs diferidas ni `ON UPDATE`; para el rebuild de 0003/0010 hará falta
   `PRAGMA defer_foreign_keys` o el orden correcto de create/copy/drop.

#### Índices: presentes vs. faltantes

| Tabla | Índice | Columnas | Sirve a | Veredicto |
|---|---|---|---|---|
| `profiles` | `profiles_real_username_unique` | `username` (parcial, NOCASE) | login / alta | Correcto |
| `profiles` | `profiles_demo_username_unique` | `username` (parcial, NOCASE) | fixtures | Correcto, pero habilita C4 |
| `auth_sessions` | `auth_sessions_profile_id_idx` | `profile_id` | sesiones por perfil | Correcto |
| `auth_sessions` | `auth_sessions_expires_at_idx` | `expires_at` | barrido / validación | Correcto; falta el barrido |
| `email_verification_tokens` | `..._profile_id_idx` | `profile_id` | tokens por perfil | Correcto |
| `game_favorites` | `game_favorites_game_id_idx` | `game_id` | ranking por juego | Correcto |
| `pricing_tiers` | `pricing_one_featured_tier` | `is_featured` (parcial) | un solo destacado | Correcto |
| `reservations` | `reservations_date_idx` | `date` | calendario / rango | Correcto |
| `reservations` | `reservations_organizer_idx` | `organizer_profile_id` | historial del organizador | Correcto |
| `reservation_slots` | PK + `..._reservation_idx` | `(date, box_id, slot_start)` / `reservation_id` | disponibilidad / limpieza | Correcto |
| `box_maintenance` | **falta** | `date` | `WHERE date >= today` | Faltante (I5) |
| `maintenance_boxes` | **falta** | `box_id` | disponibilidad por box | Faltante (I5) |
| `reservation_players` | **falta** | `profile_id` | historial / "mis reservas" | Faltante (I5) |
| `reservation_boxes` | **falta** | `box_id` | disponibilidad / historial por PC | Faltante (I5) |
| `play_sessions` | **falta todo** | `profile_id`, `reservation_id`, `game_id` | analítica futura | Faltante (I5) |

Los índices actuales cubren bien las lecturas de hoy. Las ausencias se notan recién con la consulta
de disponibilidad y el historial del plan F1/F5, no con los fixtures actuales.

#### Auditoría

No hay `updated_at` en ninguna tabla, ni historial de estados, ni `created_by` en reservas,
mantenimiento o catálogo. La única traza es `created_at` en perfiles y reservas. Para un negocio que
cobra, cancela y devuelve, esto es el gap funcional más caro después de C3: sin historial no se puede
reconstruir una caja ni defender una disputa. La solución ya está diseñada
(`reservation_status_events`, 0007) y debería entrar junto con la primera escritura real.

#### Desnormalización: snapshots de precio

`hourly_price_ars` y `total_price_ars` en `reservations` son denormalización **correcta y
necesaria**: una reserva es un contrato con el precio del momento. Guardar solo el `player_count` y
hacer join contra `pricing_tiers` haría que un cambio de tarifa reescribiera el pasado. La misma
lógica aplica a `final_amount_ars` en 0003. Lo único que falta es el `player_count` aplicado (N2),
para poder auditar la tarifa sin inferirla del importe. `end_time` también es derivable; se acepta
como comodidad, pero conviene un CHECK o un test que lo mantenga coherente.

#### Privacidad

Con cuentas reales, `profiles` contiene nombre completo y teléfono, y `auth_accounts` el correo. Hoy
el calendario público no muestra nombre ni teléfono, pero sí **usernames** y la composición de cada
reserva (C2). No hay política de retención, anonimización ni borrado (I8). Antes de habilitar el
registro en producción conviene decidir: qué ve un visitante, qué ve un jugador de la reserva, qué ve
el admin, y cuánto tiempo se conservan los datos de una cuenta inactiva.

#### El patrón `is_demo`

Es simple y funciona para el prototipo, pero mezcla dos poblaciones en las mismas tablas:

- Los fixtures **se leen como datos reales** en catálogo, calendario y reportes (C1).
- El seed se ejecuta en cada build de producción; inserta solo la primera vez, protegido por `database_seeds`.
- La separación de nicks no es global (C4) y los perfiles demo aparecen en `playerOptions` (el
  selector de jugadores los ofrece; el servicio futuro debe filtrar `is_demo = 0`).
- Borrar los demo requiere identificar filas por la bandera en todas las tablas hijas, no hay un
  comando.

Para producción, la alternativa más limpia es una base de demo separada (o un `SEED_DEMO` apagado) y
**cero** filas demo en la base real; si se quieren conservar para una vitrina, un prefijo de nick y un
flag de visibilidad, no compartir tablas transaccionales.

#### Runner de migraciones y seed

- `split(";")` es aceptable para 0001/0002 (DDL simple) pero no para triggers, rebuilds con
  `PRAGMA`, ni literales con `;` (I2).
- No hay checksum: editar una migración aplicada no se detecta; el esquema real y el repo pueden
  divergir en silencio.
- El `batch` es atómico por archivo en local; en remoto depende de `batch(..., "write")`. No hay
  migraciones hacia atrás ni `--dry-run`.
- El seed es de una sola pasada, sin versión ni checksum (N10), y `INSERT OR IGNORE` oculta
  colisiones en vez de reportarlas.

## 6. Qué falta respecto del plan F1

El plan de `docs/design/reservations-backend.md` (migraciones 0003-0011) cierra una parte de los
hallazgos, pero **no todos**. Esta tabla separa lo que ya está planificado de lo que sigue siendo una
decisión abierta.

> **Números desfasados (2026-12-07).** La tabla conserva la numeración del plan original. Los
> archivos `0004`–`0011` reales pertenecen a otras features (ver el estado de migraciones al inicio);
> solo `0003_reservation_support` coincide y está aplicada. Las filas pendientes deben renumerarse.

| Migración | Qué agrega | Hallazgos que toca | Fase | Estado |
|---|---|---|---|---|
| `0003_reservation_support` | Rebuild de `reservations`: `payment_method` con `mercadopago`, `visibility`, `end_date`, `payment_status`, `final_amount_ars`, `extras_total_ars`, columnas de auditoría e índices; `site_settings.transfer_alias`. | I1 (nuevas columnas con CHECK), I3 (parcial), I4, I7 (parcial) | F1 | Planificada |
| `0004_api_tokens` | Tokens del admin externo. | I3 (actor de API), seguridad de F2 | F2 | Planificada |
| `0005_payments_mercadopago` | `payments`, `payment_events`, `refunds`, `reservation_extras`. | I3 (cobros y devoluciones), I7 (caja) | F1/F3 | Planificada |
| `0006_daily_close` | `daily_closes` y `daily_close_lines`. | I3 (cierre), I7 | F3 | Planificada |
| `0007_reservation_status_events` | Historial de estados con actor y token. | I3 | F5 | Planificada |
| `0008_reservation_boxes_player` | `player_profile_id` en `reservation_boxes` y backfill. | I7, normalización box-jugador | F5 (opcional) | Planificada |
| `0010_no_show_rebuild` | `no_show` en el CHECK de estado. | Máquina de estados | F5 | Planificada |
| `0011_pc_boxes_active` | `is_active` en `pc_boxes`. | I8 (inventario), no personas | F5 (opcional) | Planificada |

**Lo que el plan no cubre** y hay que decidir antes de F1:

- **C1 (seed demo en producción).** No es una migración: es el runner y el deploy.
- **C2 (PII en el calendario).** Es la capa de lectura (`lib/reservations/read.ts`), no el esquema.
- **C4 (unicidad global de username).** Requiere un índice único nuevo y una decisión de producto;
  hacerlo antes de habilitar el registro real.
- **I2 (runner con `split(";")` y sin checksum).** Es herramienta, no migración; conviene arreglarlo
  **antes** de 0003.
- **I6 (ORDER BY sin la clave del padre).** Es código de consulta, no esquema.
- **I8 (baja de perfiles).** El plan solo agrega `is_active` a boxes, no a personas.
- **I9 (FK en remoto).** Es configuración del driver/servidor, no migración.

En resumen: 0003-0011 convierten el esquema en uno **capaz** de operar reservas y caja, pero no
resuelven la separación demo/real, la privacidad del calendario, la unicidad de nicks ni la robustez
del runner. Esas cuatro son decisiones de lanzamiento, no de fase.

## 7. Cómo inspeccionarla

### Base local

- Archivo: `data/nac.db` (creado por `npm run db:setup`; ignorado por Git). En esta verificación
  existía, con 253.952 bytes, 22 tablas y 2 migraciones aplicadas.
- **DB Browser for SQLite** (multiplataforma, gratuito): abrir el archivo, pestañas *Database
  Structure* (columnas, índices, FKs) y *Browse Data*. Si el dev server está corriendo, abrir en modo
  solo lectura para no competir con WAL.
- **CLI `sqlite3`** (si está instalado): `.tables`, `.schema reservations`, `.indexes`, `PRAGMA
  foreign_key_list(reservations);`.
- **Node** (sin instalar nada): `node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; ..."`
  con `new DatabaseSync('data/nac.db', { readOnly: true })`; es lo que se usó para esta referencia.
- No editar el archivo con el servidor corriendo y no commitearlo.

### Turso (producción)

Con el CLI instalado y la sesión iniciada:

```bash
turso auth login
turso db list
turso db shell <nombre-de-la-base>
```

Dentro del shell:

```text
.tables
.schema
.schema reservations
.indexes reservations
.quit
```

Para una copia local:

```bash
turso db export <nombre-de-la-base> --output nac-dump.sql
```

Para inspección de solo lectura, crear un token acotado:

```bash
turso db tokens create <nombre-de-la-base> --read-only -e 7d
```

Notas de verificación: el CLI no está instalado en esta máquina, así que **los nombres exactos de los
flags (`--output`, `--read-only`, `-e`) deben confirmarse con `turso db export --help` y
`turso db tokens create --help`** en la versión instalada. El **dashboard de Turso no documenta un
navegador de tablas ni un editor SQL**; no conviene prometerlo como herramienta de inspección. Usar el
shell o el export.

Seguridad: el token de solo lectura igual da acceso a PII (nombres, teléfonos, correos). No pegarlo en
el repo, no compartir el dump y revocarlo al terminar (`turso db tokens revoke`).

## 8. Registro en la documentación

- Documento nuevo: `docs/design/database-schema.md` (este archivo).
- `docs/context/index.md`: fila nueva en la tabla, en la sección de diseño.
- `docs/project.md`: entrada en **Context Index**, junto a los slices y el diseño de reservas.

Los enlaces se mantienen relativos y válidos; no se modificó ningún otro documento.

## Verificación de esta referencia

- **21 tablas de dominio** en `0001_initial.sql`, todas con ficha en la sección 3: `profiles`,
  `auth_accounts`, `auth_sessions`, `email_verification_tokens`, `platforms`, `games`,
  `game_platforms`, `game_team_formats`, `game_perspectives`, `pricing_tiers`, `game_favorites`,
  `pc_boxes`, `box_maintenance`, `maintenance_boxes`, `reservations`, `reservation_players`,
  `reservation_boxes`, `reservation_slots`, `play_sessions`, `site_settings`, `database_seeds`.
- **22 tablas** en la base local: las 21 anteriores más `schema_migrations`, que crea el runner.
- **6 diagramas Mermaid** (`erDiagram`): general, cuentas, catálogo, inventario, reservas y operación.
- **10 índices explícitos** verificados con `PRAGMA index_list`; los implícitos se cuentan aparte.
- **Sin cambios** en `db/`, `app/`, `lib/`, `scripts/` ni en el esquema; la introspección fue
  read-only.

**No verificado en este entorno:** el renderizado a imagen de los diagramas (la sintaxis sí se
validó con el parser de `mermaid@11.4.1`, `mermaid.parse`), el default de `PRAGMA foreign_keys` en
Turso/libSQL, el contenido de la base de producción, los flags exactos del CLI de Turso y el
comportamiento del deploy de Vercel. Nada de eso afecta las conclusiones de diseño, pero conviene
confirmarlo antes de operar.


## Anexo F25 - Juegos por reserva

Migración **0015_reservation_games.sql**. Este anexo amplía el ERD de la sección 2.5 y la referencia
de la sección 3.4 sin reescribir la foto original.

### ERD

`reservation_games` cuelga de `reservations` (cascada) y de `games` (restrictiva):

`reservations ||--o{ reservation_games : 1 a N` y `games ||--o{ reservation_games : 1 a N`.

### Tabla `reservation_games`

**Propósito.** Selección opcional y ordenada de juegos de una reserva. La posición 0 es el **juego
primario** que el futuro servicio de PCs precargará; el resto se carga bajo demanda. No afecta precio
ni disponibilidad.

|Columna|Tipo|Nulo|Notas|
|---|---|---|---|
|`reservation_id`|TEXT|NO|FK a reservations.id; ON DELETE CASCADE.|
|`game_id`|TEXT|NO|FK a games.id; un juego puede estar en muchas reservas.|
|`position`|INTEGER|NO|0 = primario; el resto conserva el orden de selección.|
|`created_at`|TEXT|NO|ISO-8601 UTC.|

**PK/FK.** `PRIMARY KEY (reservation_id, game_id)`, `UNIQUE (reservation_id, position)` e
índice `reservation_games_game_id_idx`. No hay cascada desde `games` porque los juegos se
archivan con `is_active = 0` y las reservas existentes deben seguir resolviendo el título.

**Estado y uso.** En la base local, `schema_migrations` incluye
`0015_reservation_games.sql` y la tabla queda vacía hasta la primera reserva con juegos.
`lib/reservations/service.ts` escribe la selección en la misma transacción que la reserva,
jugadores, boxes y slots; `updateReservationGames` la reemplaza atómicamente y audita el cambio
de primario en `reservation_events` con el tipo `reservation.primary_game_changed`. El
admin la lee en `decorateReservation` y las lecturas públicas en
`lib/reservations/read.ts` la devuelven ordenada por `position`.
