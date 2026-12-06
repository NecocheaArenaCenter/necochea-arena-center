---
last_updated: 2026-12-06
status: active
description: Diseño del entorno de control de las 12 PCs gaming: agente por PC, protocolo LAN, sesiones y avisos, restauración, checklist de compra y caché de juegos.
tags: [design, pcs, agente, lan, sesiones, deep-freeze, uwf, vhdx, cache]
version: 1.0
---

# Control de las 12 PCs - Diseño del entorno (F18)

> **Estado:** documento de diseño + esqueleto de panel. **No** hay agente instalado, **no** hay PCs
> compradas y **no** se modificó ningún equipo. Esta fase deja el entorno preparado para cuando
> llegue el hardware; la compra, el piloto y el despliegue son fases posteriores.

## 1. Objetivo y alcance

### Objetivo

Dejar preparado el entorno operativo de las **12 PCs gaming** de NAC antes de comprarlas:

- Un **panel de administración** que muestre el estado de cada PC, la sesión actual y las próximas
  reservas, con los controles futuros ya diseñados pero deshabilitados.
- Un **diseño de agente por PC** (servicio Windows) y de su protocolo con el panel, para que la
  instalación posterior sea ejecutar lo ya definido y no improvisar.
- Una **decisión documentada** sobre cómo restaurar cada PC al finalizar la sesión, con opciones
  legítimas y sus requisitos de licencia/edición.
- Un **checklist de compra** y un plan por fases (piloto de 1 PC -> 12 -> caché).

### Principios

1. **Las PCs gaming no salen a Internet.** Viven en una LAN aislada; solo el panel y la caché
   hablan con ellas.
2. **El inicio de sesión es manual y lo hace un administrador** en el mostrador. No hay
   autoservicio ni inicio desde la PC del jugador.
3. **Los avisos de 15 y 5 minutos se muestran en la PC**, no en el panel. El jugador ve el aviso;
   el administrador ve el estado.
4. **Solo opciones legítimas de restauración.** Nada de torrents, cracks ni copias piratas de
   Deep Freeze. Si se usa software pago, se compra licencia.
5. **Nada de la web pública se mezcla con el control de hardware.** MercadoPago, Turso y el correo
   quedan fuera de esta fase y de este diseño.

### Dentro de F18

- `docs/design/pc-control.md` (este documento).
- Esqueleto del panel: pantalla **PCs** con 12 boxes agrupados A/B, estado, sesión actual, próximas
  reservas, estado del agente y controles **deshabilitados**.
- API de **solo lectura** `GET /api/pcs` en el admin local.
- Nota en README: entorno preparado, agentes pendientes de las PCs.

### Fuera de F18 (explícito)

- Ejecutables de agente, instaladores, llamadas a `DFC.EXE`, `uwfmgr` o scripts de hardware.
- Cambios de BIOS, particiones, Deep Freeze, UWF, VHDX o cualquier modificación de Windows.
- Comandos de escritura del panel hacia las PCs (lock/unlock, reboot, thaw/freeze, etc.).
- MercadoPago, Turso, correo o despliegue en Vercel.
- Compra o instalación del hardware.

## 2. Arquitectura

```text
                         LAN aislada (sin Internet para las PCs)
 ┌──────────────────────────┐         ┌───────────────────────────────┐
 │  PC de administración    │  HTTPS  │  PC gaming A1 ... B6 (12)     │
 │  - Panel admin (React)   │◀───────▶│  - Agente NAC (servicio Win)  │
 │  - Servicio de control   │  token  │  - Timer y avisos locales     │
 │  - SQLite (estado/audit) │         │  - Restore provider           │
 │  - Agenda de reservas    │         │                               │
 │  - Caché de juegos       │         │                               │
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
| **Servicio de control** | PC de administración | Dueño de sesiones, comandos, heartbeats y auditoría. Expone la API LAN a los agentes y la API de lectura al panel. |
| **Agente NAC** | Cada PC gaming | Servicio Windows; recibe comandos, ejecuta lock/unlock/reboot, corre el timer, muestra avisos y reporta estado. |
| **Base de estado** | PC de administración (SQLite) | Sesiones, comandos, heartbeats, eventos y vínculo con la reserva. **No** guarda binarios de juegos. |
| **Agenda de reservas** | Base existente | Fuente de la reserva que origina una sesión. El panel la lee; no se duplica. |
| **Caché de juegos** | PC de administración o mini servidor | Contenido de Steam/Epic para que las PCs actualicen por LAN. |

### Reglas de red

- El **servicio de control** escucha solo en la LAN (interfaz privada + firewall). Nunca se publica
  por el túnel del sitio ni por Internet.
- El **agente inicia la conexión saliente** hacia el servicio (WebSocket/HTTPS). Así no hay puertos
  abiertos en las PCs y el panel puede estar detrás del firewall de la PC admin.
- Las PCs gaming **no tienen gateway a Internet**; solo ruta a la PC admin, al switch y a la caché.
- La PC admin sí puede tener Internet para actualizaciones y para el sitio público; esa salida no se
  comparte con las PCs.
- Hostnames fijos: `NAC-PC-A1` ... `NAC-PC-A6`, `NAC-PC-B1` ... `NAC-PC-B6`; IP por DHCP reservado o
  estática.

### Modelo de datos propuesto (solo diseño; no se migra en F18)

| Tabla | Campos mínimos | Uso |
|---|---|---|
| `pc_agents` | `pc_id`, `token_hash`, `version`, `last_seen_at`, `status`, `frozen_state` | Registro y autenticación de cada agente. |
| `pc_sessions` | `id`, `pc_id`, `reservation_id?`, `started_at`, `ends_at`, `status`, `ended_at`, `ended_reason` | Sesión activa o histórica. |
| `pc_commands` | `id`, `pc_id`, `type`, `payload`, `status`, `issued_at`, `acked_at`, `error`, `idempotency_key` | Cola de comandos con acuse. |
| `pc_events` | `id`, `pc_id`, `type`, `actor`, `message`, `created_at` | Auditoría de sesiones, comandos y fallas. |

`reservation_id` es opcional: una sesión puede nacer de una reserva o de una sesión manual del
administrador. El estado de la reserva (F17) no se reescribe desde el control de PCs.

## 3. Protocolo del agente y comandos

### Transporte y autenticación

- **Transporte:** HTTPS sobre LAN (certificado interno o certificado autofirmado fijado por huella)
  o WebSocket seguro. Si la LAN es completamente aislada se puede aceptar HTTP, pero el diseño
  recomienda TLS desde el piloto.
- **Autenticación:** token único por PC (`Authorization: Bearer <token>`). El servicio guarda solo
  el **hash** del token. Se rota desde el panel y se revoca si la PC se reemplaza.
- **Identidad:** el agente se identifica con `pc_id` (`A1` ... `B6`). El servicio rechaza un token de
  A1 usado por otra PC.
- **Sin acceso del jugador:** el agente corre como servicio (`LocalSystem`), no como la cuenta del
  jugador; la cuenta de juego no puede detenerlo ni editar su configuración.

### Envoltorio de comando

```json
{
  "command_id": "cmd_01H...",
  "pc_id": "A1",
  "type": "session_start",
  "issued_at": "2026-12-06T18:00:00-03:00",
  "idempotency_key": "A1:session:2026-12-06T18:00",
  "payload": { "session_id": "ses_01H...", "ends_at": "2026-12-06T20:00:00-03:00" }
}
```

Acuse del agente:

```json
{
  "command_id": "cmd_01H...",
  "status": "acked",
  "at": "2026-12-06T18:00:02-03:00",
  "detail": "Sesión iniciada; timer local activo."
}
```

### Comandos

| Comando | Dirección | Efecto | Idempotencia |
|---|---|---|---|
| `heartbeat` | agente -> servicio | Estado cada 15 s: sesión, timer, congelado, versión, uptime. | No aplica; es telemetría. |
| `status` | servicio -> agente | Pide estado completo (diagnóstico). | `command_id` único. |
| `session_start` | servicio -> agente | Desbloquea la PC, inicia timer y registra la sesión. | Por `session_id`; repetir no reinicia el timer. |
| `session_end` | servicio -> agente | Cierra la sesión, bloquea y dispara el fin de sesión (reboot/restore). | Por `session_id`; repetir devuelve el mismo resultado. |
| `warning` | servicio -> agente | Muestra aviso en la PC (15/5 min o mensaje manual). | Por `warning_id`; no se duplica. |
| `lock` / `unlock` | servicio -> agente | Bloquea o desbloquea la estación. | Estado final idempotente. |
| `reboot` | servicio -> agente | Reinicia la PC (con aviso y cuenta atrás). | Si ya se reinició, el agente reporta `already_done`. |
| `thaw` / `freeze` | servicio -> agente | Descongela o vuelve a congelar el volumen protegido. | Estado final idempotente. |
| `update` | servicio -> agente | Entra en modo mantenimiento, descongela, aplica actualizaciones y vuelve a congelar. | Por `maintenance_id`. |
| `maintenance` | servicio -> agente | Bloquea la PC para servicio técnico y la marca fuera de uso. | Por `maintenance_id`. |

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
| Panel/servicio caído | El agente mantiene su **timer local** y sus avisos; al reconectar reconcilia el estado. |
| Corte de energía | Al volver, el agente arranca solo (servicio automático), reporta y, si la restauración es por reboot, la PC vuelve limpia. |
| Comando duplicado | `idempotency_key` + historial reciente en el agente; se re-acusa sin repetir el efecto. |
| Reloj desviado | NTP en la LAN; el agente usa un timer monotónico para la duración y la hora absoluta solo como referencia. |
| Token revocado | El agente recibe `401`, deja de reintentar y queda visible como no autorizado hasta reinstalar token. |

## 4. Sesiones y timers

### Inicio manual (check-in)

1. El jugador llega al mostrador y el administrador verifica la reserva (o crea una sesión manual).
2. El administrador presiona **Iniciar sesión** en el panel (cuando el agente exista).
3. El servicio envía `session_start` con `ends_at` calculado desde la reserva o desde la duración
   elegida.
4. El agente desbloquea la estación, inicia el timer y confirma.
5. La PC queda en estado **En uso** y la sesión se vincula a la reserva si existe.

No hay inicio desde la PC del jugador ni autoservicio. Si el panel está caído, el administrador no
puede iniciar una sesión nueva hasta recuperarlo (decisión operativa deliberada).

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
4. Cierre de sesión de Windows y **reboot**.
5. **Restauración** del volumen protegido (UWF, Deep Freeze o VHDX, según la decisión del §5).
6. La PC vuelve a estado **Libre** y el agente reporta el resultado.

### Extensión

- El administrador puede extender antes del vencimiento; el servicio envía el nuevo `ends_at` y el
  agente reprograma el timer sin reiniciar la sesión.
- Si la extensión se autoriza después del vencimiento, se trata como una sesión nueva o se define
  una tolerancia corta (decisión abierta).

### Fallback local

- El agente persiste `ends_at` y el estado de la sesión en disco.
- Si el panel no está disponible, el agente **igual** avisa y bloquea al vencer (configurable:
  bloquear o dar gracia). Al reconectar, informa lo ocurrido y el panel reconcilia.
- Si la PC se reinicia durante la sesión, el agente detecta la sesión abierta y decide: reanudar
  timer o cerrar por reinicio inesperado. La política recomendada es **cerrar por reinicio** y
  registrar el evento.

## 5. Proveedor de restauración: matriz de decisión

La pregunta es cómo dejar la PC limpia al final de cada sesión. Se evaluaron cuatro opciones; solo
las tres primeras son viables.

| Criterio | **UWF** (Unified Write Filter) | **Deep Freeze Enterprise** | **VHDX con differencing** | **Limpieza de archivos** |
|---|---|---|---|---|
| Qué es | Filtro nativo de Windows que redirige escrituras a un overlay y las descarta al reiniciar. | Producto de Faronics que congela el disco y restaura al reiniciar. | Arranque desde un disco diferencial; el padre queda inmutable y el hijo se descarta. | Scripts que borran carpetas, historial y archivos temporales. |
| Edición / licencia | Windows **Enterprise, Education o IoT** (Pro **no** lo incluye). | Licencia **por PC**; **Enterprise** para 12 (Standard llega a 5). | Licencia de Windows correspondiente + diseño propio. | Sin licencia adicional. |
| Costo | Incluido en la edición; hay que pagar/actualizar la licencia de Windows. | Pago (presupuesto por definir). | Costo de ingeniería y operación. | Bajo. |
| Complejidad | **Baja**: nativo, comandos `uwfmgr`. | **Baja/media**: consola + `DFC.EXE`, pero es un producto externo. | **Media/alta**: imágenes, BCD, mantenimiento. | Baja. |
| Restauración | Al reiniciar. | **Solo al reiniciar** (no en caliente). | Al reiniciar desde el hijo limpio. | No restaura el SO. |
| Granularidad | Por volumen. | Por unidad (freeze/thaw). | Por imagen/diferencia. | Por carpeta/archivo. |
| Servicing / updates | Deshabilitar el filtro o usar modo servicing y reiniciar. | Thaw del volumen, actualizar, freeze. | Actualizar el padre en ventana de mantenimiento. | No aplica. |
| Requisitos operativos | Espacio libre para overlay; Fast Startup off. | Fast Startup off, exclusiones de antivirus, **10 % libre**, activación. | Automatización de imágenes y pruebas. | Ninguno. |
| Veredicto | **Recomendada si se puede licenciar Windows Enterprise/Education.** | **Recomendada si se prioriza llave en mano y hay presupuesto.** | **Solo con expertise propio.** | **Rechazada**: no es equivalente. |

### Por qué se rechaza la limpieza de archivos

Borrar temporales, historial o perfiles **no** devuelve el SO a un estado conocido: quedan cambios
en registro, servicios, controladores, malware persistente y configuraciones. No cumple el objetivo
de "PC limpia al terminar". No se usa como proveedor de restauración.

### Hechos verificados que condicionan la decisión

**Deep Freeze (Faronics):**

- Standard cubre hasta **5 PCs**; para **12** hace falta **Enterprise**.
- Enterprise usa **Console + `DFC.EXE`**, funciona en **LAN** y **no requiere Active Directory**.
- Licencia **por PC**, con activación.
- La restauración ocurre **solo al reiniciar**; no hay "restore" en caliente.
- Permite **freeze/thaw por unidad**.
- Requiere **Fast Startup desactivado**, exclusiones de antivirus y **10 % de disco libre**.
- El torrent/copia pirata que circula **no se usa**: sería una violación de licencia y un riesgo de
  seguridad. Solo se considera una compra legítima.

**UWF:**

- Es la alternativa **nativa y gratuita** de Windows, pero exige **Enterprise/Education/IoT**.
- Se administra con `uwfmgr` (filtro, volúmenes, exclusiones, servicing).
- También restaura al reiniciar y necesita espacio libre para el overlay.
- En F18 **no se ejecuta ningún comando**; solo se documenta.

**VHDX con differencing:**

- Es la opción de **construcción propia**: un VHDX padre inmutable y un hijo que se descarta.
- Da mucho control, pero exige automatizar imágenes, arranque y actualizaciones.
- No se recomienda para el primer despliegue salvo que haya una persona dedicada a infraestructura.

### Layout de disco por PC (1 TB)

| Volumen | Tamaño | Protección | Contenido |
|---|---|---|---|
| `C:` | **100-150 GB** | **Protegido** (UWF/Deep Freeze) | Windows, launchers, agente, configuración. |
| `D:` | Resto (~850-900 GB) | **No protegido** por defecto; evaluar freeze con thaw para updates | Juegos, caché local, datos de juego. |

- El SO y el agente viven en `C:`; los juegos en `D:` para no consumir el volumen protegido.
- Si se congela `D:`, las actualizaciones de juegos requieren **thaw** y volver a congelar. Si no se
  congela, un jugador podría modificar archivos de juego; la caché y la verificación de archivos de
  Steam/Epic son la mitigación.
- **10 % libre** como mínimo en los volúmenes protegidos (requisito de Deep Freeze y buena práctica
  para UWF).
- **Data Igloo / ThawSpace** (Deep Freeze) o una carpeta excluida (UWF) solo si hace falta persistir
  datos entre reinicios (por ejemplo, configuración del agente o logs). No se usa para datos de
  jugadores.
- Windows Update y actualizaciones de launchers se hacen en **ventana de mantenimiento**:
  descongelar, actualizar, reiniciar, congelar.

### Recomendación

1. Si se puede comprar/licenciar **Windows 11 Enterprise o Education** para las 12 PCs: **UWF**,
   por costo cero adicional y soporte nativo.
2. Si se prefiere **llave en mano** y hay presupuesto: **Deep Freeze Enterprise** (12 licencias).
3. **VHDX** queda como plan B de ingeniería, no como primera opción.
4. **Limpieza de archivos**: descartada.

La decisión final está en §11.

## 6. Las 12 PCs: checklist de compra

### Por PC

- [ ] **Windows 11 Pro vs. Enterprise/Education** decidido (depende del proveedor de restauración).
- [ ] **1 TB** de almacenamiento (NVMe recomendado).
- [ ] Particiones definidas: `C:` 100-150 GB + `D:` resto.
- [ ] **LAN cableada Gigabit** (sin Wi-Fi para juego).
- [ ] Cuenta de administrador local documentada; cuenta de jugador sin privilegios.
- [ ] **Contraseña de BIOS/UEFI** y arranque desde USB deshabilitado.
- [ ] **10 % de disco libre** garantizado.
- [ ] **UPS** para la PC y para el equipamiento de red.
- [ ] Puertos de **switch** suficientes (12 PCs + admin + caché + uplink).
- [ ] **IP fija o reserva DHCP** + hostname (`NAC-PC-A1` ...).
- [ ] Monitor, teclado, mouse y audio.
- [ ] Licencia de Windows y de los launchers/juegos según corresponda.

### PC de administración

- [ ] Un equipo dedicado (no una PC gaming) para panel, servicio de control, SQLite y caché.
- [ ] **LAN cableada** y, si se quiere Internet para el sitio, salida propia.
- [ ] **UPS** y backup de la base.
- [ ] Espacio de disco para la caché de juegos (a definir; ver §7).
- [ ] Acceso físico restringido.
- [ ] Reloj sincronizado (NTP) para timers y auditoría.

## 7. Caché de juegos (nivel diseño)

Objetivo: que las 12 PCs actualicen Steam/Epic **desde la LAN**, sin salir a Internet.

- La **PC de administración** (o un mini servidor) actúa como caché.
- **Steam:** usar una caché de contenido (por ejemplo, `steamcmd` + content cache o una solución
  tipo LanCache) y configurar los clientes para apuntar a ella.
- **Epic:** no ofrece una caché oficial equivalente; se evalúa copiar la biblioteca desde un disco
  local o dejar que cada PC descargue en una ventana de mantenimiento con salida temporal a
  Internet. Esto queda como decisión abierta.
- Las PCs **no** tienen salida a Internet; el agente entra en modo `update`/`thaw`, descarga desde
  la caché, verifica archivos y vuelve a congelar.
- La caché **no** vive en la base web ni en SQLite; son archivos. Se dimensiona según los juegos
  activos y se limpia por política de retención.
- El panel puede mostrar el estado de la caché en una fase posterior; no en F18.

## 8. Seguridad

- **LAN aislada:** las PCs gaming no tienen ruta a Internet; solo al panel, al switch y a la caché.
- **Sin exposición del panel:** el servicio de control no se publica por el túnel del sitio. El
  túnel de Cloudflare es solo para la web pública.
- **Tokens por PC:** hash en la base, rotación y revocación; nunca se comparten entre PCs.
- **TLS interno** recomendado, con certificado fijado por huella; si no, al menos LAN física
  controlada.
- **BIOS/UEFI:** contraseña, boot order fijo, USB boot deshabilitado, arranque solo desde el disco
  interno.
- **Cuenta de jugador** sin privilegios; el agente corre como servicio y no puede detenerse desde
  la sesión del jugador.
- **PC admin endurecida:** backups, actualizaciones, acceso físico restringido y sin software
  pirata.
- **Auditoría:** cada sesión, comando y falla queda en `pc_events`.
- **Sin secretos en el repo:** tokens, licencias y contraseñas van en configuración local, nunca en
  Git.

## 9. Fases

| Fase | Entregable | Criterio de salida |
|---|---|---|
| **F18.1 - Documento** | Este diseño + registro en el índice. | El documento cubre arquitectura, protocolo, restauración y compra. |
| **F18.2 - Esqueleto del panel** | Pantalla PCs + `GET /api/pcs` de solo lectura. | Build/lint/tests verdes; controles deshabilitados con la nota "Requiere agente en la PC". |
| **F18.3 - Piloto 1 PC** | Agente real en **una** PC, restore provider elegido, sesión completa. | Check-in -> timer -> avisos 15/5 -> fin -> lock -> reboot -> restore verificado. |
| **F18.4 - 12 PCs** | Despliegue del agente y del restore provider en las 12. | Las 12 reportan heartbeat; una sesión por PC funciona; fallas de red se recuperan. |
| **F18.5 - Caché** | Caché de juegos en la LAN. | Dos PCs actualizan el mismo juego sin salir a Internet en la segunda. |

F18.2 es esta entrega. F18.3 no empieza hasta que haya al menos una PC comprada y una decisión de
restauración.

## 10. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Deep Freeze requiere compra y licencia por PC | Costo y tiempo de aprovisionamiento | Decidir edición de Windows y presupuesto antes de comprar; UWF como alternativa. |
| UWF exige Windows Enterprise/Education | Las PCs con Pro no pueden usar UWF | Comprar con la edición correcta o presupuestar el upgrade. |
| Anti-cheat y launchers no toleran congelamiento/reboot | Juegos que no arrancan o se corrompen | Piloto con los juegos reales; exclusiones y thaw controlado. |
| Reinicio al final de cada sesión | Demora entre jugadores | Estandarizar el cierre; medir el tiempo de restore en el piloto. |
| Corte de energía | PCs sucias o sesiones colgadas | UPS + restauración al reiniciar + agente que reconcilia al arrancar. |
| Panel o red caídos | No se puede iniciar/cerrar sesión desde el mostrador | Timer local del agente; procedimiento manual de contingencia. |
| PC admin como punto único | Si falla, no hay panel ni caché | Backup, UPS, equipo de repuesto y runbook. |
| Soporte y mantenimiento | Dependencia de una persona | Documentar runbook, imágenes y repuestos. |
| Software pirata | Riesgo legal y de seguridad | Solo licencias legítimas; no usar el torrent de Deep Freeze. |

## 11. Decisiones abiertas

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| 1 | **Edición de Windows** | Pro / Enterprise / Education | Enterprise/Education si se elige UWF; Pro solo si se compra Deep Freeze Enterprise. |
| 2 | **Presupuesto de licencias** | Deep Freeze Enterprise (12) / upgrade a Enterprise / ninguno | Definir antes de comprar el hardware. |
| 3 | **Proveedor de restauración** | UWF / Deep Freeze Enterprise / VHDX | UWF si la edición lo permite; Deep Freeze si se prioriza llave en mano; VHDX solo con expertise. |
| 4 | **Momento de compra** | Ahora / próximo trimestre / sin fecha | Comprar después de cerrar 1-3 y antes del piloto. |
| 5 | **Alcance del piloto** | 1 PC / 2 PCs | 1 PC con los juegos reales; 2 PCs solo para probar la caché. |
| 6 | **Congelar `D:`** | Sí / No | No en la primera versión; evaluar en el piloto según updates y anti-cheat. |
| 7 | **Caché de Epic** | Copia local / descarga temporal / no cachear | Decidir en F18.5 con el volumen real de juegos. |
| 8 | **Tolerancia de extensión** | Sin gracia / 5-10 min | Definir política con el mostrador antes del piloto. |

## Referencias

- [Plan por fases](../plan-phases.md).
- [Admin local (F17)](../../admin/README.md).
- [Runbook de self-hosting de la PC](../ops/pc-hosting.md).
- [Backend de reservas](reservations-backend.md).