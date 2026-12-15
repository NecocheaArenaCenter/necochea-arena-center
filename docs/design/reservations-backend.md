---
last_updated: 2026-12-15
status: active
description: Diseño del backend de reservas: escritura, disponibilidad transaccional, estados, API, pagos, cierre diario y caché LAN.
tags: [design, reservas, backend, api, pagos, cierre-diario]
version: 1.5
---

# Backend de reservas — Diseño

## Cambios v1.5 (F32)

- Formulario público real: exige sesión verificada, organizador = perfil de sesión e invitados
  resueltos en el servidor a perfiles reales (`is_demo = 0`); no se aceptan invitados públicos sin
  cuenta.
- Solo transferencia (`paymentMethod: 'transfer'`, `source: 'online'`, `visibility: 'public'`);
  sin selector de MercadoPago. Con `site_settings.transfer_alias` vacío, el action responde 422
  (`PaymentMethodUnavailableError`) y no crea filas.
- Server Action `createPublicReservationAction` (`app/reservations/actions.ts`) con validación,
  mapeo de errores (401/409/422/500) y revalidación de `/`; reemplaza `draftReservations` y
  `demo-reservation-*`.
- Panel de éxito real (`app/reservation-success-panel.tsx`) con estado Pendiente de pago, fecha,
  PCs devueltas, jugadores, juegos ordenados, total, alias e instrucciones de transferencia y
  comprobante por WhatsApp; enlace a `/?cuenta=reservas`.
- La reserva pública queda `pending_payment` sin TTL hasta que el admin apruebe el pago; la
  cancelación por el usuario queda fuera de alcance.

## Cambios v1.2

- Pago **dual**: MercadoPago online completo **o** transferencia manual a alias configurable con
  comprobante por WhatsApp; ninguno reemplaza al otro.
- Monto = `pricing_tier.hourly_price_ars × duration_hours` con los tiers verificados (1p 5.000 … 6p
  24.000 ARS/hora); el ejemplo de $20.000 es 5p × 1h.
- Mensajes solo **copiar/pegar**: plantillas canónicas con botón de copia; sin API de WhatsApp, sin
  `wa.me` automático ni proveedor en v1.
- Asimetría de holds: transferencia queda `pending_payment` **sin TTL** y bloquea hasta confirmación
  o cancelación del admin; MercadoPago libera por webhook o TTL app-side de 30 min.
- Confirmación manual de transferencia por admin y alias en `site_settings.transfer_alias`; si está
  vacío, la transferencia no se ofrece y el formulario público bloquea la creación con 422.
- Verificación de transferencia **best-effort**: cualquier fuente alcanza (captura por WhatsApp, chequeo manual de movimientos de MP, aviso de ingreso futuro o confirmación en persona); `proof_reference` es opcional y la UX de confirmación/detección automática queda a cargo del admin (diferida).
- `payment_method` pasa a `mercadopago | transfer | cash`; requiere **rebuild** de `reservations`.
- Hechos de MercadoPago corregidos: manifiesto de firma y `date_of_expiration` solo offline; lo no
  verificado queda marcado "por validar". v1.1 queda como histórico.

## Cambios v1.1

- (Histórico) Pago online con MercadoPago (ARS, Checkout Pro); v1.2 suma la transferencia manual.
- `payment_status` separado del estado de la reserva (`pending | approved | rejected | expired |
  refunded | partially_refunded`), con el webhook como fuente de verdad.
- Reservas que cruzan medianoche **solo por admin/API**; ocultas del sitio público pero bloqueando
  disponibilidad.
- `reservations.visibility IN ('public','internal')`; las internas se excluyen de todo DTO público y
  el filtro vive en la capa de lectura compartida.
- Devoluciones y auditoría de pagos: tablas `payment_events` y `refunds`; el webhook nunca confía en
  el cuerpo.
- (Histórico) TTL de `pending_payment` de MercadoPago (30 min) con liberación condicional y carrera
  webhook-vs-TTL resuelta por `UPDATE` condicional.
- Nuevas decisiones abiertas (h–l) y migraciones renumeradas 0003–0010 (§10 y plan).

## Contrato congelado

Este documento fija el diseño del backend de reservas de NAC y el contrato que el plan por fases
(`docs/plan-phases.md`) da por congelado. Los puntos que no se negocian:

1. El **programa de administración es una aplicación separada**, fuera del Next.js app. Consume una
   API HTTP máquina-a-máquina que expone este proyecto. Un `/admin` interno queda solo como
   alternativa listada, nunca como camino principal.
2. **Un único servicio de dominio** en servidor es dueño de la disponibilidad y de la creación. El
   Server Action público y el Route Handler de la API externa son adaptadores finos. No se duplica
   lógica de disponibilidad.
3. El anti-doble-reserva es un **claim atómico de `reservation_slots`** dentro de **una** sola
   `transaction("write")`. La violación de PK se traduce en conflicto (409). No se usa `batch()` para
   el claim.
4. Dos ciclos de vida. **MercadoPago:** `pending_payment` (franjas reclamadas, preferencia creada) →
   `reserved` con el webhook `approved`; `rejected`/`expired` o el TTL app-side (30 min) pasan a
   `cancelled` y liberan franjas. **Transferencia:** `pending_payment` (franjas reclamadas, **sin
   TTL**) → `reserved` solo cuando un admin confirma el comprobante (`payment_status='approved'`,
   `method='transfer'`, `confirmed_by`, `confirmed_at`, `proof_reference`); hasta entonces bloquea;
   el admin puede cancelar y liberar. `occupied` es opcional; luego `completed`; `cancelled` con
   devolución. `reserved` = pagada/confirmada. `no_show` queda diferido a 0010. `payment_status` es
   independiente: `pending | approved | rejected | expired | refunded | partially_refunded`.
5. Pago **dual**: el monto es `pricing_tier.hourly_price_ars × duration_hours` (ARS). El usuario
   elige MercadoPago (online completo) **o** transferencia a `site_settings.transfer_alias`
   (comprobante por WhatsApp, confirmación manual del admin). El mostrador registra **solo**
   extras/ajustes y liquida al completar. `total_price_ars` es inmutable; `final_amount_ars` = total
   + extras − descuentos. Si `transfer_alias` está vacío, la transferencia se oculta y solo se ofrece
   MercadoPago.
6. Zona horaria `America/Argentina/Buenos_Aires`; `date` = fecha de inicio, `end_date` = fecha de
   fin (día siguiente si cruza medianoche). Cruzar medianoche se permite **solo** en reservas creadas
   por admin; el sitio público nunca las muestra pero sus franjas siempre bloquean disponibilidad; la
   reserva pública rechaza cruzar medianoche.
7. `reservations.visibility IN ('public','internal')`: las internas se excluyen de todo DTO público
   (sin organizador, jugadores ni detalle) pero sus franjas cuentan para disponibilidad. Se aplica en
   la capa de lectura compartida, no en la UI.
8. La caché compartida de actualizaciones de juegos vive **fuera de la base web**, en un servicio de
   la LAN. Este documento la diseña a nivel arquitectura, sin implementación.
9. Entrega de mensajes **solo copiar/pegar**: la UI muestra las plantillas canónicas con botón de
   copia; sin API de WhatsApp, sin `wa.me` automático ni proveedor en v1.
10. El plan y este diseño se mantienen consistentes: las fases referencian estas secciones y las
    migraciones `0003+` listadas al final.

**No incluye:** proveedor de correo, notificaciones automáticas, API de WhatsApp o automatización
`wa.me`, invitados por nombre+teléfono, reservas públicas que cruzan medianoche, `/admin` interno
como camino principal ni escritura de código.

## 1. Camino de escritura del servidor

### Dos adaptadores, un servicio

Conviene tener **los dos** caminos de entrada, no uno u otro:

- **Server Action** (`app/reservations/actions.ts`, estilo `"use server"` como
  `app/auth/actions.ts`) para el calendario público. Usa la cookie de sesión `nac_session`, corre en
  el mismo origen y aprovecha el manejo de formularios de Next.js.
- **Route Handler** (`app/api/v1/reservations/route.ts`) para el programa externo. Usa bearer token,
  no cookie, y tiene contrato HTTP estable.

El motivo de no elegir uno solo:

- Un Server Action **no es una API pública**. Su identificador, su serialización y su transporte son
  internos de Next.js; una aplicación de escritorio o un script no pueden consumirlo de forma
  confiable, y queda atado al build.
- Una API con token para el navegador obligaría a guardar el token en el cliente (XSS) y a
  reimplementar sesión, CSRF y expiración. La cookie HttpOnly ya resuelve eso.
- Con un solo servicio detrás, los dos adaptadores solo difieren en **autenticación y mapeo de
  errores**. La lógica de disponibilidad, precio y claim es una sola y se testea una sola vez.

El servicio propuesto vive en `lib/reservations/` y `lib/payments/`:

- `lib/reservations/service.ts` — `createPublicReservation(...)`, `createAdminReservation(...)`,
  `changeStatus(...)`, `addExtra(...)`, `settleReservation(...)`.
- `lib/reservations/read.ts` — lectura compartida y filtro de visibilidad (§4).
- `lib/reservations/types.ts` — DTOs y errores de dominio (`SlotConflictError`, `InvalidTransitionError`,
  `ValidationError`).
- `lib/payments/mercadopago.ts` — preferencias, consulta de pagos, reembolsos y verificación de firma.
- `lib/db/errors.ts` — traducción de errores SQLite/libSQL a errores de dominio.

### Secuencia de creación (método-agnóstica)

1. **Autenticar y normalizar.** El adaptador resuelve el perfil de sesión; el registro público exige
   cuenta iniciada. `source = 'online'` y `visibility = 'public'` se derivan del adaptador, nunca del
   payload. El organizador es el perfil de sesión.
2. **Validar forma.** Fecha ISO real, no anterior a hoy en Buenos Aires; `startTime` en la grilla de
   `slot_duration_minutes`; `duration_hours` entero positivo; fin `<= closing_time` y `> start_time`
   **el mismo día**: la reserva pública rechaza cruzar medianoche. `playerCount` entre 1 y 6;
   integrantes únicos, distintos del organizador y todos **usuarios NAC registrados**
   (`inviteOptions` = perfiles reales, `is_demo = 0`); no existe invitado por nombre+teléfono.
3. **Resolver precio.** Leer `pricing_tiers` por `player_count` y copiar `hourly_price_ars` y
   `total_price_ars = hourly_price_ars * duration_hours`. **No** se multiplica por la cantidad de
   jugadores: el tier ya representa al grupo. El precio se lee dentro de la misma transacción.
4. **Calcular franjas.** Para cada box y cada hora `i` en `0..duration_hours-1`, la franja es
   `slot_start = start_time + i * slot_duration_minutes`. Se exige que el inicio caiga en la grilla.
5. **Resolver boxes.** El cliente puede mandar un box preferido como **sugerencia**; el servidor
   elige los `playerCount` boxes: el preferido primero y luego los libres del mismo lado por número.
   Si no alcanzan, es `insufficient_boxes` (409/422), no un conflicto de franja.
6. **Abrir `transaction("write")`.** Revalidar mantenimiento e insertar `reservations` en
   `pending_payment` con `payment_status = 'pending'`, `payment_method` = método elegido
   (`mercadopago` o `transfer`), `source = 'online'`, `visibility = 'public'`, `date = end_date`;
   luego `reservation_players`, `reservation_boxes` y `reservation_slots` (el claim). Commit: este es
   el **hold**.

**Rama MercadoPago (después del commit)**

- Crear la preferencia (`external_reference`, `notification_url`, `back_urls`, monto
  `total_price_ars`). `date_of_expiration` solo aplica a pagos offline; **no** se usa para asumir
  vencimiento online. Guardar `payment_preference_id` y devolver `init_point`.
- Si la preferencia falla, se reintenta; si no se puede, se cancela la reserva y se liberan franjas.
  **Nunca** queda un hold de MP sin preferencia.

**Rama transferencia (después del commit)**

- **No** se crea preferencia y **no** se setea TTL. Se devuelve la reserva y los mensajes renderizados.
- La UI muestra alias (`site_settings.transfer_alias`), monto y botones de copia.
- El hold bloquea la PC hasta confirmación o cancelación manual del admin.

### Resultado inmediato en la UI

- **MercadoPago:** redirección a Checkout Pro; al volver, estado pendiente o aprobado según webhook.
- **Transferencia:** panel “pendiente de confirmación” con las plantillas y el aviso “la PC ya está
  bloqueada”. No hay auto-confirmación.

### Confirmación manual de transferencia

`POST /api/v1/reservations/{id}/confirm` (scope `reservations:confirm`), payload
`{ "method": "transfer", "confirmationSource": "screenshot | mp_manual_check | income_notification | in_person | none", "proofReference": null }`. En una transacción condicional:

- Exige `status = 'pending_payment'` y `payment_method = 'transfer'`.
- Pasa a `reserved`, setea `payment_status = 'approved'`, `confirmed_by`, `confirmed_at`,
  `confirmation_source` y, si existe, `proof_reference`.
- Inserta `payments` con `method = 'transfer'`, `gross = net = total_price_ars`, `fee = 0`,
  `recorded_via = 'admin'`.

La evidencia es **best-effort**: alcanza **cualquier** fuente —captura por WhatsApp, chequeo manual de
los movimientos de MercadoPago, un aviso de ingreso futuro o la confirmación en persona— y **no se
exige evidencia** para confirmar (`confirmation_source = 'none'` es válido). `proof_reference` es
nullable.

**Brecha operativa:** sin la app de administración (F2) no hay UI para confirmar. Se registra como
decisión abierta (m): página/acción interna protegida en F1, reordenar F2, o lanzamiento solo MP.

El orden importa: `reservations` primero por las claves foráneas; `reservation_slots` al final, para
que el claim sea el último paso y cualquier violación de PK aborte todo. Las llamadas externas (MP)
van **después** del commit; la rama transferencia no tiene llamada externa.

### Creación por admin/API

El adaptador de admin/API reutiliza el mismo servicio con variantes explícitas:

- Puede crear `visibility = 'internal'` y reservas que **cruzan medianoche** (`endDate` distinto de
  `date`); en ese caso las filas de `reservation_slots` llevan la fecha real de cada franja y se
  insertan en ambos días.
- Puede marcar la reserva como pagada en mostrador (`payment_status = 'approved'`) y pasar a
  `reserved` en la misma transacción, sin preferencia de MP.
- El `source` es `admin`; el actor y el token quedan auditados en `reservation_status_events`.

### Webhook de MercadoPago

`POST /api/v1/payments/mercadopago/webhook` **no** usa bearer token: lo llama MercadoPago.

1. Verificar `x-signature` y `x-request-id` con `MERCADOPAGO_WEBHOOK_SECRET`; si la firma no valida,
   `401` sin efectos.
2. Consultar el pago en la API de MP por id; **nunca** confiar en el monto ni en el estado del cuerpo.
3. Registrar el evento en `payment_events` con el id único de MP (idempotencia). Un evento repetido
   devuelve `200` sin reprocesar.
4. Transicionar solo si la reserva sigue en `pending_payment` y `payment_status <> 'approved'`, con un
   `UPDATE` condicional. Si el pago fue aprobado: insertar `payments` (bruto, comisión MP, neto,
   `provider_payment_id`), marcar `payment_status = 'approved'` y pasar a `reserved` en la misma
   transacción.
5. Si la reserva ya está `cancelled`/`expired` (perdió la carrera contra el TTL), registrar el evento
   y marcar el caso para devolución/manual; **nunca** resucitar la reserva.
6. Si el pago se rechaza o expira, registrar el evento y cancelar condicionalmente liberando franjas.

### Estado F32: formulario público real

F32 eliminó `draftReservations` y `demo-reservation-${Date.now()}` de `app/booking-calendar.tsx`.
El formulario público ahora:

- Exige sesión verificada (`getCurrentProfile()`); un envío anónimo devuelve `unauthenticated` y
  no crea filas. La UI muestra un aviso con enlace a `/login` (y `/registro`).
- Llama al Server Action `createPublicReservationAction` (`app/reservations/actions.ts`), que
  valida fecha, hora, duración, tamaño de equipo, nicks invitados, `preferredBoxId` y `gameIds`
  ordenados; resuelve invitados a perfiles reales (`is_demo = 0`), sin repetidos ni organizador;
  y delega en `createReservation` con `paymentMethod: 'transfer'`, `source: 'online'`,
  `visibility: 'public'`.
- Solo ofrece transferencia (sin selector de MercadoPago). Si `site_settings.transfer_alias` está
  vacío, `createReservation` lanza `PaymentMethodUnavailableError` y el action responde 422 con
  mensaje claro; nunca crea filas con un alias placeholder.
- Mapea errores sin lanzar al cliente: `unauthenticated` (401), `PaymentMethodUnavailableError` y
  `ValidationError` (422), `SlotConflictError`/`InsufficientBoxesError`/
  `MaintenanceConflictError` (409 con mensaje amigable) y desconocidos (500).
- Devuelve la reserva compacta (id, fecha, hora, duración, estado, total, `boxIds`, juegos
  ordenados, alias, jugadores y `warning` de PCs no contiguas), revalida `/` y el cliente refresca
  el router. En éxito muestra `app/reservation-success-panel.tsx` con estado Pendiente de pago,
  alias, total e instrucciones para transferir y enviar el comprobante por WhatsApp (sin API),
  más enlace a `/?cuenta=reservas`.
- La reserva queda `pending_payment` sin TTL, bloquea PCs y se confirma con
  `POST /api/reservations/:id/approve-payment` del admin; la cancelación por el usuario queda
  fuera de alcance. El calendario y `?cuenta=reservas` la muestran como pendiente.

La rama MercadoPago del adaptador público y el recorte de `getCalendarData` a `availability`
siguen como trabajo futuro; F32 mantiene la transferencia como único método público.

## 2. Validación de disponibilidad y anti-doble-reserva

### El cliente no es autoridad

`getBoxState`, `isOverlapping` y `allocation` en `app/booking-calendar.tsx` son presentación. No
deciden nada: sirven para pintar y para deshabilitar botones. La disponibilidad que vale es la que
calcula el servidor con `reservation_slots` y `box_maintenance`.

### Consulta autoritativa de disponibilidad

Para un intervalo `[start, end)` en una fecha, un box está libre si no tiene franjas reclamadas ni
mantenimiento superpuesto. SQL propuesta, no aplicar:

    SELECT b.id
    FROM pc_boxes b
    WHERE NOT EXISTS (
      SELECT 1
      FROM reservation_slots s
      WHERE s.date = :date
        AND s.box_id = b.id
        AND s.slot_start >= :start
        AND s.slot_start < :end
    )
    AND NOT EXISTS (
      SELECT 1
      FROM maintenance_boxes mb
      JOIN box_maintenance m ON m.id = mb.maintenance_id
      WHERE mb.box_id = b.id
        AND m.date = :date
        AND m.start_time < :end
        AND m.end_time > :start
    )
    ORDER BY b.side, b.number;

La consulta asume que **cancelar libera las franjas** (se borran las filas de `reservation_slots`).
Así la tabla de slots es un candado, no un historial, y la disponibilidad no necesita join contra
`reservations.status`. El historial queda en la reserva y en `reservation_status_events` (§3). Las
reservas `completed` conservan sus franjas: son pasado y no deben liberarse.

Las franjas se reclaman en `pending_payment`, antes de cobrar: el hold existe desde la creación. Una
reserva que cruza medianoche tiene filas con la fecha real de cada franja, así que bloquea los dos
días. La visibilidad **no** entra en la consulta: una reserva `internal` bloquea igual que una
pública.

**Asimetría de holds.** MercadoPago libera por webhook (rechazado/vencido) o por TTL app-side de 30
min. Transferencia **no tiene TTL**: queda `pending_payment` bloqueando hasta que un admin confirme o
cancele. El barrido TTL solo toca `payment_method='mercadopago'`.

**Ocupación vs. estado visible.** Una reserva pendiente vuelve la franja **no reservable de
inmediato** (el claim existe), aunque el calendario la pinte como `pendiente`; al confirmarse pasa a
`confirmada`. La confirmación cambia el estado mostrado, no la ocupación: nunca hubo dos momentos de
disponibilidad.

Si se optara por conservar slots de canceladas, habría que unir `reservations` y filtrar
`status <> 'cancelled'`; es más frágil y más caro. No se recomienda.

### Algoritmo de claim

El claim se ejecuta al crear el hold (`pending_payment`), no al aprobarse el pago.

1. Calcular la lista exacta de pares `(date, box_id, slot_start)` para los boxes elegidos y todas las
   horas.
2. Abrir `transaction("write")`.
3. Revalidar mantenimiento (no está representado en slots) para esos boxes e intervalo.
4. Insertar `reservations`, `reservation_players` y `reservation_boxes`.
5. Insertar todas las filas de `reservation_slots`.
6. Insertar el evento de estado inicial si corresponde.
7. Commit.

Cualquier violación de PK/UNIQUE en `reservation_slots` aborta la transacción completa. No hay
“reservar lo que se pueda”: o entran todos los boxes y todas las horas, o no entra nada.

### Concurrencia: local vs. libSQL compartido

**Local (`file:`).** `lib/db/driver.ts` usa `node:sqlite` (`DatabaseSync`) con
`PRAGMA foreign_keys = ON`, `busy_timeout = 5000` y WAL. `LocalTransaction` abre una conexión nueva y
hace `BEGIN IMMEDIATE`. En un solo proceso Node, las requests se intercalan en los `await`, pero
`BEGIN IMMEDIATE` toma el lock de escritura y el `busy_timeout` hace esperar a la segunda hasta 5
segundos. Los escritores se serializan; los lectores no se bloquean por WAL. El claim es seguro
incluso con dos requests concurrentes en el mismo proceso.

**Producción compartida (libSQL/Turso).** Puede haber varias instancias del Next.js app. Ahí
`transaction("write")` abre una transacción de escritura y la unicidad de
`reservation_slots (date, box_id, slot_start)` es el árbitro entre procesos: el que pierde recibe un
error de constraint. La lectura previa de disponibilidad es solo orientativa; la verdad la decide el
INSERT.

**Por qué no `batch()`.** `LocalDatabaseClient.batch()` ignora su argumento de modo y siempre envuelve
en `BEGIN IMMEDIATE`; `RemoteDatabaseClient.batch()` sí reenvía el modo a libSQL. El mismo código
tendría semántica distinta según el driver. Además, `batch()` es una lista de sentencias: no permite
intercalar la revalidación de mantenimiento con los inserts ni mapear con precisión qué sentencia
falló. Para el claim se usa `transaction("write")` explícito, con rollback y error de dominio.
`batch()` queda para migraciones y seeds.

### Mapeo de errores

| Situación | Detección | Respuesta |
|---|---|---|
| PK/UNIQUE de `reservation_slots` | `SQLITE_CONSTRAINT_PRIMARYKEY` o mensaje `UNIQUE constraint failed: reservation_slots...` | `409 slot_conflict` con `details.conflicts` |
| FK o CHECK | `SQLITE_CONSTRAINT_FOREIGNKEY` / `SQLITE_CONSTRAINT_CHECK` | `422 validation_error` |
| Base ocupada | `SQLITE_BUSY` o `database is locked` | `503` con `Retry-After: 1` |
| Red libSQL | error de fetch/HTTP | `503` reintentable |

La detección se centraliza en `lib/db/errors.ts`; nunca se filtra el mensaje SQL crudo al cliente.
Un error de FK no es un 409: es un bug o un dato inválido.

### Idempotencia y reintentos

v1 no agrega tabla de idempotencia general: el botón se deshabilita mientras corre la acción y, ante
un 409, el cliente refresca disponibilidad y muestra el conflicto; no reintenta a ciegas. El webhook
de MP ya es idempotente por `payment_events`. Si se quiere soporte de `Idempotency-Key` para el admin
externo (F5), se agrega una tabla
`idempotency_keys(key, actor, request_hash, reservation_id, created_at)`: la misma clave con el mismo
cuerpo devuelve la reserva original; con cuerpo distinto, `422`.

### TTL de `pending_payment` (solo MercadoPago)

Una reserva `pending_payment` de **MercadoPago** que nunca se paga no puede bloquear el box para
siempre. El TTL es **app-side**, de **30 minutos**, y es la autoridad para liberar holds de MP: la
expiración de la preferencia de Checkout Pro no es confiable para pagos online
(`date_of_expiration` está documentada solo para pagos offline; `expires`/`expiration_date_to` son
legacy → **por validar**). Se libera con un barrido perezoso en `getAvailability`/la creación y,
opcionalmente, un job programado. La liberación es **condicional** y **solo aplica a MP**:

    UPDATE reservations
    SET status = 'cancelled', payment_status = 'expired', cancelled_at = :now
    WHERE id = :id
      AND status = 'pending_payment'
      AND payment_method = 'mercadopago'
      AND payment_status <> 'approved';

seguida del borrado de `reservation_slots` en la misma transacción. Un hold de **transferencia no
expira**: se libera únicamente por confirmación o cancelación del admin.

**Carrera webhook vs. TTL (solo MP).** Ambos usan `UPDATE` condicional. Si el webhook llega después
de que el TTL canceló, el `UPDATE` no afecta filas: se registra el evento en `payment_events` y se
dispara el camino de devolución/manual; la reserva **no** se resucita. Si el webhook gana, el TTL no
encuentra filas en `pending_payment` y no libera nada.

## 3. Flujo de estados y transiciones

### Estado de la reserva

Estados del CHECK: `pending_payment`, `reserved`, `occupied`, `completed`, `cancelled`.
`pending_payment` = hold con preferencia de pago creada; **`reserved` = pagada/confirmada**;
`occupied` = en curso (opcional); `completed` = finalizada; `cancelled` = cancelada.

| Desde | Hacia | Disparador | Precondiciones | Efectos |
|---|---|---|---|---|
| `pending_payment` | `reserved` | webhook MP `approved` | `payment_status = 'pending'`; reserva aún en hold | inserta `payments`; `payment_status='approved'`; franjas se mantienen |
| `pending_payment` | `reserved` | admin confirma transferencia | `method='transfer'`; admin verificó por cualquier fuente disponible (evidencia best-effort) | `payment_status='approved'`; `confirmed_by/at`; `confirmation_source`; `proof_reference` opcional; inserta `payments`; franjas se mantienen |
| `pending_payment` | `cancelled` | webhook `rejected`/`expired`, TTL o admin | pago no aprobado | `payment_status='rejected'/'expired'`; borra franjas; evento |
| `pending_payment` | `cancelled` | admin cancela transferencia | `method='transfer'`; admin juzgó que el pago no se recibió | borra franjas; evento; `payment_status` queda `pending` o `rejected` |
| `reserved` | `occupied` | admin o sistema | llegó `start_time` (admin puede forzar con nota) | evento; franjas sin cambio |
| `reserved` | `completed` | admin | fin alcanzado; extras liquidados | evento; cierre de cuenta |
| `occupied` | `completed` | admin | fin alcanzado | evento |
| `reserved` | `cancelled` | admin | antes del inicio | devolución según política (j); borra franjas; evento |
| `occupied` | `cancelled` | admin | caso excepcional | no libera franjas pasadas; devolución; evento |
| `pending_payment` o `reserved` | `no_show` | admin | no se presentó | **DIFERIDO**: requiere migración 0010 con rebuild |
| `completed` o `cancelled` | cualquiera | nadie | estado terminal | corregir con nota o nueva reserva |

### Estado del pago

`payment_status` es independiente del estado de la reserva:

| `payment_status` | Significado | Quién lo setea |
|---|---|---|
| `pending` | preferencia creada, sin pago confirmado | creación del hold |
| `approved` | pago aprobado por MP o transferencia confirmada por admin | webhook / admin |
| `rejected` | MP rechazó el pago | webhook |
| `expired` | TTL o preferencia vencida sin pago | barrido TTL |
| `refunded` | devolución total registrada | admin/servicio de reembolsos |
| `partially_refunded` | devolución parcial registrada | admin/servicio de reembolsos |

Invariante: `reserved` exige `payment_status = 'approved'`; `cancelled` por pago rechazado/vencido
exige `payment_status IN ('rejected','expired')`. Una reserva creada por admin con pago en el acto
nace `pending_payment`, registra el pago y pasa a `reserved` en la misma transacción. En
transferencia, `approved` se acompaña de `confirmed_by`, `confirmed_at` y `confirmation_source`;
`proof_reference` es opcional.

### Cancelación y devoluciones

- Cancelar antes del inicio libera franjas. Cancelar una reserva en curso no libera franjas pasadas.
- Devolución **total** o **parcial**: fila en `refunds` (`amount_ars`, `kind`, `provider_refund_id`,
  `created_by`), llamada a la API de reembolso de MP cuando el pago fue online. El estado del pago
  pasa a `refunded` o `partially_refunded`; la reserva queda terminal (`cancelled`).
- En **transferencia**, la devolución es manual (efectivo o transferencia de vuelta) con
  `refunds.provider = NULL`; no hay API de reembolso. Se registra igual para auditar el neto.
- La política de devolución (§10 j) define el monto; el sistema no la inventa.
- `no_show` no existe: el CHECK actual no lo acepta y SQLite no altera un CHECK in place. Se agrega
  en 0010 (rebuild). Mientras tanto, UI y API no deben ofrecerlo.

### Auditoría de estados

Recomendación: tabla `reservation_status_events` escrita en la misma transacción que el cambio:

- `id TEXT PRIMARY KEY`
- `reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE`
- `from_status TEXT` (NULL en la creación)
- `to_status TEXT NOT NULL`
- `actor_type TEXT NOT NULL CHECK (actor_type IN ('user','admin','system','api'))`
- `actor_profile_id TEXT REFERENCES profiles(id)` (nullable)
- `api_token_id TEXT REFERENCES api_tokens(id)` (nullable)
- `note TEXT`
- `created_at TEXT NOT NULL`

Con esto se responde quién confirmó, quién canceló y cuándo. La tabla se agrega en `0007_*.sql` (F5).

## 4. Capa de lectura y consulta compartida

Un solo módulo, `lib/reservations/read.ts`, usado por el calendario público, el Server Action y la
API. No se reimplementa disponibilidad en ningún adaptador.

### Formas de retorno

    type SlotState =
      | "available" | "pending_payment" | "reserved"
      | "occupied" | "completed" | "maintenance";
    // pending_payment se muestra "pendiente"; reserved, "confirmada".
    // Ambos son NO reservables; el estado visible no altera la ocupación.

    type Availability = {
      date: string;                 // YYYY-MM-DD
      openingTime: string;          // HH:mm
      closingTime: string;          // HH:mm
      slotDurationMinutes: number;
      boxes: Array<{
        id: string;
        side: "A" | "B";
        number: number;
        slots: Array<{ start: string; state: SlotState }>;
      }>;
    };

    type ReservationSummary = {
      id: string;
      date: string;                 // fecha de inicio
      endDate: string;              // fecha de fin (día siguiente si cruza medianoche)
      startTime: string;
      endTime: string;
      durationHours: number;
      status: ReservationStatus;
      paymentStatus: "pending" | "approved" | "rejected" | "expired" | "refunded" | "partially_refunded";
      confirmedAt: string | null;
      source: "online" | "admin";
      visibility: "public" | "internal";
      paymentMethod: "mercadopago" | "transfer" | "cash" | null;
      hourlyPriceArs: number;
      totalPriceArs: number;
      amountPaidArs: number;        // suma neta de payments
      boxIds: string[];
      organizer: { id: string; username: string };
    };

    type ReservationDetail = ReservationSummary & {
      playerProfileIds: string[];   // solo admin o el propio organizador
      statusEvents: StatusEvent[];  // solo admin
    };

Funciones:

- `getAvailability(date, { viewer })` — lee `pc_boxes`, `site_settings`, `box_maintenance`,
  `maintenance_boxes`, `reservation_slots` y `reservations` (para el estado). Devuelve estados por
  box y franja. Cuenta las franjas de reservas `internal` y de las que cruzan medianoche, pero
  **no** devuelve ids de jugadores, organizador, usernames ni el detalle de la reserva.
- `getReservationsForRange(from, to, { viewer })` — admin ve todo; un usuario ve solo las reservas
  públicas donde es organizador o jugador; visitante no ve ninguna. Las `visibility='internal'` y las
  que cruzan medianoche **nunca** aparecen para viewers públicos. Los montos y estados se incluyen;
  los jugadores solo para admin o para la propia reserva.
- `getReservationById(id, { viewer })` — detalle con la misma regla de visibilidad; una reserva
  `internal` devuelve `404` para un viewer público.
- `getDailyClosePreview(date)` — §7.

### Qué queda de `getCalendarData`

`getCalendarData(today, canViewPastDays)` sigue existiendo para lo que no es reserva:

- **Se mantiene:** `pricing`, `boxes` (para la grilla), `maintenance` (para pintar), `openingTime`,
  `closingTime`, `slotDurationMinutes`.
- **Se reemplaza:** `reservations` por `getAvailability(selectedDate)` y, si hay sesión,
  `getReservationsForRange` acotado a las propias.
- **Se condiciona:** `playerOptions` e `inviteOptions` solo se entregan con sesión iniciada. Hoy
  `getCalendarData` devuelve **todos** los perfiles a cualquier visitante y el calendario muestra el
  nick de cada box ocupado con `getBoxPlayerUsername`. Eso es una fuga de PII: el calendario público
  debe mostrar “Reservada” sin username. Lo mismo aplica a las reservas `internal`: no se muestran ni
  se detallan. El detalle con nicks queda para admin o para el dueño de la reserva.

El filtro de `visibility` y de reservas que cruzan medianoche vive **solo** en
`lib/reservations/read.ts`: ningún adaptador (Server Action, Route Handler o UI) lo reimplementa.

La lectura no es el árbitro: `getAvailability` sirve para pintar y para el pre-chequeo; la creación
revalida dentro de la transacción (§2).

## 5. API máquina-a-máquina para el programa externo

El programa de administración es **otra aplicación** (web, desktop o script). No comparte cookie ni
sesión con el sitio. Se autentica con bearer token y habla `/api/v1/*`.

El adaptador de admin puede crear reservas `visibility='internal'` y reservas que cruzan medianoche
(`endDate`). El adaptador público —Server Action y API pública— rechaza ambas cosas con `422`. El
webhook de MercadoPago no forma parte de esta superficie autenticada por token.

### Esquema de tokens

- Token opaco de 32 bytes aleatorios, base64url, con prefijo visible `nac_live_` para identificarlo
  en logs y soporte.
- Se guarda **solo** `sha256(token)` en `api_tokens.token_hash`. No se usa scrypt: el token ya tiene
  256 bits de entropía y el hash tiene que ser buscable por índice.
- Campos: `id`, `token_hash` (UNIQUE), `prefix`, `label`, `scopes` (JSON validado en app),
  `created_at`, `expires_at` (nullable), `revoked_at` (nullable), `last_used_at` (nullable),
  `created_by_profile_id` (nullable).
- Revocación: `UPDATE api_tokens SET revoked_at = ...`; el chequeo es por request.
- `last_used_at` se actualiza con throttle (por ejemplo, si pasó más de 60 s) para no escribir en
  cada llamada.
- El token en claro se muestra una sola vez al crearlo. Nunca se imprime en logs ni se guarda en el
  repositorio.

### Scopes

| Scope | Permite |
|---|---|
| `availability:read` | `GET /availability` |
| `reservations:read` | listar y ver reservas |
| `reservations:write` | crear reservas y cambiar estado |
| `reservations:confirm` | confirmar transferencias con evidencia best-effort |
| `payments:write` | registrar extras, ajustes y devoluciones |
| `close:write` | leer y cerrar caja |
| `catalog:read` | leer tiers, boxes y settings |
| `admin` | todos los anteriores (super token) |

`reservations:read` implica `availability:read`. Un token sin el scope requerido devuelve `403`.

### Endpoints

| Método | Ruta | Scope | Descripción |
|---|---|---|---|
| GET | `/api/v1/availability?date=` | `availability:read` | disponibilidad por box/franja, sin PII |
| GET | `/api/v1/reservations?from=&to=&status=` | `reservations:read` | listado por rango |
| POST | `/api/v1/reservations` | `reservations:write` | crear reserva (mismo servicio que el sitio; admin puede `internal`/cruzar medianoche) |
| GET | `/api/v1/reservations/{id}` | `reservations:read` | detalle |
| PATCH | `/api/v1/reservations/{id}/status` | `reservations:write` | transición validada |
| POST | `/api/v1/reservations/{id}/confirm` | `reservations:confirm` | confirmar transferencia (`method`, `confirmationSource`, `proofReference` opcional) |
| POST | `/api/v1/reservations/{id}/payments` | `payments:write` | registrar cobro de mostrador |
| POST | `/api/v1/reservations/{id}/extras` | `payments:write` | registrar extras/ajustes de mostrador |
| POST | `/api/v1/reservations/{id}/refunds` | `payments:write` | registrar devolución |
| GET | `/api/v1/daily-close?date=` | `close:write` | previsualizar cierre |
| POST | `/api/v1/daily-close` | `close:write` | cerrar caja del día |
| GET | `/api/v1/catalog` | `catalog:read` | tiers, boxes, horarios |

El `POST /reservations` y el `PATCH /status` llaman a `lib/reservations/service.ts`, igual que el
Server Action. Un conflicto devuelve el mismo 409 que el sitio público. En el adaptador de admin, el
`POST` acepta `visibility: 'internal'` y `endDate` para cruzar medianoche; el Route Handler público y
el Server Action **rechazan** ambos (`422`). El webhook de MP vive en
`/api/v1/payments/mercadopago/webhook` y queda **fuera** de la superficie bearer: lo autentica la
firma, no un token. La app de administración es F2; mientras no exista, la confirmación de
transferencias necesita una superficie interina (decisión m).

### Modelo de errores

    {
      "error": {
        "code": "slot_conflict",
        "message": "La franja ya está tomada.",
        "details": { "conflicts": [{ "date": "2026-12-05", "boxId": "A3", "slotStart": "21:00" }] }
      },
      "request_id": "..."
    }

Códigos: `unauthorized` (401), `forbidden` (403), `not_found` (404), `validation_error` (422),
`slot_conflict` (409), `invalid_transition` (409), `insufficient_boxes` (409), `rate_limited` (429),
`internal_error` (500), `unavailable` (503). El `request_id` se acepta por `X-Request-Id` o se genera
y se devuelve.

### Versionado, límites y auditoría

- Prefijo `/api/v1`. Solo cambios aditivos dentro de v1; un cambio incompatible abre `/api/v2` y
  anuncia `Deprecation`/`Sunset` en la respuesta vieja.
- Rate limit por token y por IP: por ejemplo 120 requests/minuto, con `429` y `Retry-After`. En v1
  puede ser en memoria por instancia; con varias instancias hay que moverlo a base o a un servicio
  compartido (F5).
- Auditoría: `reservation_status_events.actor_type = 'api'` y `api_token_id`; `payments.recorded_via
  = 'api'` y `recorded_by_token_id`; `last_used_at` en el token.
- CORS: solo el origen configurado en `ADMIN_APP_ORIGIN`, sin wildcard. Como no hay cookies en
  `/api/v1`, no hay CSRF de cookie; el token viaja en el header y exige TLS.

### Convivencia con la sesión por cookie

Son dos planos separados. Las páginas y los Server Actions siguen usando `nac_session` HttpOnly. Los
Route Handlers de `/api/v1` **no leen cookies**: resuelven el actor solo por bearer. Un helper
`resolveApiActor(request)` valida hash, vencimiento, revocación y scopes. Así no se mezclan CSRF,
cookies y tokens, y el admin externo no depende del login del sitio.

## 6. Pagos: MercadoPago y transferencia manual

### Comparación de métodos

| Método | Quién confirma | Evidencia | Liberación del hold | Devolución | Comisión |
|---|---|---|---|---|---|
| MercadoPago | webhook de MP | pago en MP (`provider_payment_id`) | `approved` → `reserved`; `rejected`/`expired` o TTL app-side 30 min → `cancelled` | API de reembolsos MP | fee de MP |
| Transferencia | admin | cualquier evidencia best-effort (captura, chequeo de movimientos MP, en persona) o ninguna; `proof_reference` opcional | confirmación manual → `reserved`; **sin TTL** | manual (efectivo/transferencia de vuelta) | sin fee |

### Precio: tiers verificados

`total_price_ars = pricing_tier.hourly_price_ars × duration_hours` (ARS enteros).

| Jugadores | ARS/hora |
|---|---|
| 1 | 5.000 |
| 2 | 9.000 |
| 3 | 14.000 |
| 4 | 18.000 |
| 5 | 20.000 (destacado) |
| 6 | 24.000 |

El ejemplo de $20.000 corresponde a **5 jugadores × 1 hora**, no a una tarifa general.

### Plantillas canónicas (copiar/pegar)

Organizador:

```text
Buenos días! {organizador}, realizaste una reserva para jugar con {lista_jugadores}. Te recordamos que para confirmar la reserva tenés que abonar {monto} a este alias: {alias}. Una vez confirmada la misma se cambiará el estado de las PCs en el calendario online. Gracias por elegirnos.
```

Invitado:

```text
Buenos días {invitado}, fuiste invitado a jugar en Necochea Arena Center el día {fecha} a las {hora} por parte de {organizador}; también van a estar {otros_jugadores}. Hablá con ellos para organizar. ¡Te esperamos!
```

Reglas de placeholders:

- `{organizador}` = username; `{invitado}` = username del destinatario.
- `{lista_jugadores}` = otros jugadores sin el organizador, separados por coma. Si está vacío, se
  elimina el segmento “ con {lista_jugadores}” y queda “para jugar.”.
- `{monto}` = ARS con separador de miles y `$` (es-AR, sin decimales).
- `{alias}` = `site_settings.transfer_alias`.
- `{fecha}` = dd/mm/yyyy; `{hora}` = HH:mm; zona `America/Argentina/Buenos_Aires`.
- `{otros_jugadores}` = organizador + otros invitados sin el destinatario, separados por coma. Si
  solo está el organizador, se renderiza “también va a estar {organizador}”.
- Solo copiar/pegar: el teléfono es irrelevante; `profiles.phone` es NOT NULL pero los placeholders
  demo no bloquean nada. Sin API de WhatsApp ni `wa.me` automático en v1.

### Alias configurable

`site_settings.transfer_alias TEXT NOT NULL DEFAULT ''`. Si está vacío, la transferencia no se
ofrece y el formulario público (solo transferencia) bloquea la creación con 422
(`PaymentMethodUnavailableError`); configurarlo es requisito para habilitar reservas públicas.

### Hechos de MercadoPago

- **Webhook:** headers `x-signature` y `x-request-id`; `x-signature` es `ts=<epoch>,v1=<hex>`.
  Firma = HMAC-SHA256 sobre el manifiesto
  `id:{data.id};request-id:{x-request-id};ts:{ts};` (omitir pares vacíos, `;` final), con el secreto
  de webhook por aplicación. `ts` vive en el mismo header, no en otro.
- **Preferencia:** `POST /checkout/preferences`; `date_of_expiration` (ISO 8601) está documentada
  para Checkout Pro **solo en pagos offline**. `expires` / `expiration_date_from` /
  `expiration_date_to` son legacy → **por validar**; no se usan. No asumir que Checkout Pro impone
  30 min: el TTL app-side es la autoridad y el webhook reconcilia.
- **Consulta de pago:** `GET /v1/payments/{id}`; campos `status`, `status_detail`,
  `transaction_amount`, `transaction_amount_refunded`, `money_release_date` y
  `transaction_details.net_received_amount`. La forma de `fee_details[]` (array raíz) → **por
  validar**.
- **Reembolsos:** `POST /v1/payments/{id}/refunds`; total = body vacío; parcial = `{ "amount": N }`;
  ventana de 180 días; saldo suficiente. Los strings exactos de estado resultante → **por validar**.
- **Liquidaciones:** “Reporte de Liberaciones” (CSV/XLSX, panel o API de reportes) más
  `GET /v1/payments/search` y `money_release_date`. Rutas exactas de reporte → **por validar**.
- **Idempotencia:** entrega at-least-once, timeout de 22 s, reintentos cada 15 min hasta `200/201`;
  deduplicar por `id` de evento. Redacción exacta del SLA → **por validar**.

### Confirmación manual de transferencia

`POST /api/v1/reservations/{id}/confirm` setea `payment_status='approved'`, `confirmed_by`,
`confirmed_at`, `confirmation_source` y, si existe, `proof_reference`; pasa a `reserved` e inserta
`payments` con `method='transfer'`, `gross = net = total_price_ars`, `fee = 0`, `recorded_via='admin'`.
No se exige evidencia: `confirmation_source='none'` es válido y `proof_reference` es nullable.

### Qué registra el webhook

`payments` guarda movimientos, no solo cobros:

- `provider = 'mercadopago'`, `provider_payment_id`, `provider_status`.
- `gross_amount_ars`, `fee_amount_ars` (comisión MP), `net_amount_ars` (acreditado).
- `kind IN ('payment','refund','adjustment')`, `method` para movimientos de mostrador.
- `business_date`, `paid_at`, `recorded_via IN ('provider','admin','api','system')`.

El webhook solo inserta `payments` cuando consultó el pago en MP y lo vio `approved`. El monto del
cuerpo se ignora.

### Extras y liquidación en mostrador

- `reservation_extras` registra extensiones, consumo y descuentos (`amount_ars` con signo,
  `reason`, `created_by`).
- `final_amount_ars = total_price_ars + sum(extras)`. Se calcula al completar; `total_price_ars`
  nunca se reescribe.
- El mostrador **no** vuelve a cobrar la reserva: solo extras/ajustes. `payment_method` sigue
  existiendo para esos movimientos; el cobro online queda identificado por `provider`.

### Devoluciones

- Fila en `refunds` (`payment_id`, `amount_ars`, `kind IN ('full','partial')`, `provider_refund_id`,
  `created_by`, `created_at`).
- MP: se llama a `POST /v1/payments/{id}/refunds`; el resultado actualiza `payment_status` a
  `refunded`/`partially_refunded` y `refunds.provider_refund_id`.
- Transferencia: devolución manual con `refunds.provider = NULL`.
- Nunca se borran filas: `payments`, `payment_events` y `refunds` son append-only.

## 7. Cierre diario

### Qué debe exponer cada reserva

Para cerrar un día, la lectura tiene que devolver por reserva:

`id`, `business_date` (= `date` de inicio), `status`, `payment_status`, `payment_method` (movimientos
de mostrador), `total_price_ars`, `extras_total_ars`, `final_amount_ars`, `amount_paid_ars` (neto de
`payments`), `refunded_ars`, `paid_at` (último evento), `source`, `visibility`, organizador (`id`,
`username`), `boxIds`, `created_at`.

### Atribución por fecha de negocio

- Todo se calcula en `America/Argentina/Buenos_Aires`. Fecha ISO `YYYY-MM-DD`, hora `HH:mm`.
- `payments.business_date` se imputa a la **fecha de inicio** de la reserva, incluso si cruza
  medianoche: la reserva completa pertenece a ese día de negocio.
- `paid_at` guarda el instante real en UTC para la caja física.
- En transferencia, `paid_at` = momento de confirmación del admin; puede ser posterior al
  `business_date` (la reserva se imputa a la fecha de inicio, no al día del comprobante).
- **Consecuencia:** el efectivo contado en mostrador en el día calendario puede no coincidir con lo
  atribuido al día de negocio (una reserva que empieza a las 23:30 y termina 01:00 se imputa al día
  de inicio). El cierre lo muestra, no lo “corrige”.
- El cierre muestra dos vistas: **devengado** (por `business_date`) y **cobrado** (por fecha local de
  `paid_at`). La diferencia es timing, no un error.
- Cruzar medianoche solo existe en reservas de admin; se atribuyen igual a su `date` de inicio.

### Reconciliación por método

Por cada día se compara:

- **Bruto aprobado MP**: `sum(payments.gross_amount_ars)` con `provider='mercadopago'` y
  `provider_status='approved'`.
- **Comisión MP**: `sum(payments.fee_amount_ars)`.
- **Neto acreditado MP**: `sum(payments.net_amount_ars)`.
- **Payout**: estado y fecha de liquidación informados por MP (consulta/conciliación asistida); el
  cierre guarda el neto esperado y la diferencia contra lo acreditado.
- **Transferencia confirmada**: `payments.method='transfer'`, `gross = net`, `fee = 0`,
  `confirmed_by/confirmed_at`, `confirmation_source` y `proof_reference` opcional; no hay payout de MP.
- **Extras de mostrador**: `reservation_extras` y `payments` con `recorded_via IN ('admin','api')`.
- **Devoluciones**: `refunds` y `payments.kind='refund'`.

### Casos borde de conciliación (F3, no v1)

- **Importe distinto:** el ingreso puede ser parcial, mayor o de un tercero; se registra el monto real
  en `payments.gross_amount_ars` y la diferencia queda como pendiente/ajuste, sin reescribir
  `total_price_ars`.
- **Ingreso posterior a la cancelación:** movimiento huérfano; se registra en `payment_events`/
  `payments` y se marca para devolución manual; no se resucita la reserva.
- **Misma transferencia reclamada para dos reservas pendientes:** se confirma una sola; la otra queda
  pendiente o se cancela, con nota y auditoría.
- **Varios pendientes que solo coinciden por monto:** la coincidencia por importe no alcanza para
  imputar; el admin debe identificar la reserva (remitente/fecha/alias) o confirmar en persona.

### Tablas propuestas (no aplicar)

    CREATE TABLE daily_closes (
      id TEXT PRIMARY KEY,
      business_date TEXT NOT NULL UNIQUE,
      closed_at TEXT NOT NULL,
      closed_by_profile_id TEXT REFERENCES profiles(id),
      expected_cash_ars INTEGER NOT NULL DEFAULT 0,
      expected_transfer_ars INTEGER NOT NULL DEFAULT 0,
      expected_mp_gross_ars INTEGER NOT NULL DEFAULT 0,
      expected_mp_fee_ars INTEGER NOT NULL DEFAULT 0,
      expected_mp_net_ars INTEGER NOT NULL DEFAULT 0,
      counted_cash_ars INTEGER,
      counted_transfer_ars INTEGER,
      difference_ars INTEGER,
      payout_status TEXT,
      payout_at TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE daily_close_lines (
      id TEXT PRIMARY KEY,
      close_id TEXT NOT NULL REFERENCES daily_closes(id) ON DELETE CASCADE,
      reservation_id TEXT NOT NULL REFERENCES reservations(id),
      payment_id TEXT REFERENCES payments(id),
      kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund', 'extra', 'pending')),
      method TEXT CHECK (method IN ('cash', 'transfer', 'mercadopago')),
      provider TEXT,
      gross_ars INTEGER,
      fee_ars INTEGER,
      net_ars INTEGER,
      amount_ars INTEGER NOT NULL,
      note TEXT
    );

`daily_closes` guarda el snapshot; `daily_close_lines` deja el detalle inmutable. Un cierre por
`business_date` (`UNIQUE`); corregir uno ya hecho se resuelve con nota o revisión posterior.

### Consulta de reconciliación

    SELECT provider, method,
           SUM(gross_amount_ars) AS gross_ars,
           SUM(fee_amount_ars)   AS fee_ars,
           SUM(net_amount_ars)   AS net_ars
    FROM payments
    WHERE business_date = :business_date
      AND kind = 'payment'
    GROUP BY provider, method;

Devoluciones del día:

    SELECT provider, SUM(amount_ars) AS refunded_ars
    FROM refunds
    WHERE business_date = :business_date
    GROUP BY provider;

Pendientes de mostrador:

    SELECT r.id,
           COALESCE(r.final_amount_ars, r.total_price_ars)
           - COALESCE(SUM(CASE WHEN p.kind IN ('payment','adjustment')
                               THEN p.gross_amount_ars ELSE -p.gross_amount_ars END), 0)
           AS pending_ars
    FROM reservations r
    LEFT JOIN payments p ON p.reservation_id = r.id
    WHERE r.date = :business_date AND r.status <> 'cancelled'
    GROUP BY r.id
    HAVING pending_ars > 0;

El cierre compara `expected_*` con `counted_*` y guarda `difference_ars`. La conciliación con el
payout de MP es manual/asistida: no hay acreditación automática contra un banco.

## 8. Mapa tabla por tabla

### `reservations`

- **Rol:** cabecera de la reserva; estado, intervalo, organizador, snapshot de precio, pago, origen y
  visibilidad.
- **Ya soporta:** fecha/hora, duración, estados del CHECK, `payment_method` nullable, precios,
  `source online|admin`, índices por fecha y organizador.
- **Cambios requeridos (0003, rebuild):** `payment_method` CHECK pasa a
  `('mercadopago','transfer','cash')` (SQLite no permite ALTER CHECK: **rebuild** de la tabla), más
  `visibility IN ('public','internal')`, `end_date`, `final_amount_ars`, `extras_total_ars`,
  `payment_status`, `payment_preference_id`, `confirmed_by`, `confirmed_at`, `confirmation_source`,
  `proof_reference` (nullable),
  `updated_at`, `cancelled_at`, `cancelled_by_profile_id`, `notes`, `created_by_profile_id`,
  `external_ref`, índices `(date, status)` y `(visibility, date)`. `no_show` se agrega recién en 0010.

### `reservation_players`

- **Rol:** roster de la reserva, con posición.
- **Ya soporta:** un perfil por reserva (PK), posición única.
- **Cambios (0003/0004):** índice por `profile_id` para historial. La convención de que el
  organizador va en `position = 0` se valida en el servicio, no en el esquema.

### `reservation_boxes`

- **Rol:** boxes asignados, con posición.
- **Ya soporta:** un box por fila, sin vínculo a jugador. Hoy el cliente infiere el jugador por
  índice (`boxIds.indexOf(boxId)` contra `playerProfileIds[index]`), lo cual es frágil.
- **Cambio requerido:** agregar `player_profile_id TEXT REFERENCES profiles(id)` nullable (0008) o,
  alternativamente, una tabla `reservation_box_players(reservation_id, box_id, profile_id)`.
  **Tradeoff:** la columna es aditiva y simple, y permite un jugador con varios boxes creando varias
  filas (no hay UNIQUE por jugador); no expresa un box compartido por dos jugadores ni un box sin
  jugador. La tabla puente normaliza todo eso, pero agrega joins y más código. Para v1 (un box por
  jugador) alcanza la columna; si el multi-box por jugador se aprueba, se backfillea desde
  `reservation_players` por `position`.

### `reservation_slots`

- **Rol:** candado de franjas; única fuente de verdad de ocupación.
- **Ya soporta:** PK `(date, box_id, slot_start)` y FK a la reserva; el seed la escribe.
- **Cambios:** ninguno de esquema en v1. Sí cambia el uso: el runtime la escribe al crear el hold y
  borra filas al cancelar/expirar. Cada fila lleva la **fecha calendario real** de su franja, así que
  una reserva que cruza medianoche inserta filas en ambos días. No se usa `batch()` para el claim.

### `pc_boxes`

- **Rol:** catálogo de los 12 puestos (A/B × 1..6).
- **Ya soporta:** lado, número y unicidad.
- **Cambios (opcional, 0011):** `is_active` para retirar un puesto sin borrar historia. El
  mantenimiento temporal ya se cubre con `box_maintenance`.

### `site_settings`

- **Rol:** configuración editable del sitio.
- **Cambio (0003):** `transfer_alias TEXT NOT NULL DEFAULT ''`. Vacío = transferencia oculta.

### `box_maintenance`

- **Rol:** bloqueos por mantenimiento.
- **Ya soporta:** fecha, hora de inicio/fin; se cruza con `maintenance_boxes`.
- **Cambios:** índice por `date`; `reason` y `created_by_profile_id` (0003/0004). Importante: el
  mantenimiento **no** está en `reservation_slots`, así que la creación debe revalidarlo dentro de
  la transacción. El alta de mantenimiento también debería rechazar boxes con slots en ese intervalo.

### `maintenance_boxes`

- **Rol:** join mantenimiento–box.
- **Ya soporta:** PK compuesta y cascada.
- **Cambios:** índice por `box_id` (0004) para la consulta de disponibilidad.

### `play_sessions`

- **Rol:** registro de tiempo jugado por perfil, juego, reserva y box.
- **Ya soporta:** duración, fecha, box; FK a reserva.
- **Cambios:** índices por `reservation_id` y `profile_id` (0004). `reservation_id NOT NULL` impide
  sesiones sin reserva (walk-in); se decide más adelante. No participa del booking.

### Tablas nuevas

| Tabla | Migración | Para qué |
|---|---|---|
| `api_tokens` | 0004 | autenticación del admin externo |
| `payments` | 0005 | movimientos MP y de mostrador (bruto, fee, neto) |
| `payment_events` | 0005 | idempotencia y auditoría del webhook |
| `refunds` | 0005 | devoluciones totales/parciales |
| `reservation_extras` | 0005 | extensiones, consumo y descuentos |
| `daily_closes` + `daily_close_lines` | 0006 | cierre y snapshot de caja |
| `reservation_status_events` | 0007 | auditoría de transiciones |
| `reservation_boxes.player_profile_id` | 0008 (opcional) | multi-box por jugador |
| `idempotency_keys` | 0005/F5 (opcional) | reintentos seguros de la API |

### DDL propuesto de pagos (no aplicar)

```sql
CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES reservations(id),
  provider TEXT,                                  -- 'mercadopago' para cobros online
  provider_payment_id TEXT,
  provider_status TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund', 'adjustment')),
  method TEXT CHECK (method IN ('cash', 'transfer', 'mercadopago')),
  gross_amount_ars INTEGER NOT NULL,
  fee_amount_ars INTEGER NOT NULL DEFAULT 0,
  net_amount_ars INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  recorded_via TEXT NOT NULL CHECK (recorded_via IN ('provider', 'admin', 'api', 'system')),
  recorded_by_profile_id TEXT,
  recorded_by_token_id TEXT,
  payout_status TEXT,
  payout_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX payments_reservation_idx ON payments (reservation_id);
CREATE INDEX payments_business_provider_idx ON payments (business_date, provider, method);

CREATE TABLE payment_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  payment_id TEXT,
  provider_payment_id TEXT,
  payload_hash TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  result TEXT,
  note TEXT
);

CREATE TABLE refunds (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES reservations(id),
  payment_id TEXT REFERENCES payments(id),
  business_date TEXT NOT NULL,
  provider TEXT,                                  -- NULL en devolución manual por transferencia
  amount_ars INTEGER NOT NULL CHECK (amount_ars >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('full', 'partial')),
  provider_refund_id TEXT,
  status TEXT NOT NULL,
  created_by_profile_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE reservation_extras (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES reservations(id),
  kind TEXT NOT NULL CHECK (kind IN ('extension', 'consumption', 'discount', 'adjustment')),
  amount_ars INTEGER NOT NULL,                    -- con signo: descuentos negativos
  reason TEXT,
  created_by_profile_id TEXT,
  created_at TEXT NOT NULL
);
```

`refunds` y `payments` son append-only; una devolución deja fila en `refunds` y su movimiento espejo en `payments` (`kind='refund'`), sin borrar el cobro original.

### Regla de snapshots

Los totales históricos se leen **siempre** de `reservations.hourly_price_ars`,
`total_price_ars` y `final_amount_ars`. Nunca se hace join contra `pricing_tiers` para recalcular una
reserva vieja. Editar un tier cambia el precio de las reservas futuras, no de las existentes.
`total_price_ars` es inmutable; `final_amount_ars` se calcula al completar con extras. Esta regla se
testea explícitamente en F1.

## 9. Dónde vive la caché compartida de actualizaciones

**Explícitamente fuera de la base web.** La caché de juegos no es un dato transaccional del sitio y
no se guarda en `node:sqlite` ni en Turso/libSQL. Razones:

- Los binarios son grandes; meterlos en la base infla backups, WAL y tiempos de restauración.
- Turso/libSQL factura transferencia y latencia; no está pensado para servir archivos a 12 puestos.
- Steam/Epic necesitan semántica de archivos o HTTP con rangos, no SQL.
- Si la base se cae, la LAN no debería quedarse sin poder actualizar.
- Las 12 PCs no deben recibir credenciales de la base.

### Arquitectura recomendada

Un equipo designado de la LAN (una PC siempre encendida o un mini servidor) actúa como nodo de
caché. Dos variantes:

- **A. File server SMB (recomendada para v1).** Una carpeta compartida “game cache” con las
  instalaciones o los instaladores. Las PCs mapean una letra estable (`S:`) por GPO o script de
  login y agregan `S:\SteamLibrary` como biblioteca de Steam. Es simple, no requiere DNS ni TLS y se
  opera con herramientas de Windows.
- **B. Proxy HTTP estilo lancache.** Un nginx/Caddy en el nodo de caché con resolución DNS local de
  los CDN de Steam; las PCs apuntan al proxy. Es más robusto para updates y no depende de que Steam
  acepte una biblioteca de red, pero exige control del DNS de la LAN.

Recomendación: empezar con A + transferencia local de Steam; pasar a B si el volumen de updates o la
cantidad de PCs lo justifican.

### Steam

- Mantener en el nodo una copia instalada de los juegos del catálogo; actualizarla con `steamcmd`
  (depot download) en una ventana fuera de horario.
- Habilitar la transferencia de juegos por red local de Steam entre el nodo y las PCs: la segunda PC
  baja del nodo, no de internet.
- Las PCs usan la biblioteca de red o la transferencia local; si el nodo no está, caen a internet.

### Epic

- Epic no maneja bien bibliotecas de red. Estrategia: predescarga en el nodo y copia a cada PC antes
  de abrir el launcher, o imagen dorada con los juegos ya instalados.
- La caché de Epic depende del manifiesto y de la cuenta; documentar que no es un simple “copiar y
  pegar” y que puede requerir verificación del launcher.

### Consumo desde las 12 PCs

- Letra de unidad estable por GPO/script (`S:`), ruta de biblioteca de Steam y ruta de instalación de
  Epic documentadas en el runbook.
- Sin variables de proxy en el cliente salvo que se elija la variante B.
- Un runbook de alta de PC nueva y de recuperación del nodo; el nodo es un punto único de falla, así
  que la salida a internet queda como fallback.

## 10. Decisiones resueltas y abiertas

### Resueltas (v1.2)

| # | Decisión | Respuesta bloqueada |
|---|---|---|
| 1 | Pago dual | MercadoPago online completo **y** transferencia manual con evidencia best-effort (comprobante opcional); ninguno reemplaza al otro. |
| 2 | Monto | `pricing_tier.hourly_price_ars × duration_hours`; el ejemplo $20.000 es 5p × 1h. |
| 3 | Entrega de mensajes | Solo copiar/pegar con plantillas; sin API de WhatsApp ni `wa.me` en v1. |
| 4 | Holds | Transferencia **sin TTL** hasta confirmación/cancelación del admin; MP con TTL app-side de 30 min. |
| 5 | Invitados | Usuarios NAC registrados (`is_demo=0`); sin invitado nombre+teléfono. |
| 6 | Alias | `site_settings.transfer_alias`; si está vacío la creación pública por transferencia se bloquea con 422. |

### Abiertas (v1.2)

**(h) Checkout Pro vs. Bricks/API.** Recomendación: **Checkout Pro** en v1 (menor PCI y frontend);
evaluar Bricks si se quiere cobrar sin salir del sitio.

**(i) Quién absorbe la comisión de MercadoPago.** Recomendación: el negocio; el precio ya la incluye,
sin recargo al cliente.

**(j) Política de devoluciones.** Recomendación: 100% con ≥24 h, 50% con <24 h, sin devolución por
no-show; excepciones manuales auditadas.

**(k) ¿Las reservas públicas exigen cuenta?** Recomendación: sí; el código actual ya la exige.

**(l) TTL de MercadoPago.** Recomendación: **30 minutos app-side**; la expiración de la preferencia
no es confiable para pagos online y el webhook reconcilia.

**(m) Superficie interina de confirmación.** Recomendación: acción/página interna mínima protegida en
F1, o lanzamiento **solo MercadoPago** hasta F2.

**(n) Detección automática de ingresos / notificaciones de movimientos de MercadoPago.** Diferida: no
se construye en v1; depende de que la cuenta exponga notificaciones de ingresos por transferencia
(**por validar**, no se asume capacidad de MP). Mientras tanto, la confirmación es manual y
best-effort.

**(o) Valor del alias.** Recomendación: configurarlo en `site_settings` antes de habilitar la
transferencia; con alias vacío, ocultar la opción.

## Supuestos y no verificados

- No se conoce el tráfico real ni la concurrencia de producción; el diseño asume pocas decenas de
  reservas por día.
- No está verificado si producción usa Turso, un libSQL self-hosted u otra variante; `docs/project.md`
  menciona Turso/libSQL, pero no hay configuración de deploy en el repo.
- La cantidad física de PCs por lado no está inventariada; el esquema permite 6 por lado (12 total).
- Pagos por MercadoPago (Checkout Pro) y transferencia manual; no hay proveedor de correo todavía.
- No se verificó si el deploy de Next.js corre una o varias instancias; eso afecta el rate limit en
  memoria y la interpretación de `busy_timeout`.
- No se verificó el tamaño de la base ni la latencia a la base remota.
- No se verificó si las fixtures demo siguen cargadas en la base de producción; `npm run db:setup`
  las inserta una sola vez y podrían aparecer como reservas reales.
- No se verificó el sistema operativo de las 12 PCs ni si hay dominio/GP; eso condiciona SMB y el
  mapeo de unidades.
- No se midió el peso de los juegos ni el disco disponible en el nodo de caché.
- No se definió si el programa de administración será web, desktop o script; la API es la misma.
- Se asume que el precio del tier es por grupo y por hora, como hace hoy
  `app/booking-calendar.tsx` (`total = hourly × duration`), no por jugador. Si el negocio cobra por
  jugador, hay que corregir el cálculo antes de persistir.

## Plan de migraciones 0003+

> **Estado real (2026-12-07).** Los archivos aplicados son `0001_initial` … `0013_phone_welcome`
> (lista completa en [database-schema.md](database-schema.md)). Los números `0003`–`0011` de este
> plan fueron consumidos por features posteriores: `0004_guest_players`, `0005_user_area`,
> `0006_content_settings`, `0007_expenses`, `0008_reservation_events`, `0009_password_reset`,
> `0010_message_templates`, `0011_pc_agents`, `0012_password_reset_requests` y
> `0013_phone_welcome`. `0003_reservation_support.sql` **sí** implementó el rebuild de
> `reservations` (`payment_method` con `mercadopago`, `visibility`, `end_date`, `payment_status`,
> `extras_total_ars`, `final_amount_ars`, `payment_preference_id`, `confirmed_by/at`,
> `confirmation_source`, `proof_reference`, `updated_at`) y `site_settings.transfer_alias`; no agregó
> `cancelled_at`, `cancelled_by_profile_id`, `created_by_profile_id` ni `external_ref` del plan
> original. Los ítems aún pendientes de este plan
> (`api_tokens`, `payments`, `payment_events`, `refunds`, `reservation_extras`, `daily_closes`,
> `reservation_status_events`, `no_show`, `pc_boxes.is_active`) deben **renumerarse** antes de
> implementarse.

Cada archivo se aplica por orden de nombre, se registra en `schema_migrations` y se parte por `;`.
Evitar `;` dentro de literales y no usar `batch()` para el claim.

- **0003_reservation_support.sql** — **rebuild** de `reservations` para extender el CHECK de
  `payment_method` a `('mercadopago','transfer','cash')` y agregar `visibility`, `end_date`,
  `final_amount_ars`, `extras_total_ars`, `payment_status`, `payment_preference_id`, `confirmed_by`,
  `confirmed_at`, `proof_reference` y columnas de auditoría (`updated_at`, `cancelled_at`,
  `cancelled_by_profile_id`, `notes`, `created_by_profile_id`, `external_ref`), más índices; agrega
  `site_settings.transfer_alias TEXT NOT NULL DEFAULT ''`. SQLite exige rebuild (no ALTER CHECK).
- **0004_api_tokens.sql** — `api_tokens` para la API del admin externo.
- **0005_payments_mercadopago.sql** — `payments`, `payment_events`, `refunds`, `reservation_extras`,
  campos de descuento e identificadores de MP.
- **0006_daily_close.sql** — `daily_closes` y `daily_close_lines`.
- **0007_reservation_status_events.sql** — historial de estados con actor y token.
- **0008_reservation_boxes_player.sql** — `player_profile_id` nullable en `reservation_boxes` y
  backfill por posición (solo si se aprueba multi-box).
- **0010_no_show_rebuild.sql** — rebuild de `reservations` para sumar `no_show` al CHECK (solo si se
  aprueba). Requiere tratamiento especial: el runner envuelve en `batch()` y parte por `;`; usar
  `PRAGMA defer_foreign_keys = ON` como primera sentencia o un script dedicado, y probar la
  restauración antes.
- **0011_pc_boxes_active.sql** — `is_active` en `pc_boxes` (opcional).

## Trazabilidad con el plan

| Fase | Secciones de este diseño | Migraciones |
|---|---|---|
| F0 | Contrato congelado (inicio) y §10 | — |
| F1 | §1–§4, §6 y §8 (doble pago, webhook, TTL, visibilidad, DDL) | 0003 (rebuild) y 0005 |
| F2 | §5 (API admin, internal y cruce de medianoche) | 0004 |
| F3 | §6–§7 (extras, cierre y conciliación MP/transferencia) | 0006 (usa 0005) |
| F4 | §9 (caché LAN) | — |
| F5 | §3 (`no_show`) y §8 (auditoría/operación) | 0007–0010 |

La numeración de esta tabla coincide con los encabezados del documento y con la tabla de
trazabilidad de `docs/plan-phases.md`, pero es la del **plan original**: no coincide con los
archivos de migración aplicados hoy (ver el estado real al inicio de §Plan de migraciones).


## Extensión F25 - Juegos por reserva

F25 agrega una selección **opcional y ordenada** de juegos a cada reserva. No cambia el gate público
de alta, el precio, la disponibilidad, el control de PCs ni los flujos de WhatsApp.

- **Tabla** `reservation_games` (migración `0015`): PK `(reservation_id, game_id)`.
  Tiene `UNIQUE (reservation_id, position)`, FK con cascada a `reservations`, FK restrictiva a
  `games` e índice por `game_id`. `created_at` es ISO-8601 UTC.
- **Escritura transaccional.** `createReservation` valida y escribe la selección en la **misma**
  transacción que la reserva, jugadores, boxes y slots. `updateReservationGames` hace
  DELETE + reinsertar en una transacción: nunca deja una selección parcial. El update rechaza reservas canceladas o completadas (422).
- **Contrato del juego primario.** La posición 0 es el juego primario. Es el que el futuro servicio
  de PCs precargará; los demás se cargan bajo demanda. **F25 no emite comandos de precarga ni toca
  `pc_commands`.** Cuando el primario cambia se registra `reservation.primary_game_changed` en
  `reservation_events` como rastro de auditoría para ese contrato.
- **Validación.** `gameIds` es un arreglo opcional (0 permitido), se deduplica conservando la
  primera aparición, admite como máximo 15 juegos y solo acepta juegos con `is_active = 1` para
  selecciones nuevas. Agregar un juego archivado se rechaza; uno ya asociado a la reserva se conserva al actualizar, y **sigue resolviéndose**
  en reservas existentes: las lecturas devuelven `id`, `title`, `is_active` y `position` ordenados
  por `position`.
- **Cancelación.** La reserva cancelada conserva sus filas de `reservation_games` para auditoría,
  pero la analítica excluye reservas canceladas.
- **Lecturas.** `lib/reservations/read.ts` incluye `games` en las proyecciones públicas y el
  admin lo hace en `decorateReservation`. Los títulos se resuelven con JOIN a `games` (incluye
  archivados).
- **Analítica.** `GET /api/analytics/games?days=30` (1 a 365 días) devuelve `days`, `since`, `until`,
  `total_selections`, `total_reservations`, `top` (máximo 5), `zero` (activos sin reservas) y
  `platform_share` (join `game_platforms`/`platforms`). `share` se calcula sobre selecciones, así
  que un juego multi-plataforma puede aportar a más de una plataforma y la suma puede superar 1.
- **Formulario público.** F32 conectó el selector multi-juego al Server Action: envía los IDs
  ordenados (posición 0 primaria), `createReservation` los persiste en la misma transacción y el
  panel de éxito los lista en orden. Los juegos archivados siguen rechazándose para nuevas
  selecciones.
