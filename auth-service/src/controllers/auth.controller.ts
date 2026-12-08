import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type { JwtPayload, Plan } from '../types/jwt.types';

const prisma = new PrismaClient();
const JWT_EXPIRES = process.env.JWT_EXPIRES ?? '24h';

// ============================================================
// Metadatos visuales por plan – usados en la vista Super-Admin
// ============================================================
const PLAN_META: Record<Plan, { tag: string; color: string }> = {
  GOLD:   { tag: 'Dorado',    color: '#D4AF37' },
  SILVER: { tag: 'Plateado',  color: '#C0C0C0' },
  BRONZE: { tag: 'Bronceado', color: '#CD7F32' },
};

// ============================================================
// Helper: construye el JWT con el payload Multi-Tenant
// ============================================================
function firmarToken(payload: Omit<JwtPayload, 'iat' | 'exp'>): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || /cambiar|change.?me/i.test(secret)) {
    throw new Error('Configura JWT_SECRET con un secreto nuevo de al menos 32 caracteres.');
  }
  return jwt.sign(payload, secret, { expiresIn: JWT_EXPIRES } as jwt.SignOptions);
}

// ============================================================
// POST /api/auth/login
// ============================================================
export async function login(req: Request, res: Response): Promise<void> {
  try {
    const { email, contrasena } = req.body as { email?: string; contrasena?: string };

    if (!email || !contrasena) {
      res.status(400).json({ error: 'Se requieren email y contraseña.' });
      return;
    }

    // Incluir el tenant para leer el plan en una sola consulta
    const usuario = await prisma.usuario.findUnique({
      where: { email },
      include: {
        tenant: {
          select: { id: true, plan: true, activo: true },
        },
      },
    });

    if (!usuario || !usuario.activo) {
      res.status(401).json({ error: 'Credenciales inválidas.' });
      return;
    }

    const valido = await bcrypt.compare(contrasena, usuario.password_hash);
    if (!valido) {
      res.status(401).json({ error: 'Credenciales inválidas.' });
      return;
    }

    if (usuario.tenant && !usuario.tenant.activo) {
      res.status(403).json({ error: 'El tenant asociado está inactivo. Contacte al administrador.' });
      return;
    }

    // ── Payload Multi-Tenant ──────────────────────────────────
    const payload: Omit<JwtPayload, 'iat' | 'exp'> = {
      userId:   usuario.id.toString(),
      rol:      usuario.rol as 'ADMIN' | 'HUESPED',
      tenantId: usuario.tenant?.id ?? null,
      plan:     (usuario.tenant?.plan as Plan) ?? null,
    };

    const token = firmarToken(payload);

    res.status(200).json({
      token,
      usuario: {
        id:       usuario.id.toString(),
        nombre:   usuario.nombre,
        apellidos: usuario.apellidos,
        email:    usuario.email,
        rol:      usuario.rol,
        tenantId: payload.tenantId,
        plan:     payload.plan,
      },
    });
  } catch (error) {
    console.error('[auth.controller] login:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}

// ============================================================
// POST /api/auth/registro
// ============================================================
export async function registro(req: Request, res: Response): Promise<void> {
  try {
    const { nombre, apellidos, email, contrasena, tenantId, nombreHotel, plan } = req.body as {
      nombre?: string;
      apellidos?: string;
      email?: string;
      contrasena?: string;
      tenantId?: number;
      nombreHotel?: string;
      plan?: Plan;
    };

    if (!nombre || !email || !contrasena) {
      res.status(400).json({ error: 'Faltan campos requeridos: nombre, email, contrasena.' });
      return;
    }

    const existe = await prisma.usuario.findUnique({ where: { email } });
    if (existe) {
      res.status(409).json({ error: 'El correo ya está registrado.' });
      return;
    }

    let finalTenantId: number | null = null;
    let finalPlan: Plan | null = null;
    let userRole: 'ADMIN' | 'HUESPED' = 'HUESPED';

    // Flujo B2B SaaS: registro de nuevo Hotel/Tenant
    if (nombreHotel && plan) {
      const planesValidos: Plan[] = ['GOLD', 'SILVER', 'BRONZE'];
      if (!planesValidos.includes(plan)) {
        res.status(400).json({ error: `Plan inválido. Opciones: ${planesValidos.join(', ')}` });
        return;
      }

      let creditos = 0;
      let tiempoHoras = 0;
      if (plan === 'GOLD') { creditos = 1000; tiempoHoras = 100; }
      else if (plan === 'SILVER') { creditos = 100; tiempoHoras = 20; }
      else if (plan === 'BRONZE') { creditos = 0; tiempoHoras = 5; }

      const nuevoTenant = await prisma.$transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: {
            nombre: nombreHotel,
            email,
            plan,
          },
        });
        await tx.tenantWallet.create({
          data: {
            tenantId: t.id,
            creditos,
            tiempoHoras,
            tiempoMinutos: 0,
          },
        });
        return t;
      });

      finalTenantId = nuevoTenant.id;
      finalPlan = nuevoTenant.plan as Plan;
      userRole = 'ADMIN';
    } else if (tenantId) {
      const tenantData = await prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, plan: true, activo: true },
      });
      if (!tenantData) {
        res.status(404).json({ error: `Tenant con id ${tenantId} no encontrado.` });
        return;
      }
      finalTenantId = tenantData.id;
      finalPlan = tenantData.plan as Plan;
    }

    const passwordHash = await bcrypt.hash(contrasena, 12);

    const nuevoUsuario = await prisma.usuario.create({
      data: {
        nombre,
        apellidos: apellidos ?? null,
        email,
        password_hash: passwordHash,
        rol: userRole,
        tenantId: finalTenantId,
      },
    });

    const payload: Omit<JwtPayload, 'iat' | 'exp'> = {
      userId:   nuevoUsuario.id.toString(),
      rol:      nuevoUsuario.rol as 'ADMIN' | 'HUESPED',
      tenantId: finalTenantId,
      plan:     finalPlan,
    };

    const token = firmarToken(payload);

    res.status(201).json({
      token,
      usuario: {
        id:       nuevoUsuario.id.toString(),
        nombre:   nuevoUsuario.nombre,
        email:    nuevoUsuario.email,
        rol:      nuevoUsuario.rol,
        tenantId: payload.tenantId,
        plan:     payload.plan,
      },
    });
  } catch (error) {
    console.error('[auth.controller] registro:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}

// ============================================================
// GET /api/admin/tenants  –  Vista Super-Admin de Clientes
// Query params opcionales: ?plan=GOLD | SILVER | BRONZE
// ============================================================
export async function listarTenants(req: Request, res: Response): Promise<void> {
  try {
    const { plan } = req.query as { plan?: string };

    // Validar filtro de plan
    const planesValidos: Plan[] = ['GOLD', 'SILVER', 'BRONZE'];
    const planFiltro = plan && planesValidos.includes(plan.toUpperCase() as Plan)
      ? (plan.toUpperCase() as Plan)
      : undefined;

    const tenants = await prisma.tenant.findMany({
      where: planFiltro ? { plan: planFiltro } : undefined,
      orderBy: { creado_en: 'desc' },
      include: {
        wallet: {
          select: { creditos: true, tiempoHoras: true, tiempoMinutos: true },
        },
        _count: {
          select: { usuarios: true },
        },
      },
    });

    // Enriquecer con metadatos visuales para el frontend
    const resultado = tenants.map((t) => ({
      id:        t.id,
      nombre:    t.nombre,
      rfc:       t.rfc,
      email:     t.email,
      activo:    t.activo,
      creadoEn:  t.creado_en,
      plan: {
        valor: t.plan,
        ...PLAN_META[t.plan as Plan],
      },
      wallet: t.wallet ?? { creditos: 0, tiempoHoras: 0, tiempoMinutos: 0 },
      totalUsuarios: t._count.usuarios,
    }));

    res.status(200).json({ total: resultado.length, tenants: resultado });
  } catch (error) {
    console.error('[auth.controller] listarTenants:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}

// ============================================================
// POST /api/admin/tenants  –  Crear nuevo Tenant
// ============================================================
export async function crearTenant(req: Request, res: Response): Promise<void> {
  try {
    const { nombre, rfc, email, plan, creditosIniciales, horasIniciales } = req.body as {
      nombre?: string;
      rfc?: string;
      email?: string;
      plan?: Plan;
      creditosIniciales?: number;
      horasIniciales?: number;
    };

    if (!nombre || !plan) {
      res.status(400).json({ error: 'Se requieren nombre y plan (GOLD | SILVER | BRONZE).' });
      return;
    }

    const planesValidos: Plan[] = ['GOLD', 'SILVER', 'BRONZE'];
    if (!planesValidos.includes(plan)) {
      res.status(400).json({ error: `Plan inválido. Use: ${planesValidos.join(', ')}` });
      return;
    }

    // Crear Tenant + Wallet en transacción
    const tenant = await prisma.$transaction(async (tx) => {
      const nuevoTenant = await tx.tenant.create({
        data: { nombre, rfc: rfc ?? null, email: email ?? null, plan },
      });

      await tx.tenantWallet.create({
        data: {
          tenantId:      nuevoTenant.id,
          creditos:      creditosIniciales ?? 0,
          tiempoHoras:   horasIniciales ?? 0,
          tiempoMinutos: 0,
        },
      });

      return nuevoTenant;
    });

    res.status(201).json({
      mensaje: 'Tenant creado exitosamente.',
      tenant: {
        id:    tenant.id,
        nombre: tenant.nombre,
        plan: { valor: tenant.plan, ...PLAN_META[tenant.plan as Plan] },
      },
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      res.status(409).json({ error: 'RFC o email ya registrado en otro tenant.' });
      return;
    }
    console.error('[auth.controller] crearTenant:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}
