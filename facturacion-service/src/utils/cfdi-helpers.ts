/**
 * Utilidades fiscales y sanitizadores según reglas Anexo 20 SAT para CFDI 4.0
 */

/**
 * Limpia y normaliza la Razón Social del receptor.
 * En CFDI 4.0 es regla estricta que el nombre del receptor:
 * 1. Esté completamente en MAYÚSCULAS.
 * 2. NO contenga el régimen societario (ej: S.A. DE C.V., S. DE R.L., SAPI, etc.).
 * 3. Coincida exactamente con la Cédula de Identificación Fiscal (CIF).
 */
export function sanitizeNombreFiscal(nombre: string): string {
  if (!nombre) return '';

  let limpio = nombre.toUpperCase().trim();

  // Lista de regímenes societarios comunes a remover según validación SAT
  const regimenesSocietarios = [
    /\s+S\.?\s*A\.?\s*D\.?\s*E\.?\s*C\.?\s*V\.?/gi,
    /\s+S\.?\s*D\.?\s*E\.?\s*R\.?\s*L\.?\s*D\.?\s*E\.?\s*C\.?\s*V\.?/gi,
    /\s+S\.?\s*D\.?\s*E\.?\s*R\.?\s*L\.?/gi,
    /\s+S\.?\s*A\.?\s*P\.?\s*I\.?\s*D\.?\s*E\.?\s*C\.?\s*V\.?/gi,
    /\s+S\.?\s*A\.?\s*P\.?\s*I\.?/gi,
    /\s+S\.?\s*A\.?\s*S\.?\s*D\.?\s*E\.?\s*C\.?\s*V\.?/gi,
    /\s+S\.?\s*A\.?\s*S\.?/gi,
    /\s+S\.?\s*C\.?/gi,
    /\s+S\.?\s*N\.?\s*C\.?/gi,
    /\s+S\.?\s*C\.?\s*A\.?/gi,
    /\s+I\.?\s*A\.?\s*P\.?/gi
  ];

  for (const regex of regimenesSocietarios) {
    limpio = limpio.replace(regex, '');
  }

  // Eliminar espacios dobles o puntos residuales al final
  limpio = limpio.replace(/\s+/g, ' ').replace(/[.,]+$/, '').trim();

  return limpio;
}

/**
 * Formatea una fecha a la estructura ISO requerida por el Anexo 20 (AAAA-MM-DDThh:mm:ss)
 */
export function formatFechaSat(date: Date = new Date()): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}`;
}

/**
 * Mapea la forma de pago de Conekta a la Clave SAT c_FormaPago
 */
export function mapMetodoPagoToSat(conektaMethod?: string | null): string {
  if (!conektaMethod) return '04'; // Default Tarjeta de crédito
  const m = conektaMethod.toLowerCase();
  if (m.includes('card') || m.includes('credit')) return '04'; // Tarjeta de crédito
  if (m.includes('debit')) return '28'; // Tarjeta de débito
  if (m.includes('cash') || m.includes('oxxo')) return '01'; // Efectivo
  if (m.includes('transfer') || m.includes('spei')) return '03'; // Transferencia electrónica
  return '04';
}

/**
 * Redondea un valor numérico a 2 decimales para importes de moneda
 */
export function round2(num: number): number {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * Formatea a string con exactamente 2 decimales (ej. 120.00)
 */
export function toDecimalString(num: number): string {
  return round2(num).toFixed(2);
}
