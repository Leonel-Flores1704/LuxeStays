export interface Notificacion {
  id: number;
  tipo: string;
  titulo: string;
  mensaje: string;
  leida: boolean;
  paraAdmin: boolean;
  reservacionId?: number | null;
  habitacionId?: number | null;
  monto?: number | null;
  creado_en: string;
}

export interface SavedNotifications {
  items: Notificacion[];
  savedAt: string;
}

export function notificationScope(session: { userId?: string; rol?: string; tenantId?: number | null } | null) {
  if (!session?.userId || !session.rol) return null;
  return JSON.stringify([session.userId, session.rol, session.tenantId ?? null]);
}

function cacheKey(scope: string) {
  return `luxestays:notifications:v1:${scope}`;
}

export function saveNotifications(scope: string, items: Notificacion[]) {
  try {
    const copy: SavedNotifications = { items, savedAt: new Date().toISOString() };
    window.sessionStorage.setItem(cacheKey(scope), JSON.stringify(copy));
  } catch {
    // El servicio en vivo sigue funcionando si el almacenamiento está bloqueado.
  }
}

export function readSavedNotifications(scope: string): SavedNotifications | null {
  try {
    const raw = window.sessionStorage.getItem(cacheKey(scope));
    if (raw === null) return null;
    const snapshot = JSON.parse(raw) as Partial<SavedNotifications> | null;
    if (
      typeof snapshot?.savedAt !== "string"
      || !Number.isFinite(Date.parse(snapshot.savedAt))
      || !Array.isArray(snapshot.items)
      || !snapshot.items.every(item => item && Number.isInteger(item.id)
        && typeof item.titulo === "string" && typeof item.mensaje === "string"
        && typeof item.tipo === "string" && typeof item.leida === "boolean"
        && typeof item.creado_en === "string" && Number.isFinite(Date.parse(item.creado_en))
        && (item.monto == null || Number.isFinite(item.monto)))
    ) return null;
    return { items: snapshot.items, savedAt: snapshot.savedAt };
  } catch {
    return null;
  }
}

export function clearSavedNotifications(scope: string) {
  try {
    window.sessionStorage.removeItem(cacheKey(scope));
  } catch {
    // El navegador puede denegar el acceso al almacenamiento.
  }
}
