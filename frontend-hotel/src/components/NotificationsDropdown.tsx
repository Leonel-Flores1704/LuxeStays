"use client";

import { useState, useEffect, useRef } from "react";
import { gql, useMutation } from "@apollo/client";
import { Bell, Check, Clock, CheckCircle2, AlertCircle, ExternalLink } from "lucide-react";
import Link from "next/link";
import { NotificationFallback } from "@/components/NotificationFallback";
import { useNotificationInbox } from "@/lib/use-notification-inbox";

const GET_MIS_NOTIFICACIONES = gql`
  query ObtenerMisNotificaciones($soloNoLeidas: Boolean) {
    obtenerMisNotificaciones(soloNoLeidas: $soloNoLeidas) {
      id
      tipo
      titulo
      mensaje
      leida
      paraAdmin
      reservacionId
      habitacionId
      monto
      creado_en
    }
  }
`;

const GET_NOTIFICACIONES_ADMIN = gql`
  query ObtenerNotificacionesAdmin($soloNoLeidas: Boolean) {
    obtenerNotificacionesAdmin(soloNoLeidas: $soloNoLeidas) {
      id
      tipo
      titulo
      mensaje
      leida
      paraAdmin
      reservacionId
      habitacionId
      monto
      creado_en
    }
  }
`;

const MARCAR_LEIDA = gql`
  mutation MarcarNotificacionLeida($id: Int!) {
    marcarNotificacionLeida(id: $id) {
      id
      leida
    }
  }
`;

const MARCAR_TODAS_LEIDAS = gql`
  mutation MarcarTodasLeidas($paraAdmin: Boolean) {
    marcarTodasLeidas(paraAdmin: $paraAdmin)
  }
`;

interface NotificationsDropdownProps {
  isAdmin?: boolean;
  scope: string;
}

export function NotificationsDropdown({ isAdmin = false, scope }: NotificationsDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const query = isAdmin ? GET_NOTIFICACIONES_ADMIN : GET_MIS_NOTIFICACIONES;
  const inbox = useNotificationInbox(
    query, isAdmin ? "obtenerNotificacionesAdmin" : "obtenerMisNotificaciones", scope, 8000,
  );
  const { items: notificaciones, loading, error, unavailable, copy, canMarkRead, retry } = inbox;

  const [marcarLeida] = useMutation(MARCAR_LEIDA);
  const [marcarTodasLeidas] = useMutation(MARCAR_TODAS_LEIDAS);

  // Cerrar al hacer clic afuera
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const noLeidas = canMarkRead ? notificaciones.filter(n => !n.leida).length : 0;

  const handleMarcarLeida = async (id: number) => {
    try {
      await marcarLeida({ variables: { id } });
      retry();
    } catch (e) {
      console.error(e);
    }
  };

  const handleMarcarTodas = async () => {
    try {
      await marcarTodasLeidas({ variables: { paraAdmin: isAdmin } });
      retry();
    } catch (e) {
      console.error(e);
    }
  };

  const getIcono = (tipo: string) => {
    switch (tipo) {
      case "RESERVACION_CONFIRMADA":
      case "PAGO_CONFIRMADO":
      case "RESERVACION_PAGADA":
        return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
      case "RESERVACION_CANCELADA":
        return <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />;
      case "RESERVACION_APARTADA":
      default:
        return <Clock className="w-4 h-4 text-amber-500 shrink-0" />;
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Botón Campana con Insignia de No Leídas */}
      <button
        onClick={() => {
          if (!isOpen && !loading) retry();
          setIsOpen(!isOpen);
        }}
        aria-label="Notificaciones"
        aria-expanded={isOpen}
        className="relative p-2 rounded-xl text-slate-600 hover:text-blue-600 hover:bg-slate-100/80 transition-colors cursor-pointer"
      >
        <Bell className="w-5 h-5" />
        {noLeidas > 0 && (
          <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white shadow-xs animate-pulse">
            {noLeidas > 9 ? "9+" : noLeidas}
          </span>
        )}
      </button>

      {/* Menú Desplegable */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
          {/* Encabezado */}
          <div className="p-3.5 bg-slate-900 text-white flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-blue-400" />
              <span className="text-xs font-bold tracking-tight">
                {isAdmin ? "Notificaciones de Admin" : "Mis Notificaciones"}
              </span>
              {noLeidas > 0 && (
                <span className="text-[10px] font-bold bg-blue-500/30 text-blue-300 border border-blue-400/40 px-2 py-0.5 rounded-full">
                  {noLeidas} nuevas
                </span>
              )}
            </div>

            {noLeidas > 0 && (
              <button
                onClick={handleMarcarTodas}
                className="text-[11px] text-slate-300 hover:text-white flex items-center gap-1 font-semibold transition-colors cursor-pointer"
              >
                <Check className="w-3 h-3" />
                Marcar todas
              </button>
            )}
          </div>

          {(unavailable || copy) && <NotificationFallback {...inbox} />}

          {/* Lista de Notificaciones */}
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {error && !copy ? (
              unavailable ? null : (
                <p className="p-4 text-xs text-rose-800" role="alert">No se pudieron consultar las notificaciones.</p>
              )
            ) : loading && !copy && notificaciones.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Cargando notificaciones...
              </div>
            ) : notificaciones.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                <Bell className="w-8 h-8 text-slate-300 mx-auto mb-2 opacity-50" />
                <p className="text-xs font-semibold text-slate-600">
                  {copy ? "La copia guardada está vacía." : "Sin notificaciones pendientes"}
                </p>
                {!copy && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {isAdmin
                      ? "Aquí verás cuando los usuarios aparten o paguen reservaciones."
                      : "Aquí verás el estado de tus reservaciones y confirmaciones de pago."}
                  </p>
                )}
              </div>
            ) : (
              notificaciones.map((n) => (
                <div
                  key={n.id}
                  onClick={canMarkRead && !n.leida ? () => handleMarcarLeida(n.id) : undefined}
                  className={`p-3.5 flex items-start gap-3 transition-colors ${
                    canMarkRead && !n.leida ? "cursor-pointer bg-blue-50/50 hover:bg-blue-50/80" : "bg-white"
                  }`}
                >
                  <div className="mt-0.5">{getIcono(n.tipo)}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-1">
                      <h4 className={`text-xs truncate ${n.leida ? "font-semibold text-slate-800" : "font-bold text-slate-900"}`}>
                        {n.titulo}
                      </h4>
                      {canMarkRead && !n.leida && (
                        <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0"></span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-snug line-clamp-2">
                      {n.mensaje}
                    </p>
                    <div className="flex items-center gap-2 mt-1.5 text-[10px] text-slate-400">
                      <span>{new Date(n.creado_en).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      <span>•</span>
                      <span>{new Date(n.creado_en).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
                      {n.monto && (
                        <>
                          <span>•</span>
                          <span className="font-bold text-emerald-600">${n.monto.toLocaleString()} MXN</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Pie */}
          <div className="p-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-[10px] text-slate-400">SOA Notificaciones :4007</span>
            {isAdmin ? (
              <Link
                href="/admin/notificaciones"
                onClick={() => setIsOpen(false)}
                className="text-[11px] font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1"
              >
                Panel de Notificaciones <ExternalLink className="w-3 h-3" />
              </Link>
            ) : (
              <Link
                href="/reservaciones"
                onClick={() => setIsOpen(false)}
                className="text-[11px] font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1"
              >
                Mis Reservaciones <ExternalLink className="w-3 h-3" />
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
