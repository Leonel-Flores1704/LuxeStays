/**
 * authorizePlan.middleware.ts
 * ============================================================
 * Middleware AAA – Authorization
 *
 * Uso en cualquier microservicio Express:
 *
 *   import { verifyToken, requirePlan, requireRole } from './authorizePlan.middleware';
 *
 *   // Proteger ruta – solo GOLD y SILVER pueden acceder:
 *   router.post('/timbrar', verifyToken, requirePlan(['GOLD', 'SILVER']), handler);
 *
 *   // Special Functions (bloquea BRONZE):
 *   router.get('/reporte-avanzado', verifyToken, requirePlan(['GOLD', 'SILVER']), handler);
 *
 *   // Límite de reservaciones para BRONZE:
 *   router.post('/reservaciones', verifyToken, bronzeReservacionGuard, handler);
 * ============================================================
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import type { JwtPayload, Plan, AuthenticatedUser } from '../types/jwt.types';

const prisma = new PrismaClient();

// ── Reglas de negocio BRONZE ─────────────────────────────────
const BRONZE_LIMITS = {
  MAX_RESERVACIONES_ACTIVAS: 3,  // Máximo de reservaciones simultáneas activas
  MAX_DIAS_POR_RESERVACION: 7,   // Máximo de noches permitidas por reservación
} as const;

// ============================================================
// 1. verifyToken – Autentica el Bearer JWT y puebla req.user
// ============================================================
export function verifyToken(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

  if (!token) {
    res.status(401).json({ error: 'Token de autenticación requerido.' });
    return;
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || '', { algorithms: ['HS256'] }) as JwtPayload;

    // Enriquecer con campos calculados
    const user: AuthenticatedUser = {
      ...decoded,
      isSuperAdmin: decoded.rol === 'ADMIN' && decoded.tenantId === null,
      hasFullAccess: decoded.plan === 'GOLD' || (decoded.rol === 'ADMIN' && decoded.tenantId === null),
    };

    (req as any).user = user;
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token expirado. Inicia sesión nuevamente.' });
    } else {
      res.status(401).json({ error: 'Token inválido.' });
    }
  }
}

// ============================================================
// 2. requireRole – Verifica el Rol (ADMIN | HUESPED)
// ============================================================
export function requireRole(roles: Array<'ADMIN' | 'HUESPED'>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as any).user as AuthenticatedUser | undefined;

    if (!user) {
      res.status(401).json({ error: 'No autenticado.' });
      return;
    }

    if (!roles.includes(user.rol)) {
      res.status(403).json({
        error: `Acceso denegado. Se requiere rol: ${roles.join(' o ')}.`,
        rolActual: user.rol,
      });
      return;
    }

    next();
  };
}

// ============================================================
// 3. requirePlan – Authorization por plan del Tenant
//
//    Reglas de negocio:
//    • GOLD   → acceso ilimitado a todo
//    • SILVER → acceso parcial (el caller controla qué rutas
//               expone, puede combinar con requireCredits)
//    • BRONZE → bloqueado de Special Functions (HTTP 403)
//
//    Uso:
//      requirePlan(['GOLD', 'SILVER'])  → bloquea BRONZE
//      requirePlan(['GOLD'])            → solo GOLD
// ============================================================
export function requirePlan(planesPermitidos: Plan[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as any).user as AuthenticatedUser | undefined;

    if (!user) {
      res.status(401).json({ error: 'No autenticado.' });
      return;
    }

    // Super-Admin interno sin tenant tiene acceso total
    if (user.isSuperAdmin) {
      next();
      return;
    }

    if (!user.plan) {
      res.status(403).json({
        error: 'Usuario sin plan asignado. Contacte al administrador.',
      });
      return;
    }

    if (!planesPermitidos.includes(user.plan)) {
      // Mensaje diferenciado para BRONZE
      const esBronze = user.plan === 'BRONZE';
      res.status(403).json({
        error: esBronze
          ? 'Esta funcionalidad no está disponible en la Edición Básica (BRONZE). Actualice su plan.'
          : `Acceso denegado. Su plan (${user.plan}) no incluye esta función.`,
        planActual:      user.plan,
        planesRequeridos: planesPermitidos,
        ...(esBronze && { upgradeUrl: '/api/admin/tenants/upgrade' }),
      });
      return;
    }

    next();
  };
}

// ============================================================
// 4. bronzeReservacionGuard – Límites específicos BRONZE
//    • Máximo de reservaciones activas simultáneas
//    • Máximo de días por reservación
//    Se debe montar ANTES del handler de creación de reservación.
// ============================================================
export async function bronzeReservacionGuard(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const user = (req as any).user as AuthenticatedUser | undefined;

  if (!user) {
    res.status(401).json({ error: 'No autenticado.' });
    return;
  }

  // Solo aplica restricciones a BRONZE; los demás pasan libremente
  if (user.plan !== 'BRONZE' || user.isSuperAdmin) {
    next();
    return;
  }

  try {
    // ── Restricción 1: máximo de reservaciones activas ──────
    const reservacionesActivas = await prisma.reservacion.count({
      where: {
        usuarioId: BigInt(user.userId),
        estado: { in: ['APARTADA', 'CONFIRMADA', 'ACTIVA'] },
      },
    });

    if (reservacionesActivas >= BRONZE_LIMITS.MAX_RESERVACIONES_ACTIVAS) {
      res.status(403).json({
        error: `La Edición Básica (BRONZE) permite máximo ${BRONZE_LIMITS.MAX_RESERVACIONES_ACTIVAS} reservaciones activas simultáneas.`,
        planActual:        user.plan,
        reservacionesActivas,
        limitePermitido:   BRONZE_LIMITS.MAX_RESERVACIONES_ACTIVAS,
      });
      return;
    }

    // ── Restricción 2: máximo de días por reservación ───────
    const { fechaEntrada, fechaSalida } = req.body as {
      fechaEntrada?: string;
      fechaSalida?: string;
    };

    if (fechaEntrada && fechaSalida) {
      const entrada = new Date(fechaEntrada);
      const salida  = new Date(fechaSalida);

      if (isNaN(entrada.getTime()) || isNaN(salida.getTime())) {
        res.status(400).json({ error: 'Fechas de reservación inválidas.' });
        return;
      }

      const msEnDia = 1000 * 60 * 60 * 24;
      const noches  = Math.ceil((salida.getTime() - entrada.getTime()) / msEnDia);

      if (noches > BRONZE_LIMITS.MAX_DIAS_POR_RESERVACION) {
        res.status(403).json({
          error: `La Edición Básica (BRONZE) permite reservaciones de máximo ${BRONZE_LIMITS.MAX_DIAS_POR_RESERVACION} noches.`,
          planActual:     user.plan,
          nochesIntento:  noches,
          limitePermitido: BRONZE_LIMITS.MAX_DIAS_POR_RESERVACION,
        });
        return;
      }
    }

    next();
  } catch (error) {
    console.error('[authorizePlan.middleware] bronzeReservacionGuard:', error);
    res.status(500).json({ error: 'Error al validar límites del plan.' });
  }
}

// ============================================================
// 5. requireSuperAdmin – Solo el ADMIN interno sin tenant
// ============================================================
export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = (req as any).user as AuthenticatedUser | undefined;

  if (!user || !user.isSuperAdmin) {
    res.status(403).json({ error: 'Acceso exclusivo para Super-Admin.' });
    return;
  }
  next();
}
