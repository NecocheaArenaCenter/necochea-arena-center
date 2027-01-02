---
last_updated: 2027-01-01
status: active
description: Hub de navegación de la documentación técnica por áreas del proyecto NAC.
tags: [context, index, navigation]
version: 1.8
---

# Context Index — Necochea Arena Center

Usá el slice que corresponda a la tarea. Cada documento describe límites, puntos de entrada,
flujo general y trabajo todavía pendiente; no pretende documentar cada archivo.

| Documento | Área |
|---|---|
| [public-site-slice.md](public-site-slice.md) | Landing, catálogo, precios y contacto. |
| [accounts-slice.md](accounts-slice.md) | Autenticación, perfiles y permisos. |
| [mock-data-slice.md](mock-data-slice.md) | Modelo de datos y fixtures de simulación. |
| [plan-phases.md](../plan-phases.md) | Plan por fases: reservas, admin separado y caché LAN. |
| [design/reservations-backend.md](../design/reservations-backend.md) | Diseño del backend de reservas, API, pagos y cierre diario. |
| [design/messages.md](../design/messages.md) | Catálogo de mensajes (F15), mensajes por reserva y normalización de teléfonos para WhatsApp (F22). |
| [database-schema.md](../design/database-schema.md) | Referencia del esquema, ERD por dominio y revisión de diseño de la base. |
| [design/admin-program.md](../design/admin-program.md) | Programa de administración (F2): opciones de arquitectura, outbox, API y correo. |
| [design/pc-control.md](../design/pc-control.md) | Control propuesto de las 12 PCs: VHDX descartado, particiones y reset con ACL, kiosco/launcher, agente piloto F19 y caché LAN. |
| [ops/pc-hosting.md](../ops/pc-hosting.md) | Runbook de self-hosting en la PC: túnel, dominio, backups y cutover. |

El punto de entrada técnico completo es [docs/project.md](../project.md). Las instrucciones para
configurar SQLite local o Turso/libSQL están en [README.md](../../README.md).
