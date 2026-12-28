---
last_updated: 2026-12-28
status: active
description: Mapa del sitio público de NAC y sus secciones responsivas.
tags: [slice, generality, frontend, landing, catalog]
version: 1.7
---

# Public Site — Slice Generalities

## What this slice is

La experiencia pública de Necochea Arena Center: una landing de desplazamiento vertical que
presenta el club, muestra juegos y plataformas, comunica precios, facilita el contacto y permite
reservar turnos reales con cuenta verificada y pago por transferencia.

## Boundaries

**Incluye:** estructura de Home, navegación fija, catálogo visual, calendario interactivo con
disponibilidad real, formulario público de reservas por transferencia, panel de éxito con alias e
instrucciones, precios, mapa, responsive y el acceso al diálogo de autenticación.

**No incluye:** la lógica transaccional de reservas (vive en `lib/reservations/`), la gestión
administrativa ni el procesamiento automático de pagos. La ventana de autenticación pertenece
visualmente al sitio, pero su lógica vive en el slice de cuentas.

## Entry points

- `app/page.tsx` — composición del Home y consumo de plataformas, juegos y tarifas leídos de la
  base de datos.
- `app/pricing-cards.tsx` — tarjetas de precio como botones cliente que seleccionan el tamaño de
  equipo, sincronizan la URL y desplazan a `#calendario`.
- `lib/booking/teammate-options.ts` — filtro del autocompletado de invitados por nick
  (insensible a mayúsculas), sin nombres completos.
- `lib/booking/visible-slots.ts` — helper puro que oculta los turnos ya terminados de hoy en `America/Argentina/Buenos_Aires` (con `now` inyectable): conserva el turno en curso hasta su hora de fin, devuelve todos los turnos para fechas futuras y pasadas (historial admin), y soporta duraciones de turno distintas de 60 minutos.
- `app/booking-team-selection.ts` — store de módulo para la selección de equipo entre las tarjetas
  de precio y el calendario, con acotado 1–6 y armado de la URL `?team=N#calendario`.
- `app/game-catalog.tsx` - selección interactiva de plataforma, fichas y ancla `#catalogo`.
- `app/booking-calendar.tsx` — calendario mensual/diario con disponibilidad real y formulario
  público de reserva (login requerido, vista previa de PCs, selector de juegos primario primero).
- `app/booking-calendar-loader.tsx` — carga en servidor del rol y filtrado de datos pasados.
- `app/reservations/actions.ts` — Server Action `createPublicReservationAction`: sesión, validación,
  resolución de invitados, `createReservation`, mapeo de errores y revalidación.
- `app/reservation-success-panel.tsx` — panel real de reserva pendiente con alias, total e
  instrucciones de transferencia y comprobante por WhatsApp.
- `app/globals.css` — estilos globales y breakpoints adaptables.
- `app/auth-dialog.tsx` — diálogo de login y registro mostrado desde la navegación.
- `public/images/home-nac.png` y `public/images/logo-nac.png` — arte del Home y logo de cabecera.
- `public/images/games/` — imágenes locales optimizadas por `next/image` para las cartas.

## How it works

La ruta `/` es un Server Component. El catálogo, sus favoritos y los precios se leen desde
SQLite/libSQL mediante `lib/db/queries.ts`; `lib/mock-db/seed.ts` solo aporta datos de muestra para
la carga inicial. La sección Juegos muestra primero el aviso `game-platform-notice` («Antes de
venir») y después el catálogo por plataforma con ancla `#catalogo` (plataformas, juegos y rails de
juegos por plataforma); la invitación `game-catalog-invite` queda al final. No hay carrusel público
de favoritos: los favoritos siguen en las tarjetas y en la ficha modal (`GameDetailDialog`), y un
usuario autenticado puede alternarlos con persistencia compartida entre tarjetas y ficha. El
carrusel de favoritos de la cuenta (`app/cuenta/...`) es independiente del Home. El calendario del
cliente muestra un mes a la vez; al seleccionar un día, renderiza los turnos desde la hora de
apertura hasta el cierre y muestra la disponibilidad persistida. Para la fecha de hoy se ocultan los turnos cuyo horario de fin ya pasó según la hora de Argentina (`America/Argentina/Buenos_Aires`, `lib/booking/visible-slots.ts`): el turno en curso sigue visible hasta su fin (por ejemplo, a las 13:00 se ve 13:00–14:00 y a las 14:00 se oculta), los turnos de fechas futuras se muestran todos y los de fechas pasadas se muestran completos para el historial admin. El cliente calcula `now` recién después de montar (sin desajuste de hidratación), lo actualiza cada 30 segundos y al volver a la pestaña o recibir foco, limpia la selección si el turno elegido deja de estar visible y bloquea el envío de turnos ocultos o pasados. Si hoy no quedan turnos visibles, el diálogo muestra `No quedan turnos disponibles para hoy.` en lugar de una grilla vacía. Al enviar el formulario, un usuario con sesión verificada crea una
reserva real por transferencia: el organizador es el perfil de la sesión, los invitados se resuelven
en el servidor a perfiles reales (`is_demo = 0`) y las PCs definitivas las asigna el servicio. La
reserva nace `pending_payment` y bloquea sus franjas; el panel de éxito muestra estado, fecha y
hora, PCs, jugadores, juegos ordenados, total, alias e instrucciones para transferir y enviar el
comprobante por WhatsApp. El servidor comprueba el rol antes de enviar
datos históricos: visitantes y usuarios ven hoy y fechas futuras; admins pueden consultar fechas
anteriores. El tooltip de cada PC reservada identifica al jugador asignado a ese box. Los enlaces de navegación desplazan a secciones de la misma página; «Juegos» apunta a `#catalogo`, el catálogo por plataforma, que compensa la cabecera fija con `scroll-margin-top`. El catálogo permite filtrar juegos por
plataforma; las cartas muestran solo la imagen y al seleccionarla se abre una ficha modal integrada
con portada, detalles y favorito. La ficha entra con una animación breve y adaptable a preferencias
de movimiento reducido; permanece por encima del resto del contenido y se cierra con su botón, Escape
o clic en el fondo. «Quiero jugar» cierra la ficha y abre el diálogo de login/registro de la barra
superior. Incluye plataforma, género, formatos, duración estimada, perspectiva, curva de aprendizaje
y escena esport. Una advertencia recuerda que cada jugador debe tener cuenta
y acceso al juego en su plataforma; una invitación informa que NAC puede
preparar otros títulos. Roblox se
muestra dentro de «Otros»; sus modos y duración se indican como variables porque dependen de la
experiencia elegida. Las imágenes de las cartas y del Home se cargan con `next/image`.
Las tarjetas de precio en `#precios` son botones cliente (`app/pricing-cards.tsx`): al elegir una,
`requestTeamSelection` (`app/booking-team-selection.ts`) acota la cantidad de jugadores a 1–6
(`lib/booking/team-size.ts`) y la retiene en un store de módulo; el calendario suscribe al montar y
aplica el pedido retenido aunque haya llegado antes. La página desplaza a `#calendario` con
animación suave (o sin animación si `prefers-reduced-motion` está activo, respetando el
`scroll-margin-top` de la cabecera fija) y actualiza la URL a `?team=N#calendario` con
`history.replaceState`, preservando `cuenta` y `reset`, sin recargar ni agregar una entrada de
historial. Un enlace directo `?team=N` sigue inicializando la cantidad inicial vía `searchParams` en
`app/page.tsx` y `BookingCalendarLoader`; el valor sigue siendo editable desde el formulario.

## Conventions of this slice

- Conservar navegación por anclas y jerarquía de secciones en escritorio y celular.
- El calendario público nunca muestra turnos terminados del día actual: usar `lib/booking/visible-slots.ts` con la zona `America/Argentina/Buenos_Aires` y un `now` explícito en pruebas; el turno en curso permanece visible hasta su hora de fin y las fechas pasadas quedan completas solo como historial admin. Los turnos ocultos no se renderizan ni se pueden seleccionar/enviar; el backend de disponibilidad y creación de reservas no cambia.
- La sección Juegos mantiene el orden aviso «Antes de venir» (`game-platform-notice`) →
  catálogo por plataforma (`#catalogo`) → invitación (`game-catalog-invite`); no hay carrusel
  público de favoritos. Los favoritos viven en las tarjetas y la ficha (`GameDetailDialog`), y el
  carrusel de la cuenta (`app/cuenta/...`) es independiente.
- Las cartas obtienen su arte de `imagePath` en cada juego del catálogo; mantener los archivos locales
  en `public/images/games/`.
- Usar `object-fit: cover` para llenar las cartas y conservar un encuadre centrado.
- Los importes se formatean al renderizar; los datos fuente mantienen enteros en ARS.
- La vista previa del calendario sugiere el box elegido y los libres del mismo lado; la
  asignación definitiva la hace el servidor con `allocateBoxes` y devuelve un aviso cuando las
  PCs no son contiguas.
- El formulario público llama al Server Action `createPublicReservationAction`
  (`app/reservations/actions.ts`). Exige sesión verificada (`getCurrentProfile()`): el
  organizador es el perfil de la sesión y un envío anónimo devuelve error `unauthenticated`
  sin crear filas. La UI muestra un aviso con enlace a `/login` (y `/registro`).
- No se aceptan invitados sin cuenta: el servidor resuelve los nicks a perfiles reales
  (`is_demo = 0`), deduplicados y distintos del organizador; los desconocidos, demo o repetidos
  se rechazan con un error de validación 422. `getCalendarData` filtra `inviteOptions` a perfiles
  reales. Los invitados de nombre+teléfono siguen siendo exclusivos del admin.
- Solo se ofrece transferencia (`paymentMethod: 'transfer'`, `source: 'online'`,
  `visibility: 'public'`); no hay selector de MercadoPago en el formulario público. Si
  `site_settings.transfer_alias` está vacío el servicio lanza `PaymentMethodUnavailableError` y
  el action responde 422 sin crear filas.
- La reserva creada nace `pending_payment`, bloquea sus franjas sin TTL y se confirma desde el
  admin al aprobar el pago; el panel de éxito muestra estado Pendiente de pago, fecha y hora,
  PCs devueltas, jugadores, juegos ordenados (primero el primario), total, alias e instrucciones
  para transferir y enviar el comprobante por WhatsApp, sin API de WhatsApp. El action revalida
  `/` y el cliente refresca el router para actualizar disponibilidad y `?cuenta=reservas`.
- El selector de juegos del formulario público envía los IDs ordenados con el primario primero;
  la selección persiste en `reservation_games` y se muestra en el panel de éxito. El desplegable
  primario, el opcional y los chips removibles mantienen la misma interacción.
- Las tarjetas de precio son botones cliente que seleccionan el tamaño de equipo en el lugar, sin
  recarga ni enlaces de ancla con query: llaman a `requestTeamSelection`, desplazan a `#calendario`
  y sincronizan la URL a `?team=N#calendario` con `history.replaceState` (preservando `cuenta` y
  `reset`). El tamaño de equipo inicial o deep-linkeado permanece acotado a 1–6 jugadores.
- El autocompletado público «Invitá a tu equipo» muestra solo `@username` por opción, sin
  nombre completo ni distintivo demo; la búsqueda filtra únicamente por username (insensible a
  mayúsculas) y excluye al organizador y a los integrantes ya elegidos. El admin conserva su
  autocompletado con nombres completos para el operador.
- El perfil de cuenta muestra «Juegos jugados» derivado de las reservas no canceladas donde el
  usuario es organizador o `reservation_players.profile_id`, unido a `reservation_games`; incluye
  juegos archivados con su título, cuenta y última fecha, y solo se muestra en el perfil propio.
- No incluir contraseñas ni secretos en módulos importados por una ruta pública.

## Dependencies

- **Upstream:** datos iniciales de juegos, plataformas y tarifas desde `lib/mock-db/seed.ts`; el
  sitio los lee de la base mediante `lib/db/queries.ts`.
- **Downstream:** `app/auth-dialog.tsx` abre el formulario de autenticación; el calendario consulta
  al servidor para conocer el rol antes de mostrar fechas pasadas.

## Known gaps & accepted debt

- Las reservas públicas por transferencia quedan `pending_payment` sin TTL hasta que el admin
  confirme el pago o cancele; la cancelación por el usuario está fuera de alcance. El comprobante
  se envía manualmente por WhatsApp y no hay notificaciones automáticas.
- `getCalendarData` filtra los perfiles demo (`is_demo = 1`) del autocompletado de invitados y el
  Server Action los rechaza si se intentan invitar; los datos demo del seed siguen separados de
  las cuentas reales.
- Los juegos, plataformas y precios viven en la base (`games`, `platforms`, `pricing_tiers`) y se
  editan desde el panel local en la pantalla Juegos; el seed solo carga los datos iniciales.
- Dirección, horario, WhatsApp y redes se renderizan desde `site_contacts` y `site_settings`, y se
  editan en la pantalla Contenido web del panel local. Los enlaces sociales solo aparecen cuando hay
  valores cargados.
