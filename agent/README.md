# Agente NAC del piloto (F19)

Aplicación de bandeja (tray) para Windows que conecta la PC piloto con el panel
de administración de Necochea Arena Center en la LAN. Es un **binario Go único**,
sin Node ni runtime adicional, y arranca automáticamente en la sesión del
usuario.

## Alcance del piloto

Funciones implementadas (F19):

1. Heartbeat y estado cada 5 segundos (configurable).
2. Bloqueo y desbloqueo de la estación con overlay.
3. Avisos en pantalla enviados por el operador (por ejemplo 15 y 5 minutos).
4. Reinicio de la PC.
5. Ping de diagnóstico.

**Fuera de alcance:** temporizadores de reserva, servicio de Windows,
Deep Freeze, UWF, `DFC.EXE`, `uwfmgr`, particiones y cualquier cambio de imagen
del sistema. **VHDX quedó descartado** (no es una fase pendiente); el mecanismo
de restauración (reset con ACL/perfil o UWF/Deep Freeze) y el piloto de control
de PCs quedan pendientes de las decisiones abiertas de
[`docs/design/pc-control.md`](../docs/design/pc-control.md).

## Requisitos

- Windows 10/11 Pro (la PC piloto es Windows 10 Pro).
- LAN aislada con la PC de administración en `http://192.168.1.6:3100`.
- En la PC piloto: derechos de administrador solo para instalar; el agente corre
  en la sesión del usuario y necesita esa sesión para mostrar el overlay.
- En la PC de desarrollo: Go 1.26 o superior (probado con Go 1.27.4). El
  ejecutable final no necesita Go.

## Compilar en la PC de desarrollo

```powershell
cd agent
$env:PATH = "C:\Program Files\Go\bin;$env:PATH"

go mod tidy
go vet ./...
go test ./...
$env:CGO_ENABLED = "0"
go build -trimpath -ldflags "-H windowsgui -s -w -X main.version=0.1.0" -o bin/nac-agent.exe .
```

El resultado es `agent\bin\nac-agent.exe`. Es un binario GUI: no abre consola.
Los logs van al archivo configurado y, si existe, también a stderr.

Dependencias principales: `github.com/getlantern/systray v1.2.2` para la
bandeja y `golang.org/x/sys v0.50.0` para las APIs Win32 del overlay.

## Registrar la PC en el panel

En la PC de administración, desde la raíz del repositorio:

```powershell
npm run agent:register -- --id DarioPC --display-name "DarioPC" --ip 192.168.1.8
```

El comando devuelve el token de 64 caracteres hexadecimales en minúscula. El
token se guarda **solo** en la configuración local del agente; no se versiona,
no se comparte y no se escribe en logs.

## Configuración

Copiar `config\config.sample.json` como `config.json` junto al ejecutable y
reemplazar el token de ceros por el token real.

| Campo | Obligatorio | Descripción |
|---|---|---|
| `agent_id` | sí | Identidad de la PC. Regex `^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$`. Ejemplo `DarioPC`. |
| `display_name` | no | Nombre visible en la bandeja. Si falta, usa `agent_id`. |
| `admin_url` | sí | URL base del panel, por ejemplo `http://192.168.1.6:3100`. Se elimina la barra final. |
| `token` | sí | 64 caracteres hexadecimales en minúscula, emitido por el panel. |
| `heartbeat_seconds` | no | Intervalo entre heartbeats, entre 2 y 60. Por defecto 5. |
| `log_file` | no | Ruta del log. Si falta, `agent.log` junto a `config.json`. |

Ejemplo:

```json
{
  "agent_id": "DarioPC",
  "display_name": "DarioPC",
  "admin_url": "http://192.168.1.6:3100",
  "token": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "heartbeat_seconds": 5,
  "log_file": "C:\\NAC\\agent\\agent.log"
}
```

La ruta del archivo de configuración se puede cambiar con `-config`:

```powershell
.\nac-agent.exe -config "C:\NAC\agent\config.json"
```

Sin `-config`, busca `config.json` en la misma carpeta que `nac-agent.exe`.

## Instalar en la PC piloto

1. Copiar a la PC `DarioPC` estos tres archivos: `nac-agent.exe`,
   `config.json` (con el token real) e `install\install.ps1`.
2. Ejecutar el instalador en la sesión del usuario que va a jugar:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

   El script copia el ejecutable y la configuración a `C:\NAC\agent` y registra
   el auto-start en `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` con el
   nombre `NACAgent`. Se niega a instalar si falta `config.json`.
3. Iniciar el agente:

   ```powershell
   Start-Process -FilePath "C:\NAC\agent\nac-agent.exe" -ArgumentList '-config', "C:\NAC\agent\config.json"
   ```

   Aparece el ícono `NAC Agent — DarioPC` en la bandeja.

### Firewall

- **PC de administración:** regla de entrada TCP **3100** limitada a
  `192.168.1.0/24` (o al rango de la LAN). Sin esa regla el agente no conecta.
- **PC piloto (`DarioPC`):** **ninguna** regla de entrada. El agente solo hace
  conexiones salientes al admin. No abrir puertos en la PC del jugador.
- Las PCs gaming no tienen salida a Internet; solo ruta a la LAN del panel.

## Auto-start

`install.ps1` deja el auto-start en `HKCU Run`, que arranca el agente al iniciar
sesión. Alternativa manual: crear un acceso directo a
`C:\NAC\agent\nac-agent.exe -config C:\NAC\agent\config.json` en
`shell:startup`.

El agente permite una sola instancia por `agent_id`: usa el mutex
`Local\NACAgent_<agent_id>`. Una segunda copia registra el hecho y sale.

## Uso y estados de la bandeja

- Tooltip: `NAC Agent — DarioPC`.
- `Estado: en línea` — el último heartbeat fue aceptado.
- `Estado: offline` — error de red o 5xx; reintenta con backoff 1, 2, 4, 8, 16,
  30 segundos (tope 30).
- `Estado: no autorizado` — 401/403; deja la cadencia normal y reintenta cada
  60 segundos. Hay que corregir el token.
- `Salir` — **solo usable con la estación desbloqueada**: cancela el loop,
  oculta el overlay, libera `BlockInput` y cierra el agente. Con `lock` activo,
  `BlockInput` bloquea el mouse y no se puede llegar al menú de la bandeja; el
  desbloqueo normal es el comando `unlock` desde el panel. También se atiende
  `Ctrl+C`/SIGTERM si se ejecuta con consola.

`Salir` no está pensado para el jugador: en producción se evalúa servicio y
relanzado. En el piloto el auto-start vuelve a levantarlo en el próximo inicio
de sesión. No es un mecanismo de desbloqueo de emergencia.

## Comandos del panel

| Comando | Payload | Efecto |
|---|---|---|
| `status` | — | Acusa con estado y bloqueo actuales. |
| `lock` | — | Muestra overlay negro opaco, bloquea teclado/mouse y reafirma `BlockInput` cada 2 s. |
| `unlock` | — | Oculta el overlay y libera la entrada. |
| `warning` | `{"text":"...","seconds":15}` | Muestra un overlay oscuro con el texto; se cierra solo. `seconds` entre 1 y 120. No bloquea entrada. Si llega estando bloqueado, mantiene el bloqueo y muestra el aviso. |
| `reboot` | — | Programa `%SystemRoot%\System32\shutdown.exe /r /t 5 /f` (ruta absoluta de System32) y acusa `acked` con `reinicio programado` después de programarlo y antes del apagado; los 5 s dan margen al acuse. Si la programación falla, acusa `failed` con `reboot_failed`. |
| `ping` | — | Acusa `pong`. |

Cada comando se acusa de inmediato. El agente deduplica por `command_id`
(últimos 100): un reenvío acusa el mismo resultado sin repetir el efecto. Un
`warning` inválido se acusa como `failed` con error `invalid_payload`.

## Checklist de prueba del piloto

1. Iniciar el agente y verificar el ícono en la bandeja.
2. En el panel, la PC aparece **en línea** dentro de 15 segundos.
3. Enviar `status`: el acuse muestra el estado (`idle`, `locked`, etc.).
4. Enviar `lock`: pantalla negra con `Sesión bloqueada / esperando inicio`; el
   teclado y el mouse no responden.
5. Enviar `unlock`: vuelve el escritorio y la entrada funciona.
6. Enviar `warning` con `"Quedan 15 minutos"` y `seconds: 15`: el aviso aparece
   sobre la aplicación actual y se cierra solo. Repetir con 5 minutos.
7. Enviar `ping`: acuse `pong`.
8. Enviar `reboot`: el panel recibe el acuse y la PC reinicia.
9. Con la estación desbloqueada, cerrar el agente con `Salir`: la entrada debe
   quedar liberada. Si está bloqueada, primero enviar `unlock` desde el panel;
   con `BlockInput` activo no se puede usar el mouse ni el menú `Salir`.
10. Reiniciar la PC: el agente arranca solo en la sesión y vuelve a estar en
    línea.

> **Nota de alcance:** el overlay cubre únicamente el monitor primario. F19
> asume una sola pantalla; el soporte multi-monitor no está incluido.

## Logs y diagnóstico

- Archivo por defecto: `C:\NAC\agent\agent.log`.
- `log/slog` en texto, con archivo y stderr cuando está disponible.
- Rotación simple: al pasar 5 MB, el archivo actual se renombra a `agent.log.1`
  y se conserva un solo backup.
- Nunca se registra el token ni el header `Authorization`.
- Un error de red o 5xx no detiene el agente; se reintenta con backoff.
- Un 401/403 no se reintenta en cadencia normal: espera 60 segundos.

## Problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Estado: no autorizado` | Token incorrecto, revocado o de otra PC. | Volver a registrar la PC, reemplazar `token` y reiniciar el agente. Verificar 64 hex en minúscula. |
| `Estado: offline` | URL del admin mal, firewall, servicio caído o IP cambiada. | Probar `Invoke-WebRequest http://192.168.1.6:3100/agent/health` desde la PC piloto; revisar la regla TCP 3100 en el admin. |
| No aparece el ícono | El agente ya corre (single instance) o falló la config. | Ver `agent.log`; cerrar la instancia previa si quedó colgada. |
| El overlay no se ve en un juego | Juego en fullscreen exclusivo. | Usar borderless/windowed en el piloto; el overlay es topmost pero no garantiza fullscreen exclusivo. |
| El lock no bloquea entrada | `BlockInput` falló (permisos/UIPI). | Revisar el log (`BlockInput failed`); ejecutar el agente en la sesión interactiva correcta. |
| PC bloqueada y sin red / no responde el panel | No se puede enviar `unlock`; `BlockInput` impide usar el mouse y el menú de la bandeja. | `Ctrl+Alt+Del` abre la pantalla de seguridad; abrir el Administrador de tareas y finalizar `nac-agent.exe` (Windows libera `BlockInput` cuando termina el hilo que lo activó), o reiniciar la PC. El panel es la vía normal de desbloqueo. |
| El reinicio no ocurre | `shutdown.exe` no se pudo iniciar o el proceso no tiene permiso. | Revisar el log; si el acuse dice `reboot_failed`, probar `shutdown /r /t 5 /f` manualmente desde `%SystemRoot%\System32`. |
| Ya hay una instancia | Mutex `Local\NACAgent_<id>` activo. | Cerrar la instancia anterior desde la bandeja o el Administrador de tareas. |
| Error de configuración al iniciar | `agent_id`, `token`, `admin_url` o `heartbeat_seconds` inválidos. | Corregir `config.json`; el mensaje no muestra el token. |

## Seguridad

- El token viaja solo en el header `Authorization` hacia el admin; nunca se
  registra, imprime ni se versiona. `agent/.gitignore` excluye `config.json` y
  los logs.
- El agente solo inicia conexiones salientes; no escucha puertos.
- `lock` usa `BlockInput(true)` y lo reafirma cada 2 segundos. El desbloqueo
  normal es el comando `unlock` del panel; `Hide`, señales y panic liberan la
  entrada. `Salir` solo es usable con la estación desbloqueada.
- El panel no se expone a Internet; el túnel público no se usa para control de
  PCs.
