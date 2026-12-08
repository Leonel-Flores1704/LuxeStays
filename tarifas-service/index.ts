import {authenticate,configuredSecret,resourceId} from '../hotel-security/access.mjs';
import express, { Request, Response } from 'express';
import cors from 'cors';
import http from 'http';
import dotenv from 'dotenv';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq.js';
import { createVersionGuard } from './src/utils/versionGuard.js';

dotenv.config();

// Solucion para serializar BigInt en JSON y GraphQL
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

const prisma = new PrismaClient();
const SECRET_KEY = process.env.JWT_SECRET || '';
const PORT = Number(process.env.PORT || 4006);

// Tasas de impuestos (16% IVA + 3% ISH = 19% Total para Hoteleria en Mexico)
const TASA_IVA = 0.16;
const TASA_ISH = 0.03;
const TASA_IMPUESTOS_TOTAL = 0.19;
const TIPO_CAMBIO_USD = 0.055; // 1 MXN = 0.055 USD

const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];

const app = express();
app.use(cors());
app.use(express.json());

// Helper de calculo unificado
async function calcularTarifaBase(params: {
  habitacionId: number;
  fechaEntrada: string;
  fechaSalida: string;
  codigoCupon?: string;
  huespedes?: number;
}) {
  const { habitacionId, fechaEntrada, fechaSalida, codigoCupon, huespedes = 1 } = params;

  const habitacion = await prisma.habitacion.findUnique({
    where: { id: habitacionId }
  });

  if (!habitacion?.tenantId) {
    throw new Error(`Habitacion con ID ${habitacionId} no encontrada`);
  }

  const precioBase = Number(habitacion.precio);

  const fEntrada = new Date(fechaEntrada);
  const fSalida = new Date(fechaSalida);

  if (isNaN(fEntrada.getTime()) || isNaN(fSalida.getTime())) {
    throw new Error("Fechas invalidas provistas");
  }

  const inicio = new Date(Date.UTC(fEntrada.getUTCFullYear(), fEntrada.getUTCMonth(), fEntrada.getUTCDate()));
  const fin = new Date(Date.UTC(fSalida.getUTCFullYear(), fSalida.getUTCMonth(), fSalida.getUTCDate()));

  if (fin <= inicio) {
    throw new Error("La fecha de salida debe ser posterior a la fecha de entrada");
  }

  const diffMs = fin.getTime() - inicio.getTime();
  const noches = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));

  const temporadas = await prisma.temporada.findMany({
    where: {
      activa: true, tenantId:habitacion.tenantId,
      fechaInicio: { lte: fin },
      fechaFin: { gte: inicio }
    },
    orderBy: { prioridad: 'desc' }
  });

  const desgloseNoches = [];
  let subtotalBase = 0;

  for (let i = 0; i < noches; i++) {
    const fechaNoche = new Date(inicio);
    fechaNoche.setUTCDate(inicio.getUTCDate() + i);

    const fechaIsoStr = fechaNoche.toISOString().split('T')[0]!;
    const diaSemana = DIAS_SEMANA[fechaNoche.getUTCDay()]!;

    let multiplicador = 1.0;
    let temporadaNombre = 'Tarifa Regular';

    for (const temp of temporadas) {
      const tInicio = new Date(temp.fechaInicio);
      const tFin = new Date(temp.fechaFin);

      if (fechaNoche >= tInicio && fechaNoche <= tFin) {
        multiplicador = Number(temp.multiplicador);
        temporadaNombre = temp.nombre;
        break;
      }
    }

    const precioFinalNoche = Math.round(precioBase * multiplicador * 100) / 100;
    subtotalBase += precioFinalNoche;

    desgloseNoches.push({
      fecha: fechaIsoStr,
      diaSemana,
      precioBase,
      multiplicador,
      temporadaNombre,
      precioFinalNoche
    });
  }

  subtotalBase = Math.round(subtotalBase * 100) / 100;

  // Cargo adicional leve por huespedes adicionales (si son mas de 2)
  let cargoHuespedesExtra = 0;
  if (huespedes > 2) {
    cargoHuespedesExtra = Math.round((huespedes - 2) * 200 * noches * 100) / 100;
    subtotalBase += cargoHuespedesExtra;
  }

  // Descuento por cupon
  let descuento = 0;
  let cuponAplicado = null;

  if (codigoCupon) {
    const cupon = await prisma.cupon.findFirst({
      where: { codigo: codigoCupon.toUpperCase(),tenantId:habitacion.tenantId }
    });

    const ahora = new Date();
    if (cupon && cupon.activo && ahora >= cupon.fechaInicio && ahora <= cupon.fechaVencimiento) {
      const usosValidos = !cupon.usosMaximos || cupon.usosActuales < cupon.usosMaximos;
      const montoMinimoValido = !cupon.montoMinimo || subtotalBase >= Number(cupon.montoMinimo);

      if (usosValidos && montoMinimoValido) {
        if (cupon.tipo === 'PORCENTAJE') {
          descuento = subtotalBase * (Number(cupon.valor) / 100);
          if (cupon.descuentoMaximo) {
            descuento = Math.min(descuento, Number(cupon.descuentoMaximo));
          }
        } else {
          descuento = Number(cupon.valor);
        }
        descuento = Math.min(descuento, subtotalBase);
        descuento = Math.round(descuento * 100) / 100;
        cuponAplicado = cupon;
      }
    }
  }

  const subtotalNeto = Math.round((subtotalBase - descuento) * 100) / 100;
  const montoIva = Math.round(subtotalNeto * TASA_IVA * 100) / 100;
  const montoIsh = Math.round(subtotalNeto * TASA_ISH * 100) / 100;
  const impuestosTotal = Math.round((montoIva + montoIsh) * 100) / 100;
  const total = Math.round((subtotalNeto + impuestosTotal) * 100) / 100;

  return {
    habitacionId,
    habitacionNombre: habitacion.nombre,
    noches,
    desgloseNoches,
    subtotalBase,
    descuento,
    cuponAplicado,
    subtotalNeto,
    tasaIva: TASA_IVA,
    montoIva,
    tasaIsh: TASA_ISH,
    montoIsh,
    tasaImpuestosTotal: TASA_IMPUESTOS_TOTAL,
    impuestosTotal,
    total,
    huespedes,
    cargoHuespedesExtra
  };
}

// -------------------------------------------------------------
// ENDPOINTS REST: Versionado v1, v2 y Documentacion
// -------------------------------------------------------------

const calcularGuard = createVersionGuard({
  service: 'tarifas-service',
  endpointName: 'calcular',
  defaultVersion: '1.0'
});

// Manejador v1: Formato plano original ({ subtotal, iva, ish, total })
const handlerCalcularV1 = async (req: Request, res: Response) => {
  try {
    const habitacionId = Number(req.body.habitacionId || req.query.habitacionId);
    const fechaEntrada = String(req.body.fechaEntrada || req.query.fechaEntrada || '');
    const fechaSalida = String(req.body.fechaSalida || req.query.fechaSalida || '');

    if (!habitacionId || !fechaEntrada || !fechaSalida) {
      return res.status(400).json({
        error: 'Parametros requeridos: habitacionId, fechaEntrada, fechaSalida'
      });
    }

    const calc = await calcularTarifaBase({
      habitacionId,
      fechaEntrada,
      fechaSalida
    });

    // Formato original exacto v1
    res.json({
      subtotal: calc.subtotalNeto,
      iva: calc.montoIva,
      ish: calc.montoIsh,
      total: calc.total
    });
  } catch (error: any) {
    emitirLog('ERROR', 'Error en /api/v1/calcular', error.message);
    res.status(500).json({ error: error.message });
  }
};

// Manejador v2: Formato enriquecido con desglose anidado y moneda
const handlerCalcularV2 = async (req: Request, res: Response) => {
  try {
    const habitacionId = Number(req.body.habitacionId || req.query.habitacionId);
    const fechaEntrada = String(req.body.fechaEntrada || req.query.fechaEntrada || '');
    const fechaSalida = String(req.body.fechaSalida || req.query.fechaSalida || '');
    const codigoCupon = (req.body.codigoCupon || req.query.codigoCupon) as string | undefined;
    const moneda = ((req.body.moneda || req.query.moneda || 'MXN') as string).toUpperCase();
    const huespedes = Number(req.body.huespedes || req.query.huespedes || 1);

    if (!habitacionId || !fechaEntrada || !fechaSalida) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_PARAMETERS',
        message: 'habitacionId, fechaEntrada y fechaSalida son obligatorios.'
      });
    }

    if (moneda !== 'MXN' && moneda !== 'USD') {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_CURRENCY',
        message: 'Moneda no soportada. Use MXN o USD.'
      });
    }

    const calc = await calcularTarifaBase({
      habitacionId,
      fechaEntrada,
      fechaSalida,
      codigoCupon,
      huespedes
    });

    const factor = moneda === 'USD' ? TIPO_CAMBIO_USD : 1.0;

    const roundConv = (val: number) => Math.round(val * factor * 100) / 100;

    res.json({
      version: "2.0",
      habitacion: {
        id: calc.habitacionId,
        nombre: calc.habitacionNombre,
        noches: calc.noches,
        huespedes: calc.huespedes
      },
      desglose: {
        base: roundConv(calc.subtotalBase),
        descuentoAplicado: roundConv(calc.descuento),
        subtotalNeto: roundConv(calc.subtotalNeto),
        impuestos: {
          tasaIva: calc.tasaIva,
          iva: roundConv(calc.montoIva),
          tasaIsh: calc.tasaIsh,
          ish: roundConv(calc.montoIsh),
          totalImpuestos: roundConv(calc.impuestosTotal)
        }
      },
      cupon: calc.cuponAplicado ? {
        codigo: calc.cuponAplicado.codigo,
        tipo: calc.cuponAplicado.tipo,
        valor: Number(calc.cuponAplicado.valor)
      } : null,
      totalFinal: roundConv(calc.total),
      moneda,
      meta: {
        timestamp: new Date().toISOString(),
        servicio: "tarifas-service"
      }
    });
  } catch (error: any) {
    emitirLog('ERROR', 'Error en /api/v2/calcular', error.message);
    res.status(500).json({ error: error.message });
  }
};

// Rutas v1 y alias previo
app.all(['/api/v1/calcular', '/api/calcular'], calcularGuard, handlerCalcularV1);

// Rutas v2
app.all('/api/v2/calcular', calcularGuard, handlerCalcularV2);

// Rutas de versiones incompatibles explicitas (v0 / legacy)
app.all(['/api/v0/calcular', '/api/v0/*'], calcularGuard, handlerCalcularV1);

// Endpoint de Documentacion de Contratos de Version
app.get('/api/versiones/docs', (_req: Request, res: Response) => {
  res.json({
    servicio: 'tarifas-service',
    puerto: PORT,
    versionesSoportadas: ['1.0', '2.0'],
    versionRecomendada: '2.0',
    versiones: {
      '1.0': {
        estado: 'DEPRECATED',
        fechaFinSoporte: '2026-12-31',
        rutas: ['/api/v1/calcular', '/api/calcular'],
        metodo: 'GET o POST',
        parametrosRequeridos: ['habitacionId', 'fechaEntrada', 'fechaSalida'],
        headersInyectados: {
          'Deprecation': 'true',
          'Sunset': '2026-12-31',
          'X-API-Warning': 'Esta version v1 es obsoleta; migre a /api/v2'
        },
        formatoRespuesta: {
          subtotal: 'number',
          iva: 'number',
          ish: 'number',
          total: 'number'
        },
        camposDeprecados: ['subtotal directo', 'esquema plano sin moneda ni cupones']
      },
      '2.0': {
        estado: 'ACTIVE',
        rutas: ['/api/v2/calcular'],
        metodo: 'GET o POST',
        parametros: {
          requeridos: ['habitacionId', 'fechaEntrada', 'fechaSalida'],
          opcionales: {
            codigoCupon: 'string (ej. VERANO20)',
            moneda: 'MXN | USD (por defecto MXN)',
            huespedes: 'number (por defecto 1)'
          }
        },
        formatoRespuesta: {
          version: '2.0',
          habitacion: { id: 'number', nombre: 'string', noches: 'number', huespedes: 'number' },
          desglose: {
            base: 'number',
            descuentoAplicado: 'number',
            subtotalNeto: 'number',
            impuestos: { tasaIva: 'number', iva: 'number', tasaIsh: 'number', ish: 'number', totalImpuestos: 'number' }
          },
          cupon: 'object | null',
          totalFinal: 'number',
          moneda: 'MXN | USD'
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
  res.json({ status: 'ok', service: 'tarifas-service', port: PORT });
});

// -------------------------------------------------------------
// ESQUEMA Y RESOLVERS GRAPHQL (Conserva soporte original para Apollo)
// -------------------------------------------------------------
const typeDefs = `#graphql
  type DesgloseNoche {
    fecha: String!
    diaSemana: String!
    precioBase: Float!
    multiplicador: Float!
    temporadaNombre: String
    precioFinalNoche: Float!
  }

  type Temporada {
    id: Int!
    nombre: String!
    descripcion: String
    fechaInicio: String!
    fechaFin: String!
    multiplicador: Float!
    prioridad: Int!
    activa: Boolean!
  }

  type Cupon {
    id: Int!
    codigo: String!
    descripcion: String
    tipo: String!
    valor: Float!
    descuentoMaximo: Float
    montoMinimo: Float
    usosMaximos: Int
    usosActuales: Int!
    fechaInicio: String!
    fechaVencimiento: String!
    activo: Boolean!
  }

  type ResultadoValidacionCupon {
    valido: Boolean!
    mensaje: String!
    cupon: Cupon
    descuentoEstimado: Float
  }

  type CotizacionTarifa {
    habitacionId: Int!
    habitacionNombre: String
    fechaEntrada: String!
    fechaSalida: String!
    noches: Int!
    desgloseNoches: [DesgloseNoche!]!
    subtotalBase: Float!
    cuponAplicado: Cupon
    descuento: Float!
    subtotalNeto: Float!
    tasaIva: Float!
    montoIva: Float!
    tasaIsh: Float!
    montoIsh: Float!
    tasaImpuestosTotal: Float!
    impuestosTotal: Float!
    total: Float!
    moneda: String!
  }

  type Query {
    ping: String!
    cotizarTarifa(
      habitacionId: Int!
      fechaEntrada: String!
      fechaSalida: String!
      codigoCupon: String
    ): CotizacionTarifa!
    validarCupon(codigo: String!, subtotal: Float!, hotelId:Int): ResultadoValidacionCupon!
    obtenerTemporadas(soloActivas: Boolean, hotelId:Int): [Temporada!]!
    obtenerCupones: [Cupon!]!
    obtenerCuponPorCodigo(codigo: String!, hotelId:Int): Cupon
  }

  type Mutation {
    crearTemporada(
      nombre: String!
      descripcion: String
      fechaInicio: String!
      fechaFin: String!
      multiplicador: Float!
      prioridad: Int
    ): Temporada!
    actualizarTemporada(
      id: Int!
      nombre: String
      descripcion: String
      fechaInicio: String
      fechaFin: String
      multiplicador: Float
      prioridad: Int
      activa: Boolean
    ): Temporada!
    eliminarTemporada(id: Int!): Boolean!
    crearCupon(
      codigo: String!
      descripcion: String
      tipo: String!
      valor: Float!
      descuentoMaximo: Float
      montoMinimo: Float
      usosMaximos: Int
      fechaInicio: String
      fechaVencimiento: String!
    ): Cupon!
    actualizarCupon(
      id: Int!
      descripcion: String
      tipo: String
      valor: Float
      descuentoMaximo: Float
      montoMinimo: Float
      usosMaximos: Int
      fechaVencimiento: String
      activo: Boolean
    ): Cupon!
    eliminarCupon(id: Int!): Boolean!
    aplicarUsoCupon(codigo: String!): Boolean!
  }
`;

function queryHotel(context:{rol:string;tenantId:number|null}, hotelId?:number) {
  return (context.rol==='ADMIN' ? context.tenantId : resourceId(hotelId) ?? context.tenantId) ?? -1;
}

const resolvers = {
  Query: {
    ping: () => 'Servicio SOA de Tarifas, Impuestos (19% IVA/ISH) y Cupones en ejecucion',
    cotizarTarifa: async (_: any, args: { habitacionId: number; fechaEntrada: string; fechaSalida: string; codigoCupon?: string }) => {
      const calc = await calcularTarifaBase({
        habitacionId: args.habitacionId,
        fechaEntrada: args.fechaEntrada,
        fechaSalida: args.fechaSalida,
        codigoCupon: args.codigoCupon
      });

      return {
        habitacionId: calc.habitacionId,
        habitacionNombre: calc.habitacionNombre,
        fechaEntrada: args.fechaEntrada,
        fechaSalida: args.fechaSalida,
        noches: calc.noches,
        desgloseNoches: calc.desgloseNoches,
        subtotalBase: calc.subtotalBase,
        cuponAplicado: calc.cuponAplicado,
        descuento: calc.descuento,
        subtotalNeto: calc.subtotalNeto,
        tasaIva: calc.tasaIva,
        montoIva: calc.montoIva,
        tasaIsh: calc.tasaIsh,
        montoIsh: calc.montoIsh,
        tasaImpuestosTotal: calc.tasaImpuestosTotal,
        impuestosTotal: calc.impuestosTotal,
        total: calc.total,
        moneda: 'MXN'
      };
    },
    validarCupon: async (_: any, args: { codigo: string; subtotal: number; hotelId?:number }, context:any) => {
      const cupon = await prisma.cupon.findFirst({
        where: { codigo: args.codigo.toUpperCase(),tenantId:queryHotel(context,args.hotelId) }
      });

      if (!cupon) {
        return { valido: false, mensaje: "Codigo de cupon no encontrado", cupon: null, descuentoEstimado: 0 };
      }

      if (!cupon.activo) {
        return { valido: false, mensaje: "Este cupon ha sido desactivado", cupon: null, descuentoEstimado: 0 };
      }

      const ahora = new Date();
      if (ahora < cupon.fechaInicio) {
        return { valido: false, mensaje: "Este cupon aun no entra en vigencia", cupon: null, descuentoEstimado: 0 };
      }

      if (ahora > cupon.fechaVencimiento) {
        return { valido: false, mensaje: "Este cupon ha expirado", cupon: null, descuentoEstimado: 0 };
      }

      if (cupon.usosMaximos && cupon.usosActuales >= cupon.usosMaximos) {
        return { valido: false, mensaje: "Este cupon ha alcanzado el limite de usos permitidos", cupon: null, descuentoEstimado: 0 };
      }

      if (cupon.montoMinimo && args.subtotal < Number(cupon.montoMinimo)) {
        return {
          valido: false,
          mensaje: `El monto minimo de reservacion para este cupon es de $${Number(cupon.montoMinimo).toFixed(2)} MXN`,
          cupon,
          descuentoEstimado: 0
        };
      }

      let descuentoEstimado = 0;
      if (cupon.tipo === 'PORCENTAJE') {
        descuentoEstimado = args.subtotal * (Number(cupon.valor) / 100);
        if (cupon.descuentoMaximo) {
          descuentoEstimado = Math.min(descuentoEstimado, Number(cupon.descuentoMaximo));
        }
      } else {
        descuentoEstimado = Number(cupon.valor);
      }
      descuentoEstimado = Math.min(descuentoEstimado, args.subtotal);
      descuentoEstimado = Math.round(descuentoEstimado * 100) / 100;

      return {
        valido: true,
        mensaje: "Cupon valido y listo para aplicar",
        cupon,
        descuentoEstimado
      };
    },
    obtenerTemporadas: async (_: any, args: { soloActivas?: boolean; hotelId?:number }, context:any) => {
      const where = {tenantId:queryHotel(context,args.hotelId), ...(args.soloActivas ? {activa:true} : {})};
      return await prisma.temporada.findMany({
        where,
        orderBy: [{ prioridad: 'desc' }, { fechaInicio: 'asc' }]
      });
    },
    obtenerCupones: async (_: any, __: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Se requiere rol ADMIN");
      }
      return await prisma.cupon.findMany({
        where:{tenantId:context.tenantId}, orderBy: { creado_en: 'desc' }
      });
    },
    obtenerCuponPorCodigo: async (_: any, args: { codigo: string;hotelId?:number }, context:any) => {
      return await prisma.cupon.findFirst({
        where: { codigo: args.codigo.toUpperCase(),tenantId:queryHotel(context,args.hotelId) }
      });
    }
  },
  Mutation: {
    crearTemporada: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Solo administradores pueden crear temporadas");
      }
      return await prisma.temporada.create({
        data: {
          tenantId:context.tenantId, nombre: args.nombre,
          descripcion: args.descripcion,
          fechaInicio: new Date(args.fechaInicio),
          fechaFin: new Date(args.fechaFin),
          multiplicador: args.multiplicador,
          prioridad: args.prioridad ?? 1,
          activa: true
        }
      });
    },
    actualizarTemporada: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Solo administradores pueden modificar temporadas");
      }
      const dataToUpdate: any = {};
      if (args.nombre !== undefined) dataToUpdate.nombre = args.nombre;
      if (args.descripcion !== undefined) dataToUpdate.descripcion = args.descripcion;
      if (args.fechaInicio !== undefined) dataToUpdate.fechaInicio = new Date(args.fechaInicio);
      if (args.fechaFin !== undefined) dataToUpdate.fechaFin = new Date(args.fechaFin);
      if (args.multiplicador !== undefined) dataToUpdate.multiplicador = args.multiplicador;
      if (args.prioridad !== undefined) dataToUpdate.prioridad = args.prioridad;
      if (args.activa !== undefined) dataToUpdate.activa = args.activa;

      return await prisma.temporada.update({
        where: { id: args.id, tenantId:context.tenantId },
        data: dataToUpdate
      });
    },
    eliminarTemporada: async (_: any, args: { id: number }, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Solo administradores pueden eliminar temporadas");
      }
      await prisma.temporada.update({ where: { id: args.id, tenantId:context.tenantId },data:{activa:false} });
      return true;
    },
    crearCupon: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Solo administradores pueden crear cupones");
      }
      return await prisma.cupon.create({
        data: {
          tenantId:context.tenantId, codigo: args.codigo.toUpperCase().trim(),
          descripcion: args.descripcion,
          tipo: args.tipo,
          valor: args.valor,
          descuentoMaximo: args.descuentoMaximo,
          montoMinimo: args.montoMinimo ?? 0.00,
          usosMaximos: args.usosMaximos ?? 100,
          usosActuales: 0,
          fechaInicio: args.fechaInicio ? new Date(args.fechaInicio) : new Date(),
          fechaVencimiento: new Date(args.fechaVencimiento),
          activo: true
        }
      });
    },
    actualizarCupon: async (_: any, args: any, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Solo administradores pueden editar cupones");
      }
      const dataToUpdate: any = {};
      if (args.descripcion !== undefined) dataToUpdate.descripcion = args.descripcion;
      if (args.tipo !== undefined) dataToUpdate.tipo = args.tipo;
      if (args.valor !== undefined) dataToUpdate.valor = args.valor;
      if (args.descuentoMaximo !== undefined) dataToUpdate.descuentoMaximo = args.descuentoMaximo;
      if (args.montoMinimo !== undefined) dataToUpdate.montoMinimo = args.montoMinimo;
      if (args.usosMaximos !== undefined) dataToUpdate.usosMaximos = args.usosMaximos;
      if (args.fechaVencimiento !== undefined) dataToUpdate.fechaVencimiento = new Date(args.fechaVencimiento);
      if (args.activo !== undefined) dataToUpdate.activo = args.activo;

      return await prisma.cupon.update({
        where: { id: args.id, tenantId:context.tenantId },
        data: dataToUpdate
      });
    },
    eliminarCupon: async (_: any, args: { id: number }, context: any) => {
      if (context.rol !== 'ADMIN' || !context.tenantId) {
        throw new Error("Acceso Denegado: Solo administradores pueden eliminar cupones");
      }
      await prisma.cupon.update({ where: { id: args.id, tenantId:context.tenantId },data:{activo:false} });
      return true;
    },
    aplicarUsoCupon: async (_: any, args: { codigo: string },context:any) => {
      if(context.rol!=='ADMIN'||!context.tenantId) throw new Error('Acceso denegado');
      const codigo=args.codigo.trim().toUpperCase();
      const updated=await prisma.$executeRaw`UPDATE cupones SET usosActuales=usosActuales+1
        WHERE codigo=${codigo} AND tenantId=${context.tenantId} AND activo=1 AND NOW() BETWEEN fechaInicio AND fechaVencimiento
        AND (usosMaximos IS NULL OR usosActuales<usosMaximos)`;
      return updated===1;
    }
  },
  Temporada: {
    multiplicador: (parent: any) => parseFloat(parent.multiplicador.toString()),
    fechaInicio: (parent: any) => new Date(parent.fechaInicio).toISOString(),
    fechaFin: (parent: any) => new Date(parent.fechaFin).toISOString()
  },
  Cupon: {
    valor: (parent: any) => parseFloat(parent.valor.toString()),
    descuentoMaximo: (parent: any) => parent.descuentoMaximo ? parseFloat(parent.descuentoMaximo.toString()) : null,
    montoMinimo: (parent: any) => parent.montoMinimo ? parseFloat(parent.montoMinimo.toString()) : 0,
    fechaInicio: (parent: any) => new Date(parent.fechaInicio).toISOString(),
    fechaVencimiento: (parent: any) => new Date(parent.fechaVencimiento).toISOString()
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
        const actor=configuredSecret(SECRET_KEY) ? await authenticate(req.headers.authorization,
          token=>jwt.verify(token,SECRET_KEY,{algorithms:['HS256']}),id=>prisma.usuario.findUnique({where:{id}})) : null;
        const hotels=actor?.tenantId ? await prisma.$queryRaw<{id:number}[]>`SELECT id FROM tenants WHERE id=${actor.tenantId} AND activo=1` : [];
        return {usuarioId:actor?.id.toString(),rol:actor?.role??'GUEST',tenantId:hotels[0]?.id??null};
      }
    })
  );

  const httpServer = http.createServer(app);

  httpServer.listen(PORT, () => {
    console.log(`===============================================`);
    console.log(`  Servicio SOA de Tarifas e Impuestos`);
    console.log(`  GraphQL: http://localhost:${PORT}/`);
    console.log(`  REST v1: http://localhost:${PORT}/api/v1/calcular`);
    console.log(`  REST v2: http://localhost:${PORT}/api/v2/calcular`);
    console.log(`  Docs:    http://localhost:${PORT}/api/versiones/docs`);
    console.log(`===============================================`);

    conectarRabbitMQ().catch((err) => {
      console.warn('[tarifas-service] RabbitMQ no disponible al iniciar:', err?.message || err);
    });
  });
}

iniciarServidor().catch(err => {
  console.error("Error al iniciar tarifas-service:", err);
});
