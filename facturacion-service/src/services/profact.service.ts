import dotenv from 'dotenv';
dotenv.config();
// Contiene un helper privado request
//  que inyecta automáticamente el token de
//  autorización del integrador en cada llamada.
// Tiene métodos específicos para registrar el hotel (registrarEmisor),
//  consultar saldo (consultarTimbresDisponibles), timbrar (timbrarCFDI) y anular (cancelarCFDI).

const BASE_URL = (process.env.PROFACT_API_URL || 'https://pruebas.timbracfdi33.mx:1444/api/v2').replace(/\/+$/, '');
const TOKEN = process.env.TIMBRA_CFDI_TOKEN;

export interface ProfactRegistraEmisorPayload {
  RfcEmisor: string;
  Base64Cer: string;
  Base64Key: string;
  Contrasena: string;
}

export interface ProfactTimbradoResponse {
  Codigo: number;
  Mensaje: string;
  Xml?: string;
  CodigoQr?: string;
  CadenaOriginalTimbre?: string;
  Valores?: {
    UUID?: string;
    adenda?: string;
    [key: string]: any;
  } | null;
  Categoria?: string;
  CodigoSat?: string;
  MensajeSat?: string;
}

export class ProfactService {
  /**
   * Helper privado para peticiones HTTP autenticadas a Profact
   */
  private static async request<T = any>(endpoint: string, method: string = 'GET', body?: any): Promise<T> {
    if (!TOKEN) throw new Error('Credencial de Profact sin configurar.');
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = `${BASE_URL}${cleanEndpoint}`;

    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'Authorization': `Bearer ${TOKEN}`
    };

    const init: RequestInit = {
      method,
      signal:AbortSignal.timeout(15000),
      redirect:"error",
      headers
    };

    if (body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const response = await fetch(url, init);

    if (!response.ok) throw new Error(`Profact respondió HTTP ${response.status}`);
    const data = await response.json();
    return data as T;
  }

  /**
   * 1. Registrar o actualizar los Certificados CSD en la bóveda de Profact
   * Endpoint oficial: POST /Timbrado/RegistraEmisor
   */
  static async registrarEmisor(payload: ProfactRegistraEmisorPayload) {
    return await this.request('/Timbrado/RegistraEmisor', 'POST', payload);
  }

  /**
   * 2. Consultar Folios / Timbres restantes
   * Endpoint oficial en Profact: POST /Timbrado/ObtieneTimbresDisponibles
   * Si RfcEmisor es null, consulta el conteo general de la cuenta del integrador.
   */
  static async consultarTimbresDisponibles(rfcEmisor?: string | null) {
    try {
      const payload = {
        RfcEmisor: rfcEmisor || null
      };

      return await this.request('/Timbrado/ObtieneTimbresDisponibles', 'POST', payload);
    } catch (err: any) {
      console.error('[ProfactService] Error al consultar timbres disponibles:', err.message);
      throw err;
    }
  }

  /**
   * 3. Timbrar CFDI (El Núcleo)
   * Endpoint oficial: /Timbrado/TimbraCFDI
   */
  static async timbrarCFDI(xmlBase64: string, idComprobante?: string): Promise<ProfactTimbradoResponse> {
    const payload = {
      XmlComprobanteBase64: xmlBase64,
      IdComprobante: idComprobante || `HOTEL_${Date.now()}`
    };

    return await this.request<ProfactTimbradoResponse>('/Timbrado/TimbraCFDI', 'POST', payload);
  }

  /**
   * 4. Cancelar CFDI ante el SAT
   * Endpoint oficial: POST /Timbrado/CancelaCFDI
   */
  static obtenerCFDI(rfcEmisor:string, folioFiscal:string) {
    return this.request<ProfactTimbradoResponse>('/Timbrado/ObtieneCFDI','POST',{RfcEmisor:rfcEmisor,FolioFiscal:folioFiscal});
  }

  static async cancelarCFDI(params: {
    rfcEmisor: string;
    folioFiscal: string; // UUID del comprobante
    motivoCancelacion: string; // "01", "02", "03", "04"
    folioFiscalSustitucion?: string;
  }) {
    const payload = {
      RfcEmisor: params.rfcEmisor,
      FolioFiscal: params.folioFiscal,
      MotivoCancelacion: params.motivoCancelacion,
      FolioFiscalSustitucion: params.folioFiscalSustitucion || ''
    };

    return await this.request('/Timbrado/CancelaCFDI', 'POST', payload);
  }
}
