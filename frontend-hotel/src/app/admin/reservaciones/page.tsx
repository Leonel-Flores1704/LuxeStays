"use client";

import { gql, useMutation, useQuery } from "@apollo/client";
import {
  AlertCircle,
  BedDouble,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  LockKeyhole,
  RefreshCw,
  Search,
  UtensilsCrossed,
  XCircle,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ModalFacturacion } from "@/components/ModalFacturacion";
import { useIsClient, useSessionClaims, useSessionToken } from "@/lib/session";

const GET_RESERVATIONS = gql`
  query ObtenerMisReservaciones {
    obtenerMisReservaciones {
      id
      hotelId
      usuarioId
      habitacionId
      usuarioNombre
      usuarioEmail
      habitacionNombre
      montoTotal
      fechaEntrada
      fechaSalida
      estado
      expiracionPago
      checkInAt
    }
  }
`;

const GET_HOTEL = gql`
  query ObtenerMiHotelReservaciones {
    obtenerMiHotel {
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

const GET_ROOMS = gql`
  query ObtenerTodasLasHabitaciones {
    obtenerHabitaciones {
      id
      nombre
    }
  }
`;

const GET_GUESTS = gql`
  query ObtenerUsuariosReservaciones {
    obtenerUsuarios {
      id
      nombre
      apellidos
      email
      rol
    }
  }
`;

const UPDATE_RESERVATION = gql`
  mutation ActualizarEstadoReservacion($id: Int!, $estado: String!) {
    actualizarEstadoReservacion(id: $id, estado: $estado) {
      id
      estado
    }
  }
`;

const CANCEL_RESERVATION = gql`
  mutation CancelarReservacion($id: Int!) {
    cancelarReservacion(id: $id) {
      id
      estado
    }
  }
`;

const CHECK_IN = gql`
  mutation RegistrarCheckIn($id: Int!) {
    registrarCheckIn(id: $id) {
      id
      checkInAt
    }
  }
`;

const CREATE_RESERVATION = gql`
  mutation IniciarReservacion(
    $habitacionId: Int!
    $fechaEntrada: String!
    $fechaSalida: String!
    $usuarioId: String
  ) {
    iniciarReservacion(
      habitacionId: $habitacionId
      fechaEntrada: $fechaEntrada
      fechaSalida: $fechaSalida
      usuarioId: $usuarioId
    ) {
      id
      estado
    }
  }
`;

interface Reservation {
  id: number;
  hotelId: number;
  usuarioId: string;
  habitacionId: number;
  usuarioNombre: string;
  usuarioEmail: string;
  habitacionNombre: string;
  montoTotal: number;
  fechaEntrada: string;
  fechaSalida: string;
  estado: string;
  expiracionPago: string;
  checkInAt?: string | null;
}

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString("es-MX", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(value);

export default function AdminReservacionesPage() {
  const router = useRouter();
  const token = useSessionToken();
  const claims = useSessionClaims();
  const isClient = useIsClient();
  const authorized = claims?.rol === "ADMIN" && !!claims.tenantId;
  const [filtroEstado, setFiltroEstado] = useState("TODAS");
  const [searchTerm, setSearchTerm] = useState("");
  const [success, setSuccess] = useState("");
  const [invoiceReservation, setInvoiceReservation] = useState<Reservation | null>(null);
  const [upsellOpen, setUpsellOpen] = useState(false);
  const [manualBookingOpen, setManualBookingOpen] = useState(false);
  const [guestId, setGuestId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [dateIn, setDateIn] = useState("");
  const [dateOut, setDateOut] = useState("");

  useEffect(() => {
    if (!isClient) return;
    if (!token) {
      router.replace("/login");
      return;
    }
    if (!authorized) {
      router.replace("/");
    }
  }, [authorized, isClient, router, token]);

  const {
    data: reservationData,
    loading: reservationsLoading,
    error: reservationsError,
    refetch,
  } = useQuery(GET_RESERVATIONS, {
    skip: !authorized,
    fetchPolicy: "network-only",
  });
  const { data: hotelData, error: hotelError } = useQuery(GET_HOTEL, { skip: !authorized });
  const { data: roomData } = useQuery(GET_ROOMS, { skip: !authorized });
  const { data: guestData } = useQuery(GET_GUESTS, { skip: !authorized });
  const [updateReservation, { loading: updating }] = useMutation(UPDATE_RESERVATION, {
    onCompleted: () => {
      refetch();
      setSuccess("Reservación actualizada.");
      setTimeout(() => setSuccess(""), 3000);
    },
    onError: (error) => alert(`Error al actualizar: ${error.message}`),
  });
  const [cancelReservation, { loading: canceling }] = useMutation(CANCEL_RESERVATION, {
    onCompleted: () => {
      refetch();
      setSuccess("Reservación cancelada.");
      setTimeout(() => setSuccess(""), 3000);
    },
    onError: (error) => alert(`Error al cancelar: ${error.message}`),
  });
  const [registerCheckIn, { loading: checkingIn }] = useMutation(CHECK_IN, {
    onCompleted: () => {
      refetch();
      setSuccess("Check-in registrado.");
      setTimeout(() => setSuccess(""), 3000);
    },
    onError: (error) => alert(`Error al registrar el check-in: ${error.message}`),
  });
  const [createReservation, { loading: creating }] = useMutation(CREATE_RESERVATION, {
    onCompleted: () => {
      refetch();
      setManualBookingOpen(false);
      setSuccess("Reservación manual creada.");
      setTimeout(() => setSuccess(""), 3000);
    },
    onError: (error) => alert(`Error al crear la reservación: ${error.message}`),
  });

  const reservations: Reservation[] = useMemo(
    () => reservationData?.obtenerMisReservaciones ?? [],
    [reservationData]
  );
  const hotel = hotelData?.obtenerMiHotel;
  const features = hotel?.features;
  const satEnabled = features?.facturacionSat === true;
  const rooms = roomData?.obtenerHabitaciones ?? [];
  const guests = (guestData?.obtenerUsuarios ?? []).filter((guest: { rol: string }) => guest.rol === "HUESPED");

  const filteredReservations = useMemo(() => {
    const normalizedTerm = searchTerm.toLowerCase().trim();
    return reservations.filter((reservation) => {
      const matchesStatus = filtroEstado === "TODAS" || reservation.estado === filtroEstado;
      const matchesSearch = !normalizedTerm || [
        reservation.id.toString(),
        reservation.usuarioNombre,
        reservation.usuarioEmail,
        reservation.habitacionNombre,
      ].some((value) => value.toLowerCase().includes(normalizedTerm));
      return matchesStatus && matchesSearch;
    });
  }, [filtroEstado, reservations, searchTerm]);

  const handleCreateReservation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    createReservation({
      variables: {
        habitacionId: Number(roomId),
        usuarioId: guestId,
        fechaEntrada: dateIn,
        fechaSalida: dateOut,
      },
    });
  };

  if (!isClient || !authorized) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-[#f8fafc]">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#f8fafc] text-slate-900 px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:items-center">
          <div>
            <span className="mb-1 inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
              <CalendarCheck2 className="h-3.5 w-3.5" /> {hotel?.nombre || "Administración del hotel"}
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Reservaciones</h1>
            <p className="mt-1 text-sm text-slate-500">Gestiona las estancias, los pagos y la llegada de tus huéspedes.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => refetch()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-200"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Actualizar
            </button>
            <Link
              href="/admin/habitaciones"
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-blue-700"
            >
              <BedDouble className="h-3.5 w-3.5" /> Configurar Habitaciones
            </Link>
          </div>
        </header>

        {success && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" /> {success}
          </div>
        )}

        {hotelError && (
          <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <AlertCircle className="h-5 w-5" /> No se pudieron cargar las capacidades del hotel: {hotelError.message}
          </div>
        )}

        {features?.roomService === false && (
          <div className="flex items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50 p-4 text-sm text-indigo-900">
            <UtensilsCrossed className="h-5 w-5 shrink-0 text-indigo-600" />
            <span className="font-semibold">Room Service Digital — Disponible en Plan Oro</span>
          </div>
        )}

        <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row">
          <div className="flex w-full gap-1.5 overflow-x-auto sm:w-auto">
            {[
              ["TODAS", "Todas"],
              ["CONFIRMADA", "Confirmadas"],
              ["APARTADA", "Apartadas"],
              ["CANCELADA", "Canceladas"],
            ].map(([value, label]) => (
              <button
                key={value}
                onClick={() => setFiltroEstado(value)}
                className={`whitespace-nowrap rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all ${
                  filtroEstado === value
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Buscar huésped, correo o habitación..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-4 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
        </div>

        {reservationsLoading ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-slate-200 bg-white p-16 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
            <p className="text-sm font-semibold text-slate-600">Cargando reservaciones del hotel...</p>
          </div>
        ) : reservationsError ? (
          <div className="flex items-center gap-3 rounded-3xl border border-rose-200 bg-rose-50 p-6 text-rose-800">
            <AlertCircle className="h-6 w-6 shrink-0 text-rose-600" />
            <div>
              <h2 className="text-sm font-bold">Error al cargar reservaciones</h2>
              <p className="mt-0.5 text-xs">{reservationsError.message}</p>
            </div>
          </div>
        ) : reservations.length === 0 && !searchTerm && filtroEstado === "TODAS" ? (
          <div className="rounded-3xl border border-slate-200 bg-white px-6 py-16 text-center shadow-xs">
            <CalendarCheck2 className="mx-auto mb-4 h-12 w-12 text-slate-300" />
            <h2 className="text-lg font-bold text-slate-900">Aún no tienes reservaciones registradas</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
              Configura las habitaciones de tu hotel o crea una reservación manual para comenzar.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Link
                href="/admin/habitaciones"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                <BedDouble className="h-4 w-4" /> Configurar Habitaciones
              </Link>
              <button
                onClick={() => setManualBookingOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700"
              >
                <CalendarCheck2 className="h-4 w-4" /> Crear Reservación Manual
              </button>
            </div>
          </div>
        ) : filteredReservations.length === 0 ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            No hay reservaciones que coincidan con los filtros seleccionados.
          </div>
        ) : (
          <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-2 lg:grid-cols-3">
            {filteredReservations.map((reservation) => (
              <article
                key={reservation.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
              >
                <div>
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Reservación #{reservation.id}
                      </span>
                      <h2 className="mt-1 truncate text-lg font-extrabold text-slate-900">
                        {reservation.habitacionNombre}
                      </h2>
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                      reservation.estado === "CONFIRMADA"
                        ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                        : reservation.estado === "APARTADA"
                          ? "border-amber-300 bg-amber-100 text-amber-800"
                          : "border-rose-200 bg-rose-50 text-rose-700"
                    }`}>
                      {reservation.estado === "CONFIRMADA" ? <CheckCircle2 className="h-3.5 w-3.5" /> :
                        reservation.estado === "APARTADA" ? <Clock className="h-3.5 w-3.5" /> :
                          <XCircle className="h-3.5 w-3.5" />}
                      {reservation.estado === "CONFIRMADA" ? "Confirmada" :
                        reservation.estado === "APARTADA" ? "Apartada" : "Cancelada"}
                    </span>
                  </div>

                  <div className="mb-4 space-y-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs">
                    <div>
                      <p className="font-bold text-slate-800">{reservation.usuarioNombre}</p>
                      <p className="mt-0.5 truncate text-slate-500">{reservation.usuarioEmail}</p>
                    </div>
                    <div className="flex justify-between border-t border-slate-200/70 pt-2 text-slate-600">
                      <span>Entrada</span><span className="font-semibold text-slate-800">{formatDate(reservation.fechaEntrada)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Salida</span><span className="font-semibold text-slate-800">{formatDate(reservation.fechaSalida)}</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-200/70 pt-2 text-slate-600">
                      <span>Pago</span>
                      <span className={`font-semibold ${reservation.estado === "CONFIRMADA" ? "text-emerald-700" : "text-amber-700"}`}>
                        {reservation.estado === "CONFIRMADA" ? "Pagado" : reservation.estado === "APARTADA" ? "Pendiente" : "Cancelado"}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Monto total</span><span className="font-bold text-slate-900">{formatCurrency(reservation.montoTotal)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2 border-t border-slate-200 pt-4">
                  {reservation.estado === "APARTADA" && (
                    <>
                      <button
                        disabled={updating}
                        onClick={() => updateReservation({ variables: { id: reservation.id, estado: "CONFIRMADA" } })}
                        className="w-full rounded-lg bg-blue-600 px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
                      >
                        Registrar pago en recepción
                      </button>
                      <button
                        disabled={canceling}
                        onClick={() => {
                          if (confirm(`¿Cancelar la reservación #${reservation.id}?`)) {
                            cancelReservation({ variables: { id: reservation.id } });
                          }
                        }}
                        className="w-full rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50"
                      >
                        Cancelar reservación
                      </button>
                    </>
                  )}
                  {reservation.estado === "CONFIRMADA" && (
                    <>
                      <button
                        disabled={checkingIn || !!reservation.checkInAt}
                        onClick={() => registerCheckIn({ variables: { id: reservation.id } })}
                        className="w-full rounded-lg bg-blue-600 px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {reservation.checkInAt ? "Check-in realizado" : "Hacer Check-in"}
                      </button>
                      {satEnabled ? (
                        <button
                          onClick={() => setInvoiceReservation(reservation)}
                          className="w-full rounded-lg bg-blue-600 px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-blue-700"
                        >
                          <span className="inline-flex items-center justify-center gap-2"><FileText className="h-4 w-4" /> Emitir Factura SAT</span>
                        </button>
                      ) : (
                        <button
                          aria-disabled="true"
                          onClick={() => setUpsellOpen(true)}
                          className="w-full cursor-pointer rounded-lg border border-slate-200 bg-slate-100 px-3 py-2.5 text-xs font-bold text-slate-500"
                        >
                          <span className="inline-flex items-center justify-center gap-2"><LockKeyhole className="h-4 w-4" /> Disponible en Plan Plata</span>
                        </button>
                      )}
                    </>
                  )}
                  {reservation.estado === "CANCELADA" && (
                    <div className="rounded-lg bg-slate-100 px-3 py-3 text-center text-xs font-semibold text-slate-500">
                      Reservación cancelada
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {upsellOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="upsell-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center gap-3 text-blue-700">
              <LockKeyhole className="h-6 w-6" />
              <h2 id="upsell-title" className="text-lg font-bold text-slate-900">Facturación SAT en Plan Plata</h2>
            </div>
            <p className="text-sm leading-relaxed text-slate-600">
              Actualiza tu plan para habilitar el timbrado automático de CFDI 4.0 desde LuxeStays.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button onClick={() => setUpsellOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">
                Ahora no
              </button>
              <Link href="/#planes" onClick={() => setUpsellOpen(false)} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700">
                Ver Planes SaaS
              </Link>
            </div>
          </div>
        </div>
      )}

      {manualBookingOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="manual-title">
          <form onSubmit={handleCreateReservation} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-2xl">
            <div>
              <h2 id="manual-title" className="text-lg font-bold text-slate-900">Crear Reservación Manual</h2>
              <p className="mt-1 text-xs text-slate-500">Selecciona un huésped, habitación y fechas de estancia.</p>
            </div>
            <label className="block text-xs font-semibold text-slate-700">
              Huésped
              <select required value={guestId} onChange={(event) => setGuestId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm">
                <option value="">Selecciona un huésped</option>
                {guests.map((guest: { id: string; nombre: string; apellidos?: string | null; email: string }) => (
                  <option key={guest.id} value={guest.id}>{[guest.nombre, guest.apellidos].filter(Boolean).join(" ")} — {guest.email}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Habitación
              <select required value={roomId} onChange={(event) => setRoomId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm">
                <option value="">Selecciona una habitación</option>
                {rooms.map((room: { id: number; nombre: string }) => (
                  <option key={room.id} value={room.id}>{room.nombre}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-700">
                Entrada
                <input required type="date" value={dateIn} onChange={(event) => setDateIn(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Salida
                <input required type="date" min={dateIn || undefined} value={dateOut} onChange={(event) => setDateOut(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm" />
              </label>
            </div>
            {guests.length === 0 && (
              <p className="text-xs text-amber-700">No hay huéspedes registrados en este hotel. Registra uno antes de crear la reservación.</p>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setManualBookingOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">
                Cancelar
              </button>
              <button disabled={creating || !guests.length || !rooms.length} type="submit" className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
                {creating && <Loader2 className="h-4 w-4 animate-spin" />} Crear Reservación
              </button>
            </div>
          </form>
        </div>
      )}

      <ModalFacturacion
        isOpen={!!invoiceReservation && satEnabled}
        onClose={() => setInvoiceReservation(null)}
        reservacionId={invoiceReservation?.id}
        habitacionId={invoiceReservation?.habitacionId}
        onFacturaEmitida={() => setInvoiceReservation(null)}
      />
    </div>
  );
}
