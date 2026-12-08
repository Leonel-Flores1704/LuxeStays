import {
    resilientRequest, UpstreamResponseError,
} from './resilientClient.js';
import type { ResilienceTrace } from './resilientClient.js';

type Currency = 'MXN' | 'USD';

export interface QuoteInput {
    hotelId: number;
    habitacionId: number;
    fechaEntrada: string;
    fechaSalida: string;
    noches: number;
    huespedes: number;
    codigoCupon?: string;
    moneda: Currency;
}

interface CatalogRoom {
    id: number;
    nombre: string;
    estado: string;
    tarifa: { precio: number; moneda: Currency };
}

interface RateQuote {
    version: '2.0';
    habitacion: { id: number; nombre: string; noches: number; huespedes: number };
    desglose: {
        base: number;
        descuentoAplicado: number;
        subtotalNeto: number;
        impuestos: {
            tasaIva: number;
            iva: number;
            tasaIsh: number;
            ish: number;
            totalImpuestos: number;
        };
    };
    cupon: { codigo: string; tipo: string; valor: number } | null;
    totalFinal: number;
    moneda: Currency;
    meta: { timestamp: string; servicio: string };
}

export class ReservationRequestError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

function serviceTimeout(variable: string): { timeoutMs?: number } {
    const value = process.env[variable];
    return value ? { timeoutMs: Number(value) } : {};
}

async function availableRoom(input: QuoteInput): Promise<CatalogRoom> {
    const url = new URL('/api/v2/habitaciones', process.env.CATALOGO_SERVICE_URL || 'http://localhost:4003');
    url.search = new URLSearchParams({
        hotelId: String(input.hotelId),
        moneda: input.moneda,
        incluirDetalles: 'false',
        soloDisponibles: 'false',
    }).toString();
    const { data } = await resilientRequest<{ data: CatalogRoom[] }>({
        service: 'catalogo-service',
        url,
        ...serviceTimeout('CATALOGO_SERVICE_TIMEOUT_MS'),
    });
    if (!Array.isArray(data?.data)) throw new UpstreamResponseError('catalogo-service');
    const room = data.data.find(item => item?.id === input.habitacionId);
    if (!room) throw new ReservationRequestError(404, 'La habitación no existe en este hotel.');
    if (room.estado === 'OCUPADA') throw new ReservationRequestError(409, 'La habitación no está disponible.');
    if (room.estado !== 'DISPONIBLE' || typeof room.nombre !== 'string'
        || room.tarifa?.moneda !== input.moneda || !Number.isFinite(room.tarifa.precio)
        || room.tarifa.precio < 0) {
        throw new UpstreamResponseError('catalogo-service');
    }
    return room;
}

function contingencyQuote(input: QuoteInput, room: CatalogRoom): RateQuote {
    const round = (amount: number) => Math.round(amount * 100) / 100;
    const base = round(room.tarifa.precio * input.noches);
    const iva = round(base * 0.16);
    const ish = round(base * 0.03);
    return {
        version: '2.0',
        habitacion: { id: room.id, nombre: room.nombre, noches: input.noches, huespedes: input.huespedes },
        desglose: {
            base,
            descuentoAplicado: 0,
            subtotalNeto: base,
            impuestos: { tasaIva: 0.16, iva, tasaIsh: 0.03, ish, totalImpuestos: round(iva + ish) },
        },
        cupon: null,
        totalFinal: round(base + iva + ish),
        moneda: input.moneda,
        meta: { timestamp: new Date().toISOString(), servicio: 'catalogo-service-fallback' },
    };
}

export async function quoteReservation(input: QuoteInput): Promise<{
    data: RateQuote;
    resilience: ResilienceTrace;
}> {
    await availableRoom(input);
    const { habitacionId, fechaEntrada, fechaSalida, huespedes, codigoCupon, moneda } = input;
    const result = await resilientRequest<RateQuote>({
        service: 'tarifas-service',
        url: new URL('/api/v2/calcular', process.env.TARIFAS_SERVICE_URL || 'http://localhost:4006'),
        ...serviceTimeout('TARIFAS_SERVICE_TIMEOUT_MS'),
        init: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ habitacionId, fechaEntrada, fechaSalida, huespedes, codigoCupon, moneda }),
        },
        fallback: {
            service: 'catalogo-service-fallback',
            fallbackFn: async () => contingencyQuote(input, await availableRoom(input)),
        },
    });
    const { data } = result;
    if (data?.version !== '2.0' || data.habitacion?.id !== habitacionId
        || data.habitacion.noches !== input.noches || data.moneda !== moneda
        || !data.desglose?.impuestos || !Number.isFinite(data.totalFinal) || data.totalFinal < 0) {
        throw new UpstreamResponseError('tarifas-service');
    }
    return result;
}
