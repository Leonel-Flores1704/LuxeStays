"use client";

import { authenticatedFetch, downloadInvoice } from "@/lib/authenticated-fetch";

import { gql, useQuery, useMutation } from "@apollo/client";
import { useEffect, useState, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { 
  CalendarX2, 
  CheckCircle, 
  Clock, 
  AlertCircle, 
  Loader2, 
  CreditCard, 
  FileText, 
  Download,
  CalendarCheck2,
  ArrowLeft
} from "lucide-react";
import Link from "next/link";
import { ModalPagoConekta } from "@/components/ModalPagoConekta";
import { MenuRestaurante } from "@/components/MenuRestaurante";
import { ModalFacturacion } from "@/components/ModalFacturacion";
import { useActiveHotelId, useIsClient, useSessionClaims, useSessionToken } from "@/lib/session";

const GET_MIS_RESERVACIONES = gql`
  query ObtenerMisReservaciones($hotelId: Int!) {
    obtenerMisReservaciones(hotelId: $hotelId) {
      id
      hotelId
      usuarioId
      habitacionId
      fechaEntrada
      fechaSalida
      estado
      expiracionPago
    }
  }
`;

const GET_HOTEL_FEATURES = gql`
  query ObtenerHotelPublicoFeatures($hotelId: Int!) {
    obtenerHotelPublico(hotelId: $hotelId) {
      id
      nombre
      plan
      features {
        maxHabitaciones
        facturacionSat
        roomService
        pagosOnlineConekta
      }
    }
  }
`;

const CANCELAR_RESERVACION = gql`
  mutation CancelarReservacion($id: Int!, $hotelId: Int) {
    cancelarReservacion(id: $id, hotelId: $hotelId) {
      id
      estado
    }
  }
`;

interface Reservacion {
  id: number;
  hotelId: number;
  usuarioId: string;
  habitacionId: number;
  fechaEntrada: string;
  fechaSalida: string;
  estado: "APARTADA" | "CONFIRMADA" | "CANCELADA" | string;
  expiracionPago?: string | null;
}

interface FacturaInfo {
  id: number;
  uuid: string;
  folio?: string;
  montoTotal?: number;
  estado?: string;
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export default function MisReservacionesPage() {
  const router = useRouter();
  const token = useSessionToken();
  const claims = useSessionClaims();
  const isMounted = useIsClient();
  const hotelId = useActiveHotelId();
  const [reservaParaPagar, setReservaParaPagar] = useState<Reservacion | null>(null);
  const [reservaParaFacturar, setReservaParaFacturar] = useState<Reservacion | null>(null);
  const [facturasMap, setFacturasMap] = useState<Record<number, FacturaInfo>>({});
  const [invoiceLookupError, setInvoiceLookupError] = useState<string | null>(null);

  const FACTURACION_API_URL = process.env.NEXT_PUBLIC_FACTURACION_API_URL || "http://localhost:4008/api/facturacion";

  useEffect(() => {
    if (!isMounted) return;
    if (!token) {
      router.replace("/login");
      return;
    }
    if (claims?.rol === "ADMIN") {
      router.replace("/admin/reservaciones");
    }
  }, [claims?.rol, isMounted, router, token]);

  const { data, loading, error, refetch } = useQuery(GET_MIS_RESERVACIONES, {
    variables: { hotelId: hotelId ?? 0 },
    skip: !token || !isMounted || !hotelId,
    fetchPolicy: "network-only",
  });

  const { data: hotelData, error: hotelError } = useQuery(GET_HOTEL_FEATURES, {
    variables: { hotelId: hotelId ?? 0 },
    skip: !isMounted || !hotelId,
  });
  const hotel = hotelData?.obtenerHotelPublico;
  const facturacionDisponible = hotel?.features?.facturacionSat === true;
  const roomServiceDisponible = hotel?.features?.roomService === true;
  const pagosOnlineDisponibles = hotel?.features?.pagosOnlineConekta === true;

  const [cancelarReservacion, { loading: canceling }] = useMutation(CANCELAR_RESERVACION, {
    onCompleted: () => refetch(),
  });

  const reservaciones: Reservacion[] = useMemo(
    () => data?.obtenerMisReservaciones ?? [],
    [data]
  );

  const verificarFacturas = useCallback(async (resList: Reservacion[]) => {
    if (!facturacionDisponible) return;
    setInvoiceLookupError(null);
    const confirmadas = resList.filter((r) => r.estado === "CONFIRMADA");
    const next:typeof facturasMap={};
    try {
      for(let offset=0;offset<confirmadas.length;offset+=200){
        const response=await authenticatedFetch(FACTURACION_API_URL+'/lista',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({hotelId,ids:confirmadas.slice(offset,offset+200).map(r=>r.id)})});
        if(!response.ok)throw new Error();
        for(const factura of await response.json())next[factura.reservacionId]=factura;
      }
      setFacturasMap(next);
    }catch{setInvoiceLookupError('No se pudo consultar el estado de las facturas.');}
  }, [FACTURACION_API_URL, facturacionDisponible, hotelId]);

  useEffect(() => {
    if (reservaciones.length > 0) {
      void Promise.resolve().then(() => verificarFacturas(reservaciones));
    }
  }, [reservaciones, verificarFacturas]);

  const handleCancelar = async (reservaId: number) => {
    if (confirm("¿Estás seguro de que deseas cancelar esta reservación?")) {
      try {
        await cancelarReservacion({ variables: { id: reservaId, hotelId } });
      } catch (err: unknown) {
        alert("Error al cancelar: " + getErrorMessage(err, "No se pudo cancelar la reservación."));
      }
    }
  };

  if (!isMounted || !token || loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-[#f8fafc]">
        <Loader2 className="w-10 h-10 animate-spin text-blue-600" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#f8fafc] max-w-4xl mx-auto p-4 py-12">
        <div className="bg-rose-50 text-rose-800 border border-rose-200 p-6 rounded-2xl flex items-center gap-3 shadow-xs">
          <AlertCircle className="w-6 h-6 text-rose-600 shrink-0" />
          <p className="font-medium">Error al cargar tus reservaciones: {error.message}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#f8fafc] text-slate-900 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        
        {/* Encabezado */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Link href="/habitaciones" className="text-xs font-semibold text-slate-500 hover:text-blue-600 flex items-center gap-1 transition-colors">
                <ArrowLeft className="w-3.5 h-3.5" /> Explorar más habitaciones
              </Link>
            </div>
            <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">
              Mis Reservaciones
            </h1>
            <p className="text-slate-500 text-sm mt-1">
              Gestiona tus estancias actuales, pagos de Conekta y facturación fiscal CFDI 4.0.
            </p>
          </div>

          <Link
            href="/habitaciones"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition-all self-start sm:self-auto"
          >
            <CalendarCheck2 className="w-4 h-4" />
            <span>Nueva Reservación</span>
          </Link>
        </div>

        {hotelError && (
          <div className="mb-6 flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>No se pudieron consultar las capacidades del hotel: {hotelError.message}</span>
          </div>
        )}
        {invoiceLookupError && (
          <div className="mb-6 flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>{invoiceLookupError}</span>
          </div>
        )}

        {reservaciones.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-3xl border border-slate-200/80 shadow-xs max-w-2xl mx-auto">
            <CalendarX2 className="w-16 h-16 text-slate-300 mx-auto mb-4" />
            <h3 className="text-xl font-bold text-slate-900 mb-2">No tienes reservaciones activas</h3>
            <p className="text-slate-500 max-w-sm mx-auto mb-6 text-sm">
              Aún no has realizado ninguna reservación. Descubre nuestras habitaciones de lujo y reserva tu estancia.
            </p>
            <Link
              href="/habitaciones"
              className="inline-flex items-center justify-center px-6 py-3 border border-transparent rounded-full shadow-sm shadow-blue-500/25 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-all hover:-translate-y-0.5"
            >
              Ver Catálogo de Habitaciones
            </Link>
          </div>
        ) : (
          /* Cuadrícula de 3 columnas homologada con simetría horizontal */
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
            {reservaciones.map((res) => {
              const factura = facturasMap[res.id];

              return (
                <div
                  key={res.id}
                  className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-5 flex flex-col justify-between min-h-full transition-all hover:shadow-md"
                >
                  {/* 1. Header de la Card (Título y Estado) */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Estancia</span>
                      <h3 className="text-lg font-extrabold text-slate-900 tracking-tight">
                        Habitación #{res.habitacionId}
                      </h3>
                    </div>

                    <div className="shrink-0">
                      {res.estado === "CANCELADA" && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          Cancelada
                        </span>
                      )}
                      {res.estado === "CONFIRMADA" && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs">
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> Confirmada
                        </span>
                      )}
                      {res.estado === "APARTADA" && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          <Clock className="w-3.5 h-3.5 text-amber-600" /> Apartada
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 2. Fechas de Estancia (misma altura y distribución) */}
                  <div className="space-y-1.5 mb-4 text-xs text-slate-600 bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-500 font-medium">
                        <CalendarX2 className="w-3.5 h-3.5 text-slate-400" /> Entrada:
                      </span>
                      <span className="font-semibold text-slate-800">
                        {new Date(res.fechaEntrada).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" }) || "N/A"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-500 font-medium">
                        <Clock className="w-3.5 h-3.5 text-slate-400" /> Salida:
                      </span>
                      <span className="font-semibold text-slate-800">
                        {new Date(res.fechaSalida).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" }) || "N/A"}
                      </span>
                    </div>
                    {res.estado === "APARTADA" ? (
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60 text-amber-700 font-semibold">
                        <span>Límite de pago:</span>
                        <span>{res.expiracionPago ? new Date(res.expiracionPago).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "N/A"}</span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60 text-slate-500">
                        <span>Estado de Pago:</span>
                        <span className="text-emerald-700 font-semibold">{factura ? "CFDI Emitido" : "Garantizado"}</span>
                      </div>
                    )}
                  </div>

                  {/* 3. Área de Banners (Room Service / Error) con altura fija homologada h-[116px] */}
                  {roomServiceDisponible && (
                    <div className="w-full">
                      <MenuRestaurante hotelId={res.hotelId} reservationId={res.id} estadoReservacion={res.estado} enabled={roomServiceDisponible} />
                    </div>
                  )}

                  {/* 4. Línea divisoria horizontal a exactamente 16px (my-4) debajo del banner */}
                  <div className="border-t border-slate-200 my-4" />

                  {/* 5. Footer de la Card con botones consistentes (h-[44px] y rounded-[8px]) */}
                  <div className="flex flex-col gap-2 w-full">
                    {/* Caso APARTADA */}
                    {res.estado === "APARTADA" && (
                      <>
                        {pagosOnlineDisponibles ? (
                          <button
                            disabled={!!res.expiracionPago && Date.parse(res.expiracionPago)<=Date.now()} onClick={() => setReservaParaPagar(res)}
                            className="w-full h-[44px] rounded-[8px] bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all hover:-translate-y-0.5 cursor-pointer"
                          >
                            <CreditCard className="w-4 h-4" />
                            <span>{res.expiracionPago && Date.parse(res.expiracionPago)<=Date.now() ? "Apartado vencido" : "Pagar con Conekta"}</span>
                          </button>
                        ) : (
                          <p className="text-center text-xs text-slate-500">Para pagar, acude directamente a la recepción del hotel.</p>
                        )}
                        <button
                          disabled={canceling}
                          onClick={() => handleCancelar(res.id)}
                          className="w-full py-1 text-xs font-semibold text-rose-600 hover:text-rose-700 hover:underline transition-colors disabled:opacity-50 text-center cursor-pointer"
                        >
                          Cancelar reservación
                        </button>
                      </>
                    )}

                    {/* Caso CONFIRMADA */}
                    {res.estado === "CONFIRMADA" && facturacionDisponible && (
                      factura ? (
                        <div className="w-full flex flex-col gap-2">
                          <div className="flex items-center justify-between text-[11px] px-1">
                            <span className="font-mono text-slate-500 truncate" title={factura.uuid}>
                              UUID: {factura.uuid.substring(0, 8)}...
                            </span>
                            <span className="font-bold text-blue-600">CFDI 4.0 SAT</span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => void downloadInvoice(FACTURACION_API_URL, factura.id, "pdf").catch(() => setInvoiceLookupError("No se pudo descargar la factura."))}
                              className="flex-1 h-[44px] rounded-[8px] bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Download className="w-4 h-4" /> PDF
                            </button>
                            <button
                              onClick={() => void downloadInvoice(FACTURACION_API_URL, factura.id, "xml").catch(() => setInvoiceLookupError("No se pudo descargar la factura."))}
                              className="flex-1 h-[44px] rounded-[8px] bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Download className="w-4 h-4" /> XML
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={() => setReservaParaFacturar(res)}
                          className="w-full h-[44px] rounded-[8px] bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-bold shadow-xs shadow-blue-500/20 flex items-center justify-center gap-2 transition-all hover:-translate-y-0.5 cursor-pointer"
                        >
                          <FileText className="w-4 h-4" />
                          <span>Solicitar Factura SAT</span>
                        </button>
                      )
                    )}
                    {res.estado === "CONFIRMADA" && !facturacionDisponible && (
                      <p className="text-center text-[11px] text-slate-500">
                        Para solicitar factura, acude directamente a la recepción del hotel.
                      </p>
                    )}

                    {/* Caso CANCELADA */}
                    {res.estado === "CANCELADA" && (
                      <div className="h-[44px] rounded-[8px] bg-slate-100 text-slate-400 text-xs font-semibold flex items-center justify-center border border-slate-200/60">
                        Reservación cancelada
                      </div>
                    )}
                  </div>

                </div>
              );
            })}
          </div>
        )}

        {/* Modal de Pago con Conekta */}
        <ModalPagoConekta
          isOpen={!!reservaParaPagar}
          onClose={() => setReservaParaPagar(null)}
          reservacionId={reservaParaPagar?.id}
          habitacionId={reservaParaPagar?.habitacionId}
          onPaymentSuccess={() => {
            refetch();
          }}
        />

        {/* Modal de Facturación CFDI 4.0 */}
        {facturacionDisponible && (
          <ModalFacturacion
            isOpen={!!reservaParaFacturar}
            onClose={() => setReservaParaFacturar(null)}
            reservacionId={reservaParaFacturar?.id}
            habitacionId={reservaParaFacturar?.habitacionId}
            onFacturaEmitida={() => {
              if (reservaciones.length > 0) {
                verificarFacturas(reservaciones);
              }
            }}
          />
        )}

      </div>
    </div>
  );
}
