---
last_updated: 2026-12-06
status: active
description: Diseño del entorno de control de las 12 PCs gaming: VHDX differencing elegido, agente piloto F19 y control LAN, sesiones, compra y distribución del padre.
tags: [design, pcs, agente, lan, sesiones, vhdx, restore, cache]
version: 1.2
---

# Control de las 12 PCs - Diseño del entorno (F18)

> **Estado:** diseño + panel (F18) + **agente piloto F19 implementado en código** y cubierto por
> build/tests. El agente Go (tray) implementa heartbeat/estado, lock/unlock con overlay, avisos 15/5
> y reboot por la LAN (puerto 3100), pero **la instalación y verificación en la PC `DarioPC` siguen
> pendientes**. **No** hay PCs compradas y **no** se modificó ningún equipo; el piloto VHDX
> (abuelo/padre/hijo) sigue pendiente.
>
> **Decisión ejecutiva (2026-12-06):** la restauración elegida es **VHDX con differencing**
> (padre inmutable + hijo efímero por sesión). **UWF** y **Deep Freeze Enterprise** quedan como
> alternativas. El torrent/copia pirata de Deep Freeze sigue **rechazado**.

## 1. Objetivo y alcance

### Objetivo

Dejar preparado el entorno operativo de las **12 PCs gaming** de NAC antes de comprarlas:

- Un **panel de administración** que muestre el estado de cada PC, la sesión actual y las próximas
  reservas, con los controles futuros ya diseñados pero deshabilitados.
- Un **diseño de agente por PC** (servicio Windows) y de su protocolo con el panel, para que la
  instalación posterior sea ejecutar lo ya definido y no improvisar.
- Una **decisión de restauración tomada**: VHDX con differencing, con su operación, versionado y
  distribución documentados.
- Un **checklist de compra** y un plan por fases (piloto de 1 PC -> 12 -> caché y distribución).

### Decisión de restauración

- **Elegida:** VHDX con differencing (padre + hijo). El hijo es efímero y se descarta al cerrar
  la sesión; el padre queda inmutable y versionado.
- **Alternativas:** UWF (requiere Windows Enterprise/Education/IoT) y Deep Freeze Enterprise
  (licencia paga por PC). Ninguna es la decisión actual.
- **Rechazadas:** limpieza de archivos (no restaura el SO) y cualquier copia pirata de software.
- **Sin software de pago:** la decisión VHDX no requiere comprar Deep Freeze. Sí requiere Windows
  **Pro o Enterprise** para el arranque VHD nativo (Home no lo soporta).

### Principios

1. **Las PCs gaming no salen a Internet.** Viven en una LAN aislada; solo el panel y la caché
   hablan con ellas.
2. **El inicio de sesión es manual y lo hace un administrador** en el mostrador. No hay
   autoservicio ni inicio desde la PC del jugador.
3. **Los avisos de 15 y 5 minutos se muestran en la PC**, no en el panel. El jugador ve el aviso;
   el administrador ve el estado.
4. **Solo opciones legítimas de restauración.** Nada de torrents, cracks ni copias piratas de
   Deep Freeze. Si se usara software pago como alternativa, se compra licencia.
5. **Nada de la web pública se mezcla con el control de hardware.** MercadoPago, Turso y el correo
   quedan fuera de esta fase y de este diseño.

### Dentro de F18

- `docs/design/pc-control.md` (este documento).
- Esqueleto del panel: pantalla **PCs** con 12 boxes agrupados A/B, estado, sesión actual, próximas
  reservas, estado del agente y controles **deshabilitados**.
- API de **solo lectura** `GET /api/pcs` en el admin local.
- Nota en README: entorno preparado, agentes pendientes de las PCs.

### Fuera de F18 (explícito)

- Ejecutables de agente, instaladores, llamadas a `DFC.EXE`, `uwfmgr`, `diskpart` o scripts de
  hardware.
- Cambios de BIOS, particiones, VHDX, UWF, Deep Freeze o cualquier modificación de Windows.
- Comandos de escritura del panel hacia las PCs (lock/unlock, reboot, recrear hijo, actualizar
  imagen, etc.).
- MercadoPago, Turso, correo o despliegue en Vercel.
- Compra o instalación del hardware.

### Implementado en F19 (piloto de agente)

- Listener LAN en el admin sobre `0.0.0.0:3100` (el loopback `3001` no cambia) y base `pc_agents` /
  `pc_commands` (migración `0011_pc_agents.sql`).
- Agente **Go single binary** (tray con auto-start) que conecta **outbound** con
  `Authorization: Bearer`.
- Comandos implementados: `status`, `lock`, `unlock`, `warning` (overlay 15/5), `reboot` y `ping`.
  Los comandos de VHDX (`session_start`, `session_end`, `maintenance`, `recreate_child`,
  `reset_system`, `update_image`) siguen **solo en diseño**.
- Instalación, registro y operación en [`agent/README.md`](../../agent/README.md).

## 2. Arquitectura

```text
                         LAN aislada (sin Internet para las PCs)
 ┌──────────────────────────┐         ┌───────────────────────────────┐
 │  PC de administración    │  HTTPS  │  PC gaming A1 ... B6 (12)     │
 │  - Panel admin (React)   │◀───────▶│  - Agente NAC (servicio Win)  │
 │  - Servicio de control   │  token  │  - Timer y avisos locales     │
 │  - SQLite (estado/audit) │         │  - Padre local (boot)         │
 │  - Agenda de reservas    │         │  - Hijo VHDX efímero          │
 │  - Abuelo golden + caché │         │                               │
 └──────────────────────────┘         └───────────────────────────────┘
              │
              │ sin exposición a Internet (el sitio público usa su propio túnel)
              ▼
        Backups / UPS / switch
```

### Componentes

| Componente | Dónde vive | Responsabilidad |
|---|---|---|
| **Panel admin** | PC de administración | UI de operación; hoy es el admin local de F17. |
| **Servicio de control** | PC de administración | Dueño de sesiones, comandos, heartbeats, versiones de abuelo/padre y auditoría. Expone la API LAN a los agentes y la API de lectura al panel. |
| **Agente NAC** | Cada PC gaming / PC piloto | En producción, servicio Windows; en el piloto, tray app Go con auto-start. Crea/descarta los hijos VHDX, arranca la PC, recibe comandos, corre el timer, muestra avisos y reporta estado. |
| **Base de estado** | PC de administración (SQLite) | Sesiones, comandos, heartbeats, eventos, versiones de abuelo/padre y vínculo con la reserva. **No** guarda binarios de juegos ni VHDX. |
| **Agenda de reservas** | Base existente | Fuente de la reserva que origina una sesión. El panel la lee; no se duplica. |
| **Abuelo golden + padres locales** | PC de administración + copia local en cada PC | Imagen maestra read-only en el admin; cada PC materializa una copia local (padre) para boot. Se distribuye por LAN. |
| **Caché de juegos** | PC de administración o mini servidor | Contenido de Steam/Epic para que las PCs actualicen por LAN. |

### Reglas de red

- El **servicio de control** escucha solo en la LAN (interfaz privada + firewall). Nunca se publica
  por el túnel del sitio ni por Internet. En el piloto usa el puerto **3100** (configurable), con
  regla de Windows Firewall; el agente conecta outbound a ese puerto.
- El **agente inicia la conexión saliente** hacia el servicio (WebSocket/HTTPS). Así no hay puertos
  abiertos en las PCs y el panel puede estar detrás del firewall de la PC admin.
- Las PCs gaming **no tienen gateway a Internet**; solo ruta a la PC admin, al switch y a la caché.
- La PC admin sí puede tener Internet para actualizaciones y para el sitio público; esa salida no se
  comparte con las PCs.
- Hostnames fijos: `NAC-PC-A1` ... `NAC-PC-A6`, `NAC-PC-B1` ... `NAC-PC-B6`; IP por DHCP reservado o
  estática.

### Modelo de datos

`pc_agents` y `pc_commands` están **implementadas** por `db/migrations/0011_pc_agents.sql`. Las demás
tablas siguen en diseño y se migran cuando llegue el VHDX.

| Tabla | Campos mínimos | Uso |
|---|---|---|
| `pc_agents` | **Implementada:** `id`, `hostname`, `display_name`, `ip`, `token_hash`, `last_seen`, `state` (`idle|locked|warning|rebooting`), `agent_mode` (`tray|service`), `version`, `uptime_seconds`, `locked`, `created_at`. | Registro y autenticación de cada agente. |
| `pc_abuelo` | `volume`, `version`, `path`, `sealed_at`, `checksum`, `status` | Imagen maestra read-only en la PC admin. |
| `pc_parents` | `pc_id`, `volume`, `version`, `source_version`, `path`, `sealed_at`, `checksum`, `status` | Copia local del abuelo en cada PC; padre de boot y versiones anteriores. |
| `pc_sessions` | `id`, `pc_id`, `reservation_id?`, `started_at`, `ends_at`, `status`, `ended_at`, `ended_reason`, `parent_versions`, `child_ids` | Sesión activa o histórica y qué versiones de abuelo/padre usó. |
| `pc_commands` | **Implementada:** `id`, `pc_id`, `type`, `payload`, `status` (`pending|sent|acked|failed`), `issued_at`, `delivered_at`, `acked_at`, `error`, `attempts`, `idempotency_key`. | Cola de comandos con acuse. |
| `pc_events` | `id`, `pc_id`, `type`, `actor`, `message`, `created_at` | Auditoría de sesiones, comandos, actualizaciones y fallas. |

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

- **Transporte:** HTTPS sobre LAN (certificado interno o certificado autofirmado fijado por huella)
  o WebSocket seguro. Si la LAN es completamente aislada se puede aceptar HTTP, pero el diseño
  recomienda TLS desde el piloto.
- **Autenticación:** token único por PC (`Authorization: Bearer <token>`). El servicio guarda solo
  el **hash** del token. Se rota desde el panel y se revoca si la PC se reemplaza.
- **Identidad:** el agente se identifica con `pc_id` (`A1` ... `B6`). El servicio rechaza un token de
  A1 usado por otra PC.
- **Modo piloto vs producción:** en el piloto el agente es una **tray app Go con auto-start** en la
  sesión del jugador (necesaria para overlay/avisos); en producción se evalúa servicio. La tray no
  debe poder cerrarse desde la cuenta del jugador (auto-start/relanzado), y las acciones
  privilegiadas (lock/reboot) se coordinan con el servicio de control.

### Envoltorio de comando

```json
{
  "command_id": "cmd_01H...",
  "pc_id": "A1",
  "type": "session_start",
  "issued_at": "2026-12-06T18:00:00-03:00",
  "idempotency_key": "A1:session:2026-12-06T18:00",
  "payload": {
    "session_id": "ses_01H...",
    "ends_at": "2026-12-06T20:00:00-03:00",
    "parent_versions": { "windows": "win-v3", "games": "games-v2" },
    "child_ids": ["child-A1-win-01H...", "child-A1-games-01H..."]
  }
}
```

Acuse del agente:

```json
{
  "command_id": "cmd_01H...",
  "status": "acked",
  "at": "2026-12-06T18:00:42-03:00",
  "detail": "Hijo creado y PC arrancada; timer local activo."
}
```

### Comandos

| Comando | Dirección | Efecto | Idempotencia |
|---|---|---|---|
| `heartbeat` | agente -> servicio | Estado cada 15 s (diseño; el piloto F19 usa 5 s): sesión, timer, hijo/padre, versión, uptime. | No aplica; es telemetría. |
| `status` | servicio -> agente | Pide estado completo (diagnóstico). | `command_id` único. |
| `session_start` | servicio -> agente | Crea los hijos VHDX (arranque y datos) desde los padres vigentes, arranca la PC, desbloquea e inicia timer. | Por `session_id`; repetir no reinicia el timer ni crea otro hijo. |
| `session_end` | servicio -> agente | Cierra la sesión, bloquea, apaga/reinicia para salir del hijo y luego lo descarta. | Por `session_id`; repetir devuelve el mismo resultado. |
| `warning` | servicio -> agente | Muestra aviso en la PC (15/5 min o mensaje manual). | Por `warning_id`; no se duplica. |
| `lock` / `unlock` | servicio -> agente | Bloquea o desbloquea la estación. | Estado final idempotente. |
| `reboot` | servicio -> agente | Reinicia la PC (con aviso y cuenta atrás); al salir del hijo, el agente lo descarta. | Si ya se reinició, el agente reporta `already_done`. |
| `maintenance` | servicio -> agente | Bloquea la PC, la marca fuera de uso y exige que no haya hijo activo. | Por `maintenance_id`. |
| `recreate_child` | servicio -> agente | Descarta los hijos actuales y crea nuevos desde los padres vigentes. | Estado final idempotente por `child_ids`. |
| `reset_system` | servicio -> agente | Restablece la PC al padre local (descarta diferencias y reinicia). | Por `reset_id`. |
| `update_image` | servicio -> agente | Actualiza el abuelo golden en ventana de mantenimiento: verifica, sella y publica una nueva versión; luego se materializa en cada padre. | Por `abuelo_version`. |

**Implementado en F19:** `heartbeat`, `status`, `lock`, `unlock`, `warning`, `reboot` y `ping`.
**Solo diseño (dependen del VHDX):** `session_start`, `session_end`, `maintenance`, `recreate_child`,
`reset_system` y `update_image`.

En las alternativas **UWF** y **Deep Freeze**, los comandos `maintenance`, `reset_system` y
`update_image` se mapean internamente a thaw/freeze. **La interfaz principal del panel es
provider-neutral:** usa los nombres VHDX y no muestra "Congelar/Descongelar".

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
| Corte de energía | Al volver, el agente arranca solo (servicio automático), reporta y descarta el hijo efímero; la PC vuelve desde el padre. |
| Comando duplicado | `idempotency_key` + historial reciente en el agente; se re-acusa sin repetir el efecto. |
| Reloj desviado | NTP en la LAN; el agente usa un timer monotónico para la duración y la hora absoluta solo como referencia. |
| Token revocado | El agente recibe `401`, deja de reintentar y queda visible como no autorizado hasta reinstalar token. |
| Hijo corrupto o PC no arranca | El agente descarta el hijo y reintenta una vez desde el mismo padre; si falla, marca mantenimiento y alerta. |

## 4. Sesiones y timers

### Inicio manual (check-in)

1. El jugador llega al mostrador y el administrador verifica la reserva (o crea una sesión manual).
2. El administrador presiona **Iniciar sesión** en el panel (cuando el agente exista).
3. El servicio envía `session_start` con `ends_at`, `parent_versions` y `child_ids`.
4. El agente **crea los hijos VHDX efímeros** desde los padres vigentes y arranca la PC desde el hijo de Windows
   (espera de arranque estimada: **30-60 s**).
5. Cuando el hijo está arriba, el agente desbloquea la estación, inicia el timer y confirma.
6. La PC queda en estado **En uso** y la sesión se vincula a la reserva si existe.

El tiempo de arranque del hijo es parte del flujo: el panel muestra "preparando PC" hasta el acuse
del agente. No hay inicio desde la PC del jugador ni autoservicio. Si el panel está caído, el
administrador no puede iniciar una sesión nueva hasta recuperarlo (decisión operativa deliberada).

### Timer y avisos

- El timer corre **en el agente** y se refleja en el panel por heartbeat.
- A los **15 minutos** del final: aviso en pantalla de la PC (overlay/toast + sonido).
- A los **5 minutos**: segundo aviso, más visible.
- Los avisos son **solo en la PC**; el panel muestra el tiempo restante, no replica el cartel.
- Al llegar a cero: bloqueo de la estación y fin de sesión.

### Fin de sesión

Secuencia prevista:

1. Aviso de 5 minutos.
2. `session_end` (manual del administrador o automático al vencer).
3. Bloqueo de la estación (`lock`).
4. Cierre de sesión de Windows y apagado/reinicio para **salir de los hijos VHDX**.
5. Con la PC fuera del hijo, el agente **descarta el hijo**.
6. La PC vuelve a estado **Libre**; el próximo check-in crea un hijo nuevo desde el padre vigente.

El padre **nunca se modifica durante la sesión**. Cualquier cambio del jugador queda en el hijo y
desaparece al descartarlo.

### Extensión

- El administrador puede extender antes del vencimiento; el servicio envía el nuevo `ends_at` y el
  agente reprograma el timer sin reiniciar la sesión ni recrear el hijo.
- Si la extensión se autoriza después del vencimiento, se trata como una sesión nueva (nuevo hijo)
  o se define una tolerancia corta (decisión abierta).

### Fallback local

- El agente persiste `ends_at`, `session_id`, `child_ids` y `parent_versions` en disco.
- Si el panel no está disponible, el agente **igual** avisa y cierra al vencer (configurable:
  bloquear o dar gracia), descarta el hijo y deja la PC lista. Al reconectar, informa lo ocurrido y
  el panel reconcilia.
- Si la PC se reinicia durante la sesión, el agente detecta la sesión abierta, descarta el hijo y
  registra el evento; la política recomendada es **cerrar por reinicio** y no reanudar el timer.

## 5. Restauración: VHDX differencing elegido

### 5.1 Matriz de decisión

La restauración elegida es **VHDX con differencing**. La matriz conserva las alternativas y sus
trade-offs; la columna VHDX es la decisión vigente.

| Criterio | **VHDX differencing (ELEGIDA)** | **UWF** (alternativa) | **Deep Freeze Enterprise** (alternativa) | **Limpieza de archivos** |
|---|---|---|---|---|
| Qué es | Padre VHDX inmutable + hijo diferencial efímero por sesión. | Filtro nativo de Windows que redirige escrituras a un overlay y las descarta al reiniciar. | Producto de Faronics que congela el disco y restaura al reiniciar. | Scripts que borran carpetas, historial y temporales. |
| Edición / licencia | Windows **Pro o Enterprise** (Home no soporta arranque VHD nativo). | Windows **Enterprise, Education o IoT** (Pro no lo incluye). | Licencia **por PC**; **Enterprise** para 12 (Standard llega a 5). | Sin licencia adicional. |
| Costo | Ingeniería + almacenamiento; **sin software pago**. | Incluido en la edición; requiere licencia Enterprise/Education. | Pago por PC + consola. | Bajo. |
| Complejidad | **Media/alta**: imágenes, BCD, distribución y operación. | **Baja**: nativo, comandos `uwfmgr`. | **Baja/media**: consola + `DFC.EXE`, producto externo. | Baja. |
| Restauración | Se descarta el hijo al cerrar; el próximo arranca del padre. | Al reiniciar. | **Solo al reiniciar** (no en caliente). | No restaura el SO. |
| Actualizaciones | Se actualiza el **abuelo golden** en ventana de mantenimiento, se distribuye y se materializa el padre local. | Deshabilitar filtro o modo servicing y reiniciar. | Thaw del volumen, actualizar, freeze. | No aplica. |
| Estado por sesión | Hijo efímero; el padre no cambia. | Overlay descartable. | Disco congelado. | Sin aislamiento real. |
| Veredicto | **ELEGIDA.** | Alternativa si se puede licenciar Enterprise/Education. | Alternativa llave en mano si hay presupuesto. | **Rechazada**: no es equivalente. |

### 5.2 VHDX differencing: diseño elegido

#### Modelo de tres niveles: abuelo -> padre -> hijo

- **Abuelo (PC de administración):** imagen maestra VHDX **read-only**, sellada y versionada
  (`abuelo-v1`, `abuelo-v2`, ...). Es la fuente de verdad; no se usa para bootear las PCs.
- **Padre (por PC gaming):** copia local del abuelo, **boot local**. Se recomienda una **copia
  completa** (no un enlace de red) para que el arranque no dependa de la LAN. Se versiona
  (`padre-vN`) y se materializa desde el abuelo.
- **Hijo (por sesión):** VHDX diferencial efímero creado desde el padre local. Todas las escrituras
  caen en el hijo; se **borra y recrea** en cada check-in.
- **Flujo de actualización:** se actualiza el **abuelo** -> se valida -> se sella -> se distribuye ->
  cada PC materializa el **padre** -> las sesiones nuevas crean hijos desde ese padre. Los hijos
  viejos se descartan.
- **Contenido:** qué Windows/juegos van en cada nivel y los tamaños se definen **más adelante**; este
  diseño no los fija todavía.
- **Herencia:** como el hijo se crea desde el padre vigente, una actualización del abuelo/padre se
  hereda automáticamente en la sesión siguiente, sin tocar los hijos viejos.
- **Descarte seguro:** un hijo no se puede borrar mientras la PC está booteada desde él. El agente
  que corre dentro del hijo prepara el reinicio; el agente del padre (o el servicio de control)
  borra el hijo cuando la PC ya volvió al padre.

#### Ciclo de una sesión

1. Check-in manual del administrador.
2. El servicio indica `parent_versions` y `child_ids`; el agente crea los hijos diferenciales.
3. La PC arranca desde el hijo (**30-60 s** de espera estimada).
4. Sesión normal; los avisos 15/5 son locales.
5. Fin de sesión: lock, cierre de Windows y apagado/reinicio para **salir del hijo**.
6. El agente descarta el hijo; el próximo check-in crea otro desde el mismo padre.

#### Abuelo y padre read-only y versionados

- Cada abuelo y cada padre tiene versión, checksum y sello de solo lectura. El agente y el servicio
  registran qué versiones usó cada sesión.
- **Actualización solo en ventana de mantenimiento y sin hijos activos.** El **abuelo** se actualiza
  en la PC admin; el **padre** se materializa en cada PC. No se actualiza un padre mientras alguna PC
  esté corriendo desde él.
- **Rollback:** si una versión nueva falla, se vuelve el abuelo a `abuelo-vN-1`, se materializa el
  padre anterior y los hijos nuevos se crean desde ese padre. La versión fallida no se borra hasta
  validar.
- Las versiones viejas se conservan el tiempo necesario para rollback y luego se limpian por
  política de retención.

#### Dos padres recomendados (vs uno)

- **Recomendado: dos volúmenes en el abuelo y dos padres por PC.**
  - **Padre Windows:** ~100-150 GB, protegido y versionado; contiene SO, launchers, agente y
    configuración.
  - **Padre juegos:** ~750-800 GB usables, también versionado; contiene juegos y contenido
    pesado. El resto queda para hijos y margen libre.
  - Cada uno tiene su propio hijo diferencial: el hijo del padre Windows es el disco de
    arranque; el hijo del padre juegos se monta como volumen de datos al iniciar la sesión. Ambos se
    descartan al cerrar. Esto permite actualizar Windows sin reescribir el padre de juegos y
    viceversa, y reduce el tamaño de cada hijo.
- **Alternativa más ajustada: un solo padre** (Windows + juegos). Es más simple de versionar y
  distribuir, pero cualquier actualización obliga a reemplazar una imagen mucho más grande y el
  hijo único crece más. Queda como decisión abierta.

#### 12 PCs: copia local + distribución por LAN

- **Recomendado:** cada PC tiene una **copia local completa de sus padres** en el disco interno,
  materializada desde el abuelo. La sesión no depende de la red para arrancar ni para leer el padre.
- El **abuelo actualizado** se distribuye por LAN desde la PC de administración (el mismo canal de la
  caché de juegos), en ventana de mantenimiento, con checksum y verificación; cada PC materializa el
  **padre local**.
- **No recomendado: padre compartido por iSCSI.** Agrega dependencia de red, latencia y un punto
  único de falla; si la PC admin o el switch caen, ninguna PC puede arrancar. La copia local es más
  robusta y predecible.
- La distribución puede ser por copia controlada, multicast o una herramienta de despliegue; la
  decisión de mecanismo queda para el piloto.

#### Arranque VHD nativo

- Requiere Windows **Pro o Enterprise**; **Home no soporta** el arranque VHD nativo.
- El agente configura el arranque del hijo (BCD) y reinicia la PC en el momento del check-in.
- El panel debe mostrar el estado "preparando PC" durante los **30-60 s** de arranque. Si el hijo no
  arranca, el agente descarta el hijo, reintenta una vez y, si falla, marca mantenimiento.
- El padre no se toca: el arranque siempre es desde el hijo.

#### Tamaños, sellado y responsabilidades

- **Disco:** 1 TB por PC. Padres: Windows ~100-150 GB + juegos ~750-800 GB. Hijos y margen:
  el resto (~100-150 GB), con 10 % libre como objetivo. Se monitorea el crecimiento de los hijos.
- **Sellado:** el abuelo y el padre se marcan read-only, se calcula checksum y se registra la
  versión antes de publicarlos.
- **BCD/creación del hijo:** lo hacen el agente y el servicio de control; el jugador no tiene
  permisos. El panel solo muestra estado y envía comandos.
- **SSD/TRIM:** verificar que el almacenamiento y el hipervisor/arranque nativo mantengan TRIM y
  rendimiento aceptable; es parte del piloto.

#### Flujo de actualización: abuelo -> padre -> hijos

1. Se prepara y actualiza el **abuelo** en la PC de administración (Windows Update, launchers,
   agente, drivers).
2. Se valida en una PC de prueba: arranque, juegos, anti-cheat, TRIM, tiempo de boot.
3. Se sella como `abuelo-vN` con checksum y se registra en `pc_abuelo`.
4. Se distribuye a las 12 PCs por LAN en ventana de mantenimiento, **sin hijos activos**, y cada PC
   materializa `padre-vN`.
5. Las sesiones nuevas crean hijos desde `padre-vN`.
6. Si falla, se vuelve a `abuelo-vN-1`, se materializa el padre anterior y se crean hijos desde él.

#### Piloto 1 PC

El piloto VHDX corre sobre la PC spare con Windows 10 Pro (ver §9.1), después de validar el agente.
Valida lo que no se puede garantizar en papel:

- **Anti-cheat y clientes:** Steam, Epic y Riot (y los juegos reales del local) sobre VHDX; login,
  actualizaciones y persistencia dentro del hijo.
- **Rendimiento y TRIM:** velocidad de lectura/escritura, crecimiento del hijo y TRIM en SSD.
- **Tiempo de arranque:** medir los 30-60 s reales y el impacto en el check-in.
- **Hijo efímero:** crear, usar y descartar; verificar que el padre no cambió.
- **Distribución:** copiar un padre actualizado por LAN y verificar checksum.
- **Rollback:** volver a la versión anterior y crear un hijo nuevo desde ella.
- **Cierre:** lock, descarte del hijo, reboot y disponibilidad para la próxima sesión.

### 5.3 Alternativas (se conservan como referencia)

**UWF:**

- Es la alternativa **nativa y gratuita** de Windows, pero exige **Enterprise/Education/IoT**.
- Se administra con `uwfmgr` (filtro, volúmenes, exclusiones, servicing).
- Restaura al reiniciar y necesita espacio libre para el overlay.
- En F18 **no se ejecuta ningún comando**; solo se documenta.

**Deep Freeze (Faronics):**

- Standard cubre hasta **5 PCs**; para **12** hace falta **Enterprise**.
- Enterprise usa **Console + `DFC.EXE`**, funciona en **LAN** y **no requiere Active Directory**.
- Licencia **por PC**, con activación.
- La restauración ocurre **solo al reiniciar**; no hay "restore" en caliente.
- Permite **freeze/thaw por unidad**.
- Requiere **Fast Startup desactivado**, exclusiones de antivirus y **10 % de disco libre**.
- El torrent/copia pirata que circula **no se usa**: sería una violación de licencia y un riesgo de
  seguridad. Solo se consideraría una compra legítima, y **no es la decisión actual**.

### 5.4 Por qué se rechaza la limpieza de archivos

Borrar temporales, historial o perfiles **no** devuelve el SO a un estado conocido: quedan cambios
en registro, servicios, controladores, malware persistente y configuraciones. No cumple el objetivo
de "PC limpia al terminar". No se usa como proveedor de restauración.

### 5.5 Layout de disco por PC (1 TB)

| Elemento | Tamaño | Rol | Contenido |
|---|---|---|---|
| Padre Windows | **100-150 GB** | Read-only, versionado | Windows, launchers, agente, configuración. |
| Padre juegos | **~750-800 GB** | Read-only, versionado | Juegos, contenido pesado, caché local. |
| Hijos VHDX + margen | **~100-150 GB** | Efímeros | Cambios de la sesión; se descartan al cerrar. |

- Cada padre tiene su hijo; el espacio libre debe cubrir el crecimiento de ambos.
- Dejar **10 % libre** como margen operativo; monitorear el crecimiento de los hijos.
- El agente y los logs persistentes viven fuera del hijo (o en una carpeta excluida) para
  sobrevivir al descarte.
- Windows Update y actualizaciones de launchers se aplican al **abuelo golden** y se materializan en
  el padre local en ventana de mantenimiento, no dentro de una sesión de jugador.

### 5.6 Recomendación

1. **VHDX differencing con dos padres** (Windows + juegos) es la opción elegida.
2. **UWF** queda como alternativa si se licencia Windows Enterprise/Education y se prefiere una
   solución nativa más simple.
3. **Deep Freeze Enterprise** queda como alternativa llave en mano si hay presupuesto y se prefiere
   no operar imágenes.
4. **Limpieza de archivos:** descartada.
5. **Padre compartido por iSCSI:** no recomendado.

La decisión ejecutiva ya está tomada. Los detalles abiertos (dos vs un padre, edición de Windows,
timing, piloto, Epic y tolerancia de extensión) están en §11.

## 6. Las 12 PCs: checklist de compra

### PC del piloto (spare)

- [ ] **Windows 10 Pro** (native VHD boot OK; UWF no disponible en esta edición).
- [ ] Derechos de administrador; misma LAN/router que el servidor admin.
- [ ] **Sin Node:** el agente es un binario Go único.
- [ ] IP/hostname del spare y IP LAN del admin; regla de firewall en el admin para el puerto `3100` (el agente conecta outbound).
- [ ] Cuenta local de jugador/auto-login (recomendado; ver §11).

### Por PC (12)

- [ ] **Windows 11 Pro o Enterprise** recomendado; **Home no soporta** arranque VHD nativo. El piloto
      puede quedarse en Windows 10 Pro; las 12 se compran con Pro/Enterprise. Enterprise solo si se
      quiere UWF como alternativa o se necesitan funciones adicionales.
- [ ] **1 TB** de almacenamiento NVMe; verificar TRIM y rendimiento para VHDX.
- [ ] Espacio para **dos padres**: Windows 100-150 GB + juegos ~750-800 GB, más hijos y 10 % libre.
- [ ] **LAN cableada Gigabit** (sin Wi-Fi para juego).
- [ ] Cuenta de administrador local documentada; cuenta de jugador sin privilegios.
- [ ] **Contraseña de BIOS/UEFI** y arranque desde USB deshabilitado.
- [ ] **10 % de disco libre** garantizado para hijos y operación.
- [ ] **UPS** para la PC y para el equipamiento de red.
- [ ] Puertos de **switch** suficientes (12 PCs + admin + caché + uplink).
- [ ] **IP fija o reserva DHCP** + hostname (`NAC-PC-A1` ...).
- [ ] Monitor, teclado, mouse y audio.
- [ ] Licencia de Windows y de los launchers/juegos según corresponda.

### PC de administración

- [ ] Un equipo dedicado (no una PC gaming) para panel, servicio de control, SQLite y distribución.
- [ ] **LAN cableada** y, si se quiere Internet para el sitio, salida propia.
- [ ] **UPS** y backup de la base.
- [ ] Espacio de disco para **abuelos golden versionados** y para la caché de juegos (ver §7).
- [ ] Acceso físico restringido.
- [ ] Reloj sincronizado (NTP) para timers y auditoría.

## 7. Caché de juegos y distribución abuelo -> padre

En el modelo VHDX, la LAN cumple dos funciones: actualizar juegos y **distribuir el abuelo
actualizado** para que cada PC materialice su **padre local**.

- La **PC de administración** (o un mini servidor) guarda los **abuelos golden versionados** y la
  caché de juegos.
- **Distribución del abuelo -> padre:** en ventana de mantenimiento, sin hijos activos, se copia el
  abuelo actualizado a cada PC, se verifica el checksum y se materializa `padre-vN` local. Las
  sesiones nuevas crean hijos desde ese padre.
- **Steam:** usar una caché de contenido (por ejemplo, `steamcmd` + content cache o una solución
  tipo LanCache) y configurar los clientes para apuntar a ella.
- **Epic:** no ofrece una caché oficial equivalente; se evalúa copiar la biblioteca desde un disco
  local, actualizar el padre de juegos o dejar que cada PC descargue en una ventana de
  mantenimiento con salida temporal a Internet. Queda como decisión abierta.
- Las PCs **no** tienen salida a Internet; el agente entra en **modo mantenimiento**, actualiza el
  padre o descarga desde la caché, verifica y vuelve a dejar la PC lista.
- La caché y los VHDX **no** viven en la base web ni en SQLite; son archivos. Se dimensionan según
  los juegos activos y se limpian por política de retención.
- El panel puede mostrar el estado de la distribución/caché en una fase posterior; no en F18.

## 8. Seguridad

- **LAN aislada:** las PCs gaming no tienen ruta a Internet; solo al panel, al switch y a la caché.
- **Sin exposición del panel:** el servicio de control no se publica por el túnel del sitio. El
  túnel de Cloudflare es solo para la web pública.
- **Padres read-only:** sellados, con checksum y versión; ningún jugador puede escribir en ellos.
- **Hijos efímeros:** no se reutilizan entre sesiones ni entre jugadores; se descartan al cerrar.
- **Distribución íntegra:** checksum del abuelo/padre antes de publicarlo y después de copiarlo a cada PC.
- **Tokens por PC:** hash en la base, rotación y revocación; nunca se comparten entre PCs.
- **TLS interno** recomendado, con certificado fijado por huella; si no, al menos LAN física
  controlada.
- **BIOS/UEFI:** contraseña, boot order fijo, USB boot deshabilitado, arranque solo desde el disco
  interno.
- **Cuenta de jugador** sin privilegios; el agente corre como servicio y no puede detenerse desde
  la sesión del jugador.
- **PC admin endurecida:** backups, actualizaciones, acceso físico restringido y sin software
  pirata.
- **Auditoría:** cada sesión, comando, actualización y falla queda en `pc_events`.
- **Sin secretos en el repo:** tokens, licencias y contraseñas van en configuración local, nunca en
  Git.

## 9. Piloto y fases

| Fase | Entregable | Criterio de salida |
|---|---|---|
| **F18.1 - Documento** | Este diseño + registro en el índice. | El documento cubre arquitectura, protocolo, VHDX elegido, piloto, alternativas y compra. |
| **F18.2 - Esqueleto del panel** | Pantalla PCs + `GET /api/pcs` de solo lectura. | Build/lint/tests verdes; controles deshabilitados con la nota "Requiere agente en la PC". |
| **F18.3 / F19 - Piloto agente (IMPLEMENTADO — falta verificar en DarioPC)** | Agente Go single binary en la PC spare (Windows 10 Pro), tray con auto-start, conexión outbound al admin LAN:3100. | Heartbeat/status, overlay lock/unlock, avisos 15/5 y reboot implementados; verificación pendiente en DarioPC. |
| **F18.3b - Piloto VHDX** | Abuelo/padre/hijo en la spare, después de validar el agente. | Anti-cheat (Steam/Epic/Riot), TRIM, boot 30-60 s, hijo borrado/recreado, distribución y rollback. |
| **F18.4 - 12 PCs** | Abuelo golden + padre local en las 12, agente instalado y operación. | Las 12 reportan heartbeat; una sesión por PC funciona; fallas de red se recuperan. |
| **F18.5 - Distribución y caché** | Distribución abuelo -> padre + caché de juegos por LAN. | Dos PCs actualizan sin salir a Internet; `abuelo-vN` se distribuye y el padre local se hereda. |

F18.2 (panel) y F19 (agente piloto) están implementados; falta la prueba en la PC DarioPC. Después,
el próximo paso es **F18.3b (piloto VHDX)**. En F19 los avisos 15/5 los dispara el operador y
todavía no hay temporizador de reserva. Ver [`agent/README.md`](../../agent/README.md).

### 9.1 Piloto 1 PC: plan operativo

**PC del piloto**

- Spare desktop con **Windows 10 Pro**, derechos de administrador.
- Native VHD boot: OK. UWF: no disponible en esta edición. VHDX: elegido.
- **No Node:** el agente es un **binario Go único**.
- Misma LAN/router que la PC de administración.

**Agente**

- **Go single binary**, sin runtime.
- Primer formato: **tray app con auto-start** para mostrar overlay/avisos en la sesión del jugador.
  En producción se evalúa servicio.
- Conexión **outbound** al servicio de control en la LAN, puerto **3100**, token por agente, regla de
  entrada en el firewall del admin. El admin no se expone a Internet.

**Funciones del piloto (sin VHDX primero)**

1. heartbeat/status
2. overlay lock/unlock
3. avisos 15/5
4. reboot

El VHDX (abuelo/padre/hijo) se suma después de validar el agente. En F19 estas funciones están
**implementadas y cubiertas por build/tests** (más `ping`), con la prueba en `DarioPC` pendiente; los
avisos 15/5 se disparan **desde el panel** en esta fase, sin temporizador de reserva.

**Entradas abiertas del piloto**

- Cuenta local de jugador/auto-login (recomendado).
- IP/hostname de la spare y IP LAN del admin (**resuelto:** `DarioPC` 192.168.1.8, admin
  192.168.1.6:3100).
- Tray vs servicio (**tray con auto-start implementado**; servicio en producción).
- Dos padres vs uno (decisión abierta, §11).

**Criterio de salida del piloto de agente (a verificar en DarioPC):** heartbeat estable, lock/unlock
desde el panel, avisos 15/5 visibles en la sesión del jugador y reboot confirmado, sin comandos VHDX
todavía. El comportamiento está implementado y cubierto por build/tests; la verificación física en la
PC sigue pendiente.

## 10. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Tiempo de arranque del hijo (30-60 s) | Demora en el check-in | Medirlo en el piloto; mostrarlo en el panel; ajustar la operación del mostrador. |
| Anti-cheat/launchers no toleran VHDX | Juegos que no arrancan o se corrompen | Piloto con Steam/Epic/Riot y los juegos reales; rollback al abuelo/padre anterior. |
| Abuelo/padre corrupto o actualización fallida | PCs que no arrancan | Imágenes selladas, versionadas y con checksum; mantener `abuelo-vN-1`/`padre-vN-1`; rollback probado. |
| Hijo que crece demasiado | Disco lleno en sesión | Monitorear espacio libre; alertas; política de tamaño máximo. |
| Distribución del abuelo/padre por LAN | Ventana larga o copia incompleta | Hacerlo sin hijos activos; checksum; ventana de mantenimiento; mecanismo a definir en el piloto. |
| Rendimiento/TRIM en SSD | Lentitud o desgaste | Verificar TRIM y rendimiento en el piloto; dimensionar almacenamiento. |
| Windows Home comprado por error | No soporta arranque VHD nativo | Checklist de compra: exigir Pro o Enterprise. |
| Corte de energía | Hijo sucio o sesión colgada | UPS; el hijo se descarta al reiniciar; el agente reconcilia al arrancar. |
| Panel o red caídos | No se puede iniciar/cerrar sesión desde el mostrador | Timer local del agente; el cierre descarta el hijo; procedimiento manual de contingencia. |
| PC admin como punto único | No hay panel, distribución ni caché | Backup, UPS, equipo de repuesto y runbook. |
| Soporte y mantenimiento | Dependencia de una persona | Documentar runbook, versiones de abuelo/padre y repuestos. |
| Software pirata | Riesgo legal y de seguridad | Solo licencias legítimas; el torrent de Deep Freeze sigue rechazado. |

## 11. Decisiones abiertas

**Resuelto:** restauración por **VHDX differencing**; **no** hay bloqueo por licencia de Deep
Freeze ni compra de software de restauración.

**Resuelto (F19):** red del piloto — admin en `192.168.1.6:3100`, piloto `DarioPC` en `192.168.1.8`;
**tray con auto-start implementado** (el servicio Windows queda para producción).

**Pendiente posterior:** el contenido de los VHDX (Windows/juegos, tamaños) se define más adelante;
no bloquea el piloto del agente.

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| 1 | **Dos padres vs uno** | Dos padres (Windows + juegos) / un padre único | Dos padres: actualizaciones más chicas y rollback independiente. |
| 2 | **Windows Pro vs Enterprise** | Pro / Enterprise | Pro alcanza para VHD nativo; Enterprise solo si se quiere UWF como alternativa o funciones extra. |
| 3 | **Compra y alcance del piloto** | PC spare para piloto / 2 PCs / 12 PCs / sin fecha | Usar la spare con Windows 10 Pro para el piloto de agente; comprar las 12 después de validarlo. |
| 4 | **Caché de Epic** | Copia local / actualizar padre de juegos / descarga temporal / no cachear | Decidir en F18.5 con el volumen real de juegos. |
| 5 | **Tolerancia de extensión** | Sin gracia / 5-10 min | Definir política con el mostrador antes del piloto. |
| 6 | **Piloto: cuenta de jugador** | Cuenta local / auto-login / cuenta de dominio | Cuenta local con auto-login (recomendado) para que el overlay/avisos aparezcan en la sesión correcta. |
| 7 | **Piloto: red** | IP fija / DHCP reservado | **Resuelto:** admin 192.168.1.6:3100, `DarioPC` 192.168.1.8; regla de firewall TCP 3100. |
| 8 | **Piloto: tray vs servicio** | Tray app / servicio Windows | **Resuelto:** tray con auto-start implementado; servicio en producción. |

## Referencias

- [Plan por fases](../plan-phases.md).
- [Admin local (F17)](../../admin/README.md).
- [Agente piloto F19](../../agent/README.md).
- [Runbook de self-hosting de la PC](../ops/pc-hosting.md).
- [Backend de reservas](reservations-backend.md).