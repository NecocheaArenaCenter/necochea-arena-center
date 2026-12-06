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

- Registro: `/registro`. El usuario ingresa nick único, contraseña, nombre, teléfono y correo.
- En desarrollo, el registro muestra un enlace local de confirmación de un solo uso, válido por 24
  horas. El correo no se envía todavía.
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

El registro en producción permanece deshabilitado hasta configurar un proveedor de correo real para
la confirmación de cuentas. No se debe mostrar una confirmación si no se envió el correo.


## Entorno de control de las 12 PCs (F18)

El entorno de las 12 PCs gaming está **preparado** a nivel de diseño y panel, pero las PCs todavía
no se compraron y no hay agentes instalados. La pantalla **PCs** del admin local muestra los 12
boxes, la sesión actual y las próximas reservas, con los controles deshabilitados ("Requiere agente
en la PC"). La API `GET /api/pcs` es de solo lectura.

El diseño completo (arquitectura, protocolo del agente, restauración por VHDX (elegida); alternativas UWF / Deep Freeze
Enterprise, checklist de compra y caché de juegos) está en
[docs/design/pc-control.md](docs/design/pc-control.md). No se ejecutan comandos de hardware en esta
fase.

El piloto se hace primero en una PC spare con Windows 10 Pro usando un agente Go (tray) en
preparación; las 12 PCs se compran después.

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
