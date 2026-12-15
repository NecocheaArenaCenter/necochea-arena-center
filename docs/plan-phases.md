---
last_updated: 2026-12-15
status: active
description: Plan por fases para persistir reservas, separar el programa de administración y montar la caché LAN de juegos.
tags: [plan, reservas, admin, cache, fases]
version: 1.5
---

# Plan por fases — Reservas, administración y caché de juegos

## Objetivo

Llevar el sitio de NAC de un calendario de demostración a un sistema de reservas que persiste,
evita el doble booking y se opera desde un programa de administración separado. El plan ordena el
trabajo en fases con dependencias explícitas y criterios de salida medibles, sin adelantar decisiones
que todavía están abiertas.

## Alcance

**Incluye:** servicio de dominio compartido para disponibilidad y creación, escritura de reservas en
SQLite/libSQL, claim atómico de franjas, pago **dual** (MercadoPago online y transferencia manual a
alias configurable con comprobante por WhatsApp), API máquina-a-máquina para el admin externo,
reservas que cruzan medianoche creadas por admin, registro de extras en mostrador, cierre diario y la
caché LAN de actualizaciones de juegos.

**No incluye:** proveedor real de correo, notificaciones automáticas, API de WhatsApp o envío
automático (F22 abre `wa.me` a mano), mensajes propios para invitados sin cuenta (se nombran en el
texto), reservas públicas que cruzan medianoche, `/admin` dentro del sitio como camino principal ni
habilitar el registro público en producción. Ver
[No hacer todavía](#no-hacer-todavía-fuera-de-alcance).

El contrato compartido con el diseño está congelado: programa de administración **separado** + API,
un único servicio de dominio detrás del Server Action y del Route Handler, claim atómico de
`reservation_slots` dentro de una `transaction("write")`, y flujo guiado por pago:
`pending_payment` → `reserved` (webhook MP o confirmación manual de transferencia) → `occupied`
(opcional) → `completed`; `cancelled` libera franjas. El monto es `tier por hora × duración`. La
transferencia **no tiene TTL** y bloquea hasta que un admin confirme o cancele; MercadoPago libera por
webhook o TTL app-side de 30 min. Los mensajes son **copiar/pegar**. Las reservas que cruzan
medianoche son **solo de admin**, no se muestran públicamente pero bloquean disponibilidad. La caché
de juegos vive fuera de la base web.

## Cambios v1.1

- (Histórico) Pago online con MercadoPago (ARS, Checkout Pro) al reservar; v1.2 suma transferencia
  manual.
- `payment_status` separado del estado de la reserva; el webhook de MP es la fuente de verdad.
- Reservas que cruzan medianoche **solo por admin/API**, ocultas del público pero bloqueando agenda.
- `visibility IN ('public','internal')` aplicada en la capa de lectura compartida.
- Devoluciones y TTL de 30 minutos para `pending_payment` de MercadoPago.
- Migraciones renumeradas 0003–0010.
- Decisiones (a–g) resueltas; nuevas decisiones abiertas (h–l).

## Cambios v1.2

- Pago **dual**: MercadoPago online **o** transferencia manual a alias configurable con comprobante
  por WhatsApp; ninguno reemplaza al otro.
- Monto = tier por hora × duración (1p 5.000 … 6p 24.000 ARS/hora); $20.000 = 5p × 1h.
- Mensajes solo **copiar/pegar** con plantillas; sin API de WhatsApp ni `wa.me` en v1. (v1.4: F22
  habilitó enlaces `wa.me` manuales, sin API.)
- Transferencia **sin TTL** bloqueando hasta confirmación/cancelación del admin; MP con TTL app-side
  de 30 min.
- Confirmación manual de transferencia y alias en `site_settings.transfer_alias`.
- Migración 0003 pasa a **rebuild** de `reservations` (CHECK de `payment_method`).
- Decisiones resueltas 1–6 y abiertas h–n.
- Verificación de transferencia **best-effort** (cualquier fuente o ninguna); UX de confirmación y detección automática de ingresos quedan a cargo del admin y diferidas.

## Cambios v1.3

- **Despliegue elegido (2026-12-05):** Opción A. El sitio público corre en la PC del local contra la
  misma base SQLite que el admin, expuesto por Cloudflare Tunnel. Vercel + Turso queda como
  **fallback/rollback**; la Opción C (híbrida) se rechaza.
- Runbook operativo: [ops/pc-hosting.md](ops/pc-hosting.md).
- F1 y F2 no cambian; F5 incorpora el despliegue, los backups y el cutover de la Opción A.

## Cambios v1.4 (2026-12-07)

- **F22 — Mensajes por reserva (commit `918240a`, rama `f22-messages-action`):** el admin suma la
  acción **Mensajes** por reserva. Abre un modal con el mensaje del organizador y uno por jugador
  registrado, generados desde las plantillas `organizador`/`jugador`, con apertura manual de
  `wa.me`, **Copiar** como respaldo y contador de enviados de sesión. No hay API de WhatsApp ni
  envío automático. Contrato y algoritmo en [design/messages.md](design/messages.md).
- **F22b — Alta con teléfono y bienvenida asistida (commit `a2eb95a`, rama `f22b-welcome`):** el
  alta pide teléfono con prefijo fijo `+54 9`, código de área (por ejemplo `2262`) y número sin el
  `15`; se guarda canónico como `+549...` y el perfil queda pendiente (`profiles.phone_verified_at`
  NULL). La activación emite `welcome_tokens` (solo SHA-256, un solo uso, TTL de siete días y
  rotación al reenviar) y un administrador envía por WhatsApp el enlace
  `/auth/welcome?token=...` (originalmente `/auth/callback?token=...`; F31 lo cambió a una
  página de confirmación que no consume en el GET) con la plantilla `bienvenida`. Migración
  `0013_phone_welcome.sql`.
- **Registro público:** habilitado en producción (F27) con activación asistida por WhatsApp; el
  enlace de bienvenida solo se muestra en desarrollo. Un proveedor real de correo sigue **sin
  construir** y no es requisito.
- **Numeración real de migraciones:** `0001`–`0013`; la lista vigente está en
  [design/database-schema.md](design/database-schema.md). Las referencias `0003`–`0011` que aparecen
  más abajo en las fases F1–F5 son del plan original y varias fueron consumidas por F5–F22; hay que
  renumerar los ítems pendientes antes de implementarlos.


## Cambios v1.5 (2026-12-15)

- **F32 - Reservas públicas reales (rama `f32-public-reservations`):** `app/booking-calendar.tsx`
  deja de usar `draftReservations` y `demo-reservation-*`; el formulario llama al Server Action
  `createPublicReservationAction` (`app/reservations/actions.ts`). Exige sesión verificada
  (organizador = perfil de sesión), resuelve invitados a perfiles reales (`is_demo = 0`) y rechaza
  desconocidos/demo/repetidos; no hay invitados públicos sin cuenta. Solo transferencia
  (`paymentMethod: 'transfer'`, `source: 'online'`, `visibility: 'public'`), sin selector de
  MercadoPago; si `site_settings.transfer_alias` está vacío responde 422
  (`PaymentMethodUnavailableError`) sin crear filas. Éxito: panel real con estado Pendiente de pago,
  fecha/hora, PCs, jugadores, juegos ordenados, total, alias e instrucciones de comprobante por
  WhatsApp y enlace a `/?cuenta=reservas`. La reserva queda `pending_payment` sin TTL hasta que el
  admin apruebe el pago (`POST /api/reservations/:id/approve-payment`); cancelación por usuario fuera
  de alcance. `getCalendarData` filtra `inviteOptions` a perfiles reales. Tests en
  `tests/reservations.f32.test.ts`; sin cambios de esquema, admin ni Cloudflare/HSTS.

## Resumen de fases

| Fase | Objetivo | Depende de | Agentes/Áreas |
|---|---|---|---|
| F0 | Registrar el plan, el diseño y las decisiones resueltas. | — | documenter, reviewer |
| F1 | Persistir reservas, cobrar (MP o transferencia) y calcular disponibilidad en el servidor, con claim atómico. | F0 | implementer, reviewer, DB |
| F2 | Construir el programa de administración separado contra una API con tokens y scopes. | F1 | implementer, tester, API |
| F3 | Registrar extras en mostrador y conciliar la caja diaria con MercadoPago y transferencias. | F1, F2 | implementer, tester, operaciones |
| F4 | Montar la caché compartida de actualizaciones de juegos para las 12 PCs en la LAN. | F0 | infraestructura, operaciones |
| F5 | Endurecer y operar la PC del local: auditoría, backups, monitoreo, túnel y migraciones seguras. | F1, F2, F3 | reviewer, infraestructura, operaciones |

F1–F3 son secuenciales. F4 depende solo de F0 y puede ejecutarse en paralelo con F1–F3. F5 cierra
sobre lo que ya está en producción.

---

## F0 — Decisiones y cimientos documentales

**Objetivo:** dejar por escrito las decisiones que condicionan todo el resto y registrar el plan y el
diseño en el árbol de documentación. Esta fase no toca código.

**Entregables**

- `docs/design/reservations-backend.md` publicado con el contrato congelado y los cambios de esquema
  previstos.
- Este plan registrado en los índices correspondientes.
- Tablas de [Decisiones resueltas (v1.2)](#decisiones-resueltas-v12) y
  [Decisiones abiertas (v1.2)](#decisiones-abiertas-v12): 1–6 bloqueadas y h–n con recomendación.
- Variables de entorno documentadas por nombre — `LIBSQL_URL`, `LIBSQL_AUTH_TOKEN`,
  `NEXT_PUBLIC_SITE_URL`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` — sin valores.

**Criterios de salida**

- Cada decisión resuelta tiene respuesta y cada decisión abierta tiene recomendación de una línea.
- `git diff` sobre `app/`, `lib/` y `db/` vacío: F0 no modifica comportamiento.
- Los enlaces relativos del plan y del diseño resuelven a archivos existentes.

**Dependencias:** ninguna. Es la puerta de entrada de F1–F5.

---

## F1 — Persistencia y disponibilidad de reservas en el sitio web

**Objetivo:** que una reserva creada desde el sitio se guarde y que dos pedidos simultáneos sobre el
mismo box y la misma franja no puedan ganar los dos. La disponibilidad deja de calcularse en el
estado de React y pasa a resolverse en el servidor.

**Entregables**

- Servicio de dominio único (por ejemplo `lib/reservations/`) con `getAvailability(...)`,
  `createPublicReservation(...)` y `createAdminReservation(...)`; el Server Action público y los
  Route Handlers son adaptadores finos sobre él.
- Camino de escritura que crea `reservations` (hold en `pending_payment` con `payment_method`
  elegido: `mercadopago` o `transfer`), `reservation_players`, `reservation_boxes` y
  `reservation_slots` dentro de una sola `transaction("write")`.
- Claim atómico de `reservation_slots`: la PK `(date, box_id, slot_start)` es el candado; una
  violación de PK se traduce en conflicto (409), no en error 500.
- **Rama MercadoPago:** preferencia Checkout Pro después del commit (`external_reference`,
  `notification_url`, `back_urls`, monto `total_price_ars`); `date_of_expiration` no se usa para
  asumir vencimiento online. Se guarda `payment_preference_id` y se devuelve `init_point`.
- Webhook `POST /api/v1/payments/mercadopago/webhook`: verifica `x-signature` (manifiesto
  `id:{data.id};request-id:{x-request-id};ts:{ts};`) y `x-request-id`, consulta el pago en MP,
  registra `payment_events` para idempotencia y transiciona solo si sigue en `pending_payment`;
  rechazado/vencido libera franjas.
- **Rama transferencia:** sin preferencia y **sin TTL**; devuelve la reserva y las plantillas
  renderizadas con botones de copia; alias desde `site_settings.transfer_alias`. Si el alias está
  vacío, la opción se oculta.
- Confirmación manual `POST /api/v1/reservations/{id}/confirm` (scope `reservations:confirm`) con
  `proofReference`; setea `approved`, `confirmed_by/at`, `proof_reference` y registra `payments`
  (`method='transfer'`, `gross=net`, `fee=0`). Superficie interina = decisión m.
- TTL app-side de **30 min solo para MP**, con barrido perezoso y liberación condicional.
- `payment_status` (`pending | approved | rejected | expired | refunded | partially_refunded`)
  separado del estado; `payments` guarda bruto, comisión MP y neto.
- `app/booking-calendar-loader.tsx` entrega disponibilidad calculada en servidor;
  `app/booking-calendar.tsx` redirige a `init_point` (MP) o muestra el panel de transferencia, y deja
  de inventar `draftReservations`.
- Flujo guiado por pago: `pending_payment → reserved` (webhook MP o confirmación admin) `→ occupied`
  (opcional) `→ completed`; `cancelled` libera franjas. `no_show` queda diferido, sin número de
  migración asignado.
- Snapshots `hourly_price_ars` y `total_price_ars` tomados al crear; editar `pricing_tiers` no los
  reescribe.
- Migración `0003_reservation_support.sql` (**rebuild** por CHECK de `payment_method`) y una
  migración de pagos **pendiente de renumerar** (el plan original la llamaba
  `0005_payments_mercadopago.sql`). Se aplican con `npm run db:setup`, que ordena por nombre de
  archivo y registra en `schema_migrations`.

**Criterios de salida**

- Una reserva creada desde el sitio persiste y sigue visible después de reiniciar el servidor.
- Dos pedidos simultáneos sobre el mismo box y franja devuelven **uno** éxito y **otro** 409.
- Un webhook `approved` deja la reserva en `reserved` y `payment_status='approved'`; uno
  `rejected`/`expired` la deja en `cancelled` con las franjas liberadas.
- Una transferencia queda `pending_payment` bloqueando **sin TTL**; al confirmarla pasa a `reserved`
  con `confirmed_by/at` y `proof_reference`; si se cancela, libera franjas.
- El webhook es idempotente (evento repetido no reprocesa) y rechaza firmas inválidas.
- Las plantillas renderizan los placeholders correctos (incluido el caso sin lista de jugadores) y
  con alias vacío la transferencia no se ofrece.
- La reserva pública rechaza cruzar medianoche (`422`); una reserva `internal` o que cruza medianoche
  no aparece en el calendario público pero sus slots bloquean una reserva pública (409).
- El calendario público lee disponibilidad de la base, no del estado local.
- Cambiar el precio de un tier y volver a leer una reserva vieja conserva su total original.
- La base sigue sin usar `batch()` para el claim: el `batch()` local ignora el modo y siempre abre su
  propia transacción `BEGIN IMMEDIATE`.

**Dependencias:** F0 (decisiones y diseño). Consume el diseño §1–§4, §6 y §8. Credenciales por **nombre**
de variable: `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `NEXT_PUBLIC_SITE_URL` (sin
valores en el repo).

---

## F2 — Programa de administración separado + API máquina-a-máquina

**Objetivo:** operar las reservas desde una aplicación de administración **aparte** del sitio, que
consume una API HTTP del Next.js app. El admin interno queda como opción abierta, no como camino
principal.

**Entregables**

- Route Handlers bajo `app/api/` como adaptadores del servicio de F1: listar disponibilidad, leer
  reservas, crear reserva, cambiar estado, confirmar transferencias, registrar extras y devoluciones.
- Autenticación máquina-a-máquina por token (hash guardado, nunca el token en claro), con scopes del
  tipo `reservations:read`, `reservations:write`, `reservations:confirm`, `availability:read`,
  `payments:write`. Sin cookie de sesión. El webhook de MP queda fuera de esta superficie (lo
  autentica la firma).
- Confirmación de transferencia con evidencia **best-effort**: `POST /reservations/{id}/confirm` con
  `{ method:'transfer', confirmationSource, proofReference? }`, `confirmed_by/at` y fila en
  `payments`. Cualquier fuente alcanza (captura, chequeo manual de MP, en persona o `none`).
- Detección automática de ingresos por transferencia: **diferida**; no se construye en F1/F2 y
  depende de que MP exponga notificaciones de movimientos (**por validar**).
- El admin puede crear reservas con `visibility='internal'` y reservas que cruzan medianoche
  (`endDate`); el adaptador público rechaza ambas con `422`.
- Tabla `api_tokens` (migración pendiente de renumerar; `0004` ya está ocupado por
  `0004_guest_players.sql`) con `token_hash`, scopes, `created_at` y `revoked_at`.
- Cliente del admin separado con login propio de operador y manejo explícito del 409.
- Contrato documentado de request/response y de errores (`401`, `403`, `409`, `422`).

**Criterios de salida**

- Sin token, cualquier endpoint del admin devuelve `401`; con token revocado, también.
- Un token con scope `reservations:read` no puede crear reservas (`403`) ni confirmar transferencias.
- Un `POST` del admin sobre un box/franja ya tomado devuelve el mismo `409` que el sitio público,
  porque ambos pasan por el mismo servicio.
- Una reserva `internal` que cruza medianoche creada por admin **no** aparece en el calendario público
  y, sin embargo, un intento público sobre sus slots devuelve `409`.
- Confirmar una transferencia exige `reservations:confirm`, deja `reserved` con evidencia best-effort (puede ser `none`) y registra
  el pago; sin la app, la superficie interina es la decisión m.
- Ningún endpoint duplica la lógica de disponibilidad: se verifica leyendo el adaptador, no
  reimplementándolo.

**Dependencias:** F1 (servicio y capa de lectura). No puede empezar antes de que el claim atómico
exista. Variables por nombre: `MERCADOPAGO_ACCESS_TOKEN`, `NEXT_PUBLIC_SITE_URL`, `LIBSQL_URL`,
`LIBSQL_AUTH_TOKEN`.

---

## F3 — Pagos y cierre diario

**Objetivo:** que el mostrador registre **solo** extras y ajustes (extensiones, consumo, descuentos),
liquide al completar y reconcilie la caja del día contra MercadoPago (bruto, comisión, neto y payout) y
transferencias confirmadas con evidencia best-effort (comprobante opcional), sin tocar los precios históricos.

**Entregables**

- `reservation_extras`: extensiones, consumo y descuentos con signo, motivo y actor; `final_amount_ars`
  = `total_price_ars` + extras, calculado al completar.
- El cobro de la reserva (MP o transferencia confirmada) ya ocurrió en F1; el mostrador **no** lo
  vuelve a cobrar.
- Cierre diario que concilia: bruto aprobado de MP, comisión MP, neto acreditado, estado/fecha de
  payout, transferencias confirmadas (`proof_reference`, `confirmed_by/at`, `gross=net`, `fee=0`),
  extras de mostrador y devoluciones (`refunds`).
- Atribución por `business_date`: toda reserva se imputa a su **fecha de inicio**, incluso si cruza
  medianoche; en transferencia, `paid_at` es el momento de confirmación y puede diferir del
  `business_date`. Consecuencia documentada: el efectivo contado en el día calendario puede diferir de
  lo atribuido al día de negocio.
- Regla de zona horaria explícita: `America/Argentina/Buenos_Aires`, fechas ISO `YYYY-MM-DD`, horas
  `HH:mm`.
- Migración de cierre diario **pendiente de renumerar** (el plan original la llamaba
  `0006_daily_close.sql`; usaría las tablas de pagos).

**Criterios de salida**

- Cada extra o ajuste de mostrador queda registrado con monto, motivo y actor.
- El cierre de un día cuadra bruto − comisión = neto de MP y suma correctamente transferencias
  confirmadas, extras y devoluciones.
- El cierre muestra payout pendiente/acreditado y su fecha, aunque la conciliación sea asistida.
- Editar `pricing_tiers` no altera ni el total histórico de la reserva ni el monto ya registrado.
- Una reserva que cruza medianoche se imputa a su fecha de inicio y el reporte lo refleja.

**Dependencias:** F1 (pagos y estados) y F2 (superficie de operación del admin). Variables por nombre:
`MERCADOPAGO_ACCESS_TOKEN` (consulta de pagos y payouts), `LIBSQL_URL`, `LIBSQL_AUTH_TOKEN`.

---

## F4 — Caché compartida de actualizaciones de juegos para 12 PCs

**Objetivo:** que las 12 PCs descarguen las actualizaciones de Steam/Epic desde un servicio de la LAN
y no desde internet, sin guardar binarios en la base web.

**Entregables**

- Servicio de caché en un equipo designado o mini servidor de la LAN, como file server o proxy HTTP.
- Cachés de Steam y Epic administradas en ese equipo, con política de retención y limpieza.
- Runbook de aprovisionamiento de una PC nueva y de recuperación del servicio.
- Documentación de qué queda fuera de la base web y por qué (SQLite/libSQL no sirve archivos de
  juego a 12 puestos).

**Criterios de salida**

- Dos PCs actualizan el mismo juego sin salir a internet en la segunda descarga.
- La base de datos del sitio no contiene binarios ni rutas de juego.
- Una PC nueva se pone a punto siguiendo el runbook, sin pasos implícitos.

**Dependencias:** solo F0. Puede correr en paralelo con F1–F3 y no bloquea ninguna otra fase.

---

## F5 — Endurecimiento y operación

**Objetivo:** que el sistema se pueda operar y recuperar sin heroísmos en la PC del local (Opción A):
historial de estados, backups probados, monitoreo, túnel y migraciones seguras.

**Entregables**

- Auditoría de cambios de estado: quién, cuándo, de qué estado a cuál (tabla
  `reservation_status_events`, migración pendiente de renumerar; `0007` ya está ocupado por
  `0007_expenses.sql`).
- Backups de la base con restauración probada en un entorno limpio.
- Despliegue en la PC del local (Opción A): Next.js + SQLite + Cloudflare Tunnel; Vercel/Turso queda
  como fallback/rollback.
- Runbook `docs/ops/pc-hosting.md` probado: arranque automático, túnel, backup/restore, monitoreo y
  cutover.
- Cutover desde Vercel/Turso con rollback documentado; Turso se conserva read-only/snapshot.
- Monitoreo mínimo: fallas del claim, errores 5xx de los endpoints, caída del cierre diario.
- Procedimiento de migración segura: numeración nueva, aplicación por `npm run db:setup` y rollback
  documentado por migración.
- Si se aprueba `no_show`, un rebuild de `reservations` para ampliar el CHECK (SQLite no permite
  alterarlo in place), **pendiente de renumerar**. Mientras no se apruebe, no se declara.

**Criterios de salida**

- Un backup se restaura en limpio y el sitio opera contra esa copia.
- El sitio responde por el dominio con TLS desde la PC; el admin no está expuesto.
- Un reinicio de Windows levanta app y túnel solos; el sitio vuelve a responder.
- Toda transición de estado deja un registro auditable.
- Existe una alerta configurada para cada señal del monitoreo.
- Cada migración nueva tiene su nota de rollback.

**Dependencias:** F1, F2 y F3 en producción; Opción A (PC + Cloudflare Tunnel) y dominio.
F4 es independiente.

---

## Dependencias entre fases

| Fase | Requiere | Habilita | ¿Puede ir en paralelo? |
|---|---|---|---|
| F0 | — | F1, F4 | No, es la raíz. |
| F1 | F0 | F2, F3, F5 | No con F2/F3. |
| F2 | F1 | F3, F5 | No antes de F1. |
| F3 | F1, F2 | F5 | No antes de F2. |
| F4 | F0 | — | Sí, con F1–F3 y F5. |
| F5 | F1, F2, F3 | — | No, cierra sobre producción. |

Camino crítico: **F0 → F1 → F2 → F3 → F5**. F4 es la única rama paralela.

## Trazabilidad con el diseño

El diseño canónico es [design/reservations-backend.md](design/reservations-backend.md). Los números de
sección refieren a sus encabezados numerados y coinciden con la tabla de trazabilidad del diseño.

| Fase | Secciones del diseño | Cambios de esquema |
|---|---|---|
| F0 | Contrato congelado (inicio del documento) y §10 (decisiones) | Ninguno. |
| F1 | §1 (camino de escritura), §2 (disponibilidad/TTL), §3 (estados y payment_status), §4 (lectura/visibilidad), §6 (doble pago y plantillas) y §8 (mapa de tablas) | `0003_reservation_support.sql` (**rebuild** por CHECK de `payment_method`) y migración de pagos pendiente de renumerar; reutiliza `reservation_slots` existente (PK `date, box_id, slot_start`). |
| F2 | §5 (API máquina-a-máquina) | Migración pendiente de renumerar: `api_tokens`. |
| F3 | §6–§7 (pagos MP/transferencia, extras, cierre y conciliación) | Migración de cierre diario pendiente de renumerar (usa las tablas de pagos). |
| F4 | §9 (caché LAN); fuera de la base web. | Ninguno sobre la base del sitio. |
| F5 | §3 (`no_show`) y §8 (auditoría/operación) | Migraciones pendientes de renumerar: auditoría de estados; `reservation_boxes.player_profile_id` opcional; rebuild de `reservations` solo si `no_show` se aprueba; `pc_boxes.is_active` opcional. |

F5 se opera con el runbook [ops/pc-hosting.md](ops/pc-hosting.md) (Opción A, PC + Cloudflare Tunnel); no agrega esquema.

Reglas de esquema que no cambian: las migraciones se aplican por orden de nombre de archivo,
registradas en `schema_migrations`, cada archivo partido por `;` y ejecutado con
`database.batch(statements, "write")` desde `scripts/setup-db.ts`. La próxima migración es
`0014_*.sql` (los archivos `0003`–`0013` ya están aplicados); no se reescriben las anteriores. `0003`
incluye un **rebuild** de `reservations` para
ampliar el CHECK de `payment_method`.

## No hacer todavía (fuera de alcance)

- Proveedor real de correo y verificación de email en producción. No es un requisito para el gate
  del registro (v1.4).
- API de WhatsApp o envío automático: los mensajes se copian o se abren como enlaces `wa.me`
  manuales (F22); no hay automatización.
- Invitados por nombre+teléfono como destinatarios de mensajes: desde 0004 pueden integrar la
  reserva, pero se nombran en el texto y no reciben mensaje propio.
- Reservas **públicas** que cruzan medianoche (solo admin/API).
- Automatización total de devoluciones: se usa la API de MP, pero la decisión y las excepciones son
  manuales según la política (j).
- Multi-box por jugador.
- `/admin` dentro del sitio como camino principal: el admin es una app separada.
- Sincronización automática de la caché de juegos (F4 es un servicio administrado, no sincronización
  programada).
- Registro público de cuentas en producción: gate cerrado por decisión del operador; ya no depende
  de conectar el correo real (v1.4).

## Decisiones resueltas (v1.2)

| # | Decisión | Respuesta bloqueada |
|---|---|---|
| 1 | Pago dual | MercadoPago online completo **y** transferencia manual con evidencia best-effort (comprobante opcional); ninguno reemplaza al otro. |
| 2 | Monto | Tier por hora × duración; $20.000 = 5p × 1h. |
| 3 | Mensajes | Solo copiar/pegar con plantillas; F22 agrega apertura manual de `wa.me`, sin API de WhatsApp. |
| 4 | Holds | Transferencia **sin TTL** hasta confirmación/cancelación del admin; MP con TTL app-side de 30 min. |
| 5 | Invitados | Usuarios NAC registrados (`is_demo=0`) en reservas públicas, sin invitados públicos sin cuenta; el admin puede sumar invitado por nombre+teléfono desde 0004, sin mensaje propio (v1.4). |
| 6 | Alias | `site_settings.transfer_alias`; vacío = se bloquea la creación pública por transferencia con 422 (F32; el sitio público es solo transferencia). |

## Decisiones abiertas (v1.2)

| # | Decisión | Recomendación |
|---|---|---|
| h | Checkout Pro vs. Bricks/API | Checkout Pro en v1; evaluar Bricks si se cobra sin salir del sitio. |
| i | Quién absorbe la comisión de MP | El negocio; el precio la incluye, sin recargo. |
| j | Política de devoluciones | 100% ≥24 h; 50% <24 h; 0% no-show; excepciones manuales auditadas. |
| k | ¿Reservas públicas exigen cuenta? | Sí; el código actual ya la exige. |
| l | TTL de MercadoPago | 30 min app-side; la expiración de la preferencia no es confiable online. |
| m | Superficie interina de confirmación | Acción/página interna protegida en F1 o lanzamiento solo MP hasta F2. |
| n | Detección automática de ingresos por transferencia | Diferida; depende de notificaciones de movimientos de MP (**por validar**); confirmación manual best-effort mientras tanto. |
| o | Valor del alias | Configurarlo en `site_settings` antes de habilitar transferencia. |
