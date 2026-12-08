"use client";

import { gql, useMutation } from "@apollo/client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, ArrowLeft, Loader2, AlertCircle } from "lucide-react";
import Link from "next/link";
import { NotificationFallback } from "@/components/NotificationFallback";
import { notificationScope } from "@/lib/notification-cache";
import { useIsClient, useSessionClaims } from "@/lib/session";
import { useNotificationInbox } from "@/lib/use-notification-inbox";

const GET_ADMIN_NOTIFS = gql`
  query ObtenerNotificacionesAdmin {
    obtenerNotificacionesAdmin {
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

const MARCAR_TODAS_LEIDAS = gql`
  mutation MarcarTodasLeidas($paraAdmin: Boolean) {
    marcarTodasLeidas(paraAdmin: $paraAdmin)
  }
`;

export default function AdminNotificacionesPage() {
  const router = useRouter();
  const mounted = useIsClient();
  const session = useSessionClaims();
  const scope = notificationScope(session);

  useEffect(() => {
    if (mounted && !session) {
      router.push("/login");
    }
  }, [mounted, session, router]);

  if (!mounted || !scope) return null;
  if (session?.rol !== "ADMIN") {
    return <p className="mx-auto max-w-4xl p-6 text-sm text-rose-800">El centro de notificaciones requiere una cuenta de administrador.</p>;
  }
  return <AdminNotificationInbox key={scope} scope={scope} />;
}

function AdminNotificationInbox({ scope }: { scope: string }) {
  const inbox = useNotificationInbox(GET_ADMIN_NOTIFS, "obtenerNotificacionesAdmin", scope);
  const { items: notificaciones, error, loading, unavailable, copy, canMarkRead, retry } = inbox;
  const [marcarTodas, { loading: marking }] = useMutation(MARCAR_TODAS_LEIDAS, {
    onCompleted: retry,
  });

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#f8fafc] text-slate-900 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-3xl border border-slate-200/80 shadow-xs">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Link href="/admin/reservaciones" className="text-xs font-bold text-slate-400 hover:text-blue-600 flex items-center gap-1">
                <ArrowLeft className="w-3.5 h-3.5" /> Volver a Reservaciones
              </Link>
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
              <Bell className="w-6 h-6 text-amber-500" /> Centro de Notificaciones SOA
            </h1>
            <p className="text-slate-500 text-sm mt-0.5">
              Eventos en tiempo real: pagos de Conekta, holds de inventario y cancelaciones.
            </p>
          </div>

          <button
            onClick={() => marcarTodas({ variables: { paraAdmin: true } })}
            disabled={marking || !canMarkRead || notificaciones.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            <CheckCheck className="w-4 h-4 text-blue-600" /> Marcar todas leídas
          </button>
        </div>

        {/* Listado */}
        {(unavailable || copy) && (
          <div className="overflow-hidden rounded-2xl border border-amber-200">
            <NotificationFallback {...inbox} />
          </div>
        )}
        {error && !copy ? (
          unavailable ? null : (
            <div className="bg-rose-50 text-rose-800 p-6 rounded-3xl border border-rose-200 flex items-center gap-3" role="alert">
              <AlertCircle className="w-6 h-6 text-rose-600 shrink-0" />
              <p className="text-sm font-medium">No se pudieron consultar las notificaciones.</p>
            </div>
          )
        ) : loading && !copy && notificaciones.length === 0 ? (
          <div className="bg-white p-12 rounded-3xl border border-slate-200/80 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-600">Cargando notificaciones...</p>
          </div>
        ) : notificaciones.length === 0 ? (
          <div className="bg-white p-16 rounded-3xl border border-slate-200/80 text-center">
            <Bell className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h4 className="font-bold text-slate-800 text-base">{copy ? "La copia guardada está vacía." : "Bandeja al día"}</h4>
            {!copy && <p className="text-xs text-slate-500 mt-1">No tienes notificaciones pendientes.</p>}
          </div>
        ) : (
          <div className="space-y-3">
            {notificaciones.map(n => (
              <div
                key={n.id}
                className={`p-4 rounded-2xl border transition-all flex items-start justify-between gap-4 ${
                  n.leida || copy
                    ? "bg-white border-slate-200/70"
                    : "bg-blue-50/50 border-blue-200/80 shadow-xs"
                }`}
              >
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                      {n.tipo}
                    </span>
                    <span className="text-xs font-bold text-slate-900">{n.titulo}</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{n.mensaje}</p>
                  <span className="text-[10px] text-slate-400 mt-2 block">
                    {new Date(n.creado_en).toLocaleString("es-MX")}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

      </div>
    </div>
  );
}
