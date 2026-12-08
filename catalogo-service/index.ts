import { authenticate, configuredSecret, resourceId } from '../hotel-security/access.mjs';
import { existsSync } from 'node:fs';
import express, { Request, Response } from 'express';
import cors from 'cors';
import http from 'http';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { GraphQLError } from 'graphql';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq.js';
import { createVersionGuard } from './src/utils/versionGuard.js';

const prisma = new PrismaClient();
if (existsSync('.env')) process.loadEnvFile('.env');
const SECRET_KEY = process.env.JWT_SECRET || '';
const PORT = Number(process.env.PORT || 4003);

// Solucion para serializar BigInt en JSON
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

const app = express();
app.use(cors());
app.use(express.json());

// Tasa de cambio referencial para demostracion v2
const TIPO_CAMBIO_USD = 0.055; // 1 MXN = 0.055 USD (aprox 18.18 MXN/USD)

// Helper de negocio unificado para consultar habitaciones
async function consultarHabitacionesBase(hotelId?: number, soloDisponibles?: boolean) {
  if (!resourceId(hotelId)) return [];
  const where = {
    tenantId: hotelId,
    ...(soloDisponibles ? { disponible: true } : {})
  };

  return prisma.habitacion.findMany({
    where,
    orderBy: { id: 'asc' }
  });
}

// -------------------------------------------------------------
// ENDPOINTS REST: Versionado v1, v2 y Documentacion
// -------------------------------------------------------------

// Guard de versionamiento para habitaciones
const habitacionesGuard = createVersionGuard({
  service: 'catalogo-service',
  endpointName: 'habitaciones',
  defaultVersion: '1.0'
});

// Manejador v1: Formato plano original (Retrocompatibilidad total)
const handlerHabitacionesV1 = async (req: Request, res: Response) => {
  try {
    const hotelId = req.query.hotelId ? Number(req.query.hotelId) : undefined;
    const soloDisponibles = req.query.soloDisponibles === 'true';

    const habitaciones = await consultarHabitacionesBase(hotelId, soloDisponibles);

    // Formato plano compatible con consumidores v1
    const dataV1 = habitaciones.map(h => ({
      id: h.id,
      nombre: h.nombre,
      descripcion: h.descripcion,
      precio: parseFloat(h.precio.toString()),
      disponible: h.disponible,
      imagen: h.imagen,
      tenantId: h.tenantId
    }));

    res.json(dataV1);
  } catch (error: any) {
    emitirLog('ERROR', 'Error en /api/v1/habitaciones', error.message);
    res.status(500).json({ error: error.message });
  }
};

// Manejador v2: Estructura enriquecida y anidada
const handlerHabitacionesV2 = async (req: Request, res: Response) => {
  try {
    const hotelId = req.query.hotelId ? Number(req.query.hotelId) : undefined;
    const soloDisponibles = req.query.soloDisponibles === 'true';
    const moneda = (req.query.moneda as string || 'MXN').toUpperCase();
    const incluirDetalles = req.query.incluirDetalles !== 'false'; // true por defecto

    if (moneda !== 'MXN' && moneda !== 'USD') {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_CURRENCY',
        message: 'Moneda no soportada. Use MXN o USD.'
      });
    }

    const habitaciones = await consultarHabitacionesBase(hotelId, soloDisponibles);

    const factorCambio = moneda === 'USD' ? TIPO_CAMBIO_USD : 1.0;

    const dataV2 = habitaciones.map(h => {
      const precioBase = parseFloat(h.precio.toString());
      const precioConvertido = Math.round(precioBase * factorCambio * 100) / 100;

      // Inferencia de categoria y numero para el esquema 2.0
      const categoria = h.nombre.toLowerCase().includes('suite') ? 'SUITE'
        : h.nombre.toLowerCase().includes('deluxe') ? 'DELUXE' : 'ESTANDAR';

      return {
        id: h.id,
        numero: `HAB-${String(h.id).padStart(3, '0')}`,
        nombre: h.nombre,
        categoria,
        tarifa: {
          precio: precioConvertido,
          moneda,
          precioOriginalMxn: precioBase
        },
        estado: h.disponible ? 'DISPONIBLE' : 'OCUPADA',
        ...(incluirDetalles ? {
          detalles: {
            descripcion: h.descripcion || 'Sin descripcion detallada',
            imagen: h.imagen || null,
            hotelId: h.tenantId
          }
        } : {})
      };
    });

    res.json({
      version: "2.0",
      total: dataV2.length,
      filtrosAplicados: {
        moneda,
        soloDisponibles,
        incluirDetalles
      },
      data: dataV2,
      meta: {
        timestamp: new Date().toISOString(),
        servicio: "catalogo-service"
      }
    });
  } catch (error: any) {
    emitirLog('ERROR', 'Error en /api/v2/habitaciones', error.message);
    res.status(500).json({ error: error.message });
  }
};

// Rutas v1 y alias sin prefijo (retrocompatibilidad garantizada)
app.get('/api/v1/habitaciones', habitacionesGuard, handlerHabitacionesV1);
app.get('/api/habitaciones', habitacionesGuard, handlerHabitacionesV1);

// Rutas v2
app.get('/api/v2/habitaciones', habitacionesGuard, handlerHabitacionesV2);

// Rutas de versiones incompatibles explicitas (v0 / legacy)
app.all(['/api/v0/habitaciones', '/api/v0/*'], habitacionesGuard, handlerHabitacionesV1);

// Endpoint de Documentacion de Contratos de Version
app.get('/api/versiones/docs', (_req: Request, res: Response) => {
  res.json({
    servicio: 'catalogo-service',
    puerto: PORT,
    versionesSoportadas: ['1.0', '2.0'],
    versionRecomendada: '2.0',
    versiones: {
      '1.0': {
        estado: 'DEPRECATED',
        fechaFinSoporte: '2026-12-31',
        rutas: ['/api/v1/habitaciones', '/api/habitaciones'],
        metodo: 'GET',
        headersInyectados: {
          'Deprecation': 'true',
          'Sunset': '2026-12-31',
          'X-API-Warning': 'Esta version v1 es obsoleta; migre a /api/v2'
        },
        formatoRespuesta: 'Array plano de objetos [{ id, nombre, precio, disponible, ... }]',
        camposDeprecados: ['precio plano (ahora tarifa.precio)', 'esquema sin versionar']
      },
      '2.0': {
        estado: 'ACTIVE',
        rutas: ['/api/v2/habitaciones'],
        metodo: 'GET',
        parametrosOpcionales: {
          moneda: 'MXN | USD (por defecto MXN)',
          incluirDetalles: 'true | false (por defecto true)',
          hotelId: 'number (opcional)',
          soloDisponibles: 'true | false (opcional)'
        },
        formatoRespuesta: {
          version: '2.0',
          total: 'number',
          data: [{
            id: 'number',
            numero: 'string',
            categoria: 'ESTANDAR | DELUXE | SUITE',
            tarifa: { precio: 'number', moneda: 'string' },
            estado: 'DISPONIBLE | OCUPADA',
            detalles: { descripcion: 'string', imagen: 'string', hotelId: 'number' }
          }],
          meta: { timestamp: 'ISO string' }
        }
      }
    },
    modosCompatibilidad: {
      warn: 'Permite peticiones v1 con advertencias HTTP y campo _compatibilityWarning.',
      strict: 'Bloquea peticiones a versiones deprecadas (1.0) o invalidas con HTTP 426 Upgrade Required.'
    }
  });
});

// Healthcheck
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'catalogo-service', port: PORT });
});

// -------------------------------------------------------------
// ESQUEMA Y RESOLVERS GRAPHQL (Conserva soporte original para Apollo)
// -------------------------------------------------------------
const typeDefs = `#graphql
  type Habitacion {
    id: Int!
    nombre: String!
    descripcion: String
    precio: Float!
    disponible: Boolean!
    imagen: String
  }

  type Query {
    obtenerHabitaciones(soloDisponibles: Boolean, hotelId: Int): [Habitacion!]!
    obtenerHabitacionPorId(id: Int!, hotelId: Int): Habitacion
  }

  type Mutation {
    crearHabitacion(nombre: String!, descripcion: String, precio: Float!, imagen: String): Habitacion!
    actualizarDisponibilidad(id: Int!, disponible: Boolean!): Habitacion!
    actualizarImagen(id: Int!, imagen: String!): Habitacion!
  }
`;

const resolvers = {
  Query: {
    obtenerHabitaciones: async (_: any, args: any, context: any) => {
      const tenantId = context.rol === 'ADMIN' ? context.hotelId : args.hotelId ?? context.hotelId;
      if (!tenantId) {
        throw new GraphQLError('Selecciona el hotel para consultar sus habitaciones.');
      }
      return consultarHabitacionesBase(tenantId,args.soloDisponibles);
    },
    obtenerHabitacionPorId: async (_: any, args: any, context: any) => {
      const tenantId = context.rol === 'ADMIN' ? context.hotelId : args.hotelId ?? context.hotelId;
      if (!tenantId) {
        throw new GraphQLError('Selecciona el hotel para consultar esta habitación.');
      }
      return prisma.habitacion.findFirst({
        where: {
          id: args.id,
          tenantId,
        },
      });
    }
  },
  Mutation: {
    crearHabitacion: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.hotelId) {
        throw new Error("Acceso Denegado: Solo los administradores pueden crear habitaciones");
      }
      return prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.findUnique({
          where: { id: context.hotelId },
          select: { plan: true },
        });
        if (!tenant) {
          throw new GraphQLError('El hotel asociado a la sesión no existe.');
        }
        if (tenant.plan === 'BRONZE') {
          const total = await tx.habitacion.count({ where: { tenantId: context.hotelId } });
          if (total >= 10) {
            throw new GraphQLError('Límite de habitaciones alcanzado. Actualiza a Plan Plata para agregar más.');
          }
        }
        return tx.habitacion.create({
          data: {
            nombre: args.nombre,
            descripcion: args.descripcion,
            precio: args.precio,
            imagen: args.imagen,
            tenantId: context.hotelId,
          }
        });
      }, { isolationLevel: 'Serializable' });
    },
    actualizarDisponibilidad: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.hotelId) {
        throw new Error("Acceso Denegado");
      }
      const habitacion = await prisma.habitacion.findFirst({
        where: { id: args.id, tenantId: context.hotelId },
      });
      if (!habitacion) {
        throw new GraphQLError('La habitación no existe en este hotel.');
      }
      return await prisma.habitacion.update({
        where: { id: habitacion.id, tenantId:context.hotelId },
        data: { disponible: args.disponible }
      });
    },
    actualizarImagen: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.hotelId) {
        throw new Error("Acceso Denegado: Solo los administradores pueden actualizar imágenes");
      }
      const habitacion = await prisma.habitacion.findFirst({
        where: { id: args.id, tenantId: context.hotelId },
      });
      if (!habitacion) {
        throw new GraphQLError('La habitación no existe en este hotel.');
      }
      return await prisma.habitacion.update({
        where: { id: habitacion.id, tenantId:context.hotelId },
        data: { imagen: args.imagen }
      });
    }
  },
  Habitacion: {
    precio: (parent: any) => parseFloat(parent.precio.toString())
  }
};

async function iniciarServidor() {
  const apolloServer = new ApolloServer({
    typeDefs,
    resolvers,
  });

  await apolloServer.start();

  app.use(
    '/',
    expressMiddleware(apolloServer, {
      context: async ({ req }) => {
        const actor = configuredSecret(SECRET_KEY) ? await authenticate(req.headers.authorization,
          token => jwt.verify(token, SECRET_KEY, { algorithms: ['HS256'] }),
          id => prisma.usuario.findUnique({where:{id}})) : null;
        return { usuarioId: actor?.id.toString(), rol: actor?.role ?? 'GUEST', hotelId: actor?.tenantId ?? null };

      },
    })
  );

  const httpServer = http.createServer(app);

  httpServer.listen(PORT, () => {
    console.log(`===============================================`);
    console.log(`  Servicio SOA de Catalogo de Habitaciones`);
    console.log(`  GraphQL: http://localhost:${PORT}/`);
    console.log(`  REST v1: http://localhost:${PORT}/api/v1/habitaciones`);
    console.log(`  REST v2: http://localhost:${PORT}/api/v2/habitaciones`);
    console.log(`  Docs:    http://localhost:${PORT}/api/versiones/docs`);
    console.log(`===============================================`);

    conectarRabbitMQ().catch((err) => {
      console.warn('[catalogo-service] RabbitMQ no disponible al iniciar:', err?.message || err);
    });
  });
}

iniciarServidor().catch(err => {
  console.error("Error al iniciar catalogo-service:", err);
});
