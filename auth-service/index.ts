import { existsSync } from 'node:fs';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq';
import { ApolloServer } from '@apollo/server';
import { startStandaloneServer } from '@apollo/server/standalone';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// Solución para BigInt → JSON
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

const prisma = new PrismaClient();
if (existsSync('.env')) process.loadEnvFile('.env');
const SECRET_KEY = process.env.JWT_SECRET || '';
if (SECRET_KEY.length < 32 || /cambiar|change.?me/i.test(SECRET_KEY)) {
  throw new Error('Configura JWT_SECRET con un secreto nuevo de al menos 32 caracteres.');
}

// =============================================================
// 1. ESQUEMA GRAPHQL – Multi-Tenant AAA
// =============================================================
const typeDefs = `#graphql

  # ── Enums ────────────────────────────────────────────────
  enum Plan {
    GOLD
    SILVER
    BRONZE
  }

  # ── Tipos base ───────────────────────────────────────────
  type PlanMeta {
    valor: String!
    tag:   String!
    color: String!
  }

  type TenantWalletInfo {
    creditos:      Int!
    tiempoHoras:   Int!
    tiempoMinutos: Int!
  }

  type Tenant {
    id:            Int!
    nombre:        String!
    rfc:           String
    email:         String
    activo:        Boolean!
    plan:          PlanMeta!
    wallet:        TenantWalletInfo!
    totalUsuarios: Int!
    creadoEn:      String!
  }

  type HotelFeatures {
    maxHabitaciones: Int!
    facturacionSat: Boolean!
    roomService: Boolean!
    pagosOnlineConekta: Boolean!
  }

  type Hotel {
    id: Int!
    nombre: String!
    plan: Plan!
    features: HotelFeatures!
  }

  type Usuario {
    id:       ID!
    nombre:   String!
    apellidos: String
    email:    String!
    activo:   Boolean!
    rol:      String!
    tenantId: Int
    plan:     String
  }

  type AuthPayload {
    token:   String!
    usuario: Usuario!
  }

  # ── Queries ──────────────────────────────────────────────
  type Query {
    ping:            String
    me:              Usuario
    obtenerMiHotel:  Hotel
    obtenerHotelPublico(hotelId: Int!): Hotel
    obtenerHotelesPublicos: [Hotel!]!
    obtenerUsuarios: [Usuario!]!

    # Super-Admin: listar tenants (filtro opcional por plan)
    obtenerTenants(plan: Plan): [Tenant!]!
  }

  # ── Mutations ────────────────────────────────────────────
  type Mutation {
    # Auth
    registrarUsuario(
      nombre:      String!
      apellidos:   String
      email:       String!
      contrasena:  String!
      tenantId:    Int
      nombreHotel: String
      plan:        Plan
    ): AuthPayload!

    login(email: String!, contrasena: String!): AuthPayload!
    cambiarPlanHotel(plan: Plan!): AuthPayload!

    # Gestión de usuarios (ADMIN)
    crearUsuarioAdmin(
      nombre:    String!
      apellidos: String
      email:     String!
      contrasena: String!
      rol:       String!
      tenantId:  Int
    ): Usuario!

    editarUsuario(
      id:       ID!
      nombre:   String
      apellidos: String
      email:    String
      activo:   Boolean
      rol:      String
      tenantId: Int
    ): Usuario!

    eliminarUsuario(id: ID!): Boolean!

    # Gestión de Tenants (Super-Admin)
    crearTenant(
      nombre:            String!
      rfc:               String
      email:             String
      plan:              Plan!
      creditosIniciales: Int
      horasIniciales:    Int
    ): Tenant!

    # Recargar wallet de un tenant (Super-Admin)
    recargarCreditos(tenantId: Int!, creditos: Int!): TenantWalletInfo!
    recargarTiempo(tenantId: Int!, horas: Int!, minutos: Int!): TenantWalletInfo!
  }
`;

// =============================================================
// Helper: metadatos visuales por plan
// =============================================================
const PLAN_META: Record<string, { tag: string; color: string }> = {
  GOLD:   { tag: 'Dorado',    color: '#D4AF37' },
  SILVER: { tag: 'Plateado',  color: '#C0C0C0' },
  BRONZE: { tag: 'Bronceado', color: '#CD7F32' },
};

function planMeta(plan: string) {
  return { valor: plan, ...PLAN_META[plan] };
}

// Helper: normalizar horas+minutos al sumar
function sumarTiempos(hBase: number, mBase: number, hDelta: number, mDelta: number) {
  const total = hBase * 60 + mBase + hDelta * 60 + mDelta;
  return { horas: Math.floor(total / 60), minutos: total % 60 };
}

// =============================================================
// 2. RESOLVERS
// =============================================================
const resolvers = {
  Query: {
    // ── ping ────────────────────────────────────────────────
    ping: () => '¡Auth Service Multi-Tenant SOA activo!',

    // ── me ──────────────────────────────────────────────────
    me: async (_: any, __: any, ctx: any) => {
      if (!ctx.usuarioId) throw new Error('No estás autenticado o el token expiró.');

      const usuario = await prisma.usuario.findFirst({
        where: { id: BigInt(ctx.usuarioId), tenantId: ctx.tenantId ?? null },
        include: { tenant: { select: { plan: true } } },
      });
      if (!usuario) throw new Error('Usuario no encontrado.');

      return {
        ...usuario,
        id:       usuario.id.toString(),
        tenantId: usuario.tenantId ?? null,
        plan:     usuario.tenant?.plan ?? null,
      };
    },

    obtenerMiHotel: async (_: any, __: any, ctx: any) => {
      if (!ctx.usuarioId || ctx.rol !== 'ADMIN' || !ctx.tenantId) {
        throw new Error('No hay un hotel asociado a esta cuenta de administrador.');
      }
      return prisma.tenant.findUnique({ where: { id: ctx.tenantId } });
    },

    obtenerHotelPublico: async (_: any, args: { hotelId: number }) => {
      const hotel = await prisma.tenant.findUnique({ where: { id: args.hotelId } });
      return hotel?.activo ? hotel : null;
    },

    obtenerHotelesPublicos: async () => prisma.tenant.findMany({
      where: { activo: true },
      orderBy: { nombre: 'asc' },
      select: { id: true, nombre: true, plan: true },
    }),

    // ── obtenerUsuarios ─────────────────────────────────────
    obtenerUsuarios: async (_: any, __: any, ctx: any) => {
      if (ctx.rol !== 'ADMIN' || !ctx.tenantId) {
        throw new Error('Acceso denegado. Se requiere una cuenta ADMIN asociada a un hotel.');
      }

      const usuarios = await prisma.usuario.findMany({
        where: { tenantId: ctx.tenantId },
        include: { tenant: { select: { plan: true } } },
      });

      return usuarios.map(u => ({
        ...u,
        id:       u.id.toString(),
        tenantId: u.tenantId ?? null,
        plan:     u.tenant?.plan ?? null,
      }));
    },

    // ── obtenerTenants (Super-Admin) ────────────────────────
    obtenerTenants: async (_: any, args: { plan?: string }, ctx: any) => {
      if (ctx.rol !== 'ADMIN') throw new Error('Acceso denegado. Se requiere rol ADMIN.');
      if (ctx.tenantId !== null) throw new Error('Acceso exclusivo para Super-Admin.');

      const tenants = await prisma.tenant.findMany({
        where:   args.plan ? { plan: args.plan as any } : undefined,
        orderBy: { creado_en: 'desc' },
        include: {
          wallet:  { select: { creditos: true, tiempoHoras: true, tiempoMinutos: true } },
          _count:  { select: { usuarios: true } },
        },
      });

      return tenants.map(t => ({
        id:            t.id,
        nombre:        t.nombre,
        rfc:           t.rfc,
        email:         t.email,
        activo:        t.activo,
        plan:          planMeta(t.plan),
        wallet:        t.wallet ?? { creditos: 0, tiempoHoras: 0, tiempoMinutos: 0 },
        totalUsuarios: t._count.usuarios,
        creadoEn:      t.creado_en.toISOString(),
      }));
    },
  },
  Hotel: {
    features: (hotel: { plan: string }) => ({
      maxHabitaciones: hotel.plan === 'BRONZE' ? 10 : 2147483647,
      facturacionSat: hotel.plan === 'SILVER' || hotel.plan === 'GOLD',
      roomService: hotel.plan === 'GOLD',
      pagosOnlineConekta: true,
    }),
  },

  Mutation: {
    // ── registrarUsuario ────────────────────────────────────
    registrarUsuario: async (_: any, args: any) => {
      const existe = await prisma.usuario.findUnique({ where: { email: args.email } });
      if (existe) throw new Error('El correo ya está registrado.');

      const passwordHash = await bcrypt.hash(args.contrasena, 10);

      let tenantId: number | null = null;
      let tenantPlan: string | null = null;
      let rolUsuario: 'ADMIN' | 'HUESPED' = 'HUESPED';

      // Flujo 1: Registro B2B SaaS con nuevo Hotel / Tenant
      if (args.nombreHotel && args.plan) {
        const planSeleccionado = args.plan.toUpperCase();
        let creditos = 0;
        let tiempoHoras = 0;

        if (planSeleccionado === 'GOLD') {
          creditos = 1000;
          tiempoHoras = 100;
        } else if (planSeleccionado === 'SILVER') {
          creditos = 100;
          tiempoHoras = 20;
        } else if (planSeleccionado === 'BRONZE') {
          creditos = 0;
          tiempoHoras = 5;
        }

        const nuevoTenant = await prisma.$transaction(async (tx) => {
          const tenantCreado = await tx.tenant.create({
            data: {
              nombre: args.nombreHotel,
              email: args.email,
              plan: planSeleccionado as any,
            },
          });

          await tx.tenantWallet.create({
            data: {
              tenantId: tenantCreado.id,
              creditos,
              tiempoHoras,
              tiempoMinutos: 0,
            },
          });

          return tenantCreado;
        });

        tenantId = nuevoTenant.id;
        tenantPlan = nuevoTenant.plan;
        rolUsuario = 'ADMIN'; // El creador del Tenant es Administrador
      }
      // Flujo 2: Se asoció a un tenantId existente
      else if (args.tenantId) {
        const tenantExistente = await prisma.tenant.findUnique({
          where: { id: args.tenantId },
          select: { id: true, plan: true },
        });
        if (!tenantExistente) throw new Error(`Tenant ${args.tenantId} no encontrado.`);
        tenantId = tenantExistente.id;
        tenantPlan = tenantExistente.plan;
      }

      const nuevoUsuario = await prisma.usuario.create({
        data: {
          nombre: args.nombre,
          apellidos: args.apellidos || null,
          email: args.email,
          password_hash: passwordHash,
          rol: rolUsuario,
          tenantId: tenantId,
        },
      });

      // JWT Multi-Tenant
      const token = jwt.sign(
        {
          userId: nuevoUsuario.id.toString(),
          rol: nuevoUsuario.rol,
          tenantId: tenantId,
          plan: tenantPlan,
        },
        SECRET_KEY,
        { expiresIn: '24h' }
      );

      return {
        token,
        usuario: {
          ...nuevoUsuario,
          id: nuevoUsuario.id.toString(),
          tenantId: tenantId,
          plan: tenantPlan,
        },
      };
    },

    // ── login ───────────────────────────────────────────────
    login: async (_: any, args: any) => {
      const usuario = await prisma.usuario.findUnique({
        where:   { email: args.email },
        include: {
          tenant: { select: { id: true, plan: true, activo: true } },
        },
      });

      if (!usuario || !usuario.activo) throw new Error('Credenciales inválidas.');

      const valido = await bcrypt.compare(args.contrasena, usuario.password_hash);
      if (!valido) throw new Error('Credenciales inválidas.');

      if (usuario.tenant && !usuario.tenant.activo) {
        throw new Error('El tenant está inactivo. Contacte al administrador.');
      }

      // JWT con tenantId y plan
      const token = jwt.sign(
        {
          userId:   usuario.id.toString(),
          rol:      usuario.rol,
          tenantId: usuario.tenant?.id    ?? null,
          plan:     usuario.tenant?.plan  ?? null,
        },
        SECRET_KEY,
        { expiresIn: '24h' }
      );

      return {
        token,
        usuario: {
          ...usuario,
          id:       usuario.id.toString(),
          tenantId: usuario.tenant?.id   ?? null,
          plan:     usuario.tenant?.plan ?? null,
        },
      };
    },

    cambiarPlanHotel: async (_: any, args: { plan: 'GOLD' | 'SILVER' | 'BRONZE' }, ctx: any) => {
      if (!ctx.usuarioId || ctx.rol !== 'ADMIN' || !ctx.tenantId) {
        throw new Error('Acceso denegado. Se requiere una cuenta ADMIN asociada a un hotel.');
      }

      return prisma.$transaction(async (tx) => {
        const usuario = await tx.usuario.findFirst({
          where: {
            id: BigInt(ctx.usuarioId),
            tenantId: ctx.tenantId,
            rol: 'ADMIN',
            activo: true,
          },
          include: {
            tenant: { select: { id: true, activo: true } },
          },
        });

        if (!usuario?.tenant?.activo) {
          throw new Error('El administrador o su hotel ya no están activos.');
        }

        const tenant = await tx.tenant.update({
          where: { id: usuario.tenant.id },
          data: { plan: args.plan },
        });
        const token = jwt.sign(
          {
            userId: usuario.id.toString(),
            rol: usuario.rol,
            tenantId: tenant.id,
            plan: tenant.plan,
          },
          SECRET_KEY,
          { expiresIn: '24h' }
        );

        return {
          token,
          usuario: {
            ...usuario,
            id: usuario.id.toString(),
            tenantId: tenant.id,
            plan: tenant.plan,
          },
        };
      });
    },

    // ── crearUsuarioAdmin ───────────────────────────────────
    crearUsuarioAdmin: async (_: any, args: any, ctx: any) => {
      if (ctx.rol !== 'ADMIN' || !ctx.tenantId) {
        throw new Error('Acceso denegado. Se requiere una cuenta ADMIN asociada a un hotel.');
      }

      const existe = await prisma.usuario.findUnique({ where: { email: args.email } });
      if (existe) throw new Error('El correo ya está registrado.');

      const passwordHash = await bcrypt.hash(args.contrasena, 10);

      const nuevoUsuario = await prisma.usuario.create({
        data: {
          nombre:        args.nombre,
          apellidos:     args.apellidos || null,
          email:         args.email,
          password_hash: passwordHash,
          rol:           args.rol,
          tenantId:      ctx.tenantId,
        },
      });

      return {
        ...nuevoUsuario,
        id:       nuevoUsuario.id.toString(),
        tenantId: nuevoUsuario.tenantId ?? null,
        plan:     null,
      };
    },

    // ── editarUsuario ───────────────────────────────────────
    editarUsuario: async (_: any, args: any, ctx: any) => {
      if (ctx.rol !== 'ADMIN' || !ctx.tenantId) {
        throw new Error('Acceso denegado. Se requiere una cuenta ADMIN asociada a un hotel.');
      }

      const datos: any = {};
      if (args.nombre    !== undefined) datos.nombre    = args.nombre;
      if (args.apellidos !== undefined) datos.apellidos = args.apellidos;
      if (args.email     !== undefined) datos.email     = args.email;
      if (args.activo    !== undefined) datos.activo    = args.activo;
      if (args.rol       !== undefined) datos.rol       = args.rol;

      try {
        const usuarioExistente = await prisma.usuario.findFirst({
          where: { id: BigInt(args.id), tenantId: ctx.tenantId },
          select: { id: true },
        });
        if (!usuarioExistente) throw new Error('Usuario no encontrado en este hotel.');
        const u = await prisma.usuario.update({
          where: { id: usuarioExistente.id },
          data:  datos,
        });
        return { ...u, id: u.id.toString(), tenantId: u.tenantId ?? null, plan: null };
      } catch {
        throw new Error('Error al actualizar usuario. Verifica que el ID exista.');
      }
    },

    // ── eliminarUsuario ─────────────────────────────────────
    eliminarUsuario: async (_: any, args: any, ctx: any) => {
      if (ctx.rol !== 'ADMIN' || !ctx.tenantId) {
        throw new Error('Acceso denegado. Se requiere una cuenta ADMIN asociada a un hotel.');
      }

      try {
        const result = await prisma.usuario.deleteMany({
          where: { id: BigInt(args.id), tenantId: ctx.tenantId },
        });
        return result.count === 1;
      } catch {
        throw new Error('Error al eliminar usuario. Verifica que el ID exista.');
      }
    },

    // ── crearTenant (Super-Admin) ───────────────────────────
    crearTenant: async (_: any, args: any, ctx: any) => {
      if (ctx.rol !== 'ADMIN') throw new Error('Acceso denegado. Se requiere rol ADMIN.');
      if (ctx.tenantId !== null) throw new Error('Acceso exclusivo para Super-Admin.');

      const tenant = await prisma.$transaction(async (tx) => {
        const nuevo = await tx.tenant.create({
          data: {
            nombre: args.nombre,
            rfc:    args.rfc   ?? null,
            email:  args.email ?? null,
            plan:   args.plan,
          },
        });

        await tx.tenantWallet.create({
          data: {
            tenantId:      nuevo.id,
            creditos:      args.creditosIniciales ?? 0,
            tiempoHoras:   args.horasIniciales    ?? 0,
            tiempoMinutos: 0,
          },
        });

        return nuevo;
      });

      return {
        id:            tenant.id,
        nombre:        tenant.nombre,
        rfc:           tenant.rfc,
        email:         tenant.email,
        activo:        tenant.activo,
        plan:          planMeta(tenant.plan),
        wallet:        { creditos: args.creditosIniciales ?? 0, tiempoHoras: args.horasIniciales ?? 0, tiempoMinutos: 0 },
        totalUsuarios: 0,
        creadoEn:      tenant.creado_en.toISOString(),
      };
    },

    // ── recargarCreditos (Super-Admin) ──────────────────────
    recargarCreditos: async (_: any, args: { tenantId: number; creditos: number }, ctx: any) => {
      if (ctx.rol !== 'ADMIN') throw new Error('Acceso denegado. Se requiere rol ADMIN.');
      if (args.creditos <= 0) throw new Error('La recarga debe ser mayor a 0.');

      const wallet = await prisma.tenantWallet.update({
        where: { tenantId: args.tenantId },
        data:  { creditos: { increment: args.creditos } },
      });

      return { creditos: wallet.creditos, tiempoHoras: wallet.tiempoHoras, tiempoMinutos: wallet.tiempoMinutos };
    },

    // ── recargarTiempo (Super-Admin) ────────────────────────
    recargarTiempo: async (_: any, args: { tenantId: number; horas: number; minutos: number }, ctx: any) => {
      if (ctx.rol !== 'ADMIN') throw new Error('Acceso denegado. Se requiere rol ADMIN.');

      const actual = await prisma.tenantWallet.findUnique({ where: { tenantId: args.tenantId } });
      if (!actual) throw new Error(`Wallet del tenant ${args.tenantId} no encontrada.`);

      const { horas, minutos } = sumarTiempos(
        actual.tiempoHoras, actual.tiempoMinutos,
        args.horas, args.minutos
      );

      const wallet = await prisma.tenantWallet.update({
        where: { tenantId: args.tenantId },
        data:  { tiempoHoras: horas, tiempoMinutos: minutos },
      });

      return { creditos: wallet.creditos, tiempoHoras: wallet.tiempoHoras, tiempoMinutos: wallet.tiempoMinutos };
    },
  },
};

// =============================================================
// 3. SERVIDOR + CONTEXTO
// =============================================================
const server = new ApolloServer({ typeDefs, resolvers });

startStandaloneServer(server, {
  listen: { port: Number(process.env.PORT || 4001) },
  context: async ({ req }) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace('Bearer ', '');

    if (!token) return { usuarioId: null, rol: null, tenantId: null, plan: null };

    try {
      const decoded = jwt.verify(token, SECRET_KEY) as {
        userId: string;
        rol: string;
        tenantId: number | null;
        plan: string | null;
      };
      return {
        usuarioId: decoded.userId,
        rol:       decoded.rol,
        tenantId:  decoded.tenantId  ?? null,
        hotelId:   decoded.tenantId  ?? null,
        plan:      decoded.plan      ?? null,
      };
    } catch {
      return { usuarioId: null, rol: null, tenantId: null, plan: null };
    }
  },
}).then(({ url }) => {
  console.log(`Auth Service Multi-Tenant SOA listo en: ${url}`);
});

void conectarRabbitMQ().then(() => { emitirLog('INFO', 'Auth service started'); publicar('mensaje.auth.servicio_iniciado', { service: 'auth', timestamp: new Date().toISOString() }); }).catch((error) => console.error('RabbitMQ initialization failed:', error));
