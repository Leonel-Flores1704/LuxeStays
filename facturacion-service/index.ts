import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq.js';
import express from 'express';
import type { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { FacturacionController } from './src/controllers/facturacion.controller.js';

dotenv.config();

// Serialización de BigInt para JSON
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

export const app = express();
const PORT = Number(process.env.PORT || 4008);

// Middleware
app.use(cors());
app.use('/api/facturacion', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
// Límite amplio para recibir los archivos .cer y .key en base64
app.use(express.json({ limit: '15mb' }));

// Healthcheck
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'facturacion-service',
    port: PORT,
    timestamp: new Date().toISOString()
  });
});

// --- RUTAS DEL SERVICIO DE FACTURACIÓN CFDI 4.0 ---

// 0. Configurar y registrar CSD en Profact
app.post('/api/facturacion/configurar-csd', FacturacionController.configurarCsd);

// 1. Fase 1: Consulta de timbres disponibles
app.get('/api/facturacion/timbres', FacturacionController.consultarTimbres);

// 2. Fase 2: Timbrado de CFDI 4.0 con ISH (3%) e IVA (16%)
app.post(['/api/facturacion/generar','/api/facturacion/recuperar'], FacturacionController.generarFactura);

// 3. Consulta de estado de factura por reservación
app.post('/api/facturacion/lista',FacturacionController.consultarLista);
app.get('/api/facturacion/reservacion/:reservacionId', FacturacionController.consultarPorReservacion);

// 4. Fase 3: Descarga de XML timbrado
app.get('/api/facturacion/:id/xml', FacturacionController.descargarXml);

// 5. Fase 3: Descarga de Representación Impresa (PDF)
app.get('/api/facturacion/:id/pdf', FacturacionController.descargarPdf);

// 6. Fase 4: Cancelación de CFDI ante el SAT
app.post('/api/facturacion/cancelar', FacturacionController.cancelarFactura);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(PORT, () => {
    console.log(`===================================================`);
    console.log(`Microservicio SOA de Facturación CFDI 4.0`);
    console.log(`Escuchando en: http://localhost:${PORT}`);
    console.log(`Healthcheck: http://localhost:${PORT}/health`);
    console.log(`===================================================`);
  });
  void conectarRabbitMQ().then(() => { emitirLog('INFO', 'Facturacion service started'); publicar('mensaje.factura.servicio_iniciado', { service: 'facturacion', timestamp: new Date().toISOString() }); }).catch((error) => console.error('RabbitMQ initialization failed:', error));

}
