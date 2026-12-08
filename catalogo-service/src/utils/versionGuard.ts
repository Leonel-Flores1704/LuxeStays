import { Request, Response, NextFunction } from 'express';
import { publicar, emitirLog } from './rabbitmq.js';

export interface VersionGuardOptions {
  service: string;
  endpointName: string;
  defaultVersion?: '1.0' | '2.0';
}

const SUPPORTED_VERSIONS = ['1.0', '2.0'];

export function createVersionGuard(options: VersionGuardOptions) {
  const { service, endpointName, defaultVersion = '1.0' } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    // 1. Deteccion de version solicitada
    let rawVersion: string | undefined;

    // Deteccion por URL
    if (req.baseUrl.includes('/v2') || req.path.includes('/v2') || req.originalUrl.includes('/api/v2')) {
      rawVersion = '2.0';
    } else if (req.baseUrl.includes('/v1') || req.path.includes('/v1') || req.originalUrl.includes('/api/v1')) {
      rawVersion = '1.0';
    } else if (req.baseUrl.includes('/v0') || req.path.includes('/v0') || req.originalUrl.includes('/api/v0')) {
      rawVersion = '0.9';
    }

    // Header X-API-Version tiene precedencia si se envia explícitamente
    const headerVersion = req.header('X-API-Version');
    if (headerVersion) {
      rawVersion = headerVersion.trim();
    }

    const requestedVersion = rawVersion || defaultVersion;
    const compatibilityMode = (req.header('X-Compatibility-Mode') || 'warn').toLowerCase();

    // 2. Comprobacion de soporte
    const isSupported = SUPPORTED_VERSIONS.includes(requestedVersion);

    // Opcion 2: Bloqueo cuando la version no es soportada O cuando se exige modo strict sobre version deprecated (1.0)
    const isStrictDeprecated = compatibilityMode === 'strict' && requestedVersion === '1.0';
    const shouldBlock = !isSupported || isStrictDeprecated;

    if (shouldBlock) {
      const errorReason = !isSupported
        ? `La version solicitada (${requestedVersion}) no es compatible con este servicio.`
        : `El modo estricto (strict) no admite la version ${requestedVersion} porque ha sido declarada obsoleta.`;

      // Telemetria en RabbitMQ
      publicar('mensaje.compatibilidad.alerta', {
        service,
        mode: 'BLOCKED',
        receivedVersion: requestedVersion,
        compatibilityMode,
        endpoint: `${req.method} ${req.originalUrl || req.path}`,
        timestamp: new Date().toISOString()
      });

      emitirLog('WARN', `Solicitud bloqueada por incompatibilidad de version (${requestedVersion}) en ${service}`, {
        endpoint: req.originalUrl,
        mode: 'BLOCKED',
        receivedVersion: requestedVersion
      });

      res.status(426)
        .header('X-Supported-Versions', SUPPORTED_VERSIONS.join(', '))
        .json({
          ok: false,
          error: 'INCOMPATIBLE_API_VERSION',
          message: errorReason,
          receivedVersion: requestedVersion,
          supportedVersions: SUPPORTED_VERSIONS,
          migrationDoc: '/api/versiones/docs'
        });
      return;
    }

    // 3. Opcion 1: Version 1.0 permitida pero con aviso de obsolescencia
    if (requestedVersion === '1.0') {
      res.setHeader('Deprecation', 'true');
      res.setHeader('Sunset', '2026-12-31');
      res.setHeader('X-API-Warning', 'Esta version v1 es obsoleta; migre a /api/v2');
      res.setHeader('X-Supported-Versions', SUPPORTED_VERSIONS.join(', '));

      // Publicar alerta en RabbitMQ
      publicar('mensaje.compatibilidad.alerta', {
        service,
        mode: 'WARN',
        receivedVersion: requestedVersion,
        compatibilityMode,
        endpoint: `${req.method} ${req.originalUrl || req.path}`,
        timestamp: new Date().toISOString()
      });

      emitirLog('INFO', `Consumo de endpoint v1 obsoleto detectado en ${service}`, {
        endpoint: req.originalUrl,
        mode: 'WARN',
        receivedVersion: requestedVersion
      });

      // Interceptar res.json para inyectar _compatibilityWarning de manera no intrusiva
      const originalJson = res.json.bind(res);
      res.json = (body: any): Response => {
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          body._compatibilityWarning = {
            deprecated: true,
            sunset: '2026-12-31',
            message: 'La version v1 de este endpoint es obsoleta. Por favor actualice sus consumidores a /api/v2.',
            migrationDoc: '/api/versiones/docs'
          };
        } else if (Array.isArray(body)) {
          // Si es un array plano, conservamos el array o permitimos al cliente consumirlo
          // El aviso va garantizado en los headers HTTP (Deprecation, Sunset, X-API-Warning)
        }
        return originalJson(body);
      };
    }

    res.setHeader('X-API-Version', requestedVersion);
    (req as any).apiVersion = requestedVersion;
    next();
  };
}
