// ============================================================
// Tipos compartidos del JWT payload - SOA Multi-Tenant
// Importar este archivo en cada microservicio que valide tokens
// ============================================================

export type Plan = 'GOLD' | 'SILVER' | 'BRONZE';
export type Rol  = 'ADMIN' | 'HUESPED';

/** Payload que viaja dentro del JWT firmado por auth-service */
export interface JwtPayload {
  userId:   string;   // BigInt serializado como string
  rol:      Rol;
  tenantId: number | null;  // null si el usuario no tiene tenant asignado
  plan:     Plan | null;    // null si no tiene tenant
  iat?:     number;
  exp?:     number;
}

/** Payload enriquecido que Express adjunta a req.user tras verificar el token */
export interface AuthenticatedUser extends JwtPayload {
  // Conveniencia: campos calculados por el middleware
  isSuperAdmin: boolean;   // rol === 'ADMIN' && tenantId === null
  hasFullAccess: boolean;  // plan === 'GOLD' || isSuperAdmin
}
