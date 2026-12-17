---
last_updated: 2026-12-17
status: active
description: Modelo tipado y semillas iniciales para el dominio persistido de NAC.
tags: [slice, generality, mock, seed, domain-model]
version: 1.1
---

# Mock Data — Slice Generalities

## What this slice is

Un conjunto tipado de datos iniciales que representa entidades ficticias para el catálogo, las
tarifas y el calendario. El setup los inserta una sola vez en SQLite/libSQL; no contienen cuentas
ni credenciales reales.

## Boundaries

**Incluye:** perfiles ficticios, plataformas, juegos, favoritos, tarifas, boxes, bloques de
mantenimiento, reservas, sesiones jugadas y configuración de horarios de ejemplo.

**No incluye:** credenciales, autenticación, escritura de reservas desde el formulario, bloqueo de
disponibilidad transaccional, envío de notificaciones ni reportes contables reales.

## Entry points

- `lib/mock-db/types.ts` — contrato TypeScript de entidades y estados.
- `lib/mock-db/seed.ts` — datos de muestra de solo lectura.
- `lib/mock-db/index.ts` — exportaciones públicas del módulo.
- `app/page.tsx` — primer consumidor: catálogo (juegos y favoritos), plataformas y precios.

## How it works

`mockDatabase` reúne arrays de perfiles demo, plataformas, juegos, favoritos, tarifas, PCs, bloques de
mantenimiento, reservas y sesiones jugadas con valores ficticios. Las reservas guardan la tarifa
por hora aplicada y el total calculado, además de IDs de integrantes y boxes; una reserva de equipo
tiene un box por jugador. Al crear un borrador de equipo, la PC seleccionada se conserva como
primera y las restantes se asignan entre las libres del mismo lado durante todas las horas pedidas.
Favoritos y sesiones relacionan perfiles con juegos, y las sesiones también con una reserva y un
box. Cada juego relaciona una o más plataformas y contiene género, subgénero, formatos, duración
estimada, perspectivas, curva de aprendizaje, torneos oficiales y notas de acceso. El Home y el
calendario consultan esta misma fuente.

`lib/mock-db/seed.ts` es la fuente de datos inicial y `scripts/setup-db.ts` la inserta una sola vez
después de aplicar `db/migrations/0001_initial.sql`. El catálogo, los favoritos, las tarifas, boxes,
mantenimiento y reservas de muestra se consultan desde SQLite/libSQL. Los favoritos nuevos se
guardan para el usuario autenticado y comparten el conteo y el estado del botón entre las tarjetas
de juego y la ficha (`GameDetailDialog`); no hay carrusel público de favoritos. Las cuentas demo se
almacenan separadas de las cuentas reales y no pueden iniciar sesión.
El envío de una reserva desde el calendario todavía solo actualiza el estado de la página.

## Conventions of this slice

- Usar IDs estables para referencias entre perfiles, juegos, plataformas, reservas y boxes.
- Los juegos usan `platformIds` para permitir que un mismo título esté disponible en más de una
  tienda, como Warzone en Steam y Battle.net.
- Cada juego usa `imagePath` para cargar su imagen desde `public/images/games/`.
- Mantener duraciones y curvas como datos orientativos; los modos de juego y torneos pueden cambiar.
- Roblox está asociado únicamente a la plataforma `Otros`; sus detalles de juego dependen de la
  experiencia seleccionada.
- Guardar precios como enteros en ARS; `totalPriceArs` debe ser `hourlyPriceArs × durationHours`.
- Para una reserva normal, `playerProfileIds.length`, `boxIds.length` y el número de jugadores deben
  coincidir.
  - Los IDs de jugadores y boxes conservan el mismo orden: cada PC reservada muestra el nick del
    integrante correspondiente en el calendario.
- Los turnos usan fecha ISO `YYYY-MM-DD` y hora local `HH:mm`; el horario normal es 09:00–23:00 y
  cada turno dura una hora.
- Distinguir `pending_payment`, `reserved`, `occupied`, `completed` y `cancelled`; un fixture no
  representa una transición automatizada de estados.
- Usar solo datos ficticios. No agregar contraseñas, teléfonos ni correos reales.
- No presentar los fixtures de reservas como solicitudes reales ni como fuente de balances.
- Los datos de calendario se filtran en el servidor: el usuario público no recibe reservas
  anteriores a hoy; el rol `admin` puede consultarlas.
- Las reservas de prueba comienzan en `pending_payment`, ocupan los boxes elegidos y no se guardan
  al recargar la página.

## Dependencies

- **Upstream:** reglas de negocio definidas por NAC y los tipos del dominio.
- **Downstream:** landing y calendario consultan SQLite/libSQL; el formulario de reserva todavía no
  escribe las tablas ni aplica el bloqueo transaccional de disponibilidad.

## Known gaps & accepted debt

- Las reservas son ejemplos estáticos, incluidos días cercanos a la fecha de creación de esta
  documentación; no se recalculan respecto de la fecha actual.
- No hay protección transaccional contra carreras de reserva ni persistencia de las solicitudes del
  formulario.
- El catálogo y las semillas no tienen CRUD administrativo ni historial de auditoría.
- `db/migrations/0001_initial.sql` define las tablas SQLite/libSQL del dominio. La semilla inicial
  se carga una sola vez; el envío de solicitudes de reserva todavía no está conectado.
