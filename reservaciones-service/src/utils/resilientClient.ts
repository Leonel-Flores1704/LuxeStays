import { publicar } from './rabbitmq.js';

const serviceTimeouts = {
    'catalogo-service': 2000,
    'tarifas-service': 2500,
    'notificaciones-service': 1500,
};

type Service = keyof typeof serviceTimeouts;

export interface ResilienceTrace {
    primaryService: Service;
    executedBy: string;
    fallbackExecuted: boolean;
    attempts: number;
    timeoutMs: number;
    reason: 'TIMEOUT_OR_SERVICE_UNAVAILABLE' | null;
}

export class TimeoutError extends Error {
    constructor(readonly service: Service, readonly timeoutMs: number) {
        super(`Tiempo de espera agotado para ${service} (${timeoutMs} ms).`);
        this.name = 'TimeoutError';
    }
}

export class NetworkError extends Error {
    constructor(service: Service, cause: unknown) {
        super(`Falló la conexión con ${service}.`, { cause });
        this.name = 'NetworkError';
    }
}

export class UpstreamResponseError extends Error {
    constructor(service: Service) {
        super(`Respuesta inválida de ${service}.`);
        this.name = 'UpstreamResponseError';
    }
}

export class HttpError extends Error {
    constructor(readonly service: Service, readonly status: number) {
        super(`${service} respondió con HTTP ${status}.`);
        this.name = 'HttpError';
    }
}

interface RequestOptions<T> {
    service: Service;
    url: string | URL;
    init?: Omit<RequestInit, 'signal'>;
    timeoutMs?: number;
    maxRetries?: number;
    fallback?: {
        service: string;
        fallbackFn: (error: unknown) => Promise<T>;
    };
}

function retryable(error: unknown) {
    return error instanceof TimeoutError || error instanceof NetworkError
        || (error instanceof HttpError && error.status >= 500 && error.status < 600);
}

function alert(event: 'RETRIES_EXHAUSTED' | 'FALLBACK_ACTIVATED', trace: ResilienceTrace) {
    setImmediate(() => {
        try {
            publicar('mensaje.resiliencia.alerta', {
                event,
                ...trace,
                timestamp: new Date().toISOString(),
            });
        } catch (error) {
            console.warn('[Resiliencia] No se pudo publicar la alerta:', error);
        }
    });
}

async function request<T>(options: RequestOptions<T>, timeoutMs: number): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(options.url, { ...options.init, signal: controller.signal });
        if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            throw new HttpError(options.service, response.status);
        }
        return await response.json() as T;
    } catch (error) {
        if (controller.signal.aborted) throw new TimeoutError(options.service, timeoutMs);
        if (error instanceof TypeError) throw new NetworkError(options.service, error);
        if (error instanceof SyntaxError) throw new UpstreamResponseError(options.service);
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

export async function resilientRequest<T>(options: RequestOptions<T>): Promise<{
    data: T;
    resilience: ResilienceTrace;
}> {
    const timeoutMs = options.timeoutMs ?? serviceTimeouts[options.service];
    const maxRetries = options.maxRetries ?? 3;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
        throw new RangeError('timeoutMs debe ser un entero positivo válido para setTimeout.');
    }
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) {
        throw new RangeError('maxRetries debe estar entre 0 y 3.');
    }
    const resilience: ResilienceTrace = {
        primaryService: options.service,
        executedBy: options.service,
        fallbackExecuted: false,
        attempts: 0,
        timeoutMs,
        reason: null,
    };

    for (;;) {
        resilience.attempts++;
        try {
            const data = await request(options, timeoutMs);
            return { data, resilience };
        } catch (error) {
            if (!retryable(error)) throw error;
            if (resilience.attempts <= maxRetries) {
                await new Promise(resolve => setTimeout(resolve, 400 * resilience.attempts));
                continue;
            }
            resilience.reason = 'TIMEOUT_OR_SERVICE_UNAVAILABLE';
            alert('RETRIES_EXHAUSTED', { ...resilience });
            if (!options.fallback) throw error;

            resilience.executedBy = options.fallback.service;
            resilience.fallbackExecuted = true;
            alert('FALLBACK_ACTIVATED', { ...resilience });
            const data = await options.fallback.fallbackFn(error);
            return { data, resilience };
        }
    }
}
