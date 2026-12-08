/**
 * accountability.service.ts
 * ============================================================
 * Middleware AAA – Accountability (Medición + Auditoría)
 *
 * Funciones atómicas (prisma.$transaction) para:
 *   A) Descontar Créditos + registrar log  (descontarCreditos)
 *   B) Descontar Tiempo  + registrar log   (descontarTiempo)
 *   C) Factories de middleware Express      (requireCredits, trackTime)
 *
 * Módulos soportados actualmente:
 *   Créditos → 'facturacion'  |  'reportes'
 *   Tiempo   → 'reservaciones'  |  'sesion'
 *
 * Para agregar nuevos módulos basta con llamar a las funciones
 * con el nombre del módulo correspondiente.
 * ============================================================
 */

import { PrismaClient, TipoMetrica } from '@prisma/client';
import { Request, Response, NextFunction } from 'express';
import type { AuthenticatedUser } from '../types/jwt.types';

const prisma = new PrismaClient();

// ============================================================
// Tipos internos
// ============================================================

interface DescontarCreditosInput {
  tenantId:  number;
  userId:    string;        // BigInt como string
  modulo:    string;
  accion:    string;
  creditos:  number;        // Créditos a descontar (> 0)
  detalle?:  Record<string, unknown>;
}

interface DescontarTiempoInput {
  tenantId: number;
  userId:   string;
  modulo:   string;
  accion:   string;
  class:    string;         // Categoría/tipo de sesión consumida
  hours:    number;         // Horas a descontar (≥ 0)
  minutes:  number;         // Minutos a descontar (0-59)
  detalle?: Record<string, unknown>;
}

interface AccountabilityResult {
  exitoso:         boolean;
  walletActualizado: { creditos?: number; tiempoHoras?: number; tiempoMinutos?: number };
  logId:           number;
}

// ============================================================
// Helper: convertir horas+minutos a minutos totales y viceversa
// ============================================================
function sumarTiempos(
  hBase: number, mBase: number,
  hDelta: number, mDelta: number
): { horas: number; minutos: number } {
  const totalMinutos = hBase * 60 + mBase + hDelta * 60 + mDelta;
  return { horas: Math.floor(totalMinutos / 60), minutos: totalMinutos % 60 };
}

function restarTiempos(
  hBase: number, mBase: number,
  hDelta: number, mDelta: number
): { horas: number; minutos: number; suficiente: boolean } {
  const totalBase  = hBase  * 60 + mBase;
  const totalDelta = hDelta * 60 + mDelta;
  if (totalDelta > totalBase) {
    return { horas: hBase, minutos: mBase, suficiente: false };
  }
  const resto = totalBase - totalDelta;
  return { horas: Math.floor(resto / 60), minutos: resto % 60, suficiente: true };
}

// ============================================================
// A. descontarCreditos (Módulos: facturacion | reportes)
//    Transacción atómica que:
//    1. Lee la wallet con SELECT ... FOR UPDATE (via raw isolation)
//    2. Verifica saldo suficiente
//    3. Descuenta créditos del wallet
//    4. Escribe log inmutable en accountability_logs
// ============================================================
export async function descontarCreditos(
  input: DescontarCreditosInput
): Promise<AccountabilityResult> {
  const { tenantId, userId, modulo, accion, creditos, detalle } = input;

  if (creditos <= 0) throw new Error('El número de créditos a descontar debe ser mayor a 0.');

  return await prisma.$transaction(async (tx) => {
    // Leer wallet con lock de fila (FOR UPDATE) para evitar race conditions
    const wallets = await tx.$queryRaw<Array<{
      id: number;
      creditos: number;
      tiempoHoras: number;
      tiempoMinutos: number;
    }>>`
      SELECT id, creditos, tiempoHoras, tiempoMinutos
      FROM tenant_wallets
      WHERE tenantId = ${tenantId}
      FOR UPDATE
    `;

    if (!wallets.length) {
      throw new Error(`No se encontró cartera (TenantWallet) para el tenant ${tenantId}.`);
    }

    const wallet = wallets[0];

    // Verificar saldo
    if (wallet.creditos < creditos) {
      // Registrar intento fallido en el log sin modificar la wallet
      const log = await tx.accountabilityLog.create({
        data: {
          tenantId,
          userId:   BigInt(userId),
          modulo,
          accion,
          metrica:  TipoMetrica.CREDIT,
          creditos,
          exitoso:  false,
          detalle:  JSON.stringify({ razon: 'Saldo insuficiente', saldoActual: wallet.creditos, ...detalle }),
          fecha:    new Date(),
        },
      });

      return {
        exitoso: false,
        walletActualizado: { creditos: wallet.creditos },
        logId: log.id,
      };
    }

    // Descontar créditos
    const walletActualizada = await tx.tenantWallet.update({
      where:  { tenantId },
      data:   { creditos: { decrement: creditos } },
      select: { creditos: true },
    });

    // Registrar log exitoso
    const log = await tx.accountabilityLog.create({
      data: {
        tenantId,
        userId:   BigInt(userId),
        modulo,
        accion,
        metrica:  TipoMetrica.CREDIT,
        creditos,
        exitoso:  true,
        detalle:  detalle ? JSON.stringify(detalle) : null,
        fecha:    new Date(),
      },
    });

    return {
      exitoso: true,
      walletActualizado: { creditos: walletActualizada.creditos },
      logId: log.id,
    };
  }, {
    // Serializable para evitar condiciones de carrera en saldo concurrente
    isolationLevel: 'Serializable',
    timeout: 10_000,
  });
}

// ============================================================
// B. descontarTiempo (Módulos: reservaciones | sesion)
//    Transacción atómica que:
//    1. Verifica tiempo disponible
//    2. Resta horas+minutos (con normalización)
//    3. Escribe log con class, hours, minutes
// ============================================================
export async function descontarTiempo(
  input: DescontarTiempoInput
): Promise<AccountabilityResult> {
  const { tenantId, userId, modulo, accion, class: clase, hours, minutes, detalle } = input;

  if (hours < 0 || minutes < 0 || minutes > 59) {
    throw new Error('Parámetros de tiempo inválidos. hours >= 0, minutes en [0, 59].');
  }
  if (hours === 0 && minutes === 0) {
    throw new Error('Debe descontar al menos 1 minuto de tiempo.');
  }

  return await prisma.$transaction(async (tx) => {
    const wallets = await tx.$queryRaw<Array<{
      id: number;
      creditos: number;
      tiempoHoras: number;
      tiempoMinutos: number;
    }>>`
      SELECT id, creditos, tiempoHoras, tiempoMinutos
      FROM tenant_wallets
      WHERE tenantId = ${tenantId}
      FOR UPDATE
    `;

    if (!wallets.length) {
      throw new Error(`No se encontró cartera (TenantWallet) para el tenant ${tenantId}.`);
    }

    const wallet = wallets[0];

    const { horas: nuevasHoras, minutos: nuevosMinutos, suficiente } = restarTiempos(
      wallet.tiempoHoras, wallet.tiempoMinutos,
      hours, minutes
    );

    if (!suficiente) {
      const log = await tx.accountabilityLog.create({
        data: {
          tenantId,
          userId:   BigInt(userId),
          modulo,
          accion,
          metrica:  TipoMetrica.TIME,
          class:    clase,
          hours,
          minutes,
          exitoso:  false,
          detalle:  JSON.stringify({
            razon:            'Tiempo insuficiente',
            saldoActualHoras:  wallet.tiempoHoras,
            saldoActualMin:    wallet.tiempoMinutos,
            ...detalle,
          }),
          fecha: new Date(),
        },
      });

      return {
        exitoso: false,
        walletActualizado: { tiempoHoras: wallet.tiempoHoras, tiempoMinutos: wallet.tiempoMinutos },
        logId: log.id,
      };
    }

    // Actualizar wallet
    const walletActualizada = await tx.tenantWallet.update({
      where:  { tenantId },
      data:   { tiempoHoras: nuevasHoras, tiempoMinutos: nuevosMinutos },
      select: { tiempoHoras: true, tiempoMinutos: true },
    });

    // Log inmutable
    const log = await tx.accountabilityLog.create({
      data: {
        tenantId,
        userId:   BigInt(userId),
        modulo,
        accion,
        metrica:  TipoMetrica.TIME,
        class:    clase,
        hours,
        minutes,
        exitoso:  true,
        detalle:  detalle ? JSON.stringify(detalle) : null,
        fecha:    new Date(),
      },
    });

    return {
      exitoso: true,
      walletActualizado: {
        tiempoHoras:   walletActualizada.tiempoHoras,
        tiempoMinutos: walletActualizada.tiempoMinutos,
      },
      logId: log.id,
    };
  }, {
    isolationLevel: 'Serializable',
    timeout: 10_000,
  });
}

// ============================================================
// C.1 requireCredits – Middleware Express que descuenta créditos
//      antes de ejecutar el handler.
//
//  Parámetros:
//    modulo   : 'facturacion' | 'reportes' (o cualquier string)
//    accion   : nombre de la acción, ej. 'TIMBRAR_CFDI'
//    creditos : cuántos créditos cuesta la operación
//
//  Si el saldo es insuficiente → HTTP 402 Payment Required
// ============================================================
export function requireCredits(modulo: string, accion: string, creditos: number) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = (req as any).user as AuthenticatedUser | undefined;

    if (!user) {
      res.status(401).json({ error: 'No autenticado.' });
      return;
    }

    // GOLD con super-admin interno no consume créditos
    if (user.isSuperAdmin) {
      next();
      return;
    }

    // GOLD ilimitado – no descuenta créditos pero sí registra
    if (user.plan === 'GOLD') {
      // Registrar auditoría sin descontar
      await prisma.accountabilityLog.create({
        data: {
          tenantId: user.tenantId!,
          userId:   BigInt(user.userId),
          modulo,
          accion,
          metrica:  TipoMetrica.CREDIT,
          creditos: 0,
          exitoso:  true,
          detalle:  JSON.stringify({ nota: 'Plan GOLD – sin límite de créditos' }),
        },
      }).catch(console.error);
      next();
      return;
    }

    if (!user.tenantId) {
      res.status(403).json({ error: 'Usuario sin tenant asignado.' });
      return;
    }

    try {
      const resultado = await descontarCreditos({
        tenantId: user.tenantId,
        userId:   user.userId,
        modulo,
        accion,
        creditos,
      });

      if (!resultado.exitoso) {
        res.status(402).json({
          error:          `Créditos insuficientes para ejecutar "${accion}" en módulo "${modulo}".`,
          creditosRequeridos: creditos,
          creditosActuales:   resultado.walletActualizado.creditos ?? 0,
          logId:          resultado.logId,
        });
        return;
      }

      // Adjuntar resultado al request para que el handler lo pueda leer
      (req as any).accountabilityCredits = resultado;
      next();
    } catch (error) {
      console.error('[accountability.service] requireCredits:', error);
      res.status(500).json({ error: 'Error al verificar créditos del tenant.' });
    }
  };
}

// ============================================================
// C.2 trackTime – Middleware Express que descuenta tiempo de uso.
//
//  Parámetros:
//    modulo  : 'reservaciones' | 'sesion'
//    accion  : ej. 'CHECK_IN', 'SESION_PORTAL'
//    clase   : categoría del servicio (class en el log)
//    hours   : horas a descontar
//    minutes : minutos a descontar
//
//  Si el tiempo es insuficiente → HTTP 402 Payment Required
// ============================================================
export function trackTime(
  modulo: string,
  accion: string,
  clase: string,
  hours: number,
  minutes: number
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = (req as any).user as AuthenticatedUser | undefined;

    if (!user) {
      res.status(401).json({ error: 'No autenticado.' });
      return;
    }

    if (user.isSuperAdmin || user.plan === 'GOLD') {
      // Super-admin y GOLD no consumen tiempo
      await prisma.accountabilityLog.create({
        data: {
          tenantId: user.tenantId ?? 0,
          userId:   BigInt(user.userId),
          modulo,
          accion,
          metrica: TipoMetrica.TIME,
          class:   clase,
          hours:   0,
          minutes: 0,
          exitoso: true,
          detalle: JSON.stringify({ nota: `Plan ${user.plan ?? 'SUPER-ADMIN'} – sin límite de tiempo` }),
        },
      }).catch(console.error);
      next();
      return;
    }

    if (!user.tenantId) {
      res.status(403).json({ error: 'Usuario sin tenant asignado.' });
      return;
    }

    try {
      const resultado = await descontarTiempo({
        tenantId: user.tenantId,
        userId:   user.userId,
        modulo,
        accion,
        class:    clase,
        hours,
        minutes,
      });

      if (!resultado.exitoso) {
        res.status(402).json({
          error:          `Tiempo insuficiente para "${accion}" en módulo "${modulo}".`,
          tiempoRequerido: { hours, minutes, class: clase },
          saldoActual:    {
            tiempoHoras:   resultado.walletActualizado.tiempoHoras ?? 0,
            tiempoMinutos: resultado.walletActualizado.tiempoMinutos ?? 0,
          },
          logId: resultado.logId,
        });
        return;
      }

      (req as any).accountabilityTime = resultado;
      next();
    } catch (error) {
      console.error('[accountability.service] trackTime:', error);
      res.status(500).json({ error: 'Error al verificar tiempo del tenant.' });
    }
  };
}

// ============================================================
// D. registrarLog – Escritura de auditoría genérica (sin descuento)
//    Útil para acciones de solo lectura que se quieran trazar.
// ============================================================
export async function registrarLog(params: {
  tenantId: number;
  userId:   string;
  modulo:   string;
  accion:   string;
  detalle?: Record<string, unknown>;
}): Promise<number> {
  const log = await prisma.accountabilityLog.create({
    data: {
      tenantId: params.tenantId,
      userId:   BigInt(params.userId),
      modulo:   params.modulo,
      accion:   params.accion,
      metrica:  TipoMetrica.CREDIT,
      creditos: 0,
      exitoso:  true,
      detalle:  params.detalle ? JSON.stringify(params.detalle) : null,
      fecha:    new Date(),
    },
  });
  return log.id;
}

// ============================================================
// E. Helpers de recarga (para el panel Super-Admin)
// ============================================================

/** Recargar créditos a un tenant (suma, no reemplaza) */
export async function recargarCreditos(tenantId: number, creditos: number): Promise<void> {
  if (creditos <= 0) throw new Error('La recarga de créditos debe ser mayor a 0.');
  await prisma.tenantWallet.update({
    where: { tenantId },
    data:  { creditos: { increment: creditos } },
  });
}

/** Recargar tiempo a un tenant (normaliza minutos > 59) */
export async function recargarTiempo(
  tenantId: number,
  hours: number,
  minutes: number
): Promise<void> {
  if (hours < 0 || minutes < 0) throw new Error('Horas y minutos deben ser ≥ 0.');

  const wallet = await prisma.tenantWallet.findUnique({ where: { tenantId } });
  if (!wallet) throw new Error(`TenantWallet no encontrada para tenant ${tenantId}.`);

  const { horas, minutos } = sumarTiempos(
    wallet.tiempoHoras, wallet.tiempoMinutos,
    hours, minutes
  );

  await prisma.tenantWallet.update({
    where: { tenantId },
    data:  { tiempoHoras: horas, tiempoMinutos: minutos },
  });
}
