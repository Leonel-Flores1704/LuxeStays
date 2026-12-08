import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HeaderMap } from '@apollo/server';
import type { ApolloServer, BaseContext } from '@apollo/server';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import { ReservationRequestError } from './reservationServices.js';

export function sendJson(res: ServerResponse, status: number, data: unknown) {
    const body = JSON.stringify(data);
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(body);
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) {
            req.resume();
            throw new ReservationRequestError(413, 'El cuerpo de la petición supera el tamaño permitido.');
        }
        chunks.push(chunk);
    }
    if (!size) return undefined;
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        throw new ReservationRequestError(400, 'El cuerpo de la petición debe ser JSON válido.');
    }
}

export async function startReservationServer<Context extends BaseContext>(
    apollo: ApolloServer<Context>,
    getContext: (req: IncomingMessage) => Context | Promise<Context>,
    createReservation: (body: unknown, context: Context) => Promise<unknown>,
) {
    const httpServer = createServer((req, res) => {
        void handle(req, res).catch(error => {
            if (res.headersSent) {
                res.destroy(error instanceof Error ? error : undefined);
                return;
            }
            if (error instanceof ReservationRequestError) {
                sendJson(res, error.status, { error: error.message });
                return;
            }
            console.error('[Reservaciones] Error en petición HTTP:', error);
            sendJson(res, 500, { error: 'No se pudo procesar la petición.' });
        });
    });

    async function handle(req: IncomingMessage, res: ServerResponse) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,PUT,PATCH,POST,DELETE');
            const requestedHeaders = req.headers['access-control-request-headers'];
            if (requestedHeaders) res.setHeader('Access-Control-Allow-Headers', requestedHeaders);
            res.setHeader('Vary', 'Access-Control-Request-Headers');
            res.writeHead(204).end();
            return;
        }

        const url = new URL(req.url ?? '/', 'http://localhost');
        const isJson = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() === 'application/json';
        if (url.pathname === '/api/reservaciones' || url.pathname === '/api/reservaciones/') {
            if (req.method !== 'POST') {
                res.setHeader('Allow', 'POST, OPTIONS');
                throw new ReservationRequestError(405, 'Usa POST para crear una reservación.');
            }
            if (!isJson) throw new ReservationRequestError(415, 'Usa Content-Type: application/json.');
            const result = await createReservation(await readJson(req, 64 * 1024), await getContext(req));
            sendJson(res, 201, result);
            return;
        }

        const headers = new HeaderMap();
        for (const [name, value] of Object.entries(req.headers)) {
            if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        }
        const response = await apollo.executeHTTPGraphQLRequest({
            httpGraphQLRequest: {
                method: req.method ?? 'GET',
                headers,
                search: url.search,
                body: isJson ? await readJson(req, 50 * 1024 * 1024) : undefined,
            },
            context: async () => getContext(req),
        });
        for (const [name, value] of response.headers) res.setHeader(name, value);
        res.statusCode = response.status ?? 200;
        if (response.body.kind === 'complete') {
            res.end(response.body.string);
            return;
        }
        for await (const chunk of response.body.asyncIterator) res.write(chunk);
        res.end();
    }

    apollo.addPlugin(ApolloServerPluginDrainHttpServer({ httpServer }));
    await apollo.start();
    await new Promise<void>((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(4002, () => {
            httpServer.removeListener('error', reject);
            resolve();
        });
    });
    console.log('Servicio SOA de Reservaciones (Orquestador) listo en http://localhost:4002/');
}
