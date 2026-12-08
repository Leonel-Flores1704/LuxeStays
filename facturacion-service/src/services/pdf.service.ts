import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export interface FacturaPdfData {
  serie: string;
  folio: string;
  uuid: string;
  fechaTimbrado: string;
  formaPago: string;
  metodoPago: string;
  lugarExpedicion: string;
  emisor: {
    rfc: string;
    nombre: string;
    regimenFiscal: string;
  };
  receptor: {
    rfc: string;
    nombre: string;
    domicilioFiscal: string;
    regimenFiscal: string;
    usoCfdi: string;
  };
  concepto: {
    descripcion: string;
    cantidad: number;
    valorUnitario: number;
    importe: number;
  };
  subtotal: number;
  iva: number;
  ish: number;
  total: number;
  cadenaOriginalTimbre?: string | undefined;
  codigoQrString?: string | undefined;
}

export class PdfService {
  /**
   * Genera el PDF del CFDI 4.0 en un Buffer en memoria
   */
  static async generarPdfFactura(data: FacturaPdfData): Promise<Buffer> {
    return new Promise(async (resolve, reject) => {
      try {
        const doc = new PDFDocument({ margin: 40, size: 'LETTER' });
        const buffers: Buffer[] = [];

        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => resolve(Buffer.concat(buffers)));

        // Colores de diseño elegante hotelero
        const primaryColor = '#1e3a8a'; // Azul marino
        const secondaryColor = '#475569'; // Gris slate
        const accentColor = '#b45309'; // Dorado / Ambar

        // 1. ENCABEZADO
        doc.fillColor(primaryColor)
           .fontSize(18)
           .font('Helvetica-Bold')
           .text(data.emisor.nombre, 40, 40);

        doc.fontSize(10)
           .font('Helvetica')
           .fillColor(secondaryColor)
           .text(`RFC: ${data.emisor.rfc} | Régimen Fiscal: ${data.emisor.regimenFiscal}`)
           .text(`Lugar de Expedición (C.P.): ${data.lugarExpedicion}`)
           .moveDown(0.5);

        // Bloque derecho: Datos de la Factura
        doc.roundedRect(380, 35, 190, 75, 6)
           .strokeColor('#e2e8f0')
           .stroke();

        doc.fillColor(primaryColor)
           .font('Helvetica-Bold')
           .fontSize(11)
           .text('FACTURA ELECTRÓNICA', 390, 42, { width: 170, align: 'center' });

        doc.fillColor(secondaryColor)
           .font('Helvetica')
           .fontSize(9)
           .text(`Folio: ${data.serie}-${data.folio}`, 390, 58)
           .text(`Tipo Comprobante: I - Ingreso`, 390, 70)
           .text(`Fecha: ${data.fechaTimbrado}`, 390, 82)
           .text(`Método: ${data.metodoPago} | Forma: ${data.formaPago}`, 390, 94);

        doc.moveDown(2);

        // 2. BLOQUE RECEPTOR
        const yReceptor = 125;
        doc.roundedRect(40, yReceptor, 530, 65, 6)
           .fillColor('#f8fafc')
           .fillAndStroke('#f8fafc', '#e2e8f0');

        doc.fillColor(primaryColor)
           .font('Helvetica-Bold')
           .fontSize(10)
           .text('DATOS DEL RECEPTOR / CLIENTE', 50, yReceptor + 8);

        doc.fillColor(secondaryColor)
           .font('Helvetica')
           .fontSize(9)
           .text(`Razón Social: ${data.receptor.nombre}`, 50, yReceptor + 24)
           .text(`RFC: ${data.receptor.rfc}  |  C.P. Domicilio Fiscal: ${data.receptor.domicilioFiscal}`, 50, yReceptor + 36)
           .text(`Régimen Fiscal: ${data.receptor.regimenFiscal}  |  Uso CFDI: ${data.receptor.usoCfdi}`, 50, yReceptor + 48);

        // 3. TABLA DE CONCEPTOS
        const yConceptos = 205;
        doc.rect(40, yConceptos, 530, 22)
           .fillColor(primaryColor)
           .fill();

        doc.fillColor('#ffffff')
           .font('Helvetica-Bold')
           .fontSize(9)
           .text('Cant.', 48, yConceptos + 6, { width: 35 })
           .text('Clave SAT', 85, yConceptos + 6, { width: 65 })
           .text('Descripción del Servicio', 155, yConceptos + 6, { width: 230 })
           .text('P. Unitario', 390, yConceptos + 6, { width: 80, align: 'right' })
           .text('Importe', 475, yConceptos + 6, { width: 85, align: 'right' });

        const yFila = yConceptos + 26;
        doc.fillColor('#0f172a')
           .font('Helvetica')
           .fontSize(9)
           .text(data.concepto.cantidad.toString(), 48, yFila, { width: 35 })
           .text('90111800 - E48', 85, yFila, { width: 65 })
           .text(data.concepto.descripcion, 155, yFila, { width: 230 })
           .text(`$${data.concepto.valorUnitario.toFixed(2)}`, 390, yFila, { width: 80, align: 'right' })
           .text(`$${data.concepto.importe.toFixed(2)}`, 475, yFila, { width: 85, align: 'right' });

        doc.moveTo(40, yFila + 25)
           .lineTo(570, yFila + 25)
           .strokeColor('#e2e8f0')
           .stroke();

        // 4. TOTALES
        const yTotales = yFila + 35;
        doc.font('Helvetica')
           .fontSize(9)
           .fillColor(secondaryColor)
           .text('Subtotal Base:', 380, yTotales, { width: 90, align: 'right' })
           .text(`$${data.subtotal.toFixed(2)}`, 475, yTotales, { width: 85, align: 'right' })
           .text('IVA Trasladado (16%):', 380, yTotales + 14, { width: 90, align: 'right' })
           .text(`$${data.iva.toFixed(2)}`, 475, yTotales + 14, { width: 85, align: 'right' })
           .text('ISH Hotelero (3%):', 380, yTotales + 28, { width: 90, align: 'right' })
           .text(`$${data.ish.toFixed(2)}`, 475, yTotales + 28, { width: 85, align: 'right' });

        doc.rect(370, yTotales + 44, 200, 24)
           .fillColor('#f1f5f9')
           .fill();

        doc.font('Helvetica-Bold')
           .fontSize(11)
           .fillColor(primaryColor)
           .text('TOTAL:', 380, yTotales + 50, { width: 90, align: 'right' })
           .text(`$${data.total.toFixed(2)} MXN`, 475, yTotales + 50, { width: 85, align: 'right' });

        // 5. BLOQUE TIMBRE FISCAL Y CÓDIGO QR
        const yTimbre = yTotales + 80;
        doc.roundedRect(40, yTimbre, 530, 155, 6)
           .fillColor('#fafaf9')
           .fillAndStroke('#fafaf9', '#e2e8f0');

        // Generar Código QR Oficial
        const qrUrl = data.codigoQrString || `https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?id=${data.uuid}&re=${data.emisor.rfc}&rr=${data.receptor.rfc}&tt=${data.total.toFixed(2)}`;
        const qrBuffer = await QRCode.toBuffer(qrUrl, { margin: 1, width: 130 });

        doc.image(qrBuffer, 50, yTimbre + 12, { width: 130, height: 130 });

        // Textos del timbre
        const xTxt = 190;
        doc.fillColor(primaryColor)
           .font('Helvetica-Bold')
           .fontSize(9)
           .text('FOLIO FISCAL (UUID):', xTxt, yTimbre + 12);
        doc.font('Helvetica')
           .fillColor('#0f172a')
           .text(data.uuid, xTxt, yTimbre + 23);

        doc.fillColor(primaryColor)
           .font('Helvetica-Bold')
           .fontSize(8)
           .text('CADENA ORIGINAL DEL COMPLEMENTO DE CERTIFICACIÓN DEL SAT:', xTxt, yTimbre + 38);
        doc.font('Helvetica')
           .fillColor('#64748b')
           .fontSize(6.5)
           .text(data.cadenaOriginalTimbre || `||1.1|${data.uuid}|${data.fechaTimbrado}|...||`, xTxt, yTimbre + 48, { width: 370 });

        doc.fillColor(accentColor)
           .font('Helvetica-Oblique')
           .fontSize(8)
           .text('Este documento es una representación impresa de un CFDI 4.0 emitido por el Sistema Hotelero SOA.', 50, yTimbre + 138, { width: 510, align: 'center' });

        doc.end();
      } catch (err) {
        reject(err);
      }
    });
  }
}
