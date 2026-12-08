
# Fase 1 de permisos y aislamiento hotelero

## Ensayo local

Desde la raíz del monorepo, ejecuta `node hotel-security/rehearse-phase1.mjs` con las dependencias instaladas y los clientes Prisma de pagos y facturación generados. El ensayo lee el DDL de las tablas necesarias de `soa`, crea un esquema nuevo con prefijo `soa_phase1_rehearsal_` y lo llena con datos ficticios de dos hoteles. Aplica la migración a esa copia, prueba una reasignación histórica dentro de una transacción que revierte y ejecuta las pruebas HTTP con Conekta y Profact simulados. La copia queda disponible para inspección. El script usa la conexión configurada en reservaciones o `SOA_REHEARSAL_DATABASE_URL` y se limita a una instancia local de XAMPP.

## Preparación del despliegue

- Configurar un `JWT_SECRET` aleatorio y nuevo, de al menos 32 caracteres, en el frontend del servidor, autenticación y los servicios que validan la sesión. Volver a iniciar sesión después de rotarlo. Definir `SOA_OPERATOR_USER_IDS` en Next.js con los identificadores verificados de cuentas de operación sin hotel. Los administradores hoteleros no tienen acceso al control de procesos. El orquestador solo puede detener procesos que inició en su ejecución actual.
- Configurar un `PAYMENTS_SERVICE_SECRET` distinto, de al menos 32 caracteres, únicamente en pagos y reservaciones. La confirmación técnica queda limitada a una reservación y a su hotel. Configurar `CONEKTA_SECRET_KEY`, la clave pública del webhook mediante `CONEKTA_PEM_PATH` y las credenciales de Profact por ambiente. El servicio de pagos siempre verifica la firma. La ruta de simulación de pagos y la inicialización fiscal de prueba se retiraron.
- Aplicar la migración SQL de `reservaciones-service/prisma/migrations/20261207_phase1_hotel_access` con una cuenta de migraciones, después de respaldar y verificar los vínculos. Generar los clientes Prisma actualizados antes del despliegue. Los esquemas Prisma de los servicios modelan subconjuntos de la base compartida. Evitar `db push` por servicio contra esa base.
- Revisar las reservas sin hotel antes de asignarlas. Los casos con habitación vinculada tienen un hotel candidato que debe comprobarse contra el historial. Conservar los casos ambiguos sin asignar hasta resolverlos. Las facturas existentes se mantienen. Las descargas y el historial se autorizan por la reserva vinculada y por el plan del hotel.
- Verificar el RFC de cada hotel y la pertenencia de cualquier emisor existente antes de vincularlo. Una configuración nueva envía el CSD a Profact y guarda los datos del emisor sin copiar la llave ni su contraseña a MySQL. La migración conserva los datos históricos del CSD. Planificar su rotación y retiro por separado. El PDF toma la identidad fiscal del XML histórico.


## Cambios posteriores en la copia de ensayo

Las reservas nuevas guardan el importe aceptado en `reservation_quote`. Facturación usa `invoice_issue_attempt` para conservar la respuesta de Profact y evitar un segundo timbrado. Si el PAC pudo recibir el CFDI y se perdió su respuesta, el operador debe verificar el folio con el PAC antes de emitir otra vez. Un timbrado con resultado incierto queda bloqueado para reintentos automáticos.

Configurar `NOTIFICATIONS_SERVICE_SECRET` en reservaciones, pagos y notificaciones. Los tres servicios necesitan el mismo valor aleatorio de al menos 32 caracteres. La cola `hotel_notification_queue` conserva los avisos que requieren reintento. En ensayos, apuntar `NOTIFICACIONES_SERVICE_URL` al receptor simulado del entorno.

El orden de las migraciones de ensayo está en `rehearse-phase1.mjs`. Con la copia preparada, las pruebas `quote-expiry.test.mts`, `catalog-isolation.test.mts`, `notification-queue.test.mts` y `next-payment-review.test.mts` se ejecutan desde la raíz del monorepo con el ejecutable `tsx` de pagos. La última prueba requiere Edge, Playwright y el panel Next.js local.


## Conciliación y operación por hotel

El panel de pagos distingue un cobro recibido después de vencer la reserva. Un operador puede documentar una devolución o ajuste ya efectuados y adjuntar la referencia del comprobante. Registrar la resolución conserva el estado de la reserva. La operación no inicia una devolución en Conekta.

Si se pierde la respuesta del timbrado, el administrador fiscal puede introducir en el formulario el UUID informado por el PAC y una referencia documental. El servicio consulta ObtieneCFDI y comprueba emisor, receptor, serie, folio, moneda, importe y UUID antes de vincular el XML. Cuando el PAC aún no puede identificar el folio, el intento permanece abierto.

Las temporadas y cupones requieren un hotel propietario. Antes de activar las tarifas nuevas, documentar la pertenencia de los registros antiguos y asignarlos en un ensayo. Los registros con tenantId nulo se conservan y quedan fuera de las cotizaciones. La semilla de ejemplo requiere SEED_HOTEL_ID. Aplicar rate-tenants.sql y late-payment-review.sql en la copia y generar el cliente Prisma de tarifas antes de arrancar los servicios actualizados.

Para el menú, configurar en el servidor de Next.js RESTAURANTE_API_URL_<id> y RESTAURANTE_MENU_TOKEN_<id> por hotel. El token debe permitir leer platos en ese restaurante. Retirar o rotar la antigua credencial de demostración en el restaurante si seguía activa. La demo local usa datos ficticios. Los avisos de apartado, cancelación y confirmación técnica se guardan en la misma transacción que el cambio de reserva.

## Pruebas y restauración

Desde la raíz del monorepo, `node hotel-security/integration.mjs` crea un esquema nuevo en MariaDB a partir del esquema Prisma y del SQL versionado, carga dos hoteles ficticios y ejecuta las pruebas. Usa una instancia local de prueba con permiso para crear bases y proporciona su conexión en `SOA_TEST_DATABASE_URL` con un nombre del tipo `soa_phase1_rehearsal_1`. El ejecutor crea otro esquema con un sufijo temporal para cada ejecución. En Windows usa el cliente de XAMPP y Edge. En Linux requiere el cliente MariaDB y Chromium instalado con `npx --no-install playwright-core install --with-deps chromium` desde `hotel-security`.

En GitHub Actions, cada push o pull request ejecuta el build de producción del panel y una integración independiente con MariaDB efímera. La suite verifica autenticación y notificaciones por HTTP, aislamiento de catálogo y tarifas, pagos y facturación simulados, confirmación de reservaciones y conciliación desde el navegador.

 node hotel-security/rehearse-restore.mjs restaura un respaldo de la copia en otro esquema y compara los datos de todas las tablas. Para volver a una versión previa en despliegue, detener escrituras y consumidores, verificar el punto de respaldo, restaurar en otro esquema y conciliar operaciones posteriores antes de cambiar la conexión. La prueba local de restauración no efectúa ese cambio.

Instala las dependencias de pruebas con `npm ci` dentro de `hotel-security` antes de ejecutar los ensayos de navegador.
