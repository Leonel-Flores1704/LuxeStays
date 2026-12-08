"use client";

import { authenticatedFetch, downloadInvoice } from "@/lib/authenticated-fetch";

import React, { useState } from "react";
import { FileText, X, CheckCircle2, AlertCircle, Loader2, Download, Building2, UserCheck, ShieldCheck } from "lucide-react";

interface ModalFacturacionProps {
  isOpen: boolean;
  onClose: () => void;
  reservacionId?: number;
  habitacionId?: number;
  onFacturaEmitida?: () => void;
}

export function ModalFacturacion({
  isOpen,
  onClose,
  reservacionId,
  habitacionId,
  onFacturaEmitida
}: ModalFacturacionProps) {
  const [rfc, setRfc] = useState("");
  const [nombreRazonSocial, setNombreRazonSocial] = useState("");
  const [codigoPostal, setCodigoPostal] = useState("");
  const [regimenFiscal, setRegimenFiscal] = useState("601");
  const [usoCfdi, setUsoCfdi] = useState("G03");

  const [recoveryId,setRecoveryId]=useState<number|null>(null);
  const [uuid,setUuid]=useState("");
  const [evidencia,setEvidencia]=useState("");
  const recovering=Boolean(reservacionId && recoveryId===reservacionId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [facturaGenerada, setFacturaGenerada] = useState<{
    id: number;
    uuid: string;
    folio?: string;
    montoTotal?: number;
  } | null>(null);

  if (!isOpen) return null;

  const FACTURACION_API_URL = process.env.NEXT_PUBLIC_FACTURACION_API_URL || "http://localhost:4008/api/facturacion";

  const handleGenerarFactura = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const rfcLimpio = rfc.toUpperCase().trim();
    const rfcValido = /^[A-Z&Ñ]{3,4}[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])[A-Z0-9]{2}[0-9A]$/.test(rfcLimpio);

    if (!rfcValido) {
      setError("El RFC no tiene un formato válido según las especificaciones del SAT.");
      return;
    }

    if (codigoPostal.trim().length !== 5) {
      setError("El Código Postal del domicilio fiscal debe contener exactamente 5 dígitos.");
      return;
    }

    if (!nombreRazonSocial.trim()) {
      setError("Debes indicar la Razón Social o Nombre exacto como aparece en tu Constancia de Situación Fiscal.");
      return;
    }

    setLoading(true);

    try {
      const res = await authenticatedFetch(`${FACTURACION_API_URL}/${recovering?"recuperar":"generar"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservacionId,
          ...(recovering?{uuid:uuid.trim(),evidencia}:{}),
          rfc: rfcLimpio,
          nombreRazonSocial: nombreRazonSocial.toUpperCase().trim(),
          codigoPostal: codigoPostal.trim(),
          regimenFiscal,
          usoCfdi
        })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        if(data.code==="PAC_RECONCILIATION" && reservacionId){setRecoveryId(reservacionId);setUuid("");setEvidencia("");}
        throw new Error(data.detalles || data.mensajeSat || data.error || "No se pudo timbrar el CFDI con Profact.");
      }

      setFacturaGenerada(data.factura);
      if (onFacturaEmitida) {
        onFacturaEmitida();
      }
    } catch (err: unknown) {
      setError((err instanceof Error && err.message) || "Ocurrió un error inesperado al conectar con el servicio de facturación.");
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async (format: "xml" | "pdf") => {
    if (!facturaGenerada) return;
    try {
      await downloadInvoice(FACTURACION_API_URL, facturaGenerada.id, format);
    } catch {
      setError("No se pudo descargar la factura.");
    }
  };

  const llenarDatosPrueba = () => {
    setRfc("EKU9003173C9");
    setNombreRazonSocial("ESCUELA KEMPER URGATE");
    setCodigoPostal("42501");
    setRegimenFiscal("603");
    setUsoCfdi("G03");
    setError(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
        {/* Cabecera */}
        <div className="bg-gradient-to-r from-blue-900 to-indigo-900 p-6 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center border border-white/20">
              <FileText className="w-5 h-5 text-blue-200" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight">Facturación Electrónica SAT (CFDI 4.0)</h2>
              <p className="text-xs text-blue-200 mt-0.5">Reservación #{reservacionId} {habitacionId ? `• Habitación #${habitacionId}` : ''}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Contenido */}
        <div className="p-6">
          {error && (
            <div className="mb-5 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Error de Validación Fiscal</p>
                <p className="text-xs mt-0.5">{error}</p>
              </div>
            </div>
          )}

          {facturaGenerada ? (
            /* Vista de Factura Exitosa */
            <div className="py-6 text-center">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-4 border border-emerald-200 shadow-sm">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <h3 className="text-2xl font-black text-slate-900 tracking-tight">¡CFDI 4.0 Timbrado con Éxito!</h3>
              <p className="text-slate-500 text-sm mt-1 max-w-md mx-auto">
                Tu comprobante fiscal ha sido certificado correctamente ante el SAT con el proveedor Profact.
              </p>

              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 my-6 text-left max-w-md mx-auto">
                <span className="block text-xs font-semibold uppercase text-slate-400">Folio Fiscal (UUID)</span>
                <span className="text-sm font-mono font-bold text-blue-900 break-all select-all">{facturaGenerada.uuid}</span>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <button
                  type="button"
                  onClick={() => void handleDownload("xml")}
                  className="px-5 py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all"
                >
                  <Download className="w-4 h-4" />
                  <span>Descargar XML (.xml)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload("pdf")}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 shadow-md shadow-blue-500/25 transition-all"
                >
                  <Download className="w-4 h-4" />
                  <span>Descargar PDF</span>
                </button>
              </div>
            </div>
          ) : (
            /* Formulario Fiscal */
            <form onSubmit={handleGenerarFactura} className="space-y-4">
              {recovering&&<fieldset className="space-y-2"><legend>Recuperar CFDI existente</legend>
                <label className="block">UUID informado por el PAC<input required className="block w-full border" value={uuid} onChange={e=>setUuid(e.target.value)}/></label>
                <label className="block">Evidencia de la consulta<textarea required minLength={8} maxLength={500} className="block w-full border" value={evidencia} onChange={e=>setEvidencia(e.target.value)}/></label>
              </fieldset>}
              <div className="flex items-center justify-between p-3 bg-blue-50/70 border border-blue-200/80 rounded-2xl">
                <div className="flex items-center gap-2 text-xs text-blue-900">
                  <UserCheck className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>¿Estás probando en ambiente DEV?</span>
                </div>
                <button
                  type="button"
                  onClick={llenarDatosPrueba}
                  className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer"
                >
                  Llenar datos de prueba SAT
                </button>
              </div>

              <div className="p-3 bg-amber-50/80 border border-amber-200/80 rounded-2xl text-xs text-amber-900 flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>Importante CFDI 4.0:</strong> La Razón Social debe ir sin régimen societario (ej: <em>SIN &quot;SA DE CV&quot;</em>) y el Código Postal debe coincidir con tu Cédula Fiscal.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    RFC del Receptor *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={13}
                    placeholder="XAXX010101000"
                    value={rfc}
                    onChange={(e) => setRfc(e.target.value.toUpperCase().trim())}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-mono text-sm uppercase focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Código Postal (Domicilio Fiscal) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={5}
                    placeholder="Ej. 06000"
                    value={codigoPostal}
                    onChange={(e) => setCodigoPostal(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-mono text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Nombre o Razón Social (Sin SA de CV) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="NOMBRE EXACTO DE TU CONSTANCIA"
                  value={nombreRazonSocial}
                  onChange={(e) => setNombreRazonSocial(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm uppercase focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Régimen Fiscal *
                  </label>
                  <select
                    value={regimenFiscal}
                    onChange={(e) => setRegimenFiscal(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="601">601 - General de Ley Personas Morales</option>
                    <option value="603">603 - Personas Morales con Fines no Lucrativos</option>
                    <option value="605">605 - Sueldos y Salarios e Ingresos Asimilados</option>
                    <option value="606">606 - Arrendamiento</option>
                    <option value="612">612 - Personas Físicas con Actividades Empresariales</option>
                    <option value="621">621 - Incorporación Fiscal</option>
                    <option value="626">626 - Régimen Simplificado de Confianza (RESICO)</option>
                    <option value="616">616 - Sin obligaciones fiscales</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Uso de CFDI *
                  </label>
                  <select
                    value={usoCfdi}
                    onChange={(e) => setUsoCfdi(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="G03">G03 - Gastos en general</option>
                    <option value="G01">G01 - Adquisición de mercancías</option>
                    <option value="S01">S01 - Sin efectos fiscales</option>
                    <option value="CP01">CP01 - Pagos</option>
                    <option value="D04">D04 - Donativos</option>
                  </select>
                </div>
              </div>

              <div className="pt-4 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 text-sm font-semibold transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl text-sm font-bold shadow-md shadow-blue-500/25 flex items-center gap-2 transition-all cursor-pointer"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{recovering?"Consultando comprobante…":"Timbrando con Profact…"} </span>
                    </>
                  ) : (
                    <>
                      <Building2 className="w-4 h-4" />
                      <span>{recovering?"Recuperar comprobante":"Emitir factura"}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
