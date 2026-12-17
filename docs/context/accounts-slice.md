---
last_updated: 2026-12-17
status: active
description: Mapa de registro local, login, sesiones SQLite, perfiles y autorización por rol.
tags: [slice, generality, auth, sqlite, profiles]
version: 3.2
---

# Accounts - Slice Generalities

## What this slice is

Autenticación y perfiles de NAC. SQLite/libSQL guarda las credenciales hasheadas, los perfiles,
los tokens de activación de un solo uso (bienvenida) y los tokens de recuperación de contraseña.

## Boundaries

**Incluye:** alta de cuenta, activación asistida por WhatsApp, login con correo o nick, mantenimiento
de sesión, página de cuenta, perfil y rol.

**No incluye:** panel administrativo operativo, reservas, historial de juego o gestión de usuarios.
Las cuentas ficticias de `lib/mock-db/` sirven para prototipos y no son credenciales.

## Entry points

- `app/auth/actions.ts` - Server Actions de registro, login y cierre de sesión.
- `app/auth-form.tsx` y `app/auth-dialog.tsx` - formularios y presentación de acceso.
- `app/auth/welcome/page.tsx` y `app/auth/welcome/actions.ts` - página de confirmación y Server Action
  que consume el enlace de bienvenida por WhatsApp.
- `app/auth/callback/route.ts` - compatibilidad para enlaces viejos: redirige a `/auth/welcome` sin
  consumir el token.
- `app/cuenta/page.tsx` - redirección al panel de cuenta sobre el Home.
- `app/cuenta/account-panel.tsx` - panel de perfil, contraseña y reservas superpuesto al Home.
- `app/cuenta/account-profile.tsx` - perfil con datos, favoritos y sección «Juegos jugados».
- `lib/db/queries.ts` - `getUserPlayedGames` y `getUserAreaData` para el perfil público.
- `app/booking-calendar-loader.tsx` - lectura del rol para determinar el acceso al historial.
- `lib/auth/session.ts` - hash de contraseñas, confirmación y sesiones HttpOnly.
- `lib/db/client.ts` - cliente libSQL compartido.
- `db/migrations/0001_initial.sql` - perfiles, credenciales, tokens y sesiones.
- `db/migrations/0009_password_reset.sql` - flag `must_change_password` en `auth_accounts`.
- `lib/auth/change-password.ts` - cambio normal y cambio forzado tras un reset.
- `app/cuenta/cambiar-password/page.tsx` - redirección al panel cuando el flag está activo.
- `app/recuperar/page.tsx` y `request-form.tsx` - solicitud de enlace de recuperación. El enlace
  se entrega por WhatsApp desde el admin, no por correo.
- `app/recuperar/[token]/route.ts` - consumo del enlace, sesión corta y cookie `nac_reset`.
- `app/recuperar/reset-password-form.tsx` - elección de la contraseña nueva dentro del panel.
- `app/recuperar/actions.ts` - Server Actions de solicitud y de cierre del reset.
- `lib/auth/password-reset.ts` - tokens de un solo uso, validación y cambio de hash.
- `lib/mail/provider.ts` - helper de correo legado. El flujo F24 ya no lo usa.
- `db/migrations/0012_password_reset_requests.sql` - tabla `password_reset_tokens`.
- `app/cuenta/account-panel.tsx` - en modo `resetMode` monta el formulario de recuperación en lugar
  del cambio forzado.
- `db/migrations/0013_phone_welcome.sql` - columna `profiles.phone_verified_at`, tabla
  `welcome_tokens` y plantilla `bienvenida` del catálogo.
- `db/migrations/0014_whatsapp_messages.sql` - retira `validacion`, fusiona la bienvenida, deja
  `olvido` en modo WhatsApp y agrega bloques condicionales a las plantillas de reservas.
- `admin/src/components/RecoveryLinkModal.tsx` - genera el enlace `/recuperar/<token>` y muestra el
  mensaje `olvido` para copiar o abrir en WhatsApp.
- `lib/auth/welcome-token.mjs` - tokens de bienvenida: SHA-256, TTL de siete días, enlace
  `/auth/welcome` y cuerpo del mensaje con `{nick}`, `{link}` y `{sitio}`.
- `lib/auth/welcome.ts` - consumo transaccional y de un solo uso del token de bienvenida.
## How it works

El registro local crea una fila `profiles` y una credencial en `auth_accounts`. Desde F24 el alta
no emite confirmación de correo: el correo es un dato de contacto y la activación es el enlace de
bienvenida por WhatsApp. El login acepta nick o correo; la cookie de sesión es HttpOnly y la base
solo conserva su hash. El rol inicial siempre es `user`; la asignación de `admin` se hace
directamente en la base y nunca desde el formulario.

Desde F22B el alta real también guarda el teléfono como `+549<área><número>` (área y número se
piden por separado, sin el 15) y deja la cuenta con `profiles.phone_verified_at` en NULL, es decir
pendiente. La activación normal es asistida: se emite un token de bienvenida de un solo uso
(guardado solo como SHA-256, TTL de siete días en `welcome_tokens`) y un administrador abre
WhatsApp Web (`web.whatsapp.com/send`) con el teléfono del jugador y le envía el enlace
`/auth/welcome?token=...` junto con el mensaje `bienvenida` del catálogo. El GET de `/auth/welcome`
solo muestra una página de confirmación (`robots: noindex`) con el botón **Activar mi cuenta** y no
consume el token, no crea sesión ni modifica la base: las vistas previas de WhatsApp y los bots no
pueden agotar el enlace. Al enviar el formulario, la Server Action consume el token de bienvenida
(o, como respaldo histórico, `email_verification_tokens`), marca `phone_verified_at` y
`email_verified_at`, crea la sesión y redirige a `/` (o `/?cuenta=cambiar-password` si corresponde).
El enlace `/auth/callback?token=...` anterior queda como compatibilidad: redirige a `/auth/welcome`
sin consumir el token y sin tocar la base. El token usado no se puede reutilizar y el vencido se
elimina. El login no depende de `email_verified_at`: exige que `phone_verified_at` no sea nulo, es
decir una cuenta activada por el enlace de bienvenida. Las cuentas creadas por el admin nacen con
`phone_verified_at` completo y quedan activas. En desarrollo el enlace de bienvenida se muestra en
la pantalla de registro.

Un reset desde el admin genera una contraseña temporal de 10 caracteres, guarda solo su hash scrypt
y marca `auth_accounts.must_change_password = 1`. El login redirige a `/?cuenta=cambiar-password`,
donde el panel sobre el Home pide nueva + repetir y limpia el flag al guardar; al terminar queda
abierto el perfil. La contraseña anterior deja de ser válida y el reset revoca las sesiones abiertas.

El olvido de contraseña es asistido por WhatsApp. El enlace **Olvidé mi contraseña** del login
lleva a `/recuperar`, donde un nick o correo dispara una solicitud con respuesta genérica: exista
o no la cuenta, el mensaje es el mismo (anti enumeración). No se envía correo. El admin genera el
enlace desde **Usuarios / Enviar recuperación**: se crea un token de un solo uso (solo se guarda su
SHA-256, TTL de 60 minutos), se invalida el anterior sin usar y se muestra el cuerpo `olvido` con
**Abrir WhatsApp** y **Copiar**. Cada token guarda la fecha de creación y la solicitud acepta como
máximo 3 pedidos por cuenta cada 15 minutos. El enlace `/recuperar/<token>` valida el token, abre
una sesión de una hora, deja el token en la cookie HttpOnly `nac_reset` y redirige a
`/?cuenta=cambiar-password&reset=1`. Al guardar la nueva contraseña se escribe el hash scrypt, se
limpia `must_change_password`, se marca el token como usado, se revocan todas las sesiones y se
emite una sesión completa nueva; el panel vuelve al perfil. El reset administrativo con contraseña
temporal sigue igual.

El perfil incluye «Juegos jugados»: para el usuario logueado, `getUserPlayedGames` deriva los
juegos de las reservas no canceladas donde el perfil es organizador o figura en
`reservation_players`, unidas a `reservation_games`. Los juegos archivados se conservan con su
título, junto con la cantidad de veces y la última fecha jugada; si no hay reservas con juegos, se
muestra un estado vacío. La sección solo recibe los datos del perfil de la sesión (privacidad).

El perfil y las reservas viven en un panel superpuesto al Home. `/cuenta`, `/cuenta/cambiar-password`
y `/cuenta/reservas` redirigen a `/?cuenta=perfil`, `/?cuenta=cambiar-password` o
`/?cuenta=reservas`; el Home lee ese query y abre el panel. Cerrar con el botón, Escape o clic
afuera vuelve a `/`.

## Conventions of this slice

- Validar los datos en el servidor; el formulario cliente no es una frontera de seguridad.
- Autorizar operaciones sensibles con sesión y rol comprobados en el servidor/base de datos.
- No aceptar `role` desde el registro o desde una actualización hecha por el usuario.
- Mantener `LIBSQL_AUTH_TOKEN` fuera del cliente y del control de versiones.
- Los perfiles demo se guardan con `is_demo = 1`, sin credenciales y con unicidad separada de las
  cuentas reales.
- El registro está habilitado en producción: la activación es asistida por WhatsApp (enlace de
  bienvenida) y `NEXT_PUBLIC_SITE_URL` debe apuntar al dominio real. La respuesta pública de alta
  nunca incluye el enlace de activación; solo se muestra en desarrollo.
- Las contraseñas nunca se muestran: el admin solo puede resetearlas a una temporal de un solo uso.

## Dependencies

- **Upstream:** migración SQLite aplicada y variables locales o Turso configuradas.
- **Downstream:** `app/cuenta/page.tsx` presenta el perfil y reconoce el rol; en el futuro el panel
  admin tendrá que autorizar cada acción en servidor, no solo ocultar controles. El calendario usa
  el rol leído en servidor para entregar o filtrar las fechas pasadas.

## Known gaps & accepted debt

- El diálogo de cuentas es WhatsApp: no hay proveedor de correo ni se asume uno. La bienvenida y la
  recuperación se envían desde el admin (WhatsApp Web o Copiar). El formulario `/recuperar` crea el token y
  en desarrollo muestra el enlace local para pruebas. El alta pública queda pendiente de activación
  hasta que el admin envía el enlace de bienvenida.
- El enlace de bienvenida necesita `NEXT_PUBLIC_SITE_URL` apuntando al dominio real: con el valor por
  defecto (`http://localhost:3000`) el link solo funciona en la máquina de desarrollo. Además, el
  admin debe apuntar a la misma base SQLite/libSQL que el sitio, porque el token de bienvenida se
  valida contra la fila que creó el registro.
- El panel admin es local (`admin/`, 127.0.0.1) y no tiene autenticación propia; no exponerlo en red.
- No usar contraseñas fijas en el código.