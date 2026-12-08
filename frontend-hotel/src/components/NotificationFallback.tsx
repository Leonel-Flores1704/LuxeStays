import { Archive, RefreshCw } from "lucide-react";
import type { SavedNotifications } from "@/lib/notification-cache";

interface NotificationFallbackProps {
  copy: SavedNotifications | null;
  noSavedCopy: boolean;
  showSaved: () => void;
  retry: () => void;
  loading: boolean;
}

export function NotificationFallback({ copy, noSavedCopy, showSaved, retry, loading }: NotificationFallbackProps) {
  return (
    <div className="space-y-2 border-b border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
      <div role="status">
        {copy ? (
          <>
            <p className="font-semibold">Copia local del <time dateTime={copy.savedAt}>
              {new Date(copy.savedAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}
            </time></p>
            <p className="mt-1">Podrían faltar notificaciones recientes o haber cambiado su estado de lectura.</p>
          </>
        ) : (
          <p className="font-semibold">El servicio de notificaciones no está disponible.</p>
        )}
        {noSavedCopy && (
          <p className="mt-1">Aún no hay una copia guardada en esta pestaña. Primero carga las notificaciones con el servicio activo.</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {!copy && (
          <button type="button" onClick={showSaved}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 font-semibold hover:bg-amber-100">
            <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Mostrar notificaciones antiguas
          </button>
        )}
        <button type="button" onClick={retry} disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-semibold hover:bg-amber-100 disabled:opacity-50">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Volver a intentar
        </button>
      </div>
    </div>
  );
}
