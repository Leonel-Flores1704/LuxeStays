import { queueNotice, deliverNotices } from '../hotel-security/notification-queue.mjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq.js';
import { ApolloServer } from '@apollo/server';
import type { IncomingMessage } from 'node:http';
import { startReservationServer } from './src/utils/reservationHttp.js';
import { quoteReservation, ReservationRequestError } from './src/utils/reservationServices.js';
import { HttpError, NetworkError, TimeoutError, UpstreamResponseError } from './src/utils/resilientClient.js';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { existsSync } from 'node:fs';
import { authenticate, configuredSecret } from '../hotel-security/access.mjs';
if (existsSync('.env')) process.loadEnvFile('.env');
import { GraphQLError } from 'graphql';

// Solución para serializar BigInt
(BigInt.prototype as any).toJSON = function () {
    return this.toString();
};

const prisma = new PrismaClient();
// Mismo secreto que el Servicio de Auth



interface ReservationContext {
    usuarioId: string | null;
    rol: string | null;
    tenantId: number | null;
    hotelId: number | null;
    paymentReservationId?: number;
}

function hotelActivo(context: ReservationContext, hotelId?: number) {
    const id = context.rol === 'ADMIN' ? context.hotelId : hotelId ?? context.hotelId;
    if (!id) {
        throw new GraphQLError('Selecciona el hotel para gestionar esta reservación.');
    }
    return id;
}

function parsearFechas(fechaEntrada: string, fechaSalida: string) {
    const entrada = new Date(fechaEntrada);
    const salida = new Date(fechaSalida);
    if (Number.isNaN(entrada.getTime()) || Number.isNaN(salida.getTime()) || salida <= entrada) {
        throw new GraphQLError('Las fechas de entrada y salida no son válidas.');
    }
    return { entrada, salida };
}

async function validarDisponibilidad(
    db: any,
    habitacionId: number,
    entrada: Date,
    salida: Date,
    excludeId?: number
) {
    const traslape = await db.reservacion.findFirst({
        where: {
            habitacionId,
            OR: [{ estado: { in: ['CONFIRMADA','EN_CURSO'] } }, { estado:'APARTADA', expiracionPago:{gt:new Date()} }],
            ...(excludeId ? { id: { not: excludeId } } : {}),
            AND: [
                { fechaEntrada: { lt: salida } },
                { fechaSalida: { gt: entrada } },
            ],
        },
    });
    if (traslape) {
        throw new GraphQLError('Conflicto de disponibilidad: la habitación ya está reservada en esas fechas.');
    }
}

// 1. ESQUEMA GRAPHQL
const typeDefs = `#graphql
  type Reservacion {
    id: Int!
    hotelId: Int!
    usuarioId: String!
    habitacionId: Int!
    usuarioNombre: String!
    usuarioEmail: String!
    habitacionNombre: String!
    montoTotal: Float!
    fechaEntrada: String!
    fechaSalida: String!
    estado: String!
    expiracionPago: String!
    checkInAt: String
  }

  type Query {
    obtenerMisReservaciones(hotelId: Int): [Reservacion!]!
    verificarTimeouts: [Reservacion!]!
  }

  type Mutation {
    iniciarReservacion(habitacionId: Int!, fechaEntrada: String!, fechaSalida: String!, hotelId: Int, usuarioId: String, codigoCupon: String, totalAceptado: Float): Reservacion!
    actualizarEstadoReservacion(id: Int!, estado: String!): Reservacion!
    cancelarReservacion(id: Int!, hotelId: Int): Reservacion!
    registrarCheckIn(id: Int!): Reservacion!
  }
`;

// 2. RESOLVERS
const resolvers = {
    Query: {
        obtenerMisReservaciones: async (_: any, args: any, context: any) => {
            if (!context.usuarioId) {
                throw new Error("Acceso Denegado: Debes iniciar sesión");
            }
            const tenantId = hotelActivo(context, args.hotelId);
            if (context.rol === 'ADMIN') {
                return prisma.reservacion.findMany({ where: { tenantId } });
            } else {
                return prisma.reservacion.findMany({
                    where: { tenantId, usuarioId: BigInt(context.usuarioId) }
                });
            }
        },
        // Opcional: Busca reservaciones apartadas vencidas y las cancela
        verificarTimeouts: async (_: any, __: any, context: any) => {
            if (context.rol !== 'ADMIN' || !context.hotelId) {
                throw new GraphQLError('Acceso denegado para verificar reservaciones vencidas.');
            }
            const expiradas = await prisma.reservacion.findMany({
                where: {
                    tenantId: context.hotelId,
                    estado: 'APARTADA',
                    expiracionPago: { lt: new Date() }
                }
            });
            
            if (expiradas.length > 0) {
                await prisma.reservacion.updateMany({
                    where: {
                        tenantId: context.hotelId,
                        id: { in: expiradas.map(r => r.id) }, estado:'APARTADA', expiracionPago:{lte:new Date()},
                    },
                    data: { estado: 'CANCELADA' }
                });
            }

            return expiradas;
        }
    },
    Reservacion: {
        hotelId: (parent: any) => parent.tenantId,
        usuarioId: (parent: any) => parent.usuarioId.toString(),
        usuarioNombre: async (parent: any) => {
            if (parent.usuarioNombre) return parent.usuarioNombre;
            const usuario = await prisma.usuario.findFirst({
                where: { id: parent.usuarioId, tenantId: parent.tenantId },
                select: { nombre: true, apellidos: true },
            });
            return usuario ? [usuario.nombre, usuario.apellidos].filter(Boolean).join(' ') : 'Huésped';
        },
        usuarioEmail: async (parent: any) => {
            if (parent.usuarioEmail) return parent.usuarioEmail;
            const usuario = await prisma.usuario.findFirst({
                where: { id: parent.usuarioId, tenantId: parent.tenantId },
                select: { email: true },
            });
            return usuario?.email ?? '';
        },
        habitacionNombre: async (parent: any) => {
            const habitacion = await prisma.habitacion.findFirst({
                where: {
                    id: parent.habitacionId,
                    tenantId: parent.tenantId,
                },
                select: { nombre: true },
            });
            return habitacion?.nombre ?? `Habitación #${parent.habitacionId}`;
        },
        montoTotal: async (parent: any) => {
            const pago = await prisma.conektaPayment.findFirst({
                where: { venta_id: parent.id, status: 'paid' },
                orderBy: { created_at: 'desc' },
                select: { amount: true },
            });
            if (pago?.amount != null) return pago.amount / 100;
            const [quote] = await prisma.$queryRaw<{total:string|null}[]>`SELECT JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.totalFinal')) AS total FROM reservation_quote WHERE reservationId=${parent.id}`;
            if (quote?.total != null && Number.isFinite(Number(quote.total))) return Number(quote.total);
            const habitacion = await prisma.habitacion.findFirst({
                where: {
                    id: parent.habitacionId,
                    tenantId: parent.tenantId,
                },
                select: { precio: true },
            });
            if (!habitacion) return 0;
            const noches = Math.max(1, Math.ceil(
                (parent.fechaSalida.getTime() - parent.fechaEntrada.getTime()) / 86400000
            ));
            return Number(habitacion.precio) * noches;
        },
        fechaEntrada: (parent: any) => parent.fechaEntrada.toISOString(),
        fechaSalida: (parent: any) => parent.fechaSalida.toISOString(),
        expiracionPago: (parent: any) => parent.expiracionPago.toISOString(),
        checkInAt: (parent: any) => parent.checkInAt?.toISOString() ?? null,
    },
    Mutation: {
        iniciarReservacion: async (_: any, args: any, context: any) => {
            if (!context.usuarioId || !['ADMIN', 'HUESPED'].includes(context.rol)) {
                throw new Error("Acceso Denegado: Debes iniciar sesión para reservar");
            }
            const tenantId = hotelActivo(context, args.hotelId);
            const usuarioId = context.rol === 'ADMIN'
                ? (args.usuarioId ? BigInt(args.usuarioId) : null)
                : BigInt(context.usuarioId);
            if (!usuarioId) {
                throw new GraphQLError('Selecciona el huésped para crear la reservación.');
            }
            const { entrada, salida } = parsearFechas(args.fechaEntrada, args.fechaSalida);

            const quote = args.preparedQuote ?? (await quoteReservation({
                hotelId:tenantId,habitacionId:args.habitacionId,fechaEntrada:args.fechaEntrada,fechaSalida:args.fechaSalida,
                noches:(salida.getTime()-entrada.getTime())/86_400_000,huespedes:1,moneda:'MXN',
                ...(args.codigoCupon ? {codigoCupon:args.codigoCupon} : {})
            })).data;
            if (args.totalAceptado != null && Math.round(args.totalAceptado*100)!==Math.round(quote.totalFinal*100)) {
                throw new GraphQLError('La tarifa cambió. Actualiza la cotización antes de reservar.');
            }
            // Timeout de 15 minutos
            const expiracionPago = new Date();
            expiracionPago.setMinutes(expiracionPago.getMinutes() + 15);

            const reservacion = await prisma.$transaction(async (tx) => {
                const habitacion = await tx.habitacion.findFirst({
                    where: { id: args.habitacionId, tenantId, disponible:true },
                    select: { id: true },
                });
                if (!habitacion) {
                    throw new GraphQLError('La habitación no existe en este hotel.');
                }
                const usuario = await tx.usuario.findFirst({
                    where: {
                        id: usuarioId,
                        ...(context.rol === 'ADMIN' ? { tenantId } : {}),
                    },
                    select: { id: true, nombre: true, apellidos: true, email: true },
                });
                if (!usuario) {
                    throw new GraphQLError(
                        context.rol === 'ADMIN'
                            ? 'El huésped no pertenece a este hotel.'
                            : 'El usuario de la sesión no existe.'
                    );
                }
                await validarDisponibilidad(tx, args.habitacionId, entrada, salida);
                const created = await tx.reservacion.create({
                    data: {
                        usuarioId,
                        usuarioNombre: [usuario.nombre, usuario.apellidos].filter(Boolean).join(' '),
                        usuarioEmail: usuario.email,
                        habitacionId: args.habitacionId,
                        fechaEntrada: entrada,
                        fechaSalida: salida,
                        estado: "APARTADA",
                        expiracionPago,
                        tenantId,
                    },
                });
                await tx.$executeRaw`INSERT INTO reservation_quote (reservationId,snapshot) VALUES (${created.id},${JSON.stringify(quote)})`;
                // Notificación al Huésped
                await queueNotice(tx,{
                    usuarioId: created.usuarioId.toString(),
                    hotelId: tenantId,
                    tipo: 'RESERVACION_APARTADA',
                    titulo: `Reservación #${created.id} Apartada`,
                    mensaje: `Has apartado la Habitación #${args.habitacionId} del ${args.fechaEntrada} al ${args.fechaSalida}. Cuentas con 15 minutos para pagar antes de que expire.`,
                    paraAdmin: false,
                    reservacionId: created.id,
                    habitacionId: args.habitacionId
                });

                // Notificación al Admin
                await queueNotice(tx,{
                    usuarioId: null,
                    hotelId: tenantId,
                    tipo: 'RESERVACION_APARTADA',
                    titulo: `Nueva Reservación Apartada (#${created.id})`,
                    mensaje: `El usuario #${created.usuarioId} ha apartado la Habitación #${args.habitacionId} (del ${args.fechaEntrada} al ${args.fechaSalida}).`,
                    paraAdmin: true,
                    reservacionId: created.id,
                    habitacionId: args.habitacionId
                });

                return created;
            }, { isolationLevel: 'Serializable' });

            return reservacion;
        },

        actualizarEstadoReservacion: async (_: any, args: any, context: any) => {
            const servicioDePagos = context.paymentReservationId === args.id && args.estado === 'CONFIRMADA';
            if (!context.hotelId || (context.rol !== 'ADMIN' && !servicioDePagos)) {
                throw new Error("Acceso Denegado: Solo un administrador del hotel puede actualizar el estado");
            }
            
            const estadosValidos = ["BORRADOR", "APARTADA", "CONFIRMADA", "CANCELADA"];
            if (!estadosValidos.includes(args.estado)) {
                throw new Error("Estado inválido");
            }

            return prisma.$transaction(async (tx) => {
                const current = await tx.reservacion.findFirst({
                    where: {
                        id: args.id,
                        tenantId: context.hotelId,
                    },
                });
                if (!current) throw new GraphQLError('La reservación no existe en este hotel.');
                if (!current.tenantId) {
                    throw new GraphQLError('La reservación aún no está asociada a un hotel.');
                }
                if (args.estado === current.estado) return current;
                if (current.estado === 'CANCELADA' || current.estado === 'EN_CURSO' ||
                    (current.estado === 'CONFIRMADA' && args.estado !== 'CANCELADA')) throw new GraphQLError('Transición de reserva inválida.');
                if (args.estado === 'CONFIRMADA') {
                    if (current.estado !== 'APARTADA' || current.expiracionPago <= new Date()) throw new GraphQLError('El apartado venció o ya no está activo. Se requiere conciliación.');
                    const habitacion = await tx.habitacion.findFirst({
                        where: {
                            id: current.habitacionId,
                            tenantId: current.tenantId,
                        },
                        select: { tenantId: true },
                    });
                    if (!habitacion) {
                        throw new GraphQLError('La habitación no existe en este hotel.');
                    }
                    await validarDisponibilidad(
                        tx,
                        current.habitacionId,
                        current.fechaEntrada,
                        current.fechaSalida,
                        current.id
                    );
                }
                if (servicioDePagos) {
                    for (const paraAdmin of [false,true]) {
                        await queueNotice(tx,{
                            reservacionId:current.id, habitacionId:current.habitacionId, hotelId:current.tenantId,
                            usuarioId:paraAdmin ? null : current.usuarioId.toString(), paraAdmin,
                            tipo:paraAdmin ? 'RESERVACION_PAGADA' : 'RESERVACION_CONFIRMADA',
                            titulo:`Reservación #${current.id} confirmada`,
                            mensaje:`Se recibió el pago y se confirmó la reservación #${current.id}.`
                        });
                    }
                }
                return tx.reservacion.update({
                    where: { id: current.id },
                    data: { estado: args.estado }
                });
            }, { isolationLevel: 'Serializable' });
        },

        cancelarReservacion: async (_: any, args: any, context: any) => {
            if (!context.usuarioId) {
                throw new Error("Acceso Denegado: Debes iniciar sesión");
            }

            const tenantId = hotelActivo(context, args.hotelId);
            return prisma.$transaction(async tx => {
                const reservacion = await tx.reservacion.findFirst({
                    where: {
                        id: args.id,
                        tenantId,
                        ...(context.rol === 'ADMIN' ? {} : { usuarioId: BigInt(context.usuarioId) }),
                    },
                });
                if (!reservacion) throw new Error("La reservación no existe");

                if (reservacion.estado === 'CANCELADA') {
                    throw new Error("La reservación ya está cancelada");
                }

                const cancelada = await tx.reservacion.update({
                    where: { id: reservacion.id },
                    data: { estado: 'CANCELADA' }
                });

                // Notificaciones de cancelación
                await queueNotice(tx,{
                    usuarioId: reservacion.usuarioId.toString(),
                    hotelId: tenantId,
                    tipo: 'RESERVACION_CANCELADA',
                    titulo: `Reservación #${args.id} Cancelada`,
                    mensaje: `Tu reservación #${args.id} para la Habitación #${reservacion.habitacionId} ha sido cancelada.`,
                    paraAdmin: false,
                    reservacionId: args.id,
                    habitacionId: reservacion.habitacionId
                });

                await queueNotice(tx,{
                    usuarioId: null,
                    hotelId: tenantId,
                    tipo: 'RESERVACION_CANCELADA',
                    titulo: `Reservación #${args.id} Cancelada`,
                    mensaje: `La reservación #${args.id} fue cancelada.`,
                    paraAdmin: true,
                    reservacionId: args.id,
                    habitacionId: reservacion.habitacionId
                });

                return cancelada;
            }, {isolationLevel:'Serializable'});
        },

        registrarCheckIn: async (_: any, args: any, context: any) => {
            if (context.rol !== 'ADMIN' || !context.hotelId) {
                throw new GraphQLError('Acceso denegado: solo el administrador del hotel puede registrar el check-in.');
            }
            const reservacion = await prisma.reservacion.findFirst({
                where: { id: args.id, tenantId: context.hotelId, estado: 'CONFIRMADA' },
            });
            if (!reservacion) {
                throw new GraphQLError('Solo se puede registrar el check-in de una reservación confirmada de este hotel.');
            }
            return prisma.reservacion.update({
                where: { id: reservacion.id },
                data: { checkInAt: new Date() },
            });
        }
    }
};

async function getContext(req: IncomingMessage): Promise<ReservationContext> {
    const emptyContext = { usuarioId: null, rol: null, tenantId: null, hotelId: null };
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) return emptyContext;
    const secret = process.env.JWT_SECRET;
    const paymentSecret = process.env.PAYMENTS_SERVICE_SECRET;
    if (configuredSecret(paymentSecret) && paymentSecret !== secret) {
        try {
            const claims = jwt.verify(token, paymentSecret, {
                algorithms: ['HS256'], issuer: 'pagos-service', audience: 'reservaciones-service'
            });
            if (typeof claims === 'object' && claims.scope === 'reservation:confirm-paid' &&
                positiveInt(claims.tenantId) && positiveInt(claims.reservationId) && typeof claims.exp === 'number') {
                return { ...emptyContext, hotelId: claims.tenantId, paymentReservationId: claims.reservationId };
            }
        } catch { /* An ordinary user token is verified separately. */ }
    }
    if (!configuredSecret(secret)) return emptyContext;
    const actor = await authenticate(req.headers.authorization,
        token => jwt.verify(token, secret, {algorithms:['HS256']}),
        id => prisma.usuario.findUnique({where:{id}}));
    return actor ? {usuarioId:actor.id.toString(), rol:actor.role, tenantId:actor.tenantId, hotelId:actor.tenantId} : emptyContext;
}

function positiveInt(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
}

function dateOnly(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function createReservation(body: unknown, context: ReservationContext) {
    if (!context.usuarioId) throw new ReservationRequestError(401, 'Debes iniciar sesión para reservar.');
    if (context.rol !== 'ADMIN' && context.rol !== 'HUESPED') {
        throw new ReservationRequestError(403, 'La sesión no tiene permisos para reservar.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ReservationRequestError(400, 'Envía los datos de la reservación en un objeto JSON.');
    }

    const {
        habitacionId, fechaEntrada, fechaSalida, hotelId: requestedHotel, usuarioId,
        huespedes = 1, moneda = 'MXN', codigoCupon,
    } = body as Record<string, unknown>;
    if (!positiveInt(habitacionId) || !positiveInt(huespedes)) {
        throw new ReservationRequestError(400, 'habitacionId y huespedes deben ser enteros positivos.');
    }
    if (!dateOnly(fechaEntrada) || !dateOnly(fechaSalida) || fechaEntrada >= fechaSalida) {
        throw new ReservationRequestError(400, 'Usa fechas válidas (AAAA-MM-DD) y una salida posterior a la entrada.');
    }
    if (moneda !== 'MXN' && moneda !== 'USD') {
        throw new ReservationRequestError(400, 'La moneda debe ser MXN o USD.');
    }
    if (codigoCupon !== undefined && (typeof codigoCupon !== 'string' || !codigoCupon.trim() || codigoCupon.length > 50)) {
        throw new ReservationRequestError(400, 'codigoCupon debe tener entre 1 y 50 caracteres.');
    }
    if (requestedHotel !== undefined && !positiveInt(requestedHotel)) {
        throw new ReservationRequestError(400, 'hotelId debe ser un entero positivo.');
    }
    if (context.rol === 'ADMIN' && requestedHotel !== undefined && requestedHotel !== context.hotelId) {
        throw new ReservationRequestError(403, 'Selecciona el hotel de tu sesión para reservar.');
    }
    const hotelId = requestedHotel ?? context.hotelId;
    if (!positiveInt(hotelId)) throw new ReservationRequestError(400, 'Selecciona un hotel para reservar.');
    if (context.rol === 'ADMIN' && (typeof usuarioId !== 'string' || !/^[1-9]\d{0,18}$/.test(usuarioId)
        || BigInt(usuarioId) > 9_223_372_036_854_775_807n)) {
        throw new ReservationRequestError(400, 'usuarioId debe identificar al huésped que va a reservar.');
    }

    try {
        const { entrada, salida } = parsearFechas(fechaEntrada, fechaSalida);
        const { data: cotizacion, resilience } = await quoteReservation({
            hotelId, habitacionId, fechaEntrada, fechaSalida, huespedes, moneda,
            noches: (salida.getTime() - entrada.getTime()) / 86_400_000,
            ...(codigoCupon === undefined ? {} : { codigoCupon: codigoCupon.trim() }),
        });
        const reservacion = await resolvers.Mutation.iniciarReservacion(
            null, { habitacionId, fechaEntrada, fechaSalida, hotelId, usuarioId, preparedQuote:cotizacion }, context,
        );
        return { reservacion, cotizacion, resilience };
    } catch (error) {
        if (error instanceof GraphQLError) throw new ReservationRequestError(409, error.message);
        if (error instanceof TimeoutError) throw new ReservationRequestError(504, error.message);
        if (error instanceof NetworkError) throw new ReservationRequestError(503, error.message);
        if (error instanceof UpstreamResponseError) throw new ReservationRequestError(502, error.message);
        if (error instanceof HttpError) {
            throw new ReservationRequestError(error.status >= 500 ? 503 : error.status, error.message);
        }
        if (error instanceof Error && 'code' in error && error.code === 'P2034') {
            throw new ReservationRequestError(409, 'Conflicto concurrente al apartar la habitación.');
        }
        throw error;
    }
}

// 3. SERVIDOR
export { getContext };
export const server = new ApolloServer<ReservationContext>({ typeDefs, resolvers });

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
setInterval(()=>void deliverNotices(prisma).catch(console.error),30000).unref();
void startReservationServer(server, getContext, createReservation).catch(error => {
    console.error('Error al iniciar reservaciones-service:', error);
    process.exit(1);
});
void conectarRabbitMQ().then(() => { emitirLog('INFO', 'Reservaciones service started'); publicar('mensaje.reservacion.servicio_iniciado', { service: 'reservaciones', timestamp: new Date().toISOString() }); }).catch((error) => console.error('RabbitMQ initialization failed:', error));
}
