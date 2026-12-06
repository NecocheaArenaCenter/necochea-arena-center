---
last_updated: 2026-12-06
status: active
description: Catálogo de mensajes (F15), placeholders y algoritmo de mensajes por reserva.
tags: [messages, catalog, reservations, admin, f15]
version: 1.0
doc_language: spanish
---

# Mensajes: catálogo y mensajes por reserva (F15)

Este documento describe el catálogo de plantillas creado por la migración `0010_message_templates.sql`
y la generación de mensajes por reserva que consume el panel de administración.

## Alcance v1

- El catálogo es **de solo lectura + copiar**. No hay edición de plantillas en el panel.
- **El catálogo no envía email** ni integra WhatsApp. La columna `channel` solo indica el canal
  previsto; `copy` significa copiar/pegar manual.
- La plantilla `olvido` ya la consume el flujo de recuperación de contraseña (F21) cuando el proveedor
  de correo está configurado. El catálogo del admin sigue siendo de solo lectura + copiar y el admin
  no envía correo: el envío nace del flujo de cuenta.
- El **alias de transferencia** (`site_settings.transfer_alias`) sí es editable desde la pantalla
  **Mensajes** del admin. Si está vacío, el mensaje del organizador renderiza `alias a configurar`.

## Tabla `message_templates`

| Columna | Tipo | Notas |
|---|---|---|
| `id` | TEXT PK | id estable (`message-*`) |
| `key` | TEXT UNIQUE | `validacion`, `olvido`, `organizador`, `jugador` |
| `category` | TEXT | `cuenta` o `reservas` |
| `name` | TEXT | nombre visible |
| `channel` | TEXT | `email` o `copy` (CHECK) |
| `subject` | TEXT | asunto de email; `NULL` en plantillas de copia |
| `body` | TEXT | cuerpo con placeholders |
| `placeholders` | TEXT | JSON array de claves, ej. `["nick","link"]` |
| `is_active` | INTEGER | `0/1` |
| `position` | INTEGER | orden dentro de la categoría |
| `updated_at` | TEXT | ISO 8601 |

> **Numeración:** `docs/design/reservations-backend.md` planificaba la migración `0010` para el
> estado `no_show` de reservas. F15 toma el siguiente número libre (`0010`) para el catálogo. Cuando
> se implemente `no_show` habrá que renumerar esa migración y actualizar el diseño de reservas.

## Catálogo sembrado

### Cuenta (canal email, solo copia)

| key | Asunto | Placeholders |
|---|---|---|
| `validacion` | Activá tu cuenta en Necochea Arena Center | `{nick}`, `{link}` |
| `olvido` | Recuperá tu contraseña de Necochea Arena Center | `{nick}`, `{nick_link}`, `{sitio}` |

El flujo F21 renderiza `{nick}` con el nick, `{nick_link}` con el enlace `/recuperar/<token>` y
`{sitio}` con el origen del sitio (`NEXT_PUBLIC_SITE_URL`). El envío real usa Resend cuando existen
`RESEND_API_KEY` y `MAIL_FROM`; sin ellas no se manda correo.

### Reservas (canal copia / WhatsApp)

| key | Placeholders |
|---|---|
| `organizador` | `{organizador}`, `{lista_jugadores}`, `{fecha}`, `{hora}`, `{monto}`, `{alias}` |
| `jugador` | `{invitado}`, `{organizador}`, `{otros_jugadores}`, `{fecha}`, `{hora}` |

Cuerpos sembrados:

```text
Organizador:
Buenos días! {organizador}, realizaste una reserva para jugar con {lista_jugadores} el día {fecha} a las {hora}. Te recordamos que para confirmar la reserva tenés que abonar {monto} a este alias: {alias}. Una vez confirmada la misma se cambiará el estado de las PCs en el calendario online. Gracias por elegirnos.

Jugador:
Buenos días {invitado}, fuiste invitado a jugar en Necochea Arena Center el día {fecha} a las {hora} por parte de {organizador}. También van a estar {otros_jugadores}. Hablá con ellos para organizar. ¡Te esperamos!
```

`{monto}` se formatea en ARS con separador de miles y `$` (es-AR, sin decimales). `{fecha}` es
`dd/mm/yyyy` y `{hora}` es `HH:mm`; la reserva ya guarda fecha y hora locales de
`America/Argentina/Buenos_Aires`.

> El cuerpo del organizador agrega `{fecha}` y `{hora}` respecto de la plantilla histórica de
> `reservations-backend.md` (que solo listaba jugadores, monto y alias). F15 los incluye para que el
> mensaje indique día y horario.

## Generación por reserva

Entrada: la reserva decorada (`reservationById`) con su `roster` ordenado por `position`, el
organizador en `position = 0`, y las plantillas activas `organizador` / `jugador`.

Salida: **N mensajes** para una reserva con organizador y `P` jugadores registrados:

- 1 mensaje para el **organizador**.
- 1 mensaje por cada **jugador registrado** (`profile_id` no nulo, `position > 0`).

**Los invitados sin cuenta no reciben mensaje propio.** Solo aparecen por nombre en el texto de los
mensajes de los participantes registrados.

Algoritmo:

1. Ordenar el roster por `position`.
2. `participants` = filas con `position > 0` (registrados + invitados), con su nombre
   (`username` o `guest_name`).
3. `registered` = participantes con `profile_id`; `guests` = participantes sin `profile_id`.
4. Mensaje del organizador:
   - `{organizador}` = username del organizador.
   - `{lista_jugadores}` = nombres de todos los participantes (nicks registrados + nombres de
     invitados), sin el organizador, separados por coma.
   - Si la lista está vacía (equipo de 1), se elimina el segmento `" con {lista_jugadores}"` y queda
     `"para jugar el día ..."`.
   - `{monto}` = `final_amount_ars ?? total_price_ars`; `{alias}` = si está vacío,
     `alias a configurar`.
5. Mensaje de cada jugador registrado:
   - `{invitado}` = nick del destinatario.
   - `{otros_jugadores}` = organizador + resto de participantes (nicks + invitados) **excluyendo al
     destinatario** (la exclusión se hace por `profile_id`).
   - Si solo queda el organizador, el texto se renderiza como
     `"También va a estar {organizador}"` (singular).
6. El texto se limpia: se colapsan espacios y se eliminan caracteres de control. Los nombres se
   insertan como texto plano, nunca como HTML.

## Admin API

| Método y ruta | Respuesta |
|---|---|
| `GET /api/messages` | Lista de plantillas ordenadas por categoría y posición. |
| `GET /api/reservations/:id/messages` | `{ reservation_id, date, start_time, end_time, amount_ars, alias, alias_configured, organizer, registered_players, guest_names, messages[] }`. Cada mensaje: `recipient_type` (`organizer`/`player`), `recipient_profile_id`, `recipient_name`, `channel`, `body`. |
| `POST /api/settings` | Acepta `transfer_alias` además de los ajustes de horario. |

## Admin UI

- **Mensajes** (nuevo ítem de navegación): catálogo agrupado por categoría, con asunto (email),
  cuerpo, placeholders y botón **Copiar** (toast `Copiado`). Incluye el campo editable del alias.
- **Reservas → detalle**: sección **Mensajes para enviar** con los N mensajes reales de la reserva,
  cada uno con **Copiar**. Se listan los invitados sin mensaje propio.

## Pruebas

`tests/messages.f15.test.ts` cubre:

- Semilla del catálogo (4 plantillas, canales y placeholders).
- Generación para equipo de 2 y equipo de 5 con invitado: invitados fuera de los destinatarios y
  presentes en el texto.
- Mensaje del organizador con monto y alias configurado.
- Equipo de 1: se elimina el segmento `con ...`.
- Cableado del cliente (copiar, nav, detalle de reserva).