"use client";

import { gql, useQuery } from "@apollo/client";
import { BedDouble, AlertCircle, Calendar, Filter, ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useActiveHotelId, useSessionClaims, useSessionToken } from "@/lib/session";

interface HotelOption {
  id: number;
  nombre: string;
  plan: string;
}

interface RoomOption {
  id: number;
  nombre: string;
  descripcion: string | null;
  precio: number;
  disponible: boolean;
  imagen: string | null;
}

const GET_PUBLIC_HOTELS = gql`
  query ObtenerHotelesPublicos {
    obtenerHotelesPublicos {
      id
      nombre
      plan
    }
  }
`;

const GET_HABITACIONES = gql`
  query ObtenerTodasLasHabitaciones($soloDisponibles: Boolean, $hotelId: Int) {
    obtenerHabitaciones(soloDisponibles: $soloDisponibles, hotelId: $hotelId) {
      id
      nombre
      descripcion
      precio
      disponible
      imagen
    }
  }
`;

export default function HabitacionesCatalogPage() {
  const [soloDisponibles, setSoloDisponibles] = useState(false);
  const requestedHotelId = useActiveHotelId();
  const session = useSessionClaims();
  const token = useSessionToken();
  const [manualSelection, setManualSelection] = useState<{ hotelId: number; token: string | null } | null>(null);
  const { data: hotelData, loading: hotelsLoading, error: hotelsError } = useQuery(GET_PUBLIC_HOTELS, {
    fetchPolicy: "network-only",
  });
  const hotels: HotelOption[] = hotelData?.obtenerHotelesPublicos ?? [];
  const sessionHotelId = typeof session?.tenantId === "number" && session.tenantId > 0
    ? session.tenantId
    : null;
  const isAdmin = session?.rol === "ADMIN";
  const hasHotel = (id: number | null | undefined) => id != null && hotels.some((hotel) => hotel.id === id);
  const selectedHotelId =
    isAdmin && hasHotel(sessionHotelId)
      ? sessionHotelId
      : manualSelection?.token === token && hasHotel(manualSelection.hotelId)
        ? manualSelection.hotelId
        : hasHotel(sessionHotelId)
          ? sessionHotelId
          : hasHotel(requestedHotelId)
            ? requestedHotelId
            : hotels[0]?.id ?? null;
  const selectableHotels = isAdmin && sessionHotelId
    ? hotels.filter((hotel) => hotel.id === sessionHotelId)
    : hotels;

  const { data, loading, error } = useQuery(GET_HABITACIONES, {
    variables: { soloDisponibles: soloDisponibles || undefined, hotelId: selectedHotelId ?? undefined },
    skip: !selectedHotelId,
    fetchPolicy: "network-only",
  });
  const router = useRouter();
  const habitaciones: RoomOption[] = data?.obtenerHabitaciones ?? [];
  const planLabel: Record<string, string> = { BRONZE: "Bronce", SILVER: "Plata", GOLD: "Oro" };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      {/* Botón volver a inicio / SaaS */}
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-blue-600 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Volver a Inicio (LuxeStays SaaS)</span>
        </Link>
      </div>

      <div className="text-center mb-10">
        <span className="inline-block bg-blue-50 text-blue-700 text-xs font-bold tracking-wider uppercase px-3.5 py-1.5 rounded-full mb-3 border border-blue-200/70">
          Demo Interactivo para Huéspedes
        </span>
        <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 tracking-tight mb-4">
          Encuentra tu estancia perfecta
        </h1>
        <p className="text-lg text-slate-600 max-w-2xl mx-auto">
          Descubre nuestras habitaciones de lujo diseñadas para ofrecerte la máxima comodidad y una experiencia inolvidable.
        </p>
      </div>

      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-xs">
          <span className="text-sm font-semibold text-slate-700">Hotel</span>
          <select
            value={selectedHotelId ?? ""}
            disabled={hotelsLoading || selectableHotels.length === 0 || (isAdmin && !!sessionHotelId)}
            onChange={(event) => {
              const nextHotelId = Number(event.target.value);
              if (!hasHotel(nextHotelId)) return;
              setManualSelection({ hotelId: nextHotelId, token });
              router.replace(`/habitaciones?hotelId=${nextHotelId}`, { scroll: false });
            }}
            className="min-w-52 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-50"
          >
            {hotelsLoading && <option value="">Cargando hoteles...</option>}
            {!hotelsLoading && selectableHotels.length === 0 && <option value="">Sin hoteles disponibles</option>}
            {selectableHotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.nombre} · Plan {planLabel[hotel.plan] ?? hotel.plan}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2 cursor-pointer bg-white px-4 py-2.5 rounded-full border border-slate-200 shadow-xs hover:border-slate-300 transition-colors">
          <Filter className="w-4 h-4 text-blue-600" />
          <span className="text-sm font-semibold text-slate-700">Mostrar solo disponibles</span>
          <div className="relative inline-block w-10 mr-1 align-middle select-none transition duration-200 ease-in ml-2">
            <input
              type="checkbox"
              aria-label="Mostrar solo disponibles"
              className="toggle-checkbox absolute block w-5 h-5 rounded-full bg-white border-4 border-slate-300 appearance-none cursor-pointer transition-transform duration-200 ease-in-out"
              style={{
                transform: soloDisponibles ? 'translateX(100%)' : 'translateX(0)',
                borderColor: soloDisponibles ? '#2563eb' : '#cbd5e1',
                backgroundColor: soloDisponibles ? '#2563eb' : '#fff'
              }}
              checked={soloDisponibles}
              onChange={(e) => setSoloDisponibles(e.target.checked)}
            />
            <span className={`toggle-label block overflow-hidden h-5 rounded-full cursor-pointer transition-colors duration-200 ease-in-out ${soloDisponibles ? 'bg-blue-100' : 'bg-slate-200'}`}></span>
          </div>
        </label>
      </div>

      {hotelsError && (
        <div role="alert" className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          No se pudieron cargar los hoteles: {hotelsError.message}
        </div>
      )}

      {hotelsLoading || loading ? (
        <div className="min-h-[40vh] flex items-center justify-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600"></div>
        </div>
      ) : hotels.length === 0 ? (
        <div className="text-center py-20 text-slate-500 bg-white rounded-3xl border border-slate-200/80 shadow-xs">
          No hay hoteles públicos disponibles por el momento.
        </div>
      ) : !selectedHotelId ? (
        <div className="text-center py-20 text-slate-500 bg-white rounded-3xl border border-slate-200/80 shadow-xs">
          Selecciona un hotel para explorar sus habitaciones.
        </div>
      ) : error ? (
        <div className="min-h-[40vh] flex items-center justify-center p-4">
          <div className="bg-rose-50 text-rose-800 border border-rose-200 p-6 rounded-2xl flex items-center gap-3 shadow-xs">
            <AlertCircle className="w-6 h-6 text-rose-600" />
            <p className="font-medium">Error al cargar el catálogo: {error.message}</p>
          </div>
        </div>
      ) : habitaciones.length === 0 ? (
        <div className="text-center py-20 text-slate-500 bg-white rounded-3xl border border-slate-200/80 shadow-xs">
          No se encontraron habitaciones disponibles para este hotel.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {habitaciones.map((hab) => (
            <div
              key={hab.id}
              className="group bg-white rounded-3xl shadow-sm hover:shadow-xl overflow-hidden border border-slate-200/80 hover:border-blue-200 transition-all duration-300 flex flex-col hover:-translate-y-1"
            >
              <div className="aspect-video bg-gradient-to-br from-blue-50/60 to-slate-100 relative overflow-hidden flex items-center justify-center">
                {hab.imagen ? (
                  <img
                    src={hab.imagen}
                    alt={hab.nombre}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    loading="lazy"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                      const fallback = e.currentTarget.nextElementSibling as HTMLElement;
                      if (fallback) fallback.style.display = 'flex';
                    }}
                  />
                ) : null}
                <div 
                  className={`text-slate-400 group-hover:text-blue-500 group-hover:scale-105 transition-all duration-500 ${hab.imagen ? 'hidden' : 'flex'} items-center justify-center w-full h-full`}
                >
                  <BedDouble className="w-20 h-20" />
                </div>
                {!hab.disponible && (
                  <div className="absolute top-4 right-4 bg-rose-500 text-white text-xs font-bold px-3 py-1.5 rounded-full shadow-md z-10">
                    Agotada
                  </div>
                )}
              </div>
              
              <div className="p-6 flex flex-col flex-1 relative">
                <div className="flex justify-between items-start mb-4">
                  <h3 className="text-xl font-bold text-slate-900 leading-tight">
                    {hab.nombre}
                  </h3>
                  <div className="text-right shrink-0">
                    <span className="text-2xl font-black text-blue-600">${hab.precio}</span>
                    <span className="block text-xs font-medium text-slate-400">por noche</span>
                  </div>
                </div>
                
                <p className="text-slate-600 text-sm mb-6 flex-1 line-clamp-3 leading-relaxed">
                  {hab.descripcion}
                </p>

                <div className="flex gap-3 mt-auto">
                  <Link 
                    href={`/habitacion/${hab.id}${selectedHotelId ? `?hotelId=${selectedHotelId}` : ""}`}
                    className="flex-1 flex items-center justify-center py-3 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:text-blue-600 hover:bg-slate-50 hover:border-slate-300 transition-all text-center"
                  >
                    Ver detalles
                  </Link>
                  <Link
                    href={`/habitacion/${hab.id}${selectedHotelId ? `?hotelId=${selectedHotelId}` : ""}`}
                    className={`flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-bold transition-all shadow-sm ${
                      hab.disponible
                        ? "bg-blue-600 hover:bg-blue-700 text-white shadow-blue-500/20 hover:shadow-md hover:-translate-y-0.5"
                        : "bg-slate-100 text-slate-400 cursor-not-allowed pointer-events-none"
                    }`}
                  >
                    <Calendar className="w-4 h-4" />
                    <span>{hab.disponible ? "Reservar" : "Agotada"}</span>
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
