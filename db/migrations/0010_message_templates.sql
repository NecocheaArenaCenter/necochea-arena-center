-- 0010_message_templates.sql
-- F15 message catalog. Templates are read-only in v1: the admin lists them and
-- copies their text. Email rows are copy-only too (no sending yet), the
-- forgot-password flow stays pending until the domain/provider exists.
-- NOTE: reservations-backend.md planned 0010 for the reservation no-show state.
-- This migration takes the next free number, the no-show migration must be
-- renumbered later and the design doc must be updated then.
--
-- Bodies avoid semicolons because the runner splits migrations on semicolons before
-- executing each statement.

CREATE TABLE IF NOT EXISTS message_templates (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'copy')),
  subject TEXT,
  body TEXT NOT NULL,
  placeholders TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS message_templates_category_idx
  ON message_templates (category, position);

INSERT OR IGNORE INTO message_templates
  (id, key, category, name, channel, subject, body, placeholders, is_active, position, updated_at)
VALUES
  (
    'message-validacion',
    'validacion',
    'cuenta',
    'Validación de cuenta',
    'email',
    'Activá tu cuenta en Necochea Arena Center',
    'Hola {nick}, activá tu cuenta en Necochea Arena Center con este enlace: {link}',
    '["nick","link"]',
    1,
    0,
    '2026-12-06T00:00:00.000Z'
  ),
  (
    'message-olvido',
    'olvido',
    'cuenta',
    'Olvido de contraseña',
    'email',
    'Recuperá tu contraseña de Necochea Arena Center',
    'Hola {nick}, recibimos un pedido para recuperar tu contraseña. Usá este enlace: {nick_link}. Si no fuiste vos, ignorá este mensaje. Necochea Arena Center · {sitio}',
    '["nick","nick_link","sitio"]',
    1,
    1,
    '2026-12-06T00:00:00.000Z'
  ),
  (
    'message-organizador',
    'organizador',
    'reservas',
    'Organizador',
    'copy',
    NULL,
    'Buenos días! {organizador}, realizaste una reserva para jugar con {lista_jugadores} el día {fecha} a las {hora}. Te recordamos que para confirmar la reserva tenés que abonar {monto} a este alias: {alias}. Una vez confirmada la misma se cambiará el estado de las PCs en el calendario online. Gracias por elegirnos.',
    '["organizador","lista_jugadores","fecha","hora","monto","alias"]',
    1,
    0,
    '2026-12-06T00:00:00.000Z'
  ),
  (
    'message-jugador',
    'jugador',
    'reservas',
    'Jugador invitado',
    'copy',
    NULL,
    'Buenos días {invitado}, fuiste invitado a jugar en Necochea Arena Center el día {fecha} a las {hora} por parte de {organizador}. También van a estar {otros_jugadores}. Hablá con ellos para organizar. ¡Te esperamos!',
    '["invitado","organizador","otros_jugadores","fecha","hora"]',
    1,
    1,
    '2026-12-06T00:00:00.000Z'
  );