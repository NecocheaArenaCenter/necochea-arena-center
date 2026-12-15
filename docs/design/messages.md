---
last_updated: 2026-12-15
status: active
description: Catálogo editable de mensajes WhatsApp (F15/F24), algoritmo de mensajes por reserva y teléfonos (F22).
tags: [messages, catalog, reservations, admin, f15, f22, f24, whatsapp]
version: 2.1
doc_language: spanish
---

# Mensajes: catálogo editable y mensajes por reserva (F15/F24)

Este documento describe el catálogo de plantillas creado por `0010_message_templates.sql`, la
fusión de bienvenida/validación y la edición de cuerpos introducidas por `0014_whatsapp_messages.sql`,
y la generación de mensajes por reserva que consume el panel de administración.

## Alcance v2 (F24)

- El diálogo de cuentas es **WhatsApp**: no hay envío por email ni se asume un proveedor de correo.
- El catálogo es **editable** desde el panel: cada cuerpo se puede corregir y restaurar a su valor
  por defecto. Los placeholders se validan al guardar.
- El correo electrónico queda como **dato de contacto** del perfil. No se exige confirmación de
  correo para operar una cuenta: la activación es el enlace de bienvenida enviado por WhatsApp.
- `validacion` queda **retirada** (`is_active = 0`) y su intención se fusionó en `bienvenida`.
  La fila histórica no se borra.
- El **alias de transferencia** (`site_settings.transfer_alias`) se edita desde **Contenido web**
  (bloque compacto debajo de "Top 5 juegos favoritos"). Si está vacío, el mensaje del organizador
  renderiza `alias a configurar`. La pantalla **Mensajes** es solo catálogo de plantillas.
- El envío de mensajes es asistido: el admin abre **WhatsApp Web**
  (`https://web.whatsapp.com/send?phone=<normalizado>&text=<codificado>`) o copia el texto. No se
  usa la API de WhatsApp.

## Tabla `message_templates`

| Columna | Tipo | Notas |
|---|---|---|
| `id` | TEXT PK | id estable (`message-*`) |
| `key` | TEXT UNIQUE | `bienvenida`, `olvido`, `organizador`, `jugador` |
| `category` | TEXT | `cuenta` o `reservas` |
| `name` | TEXT | nombre visible |
| `channel` | TEXT | `email` o `copy` (CHECK); las plantillas activas usan `copy` |
| `subject` | TEXT | asunto de email histórico; `NULL` en las plantillas activas |
| `body` | TEXT | cuerpo con placeholders |
| `placeholders` | TEXT | JSON array de claves usadas, ej. `["nick","link","sitio"]` |
| `is_active` | INTEGER | `0/1`; `validacion` quedó en `0` |
| `position` | INTEGER | orden dentro de la categoría |
| `updated_at` | TEXT | ISO 8601 |

> **Numeración:** `0010` creó el catálogo, `0013` agregó `bienvenida` y `0014` fusiona la
> validación en bienvenida, pasa `olvido` a WhatsApp y agrega los bloques condicionales de reservas.

## Catálogo activo

### Cuenta (canal copia / WhatsApp)

| key | Nombre | Placeholders |
|---|---|---|
| `bienvenida` | Bienvenida por WhatsApp | `{nick}`, `{link}`, `{sitio}` |
| `olvido` | Recuperación de contraseña por WhatsApp | `{nick}`, `{link}`, `{sitio}` |

`bienvenida` se usa en el alta asistida: el admin genera un enlace `/auth/welcome?token=...` y lo
envía por WhatsApp. El GET de esa página muestra la confirmación sin consumir el token; el botón
**Activar mi cuenta** lo consume. `{link}` es el enlace de bienvenida y `{sitio}` el origen del sitio
(`NEXT_PUBLIC_SITE_URL`). `{nick}` permite saludar por nombre.

`olvido` se usa en la recuperación asistida: el admin genera un token de un solo uso con
`POST /api/users/:id/recovery-link`, y el mensaje incluye el enlace `/recuperar/<token>`. El token
vence en 60 minutos y emitir uno nuevo invalida el anterior sin usar.

### Reservas (canal copia / WhatsApp)

| key | Placeholders |
|---|---|
| `organizador` | `{organizador}`, `{bloque_jugadores}`, `{lista_jugadores}`, `{fecha}`, `{hora}`, `{monto}`, `{alias}` |
| `jugador` | `{invitado}`, `{organizador}`, `{bloque_otros}`, `{otros_jugadores}`, `{fecha}`, `{hora}` |

Cuerpos por defecto:

```text
Organizador:
Buenos días! {organizador}, realizaste una reserva para jugar{bloque_jugadores} el día {fecha} a las {hora}. Te recordamos que para confirmar la reserva tenés que abonar {monto} a este alias: {alias}. Una vez confirmada la misma se cambiará el estado de las PCs en el calendario online. Gracias por elegirnos.

Jugador:
Buenos días {invitado}, fuiste invitado a jugar en Necochea Arena Center el día {fecha} a las {hora} por parte de {organizador}.{bloque_otros} Hablá con ellos para organizar. ¡Te esperamos!
```

`{monto}` se formatea en ARS con separador de miles y `$` (es-AR, sin decimales). `{fecha}` es
`dd/mm/yyyy` y `{hora}` es `HH:mm`; la reserva ya guarda fecha y hora locales de
`America/Argentina/Buenos_Aires`.

### Bloques condicionales

Los segmentos que dependen del roster usan **placeholders de bloque** para que un cuerpo editado no
pueda romper la condición:

- `{bloque_jugadores}` → `" con A, B"` cuando hay jugadores; `""` cuando el organizador juega solo.
- `{bloque_otros}` → `" También van a estar A, B."` con dos o más; `" También va a estar A."` con
  uno; `""` en un equipo de dos (organizador + destinatario).
- `{lista_jugadores}` y `{otros_jugadores}` siguen disponibles como listas planas separadas por
  coma, sin la oración condicional.

La validación de edición exige que el cuerpo conserve al menos uno de `{bloque_jugadores}` /
`{lista_jugadores}` (organizador) y uno de `{bloque_otros}` / `{otros_jugadores}` (jugador).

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
2. `participants` = filas con `position > 0` (registrados + invitados), con su nombre.
3. `registered` = participantes con `profile_id`; `guests` = participantes sin `profile_id`.
4. Mensaje del organizador:
   - `{organizador}` = username del organizador.
   - `{bloque_jugadores}` = `" con "` + nombres de todos los participantes, o `""` si no hay.
   - `{monto}` = `final_amount_ars ?? total_price_ars`; `{alias}` = si está vacío,
     `alias a configurar`.
5. Mensaje de cada jugador registrado:
   - `{invitado}` = nick del destinatario.
   - `{bloque_otros}` usa el resto de participantes (nicks + invitados) **excluyendo al organizador
     y al destinatario** (la exclusión se hace por `profile_id`). El organizador ya está nombrado
     por `{organizador}`, así que no se repite en la lista.
6. El texto se limpia: se colapsan espacios y se eliminan caracteres de control. Los nombres se
   insertan como texto plano, nunca como HTML.

## Edición de plantillas

```
POST /api/messages/:key        { body: string }   → plantilla actualizada
POST /api/messages/:key/reset  {}                 → restaura el cuerpo por defecto
GET  /api/messages                                → plantillas activas + placeholders permitidos/obligatorios
```

Al guardar:

- Se rechazan placeholders desconocidos (`{foo}`) y llaves sueltas.
- Se exigen los placeholders obligatorios: `bienvenida`/`olvido` `{nick}` y `{link}`;
  `organizador` `{organizador}`, `{fecha}`, `{hora}`, `{monto}`, `{alias}` más el grupo de
  roster; `jugador` `{invitado}`, `{organizador}`, `{fecha}`, `{hora}` más el grupo de roster.
- El cuerpo se guarda recortado, con un máximo de 4000 caracteres.
- `placeholders` se recalcula a partir del cuerpo.
- `POST /api/messages/:key/reset` vuelve al cuerpo canónico de `lib/messages/templates.mjs`.

## Teléfonos para WhatsApp (F22)

`recipient_phone` se calcula en tiempo de lectura con `lib/messages/phone.mjs` (`normalizePhone`).
Los teléfonos guardados en `profiles.phone` y `reservation_players.guest_phone` **nunca se
modifican**: el normalizador solo produce la forma internacional que el admin usa para abrir
WhatsApp.

- Quita todo carácter no numérico y el prefijo internacional `00`.
- Acepta `+54 9 <área> <número>`, `54 ...`, la forma local `0<área>15<número>`, la forma con `9`
  inicial sin país y la forma nacional sin prefijo.
- Devuelve `549<área><número>` o `null`.

Devuelve `null` para los placeholders de demo (`+54 9 000 000 0000`), los números demasiado cortos o
inválidos. Un número de 10 dígitos se asume móvil y recibe el prefijo `549`; si en realidad es un
fijo, el enlace de WhatsApp puede no resolver, pero **Copiar** sigue disponible.

### Alta con teléfono (F22b)

El alta de jugador y el alta asistida desde el admin piden el teléfono en tres partes: prefijo fijo
`+54 9`, código de área y número sin el `15`. El valor guardado es canónico:
`+549<area><numero>` (13 dígitos) y la UI lo muestra como `+54 9 <area> <numero>`.

### Bienvenida y activación (F22b/F24)

La bienvenida es la única plantilla de activación. El enlace
`/auth/welcome?token=...` abre una página de confirmación que no consume el token en el GET; al
pulsar **Activar mi cuenta**, la Server Action lo consume, marca `phone_verified_at` y
`email_verified_at` (este último queda como dato histórico), crea la sesión y deja la cuenta
operativa. El viejo `/auth/callback?token=...` redirige a `/auth/welcome` sin consumir. El login ya
no exige confirmación de correo: exige que la cuenta esté activada por el enlace de bienvenida
(`phone_verified_at` no nulo). Las cuentas creadas por el admin nacen activas.

## Admin API

| Método y ruta | Respuesta |
|---|---|
| `GET /api/messages` | Plantillas activas ordenadas por categoría y posición, con `allowed_placeholders` y `required_placeholders`. |
| `POST /api/messages/:key` | Actualiza el cuerpo con validación de placeholders. |
| `POST /api/messages/:key/reset` | Restaura el cuerpo por defecto. |
| `GET /api/reservations/:id/messages` | `{ reservation_id, date, end_date, start_time, end_time, amount_ars, alias, alias_configured, organizer, registered_players, guest_names, messages[] }`. Cada mensaje: `recipient_type`, `recipient_profile_id`, `recipient_name`, `recipient_phone`, `channel`, `body`. Los invitados sin cuenta nunca reciben mensaje aunque tengan teléfono. |
| `POST /api/users/:id/recovery-link` | Genera un token `/recuperar/<token>` de un solo uso (60 min) y devuelve `{ link, message, whatsapp_digits, ... }` con el cuerpo `olvido` renderizado. |
| `POST /api/settings` | Acepta `transfer_alias` además de los ajustes de horario. |

## Admin UI

- **Mensajes**: catálogo agrupado por categoría. Cada tarjeta muestra el cuerpo, los placeholders
  usados, los permitidos (los obligatorios con `*`) y botones **Editar**, **Restaurar por defecto**
  y **Copiar**. El alias de transferencia ya no se edita acá.
- **Contenido web**: bloque compacto **Alias de transferencia** (input + **Guardar alias** vía
  `POST /api/settings`, estado vacío "Sin configurar") directamente debajo del panel **Top 5 juegos
  favoritos**. No incluye un preview del mensaje de reserva: las plantillas viven en **Mensajes**.
- **Usuarios → Enviar recuperación**: genera el enlace de recuperación y muestra el mensaje
  `olvido` con **Abrir WhatsApp Web** (`web.whatsapp.com/send?phone=...&text=...`) y **Copiar**.
- **Dashboard → Bienvenidas pendientes**: genera el enlace de bienvenida y abre **WhatsApp Web**
  con el mensaje listo; mantiene **Copiar** y **Reenviar**.
- **Reservas → lista → Mensajes**: modal con los mensajes de la reserva. Cada mensaje tiene
  **Abrir WhatsApp Web** (`web.whatsapp.com/send?phone=...&text=...`), **Copiar** y el toggle
  **Enviado ✓**.
  - **Enviar todos**: cola secuencial que abre cada enlace de WhatsApp Web con una pausa corta y va
    marcando los que se abrieron. Si el navegador bloquea pestañas, aparece el aviso y quedan
    disponibles **Copiar todos** y **Marcar todos como enviados**.
  - El contador `X/Y enviados` y el toggle son de sesión: no se persisten. Los invitados sin cuenta
    se listan como incluidos en el texto, sin mensaje propio.
- Los botones de WhatsApp de estas pantallas asumen que el PC del admin tiene la sesión de
  WhatsApp Web iniciada con el número remitente; no hay API de WhatsApp ni ajuste de número.

## Pruebas

- `tests/messages.f15.test.ts`: semilla, generación de equipo 2/3/5 con invitados y cableado.
- `tests/messages.f22.test.ts`: normalización de teléfonos y `recipient_phone`.
- `tests/messages.f24.test.ts`: catálogo fusionado, edición válida, placeholder obligatorio
  faltante, placeholder desconocido, restaurar, generación tras editar, bloques condicionales
  (equipo 2/3/5), enlace de recuperación y cableado de UI.
