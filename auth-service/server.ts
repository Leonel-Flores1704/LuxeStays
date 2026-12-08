import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq';
/**
 * server.ts – Auth Service REST (Express + Prisma)
 * Puerto: 4001
 *
 * Este archivo convierte el auth-service de Apollo GraphQL
 * standalone a un microservicio Express REST, conservando
 * la compatibilidad con el ecosistema SOA existente.
 */

import express from 'express';
import { PrismaClient } from '@prisma/client';
import authRoutes from './src/routes/auth.routes';

// Solución BigInt → JSON (conservada del index.ts original)
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

const app  = express();
const PORT = parseInt(process.env.PORT ?? '4001', 10);

prismaHealthCheck();

// ── Middlewares globales ──────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS básico (ajustar orígenes en producción)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin',  process.env.CORS_ORIGIN ?? '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
  next();
});

// ── Rutas ─────────────────────────────────────────────────────
app.use('/api', authRoutes);

// Health-check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'auth-service', timestamp: new Date().toISOString() });
});

// 404 genérico
app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});

// ── Inicio ────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Auth Service (Multi-Tenant SOA) escuchando en http://localhost:${PORT}`);
  console.log(`    GET  /health`);
  console.log(`    POST /api/auth/login`);
  console.log(`    POST /api/auth/registro`);
  console.log(`    GET  /api/admin/tenants  (Super-Admin)`);
  console.log(`    POST /api/admin/tenants  (Super-Admin)`);
});

async function prismaHealthCheck() {
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    console.log('Prisma conectado a la base de datos `soa`.');
  } catch (e) {
    console.error('Prisma no pudo conectar a la DB. Verifica DATABASE_URL en .env.', e);
  } finally {
    await prisma.$disconnect();
  }
}

export default app;

void conectarRabbitMQ().then(() => { emitirLog('INFO', 'Auth service started'); publicar('mensaje.auth.servicio_iniciado', { service: 'auth', timestamp: new Date().toISOString() }); }).catch((error) => console.error('RabbitMQ initialization failed:', error));
