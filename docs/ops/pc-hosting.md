---
last_updated: 2026-12-05
status: active
description: Runbook de self-hosting de NAC en la PC del local: Next.js + SQLite, Cloudflare Tunnel, backups, dominio y cutover.
tags: [ops, self-hosting, cloudflare-tunnel, sqlite, backups]
version: 1.0
doc_language: spanish
---

# Self-hosting en la PC del local — Runbook

Este runbook opera la **Opción A** elegida el 2026-12-05: el sitio público corre en la PC del local,
contra la misma base SQLite que el admin, y se publica con **Cloudflare Tunnel**. La Opción B
(Vercel + Turso) queda como **fallback/rollback**; la Opción C (híbrida) está rechazada. El diseño y
la decisión están en [admin-program.md](../design/admin-program.md) §2 y §3.

**Alcance:** operación, despliegue, túnel, dominio, backups, monitoreo y cutover. **No** incluye
código de la app, migraciones nuevas ni cambios de esquema.

## 1. Decisión y alcance

- **Arquitectura primaria:** Opción A. La PC es el servidor; el admin y el sitio comparten
  `data/nac.db`.
- **Fallback:** Opción B (Vercel + Turso). Se conserva para un rollback corto, no para operar en
  paralelo.
- **Rechazada:** Opción C (web en la nube + base/emisor en la PC).
- **Costo aceptado:** si la PC, la energía o el internet fallan, el sitio se cae. No hay failover
  automático.
- **Audiencia:** quien tenga acceso de administrador a Windows y a Cloudflare. Los secretos no se
  comparten por chat ni se guardan en el repositorio.

## 2. Arquitectura

```mermaid
flowchart LR
  subgraph LAN["LAN del local"]
    PC["PC del local<br/>Next.js 127.0.0.1:3000"]
    DB[("SQLite<br/>data/nac.db")]
    ADMIN["Admin local<br/>127.0.0.1"]
    PCS["12 PCs de juego"]
  end
  CF["Cloudflare edge<br/>Tunnel + Universal SSL"]
  PEOPLE["Usuarios"]
  MAIL["Proveedor de correo"]

  PEOPLE -->|HTTPS| CF
  PC <-->|túnel| CF
  PC <--> DB
  ADMIN -->|loopback| PC
  PC -->|API del proveedor| MAIL
  MAIL -->|correo| PEOPLE
  PCS -.->|LAN, sin admin| PC
```

| Componente | Dónde | Rol | Acceso |
|---|---|---|---|
| Next.js | PC del local | Sitio, Server Actions, API `/api/v1`, correo crítico | `127.0.0.1:3000` + túnel |
| SQLite | PC del local | Dominio, tokens, outbox (`data/nac.db`, WAL) | App + admin local |
| Admin | PC del local | Operación | `127.0.0.1` only |
| Cloudflare | Edge | DNS, TLS, túnel, WAF/rate limit | Público |
| 12 PCs | LAN | Jugar | Sin admin ni base |
| Correo | Nube | Entrega | API key |

**Puertos y dirección:**

- `3000/tcp` en loopback: Next.js. Solo `cloudflared` lo alcanza.
- `<puerto admin>/tcp` en loopback: programa admin. Nunca se publica.
- `7844/tcp` y `7844/udp` salientes: Cloudflare Tunnel.
- `443/tcp` saliente: proveedor de correo, MercadoPago, updates.
- **No hay puertos entrantes** en la PC ni en la LAN.

## 3. Servicio de la app

**Requisitos:** Node `>=22.13.0` (el `package.json` lo exige), npm, Git y una cuenta de Windows con
permisos para instalar servicios. No usar `next dev` en producción.

```powershell
git clone <repo> C:\nac
cd C:\nac
npm ci
npm run build
npm start -- -H 127.0.0.1 -p 3000
```

`npm start` ejecuta `next start`; se le pasan `-H 127.0.0.1 -p 3000` para que escuche solo en
loopback. Si se usa `npx`, el equivalente es `npx next start -H 127.0.0.1 -p 3000`.

**Variables (`.env.local`):**

```text
LIBSQL_URL=file:./data/nac.db
NEXT_PUBLIC_SITE_URL=https://nac.com.ar
EMAIL_PROVIDER=resend
EMAIL_CRITICAL_API_KEY=...
EMAIL_BULK_API_KEY=...
EMAIL_FROM=...
EMAIL_REPLY_TO=...
MERCADOPAGO_ACCESS_TOKEN=...
MERCADOPAGO_WEBHOOK_SECRET=...
```

- `LIBSQL_AUTH_TOKEN` **no** hace falta para `file:`; no se configura.
- `NEXT_PUBLIC_SITE_URL` se inlinea en el build: si cambia el dominio, hay que **volver a buildear**.
- `.env.local` va con ACL restringida al usuario del servicio; nunca al repositorio ni a
  `NEXT_PUBLIC_*`.

**Servicio con NSSM (recomendado):**

```powershell
nssm install NAC "C:\Program Files\nodejs\npm.cmd" "start -- -H 127.0.0.1 -p 3000"
nssm set NAC AppDirectory C:\nac
nssm set NAC AppStdout C:\nac\logs\nac-out.log
nssm set NAC AppStderr C:\nac\logs\nac-err.log
nssm set NAC AppRotateFiles 1
nssm set NAC AppRotateBytes 10485760
nssm set NAC Start SERVICE_AUTO_START
nssm set NAC AppExit Default Restart
nssm set NAC AppRestartDelay 5000
nssm start NAC
```

**Alternativa con PM2:**

```powershell
pm2 start npm --name nac -- start -- -H 127.0.0.1 -p 3000
pm2 save
pm2 startup
```

En Windows, `pm2 startup` no siempre funciona; usar `pm2-installer` o una tarea programada. NSSM es
la opción más simple para un servicio nativo.

- Usar una cuenta local dedicada, sin privilegios de administrador, con ACL sobre `data\`, `.next\`
  y `logs\`.
- Probar un reinicio de Windows: el servicio debe volver solo y el sitio debe responder.
- `prebuild` ejecuta `npm run db:setup` (migraciones + seed). **Backup antes de build** y verificar
  que el seed demo no corra en producción (C1). Si `SEED_DEMO` todavía no existe, no ejecutar
  `db:setup` a ciegas sobre la base real.

## 4. Cloudflare Tunnel

**Instalación:** `cloudflared` por winget, Chocolatey o el MSI oficial. Verificar con
`cloudflared --version`. El servicio se instala desde una consola **como administrador**.

**Prueba con Quick Tunnel (sin dominio):**

```powershell
cloudflared tunnel --url http://127.0.0.1:3000
```

Devuelve una URL `*.trycloudflare.com`. Sirve para probar el sitio y el callback de auth, pero no
tiene SLA, dominio propio ni reglas; **no** es producción.

**Túnel nombrado:**

```powershell
cloudflared tunnel login
cloudflared tunnel create nac-pc
cloudflared tunnel list
cloudflared tunnel route dns nac-pc nac.com.ar
```

Configuración (`%USERPROFILE%\.cloudflared\config.yml`):

```yaml
tunnel: <uuid>
credentials-file: C:\Users\<usuario>\.cloudflared\<uuid>.json
ingress:
  - hostname: nac.com.ar
    service: http://127.0.0.1:3000
  - hostname: www.nac.com.ar
    service: http://127.0.0.1:3000
  - service: http_status:404
```

Instalar como servicio:

```powershell
cloudflared service install
```

Si el servicio corre como LocalSystem, la configuración debe estar en
`C:\Windows\System32\config\systemprofile\.cloudflared\config.yml`; si no, usar un túnel gestionado
por token (`cloudflared service install <token>`).

Luego, en el dashboard de Cloudflare, verificar el CNAME `nac.com.ar` ->
`<uuid>.cfargotunnel.com` con proxy activado (nube naranja). El túnel solo publica el sitio: **no**
agregar una ruta para el admin.

- **Puertos salientes:** `7844/tcp` y `7844/udp` (túnel) y `443/tcp` (API/updates). No se abre nada
  entrante.
- **TLS:** termina en Cloudflare con Universal SSL; el tramo Cloudflare -> PC va cifrado por el túnel
  y no requiere certificado en la PC. Activar **Always Use HTTPS** y verificar el modo SSL
  (Full/Full strict según la configuración del túnel).
- **Actualizaciones:** `cloudflared` **no** se autoactualiza en Windows. Actualizar manualmente en
  una ventana de mantenimiento, reiniciar el servicio y verificar el túnel.
- **Logs:** Event Viewer y los logs del servicio; `cloudflared tunnel info nac-pc` para estado.
- **Prueba:** `curl -I https://nac.com.ar` debe devolver 200/301; el callback de auth debe funcionar;
  `http://127.0.0.1:<puerto-admin>` no debe ser accesible desde internet.

## 5. Dominio

**Registro en NIC.ar (`.com.ar`):**

- Requiere **CUIT** y **Clave Fiscal** del titular.
- Costo de referencia: **$8.500** de alta/renovación por **1 año** (verificar el valor vigente al
  momento de comprar).
- `nac.com.ar` se puede registrar si está libre. La regla de 1-3 caracteres aplica a `.ar` directo,
  **no** a `.com.ar`.
- El dominio aún **no está comprado**: es una decisión abierta (§15).

**Delegación y DNS:**

1. Registrar el dominio en NIC.ar.
2. Crear la zona en Cloudflare y copiar los nameservers que asigna Cloudflare.
3. En NIC.ar, cambiar la delegación a esos nameservers. El DNS se administra en Cloudflare, no en
   NIC.ar.
4. Crear los registros: `A/AAAA` o `CNAME` del túnel para el apex y `www`; MX/SPF/DKIM/DMARC para el
   correo; CAA si se usa.
5. Bajar el TTL a 300 s antes del cutover y restaurarlo después.

No comprar el dominio con el correo del proveedor de turno: la cuenta de NIC.ar y la de Cloudflare
deben quedar a nombre del negocio, con accesos documentados.

## 6. Energía y hardware

- **UPS** con runtime suficiente para un apagado ordenado (mínimo 10-15 min) y monitoreo USB si es
  posible. Probar el apagado.
- Desactivar suspensión e hibernación: `powercfg /change standby-timeout-ac 0` y
  `powercfg /hibernate off`. Apagar el monitor no afecta.
- **Windows Update:** configurar horas activas, diferir reinicios y fijar una ventana de
  mantenimiento. Un reinicio inesperado tumba el sitio.
- **Antivirus:** excluir `data\`, `.next\`, `node_modules\` y la carpeta de backups para evitar
  locks y falsos positivos. Es un tradeoff: mantener el antivirus actualizado.
- **Disco:** SSD, espacio libre de al menos 20%, logs y backups con retención. Alerta de disco lleno.
- **Red:** IP reservada por DHCP para la PC; NTP habilitado; no se necesita IP pública.
- **Hardware:** CPU/RAM/almacenamiento aún no definidos; es una decisión abierta (§15).

## 7. Backups

**Regla:** backup **online** con `sqlite3 .backup` o `VACUUM INTO`; nunca copiar `nac.db` en caliente
con WAL activo.

```powershell
sqlite3 data\nac.db ".backup 'backups\nac-2026-12-05.db'"
```

```powershell
sqlite3 data\nac.db "VACUUM INTO 'backups\nac-2026-12-05.db'"
```

Requiere el CLI de SQLite en el PATH; si no está, instalar `sqlite3` o usar una herramienta
equivalente que soporte `.backup`/`VACUUM INTO`.

- **Frecuencia:** nocturno, fuera del horario de mayor uso.
- **Copia off-site:** cifrada, a un almacenamiento distinto de la PC (B2/S3/OneDrive empresarial o
  similar). Regla 3-2-1.
- **Retención:** 7 diarios, 4 semanales, 12 mensuales.
- **Antes de migrar o buildear:** backup obligatorio; `prebuild` corre `db:setup`.
- **Prueba de restore:** mensual, en una copia; medir tiempo y verificar la app.
- **Integridad:** `sqlite3 data\nac.db "PRAGMA integrity_check;"` después de restaurar.
- **Qué guardar:** DB, `.env.local` (en un gestor de secretos, no en el mismo backup), configuración
  de `cloudflared`, versión de Node y del repo.
- **Fallo de backup:** alerta; un backup que no se probó no cuenta.

### Backups y restore con el tooling del repo

- **Comandos locales:** `npm run db:backup` crea el snapshot; `npm run db:restore-check -- <archivo>` hace el ensayo de restore.
- **Origen:** `LIBSQL_URL` si empieza con `file:`; si no, `./data/nac.db`. Las URLs remotas (Turso/libSQL) se rechazan.
- **Snapshot consistente:** `VACUUM INTO` sobre una conexión de solo lectura, así incluye el WAL sin copiar `nac.db` en caliente y sin escribir en la base viva.
- **Destino:** `data/backups/nac-YYYYMMDD-HHmmss.db` (hora local); la carpeta está ignorada por Git.
- **Retención:** 7 copias por defecto; se cambia con `--keep N` o `NAC_BACKUP_KEEP`. Solo se podan archivos con el patrón `nac-YYYYMMDD-HHmmss.db`.
- **Verificación:** la copia debe pasar `PRAGMA integrity_check = ok` y tener al menos una fila en `schema_migrations`; si no, el comando falla con código distinto de cero.
- **Restore dry-run:** copia el backup a un directorio temporal, verifica integridad y cuenta `schema_migrations` y `profiles`, borra la copia temporal y nunca sobrescribe `data/nac.db`.
- **Off-site automático:** la tarea de Task Scheduler `NAC SQLite Backup` (diaria 03:00, usuario actual, solo interactivo) ejecuta `scripts/nightly-backup.cmd`, que corre `npm run db:backup` y copia el snapshot más reciente a `%OneDrive%\NAC-Backups\`; log en `%TEMP%\nac-backup.log`. Corre como el usuario de OneDrive (no SYSTEM) para que el cliente de sincronización suba la copia. La rotación 7/4/12 sigue siendo manual.
- **WAL:** no copiar solo `nac.db` con WAL activo; usar `db:backup` o `VACUUM INTO`.

```powershell
npm run db:backup
npm run db:backup -- --keep 3
npm run db:restore-check -- data\backups\nac-YYYYMMDD-HHmmss.db
```

Restore básico:

```powershell
Stop-Service NAC
Remove-Item data\nac.db-wal, data\nac.db-shm -ErrorAction SilentlyContinue
Copy-Item backups\nac-2026-12-05.db data\nac.db -Force
sqlite3 data\nac.db "PRAGMA integrity_check;"
Start-Service NAC
```

Si el restore es en otra máquina, instalar Node, `npm ci`, `.env.local`, `npm run build` y arrancar;
no ejecutar el seed demo.

## 8. Monitoreo

- **Health endpoint:** `GET /api/health` (a implementar en F5) que devuelva 200 y haga `SELECT 1`.
  Mientras no exista, monitorear `GET /` y el puerto 3000.
- **Uptime externo:** Cloudflare Health Checks o UptimeRobot cada 1 minuto, desde fuera de la LAN.
- **Alertas mínimas:** túnel caído (error 1016), app caída (502/503), disco bajo, backup fallido,
  servicio detenido, dominio/certificado por vencer.
- **Logs:** Event Viewer, logs de NSSM/PM2 y de `cloudflared`; rotación y retención.
- **Prueba de alertas:** trimestral; si nadie recibe el aviso, no sirve.

## 9. Seguridad

- **Admin solo local:** bound a `127.0.0.1`; no se rutea por el túnel ni se abre en el firewall.
- **Túnel solo para el sitio:** ingress con el hostname público -> `http://127.0.0.1:3000`; catch-all
  404. No agregar una ruta de admin.
- **Firewall de Windows:** denegar entrantes salvo LAN si hace falta; no exponer RDP, SMB ni el
  puerto del admin. Salientes permitidos: 443 y 7844.
- **Secretos:** `.env.local` con ACL del usuario del servicio; nunca en el repo ni en
  `NEXT_PUBLIC_*`. Rotar API keys y tokens si se sospecha exposición.
- **Privilegio mínimo:** el servicio corre con una cuenta local sin admin; el admin de Windows se usa
  solo para instalar/actualizar.
- **Cloudflare:** rate limits para `/api/v1` y auth; WAF/bot fight si el plan lo permite; Access solo
  para entornos de prueba, no para el sitio público.
- **Actualizaciones:** Windows, Node, dependencias npm y `cloudflared` en ventana de mantenimiento.
- **Físico:** PC en un lugar cerrado; BitLocker si es posible; backups cifrados.
- **Logs:** no registrar tokens, URLs completas de verificación ni PII innecesaria.

## 10. Correo

- Usar **Resend** o **Mailgun** (o Brevo como interino sin dominio propio) con **API** desde la app.
- Configurar **SPF, DKIM y DMARC** en el DNS del dominio; verificar la entrega antes del cutover.
- **Nunca** SMTP directo desde una IP residencial: PTR, blocklists y entregabilidad.
- Variables: `EMAIL_PROVIDER`, `EMAIL_CRITICAL_API_KEY`, `EMAIL_BULK_API_KEY`, `EMAIL_FROM`,
  `EMAIL_REPLY_TO`. Claves separadas para crítico y no crítico.
- Probar: registro -> correo de verificación -> enlace -> sesión; reset (si existe); rebote.
- Un rebote duro se investiga y se marca; no se reintenta para siempre.

## 11. Cutover desde Vercel/Turso

**Preflight:**

1. Backup/snapshot de Turso y export final de datos.
2. `npm ci` y `npm run build` en la PC; sitio funcionando en `127.0.0.1:3000`.
3. Probar con **Quick Tunnel** el sitio, el registro, el callback y el correo.
4. Dominio comprado y zona en Cloudflare; TTL bajo (300 s).
5. Admin local funcionando en `127.0.0.1`; no expuesto.

**Migrar datos de Turso a SQLite local:**

- Exportar con la herramienta de Turso/libSQL (`turso db dump` o equivalente) y aplicar el dump en
  `data/nac.db`.
- Verificar conteos y `PRAGMA integrity_check;`.
- No correr el seed demo sobre la base migrada.
- Guardar el dump y el snapshot de Turso como rollback.

**Secuencia de cutover:**

1. Congelar escrituras en Vercel/Turso (o aceptar una ventana de solo lectura).
2. Export final y migración a `data/nac.db`; verificar.
3. Arrancar la app en la PC con `NEXT_PUBLIC_SITE_URL=https://nac.com.ar`; rebuild si cambió.
4. Levantar el túnel nombrado y verificar el CNAME.
5. Cambiar el DNS del dominio al túnel (o el CNAME si el DNS ya está en Cloudflare).
6. Esperar el TTL y verificar: home, registro, login, reserva, correo, admin local.
7. Monitorear 24-72 h: 1016, 502, disco, backups.
8. Dejar Vercel desplegado y Turso en **read-only/snapshot**; no borrar.

**Rollback a B:**

- Si la PC o el túnel fallan, volver el DNS a Vercel (o recrear el registro si el DNS se movió).
- Turso está congelado desde el cutover: restaurar el último backup de la PC en Turso o aceptar la
  pérdida de datos posteriores.
- Documentar RTO/RPO y quién decide el rollback.

## 12. Base compartida con el admin

- **WAL + `busy_timeout=5000`:** el driver local ya los configura; si el admin abre la base por su
  cuenta, debe aplicar los mismos PRAGMAs.
- **Un escritor a la vez:** SQLite serializa; mantener transacciones cortas y no abrir una
  transacción mientras se espera una llamada externa.
- **Lecturas:** WAL permite lectores concurrentes; no bloquear con transacciones largas.
- **Backups:** online con `.backup`/`VACUUM INTO`; nunca copiar el archivo en caliente.
- **Migraciones:** parar app y admin, backup, `npm run db:setup`, verificar, arrancar. Un solo
  migrador. `prebuild` corre `db:setup`: cuidado con el seed demo (C1).
- **Contención:** monitorear `SQLITE_BUSY`; reintentar con backoff; no usar `BEGIN EXCLUSIVE` salvo
  mantenimiento.
- **Admin:** si usa la API loopback, no necesita credenciales de base; si abre la base directo, es
  otra superficie que debe cumplir los mismos PRAGMAs y el mismo lock.

## 13. Riesgos

- **Energía/internet/PC caídos:** el sitio se cae. No hay failover automático; la Opción B es
  rollback manual.
- **Reinicios de Windows:** un update inesperado tumba el sitio; usar horas activas y ventana.
- **Sin backups gestionados:** la responsabilidad es de la PC; un disco fallido sin backup es
  pérdida total.
- **Punto único de falla:** PC, fuente, disco, router o `cloudflared`.
- **Ransomware/malware:** la PC es servidor y estación de trabajo; separar cuentas y respaldar
  off-site.
- **Cloudflare/dominio:** caída del edge, error 1016, vencimiento del dominio o del certificado.
- **Correo:** entregabilidad, rebotes, dominio mal autenticado.
- **Mitigaciones:** UPS, backups probados, monitoreo, ventana de mantenimiento, runbook y rollback
  documentado.

## 14. Checklist de puesta en marcha

1. Confirmar dueño de la decisión y presupuesto (UPS, dominio, hardware).
2. Comprar `nac.com.ar` en NIC.ar (CUIT + Clave Fiscal) si está libre.
3. Crear la zona en Cloudflare y cambiar la delegación en NIC.ar.
4. Preparar la PC: Windows Pro, updates, Node `>=22.13`, Git, `cloudflared`.
5. Instalar UPS; probar apagado; desactivar sleep/hibernate.
6. Reservar IP por DHCP; habilitar NTP; excluir carpetas del antivirus.
7. Clonar el repo en `C:\nac`; `npm ci`.
8. Crear `.env.local` con `LIBSQL_URL=file:./data/nac.db`, `NEXT_PUBLIC_SITE_URL` y claves; ACL.
9. Backup de la base antes de buildear; verificar que el seed demo no corra (C1).
10. `npm run build`; `npm start -- -H 127.0.0.1 -p 3000`.
11. Probar `http://127.0.0.1:3000` y el admin local.
12. Instalar el servicio con NSSM/PM2; auto-start y restart on failure.
13. Reiniciar Windows y verificar que app y túnel vuelvan solos.
14. Probar Quick Tunnel y el callback de auth.
15. Crear el túnel nombrado; config; `cloudflared service install`.
16. Verificar CNAME, Universal SSL, Always Use HTTPS y que el admin no sea público.
17. Configurar SPF/DKIM/DMARC; probar correo crítico y no crítico.
18. Programar backup nocturno + copia off-site; hacer un restore de prueba.
19. Configurar monitoreo: 1016, 502, disco, backup, servicio.
20. Configurar rate limits/WAF en Cloudflare.
21. Migrar datos de Turso; verificar conteos e integridad.
22. Cutover de DNS con TTL bajo; monitorear 24-72 h.
23. Dejar Vercel y Turso como fallback; Turso read-only/snapshot.
24. Documentar IPs, versiones, rutas, credenciales (en gestor) y contactos.
25. Agendar mantenimiento: updates, `cloudflared`, backup test, revisión de alertas.
26. Revisar el runbook después del primer incidente real.

## 15. Pendientes y decisiones abiertas

| # | Pendiente | Estado | Nota |
|---|---|---|---|
| OPS-1 | Dominio `nac.com.ar` | Abierto | No comprado; verificar disponibilidad, CUIT/Clave Fiscal y precio vigente. |
| OPS-2 | UPS y hardware | Abierto | Runtime, disco, RAM y modelo sin definir. |
| OPS-3 | Cuenta Cloudflare/DNS | Abierto | Titularidad del negocio y accesos documentados. |
| OPS-4 | Proveedor de correo/dominio | Abierto | Resend/Mailgun con dominio; Brevo interino. |
| OPS-5 | Login del operador admin | Abierto | D5 del diseño; separado del token de API. |
| OPS-6 | Health endpoint `/api/health` | Abierto | Implementar en F5; mientras tanto, monitorear `/`. |
| OPS-7 | Guard del seed demo (C1) | Bloqueante | No correr `db:setup` con seed demo en producción. |
| OPS-8 | RTO/RPO del fallback | Abierto | Cuánto dato se acepta perder al volver a B. |
| OPS-9 | Plan Cloudflare | Abierto | WAF/rate limits según free/pro. |
| OPS-10 | Edición/licencia de Windows | Abierto | Windows Pro recomendado para servicios y políticas. |

**Responsable:** definir un dueño operativo (quién reinicia, quién restaura, quién decide el
rollback). Sin dueño, el runbook no se ejecuta a tiempo.

## 16. Referencias

- [admin-program.md](../design/admin-program.md) §2 (decisión A/B/C) y §3 (topología A).
- [plan-phases.md](../plan-phases.md) F5 (endurecimiento y operación).
- [database-schema.md](../design/database-schema.md) (SQLite, WAL, tablas y hallazgos C1/I3).
- [README.md](../../README.md) (variables y comandos del proyecto).
- Cloudflare: Tunnel, Universal SSL y Health Checks (documentación oficial).
- NIC.ar: registro y delegación de `.com.ar` (documentación oficial).

Las referencias externas son guía; verificar versiones, precios y límites al momento de ejecutar.
