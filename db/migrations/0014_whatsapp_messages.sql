-- 0014_whatsapp_messages.sql
-- F24: WhatsApp-only account dialogue and editable message templates.
-- Retire the email-only validacion template without deleting its historical row,
-- merge its intent into bienvenida, and turn olvido into a WhatsApp-ready body
-- with {nick}, {link} and {sitio}. The reservation templates gain conditional
-- block placeholders so edited bodies cannot silently lose roster segments.
-- NOTE the migration runner naively splits on semicolons, so comments and
-- strings must not contain semicolons.

UPDATE message_templates
   SET is_active = 0,
       name = 'Validación (retirada)',
       updated_at = '2026-12-09T00:00:00.000Z'
 WHERE key = 'validacion';

UPDATE message_templates
   SET category = 'cuenta',
       name = 'Bienvenida por WhatsApp',
       channel = 'copy',
       subject = NULL,
       body = '¡Hola {nick}! Creaste una cuenta en Necochea Arena Center. Apretá este link para terminar el armado: {link}. Necochea Arena Center · {sitio}',
       placeholders = '["nick","link","sitio"]',
       is_active = 1,
       position = 0,
       updated_at = '2026-12-09T00:00:00.000Z'
 WHERE key = 'bienvenida';

UPDATE message_templates
   SET category = 'cuenta',
       name = 'Recuperación de contraseña por WhatsApp',
       channel = 'copy',
       subject = NULL,
       body = 'Hola {nick}, recibimos un pedido para recuperar tu contraseña. Usá este enlace: {link}. Si no fuiste vos, ignorá este mensaje. Necochea Arena Center · {sitio}',
       placeholders = '["nick","link","sitio"]',
       is_active = 1,
       position = 1,
       updated_at = '2026-12-09T00:00:00.000Z'
 WHERE key = 'olvido';

UPDATE message_templates
   SET body = 'Buenos días! {organizador}, realizaste una reserva para jugar{bloque_jugadores} el día {fecha} a las {hora}. Te recordamos que para confirmar la reserva tenés que abonar {monto} a este alias: {alias}. Una vez confirmada la misma se cambiará el estado de las PCs en el calendario online. Gracias por elegirnos.',
       placeholders = '["organizador","bloque_jugadores","lista_jugadores","fecha","hora","monto","alias"]',
       updated_at = '2026-12-09T00:00:00.000Z'
 WHERE key = 'organizador';

UPDATE message_templates
   SET body = 'Buenos días {invitado}, fuiste invitado a jugar en Necochea Arena Center el día {fecha} a las {hora} por parte de {organizador}.{bloque_otros} Hablá con ellos para organizar. ¡Te esperamos!',
       placeholders = '["invitado","organizador","bloque_otros","otros_jugadores","fecha","hora"]',
       updated_at = '2026-12-09T00:00:00.000Z'
 WHERE key = 'jugador';
