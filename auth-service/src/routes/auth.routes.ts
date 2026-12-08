import { Router } from 'express';
import {
  login,
  registro,
  listarTenants,
  crearTenant,
} from '../controllers/auth.controller';
import {
  verifyToken,
  requireRole,
  requireSuperAdmin,
} from '../middlewares/authorizePlan.middleware';

const router = Router();

// ── Autenticación pública ─────────────────────────────────────
router.post('/auth/login',    login);
router.post('/auth/registro', registro);

// ── Super-Admin: gestión de tenants ──────────────────────────
router.get(
  '/admin/tenants',
  verifyToken,
  requireRole(['ADMIN']),
  requireSuperAdmin,
  listarTenants
);

router.post(
  '/admin/tenants',
  verifyToken,
  requireRole(['ADMIN']),
  requireSuperAdmin,
  crearTenant
);

export default router;
