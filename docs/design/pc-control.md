---
last_updated: 2027-01-01
status: active
description: Diseño propuesto del entorno de control de las 12 PCs gaming (pendiente de decisiones): VHDX descartado, particiones, reset con ACL, kiosco/launcher, agente piloto F19 y caché LAN.
tags: [design, pcs, agente, lan, sesiones, particiones, acl, reset, kiosk, lancache]
version: 2.0
---

# Control de las 12 PCs - Diseño del entorno (F18)

> **Estado: diseño propuesto (v2.0).** El modelo de restauración, particiones, kiosco, inicio de
> sesión, configuración por usuario y política de navegador/USB es **PROPUESTO y PENDIENTE** de las
> 6 decisiones abiertas de §14. Nada de esto está decidido en firme.
>
> **Las 12 PCs no están compradas:** la compra espera que se cierren las decisiones 1–3 (§14).
>
> **VHDX quedó descartado:** la restauración por VHDX differencing se rechaza y se retira del
> diseño (ver §5.1).
>
> El agente piloto **F19 está implementado en código** (build/tests verdes), pero la verificación
> física en la PC `DarioPC` sigue pendiente. No hay PCs compradas y no se modificó ningún equipo.

## 1. Objetivo y alcance

### Objetivo

Dejar preparado el entorno operativo de las **12 PCs gaming** de NAC **antes de comprarlas**:

- Un **panel de administración** que muestre el estado de cada PC, la sesión actual y las próximas
  reservas, con los controles futuros ya diseñados pero deshabilitados.
- Un **diseño de agente por PC** (servicio Windows en producción) y de su protocolo con el panel,
  para que la instalación posterior sea ejecutar lo ya definido y no improvisar.
- Una **arquitectura propuesta** de restauración, particiones, kiosco y caché LAN, claramente
  marcada como pendiente de decisiones.
- Un **checklist de compra** sujeto a esas decisiones y un plan por fases (piloto de 1 PC -> 12 ->
  caché).

### Estado del modelo propuesto

Las **particiones**, el **mecanismo de reset**, el **kiosco/launcher**, el **inicio de sesión**, la
**sincronización de configuración por usuario** y la **política de navegador/USB** son
**PROPUESTOS** y dependen de las decisiones 1–6 de §14. Ninguna de estas piezas está comprada ni
instalada.

### Principios

1. **Las PCs gaming no salen a Internet.** Viven en una LAN aislada; solo el panel y la caché
   hablan con ellas.
2. **El inicio de sesión es manual y lo hace un administrador** en el mostrador. La opción de
   inicio automático desde la reserva queda abierta a la decisión 4; no hay autoservicio desde la
   PC del jugador.
3. **Los avisos de 15 y 5 minutos se muestran en la PC**, no en el panel. El jugador ve el aviso;
   el administrador ve el estado.
4. **Solo opciones legítimas.** Nada de torrents, cracks ni copias piratas de Deep Freeze. Si se
   usara software pago como alternativa, se compra licencia.
5. **Nada de la web pública se mezcla con el control de hardware.** MercadoPago, Turso y el correo
   quedan fuera de esta fase y de este diseño.

### Dentro de F18

- `docs/design/pc-control.md` (este documento).
- Esqueleto del panel: pantalla **PCs** con 12 boxes agrupados A/B, estado, sesión actual, próximas
  reservas, estado del agente y controles **deshabilitados**.
- API de **solo lectura** `GET /api/pcs` en el admin local.
- Nota en README: entorno propuesto, agentes pendientes de las PCs.

### Fuera de F18 (explícito)

- Ejecutables de agente, instaladores, llamadas a `DFC.EXE`, `uwfmgr`, `diskpart` o scripts de
  hardware.
- Cambios de BIOS, particiones, UWF, Deep Freeze o cualquier modificación de Windows.
- Comandos de escritura del panel hacia las PCs (lock/unlock, reboot, iniciar/cerrar sesión,
  reset, etc.).
- MercadoPago, Turso, correo o despliegue en Vercel.
- Compra o instalación del hardware.

### Implementado en F19 (piloto de agente)

- Listener LAN en el admin sobre `0.0.0.0:3100` (el loopback `3001` no cambia) y base `pc_agents` /
  `pc_commands` (migración `0011_pc_agents.sql`).
- Agente **Go single binary** (tray con auto-start) que conecta **outbound** con
  `Authorization: Bearer`.
- Comandos implementados: `status`, `lock`, `unlock`, `warning` (overlay 15/5), `reboot` y `ping`.
  Los comandos de sesión y restauración (`session_start`, `session_end`, `maintenance`,
  `reset_system`, `update_image`) siguen **solo en diseño**. El esqueleto del panel conserva los
  ids de acción legacy deshabilitados (`recreate_child`, `reset_system`, `update_image`) a la espera
  de renombrarlos cuando se cierren las decisiones.
- Instalación, registro y operación en [`agent/README.md`](../../agent/README.md).

## 2. Arquitectura

```text
                         LAN aislada (sin Internet para las PCs)
 ┌──────────────────────────────┐         ┌───────────────────────────────┐
 │  PC de administración        │  LAN    │  PC gaming A1 ... B6 (12)     │
 │  - Panel admin (React)       │◀───────▶│  - Servicio Windows + kiosco  │
 │  - Servicio de control       │  :3100  │  - Launcher / UI de sesión    │
 │  - SQLite (estado/audit)     │  token  │  - Agente NAC                 │
 │  - Agenda de reservas        │         │  - C: SO/apps  D: juegos RO   │
 │  - LANcache (1-2 TB)         │         │                               │
 └──────────────────────────────┘         └───────────────────────────────┘
              │
              │ sin exposición a Internet (el sitio público usa su propio túnel)
              ▼
        Backups / UPS / switch
```

### Componentes

| Componente | Dónde vive | Responsabilidad |
|---|---|---|
| **Panel admin** | PC de administración | UI de operación; hoy es el admin local de F17. |
| **Servicio de control** | PC de administración | Dueño de sesiones, comandos, heartbeats, auditoría y versiones de la imagen base/apps. Expone la API LAN a los agentes y la API de lectura al panel. |
| **Agente NAC + kiosco** | Cada PC gaming / PC piloto | En producción, servicio Windows (SYSTEM) + kiosco/launcher; en el piloto, tray app Go con auto-start. Recibe comandos, corre el timer, muestra avisos y reporta estado. |
| **Base de estado** | PC de administración (SQLite) | Sesiones, comandos, heartbeats, eventos, versiones de imagen base/apps y vínculo con la reserva. **No** guarda binarios de juegos ni archivos de caché. |
| **Agenda de reservas** | Base existente | Fuente de la reserva que origina una sesión. El panel la lee; no se duplica. |
| **Particiones por PC** | Disco local (propuesto, decisión 3) | `C:` SO, launchers, apps y agente (~180–200 GB); `D:` juegos read-only para el jugador (~730–750 GB). |
| **LANcache** | PC de administración o mini servidor Linux/Docker/VM | Caché de contenido de Steam/Epic/Battle.net (Riot parcial, Roblox no) para que las PCs actualicen por LAN; 1–2 TB. |

### Reglas de red

- El **servicio de control** escucha solo en la LAN (interfaz privada + firewall). Nunca se publica
  por el túnel del sitio ni por Internet. En el piloto usa el puerto **3100** (configurable), con
  regla de Windows Firewall; el agente conecta outbound a ese puerto.
- El **agente inicia la conexión saliente** hacia el servicio. Así no hay puertos abiertos en las
  PCs y el panel puede estar detrás del firewall de la PC admin.
- Las PCs gaming **no tienen gateway a Internet**; solo ruta a la PC admin, al switch y a la caché.
- La PC admin sí puede tener Internet para actualizaciones y para el sitio público; esa salida no se
  comparte con las PCs.
- Hostnames fijos: `NAC-PC-A1` ... `NAC-PC-A6`, `NAC-PC-B1` ... `NAC-PC-B6`; IP por DHCP reservado o
  estática.

### Modelo de datos

`pc_agents` y `pc_commands` están **implementadas** por `db/migrations/0011_pc_agents.sql`.
`pc_abuelo` y `pc_parents` se retiran del diseño junto con el VHDX descartado. Las demás tablas son
**propuestas** y se migran cuando se cierren las decisiones.

| Tabla | Campos mínimos | Uso |
|---|---|---|
| `pc_agents` | **Implementada:** `id`, `hostname`, `display_name`, `ip`, `token_hash`, `last_seen`, `state` (`idle|locked|warning|rebooting`), `agent_mode` (`tray|service`), `version`, `uptime_seconds`, `locked`, `created_at`. | Registro y autenticación de cada agente. |
| `pc_commands` | **Implementada:** `id`, `pc_id`, `type`, `payload`, `status` (`pending|sent|acked|failed`), `issued_at`, `delivered_at`, `acked_at`, `error`, `attempts`, `idempotency_key`. | Cola de comandos con acuse. |
| `pc_sessions` | **Propuesta:** `id`, `pc_id`, `reservation_id?`, `started_at`, `ends_at`, `status`, `ended_at`, `ended_reason`. | Sesión activa o histórica. |
| `pc_events` | **Propuesta:** `id`, `pc_id`, `type`, `actor`, `message`, `created_at`. | Auditoría de sesiones, comandos, actualizaciones y fallas. |
| `pc_policies` | **Propuesta:** `pc_id`, `allow_downloads`, `allow_usb`, `kiosk_mode`, `updated_at`. | Política de navegador, descargas y USB por PC (decisión 6). |
| `pc_configs` | **Propuesta:** `pc_id`, `profile_id`, `path`, `checksum`, `status`, `updated_at`. | Sincronización de configuración por usuario (decisión 5). |

`reservation_id` es opcional: una sesión puede nacer de una reserva o de una sesión manual del
administrador. El estado de la reserva (F17) no se reescribe desde el control de PCs.

## 3. Protocolo del agente y comandos

### Protocolo del piloto F19 (implementado)

El piloto usa **HTTP/1.1 con JSON** sobre la LAN en el puerto **3100**. El agente inicia la conexión
**outbound**; el admin nunca abre puertos en la PC del jugador.

- **Auth:** `Authorization: Bearer <token>`; token de **64 hex en minúscula**, del que solo se guarda
  el hash SHA-256.
- **Heartbeat (cada 5 s):** `POST /agent/heartbeat` con `agent_id`, `hostname`, `ip`, `state`,
  `agent_mode`, `version`, `uptime_seconds` y `locked`. La respuesta trae `ok`, `server_time`,
  `online_timeout_seconds` (15) y los comandos pendientes.
- **Acuse:** `POST /agent/commands/:id/ack` con `agent_id` y `status` (`acked|failed`), más `detail`
  o `error` opcionales.
- **Online:** un agente está online si su último latido tiene **≤ 15 s**.
- **Allowlist:** `status`, `lock`, `unlock`, `warning`, `reboot`, `ping`.
- **Reintentos y expiración:** sin acuse en **15 s** se reentrega (máximo **3 intentos**); un comando
  pendiente expira a los **120 s**. El agente deduplica por `command_id`.
- **Sin TLS en el piloto:** la LAN es aislada y el puerto 3100 se limita con una regla de firewall
  acotada al rango `192.168.1.0/24`. TLS interno queda para producción.

**Listener y operación del admin:**

- El admin conserva su API en `127.0.0.1:3001`; el listener de agentes usa `NAC_AGENT_HOST`
  (default `0.0.0.0`) y `NAC_AGENT_PORT` (default `3100`). `ADMIN_API_PORT` y `ADMIN_DB_PATH` no
  cambian.
- Endpoints del agente: `GET /agent/health` (sin auth), `POST /agent/heartbeat` y
  `POST /agent/commands/:id/ack` (Bearer).
- Endpoints del admin (loopback): `GET /api/agents`, `POST /api/agents` (registro/rotación; token una
  sola vez) y `POST /api/agents/:id/commands`.
- Registro: `npm run agent:register -- --id DarioPC --display-name "DarioPC" --ip 192.168.1.8`; el
  token se copia una sola vez en `agent/config.json`.
- Firewall obligatorio en la PC admin por el bind `0.0.0.0`:
  `New-NetFirewallRule -DisplayName "NAC Agent API 3100" -Direction Inbound -Protocol TCP -LocalPort 3100 -Action Allow -Profile Private -RemoteAddress 192.168.1.0/24`.
  La PC piloto no necesita regla de entrada y el 3100 nunca se expone a Internet.

### Transporte y autenticación

- **Transporte:** en producción, TLS interno sobre la LAN (certificado interno o autofirmado fijado
  por huella) o WebSocket seguro. El piloto F19 usa HTTP en LAN aislada; si la LAN es completamente
  aislada se acepta HTTP, pero el diseño recomienda TLS interno desde el piloto.
- **Autenticación:** token único por PC (`Authorization: Bearer <token>`). El servicio guarda solo
  el **hash** del token. Se rota desde el panel y se revoca si la PC se reemplaza.
- **Identidad:** el agente se identifica con `pc_id` (`A1` ... `B6`, o el id del piloto `DarioPC`).
  El servicio rechaza un token de una PC usado por otra.
- **Modo piloto vs producción:** en el piloto el agente es una **tray app con auto-start** en la
  sesión del jugador (necesaria para overlay/avisos); en producción está **propuesto** como
  **servicio Windows** (SYSTEM). La tray no debe poder cerrarse desde la cuenta del jugador
  (auto-start/relanzado), y las acciones privilegiadas (lock/reboot) se coordinan con el servicio de
  control.

### Envoltorio de comando

Ejemplo de payload propuesto de sesión (sin VHDX ni versiones de imagen):

```json
{
  "command_id": "cmd_01H...",
  "pc_id": "A1",
  "type": "session_start",
  "issued_at": "2027-01-01T18:00:00-03:00",
  "idempotency_key": "A1:session:ses_01H...",
  "payload": {
    "session_id": "ses_01H...",
    "ends_at": "2027-01-01T20:00:00-03:00",
    "profile": { "profile_id": "prof_01H...", "username": "jugador" },
    "reservation_id": "res_01H..."
  }
}
```

`reservation_id` es opcional si la sesión es manual.

Acuse del agente:

```json
{
  "command_id": "cmd_01H...",
  "status": "acked",
  "at": "2027-01-01T18:00:42-03:00",
  "detail": "Sesión iniciada; kiosco/launcher arriba y timer local activo."
}
```

### Comandos

| Comando | Dirección | Efecto | Idempotencia |
|---|---|---|---|
| `heartbeat` | agente -> servicio | Estado cada 15 s (diseño; el piloto F19 usa 5 s): sesión, timer, estado, versión, uptime. | No aplica; es telemetría. |
| `status` | servicio -> agente | Pide estado completo (diagnóstico). | `command_id` único. |
| `session_start` | servicio -> agente (**propuesto**) | Desbloquea, lanza el kiosco/launcher con el perfil del jugador, inicia el timer y confirma. | Por `session_id`; repetir no reinicia el timer ni repite el lanzamiento. |
| `session_end` | servicio -> agente (**propuesto**) | Bloquea, sanitiza y devuelve la PC a reposo (secuencia en §7.1). | Por `session_id`; repetir devuelve el mismo resultado. |
| `warning` | servicio -> agente | Muestra aviso en la PC (15/5 min o mensaje manual). | Por `warning_id`; no se duplica. |
| `lock` / `unlock` | servicio -> agente | Bloquea o desbloquea la estación. | Estado final idempotente. |
| `reboot` | servicio -> agente | Reinicia la PC (con aviso y cuenta atrás); con UWF/Deep Freeze, al reiniciar se restaura el volumen. | Si ya se reinició, el agente reporta `already_done`. |
| `maintenance` | servicio -> agente (**propuesto**) | Bloquea la PC, la marca fuera de uso y, si hay UWF/Deep Freeze, aplica thaw; exige que no haya sesión activa. | Por `maintenance_id`. |
| `reset_system` | servicio -> agente (**propuesto**) | Aplica el mecanismo de reset elegido (decisión 2). | Por `reset_id`. |
| `update_image` | servicio -> agente (**propuesto**) | En ventana de mantenimiento con la cuenta de mantenimiento: actualiza SO, apps y juegos de la imagen base y, si se reimagen, toma snapshot/versión. | Por `image_version`. |

**Implementado en F19:** `heartbeat`, `status`, `lock`, `unlock`, `warning`, `reboot` y `ping`.
**Solo diseño (pendientes de decisiones):** `session_start`, `session_end`, `maintenance`,
`reset_system` y `update_image`. El esqueleto del panel conserva `recreate_child`, `reset_system` y
`update_image` como ids legacy deshabilitados; se renombran cuando se cierren las decisiones.

Si más adelante se elige **UWF** o **Deep Freeze Enterprise**, los comandos `maintenance`,
`reset_system` y `update_image` se mapean internamente a thaw/freeze. **La interfaz principal del
panel es provider-neutral:** no muestra "Congelar/Descongelar" y mantiene los mismos comandos de
alto nivel.

### Ciclo de un comando

1. El panel encola el comando (estado `pending`).
2. El servicio lo entrega al agente y lo marca `sent`.
3. El agente lo ejecuta y responde `acked` o `failed`.
4. Si no hay acuse dentro del timeout, el servicio reintenta con backoff exponencial (máximo 3).
5. Si el agente está offline, el comando queda `pending` y se entrega al reconectar, salvo que haya
   expirado (`expires_at`).
6. Todo cambio queda en `pc_events` con actor y hora.

### Manejo de fallas

| Falla | Comportamiento |
|---|---|
| Agente no responde | El panel lo muestra **offline**; los comandos se encolan con expiración. |
| Panel/servicio caído | El agente mantiene su **timer local**, sus avisos y su política de cierre; al reconectar reconcilia el estado. |
| Corte de energía | Al volver, el agente arranca solo (auto-start en el piloto; servicio en producción), reporta y **cierra la sesión abierta**; si el mecanismo elegido es UWF/Deep Freeze, el reinicio restaura el volumen; el reset de perfil corre en el arranque. |
| Comando duplicado | `idempotency_key` + historial reciente en el agente; se re-acusa sin repetir el efecto. |
| Reloj desviado | NTP en la LAN; el agente usa un timer monotónico para la duración y la hora absoluta solo como referencia. |
| Token revocado | El agente recibe `401`, deja de reintentar y queda visible como no autorizado hasta reinstalar token. |
| PC no arranca o imagen corrupta | El agente reporta mantenimiento y alerta; se restaura la imagen base o se reimagen según el mecanismo elegido. |

## 4. Sesiones y timers

### Inicio de sesión (propuesto)

1. El jugador llega al mostrador y el administrador verifica la reserva (o crea una sesión manual).
2. El administrador presiona **Iniciar sesión** en el panel (cuando el agente exista).
3. El servicio envía `session_start` con `session_id`, `ends_at`, `profile` y `reservation_id?`.
4. El agente desbloquea la estación, lanza el kiosco/launcher con el perfil del jugador e inicia el
   timer.
5. El agente confirma; la PC queda en estado **En uso** y la sesión se vincula a la reserva si
   existe.

No hay arranque de imagen diferencial: el tiempo de preparación (desbloqueo + kiosco/launcher +
perfil) se mide en el piloto F18.3b y el panel puede mostrar "preparando PC" hasta el acuse. No hay
inicio desde la PC del jugador ni autoservicio; **el inicio automático desde la reserva es la
decisión 4** (§14). Si el panel está caído, el administrador no puede iniciar una sesión nueva hasta
recuperarlo (decisión operativa deliberada).

### Timer y avisos

- El timer corre **en el agente** y se refleja en el panel por heartbeat.
- A los **15 minutos** del final: aviso en pantalla de la PC (overlay/toast + sonido).
- A los **5 minutos**: segundo aviso, más visible.
- Los avisos son **solo en la PC**; el panel muestra el tiempo restante, no replica el cartel.
- Al llegar a cero: bloqueo de la estación y fin de sesión.

### Fin de sesión

Ver la secuencia detallada en §7.1.

### Extensión

- El administrador puede extender antes del vencimiento; el servicio envía el nuevo `ends_at` y el
  agente reprograma el timer sin reiniciar la sesión.
- Si la extensión se autoriza después del vencimiento, se trata como una sesión nueva; la tolerancia
  (sin gracia / 5–10 min) es una política operativa menor, no bloqueante (§14).

### Fallback local

- El agente persiste `session_id` y `ends_at` en disco.
- Si el panel no está disponible, el agente **igual** avisa y cierra al vencer, sanitiza según el
  mecanismo elegido y deja la PC lista. Al reconectar, informa lo ocurrido y el panel reconcilia.
- Si la PC se reinicia durante la sesión, el agente detecta la sesión abierta, la cierra y sanitiza
  en el arranque según el mecanismo elegido; la política recomendada es **cerrar por reinicio** y no
  reanudar el timer.

## 5. Restauración: VHDX rechazado y reset propuesto

### 5.1 Por qué se rechaza VHDX

La restauración por **VHDX differencing con arranque VHD nativo** queda **rechazada**:

- Es un patrón **no documentado/soportado como producción**: la guía de despliegue de Windows pasa
  por reemplazo/reimagen completa de la imagen, no por cadenas de discos diferenciales.
- La cadena de padres/hijos es **frágil**: un padre corrupto, una entrada BCD mal y la PC no
  arranca; el descarte seguro del hijo exige reiniciar siempre.
- **Sobrecarga de disco y espacio**: padres + hijos + margen compiten en el mismo 1 TB y el
  crecimiento del hijo es difícil de acotar.
- **Anti-cheat y restricciones de VM/arranque** no están garantizados en este patrón.

Por eso se retira el modelo abuelo/padre/hijo, su contenido/dimensiones/checks y los pasos del
piloto VHDX. Nota histórica: la versión 1.2 de este documento lo proponía como decisión; se conserva
solo como registro del rechazo.

### 5.2 Modelo de disco propuesto (decisión 3)

Las **12 PCs no están compradas** todavía. Propuesta sobre un disco de **1 TB**:

| Partición | Tamaño propuesto | Contenido | Permisos |
|---|---|---|---|
| `C:` | ~**180–200 GB** | Windows 11, launchers (Steam/Epic/Battle.net/Riot/Roblox), navegador, Discord, agente y kiosco. | El SO según la decisión 1; apps actualizables solo con cuenta de mantenimiento. |
| `D:` | ~**730–750 GB** | Los 15 juegos de la biblioteca local. | Solo lectura para el jugador (ACL deny-write); escritura solo con cuenta de mantenimiento. |

- **15 juegos:** ~531 GB típico / ~663 GB alto. **1 TB** alcanza; **2 TB** es opcional.
- Las dos particiones separan el **reset de SO/apps** de las **actualizaciones de juegos**.
- El reparto es la **decisión 3** (§14).

### 5.3 Mecanismos de reset (decisión abierta)

Definiciones:

- **"experiencia limpia de usuario":** el perfil, las configuraciones, los archivos del usuario y el
  estado de la sesión vuelven a cero; el SO, las apps y los juegos de la línea base quedan intactos.
- **"limpieza de kernel":** todas las escrituras al volumen se descartan al reiniciar (UWF o Deep
  Freeze Enterprise). Requiere edición Enterprise/IoT o licencia paga.

**Base recomendada:** cuenta estándar de jugador + ACL deny-write en las carpetas de juegos y en la
partición `D:` + reset de perfil por sesión + cuenta de mantenimiento para actualizaciones +
reimagen mensual. Da "experiencia limpia de usuario".

**Alternativas:** **UWF** (Windows Enterprise/Education/IoT; filtro nativo, reset completo del
volumen al reiniciar) y **Deep Freeze Enterprise** (pago, reset completo del volumen al reiniciar).

**Rechazados:** limpieza de archivos (no restaura el SO), **iSCSI** con imagen compartida
(dependencia de red y punto único de falla) y la copia pirata de Deep Freeze (violación de licencia
y riesgo de seguridad).

| Criterio | **ACL + reset de perfil** (base recomendada) | **UWF** (alternativa) | **Deep Freeze Enterprise** (alternativa) | Limpieza de archivos |
|---|---|---|---|---|
| Qué restaura | Experiencia limpia de usuario | Limpieza de kernel (volumen) | Limpieza de kernel (volumen) | Nada equivalente |
| Edición / licencia | Cualquier edición | Enterprise/Education/IoT | Pago por PC; Enterprise para 12 | Sin licencia |
| Cuándo restaura | Perfil por sesión + reimagen mensual | Al reiniciar | Al reiniciar | Nunca |
| Veredicto | Base recomendada | Alternativa si se exige limpieza de kernel | Alternativa llave en mano | Rechazada |

**UWF:** exige **Enterprise/Education/IoT**; se administra con `uwfmgr` (filtro, volúmenes,
exclusiones, servicing); necesita espacio libre para el overlay; en F18 no se ejecuta ningún comando.

**Deep Freeze (Faronics):** Standard cubre hasta **5 PCs**; para **12** hace falta **Enterprise**
(Consola + `DFC.EXE`, funciona en LAN sin Active Directory); licencia por PC; restaura **solo al
reiniciar**; freeze/thaw por volumen; requiere Fast Startup desactivado, exclusiones de antivirus y
10 % de disco libre. El torrent/copia pirata no se usa.

### 5.4 Cuentas y permisos propuestos

- **Cuenta estándar de jugador** sin privilegios.
- **Cuenta de mantenimiento/administrador** para actualizar `D:` y la reimagen mensual.
- El **agente/launcher** corre como servicio **SYSTEM**.
- **ACL deny-write** para el jugador en las carpetas de juegos de `D:`.

## 6. Kiosco y launcher (edición de Windows: decisión abierta)

- **Servicio Windows (SYSTEM) + launcher/UI a medida:** pantalla de reposo con logo; escritorio de
  sesión con apps/juegos permitidos, navegador, Discord y control de volumen.
- **Avisos 15/5** y notificaciones al administrador.
- **Inicio de sesión:** automático desde la reserva (decisión 4) o manual; fin de sesión ->
  lock/sanitize/vuelta a reposo (secuencia en §7.1).
- **Toggle de descarga/USB por PC** (propuesto, decisión 6; tabla `pc_policies`).
- **Bloqueo duro de teclas** (Alt+F4, Ctrl+Shift+Esc, Ctrl+Alt+Del; Alt+Tab permitido) exige
  Windows 11 **Enterprise/Education/IoT Enterprise LTSC** + **Shell Launcher v2** +
  **AppLocker/WDAC** + **Keyboard Filter**. **Pro + Assigned Access** solo da un kiosco parcial.
  Esta es la **decisión 1** (§14).

## 7. Fin de sesión y configuración por usuario

### 7.1 Secuencia de fin de sesión (propuesta)

1. Lock / pantalla de logo.
2. Cierre de aplicaciones.
3. Subida de configuraciones por usuario (si está habilitado; ACK; encolar si falla la red).
4. Cierre de sesión de Windows.
5. Reset de perfil / limpieza de credenciales y tokens de la sesión.
6. Reaplicación de ACL y políticas.
7. Reinicio si el mecanismo elegido es UWF o Deep Freeze.
8. Vuelta a reposo e informe al panel.

### 7.2 Configuración por usuario

- Las configs se guardan por usuario en el admin (tabla propuesta `pc_configs`).
- El **juego primario** se precarga; los demás, a demanda.
- **Credenciales y tokens NO se conservan** (cada jugador usa sus propias cuentas/2FA).
- El alcance (sin sincronización / configs de launchers / configs de juegos seleccionados) es la
  **decisión 5** (§14).

## 8. Caché de juegos y actualizaciones (LANcache)

- **Sin biblioteca Steam compartida:** cada PC tiene sus juegos en `D:`; la LAN solo acelera
  descargas y actualizaciones.
- **LANcache** (Steam, Epic y Battle.net de primera clase; **Riot parcial** — Valorant no es
  cacheable; **Roblox no**) en la PC de administración o en un mini servidor Linux/Docker/VM con
  **1–2 TB**.
- La **cuenta de mantenimiento** aplica las actualizaciones a `D:` en ventana de mantenimiento; la
  biblioteca local es **read-only** para el jugador.
- Las PCs gaming **no tienen Internet**; si falta un título no cacheado se define un procedimiento
  con el mostrador (decisión abierta).
- Contexto de tamaño: **15 juegos ~531 GB típico / ~663 GB alto**, contra una `D:` propuesta de
  ~730–750 GB.
- La caché **no** vive en SQLite ni en la base web; son archivos y se limpian por política de
  retención.

## 9. Agente existente F19

- **Go single binary** en modo **tray app con auto-start**; conecta **outbound** al admin en la LAN
  (`:3100`) con token por agente y heartbeat cada 5 s.
- Comandos implementados: `status`, `lock`, `unlock`, `warning`, `ping` y `reboot`.
- **Todavía no tiene:** temporizador de sesión, sanitización, launcher/kiosco, enforcement de ACL ni
  sincronización de configuración.
- **Piloto pendiente de verificación física en `DarioPC`** (`192.168.1.8`) contra el admin
  `192.168.1.6:3100`; la PC spare corre **Windows 10 Pro**.
- En producción está **propuesto** como **servicio Windows (SYSTEM)**.
- Instalación, registro y operación en [`agent/README.md`](../../agent/README.md).

## 10. Seguridad

- **LAN aislada:** las PCs gaming no tienen ruta a Internet; solo al panel, al switch y a la caché.
- **Sin exposición del panel:** el puerto `3100` no se publica por Internet ni por el túnel del
  sitio; el túnel de Cloudflare es solo para la web pública.
- **ACL deny-write** en las carpetas de juegos y en `D:`; el jugador no puede escribir la línea
  base.
- **Reset de perfil cada sesión** (según el mecanismo elegido en la decisión 2).
- **Cuenta de mantenimiento** separada de la cuenta de jugador para actualizaciones y reimagen.
- **Checksum/versionado de la imagen base** si se reimagen; se registra la versión usada.
- **Tokens por PC:** hash en la base, rotación y revocación; nunca se comparten entre PCs.
- **TLS interno** recomendado, con certificado fijado por huella; en el piloto, LAN aislada y regla
  de firewall acotada a `192.168.1.0/24`.
- **BIOS/UEFI:** contraseña, boot order fijo, USB boot deshabilitado, arranque solo desde el disco
  interno.
- **Cuenta de jugador** sin privilegios; el agente corre como servicio y no puede detenerse desde la
  sesión del jugador.
- **PC admin endurecida:** backups, actualizaciones, acceso físico restringido y sin software
  pirata.
- **Auditoría:** cada sesión, comando, actualización y falla queda en `pc_events`.
- **Sin secretos en el repo:** tokens, licencias y contraseñas van en configuración local, nunca en
  Git.
- **Solo software legítimo:** copia pirata de Deep Freeze **rechazada**.

## 11. Compra de las 12 PCs: checklist pendiente

**Las 12 PCs no están compradas; la compra espera las decisiones 1–3.** Los ítems retenidos se
marcan como **decisión abierta**.

### Por PC (12)

- [ ] Edición de Windows: **Enterprise/Education/IoT Enterprise LTSC** si se elige UWF o kiosco con
      bloqueo de teclas; **Pro** solo si no se exige ninguno de los dos (**decisión 1**, retenida).
- [ ] **1 TB** NVMe; **2 TB** opcional (**decisión 3**, retenida).
- [ ] Particiones **C: ~180–200 GB** / **D: ~730–750 GB** (**decisión 3**, retenida).
- [ ] **LAN cableada Gigabit** (sin Wi-Fi para juego).
- [ ] Cuenta de administrador local documentada + cuenta estándar de jugador.
- [ ] Contraseña de BIOS/UEFI y arranque desde USB deshabilitado.
- [ ] **UPS** para la PC y para el equipamiento de red.
- [ ] Puertos de **switch** suficientes (12 PCs + admin + caché + uplink).
- [ ] **IP fija o reserva DHCP** + hostname (`NAC-PC-A1` ... `NAC-PC-B6`).
- [ ] Monitor, teclado, mouse y audio.
- [ ] Licencias de Windows, launchers y juegos según corresponda.

### PC del piloto (spare)

- [ ] **Windows 10 Pro** y derechos de administrador (solo para instalar).
- [ ] **Sin Node:** el agente es un binario Go único.
- [ ] Misma LAN que el administrador; **regla de firewall TCP 3100 en el admin** (el agente conecta
      outbound); ninguna regla de entrada en la PC piloto.
- [ ] IP/hostname del spare y del admin (**resuelto en F19:** `DarioPC` `192.168.1.8`, admin
      `192.168.1.6:3100`).

### PC de administración

- [ ] Un equipo dedicado (no una PC gaming) para panel, servicio de control, SQLite y caché.
- [ ] **LAN cableada** + salida propia a Internet si se quiere para el sitio público (no se comparte
      con las PCs).
- [ ] **UPS** y backup de la base.
- [ ] **1–2 TB** de almacenamiento para **LANcache** (y para las versiones de la imagen base si se
      reimagen).
- [ ] Acceso físico restringido.
- [ ] Reloj sincronizado (NTP) para timers y auditoría.

## 12. Piloto y fases

| Fase | Entregable | Criterio de salida |
|---|---|---|
| **F18.1 - Documento** | Este diseño + registro en el índice. | Cubre arquitectura, protocolo, VHDX rechazado, modelo propuesto, decisiones abiertas y checklist de compra. |
| **F18.2 - Esqueleto del panel** | Pantalla PCs + `GET /api/pcs` de solo lectura. | Build/lint/tests verdes; controles deshabilitados con la nota "Requiere agente en la PC". |
| **F18.3 / F19 - Piloto agente (IMPLEMENTADO — falta verificar en DarioPC)** | Agente Go single binary en la PC spare (Windows 10 Pro), tray con auto-start, conexión outbound al admin LAN:3100. | Heartbeat/status, overlay lock/unlock, avisos 15/5 y reboot implementados; verificación pendiente en DarioPC. |
| **F18.3b - Piloto de control de PCs / restauración** | DarioPC/spare, después de validar el agente. | ACL de solo lectura, reset de perfil, kiosco/launcher, secuencia de fin de sesión y caché probados; **bloqueado/pendiente de las decisiones abiertas (§14)**. |
| **F18.4 - 12 PCs** | Compra e instalación. | Compra pendiente de las decisiones 1–3; las 12 reportan heartbeat; una sesión por PC funciona; las fallas de red se recuperan. |
| **F18.5 - Distribución y caché** | LANcache operativo. | Dos PCs actualizan por LAN sin Internet; la cuenta de mantenimiento actualiza `D:`. |

F18.2 (panel) y F19 (agente piloto) están implementados; falta la verificación física en `DarioPC`.
El próximo paso es **F18.3b (control de PCs / restauración)**, hoy **bloqueado/pendiente de las
decisiones abiertas (§14)**. La compra de las 12 PCs sigue pendiente. En esta fase los avisos 15/5
los dispara el operador y todavía no hay temporizador de reserva. Ver
[`agent/README.md`](../../agent/README.md).

## 13. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Edición de Windows equivocada comprada | Sin UWF ni bloqueo de teclas; recompra o kiosco parcial | Cerrar la decisión 1 antes de comprar; checklist con ítems retenidos. |
| Reset insuficiente (ACL + perfil es limpieza de usuario, no de kernel) / expectativa | Cambios de SO persisten entre sesiones | Alinear la expectativa con el mostrador; si se exige limpieza de kernel, presupuestar UWF (Enterprise) o Deep Freeze Enterprise (decisión 2). |
| Bypass del kiosco (Alt+F4, Ctrl+Shift+Esc, Ctrl+Alt+Del) | El jugador sale del kiosco | Shell Launcher v2 + AppLocker/WDAC + Keyboard Filter en Enterprise/Education/IoT Enterprise LTSC; probar en F18.3b. |
| Actualizaciones de juegos rompen la línea base read-only | `D:` inconsistente entre PCs | Cuenta de mantenimiento, ventana de mantenimiento, reimagen mensual, versionado de imagen. |
| Disco lleno (15 juegos ~663 GB alto sobre `D:` ~730–750 GB) | Actualizaciones fallan | Medir tamaño real en el piloto; 2 TB opcional; monitorear espacio. |
| Cobertura de LANcache incompleta (Valorant, Roblox) | Descargas lentas o sin ruta | Procedimiento de mantenimiento por título; documentar excepciones. |
| Acumulación de configs por usuario / cola de subida fallida | Datos huérfanos o pérdida de configs | Retención, ACK y cola con límite; validar en el piloto (decisión 5). |
| Corte de energía | Sesión colgada o perfil sucio | UPS; el agente cierra la sesión abierta y sanitiza al arrancar. |
| Panel o red caídos | No se puede iniciar/cerrar sesión desde el mostrador | Timer local del agente; cierre al vencer; procedimiento manual de contingencia. |
| PC admin como punto único | No hay panel, caché ni control | Backup, UPS, equipo de repuesto y runbook. |
| Soporte y mantenimiento | Dependencia de una persona | Runbook, versiones de imagen base y repuestos. |
| Software pirata | Riesgo legal y de seguridad | Solo licencias legítimas; copia pirata de Deep Freeze rechazada. |
| Compra bloqueada por decisiones abiertas | Las 12 PCs no se compran | Cerrar las decisiones 1–6 con el mostrador. |

## 14. Decisiones abiertas

**Resuelto:** VHDX descartado (rechazado).

**Resuelto (F19):** red del piloto — admin en `192.168.1.6:3100`, piloto `DarioPC` en
`192.168.1.8`, regla de firewall TCP 3100; **tray con auto-start implementado** (servicio Windows
propuesto para producción).

**Pendientes (bloqueantes):** las 6 decisiones de la tabla. **Las 12 PCs no están compradas; la
compra está pendiente de estas decisiones.**

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| 1 | Edición de Windows | Enterprise/Education/IoT Enterprise LTSC vs Pro | Enterprise/Education/IoT Enterprise LTSC si se elige UWF o kiosco con bloqueo de teclas (Shell Launcher v2 + AppLocker/WDAC + Keyboard Filter); Pro + Assigned Access es solo parcial. |
| 2 | Mecanismo de reset | ACL de solo lectura + reset de perfil vs UWF vs Deep Freeze Enterprise | Base recomendada: cuenta estándar + ACL deny-write en juegos + reset de perfil por sesión + cuenta de mantenimiento + reimagen mensual; UWF/Deep Freeze solo si se exige limpieza de kernel. |
| 3 | Disco y particiones | 1 TB vs 2 TB; reparto C: 180–200 GB / D: 730–750 GB | 1 TB alcanza para 15 juegos (~531 GB típico / ~663 GB alto); 2 TB opcional. |
| 4 | Inicio de sesión | Automático desde la reserva vs manual del administrador | Automático desde reserva si el panel es confiable, con inicio manual como respaldo. |
| 5 | Alcance de configuración por usuario | Sin sincronización / configs de launchers / configs de juegos seleccionados | Guardar configs por usuario en el admin; juego primario precargado, el resto a demanda; credenciales/2FA nunca se conservan. |
| 6 | Política de navegador, descargas y USB | Permitir con toggle por PC / bloquear / permitir siempre | Toggle por PC desde el panel (`pc_policies`); definir con el mostrador antes de la compra. |

**Política operativa menor (no bloqueante):** la tolerancia de extensión después del vencimiento
(sin gracia / 5–10 min) se define con el mostrador antes del piloto F18.3b.

## Referencias

- [Plan por fases](../plan-phases.md).
- [Admin local (F17)](../../admin/README.md).
- [Agente piloto F19](../../agent/README.md).
- [Runbook de self-hosting de la PC](../ops/pc-hosting.md).
- [Backend de reservas](reservations-backend.md).
