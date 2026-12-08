"use client";

import { gql, useQuery, useMutation, useLazyQuery } from "@apollo/client";
import { 
  BedDouble, CheckCircle2, AlertCircle, Calendar, ArrowLeft, 
  Wifi, Coffee, Tv, Wind, Tag, Sparkles, Receipt, ShieldCheck, 
  ChevronRight, X, Loader2
} from "lucide-react";
import { useState, use, useEffect, Suspense } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ModalPagoConekta } from "@/components/ModalPagoConekta";
import { useActiveHotelId } from "@/lib/session";

const GET_HABITACION = gql`
  query ObtenerHabitacionPorId($id: Int!, $hotelId: Int) {
    obtenerHabitacionPorId(id: $id, hotelId: $hotelId) {
      id
      nombre
      descripcion
      precio
      disponible
      imagen
    }
  }
`;

const COTIZAR_TARIFA = gql`
  query CotizarTarifa(
    $habitacionId: Int!
    $fechaEntrada: String!
    $fechaSalida: String!
    $codigoCupon: String
  ) {
    cotizarTarifa(
      habitacionId: $habitacionId
      fechaEntrada: $fechaEntrada
      fechaSalida: $fechaSalida
      codigoCupon: $codigoCupon
    ) {
      habitacionNombre
      noches
      subtotalBase
      descuento
      subtotalNeto
      tasaIva
      montoIva
      tasaIsh
      montoIsh
      tasaImpuestosTotal
      impuestosTotal
      total
      moneda
      cuponAplicado {
        codigo
        tipo
        valor
      }
      desgloseNoches {
        fecha
        diaSemana
        precioBase
        multiplicador
        temporadaNombre
        precioFinalNoche
      }
    }
  }
`;

const VALIDAR_CUPON = gql`
  query ValidarCupon($codigo: String!, $subtotal: Float!) {
    validarCupon(codigo: $codigo, subtotal: $subtotal) {
      valido
      mensaje
      descuentoEstimado
      cupon {
        codigo
        tipo
        valor
      }
    }
  }
`;

const INICIAR_RESERVACION = gql`
  mutation IniciarReservacion($habitacionId: Int!, $fechaEntrada: String!, $fechaSalida: String!, $hotelId: Int, $codigoCupon:String, $totalAceptado:Float) {
    iniciarReservacion(
      codigoCupon:$codigoCupon, totalAceptado:$totalAceptado,
      habitacionId: $habitacionId
      fechaEntrada: $fechaEntrada
      fechaSalida: $fechaSalida
      hotelId: $hotelId
    ) {
      id
      estado
    }
  }
`;

function HabitacionDetailsContent({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const router = useRouter();
  const habitacionId = parseInt(resolvedParams.id, 10);
  const hotelId = useActiveHotelId();

  const [fechaEntrada, setFechaEntrada] = useState("");
  const [fechaSalida, setFechaSalida] = useState("");

  useEffect(() => {
    const fechaHoy = new Date();
    const fechaManana = new Date(fechaHoy);
    fechaManana.setDate(fechaHoy.getDate() + 1);
    const fechaFinPorDefecto = new Date(fechaHoy);
    fechaFinPorDefecto.setDate(fechaHoy.getDate() + 3);

    setFechaEntrada(fechaManana.toISOString().split("T")[0]!);
    setFechaSalida(fechaFinPorDefecto.toISOString().split("T")[0]!);
  }, []);

  // Estado para el cupón
  const [codigoCupon, setCodigoCupon] = useState("");
  const [cuponActivo, setCuponActivo] = useState("");
  const [mensajeCupon, setMensajeCupon] = useState<{ tipo: "exito" | "error"; texto: string } | null>(null);

  const [successMsg, setSuccessMsg] = useState("");
  const [reservaCreada, setReservaCreada] = useState<any>(null);

  // 1. Obtener datos de la habitación (Catálogo :4003)
  const { data: habData, loading: habLoading, error: habError } = useQuery(GET_HABITACION, {
    variables: { id: habitacionId, hotelId: hotelId ?? undefined },
    skip: !hotelId,
    fetchPolicy: "network-only"
  });

  // 2. Cotizar tarifa con impuestos (19%) y cupones (Tarifas :4006)
  const [cotizarTarifaQuery, { data: cotData, loading: cotLoading, error: cotError }] = useLazyQuery(COTIZAR_TARIFA, {
    fetchPolicy: "network-only"
  });

  // Disparar cotización cuando cambien fechas o cupón activo
  useEffect(() => {
    if (habitacionId && fechaEntrada && fechaSalida) {
      cotizarTarifaQuery({
        variables: {
          habitacionId,
          hotelId: hotelId ?? undefined,
          fechaEntrada,
          fechaSalida,
          codigoCupon: cuponActivo || null
        }
      });
    }
  }, [habitacionId, fechaEntrada, fechaSalida, cuponActivo, cotizarTarifaQuery]);

  // 3. Mutación para reservar (:4002)
  const [iniciarReservacion, { loading: booking }] = useMutation(INICIAR_RESERVACION);

  // Manejador para aplicar cupón
  const handleAplicarCupon = () => {
    if (!codigoCupon.trim()) {
      setMensajeCupon({ tipo: "error", texto: "Ingresa un código de cupón" });
      return;
    }
    const cod = codigoCupon.trim().toUpperCase();
    setCuponActivo(cod);
    setMensajeCupon(null);
  };

  // Manejador para quitar cupón
  const handleQuitarCupon = () => {
    setCodigoCupon("");
    setCuponActivo("");
    setMensajeCupon(null);
  };

  // Feedback de validación de cupón proveniente de la cotización
  useEffect(() => {
    if (cotData?.cotizarTarifa) {
      if (cuponActivo && cotData.cotizarTarifa.cuponAplicado) {
        setMensajeCupon({
          tipo: "exito",
          texto: `¡Cupón ${cotData.cotizarTarifa.cuponAplicado.codigo} aplicado con éxito!`
        });
      } else if (cuponActivo && !cotData.cotizarTarifa.cuponAplicado) {
        setMensajeCupon({
          tipo: "error",
          texto: `El cupón "${cuponActivo}" no es válido para esta reservación o ha expirado.`
        });
      }
    }
  }, [cotData, cuponActivo]);

  const handleReservar = async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      router.push("/login");
      return;
    }

    try {
      if (!cotData?.cotizarTarifa) throw new Error("Espera la cotización antes de reservar.");
      const res = await iniciarReservacion({ 
        variables: { 
          codigoCupon:cuponActivo || null, totalAceptado:cotData.cotizarTarifa.total,
          habitacionId,
          hotelId: hotelId ?? undefined,
          fechaEntrada,
          fechaSalida
        } 
      });

      const nuevaReserva = res.data?.iniciarReservacion;
      if (nuevaReserva?.id) {
        setSuccessMsg("¡Habitación apartada! Procede a ingresar tu método de pago.");
        setReservaCreada(nuevaReserva);
      }
    } catch (err: any) {
      alert("Error al reservar: " + err.message);
    }
  };

  if (habLoading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (habError || !habData?.obtenerHabitacionPorId) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4">
        <div className="bg-rose-50 text-rose-800 border border-rose-200 p-8 rounded-3xl flex flex-col items-center gap-4 text-center max-w-md shadow-xs">
          <AlertCircle className="w-12 h-12 text-rose-600" />
          <div>
            <h2 className="text-xl font-bold mb-2 text-slate-900">Habitación no encontrada</h2>
            <p className="text-slate-600">{habError?.message || "La habitación que buscas no existe."}</p>
          </div>
          <Link href={hotelId ? `/habitaciones?hotelId=${hotelId}` : "/habitaciones"} className="mt-4 inline-flex items-center gap-2 text-blue-600 hover:text-blue-700 font-semibold">
            <ArrowLeft className="w-4 h-4" /> Volver al catálogo
          </Link>
        </div>
      </div>
    );
  }

  const hab = habData.obtenerHabitacionPorId;
  const cotizacion = cotData?.cotizarTarifa;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <Link href={hotelId ? `/habitaciones?hotelId=${hotelId}` : "/habitaciones"} className="inline-flex items-center gap-2 text-slate-500 hover:text-blue-600 mb-6 font-medium transition-colors">
        <ArrowLeft className="w-4 h-4" />
        Volver al catálogo
      </Link>

      {successMsg && (
        <div className="mb-8 flex items-center justify-center">
          <div className="bg-emerald-50 text-emerald-800 border border-emerald-200 px-6 py-4 rounded-full flex items-center gap-2.5 shadow-sm animate-fade-in-up">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span className="font-semibold">{successMsg}</span>
          </div>
        </div>
      )}

      <div className="bg-white rounded-3xl shadow-xl shadow-slate-200/50 overflow-hidden border border-slate-200/80">
        {/* Banner / Foto */}
        <div className="aspect-[21/9] bg-gradient-to-br from-blue-50/70 to-slate-100 relative overflow-hidden flex items-center justify-center">
          {hab.imagen ? (
            <img
              src={hab.imagen}
              alt={hab.nombre}
              className="w-full h-full object-cover"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
                const fallback = e.currentTarget.nextElementSibling as HTMLElement;
                if (fallback) fallback.style.display = 'flex';
              }}
            />
          ) : null}
          <div className={`${hab.imagen ? 'hidden' : 'flex'} items-center justify-center text-slate-400 w-full h-full`}>
            <BedDouble className="w-32 h-32" />
          </div>
          {!hab.disponible && (
            <div className="absolute top-6 right-6 bg-rose-500 text-white text-sm font-bold px-4 py-2 rounded-full shadow-lg z-10">
              Agotada
            </div>
          )}
        </div>

        {/* Contenido Principal y Panel de Cotización */}
        <div className="p-6 md:p-10 lg:grid lg:grid-cols-12 lg:gap-10">
          
          {/* Columna Izquierda: Información de la Habitación */}
          <div className="lg:col-span-7 space-y-6">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 mb-3">
                <Sparkles className="w-3.5 h-3.5 text-blue-600" /> Habitación Premium Hotel
              </div>
              <h1 className="text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight">
                {hab.nombre}
              </h1>
              <p className="text-base text-slate-600 mt-3 leading-relaxed">
                {hab.descripcion}
              </p>
            </div>

            <div className="border-t border-slate-100 pt-6">
              <h3 className="text-base font-bold text-slate-900 mb-4">Servicios y amenidades</h3>
              <div className="grid grid-cols-2 gap-3.5 text-slate-600 text-sm">
                <div className="flex items-center gap-2.5 font-medium"><Wifi className="w-4 h-4 text-blue-600" /> Wi-Fi de alta velocidad</div>
                <div className="flex items-center gap-2.5 font-medium"><Wind className="w-4 h-4 text-blue-600" /> Aire acondicionado</div>
                <div className="flex items-center gap-2.5 font-medium"><Tv className="w-4 h-4 text-blue-600" /> Smart TV 55" con streaming</div>
                <div className="flex items-center gap-2.5 font-medium"><Coffee className="w-4 h-4 text-blue-600" /> Cafetera y té de cortesía</div>
              </div>
            </div>

            {/* Desglose Diario de Temporadas si hay cotización */}
            {cotizacion && cotizacion.desgloseNoches && (
              <div className="border-t border-slate-100 pt-6">
                <h4 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-blue-600" /> Calendario diario de tarifas
                </h4>
                <div className="space-y-2">
                  {cotizacion.desgloseNoches.map((d: any, idx: number) => (
                    <div key={idx} className="flex items-center justify-between py-2 px-3.5 bg-slate-50/70 border border-slate-200/60 rounded-xl text-xs">
                      <div>
                        <span className="font-semibold text-slate-800">{d.diaSemana} {d.fecha}</span>
                        <span className="ml-2 text-slate-500 font-normal">({d.temporadaNombre})</span>
                      </div>
                      <div className="font-bold text-slate-900">
                        ${d.precioFinalNoche.toLocaleString("es-MX", { minimumFractionDigits: 2 })} MXN
                        {d.multiplicador !== 1 && (
                          <span className="ml-1 text-[10px] text-amber-600 font-semibold bg-amber-50 px-1.5 py-0.5 rounded-full border border-amber-200">
                            x{d.multiplicador}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Columna Derecha: Tarjeta Interactiva de Reserva, Cupones e Impuestos */}
          <div className="lg:col-span-5 mt-8 lg:mt-0">
            <div className="bg-slate-50 rounded-3xl p-6 sm:p-7 border border-slate-200/90 shadow-sm sticky top-24 space-y-5">
              
              {/* Encabezado de Precio Base */}
              <div className="flex justify-between items-baseline border-b border-slate-200/80 pb-4">
                <div>
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Tarifa base</span>
                  <div className="text-3xl font-black text-slate-900">${hab.precio} <span className="text-sm font-normal text-slate-500">/ noche</span></div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full">
                  <ShieldCheck className="w-3.5 h-3.5" /> Mejor precio SOA
                </span>
              </div>

              {/* Selector de Fechas de Estancia */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-2">Fechas de Hospedaje</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="bg-white p-2.5 rounded-xl border border-slate-200 shadow-2xs">
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Check-in</span>
                    <input
                      type="date"
                      value={fechaEntrada}
                      min={new Date().toISOString().split("T")[0]}
                      onChange={(e) => setFechaEntrada(e.target.value)}
                      className="w-full text-xs font-semibold text-slate-800 bg-transparent focus:outline-none"
                    />
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-slate-200 shadow-2xs">
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Check-out</span>
                    <input
                      type="date"
                      value={fechaSalida}
                      min={fechaEntrada}
                      onChange={(e) => setFechaSalida(e.target.value)}
                      className="w-full text-xs font-semibold text-slate-800 bg-transparent focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Caja de Cupones de Descuento (Tarifas :4006) */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-blue-600" /> ¿Tienes un cupón?
                  </label>
                  {cuponActivo && (
                    <button
                      type="button"
                      onClick={handleQuitarCupon}
                      className="text-[11px] text-rose-600 hover:text-rose-700 font-semibold flex items-center gap-0.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Quitar
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Ej. HOTEL10, VERANO20"
                    value={codigoCupon}
                    onChange={(e) => setCodigoCupon(e.target.value.toUpperCase())}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAplicarCupon();
                      }
                    }}
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold uppercase tracking-wider text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={handleAplicarCupon}
                    disabled={cotLoading}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {cotLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Aplicar"}
                  </button>
                </div>

                {/* Mensaje de estado del cupón */}
                {mensajeCupon && (
                  <div className={`p-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 ${
                    mensajeCupon.tipo === "exito" 
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200" 
                      : "bg-rose-50 text-rose-800 border border-rose-200"
                  }`}>
                    {mensajeCupon.tipo === "exito" ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                    <span>{mensajeCupon.texto}</span>
                  </div>
                )}

                {/* Sugerencias rápidas de cupones */}
                <div className="pt-1">
                  <span className="block text-[10px] text-slate-400 font-semibold mb-1">Cupones disponibles:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {["HOTEL10", "VERANO20", "BIENVENIDA200"].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setCodigoCupon(c);
                          setCuponActivo(c);
                        }}
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-md border transition-all cursor-pointer ${
                          cuponActivo === c
                            ? "bg-blue-600 text-white border-blue-600 font-bold"
                            : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300"
                        }`}
                      >
                        🏷️ {c}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Resumen de Tarifas e Impuestos (19% IVA/ISH) */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-2 text-xs">
                <div className="font-bold text-slate-800 pb-2 border-b border-slate-100 flex items-center justify-between">
                  <span className="flex items-center gap-1.5"><Receipt className="w-3.5 h-3.5 text-blue-600" /> Resumen de Cotización</span>
                  {cotLoading && <span className="text-[10px] text-blue-600 font-normal animate-pulse">Calculando...</span>}
                </div>

                {cotizacion ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex justify-between text-slate-600">
                      <span>{cotizacion.noches} noche{cotizacion.noches > 1 ? "s" : ""} (Estancia)</span>
                      <span className="font-semibold text-slate-900">${cotizacion.subtotalBase.toLocaleString("es-MX", { minimumFractionDigits: 2 })}</span>
                    </div>

                    {cotizacion.descuento > 0 && (
                      <div className="flex justify-between text-emerald-600 font-bold">
                        <span>Descuento ({cotizacion.cuponAplicado?.codigo || "Cupón"})</span>
                        <span>-${cotizacion.descuento.toLocaleString("es-MX", { minimumFractionDigits: 2 })}</span>
                      </div>
                    )}

                    <div className="flex justify-between text-slate-500 text-[11px] pt-1">
                      <span>Subtotal neto</span>
                      <span>${cotizacion.subtotalNeto.toLocaleString("es-MX", { minimumFractionDigits: 2 })}</span>
                    </div>

                    {/* Desglose de Impuestos (19% = 16% IVA + 3% ISH) */}
                    <div className="flex justify-between text-slate-500 text-[11px]">
                      <span>IVA (16%)</span>
                      <span>${cotizacion.montoIva.toLocaleString("es-MX", { minimumFractionDigits: 2 })}</span>
                    </div>

                    <div className="flex justify-between text-slate-500 text-[11px]">
                      <span>ISH (3% Hospedaje)</span>
                      <span>${cotizacion.montoIsh.toLocaleString("es-MX", { minimumFractionDigits: 2 })}</span>
                    </div>

                    <div className="flex justify-between text-slate-600 font-semibold pt-1 border-t border-slate-100">
                      <span>Impuestos totales (19%)</span>
                      <span>${cotizacion.impuestosTotal.toLocaleString("es-MX", { minimumFractionDigits: 2 })}</span>
                    </div>

                    {/* Total Final */}
                    <div className="flex justify-between items-baseline pt-2 border-t-2 border-slate-900 text-sm font-black text-slate-900">
                      <span>Total a pagar</span>
                      <span className="text-xl text-blue-600">${cotizacion.total.toLocaleString("es-MX", { minimumFractionDigits: 2 })} <span className="text-[10px] font-bold text-slate-500">MXN</span></span>
                    </div>
                  </div>
                ) : (
                  <div className="py-2 text-center text-slate-400">
                    Cargando cotización...
                  </div>
                )}
              </div>

              {/* Botón de Reservar */}
              <button
                disabled={!hab.disponible || booking || cotLoading || !cotizacion}
                onClick={handleReservar}
                className="w-full flex items-center justify-center gap-2 py-4 px-6 rounded-2xl shadow-md shadow-blue-600/20 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-600 disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:shadow-lg hover:-translate-y-0.5 cursor-pointer"
              >
                {booking ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Apartando habitación...</span>
                  </>
                ) : hab.disponible ? (
                  <>
                    <Calendar className="w-5 h-5" />
                    <span>Apartar y Pagar Reservación</span>
                    <ChevronRight className="w-4 h-4 ml-auto" />
                  </>
                ) : (
                  "Habitación Agotada"
                )}
              </button>
              
              <p className="text-[11px] text-center text-slate-400 leading-tight">
                Al apartar, la habitación se reserva por 15 minutos mientras completas tu pago seguro en Conekta.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Modal de Pago con Conekta pasando el monto total cotizado */}
      <ModalPagoConekta
        isOpen={!!reservaCreada}
        onClose={() => {
          setReservaCreada(null);
          router.push(`/reservaciones?hotelId=${hotelId}`);
        }}
        reservacionId={reservaCreada?.id}
        habitacionId={habitacionId}
        habitacionNombre={hab.nombre}
        montoSugerido={cotizacion?.total || Number(hab.precio) * 2}
        codigoCupon={cuponActivo || undefined}
        onPaymentSuccess={() => {
          setTimeout(() => {
            router.push(`/reservaciones?hotelId=${hotelId}`);
          }, 1500);
        }}
      />
    </div>
  );
}

export default function HabitacionDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600"></div>
      </div>
    }>
      <HabitacionDetailsContent params={params} />
    </Suspense>
  );
}
