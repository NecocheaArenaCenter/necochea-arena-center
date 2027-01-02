---
last_updated: 2027-01-01
status: active
description: Punto de entrada técnico para navegar y desarrollar Necochea Arena Center.
tags: [project, entry-point, nac]
version: 1.4
doc_language: spanish
---

# Project Entry Point — Necochea Arena Center

## Overview

Sitio web de Necochea Arena Center (NAC), construido como aplicación Next.js con catálogo,
precios, cuenta de usuario y calendario. SQLite/libSQL persiste cuentas, sesiones, catálogo,
favoritos, precios, PCs y reservas. Desde F1 el backend de reservas (`lib/reservations/`) calcula la
disponibilidad en el servidor y persiste reservas con claim atómico de `reservation_slots` (una
violación de PK se traduce en `409`), estados `pending_payment` → `reserved` → `occupied` →
`completed`/`cancelled` y snapshots de precio. El formulario público crea reservas reales mediante
el Server Action `app/reservations/actions.ts` (requiere sesión verificada, pago por transferencia y
alias configurado; la reserva queda `pending_payment` hasta que el admin confirme). El panel local
(`admin/`) sigue administrando reservas, caja, mensajes y PCs.

## Technology Stack

- Next.js 16.4.6 con App Router y React 19.3.0.
- TypeScript (`^5`), Tailwind CSS 4.3.3 y estilos globales en `app/globals.css`.
- `@libsql/client` con SQLite local y Turso/libSQL remoto para producción.
- Las migraciones viven en `db/migrations/`; los datos iniciales del dominio se cargan desde
  `lib/mock-db/seed.ts`.
- Las variables de conexión se configuran en `.env.local`; `LIBSQL_AUTH_TOKEN` es secreto y nunca
  debe usar el prefijo `NEXT_PUBLIC_`.

## Slices

| Slice | Description | Keywords | Entry points | Primary agents |
|---|---|---|---|---|
| Sitio público | Landing adaptable, catálogo, calendario mensual y diario con disponibilidad real, formulario público de reservas por transferencia, precios y contacto. | home, landing, juegos, plataformas, calendario, reservas, transferencia, mes, horarios, PCs, precios, CSS, responsive | `app/page.tsx`, `app/booking-calendar.tsx`, `app/booking-calendar-loader.tsx`, `app/reservations/actions.ts`, `app/reservation-success-panel.tsx`, `app/globals.css`, `docs/context/public-site-slice.md`, `lib/booking/team-size.ts` | implementer, reviewer |
| Cuentas | Registro local, activación por WhatsApp, login, sesión, perfiles y roles. | login, nick, correo, SQLite, libSQL, auth, perfil, rol, admin | `app/auth/`, `app/login/`, `app/registro/`, `app/cuenta/`, `lib/auth/`, `db/migrations/`, `docs/context/accounts-slice.md` | implementer, reviewer |
| Datos simulados | Tipos y fixtures para usuarios de demostración, juegos, precios, PCs y reservas. | mock, seed, juego, plataforma, tarifa, PC, box, reserva, turno, balance | `lib/mock-db/`, `docs/context/mock-data-slice.md` | implementer, tester |
| Reservas y administración | Persistencia de reservas, disponibilidad transaccional, API para el admin separado, pagos y cierre diario. | reservas, booking, disponibilidad, doble reserva, API, tokens, admin, pagos, cierre diario, migraciones | `lib/reservations/`, `admin/`, `db/migrations/`, `docs/design/reservations-backend.md` | architect, implementer, reviewer |
| Control de PCs | Control propuesto de las 12 PCs (sin comprar): agente Go del piloto F19 (tray, auto-start), API LAN 3100 con token por agente, particiones y reset con ACL (pendiente de decisiones), kiosco/launcher y caché LAN; runbooks de operación. | PC, agente, Go, tray, auto-start, LAN, token, particiones, ACL, reset, kiosk, launcher, LANcache, restore, runbook | `agent/`, `docs/design/pc-control.md`, `docs/ops/pc-hosting.md` | implementer, reviewer |
| Documentación | Contexto técnico y mapa de navegación para personas y agentes. | docs, arquitectura, slice, onboarding, documentación | `docs/project.md`, `docs/context/` | documenter, reviewer |

## Commands

| Command | Purpose |
|---|---|
| `npm install` | Instalar dependencias desde la raíz del repositorio. |
| `npm run dev` | Iniciar el servidor local de desarrollo. |
| `npm run lint` | Ejecutar ESLint sobre el proyecto. |
| `npm run build` | Crear la compilación de producción y verificar tipos durante el build. |
| `npm run start` | Servir la compilación existente; ejecutar `npm run build` antes. |
| `npm run db:setup` | Aplicar migraciones y cargar las semillas iniciales de SQLite/libSQL. |
| `npm run db:backup` | Crear un snapshot SQLite local con retención (7 copias por defecto). |
| `npm run db:restore-check -- <archivo>` | Ensayar un restore sobre una copia temporal, sin tocar la base viva. |
| `npm run agent:register` | Registrar el agente piloto F19 (`--id`, `--display-name`, `--ip`) e imprimir su token de un solo uso. |

Para desarrollo local, copiar `.env.example` a `.env.local`; `npm run dev` prepara automáticamente
el archivo SQLite. En producción, configurar `LIBSQL_URL` y `LIBSQL_AUTH_TOKEN` para Turso/libSQL.
Ver [README.md](../README.md).

## Repository Structure

```text
app/                         Rutas Next.js, formularios, acciones de autenticación y estilos
app/recuperar/               Solicitud y consumo del enlace de recuperación de contraseña
lib/db/                      Cliente libSQL y consultas del dominio
lib/auth/                    Hashes, confirmación, sesiones locales y tokens de recuperación
lib/mail/                    Envío transaccional por Resend
lib/mock-db/                 Modelo tipado y fixtures de demostración del dominio NAC
lib/booking/                 Utilidades puras del flujo de reservas (tamaño de equipo).
db/migrations/               Esquema SQL de SQLite/libSQL
admin/                       Programa local de administración (reservas, caja, mensajes y PCs)
agent/                       Agente Go del piloto F19 (tray, auto-start) e instalador
docs/context/                Mapas por slice y contexto técnico
docs/project.md              Entrada técnica canónica para agentes
```

## Key Conventions

- El rol `admin` se asigna desde el servidor/base de datos; nunca se acepta del formulario público.
- Las contraseñas se almacenan como hashes scrypt; los perfiles demo no tienen credenciales.
- Un reset administrativo genera una contraseña temporal de un solo uso y marca `must_change_password`;
  el usuario debe elegir una nueva antes de volver a la cuenta.
- La recuperación de contraseña es asistida por WhatsApp: tokens de un solo uso guardados como
  SHA-256 con 60 min de vigencia, respuestas genéricas y revocación de sesiones. El admin genera el
  enlace y lo envía desde el panel; no se asume proveedor de correo.
- Los importes de dominio se guardan como números enteros en pesos argentinos, sin formato
  localizado dentro de los datos.
- Una reserva de equipo ocupa un box por integrante durante todo el intervalo reservado.
- El precio de una reserva se conserva como valor aplicado al crearla; editar tarifas no debe
  reescribir reservas históricas.
- Las fixtures de `lib/mock-db/` se cargan en la base una sola vez; la base SQLite local no se
  comparte ni se publica en Git.
- El registro público está habilitado en producción (`/registro`). El alta pide teléfono por partes,
  deja el perfil pendiente (`profiles.phone_verified_at` NULL) y un administrador envía por WhatsApp
  un enlace de bienvenida de un solo uso (`/auth/welcome?token=...`); el login queda bloqueado hasta
  activarlo. El GET de `/auth/welcome` solo muestra una página de confirmación y no consume el token;
  el botón **Activar mi cuenta** envía la Server Action que lo consume, crea la sesión y redirige al
  sitio. El enlace viejo `/auth/callback?token=...` redirige a `/auth/welcome` sin consumir. El enlace
  de bienvenida solo se muestra en la respuesta de desarrollo, nunca en producción.
- Los juegos de una reserva son opcionales y no afectan precio ni disponibilidad. La selección se
  guarda ordenada en `reservation_games` (migración `0015`): la posición 0 es el juego primario
  (contrato de precarga futura de las PCs) y los juegos archivados se ocultan del selector pero siguen
  resolviéndose en reservas existentes. El formulario público envía la selección ordenada al Server
  Action y la reserva la conserva.
- Los juegos jugados de un perfil se calculan sobre reservas no canceladas donde el perfil es
  organizador o jugador registrado (`reservation_players.profile_id`), unidas a `reservation_games`:
  se cuenta cada reserva distinta una sola vez por juego, los invitados sin perfil no cuentan y los
  juegos archivados se conservan con su etiqueta. Los favoritos (`game_favorites`) son de solo
  lectura en esta iteración.
- El selector de juegos de una reserva usa un desplegable primario (estilo Duración) más un
  desplegable opcional de juegos adicionales y chips removibles. El primer chip es el primario; al
  cambiar el primario el anterior pasa a la lista adicional, al quitarlo se promueve el siguiente y
  las selecciones se deduplican. El admin puede agrupar opciones por plataforma con `optgroup`; el
  formulario público recibe solo `{id,title}`.
- El formulario público exige sesión verificada (`getCurrentProfile()`); el organizador es el perfil
  de la sesión y un envío anónimo devuelve error de autenticación sin crear filas. No acepta invitados
  sin cuenta: los integrantes se resuelven en el servidor a perfiles reales (`is_demo = 0`), sin
  repetidos y distintos del organizador. Solo ofrece transferencia
  (`paymentMethod: 'transfer'`, `source: 'online'`, `visibility: 'public'`); si
  `site_settings.transfer_alias` está vacío responde 422 (`PaymentMethodUnavailableError`) y no
  crea filas. La reserva nace `pending_payment`, bloquea las PCs sin TTL y se confirma desde el
  admin; la UI muestra alias, total, instrucciones y comprobante por WhatsApp sin API.
- La organización de esta documentación por punto de entrada y slices adapta el método de
  [documentation-onrails](https://github.com/Nijnamovich/documentation-onrails) al proyecto NAC.

## Domain Entities

- **Profile** — identidad de usuario NAC, con nick único y rol `user` o `admin`.
- **Platform** — agrupación de juegos, por ejemplo Steam o Riot Games.
- **Game** — juego perteneciente a una plataforma, visible en el catálogo si está activo.
- **Favorite** — relación entre un perfil y uno de sus juegos favoritos.
- **Pricing tier** — importe por hora asociado a una cantidad de jugadores (1–6).
- **PC box** — puesto individual identificado por lado A/B y número 1–6.
- **Reservation** — intervalo, organizador, integrantes, boxes asignados, estado y precio aplicado.
- **Reservation game** - juego opcional asociado a una reserva, ordenado; la posición 0 es el primario.
- **Play session** — registro de tiempo de juego de un perfil, asociado a un juego y una reserva.
- **Reservation status** — pendiente de pago, reservada, ocupada, completada o cancelada.

## Context Index

- [docs/context/index.md](context/index.md) — índice de los mapas técnicos.
- [docs/context/public-site-slice.md](context/public-site-slice.md) — landing y catálogo.
- [docs/context/accounts-slice.md](context/accounts-slice.md) — SQLite/libSQL, autenticación y perfiles.
- [docs/context/mock-data-slice.md](context/mock-data-slice.md) — estructura y alcance de los datos simulados.
- [docs/design/database-schema.md](design/database-schema.md) — referencia del esquema, ERD y revisión de diseño de la base.
- [docs/design/admin-program.md](design/admin-program.md) — diseño del programa de administración (F2), outbox, API y correo.
- [docs/design/pc-control.md](design/pc-control.md) — entorno de control de las 12 PCs: diseño propuesto (VHDX descartado) y piloto F19.
- [agent/README.md](../agent/README.md) — agente piloto F19: compilación, registro, configuración, firewall y comandos.
- [docs/ops/pc-hosting.md](ops/pc-hosting.md) — runbook de self-hosting en la PC (Opción A).

## Common Lookups

- “La base SQLite local se prepara al iniciar el sitio; producción requiere variables Turso/libSQL.”
  → [accounts-slice](context/accounts-slice.md#known-gaps--accepted-debt).
- “El formulario público exige sesión y crea reservas pendientes de pago por transferencia.”
  → [public-site-slice](context/public-site-slice.md#how-it-works).
- “Los datos simulados no se guardan entre solicitudes.”
  → [mock-data-slice](context/mock-data-slice.md#how-it-works).
