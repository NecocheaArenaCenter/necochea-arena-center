---
last_updated: 2026-12-06
status: active
description: Mapa del sitio público de NAC y sus secciones responsivas.
tags: [slice, generality, frontend, landing, catalog]
version: 1.0
---

# Public Site — Slice Generalities

## What this slice is

La experiencia pública de Necochea Arena Center: una landing de desplazamiento vertical que
presenta el club, muestra juegos y plataformas, comunica precios y facilita el contacto.

## Boundaries

**Incluye:** estructura de Home, navegación fija, catálogo visual, calendario interactivo con
disponibilidad simulada, precios, mapa, responsive y el acceso al diálogo de autenticación.

**No incluye:** persistencia de reservas, disponibilidad transaccional, gestión real de PCs,
administración ni procesamiento de pagos. La ventana de autenticación pertenece visualmente al
sitio, pero su lógica vive en el slice de cuentas.

## Entry points

- `app/page.tsx` — composición del Home y consumo de plataformas, juegos y tarifas simuladas.
- `app/game-catalog.tsx` - selección interactiva de plataforma, fichas y ancla `#catalogo`.
- `app/booking-calendar.tsx` — calendario mensual/diario, estados de muestra y formulario de
  reserva de prueba.
- `app/booking-calendar-loader.tsx` — carga en servidor del rol y filtrado de datos pasados.
- `app/globals.css` — estilos globales y breakpoints adaptables.
- `app/auth-dialog.tsx` — diálogo de login y registro mostrado desde la navegación.
- `public/images/home-nac.png` y `public/images/logo-nac.png` — arte del Home y logo de cabecera.
- `public/images/games/` — imágenes locales optimizadas por `next/image` para las cartas.

## How it works

La ruta `/` es un Server Component. El catálogo, sus favoritos y los precios se leen desde
SQLite/libSQL mediante `lib/db/queries.ts`; `lib/mock-db/seed.ts` solo aporta datos de muestra para
la carga inicial. El carrusel muestra los cinco juegos con más favoritos y un usuario autenticado
puede alternarlos con persistencia; los cambios se comparten con las tarjetas por plataforma. El
calendario del cliente muestra un mes a la
vez; al seleccionar un día, renderiza los turnos desde la hora de apertura hasta el cierre y asigna
un box por jugador al crear una reserva de prueba. El servidor comprueba el rol antes de enviar
datos históricos: visitantes y usuarios ven hoy y fechas futuras; admins pueden consultar fechas
anteriores. El tooltip de cada PC reservada identifica al jugador asignado a ese box. Los enlaces de navegación desplazan a secciones de la misma página; «Juegos» apunta a `#catalogo`, el catálogo por plataforma, que queda debajo de los favoritos y compensa la cabecera fija con `scroll-margin-top`. El catálogo permite filtrar juegos por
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
Las tarjetas de precio enlazan a `?team=N#reservas`: al elegir una, la página baja a la sección
de reservas y el formulario inicializa la cantidad de jugadores con ese tamaño de equipo, acotado
a 1–6 por `lib/booking/team-size.ts`; el valor sigue siendo editable desde el formulario.

## Conventions of this slice

- Conservar navegación por anclas y jerarquía de secciones en escritorio y celular.
- Las cartas obtienen su arte de `imagePath` en cada juego simulado; mantener los archivos locales
  en `public/images/games/`.
- Usar `object-fit: cover` para llenar las cartas y conservar un encuadre centrado.
- Los importes se formatean al renderizar; los datos fuente mantienen enteros en ARS.
- Al reservar para un equipo, el primer box es el seleccionado; los restantes se asignan entre los
  libres del mismo lado para todas las horas pedidas.
- Las reservas enviadas desde la interfaz son borradores de prueba y no se guardan; las tablas de
  reserva ya existen, pero falta conectar el flujo transaccional.
- Las tarjetas de precio enlazan a la sección de reservas con el query `team`; el tamaño de equipo
  inicial debe permanecer entre 1 y 6 jugadores.
- No incluir contraseñas ni secretos en módulos importados por una ruta pública.

## Dependencies

- **Upstream:** fixtures de juegos, plataformas y tarifas de `lib/mock-db/`.
- **Downstream:** `app/auth-dialog.tsx` abre el formulario de autenticación; el calendario consulta
  al servidor para conocer el rol antes de mostrar fechas pasadas.

## Known gaps & accepted debt

- Las reservas creadas desde el formulario son temporales de esta sesión; aún no se guardan ni
  disparan notificaciones.
- Los perfiles sugeridos para invitar son ficticios; el autocompletado definitivo consultará
  perfiles registrados reales.
- Los juegos y precios de Home son fixtures en el código y aún no se editan desde un panel admin.
- WhatsApp y redes sociales siguen pendientes de los datos de contacto reales.
