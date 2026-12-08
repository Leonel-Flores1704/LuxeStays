import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { create } from 'xmlbuilder2';
import { authenticate, configuredSecret, reservationScope, resourceId, type Actor } from '../../../hotel-security/access.mjs';
import { ProfactService } from '../services/profact.service.js';
import { CfdiService } from '../services/cfdi.service.js';
import { PdfService } from '../services/pdf.service.js';
import { mapMetodoPagoToSat, round2 } from '../utils/cfdi-helpers.js';

const prisma = new PrismaClient();

async function requireActor(req: Request, res: Response): Promise<Actor | null> {
  const secret = process.env.JWT_SECRET;
  const actor = configuredSecret(secret) ? await authenticate(req.headers.authorization,
    (token) => jwt.verify(token, secret, { algorithms: ['HS256'] }),
    (id) => prisma.usuario.findUnique({ where: { id } })) : null;
  if (!actor) res.status(401).json({ error: 'Se requiere una sesión válida.' });
  return actor;
}

async function fiscalHotel(tenantId: number | null) {
  if (!tenantId) return null;
  return prisma.tenant.findFirst({ where: { id: tenantId, activo: true, plan: { in: ['SILVER', 'GOLD'] } } });
}

async function requireFiscalAdmin(req: Request, res: Response) {
  const actor = await requireActor(req, res);
  if (!actor) return null;
  const hotel = actor.role === 'ADMIN' ? await fiscalHotel(actor.tenantId) : null;
  if (!hotel) res.status(403).json({ error: 'Operación reservada al administrador fiscal del hotel.' });
  return hotel;
}

async function requireReservation(req: Request, res: Response, value: unknown) {
  const actor = await requireActor(req, res);
  if (!actor) return null;
  const scope = reservationScope(actor);
  const id = resourceId(value);
  const reservation = id && scope ? await prisma.reservacion.findFirst({ where: { id, ...scope } }) : null;
  if (!reservation?.tenantId) {
    res.status(404).json({ error: 'Reservación no encontrada.' });
    return null;
  }
  if (!await fiscalHotel(reservation.tenantId)) {
    res.status(403).json({ error: 'Facturación no habilitada para este hotel.' });
    return null;
  }
  return { ...reservation, tenantId: reservation.tenantId };
}

function signedIssuer(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) return null;
  const root = create(xml).root().node;
  if (root.nodeType !== 1) return null;
  const element = root as unknown as {
    getAttribute(name: string): string | null;
    getElementsByTagNameNS(ns: string, name: string): ArrayLike<{ getAttribute(name: string): string | null }>;
  };
  const issuer = element.getElementsByTagNameNS('http://www.sat.gob.mx/cfd/4', 'Emisor')[0];
  const rfc = issuer?.getAttribute('Rfc');
  const name = issuer?.getAttribute('Nombre');
  const regimenFiscal = issuer?.getAttribute('RegimenFiscal');
  const postalCode = element.getAttribute('LugarExpedicion');
  return rfc && name && regimenFiscal && postalCode ? { rfc, nombre: name, regimenFiscal, postalCode } : null;
}

export class FacturacionController {
  static async configurarCsd(req: Request, res: Response) {
    try {
      const hotel = await requireFiscalAdmin(req, res);
      if (!hotel) return;
      const { 
        rfc, 
        nombreRazonSocial, 
        regimenFiscal, 
        codigoPostal, 
        cerBase64, 
        keyBase64, 
        contrasenaKey 
      } = req.body;

      if (![rfc, nombreRazonSocial, regimenFiscal, codigoPostal, cerBase64, keyBase64, contrasenaKey]
          .every((value) => typeof value === 'string' && value.trim())) {
        return res.status(400).json({ error: 'Faltan datos obligatorios del certificado CSD' });
      }

      const normalizedRfc = rfc.trim().toUpperCase();
      if (!hotel.rfc || normalizedRfc !== hotel.rfc.trim().toUpperCase()) {
        return res.status(403).json({ error: 'El RFC no está verificado para este hotel.' });
      }
      const existing = await prisma.configuracionEmisor.findUnique({ where: { rfc: normalizedRfc } });
      if (existing && existing.tenantId !== hotel.id) {
        return res.status(409).json({ error: 'El emisor requiere una asignación fiscal verificada.' });
      }

      // Registro en la bóveda de Profact
      const dataProfact = await ProfactService.registrarEmisor({
        RfcEmisor: normalizedRfc,
        Base64Cer: cerBase64,
        Base64Key: keyBase64,
        Contrasena: contrasenaKey
      });

      if (dataProfact.Codigo !== 0) {
        return res.status(400).json({ 
          error: 'Error al registrar CSD en Profact', 
          detalles: dataProfact.MensajeSat || dataProfact.Mensaje 
        });
      }

      // Guardar en la base de datos
      const configGuardada = await prisma.configuracionEmisor.upsert({
        where: { tenantId: hotel.id },
        update: { rfc: normalizedRfc, nombreRazonSocial, regimenFiscal, codigoPostal },
        create: { tenantId: hotel.id, rfc: normalizedRfc, nombreRazonSocial, regimenFiscal, codigoPostal }
      });

      res.json({
        success: true,
        mensaje: 'Hotel registrado en Profact y vinculado a su configuración fiscal.',
        configuracionId: configGuardada.id
      });
    } catch (error: any) {
      console.error('[Configurar CSD Error]', error);
      res.status(500).json({ error: 'Error interno del servidor' });
    }
  }

  /**
   * 2. Fase 1: Consultar Timbres Disponibles en Profact
   * PAC (Proveedor Autorizado de Certificación): 
   * Empresa avalada por el SAT para validar, sellar (timbrar) y reportar las facturas (ej. Profact).
   * Es la acción donde el PAC valida tu archivo XML, le pone el sello oficial del SAT y lo hace legal
   */
  static async consultarTimbres(req: Request, res: Response) {
    try {
      const hotel = await requireFiscalAdmin(req, res);
      if (!hotel) return;
      const emisor = await prisma.configuracionEmisor.findUnique({ where: { tenantId: hotel.id } });
      if (!emisor) return res.status(404).json({ error: 'Emisor del hotel no configurado.' });
      const resultado = await ProfactService.consultarTimbresDisponibles(emisor.rfc);
      res.json({
        success: true,
        emisorRfc: emisor?.rfc || null,
        resultado
      });
    } catch (error: any) {
      console.error('[Consultar Timbres Error]', error);
      res.status(500).json({ error: 'Error al consultar timbres con Profact' });
    }
  }

  /**
   * 3. Fase 2: Timbrado de CFDI 4.0 con ISH (3%) e IVA (16%)
   * Comprobante Fiscal Digital por Internet
   */
  static async generarFactura(req: Request, res: Response) {
    try {
      const {
        reservacionId,
        rfc,
        nombreRazonSocial,
        codigoPostal,
        regimenFiscal,
        usoCfdi
      } = req.body;

      if (!reservacionId || !rfc || !nombreRazonSocial || !codigoPostal || !regimenFiscal || !usoCfdi) {
        return res.status(400).json({
          error: 'Faltan datos fiscales requeridos (reservacionId, rfc, nombreRazonSocial, codigoPostal, regimenFiscal, usoCfdi)'
        });
      }

      const reservacion = await requireReservation(req, res, reservacionId);
      if (!reservacion) return;

      const recovery = req.path.endsWith('/recuperar');
      let reviewer:Actor|null=null;
      if (recovery) {
        reviewer = await requireActor(req,res);
        if (!reviewer) return;
        if (reviewer.role !== 'ADMIN' || reviewer.tenantId !== reservacion.tenantId) return res.sendStatus(403);
        if (typeof req.body.uuid !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.body.uuid) ||
            typeof req.body.evidencia !== 'string' || req.body.evidencia.trim().length < 8 || req.body.evidencia.length > 500) {
          return res.status(400).json({error:'Documenta el UUID y la referencia de la consulta al PAC.'});
        }
      }

      // 1. Validar si ya existe factura emitida para esta reservación
      const facturaExistente = await prisma.factura.findUnique({
        where: { reservacionId: reservacion.id }
      });

      if (facturaExistente && facturaExistente.estado === 'TIMBRADA') {
        if(recovery && facturaExistente.uuid?.toUpperCase()===req.body.uuid.toUpperCase()) {
          return res.json({success:true,factura:{id:facturaExistente.id,uuid:facturaExistente.uuid,folio:facturaExistente.folio,montoTotal:facturaExistente.montoTotal}});
        }
        return res.status(400).json({
          error: 'Esta reservación ya ha sido facturada previamente.',
          facturaId: facturaExistente.id,
          uuid: facturaExistente.uuid
        });
      }

      if (reservacion.estado !== 'CONFIRMADA') {
        return res.status(400).json({
          error: `Solo se pueden facturar reservaciones pagadas y confirmadas. Estado actual: ${reservacion.estado}`
        });
      }

      // 3. Consultar datos de la habitación
      const habitacion = await prisma.habitacion.findFirst({
        where: { id: reservacion.habitacionId, tenantId: reservacion.tenantId }
      });

      if (!habitacion) {
        return res.status(404).json({ error: 'Habitación vinculada no encontrada.' });
      }

      // 4. Consultar Emisor del Hotel
      const emisor = await prisma.configuracionEmisor.findUnique({ where: { tenantId: reservacion.tenantId } });
      if (!emisor) {
        return res.status(400).json({
          error: 'No se ha configurado el CSD ni el Emisor del Hotel en el sistema.'
        });
      }

      // 5. Consultar información de pago para la forma de pago SAT
      const pago = await prisma.conektaPayment.findFirst({
        where: { venta_id: reservacion.id, status: 'paid' },
        orderBy: { id: 'desc' }
      });

      if (!pago) return res.status(409).json({ error: 'La reservación no tiene un pago confirmado.' });
      const formaPagoSat = mapMetodoPagoToSat(pago.payment_method);

      // 6. Desglose financiero oficial (16% IVA + 3% ISH)
      const entrada = new Date(reservacion.fechaEntrada);
      const salida = new Date(reservacion.fechaSalida);
      const diffMs = Math.abs(salida.getTime() - entrada.getTime());
      const noches = Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
      const snapshot = pago.cart_snapshot ? JSON.parse(pago.cart_snapshot) : null;

      const subtotalBase = round2(snapshot?.subtotalNeto ?? noches * Number(habitacion.precio));
      const montoIva = round2(snapshot?.montoIva ?? subtotalBase * 0.16);
      const montoIsh = round2(snapshot?.montoIsh ?? subtotalBase * 0.03);
      const totalComprobante = round2(subtotalBase + montoIva + montoIsh);

      if (pago.currency !== "MXN" || Math.round(totalComprobante*100) !== pago.amount) return res.status(409).json({error:"El pago y el desglose no coinciden. Se requiere conciliación."});
      const precioNocheNeto = subtotalBase/noches;
      const folioInterno = `F${reservacion.id}`;

      // 7. Construir XML CFDI 4.0 con Complemento de Impuestos Locales
      const { xmlBase64 } = CfdiService.construirXmlComprobante({
        folioInterno,
        serie: 'H',
        formaPagoSat,
        emisor: {// Datos del emisor (Hotel)
          rfc: emisor.rfc,
          nombreRazonSocial: emisor.nombreRazonSocial,
          regimenFiscal: emisor.regimenFiscal,
          codigoPostal: emisor.codigoPostal
        },
        receptor: {// Datos del receptor (Cliente)
          rfc,
          nombre: nombreRazonSocial,
          domicilioFiscalReceptor: codigoPostal,
          regimenFiscalReceptor: regimenFiscal,
          usoCfdi
        },
        conceptos: {// Datos del concepto de hospedaje
          habitacionId: habitacion.id,
          habitacionNombre: habitacion.nombre,
          noches,
          precioNocheNeto,
          subtotal: subtotalBase,
          montoIva,
          montoIsh
        }
      });

      // 8. Timbrado con Profact
      const requestKey=createHash('sha256').update(JSON.stringify([emisor.rfc,rfc,nombreRazonSocial,codigoPostal,regimenFiscal,usoCfdi,totalComprobante])).digest('hex');
      const claimed=recovery ? 0 : await prisma.$executeRaw`INSERT IGNORE INTO invoice_issue_attempt(reservationId,requestKey) VALUES (${reservacion.id},${requestKey})`;
      let respuestaProfact;
      if (claimed) {
        try {
          respuestaProfact=await ProfactService.timbrarCFDI(xmlBase64,folioInterno);
        } catch {
          return res.status(409).json({code:'PAC_RECONCILIATION',error:'No se pudo confirmar el resultado. Consulta el folio con el PAC antes de recuperar el CFDI.'});
        }
        if (respuestaProfact.Codigo===0) {
          await prisma.$executeRaw`UPDATE invoice_issue_attempt SET providerResponse=${JSON.stringify(respuestaProfact)} WHERE reservationId=${reservacion.id}`;
        }
      } else {
        const [prior]=await prisma.$queryRaw<{requestKey:string;providerResponse:string|null}[]>`SELECT requestKey,providerResponse FROM invoice_issue_attempt WHERE reservationId=${reservacion.id}`;
        if (!prior || prior.requestKey!==requestKey) return res.status(409).json({error:'El intento fiscal y los datos del receptor deben coincidir.'});
        if (prior.providerResponse) {
          respuestaProfact=JSON.parse(prior.providerResponse);
          if (recovery && respuestaProfact.Valores?.UUID?.toUpperCase()!==req.body.uuid.toUpperCase()) return res.sendStatus(409);
        } else if (recovery && reviewer) {
          const document=await ProfactService.obtenerCFDI(emisor.rfc,req.body.uuid);
          if (document.Codigo!==0 || !document.Xml || signedIssuer(document.Xml)?.rfc!==emisor.rfc) return res.status(409).json({error:'El PAC no devolvió un CFDI del emisor esperado.'});
          const root=create(document.Xml).root().node as unknown as Element;
          const expected=create(Buffer.from(xmlBase64,'base64').toString('utf8')).root().node as unknown as Element;
          const cfdi='http://www.sat.gob.mx/cfd/4';
          const receptor=root.getElementsByTagNameNS(cfdi,'Receptor')[0];
          const requested=expected.getElementsByTagNameNS(cfdi,'Receptor')[0];
          const stamp=root.getElementsByTagNameNS('http://www.sat.gob.mx/TimbreFiscalDigital','TimbreFiscalDigital')[0];
          if (stamp?.getAttribute('UUID')?.toUpperCase()!==req.body.uuid.toUpperCase() ||
              root.namespaceURI!==cfdi || root.localName!=='Comprobante' ||
              !['Folio','Serie','Total','SubTotal','Moneda'].every(k=>root.getAttribute(k)===expected.getAttribute(k)) ||
              !receptor || !requested || !['Rfc','Nombre','DomicilioFiscalReceptor','RegimenFiscalReceptor','UsoCFDI'].every(k=>receptor.getAttribute(k)===requested.getAttribute(k))) {
            return res.status(409).json({error:'El CFDI recuperado no coincide con la reserva, importe o receptor.'});
          }
          respuestaProfact={...document,Valores:{...document.Valores,UUID:req.body.uuid.toUpperCase()},
            revision:{operador:reviewer.id.toString(),evidencia:req.body.evidencia.trim(),fecha:new Date().toISOString()}};
          const saved=await prisma.$executeRaw`UPDATE invoice_issue_attempt SET providerResponse=${JSON.stringify(respuestaProfact)}
            WHERE reservationId=${reservacion.id} AND requestKey=${requestKey} AND providerResponse IS NULL`;
          if (!saved) return res.status(409).json({error:'Otra solicitud ya recuperó el comprobante.'});
        } else {
          return res.status(409).json({code:'PAC_RECONCILIATION',error:'Timbrado en conciliación. El administrador del hotel puede recuperar el CFDI por UUID.'});
        }
      }

      if (respuestaProfact.Codigo !== 0) {
        if (claimed && typeof respuestaProfact.Codigo === 'number') await prisma.$executeRaw`DELETE FROM invoice_issue_attempt WHERE reservationId=${reservacion.id} AND providerResponse IS NULL`;
        return res.status(400).json({
          error: 'Error de timbrado en el PAC Profact',
          codigoSat: respuestaProfact.CodigoSat,
          mensajeSat: respuestaProfact.MensajeSat || respuestaProfact.Mensaje,
          categoria: respuestaProfact.Categoria
        });
      }

      // Extraer datos del timbre
      const uuid = respuestaProfact.Valores?.UUID;
      const xmlTimbrado = respuestaProfact.Xml;
      if (!uuid || !xmlTimbrado || signedIssuer(xmlTimbrado)?.rfc !== emisor.rfc) {
        return res.status(502).json({ error: 'Respuesta fiscal sin timbre o emisor esperado.' });
      }
      const cadenaOriginal = respuestaProfact.CadenaOriginalTimbre || '';
      const codigoQr = respuestaProfact.CodigoQr || '';

      // 9. Guardar en BD (Prisma Factura)
      const factura = await prisma.factura.create({
        data: {
          reservacionId: reservacion.id,
          rfcReceptor: rfc.toUpperCase().trim(),
          nombreReceptor: nombreRazonSocial.toUpperCase().trim(),
          domicilioFiscalReceptor: codigoPostal.trim(),
          regimenFiscalReceptor: regimenFiscal,
          usoCfdi,
          serie: 'H',
          folio: folioInterno,
          formaPago: formaPagoSat,
          metodoPago: 'PUE',
          subtotal: subtotalBase,
          montoIva,
          montoIsh,
          montoTotal: totalComprobante,
          uuid,
          xmlTimbrado,
          cadenaOriginalTimbre: cadenaOriginal,
          codigoQr,
          estado: 'TIMBRADA'
        }
      });

      res.json({
        success: true,
        mensaje: 'Factura generada y timbrada exitosamente.',
        factura: {
          id: factura.id,
          uuid: factura.uuid,
          folio: factura.folio,
          montoTotal: factura.montoTotal,
          fechaTimbrado: factura.fechaTimbrado
        }
      });

    } catch (error: any) {
      console.error('[Generar Factura Error]', error);
      res.status(500).json({ error: 'Error al generar la factura' });
    }
  }

  /**
   * 4. Consultar si una reservación ya fue facturada
   */
  static async consultarLista(req:Request,res:Response) {
    try {
      const actor=await requireActor(req,res);
      if (!actor) return;
      const hotelId=resourceId(req.body?.hotelId);
      const ids=req.body?.ids;
      if (!hotelId || !Array.isArray(ids) || ids.length>200 || ids.some(id=>!Number.isInteger(id)||id<=0)) return res.sendStatus(400);
      const scope=reservationScope(actor);
      if (!scope || (actor.role==='ADMIN' && actor.tenantId!==hotelId) || !await fiscalHotel(hotelId)) return res.sendStatus(403);
      const facturas=await prisma.factura.findMany({where:{reservacionId:{in:ids},reservacion:{...scope,tenantId:hotelId}},
        select:{reservacionId:true,id:true,uuid:true,folio:true,estado:true,montoTotal:true}});
      res.json(facturas);
    } catch {res.sendStatus(503);}
  }

  static async consultarPorReservacion(req: Request, res: Response) {
    try {
      const reservacion = await requireReservation(req, res, req.params.reservacionId);
      if (!reservacion) return;
      const factura = await prisma.factura.findUnique({
        where: { reservacionId: reservacion.id }
      });

      if (!factura) {
        return res.json({ facturada: false });
      }

      res.json({
        facturada: true,
        factura: {
          id: factura.id,
          uuid: factura.uuid,
          folio: factura.folio,
          rfcReceptor: factura.rfcReceptor,
          nombreReceptor: factura.nombreReceptor,
          montoTotal: factura.montoTotal,
          estado: factura.estado,
          fechaTimbrado: factura.fechaTimbrado
        }
      });
    } catch (error: any) {
      res.status(500).json({ error: 'Error al consultar estado de factura' });
    }
  }

  /**
   * 5. Descargar XML timbrado
   */
  static async descargarXml(req: Request, res: Response) {
    try {
      const actor = await requireActor(req, res);
      if (!actor) return;
      const id = resourceId(req.params.id);
      const scope = reservationScope(actor);
      const factura = id && scope ? await prisma.factura.findFirst({
        where: { id, reservacion: scope }, include: { reservacion: true }
      }) : null;

      if (!factura || !factura.xmlTimbrado) {
        return res.status(404).json({ error: 'Factura o XML no encontrado.' });
      }

      if (!await fiscalHotel(factura.reservacion.tenantId)) {
        return res.status(403).json({ error: 'Facturación no habilitada para este hotel.' });
      }
      res.setHeader('Content-Type', 'application/xml');
      res.setHeader('Content-Disposition', `attachment; filename="Factura_${factura.uuid || factura.id}.xml"`);
      return res.send(factura.xmlTimbrado);
    } catch (error: any) {
      res.status(500).json({ error: 'Error al descargar XML' });
    }
  }

  /**
   * 6. Fase 3: Descargar Representación Impresa en PDF
   */
  static async descargarPdf(req: Request, res: Response) {
    try {
      const actor = await requireActor(req, res);
      if (!actor) return;
      const id = resourceId(req.params.id);
      const scope = reservationScope(actor);
      const factura = id && scope ? await prisma.factura.findFirst({
        where: { id, reservacion: scope }, include: { reservacion: true }
      }) : null;

      if (!factura) {
        return res.status(404).json({ error: 'Factura no encontrada.' });
      }

      if (!await fiscalHotel(factura.reservacion.tenantId)) {
        return res.status(403).json({ error: 'Facturación no habilitada para este hotel.' });
      }
      const issuer = signedIssuer(factura.xmlTimbrado);
      if (!issuer) return res.status(409).json({ error: 'No se pudo verificar el emisor del CFDI.' });
      const habitacion = await prisma.habitacion.findFirst({
        where: { id: factura.reservacion.habitacionId, tenantId: factura.reservacion.tenantId }
      });

      const subtotal = Number(factura.subtotal || 0);
      const iva = Number(factura.montoIva || 0);
      const ish = Number(factura.montoIsh || 0);
      const total = Number(factura.montoTotal || 0);

      const pdfBuffer = await PdfService.generarPdfFactura({
        serie: factura.serie || 'H',
        folio: factura.folio || factura.id.toString(),
        uuid: factura.uuid,
        fechaTimbrado: factura.fechaTimbrado.toISOString().replace('T', ' ').substring(0, 19),
        formaPago: factura.formaPago || '04',
        metodoPago: factura.metodoPago || 'PUE',
        lugarExpedicion: issuer.postalCode,
        emisor: { rfc: issuer.rfc, nombre: issuer.nombre, regimenFiscal: issuer.regimenFiscal },
        receptor: {
          rfc: factura.rfcReceptor,
          nombre: factura.nombreReceptor,
          domicilioFiscal: factura.domicilioFiscalReceptor || '00000',
          regimenFiscal: factura.regimenFiscalReceptor || '612',
          usoCfdi: factura.usoCfdi
        },
        concepto: {
          descripcion: `Servicio de Hospedaje - Habitación ${habitacion?.nombre || 'Estándar'}`,
          cantidad: 1,
          valorUnitario: subtotal,
          importe: subtotal
        },
        subtotal,
        iva,
        ish,
        total,
        cadenaOriginalTimbre: factura.cadenaOriginalTimbre || undefined,
        codigoQrString: factura.codigoQr || undefined
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="Factura_${factura.uuid || factura.id}.pdf"`);
      return res.send(pdfBuffer);

    } catch (error: any) {
      console.error('[Descargar PDF Error]', error);
      res.status(500).json({ error: 'Error al generar el PDF de la factura' });
    }
  }

  /**
   * 7. Fase 4: Cancelación de CFDI
   */
  static async cancelarFactura(req: Request, res: Response) {
    try {
      const hotel = await requireFiscalAdmin(req, res);
      if (!hotel) return;
      const { uuid, motivo, folioSustitucion } = req.body;

      if (typeof uuid !== 'string' || !['01', '02', '03', '04'].includes(motivo)) {
        return res.status(400).json({ error: 'Parámetros requeridos: uuid y motivo (01, 02, 03, 04).' });
      }

      const factura = await prisma.factura.findFirst({
        where: { uuid, reservacion: { tenantId: hotel.id } }
      });

      if (!factura) {
        return res.status(404).json({ error: 'Factura no encontrada con el UUID proporcionado.' });
      }

      const emisor = await prisma.configuracionEmisor.findUnique({ where: { tenantId: hotel.id } });
      if (!emisor || signedIssuer(factura.xmlTimbrado)?.rfc !== emisor.rfc) {
        return res.status(400).json({ error: 'No se cuenta con emisor registrado para solicitar la cancelación.' });
      }

      // Solicitud al PAC Profact según esquema oficial
      const respProfact = await ProfactService.cancelarCFDI({
        rfcEmisor: emisor.rfc,
        folioFiscal: uuid,
        motivoCancelacion: motivo,
        folioFiscalSustitucion: folioSustitucion
      });

      // En Profact la cancelación exitosa regresa CodigoSat === "0" o MensajeSat indicando que será cancelado
      if (respProfact.CodigoSat && respProfact.CodigoSat !== "0" && respProfact.CodigoSat !== 0) {
        return res.status(400).json({
          error: 'Error al cancelar CFDI con Profact',
          codigoSat: respProfact.CodigoSat,
          detalles: respProfact.MensajeSat || respProfact.Mensaje || respProfact.ResultadoSat
        });
      }

      // Actualizar estado en Prisma
      const facturaCancelada = await prisma.factura.update({
        where: { uuid },
        data: {
          estado: 'CANCELADA',
          motivoCancelacion: motivo,
          acuseCancelacion: respProfact.XmlAcuse || JSON.stringify(respProfact)
        }
      });

      res.json({
        success: true,
        mensaje: respProfact.MensajeSat || 'Factura cancelada exitosamente ante el SAT.',
        uuid: facturaCancelada.uuid,
        estado: facturaCancelada.estado,
        acuse: respProfact.XmlAcuse || null
      });

    } catch (error: any) {
      console.error('[Cancelar Factura Error]', error);
      res.status(500).json({ error: 'Error al procesar la cancelación' });
    }
  }
}
