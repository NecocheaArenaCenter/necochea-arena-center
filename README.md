# Necochea Arena Center

Sitio web de Necochea Arena Center, construido con Next.js, TypeScript y SQLite/libSQL.

La documentación técnica y el mapa de áreas del proyecto están en
[docs/project.md](docs/project.md). La guía de datos del dominio está en
[docs/context/mock-data-slice.md](docs/context/mock-data-slice.md).

## Desarrollo local

Se requiere Node.js 22.13 o superior.

1. Instalar dependencias:

   ```bash
   npm install
   ```

2. Copiar `.env.example` a `.env.local`. La configuración incluida usa el archivo
   `data/nac.db`; el archivo se crea automáticamente al iniciar el sitio.

3. Preparar la base manualmente cuando sea necesario:

   ```bash
   npm run db:setup
   ```

   Este comando aplica las migraciones de `db/migrations/` y carga los datos iniciales del catálogo
   y del calendario. `npm run dev` ejecuta la preparación automáticamente antes de iniciar Next.js.
   El archivo `data/nac.db` está excluido de Git; se puede abrir desde la extensión SQLite de VS Code.

4. Iniciar el sitio:

   ```bash
   npm run dev
   ```

   Abrir [http://localhost:3000](http://localhost:3000).

## Cuentas y roles

- Registro: `/registro`. El usuario ingresa nick único, contraseña, nombre, teléfono y correo. El
  alta queda pendiente y un administrador envía por WhatsApp un enlace de bienvenida de un solo uso
  (válido por siete días) para activar la cuenta. El login se bloquea hasta abrir ese enlace.
- Acceso: `/login`, usando nick o correo y contraseña. La sesión se guarda en una cookie `HttpOnly`;
  la contraseña se almacena como hash scrypt.
- Cuenta: `/cuenta`, requiere una sesión válida.
- Todas las cuentas nuevas reciben el rol `user`. El registro público nunca permite elegir `admin`.
- Para asignar un administrador a una cuenta real, editar `profiles` en SQLite:

  ```sql
  UPDATE profiles
  SET role = 'admin'
  WHERE username = 'nick_del_admin' AND is_demo = 0;
  ```

El registro público está habilitado en producción. La activación sigue siendo asistida por WhatsApp;
el enlace de bienvenida solo se muestra en la respuesta de desarrollo y nunca en producción.


## Entorno de control de las 12 PCs (F18/F19)

El entorno de las 12 PCs gaming está **diseñado** y el panel **PCs** ya muestra los 12 boxes demo
con sesión actual y próximas reservas. Los 12 boxes siguen siendo de demostración y de solo lectura;
sus controles quedan deshabilitados ("Requiere agente en la PC").

**F19 implementa el agente piloto** para una PC spare con Windows 10 Pro (`DarioPC`,
192.168.1.8): un binario Go de bandeja que conecta **outbound** al admin en `192.168.1.6:3100`,
reporta heartbeat cada 5 s y acepta `status`, `lock`, `unlock`, avisos 15/5, `ping` y `reboot`. El
código y la instalación están en [`agent/README.md`](agent/README.md); se registra con
`npm run agent:register -- --id DarioPC --display-name "DarioPC" --ip 192.168.1.8` y requiere una
regla de firewall de entrada TCP 3100 en la PC admin acotada a la LAN. Nunca se expone el 3100 a
Internet.

El diseño completo está en [docs/design/pc-control.md](docs/design/pc-control.md): es una **propuesta
pendiente** de las decisiones abiertas de control de PCs (edición de Windows, mecanismo de reset,
disco y particiones, inicio de sesión, configuración por usuario y política de navegador/USB). El
**VHDX quedó descartado**; la propuesta usa 12 PCs (todavía sin comprar) con particiones por PC,
reset con ACL de solo lectura y un kiosco/launcher, además de la caché LAN (LANcache). Los
temporizadores de sesión y la restauración siguen pendientes; en esta fase los avisos 15/5 los
dispara el operador, no una reserva.

## Producción en Vercel

Vercel no conserva archivos SQLite locales entre ejecuciones. Para producción, crear una base Turso
compatible con libSQL y configurar estas variables en Vercel:

```text
LIBSQL_URL=libsql://tu-base.turso.io
LIBSQL_AUTH_TOKEN=token-privado
NEXT_PUBLIC_SITE_URL=https://tu-dominio
```

La preparación de producción aplica migraciones y semillas idempotentes durante el build. Nunca
publicar `LIBSQL_AUTH_TOKEN` con el prefijo `NEXT_PUBLIC_`.

## Estado de las reservas

El esquema ya contempla reservas, integrantes, boxes y ocupación por franja horaria. El formulario
del calendario sigue siendo de prueba: todavía no guarda solicitudes ni procesa pagos.
