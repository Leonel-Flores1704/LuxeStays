"use client";

import { authenticatedFetch } from "@/lib/authenticated-fetch";

import React, { useState, useEffect } from "react";
import { CreditCard, ShieldCheck, Lock, X, CheckCircle2, AlertCircle, Loader2, Sparkles, ExternalLink } from "lucide-react";

interface ConektaToken {
  id: string;
}

interface ConektaError {
  message?: string;
  message_to_purchaser?: string;
}

interface ConektaTokenParams {
  card: {
    number: string;
    name: string;
    exp_year: string;
    exp_month: string;
    cvc: string;
  };
}

interface ConektaSdk {
  setPublicKey: (key: string) => void;
  setLanguage: (language: string) => void;
  Token: {
    create: (
      params: ConektaTokenParams,
      onSuccess: (token: ConektaToken) => void,
      onError: (error: ConektaError) => void
    ) => void;
  };
}

interface PagoResponse {
  error?: string;
  referencia?: string;
  conektaOrderId?: string;
  checkoutUrl?: string;
  montoTotal?: number;
  [key: string]: unknown;
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

declare global {
  interface Window {
    Conekta?: ConektaSdk;
    conekta_antifraud_config_jsonp?: () => void;
  }
}

const CONEKTA_PUBLIC_KEY = process.env.NEXT_PUBLIC_CONEKTA_PUBLIC_KEY || "";

interface ModalPagoConektaProps {
  isOpen: boolean;
  onClose: () => void;
  reservacionId?: number;
  habitacionId?: number;
  habitacionNombre?: string;
  montoSugerido?: number;
  codigoCupon?: string;
  onPaymentSuccess: () => void;
}

export function ModalPagoConekta({
  isOpen,
  onClose,
  reservacionId,
  habitacionId,
  habitacionNombre,
  montoSugerido,
  codigoCupon,
  onPaymentSuccess
}: ModalPagoConektaProps) {
  const [nombre, setNombre] = useState("");
  const [numero, setNumero] = useState("");
  const [expMes, setExpMes] = useState("");
  const [expAnio, setExpAnio] = useState("");
  const [cvc, setCvc] = useState("");
  
  const [loading, setLoading] = useState(false);
  async function consultarEstado() {
    try {
      const res=await authenticatedFetch("http://localhost:4004/api/pagos/estado/"+reservacionId);
      if(res.status===404){setErrorMsg("Aún no hay un intento registrado.");return;}
      if(!res.ok)throw new Error();
      const data=await res.json();
      setErrorMsg(data.status==='paid' ? "Pago recibido. Consulta la confirmación de tu reserva." :
        data.status==='paid_reviewed' ? "El hotel documentó la resolución del pago. Puedes solicitar el comprobante con tu referencia." :
        data.status==='paid_requires_review' ? "Pago recibido. La reserva requiere revisión por el hotel. Conserva la referencia y evita un nuevo pago." :
        data.status==='awaiting_confirmation' ? "Pago recibido. La confirmación de tu reserva está en proceso." :
        data.status==='pending_reconciliation' ? "En conciliación. Espera la verificación antes de volver a pagar." : "Estado del pago: "+data.status);
    }catch{setErrorMsg("No se pudo consultar el estado del pago.");}
  }
  const [errorMsg, setErrorMsg] = useState("");
  const [pagoExitoso, setPagoExitoso] = useState<PagoResponse | null>(null);
  const [tab, setTab] = useState<"tarjeta" | "checkout">("tarjeta");

  useEffect(() => {
    if (typeof window !== "undefined") {
      // Evitar el error de consola de antifraude de Conekta
      if (!window.conekta_antifraud_config_jsonp) {
        window.conekta_antifraud_config_jsonp = () => {};
      }
      if (window.Conekta && CONEKTA_PUBLIC_KEY) {
        window.Conekta.setPublicKey(CONEKTA_PUBLIC_KEY);
        window.Conekta.setLanguage("es");
      }
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // Llenar datos de prueba oficiales de Conekta
  const usarTarjetaPrueba = () => {
    setNombre("Juan Pérez");
    setNumero("4242 4242 4242 4242");
    setExpMes("12");
    setExpAnio("28");
    setCvc("123");
    setErrorMsg("");
  };

  const handleProcesarTarjeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setLoading(true);

    if (!CONEKTA_PUBLIC_KEY) {
      setLoading(false);
      setErrorMsg("Falta configurar la clave pública de Conekta para el pago con tarjeta.");
      return;
    }
    if (!window.Conekta) {
      setErrorMsg("El SDK de Conekta no se ha cargado. Verifica tu conexión a internet.");
      setLoading(false);
      return;
    }

    try {
      window.Conekta.setPublicKey(CONEKTA_PUBLIC_KEY);

      const tokenParams = {
        card: {
          number: numero.replace(/\s+/g, ""),
          name: nombre,
          exp_year: expAnio.length === 2 ? `20${expAnio}` : expAnio,
          exp_month: expMes,
          cvc: cvc
        }
      };

      // 1. Tokeniza la targeta en el navegador con Conekta
      window.Conekta.Token.create(
        tokenParams,
        async (token) => {
          try {
            const tokenId = token.id;


            // 2. Envío del token al backend pagos-service
            const res = await authenticatedFetch("http://localhost:4004/api/pagos/procesar-tarjeta", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                reservacionId,
                tokenId,
                customerName: nombre,
                customerEmail: "huesped@hotel.com",
                customerPhone: "+525555555555",
                codigoCupon: codigoCupon || undefined
              })
            });

            const rawText = await res.text();
            let data: PagoResponse;
            try {
              data = JSON.parse(rawText) as PagoResponse;
            } catch {
              if (res.status === 404) {
                throw new Error("El servicio de pagos respondió 404. Por favor reinicia tu terminal de pagos-service con 'npx tsx --watch index.ts' para que cargue la nueva ruta.");
              }
              throw new Error(`Error en servidor (${res.status}): ${rawText.slice(0, 100)}`);
            }

            if (!res.ok) {
              throw new Error(data.error || "No se pudo completar el cargo.");
            }

            if(data.status==="paid_requires_review") throw new Error("Pago recibido para una reserva inactiva. Conserva la referencia "+data.referencia+" para la revisión del hotel.");
            if (!data.success) throw new Error("El pago aún no está confirmado.");
            setPagoExitoso(data);
            setLoading(false);
            onPaymentSuccess();
          } catch (err: unknown) {
            setErrorMsg(getErrorMessage(err, "Error al procesar el pago."));
            setLoading(false);
          }
        },
        (error) => {
          console.error("Error al tokenizar con Conekta:", error);
          setErrorMsg(error.message_to_purchaser || error.message || "Datos de tarjeta no válidos.");
          setLoading(false);
        }
      );
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, "Ocurrió un error inesperado."));
      setLoading(false);
    }
  };

  // Crear orden y abrir Checkout Oficial de Conekta
  const handleCheckoutConekta = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await authenticatedFetch("http://localhost:4004/api/pagos/crear-orden", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservacionId,
          customerName: "Huésped Hotel",
          customerEmail: "huesped@hotel.com",
          codigoCupon: codigoCupon || undefined
        })
      });

      const rawText = await res.text();
      let data: PagoResponse;
      try {
        data = JSON.parse(rawText) as PagoResponse;
      } catch {
        throw new Error("Respuesta inválida del servicio de pagos.");
      }

      if (!res.ok) throw new Error(data.error || "Error al crear la orden de Conekta.");

      if (data.checkoutUrl) {
        window.open(data.checkoutUrl, "_blank");
      } else {
        alert("Orden generada con ID: " + data.conektaOrderId);
      }
      setLoading(false);
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, "Error al conectar con Conekta."));
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
      <div className="bg-white rounded-2xl max-w-sm sm:max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden relative max-h-[92vh] flex flex-col">
        
        {/* Cabecera del modal compacta */}
        <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-900 text-white px-5 py-3.5 relative shrink-0">
          <button
            onClick={onClose}
            className="absolute top-3.5 right-4 text-slate-400 hover:text-white p-1 rounded-full hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
          
          <div className="flex items-center gap-1.5 mb-0.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              <ShieldCheck className="w-3 h-3" /> Conekta Pay
            </span>
          </div>

          <h2 className="text-lg font-bold tracking-tight">Pagar Reservación #{reservacionId}</h2>
          <p className="text-slate-300 text-xs truncate">
            {habitacionNombre ? `Habitación: ${habitacionNombre}` : `Habitación #${habitacionId}`}
          </p>
        </div>

        {/* Contenido con scroll si es necesario */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1">
          {pagoExitoso ? (
            <div className="text-center py-4">
              <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-3 animate-bounce">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-1">¡Pago Confirmado!</h3>
              <p className="text-slate-600 mb-3 text-xs leading-relaxed">
                Tu cobro ha sido procesado exitosamente por Conekta. El estado de tu reservación ahora es <strong className="text-emerald-600">CONFIRMADA</strong>.
              </p>
              
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 text-left text-xs text-slate-600 space-y-1 mb-4">
                <div><strong>Referencia:</strong> {pagoExitoso.referencia || "N/A"}</div>
                {pagoExitoso.conektaOrderId && <div><strong>Orden Conekta:</strong> {pagoExitoso.conektaOrderId}</div>}
                <div><strong>Reservación SOA:</strong> #{reservacionId}</div>
                <div><strong>Monto:</strong> ${pagoExitoso.montoTotal ? pagoExitoso.montoTotal.toLocaleString() : montoSugerido || "1,500"} MXN</div>
              </div>

              <button
                onClick={onClose}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-xl shadow-md transition-all cursor-pointer"
              >
                Cerrar y Ver Reservaciones
              </button>
            </div>
          ) : (
            <div>
              {/* Resumen de Total a Pagar con Impuestos y Cupón */}
              <div className="mb-3.5 p-3.5 bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200/90 rounded-2xl flex items-center justify-between shadow-2xs">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Total a Pagar (IVA 16% + ISH 3% inc.)</span>
                  <div className="text-xl font-black text-blue-600">
                    ${montoSugerido ? montoSugerido.toLocaleString("es-MX", { minimumFractionDigits: 2 }) : "0.00"} <span className="text-[11px] font-bold text-slate-500">MXN</span>
                  </div>
                </div>
                {codigoCupon && (
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 text-xs font-bold rounded-full border border-emerald-300 shadow-2xs">
                    🏷️ {codigoCupon}
                  </span>
                )}
              </div>

              {/* Pestañas compactas */}
              <div className="flex bg-slate-100 p-1 rounded-xl mb-3 text-xs font-semibold text-slate-600">
                <button
                  type="button"
                  onClick={() => setTab("tarjeta")}
                  className={`flex-1 py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                    tab === "tarjeta" ? "bg-white text-slate-900 shadow-xs" : "hover:text-slate-900"
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5 text-blue-600" /> Tarjeta Directa
                </button>
                <button
                  type="button"
                  onClick={() => setTab("checkout")}
                  className={`flex-1 py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                    tab === "checkout" ? "bg-white text-slate-900 shadow-xs" : "hover:text-slate-900"
                  }`}
                >
                  <ExternalLink className="w-3.5 h-3.5 text-indigo-600" /> Checkout (OXXO/SPEI)
                </button>
              </div>

              <button type="button" onClick={consultarEstado} className="mb-3 text-sm underline">Consultar estado del pago</button>
              {errorMsg && (
                <div className="mb-3 bg-rose-50 text-rose-800 border border-rose-200 p-2.5 rounded-xl flex items-start gap-2 text-xs leading-snug">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span role="status">{errorMsg}</span>
                </div>
              )}

              {tab === "tarjeta" ? (
                <form onSubmit={handleProcesarTarjeta} className="space-y-3">
                  {/* Tarjeta Visual Compacta y Elegante */}
                  <div className="bg-gradient-to-tr from-slate-800 to-slate-950 text-white p-3.5 rounded-xl shadow-md border border-slate-700 relative overflow-hidden">
                    <div className="flex justify-between items-center mb-3">
                      <div className="w-7 h-5 bg-amber-400/90 rounded-[4px]"></div>
                      <span className="text-[10px] uppercase tracking-widest text-slate-400 font-bold">Conekta Pay</span>
                    </div>
                    <div className="text-sm tracking-widest font-mono font-semibold mb-2.5 text-slate-100">
                      {numero || "•••• •••• •••• ••••"}
                    </div>
                    <div className="flex justify-between items-end text-[11px] text-slate-300">
                      <div>
                        <div className="text-[9px] text-slate-400 uppercase">Titular</div>
                        <div className="font-semibold truncate max-w-[150px]">{nombre || "NOMBRE DEL TITULAR"}</div>
                      </div>
                      <div>
                        <div className="text-[9px] text-slate-400 uppercase text-right">Vence</div>
                        <div className="font-semibold font-mono">{expMes || "MM"}/{expAnio || "AA"}</div>
                      </div>
                    </div>
                  </div>

                  {/* Botón para llenar tarjeta de prueba */}
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-slate-500">¿Haciendo pruebas?</span>
                    <button
                      type="button"
                      onClick={usarTarjetaPrueba}
                      className="font-bold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 hover:underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3 text-amber-500" /> Usar Tarjeta de Prueba
                    </button>
                  </div>

                  {/* Campos de Entrada Compactos */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Nombre del titular</label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. Juan Pérez"
                      value={nombre}
                      onChange={(e) => setNombre(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Número de tarjeta</label>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        maxLength={19}
                        placeholder="4242 4242 4242 4242"
                        value={numero}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim();
                          setNumero(val);
                        }}
                        className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all"
                      />
                      <CreditCard className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Mes</label>
                      <input
                        type="text"
                        required
                        maxLength={2}
                        placeholder="MM"
                        value={expMes}
                        onChange={(e) => setExpMes(e.target.value.replace(/\D/g, ""))}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-center focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">Año</label>
                      <input
                        type="text"
                        required
                        maxLength={2}
                        placeholder="AA"
                        value={expAnio}
                        onChange={(e) => setExpAnio(e.target.value.replace(/\D/g, ""))}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-center focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">CVC</label>
                      <input
                        type="password"
                        required
                        maxLength={4}
                        placeholder="•••"
                        value={cvc}
                        onChange={(e) => setCvc(e.target.value.replace(/\D/g, ""))}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-center focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full mt-2 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-md flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Procesando pago con Conekta...</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>Pagar con Conekta</span>
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <div className="py-4 text-center space-y-3">
                  <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mx-auto">
                    <ExternalLink className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm">Checkout Oficial de Conekta</h4>
                    <p className="text-slate-500 text-xs mt-0.5 max-w-xs mx-auto">
                      Paga en efectivo en OXXO, transferencia SPEI o tarjeta alojada directamente en Conekta.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleCheckoutConekta}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-md flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
                    <span>Abrir Enlace de Pago Conekta</span>
                  </button>
                </div>
              )}

              {/* Pie de modal */}
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Lock className="w-3 h-3 text-slate-400" /> SSL Seguro
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
