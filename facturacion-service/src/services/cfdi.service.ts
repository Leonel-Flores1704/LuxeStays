import { create } from 'xmlbuilder2';
import { formatFechaSat, sanitizeNombreFiscal, toDecimalString } from '../utils/cfdi-helpers.js';

export interface GenerarCfdiParams {
  folioInterno: string | number;
  serie?: string;
  formaPagoSat: string;
  emisor: {
    rfc: string;
    nombreRazonSocial: string;
    regimenFiscal: string;
    codigoPostal: string;
  };
  receptor: {
    rfc: string;
    nombre: string;
    domicilioFiscalReceptor: string; // CP de 5 dígitos
    regimenFiscalReceptor: string;
    usoCfdi: string;
  };
  conceptos: {
    habitacionId: number;
    habitacionNombre: string;
    noches: number;
    precioNocheNeto: number;
    subtotal: number;
    montoIva: number;
    montoIsh: number;
  };
}

export class CfdiService {
  /**
   * Construye el documento XML en versión 4.0 con el complemento de Impuestos Locales (ISH al 3%)
   */
  static construirXmlComprobante(params: GenerarCfdiParams): { xmlString: string; xmlBase64: string } {
    const { emisor, receptor, conceptos, formaPagoSat, folioInterno, serie = 'H' } = params;

    const fechaSat = formatFechaSat(new Date());
    const subtotalStr = toDecimalString(conceptos.subtotal);
    const ivaStr = toDecimalString(conceptos.montoIva);
    const ishStr = toDecimalString(conceptos.montoIsh);
    const totalComprobante = toDecimalString(conceptos.subtotal + conceptos.montoIva + conceptos.montoIsh);

    const nombreReceptorLimpio = sanitizeNombreFiscal(receptor.nombre);
    const nombreEmisorLimpio = sanitizeNombreFiscal(emisor.nombreRazonSocial);

    // Documento raíz CFDI 4.0 con namespaces de Anexo 20 y de Impuestos Locales (ISH)
    const xml = create({ version: '1.0', encoding: 'UTF-8' })
      .ele('cfdi:Comprobante', {
        'xmlns:cfdi': 'http://www.sat.gob.mx/cfd/4',
        'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
        'xmlns:implocal': 'http://www.sat.gob.mx/implocal',
        'xsi:schemaLocation': 'http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd http://www.sat.gob.mx/implocal http://www.sat.gob.mx/sitio_internet/cfd/implocal/implocal.xsd',
        'Version': '4.0',
        'Serie': serie,
        'Folio': folioInterno.toString(),
        'Fecha': fechaSat,
        'FormaPago': formaPagoSat,
        'SubTotal': subtotalStr,
        'Moneda': 'MXN',
        'Total': totalComprobante,
        'TipoDeComprobante': 'I', // Ingreso
        'Exportacion': '01', // No aplica
        'MetodoPago': 'PUE', // Pago en una sola exhibición
        'LugarExpedicion': emisor.codigoPostal
      })
      // 1. Nodo Emisor
      .ele('cfdi:Emisor', {
        'Rfc': emisor.rfc.toUpperCase().trim(),
        'Nombre': nombreEmisorLimpio,
        'RegimenFiscal': emisor.regimenFiscal
      }).up()

      // 2. Nodo Receptor (Reglas estrictas CFDI 4.0)
      .ele('cfdi:Receptor', {
        'Rfc': receptor.rfc.toUpperCase().trim(),
        'Nombre': nombreReceptorLimpio,
        'DomicilioFiscalReceptor': receptor.domicilioFiscalReceptor.trim(),
        'RegimenFiscalReceptor': receptor.regimenFiscalReceptor,
        'UsoCFDI': receptor.usoCfdi
      }).up()

      // 3. Nodo Conceptos (Clave 90111800 para cuartos de hotel, E48 unidad de servicio)
      .ele('cfdi:Conceptos')
        .ele('cfdi:Concepto', {
          'ClaveProdServ': '90111800',
          'NoIdentificacion': `HAB-${conceptos.habitacionId}`,
          'Cantidad': conceptos.noches.toString(),
          'ClaveUnidad': 'E48',
          'Unidad': 'Servicio',
          'Descripcion': `Servicio de Hospedaje en ${conceptos.habitacionNombre} (${conceptos.noches} noche(s))`,
          'ValorUnitario': toDecimalString(conceptos.precioNocheNeto),
          'Importe': subtotalStr,
          'ObjetoImp': '02' // 02 = Sí objeto de impuesto
        })
          .ele('cfdi:Impuestos')
            .ele('cfdi:Traslados')
              .ele('cfdi:Traslado', {
                'Base': subtotalStr,
                'Impuesto': '002', // IVA
                'TipoFactor': 'Tasa',
                'TasaOCuota': '0.160000',
                'Importe': ivaStr
              }).up()
            .up()
          .up()
        .up()
      .up()

      // 4. Nodo Impuestos Federales a nivel Comprobante
      .ele('cfdi:Impuestos', {
        'TotalImpuestosTrasladados': ivaStr
      })
        .ele('cfdi:Traslados')
          .ele('cfdi:Traslado', {
            'Base': subtotalStr,
            'Impuesto': '002',
            'TipoFactor': 'Tasa',
            'TasaOCuota': '0.160000',
            'Importe': ivaStr
          }).up()
        .up()
      .up()

      // 5. Nodo Complemento de Impuestos Locales (ISH al 3%)
      .ele('cfdi:Complemento')
        .ele('implocal:ImpuestosLocales', {
          'version': '1.0',
          'TotaldeRetenciones': '0.00',
          'TotaldeTraslados': ishStr
        })
          .ele('implocal:TrasladosLocales', {
            'ImpLocTrasladado': 'ISH',
            'TasadeTraslado': '3.00',
            'Importe': ishStr
          }).up()
        .up()
      .up();

    const xmlString = xml.end({ prettyPrint: true });
    const xmlBase64 = Buffer.from(xmlString, 'utf-8').toString('base64');

    return { xmlString, xmlBase64 };
  }
}
