# LuxeStays

Sistema hotelero multi-hotel con un panel Next.js y siete servicios. Cada servicio conserva su propio manifiesto y archivo de bloqueo de dependencias.

| Carpeta | Función |
| --- | --- |
| frontend-hotel | Panel, acceso al menú y orquestación local |
| auth-service | Sesiones, hoteles y planes |
| catalogo-service | Habitaciones y disponibilidad del catálogo |
| reservaciones-service | Reservas y control de apartados |
| tarifas-service | Cotizaciones, temporadas y cupones |
| pagos-service | Pagos y conciliación |
| facturacion-service | Emisión y recuperación de CFDI |
| notificaciones-service | Avisos al personal y huéspedes |
| hotel-security | Migraciones, datos ficticios y pruebas entre servicios |

Instala las dependencias con `npm ci` dentro de cada aplicación. Los servicios con Prisma necesitan su cliente generado y una base preparada para el entorno. Las claves y conexiones se configuran localmente. El panel obtiene la clave pública de Conekta de `NEXT_PUBLIC_CONEKTA_PUBLIC_KEY`.

Consulta la [guía de ensayos y configuración](hotel-security/README.md) antes de ejecutar pruebas de integración. Los ensayos utilizan copias locales y proveedores simulados. La prueba del acceso al menú se ejecuta desde `frontend-hotel` con `node --test tests/menu-access.test.mjs` en Node.js 24.
