import { authenticate, configuredSecret } from '../hotel-security/access.mjs';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq.js';
import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { PrismaClient } from '@prisma/client';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '.env') });

// Solución para serializar BigInt
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

const prisma = new PrismaClient();
const app = express();
const PORT = Number(process.env.PORT || 4007);
const SECRET_KEY = process.env.JWT_SECRET || '';

async function identity(header:string|undefined) {
  const actor=configuredSecret(SECRET_KEY) ? await authenticate(header,
    token=>jwt.verify(token,SECRET_KEY,{algorithms:['HS256']}),id=>prisma.usuario.findUnique({where:{id}})) : null;
  return {usuarioId:actor?.id.toString(),rol:actor?.role,tenantId:actor?.tenantId};
}
function adminInbox(ctx:Awaited<ReturnType<typeof identity>>) {
  if(ctx.rol!=='ADMIN'||!ctx.tenantId) throw new Error('Acceso denegado');
  return {paraAdmin:true,reservacion:{tenantId:ctx.tenantId}};
}
function visibleInbox(ctx:Awaited<ReturnType<typeof identity>>) {
  if(!ctx.usuarioId) throw new Error('Se requiere sesión');
  const personal={usuarioId:BigInt(ctx.usuarioId),paraAdmin:false};
  return ctx.rol==='ADMIN' && ctx.tenantId ? {OR:[personal,adminInbox(ctx)]} : personal;
}
app.use(cors());
app.use(express.json());

// 1. ESQUEMA GRAPHQL
const typeDefs = `#graphql
  type Notificacion {
    id: Int!
    usuarioId: String
    tipo: String!
    titulo: String!
    mensaje: String!
    leida: Boolean!
    paraAdmin: Boolean!
    reservacionId: Int
    habitacionId: Int
    monto: Float
    creado_en: String!
    actualizado_en: String!
  }

  type ConteoNotificaciones {
    usuarioNoLeidas: Int!
    adminNoLeidas: Int!
  }

  type Query {
    ping: String!
    
    # Notificaciones del usuario autenticado (Huésped)
    obtenerMisNotificaciones(soloNoLeidas: Boolean): [Notificacion!]!

    # Notificaciones para el Administrador
    obtenerNotificacionesAdmin(soloNoLeidas: Boolean): [Notificacion!]!

    # Conteo de no leídas
    conteoNotificaciones: ConteoNotificaciones!
  }

  type Mutation {
    # Marcar una notificación individual como leída
    marcarNotificacionLeida(id: Int!): Notificacion!

    # Marcar todas las notificaciones como leídas
    marcarTodasLeidas(paraAdmin: Boolean): Boolean!

    # Eliminar una notificación
    eliminarNotificacion(id: Int!): Boolean!

    # Crear notificación (uso interno o admin)
    crearNotificacion(
      usuarioId: String
      tipo: String!
      titulo: String!
      mensaje: String!
      paraAdmin: Boolean
      reservacionId: Int
      habitacionId: Int
      monto: Float
    ): Notificacion!
  }
`;

// 2. RESOLVERS GRAPHQL(función que se encarga de obtener, 
// calcular o procesar los datos necesarios para
// responder a un campo específico solicitado en una consulta, mutación o suscripción.)


const resolvers = {
  Query: {
    ping: () => 'Servicio SOA de Notificaciones activo en el puerto ' + PORT,

    obtenerMisNotificaciones: async (_: any, args: { soloNoLeidas?: boolean }, context: any) => {
      if (!context.usuarioId) {
        throw new Error("Acceso Denegado: Debes iniciar sesión para ver tus notificaciones");
      }

      const whereClause: any = {
        usuarioId: BigInt(context.usuarioId), paraAdmin: false
      };

      if (args.soloNoLeidas) {
        whereClause.leida = false;
      }

      const notificaciones = await prisma.notificacion.findMany({
        where: whereClause,
        orderBy: { creado_en: 'desc' },
        take: 50
      });

      return notificaciones.map(n => ({
        ...n,
        usuarioId: n.usuarioId ? n.usuarioId.toString() : null,
        monto: n.monto ? Number(n.monto) : null,
        creado_en: n.creado_en.toISOString(),
        actualizado_en: n.actualizado_en.toISOString()
      }));
    },

    obtenerNotificacionesAdmin: async (_: any, args: { soloNoLeidas?: boolean }, context: any) => {
      if (context.rol !== 'ADMIN') {
        throw new Error("Acceso Denegado: Se requiere rol de ADMINISTRADOR");
      }
      const whereClause: any = adminInbox(context);
      if (args.soloNoLeidas) {
        whereClause.leida = false;
      }
      const notificaciones = await prisma.notificacion.findMany({
        where: whereClause,
        orderBy: { creado_en: 'desc' },
        take: 100
      });
      return notificaciones.map(n => ({
        ...n,
        usuarioId: n.usuarioId ? n.usuarioId.toString() : null,
        monto: n.monto ? Number(n.monto) : null,
        creado_en: n.creado_en.toISOString(),
        actualizado_en: n.actualizado_en.toISOString()
      }));
    },

    conteoNotificaciones: async (_: any, __: any, context: any) => {
      let usuarioNoLeidas = 0;
      let adminNoLeidas = 0;

      if (context.usuarioId) {
        usuarioNoLeidas = await prisma.notificacion.count({
          where: {
            usuarioId: BigInt(context.usuarioId), paraAdmin: false,
            leida: false
          }
        });
      }

      if (context.rol === 'ADMIN' && context.tenantId) {
        adminNoLeidas = await prisma.notificacion.count({
          where: {
            ...adminInbox(context),
            leida: false
          }
        });
      }

      return {
        usuarioNoLeidas,
        adminNoLeidas
      };
    }
  },

  Mutation: {
    marcarNotificacionLeida: async (_: any, args: { id: number }, context: any) => {
      const actualizada = await prisma.notificacion.update({
        where: { id: args.id, ...visibleInbox(context) },
        data: { leida: true }
      });

      return {
        ...actualizada,
        usuarioId: actualizada.usuarioId ? actualizada.usuarioId.toString() : null,
        monto: actualizada.monto ? Number(actualizada.monto) : null,
        creado_en: actualizada.creado_en.toISOString(),
        actualizado_en: actualizada.actualizado_en.toISOString()
      };
    },

    marcarTodasLeidas: async (_: any, args: { paraAdmin?: boolean }, context: any) => {
      if (args.paraAdmin) {
        if (context.rol !== 'ADMIN') throw new Error("Acceso Denegado");
        await prisma.notificacion.updateMany({
          where: { ...adminInbox(context), leida: false },
          data: { leida: true }
        });
      } else {
        if (!context.usuarioId) throw new Error("Debes iniciar sesión");
        await prisma.notificacion.updateMany({
          where: { usuarioId: BigInt(context.usuarioId), paraAdmin: false, leida: false },
          data: { leida: true }
        });
      }
      return true;
    },

    eliminarNotificacion: async (_: any, args: { id: number }, context: any) => {
      await prisma.notificacion.deleteMany({where:{id:args.id,...visibleInbox(context)}});
      return true;
    },

    crearNotificacion: async (_: any, args: any, context:any) => {
      adminInbox(context);
      const reservation = await prisma.reservacion.findFirst({where:{id:args.reservacionId ?? -1, tenantId:context.tenantId}});
      if (!reservation || (args.usuarioId && BigInt(args.usuarioId)!==reservation.usuarioId)) throw new Error('Reserva no encontrada');
      const created = await prisma.notificacion.create({
        data: {
          usuarioId: args.usuarioId ? BigInt(args.usuarioId) : null,
          tipo: args.tipo,
          titulo: args.titulo,
          mensaje: args.mensaje,
          paraAdmin: Boolean(args.paraAdmin),
          reservacionId: args.reservacionId || null,
          habitacionId: args.habitacionId || null,
          monto: args.monto ? Number(args.monto) : null
        }
      });

      return {
        ...created,
        usuarioId: created.usuarioId ? created.usuarioId.toString() : null,
        monto: created.monto ? Number(created.monto) : null,
        creado_en: created.creado_en.toISOString(),
        actualizado_en: created.actualizado_en.toISOString()
      };
    }
  }
};

// 3. ENDPOINTS REST INTER-SERVICIOS

// Crear notificación (para que pagos-service o reservaciones-service la llamen con HTTP POST)
app.post('/api/notificaciones/crear', async (req: Request, res: Response) => {
  try {
    const secret=process.env.NOTIFICATIONS_SERVICE_SECRET;
    if (!configuredSecret(secret)||req.headers.authorization!=='Bearer '+secret) return res.sendStatus(403);
    const { usuarioId, tipo, titulo, mensaje, paraAdmin, reservacionId, habitacionId, monto } = req.body;

    if (!tipo || !titulo || !mensaje) {
      return res.status(400).json({ error: 'tipo, titulo y mensaje son requeridos.' });
    }

    const data = {
      usuarioId: usuarioId ? BigInt(usuarioId) : null,
      tipo,
      titulo,
      mensaje,
      paraAdmin: Boolean(paraAdmin),
      reservacionId: reservacionId ? Number(reservacionId) : null,
      habitacionId: habitacionId ? Number(habitacionId) : null,
      monto: monto ? Number(monto) : null
    };
    const key = req.get('Idempotency-Key');
    if (key !== undefined) {
      const expected = [data.tipo, data.reservacionId, data.paraAdmin ? 'admin' : 'huesped',
        data.usuarioId?.toString() ?? ''].join(':');
      if (!Number.isInteger(data.reservacionId) || Number(data.reservacionId) <= 0 || key !== expected) {
        return res.status(400).json({ error: 'Idempotency-Key no coincide con la notificación.' });
      }
    }

    // Con la clave, comprueba y crea en la misma transacción para que un
    // reintento tras perder la respuesta reutilice la notificación ya confirmada.
    const nueva = key === undefined
      ? await prisma.notificacion.create({ data })
      : await prisma.$transaction(async tx => {
        const existente = await tx.notificacion.findFirst({
          where: {
            tipo: data.tipo,
            reservacionId: data.reservacionId,
            paraAdmin: data.paraAdmin,
            usuarioId: data.usuarioId
          }
        });
        return existente ?? tx.notificacion.create({ data });
      }, { isolationLevel: 'Serializable' });

    console.log(`[Notificaciones] Procesada [${tipo}]: "${titulo}" (Para Admin: ${paraAdmin ? 'SI' : 'NO'}, Usuario: ${usuarioId || 'TODOS'})`);

    res.status(201).json({
      success: true,
      notificacion: {
        ...nueva,
        usuarioId: nueva.usuarioId?.toString()
      }
    });
  } catch (err: any) {
    console.error('[Notificaciones Error]:', err);
    res.status(500).json({ error: err.message });
  }
});

// Listar notificaciones por REST para Huésped
app.get('/api/notificaciones/usuario/:usuarioId', async (req: Request, res: Response) => {
  try {
    const actor=await identity(req.headers.authorization);
    if (!actor.usuarioId || actor.usuarioId!==req.params.usuarioId) return res.sendStatus(403);
    const usuarioId = BigInt(actor.usuarioId);
    const notifs = await prisma.notificacion.findMany({
      where: { usuarioId, paraAdmin: false },
      orderBy: { creado_en: 'desc' },
      take: 50
    });

    res.json({
      success: true,
      notificaciones: notifs.map(n => ({
        ...n,
        usuarioId: n.usuarioId?.toString(),
        monto: n.monto ? Number(n.monto) : null
      }))
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Listar notificaciones por REST para Admin
app.get('/api/notificaciones/admin', async (req: Request, res: Response) => {
  try {
    const actor = await identity(req.headers.authorization);
    if (actor.rol !== 'ADMIN' || !actor.tenantId) return res.sendStatus(403);
    const notifs = await prisma.notificacion.findMany({
      where: adminInbox(actor),
      orderBy: { creado_en: 'desc' },
      take: 100
    });

    res.json({
      success: true,
      notificaciones: notifs.map(n => ({
        ...n,
        usuarioId: n.usuarioId?.toString(),
        monto: n.monto ? Number(n.monto) : null
      }))
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Healthcheck
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'notificaciones-service', port: PORT });
});

// Inicializar Apollo Server sobre Express
async function startServer() {
  const apolloServer = new ApolloServer({
    typeDefs,
    resolvers,
  });

  await apolloServer.start();

  // Middleware de GraphQL con extracción de token JWT
  app.use(
    '/',
    expressMiddleware(apolloServer, {
      context: ({req}) => identity(req.headers.authorization)
    })
  );

  app.listen(PORT, () => {
    console.log(`===============================================`);
    console.log(`  Servicio SOA de Notificaciones Listo en:`);
    console.log(`  http://localhost:${PORT}`);
    console.log(`  GraphQL endpoint: http://localhost:${PORT}/`);
    console.log(`  REST endpoint:    http://localhost:${PORT}/api/notificaciones/crear`);
    console.log(`===============================================`);
  });
}

startServer().catch(err => {
  console.error("Error al arrancar notificaciones-service:", err);
});

void conectarRabbitMQ(async (routingKey, payload) => { emitirLog('INFO', 'Business notification received', { routingKey, tenantId: payload.tenantId }); }).then(() => { emitirLog('INFO', 'Notificaciones service started'); publicar('mensaje.notificacion.servicio_iniciado', { service: 'notificaciones', timestamp: new Date().toISOString() }); }).catch((error) => console.error('RabbitMQ initialization failed:', error));
