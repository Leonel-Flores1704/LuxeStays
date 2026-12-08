"use client";

import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import { UtensilsCrossed, Lock, Loader2, AlertCircle, RefreshCw, Sparkles, Check, Clock, Archive } from "lucide-react";
import {
  loadMenuWithRetries, MENU_MAX_ATTEMPTS, MENU_TIMEOUT_MS, MenuRequestError, waitForMenu,
} from "@/lib/menu-retries";
import type { MenuAttempt } from "@/lib/menu-retries";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { readSavedMenu, saveMenu } from "@/lib/menu-cache";
import type { Dish } from "@/lib/menu-cache";

export type { Dish } from "@/lib/menu-cache";

interface ApiResponse<T> {
  success?: boolean;
  message?: string;
  data: T;
}

export interface MenuRestauranteProps {
  estadoReservacion: "APARTADA" | "CONFIRMADA" | "CANCELADA" | "BORRADOR" | string;
  enabled: boolean;
  hotelId?:number;
  reservationId?:number;
}

function AttemptTimeline({ attempts }: { attempts: MenuAttempt[] }) {
  if (!attempts.length) return null;

  const labels: Record<MenuAttempt["state"], string> = {
    running: "En curso",
    success: "Respuesta recibida",
    timeout: "Timeout",
    connection: "Error de conexión",
    http: "Error HTTP",
    response: "Respuesta inválida",
  };

  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-600">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        {MENU_TIMEOUT_MS / 1000} s máximo por intento
      </p>
      <ol className="grid grid-cols-3 gap-1.5" aria-label="Intentos de conexión al menú" aria-live="polite">
        {Array.from({ length: MENU_MAX_ATTEMPTS }, (_, index) => {
          const attempt = attempts[index];
          const state = attempt?.state;
          const color = state === "running" ? "border-blue-200 bg-blue-50 text-blue-800"
            : state === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800"
            : state ? "border-rose-200 bg-rose-50 text-rose-800"
            : "border-slate-200 bg-white text-slate-600";
          const label = attempt?.status ? `HTTP ${attempt.status}` : state ? labels[state] : "Sin iniciar";

          return (
            <li key={index} className={`min-w-0 rounded-lg border px-2 py-1.5 text-xs ${color}`}>
              <span className="block font-semibold">Intento {index + 1}</span>
              <span className="mt-0.5 block break-words">{label}</span>
              {attempt?.elapsedMs !== undefined && <span className="block tabular-nums">{attempt.elapsedMs} ms</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function MenuRestaurante({
  estadoReservacion, enabled, hotelId, reservationId, simulateTimeout = false,
}: MenuRestauranteProps & { simulateTimeout?: boolean }) {
  const restaurantUrl=`/api/menu?hotel=${hotelId}&reserva=${reservationId}`;
  const allowCache=useRef(false);
  const estaConfirmada = estadoReservacion === "CONFIRMADA";
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [loading, setLoading] = useState(enabled && estaConfirmada);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<MenuAttempt[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("TODAS");
  const currentRequest = useRef<AbortController | null>(null);

  const fetchMenu = useCallback(async () => {
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    setLoading(true);
    setError(null);
    setCacheMessage(null);
    setAttempts([]);

    allowCache.current=false;
    try {
      const available = await loadMenuWithRetries(async signal => {
        if (simulateTimeout) {
          await waitForMenu(MENU_TIMEOUT_MS + 500, signal);
          return [];
        }

        if (!reservationId && process.env.NODE_ENV==="development") {
          return [{id:"demo",name:"Platillo de prueba",category:"Menú de ejemplo",priceCents:10000,available:true}];
        }
        const dishesRes=await authenticatedFetch(restaurantUrl,{signal});
        allowCache.current=dishesRes.headers.get("X-Menu-Cache")==="allowed";
        if (!dishesRes.ok) {
          void dishesRes.body?.cancel().catch(() => {});
          throw new MenuRequestError("http", `Error al consultar el menú de platillos (HTTP ${dishesRes.status}).`, dishesRes.status);
        }
        const dishesJson: ApiResponse<Dish[]> = await dishesRes.json();
        if (!Array.isArray(dishesJson?.data)) {
          throw new MenuRequestError("response", "El restaurante no devolvió una lista de platillos.");
        }
        return dishesJson.data.filter(dish => dish.available);
      }, controller.signal, attempt => {
        setAttempts(previous => [...previous.filter(item => item.number !== attempt.number), attempt]);
      });
      if (!controller.signal.aborted) {
        if (!simulateTimeout) saveMenu(restaurantUrl, available);
        setDishes(available);
        setSavedAt(null);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "No se pudo consultar el menú.");
      }
    } finally {
      if (currentRequest.current === controller) {
        currentRequest.current = null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  }, [simulateTimeout,restaurantUrl,reservationId]);

  function loadSavedMenu() {
    if(!allowCache.current){setCacheMessage("Consulta el menú con una reserva autorizada para acceder a la copia.");return;}
    const snapshot = readSavedMenu(restaurantUrl);
    if (!snapshot) {
      setCacheMessage("Aún no hay un menú guardado en este navegador. Primero carga el menú desde el restaurante.");
      return;
    }
    setDishes(snapshot.dishes);
    setSelectedCategory("TODAS");
    setSavedAt(snapshot.savedAt);
    setError(null);
  }

  useEffect(() => {
    if (!enabled || !estaConfirmada) return;
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) void fetchMenu();
    });
    return () => {
      disposed = true;
      currentRequest.current?.abort();
    };
  }, [enabled, estaConfirmada, fetchMenu]);

  // Formateador de moneda en pesos mexicanos (convirtiendo centavos a unidades enteras)
  const formatPrice = (priceCents: number) => {
    return new Intl.NumberFormat("es-MX", {
      style: "currency",
      currency: "MXN",
      minimumFractionDigits: 2,
    }).format(priceCents / 100);
  };

  // Categorías únicas para filtro rápido
  const categories = useMemo(() => {
    const set = new Set<string>();
    dishes.forEach((d) => {
      if (d.category) set.add(d.category);
    });
    return ["TODAS", ...Array.from(set)];
  }, [dishes]);

  // Platillos filtrados por la categoría activa
  const filteredDishes = useMemo(() => {
    if (selectedCategory === "TODAS") return dishes;
    return dishes.filter((d) => d.category === selectedCategory);
  }, [dishes, selectedCategory]);

  if (!enabled) return null;

  // 1. Regla de Negocio: Si no está confirmada, mostrar mensaje de bloqueo
  if (!estaConfirmada) {
    return (
      <div className="h-[116px] p-3.5 sm:p-4 rounded-xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/80 shadow-xs flex flex-col justify-between">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center text-amber-700 shrink-0 mt-0.5">
            <Lock className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="text-xs sm:text-sm font-bold text-amber-950 truncate">Room Service Exclusivo</h4>
            <p className="text-[11px] text-amber-800/90 leading-tight line-clamp-2 mt-0.5">
              Paga tu reservación para desbloquear el Room Service y ordenar directo a tu habitación.
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-200/70 text-amber-900 border border-amber-300/80">
            Bloqueado
          </span>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-[116px] space-y-3 rounded-xl border border-slate-200/80 bg-slate-50 p-4 shadow-xs">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-700" role="status">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
          Consultando el menú
        </p>
        <AttemptTimeline attempts={attempts} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[116px] space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 shadow-xs">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
          <div>
            <h4 className="text-sm font-bold text-rose-950">No se pudo cargar el menú</h4>
            <p className="mt-0.5 text-xs text-rose-700" role="alert">
              {attempts.length === MENU_MAX_ATTEMPTS ? `Se agotaron los ${MENU_MAX_ATTEMPTS} intentos. ` : ""}{error}
            </p>
          </div>
        </div>
        <AttemptTimeline attempts={attempts} />
        {cacheMessage && <p className="text-xs text-rose-700" role="status">{cacheMessage}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={loadSavedMenu}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Cargar menú antiguo
          </button>
          <button
            type="button"
            onClick={fetchMenu}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white hover:bg-rose-700"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Volver a intentar
          </button>
        </div>
      </div>
    );
  }

  // 4. Menú cargado correctamente
  return (
    <div className="mt-5 rounded-3xl bg-slate-50/80 border border-slate-200/90 p-5 sm:p-6 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/80">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-lg font-bold text-slate-900 tracking-tight">Menú Room Service</h4>
              {savedAt ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-900">
                  <Archive className="h-3 w-3" aria-hidden="true" /> Copia local
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <Sparkles className="w-3 h-3 text-emerald-600" /> Disponible
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Servicio de restaurante exclusivo para tu estancia confirmada
            </p>
          </div>
        </div>

        <button
          onClick={fetchMenu}
          title="Actualizar menú"
          className="self-end sm:self-auto p-2 text-slate-400 hover:text-slate-600 hover:bg-white rounded-xl border border-transparent hover:border-slate-200 transition-all cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {savedAt && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
          <p className="font-semibold">Menú guardado el <time dateTime={savedAt}>
            {new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(savedAt))}
          </time></p>
          <p className="mt-1">Los precios y la disponibilidad podrían haber cambiado.</p>
        </div>
      )}

      <div className="mt-4">
        <AttemptTimeline attempts={attempts} />
      </div>

      {/* Selector de Categorías (Pills) */}
      {categories.length > 2 && (
        <div className="flex items-center gap-2 mt-4 overflow-x-auto pb-2 scrollbar-none">
          {categories.map((cat) => {
            const isActive = selectedCategory === cat;
            return (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${isActive
                  ? "bg-slate-900 text-white shadow-xs"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                  }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      )}

      {/* Cuadrícula Limpia de Platillos (Sin imágenes, diseño de tarjeta menú elegante) */}
      {filteredDishes.length === 0 ? (
        <div className="py-12 text-center text-slate-400 text-sm">
          {savedAt ? "La copia guardada no contiene platillos en esta categoría." : "No hay platillos disponibles en esta categoría en este momento."}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 mt-4">
          {filteredDishes.map((dish) => (
            <div
              key={dish.id}
              className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs hover:shadow-md hover:border-blue-200 transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100/80">
                    {dish.category || "General"}
                  </span>
                  {!savedAt && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                      <Check className="w-3 h-3" /> Disponible
                    </span>
                  )}
                </div>
                <h5 className="font-bold text-slate-900 text-base group-hover:text-blue-600 transition-colors">
                  {dish.name}
                </h5>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-xs text-slate-400 font-medium">Precio</span>
                <span className="text-lg font-black text-slate-900 tracking-tight">
                  {formatPrice(dish.priceCents)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MenuDemo() {
  const [run, setRun] = useState<{ id: number; mode: "real" | "timeout" } | null>(null);

  function start(mode: "real" | "timeout") {
    setRun(previous => ({ id: (previous?.id ?? 0) + 1, mode }));
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-8">
      <h1 className="text-3xl font-bold tracking-tight text-slate-900">Conexión con el servicio de menú</h1>
      <p className="mt-3 max-w-xl text-sm text-slate-600">
        Carga el menú de ejemplo o simula una respuesta lenta para ver cómo se agotan los tres intentos.
      </p>
      <div className="my-6 flex flex-wrap gap-3">
        <button type="button" onClick={() => start("real")}
          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">
          Mostrar menú de ejemplo
        </button>
        <button type="button" onClick={() => start("timeout")}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100">
          Simular timeout
        </button>
      </div>
      {run && (
        <section aria-label={run.mode === "timeout" ? "Simulación de timeout" : "Menú de ejemplo"}>
          <h2 className="mb-3 text-base font-semibold text-slate-800">
            {run.mode === "timeout" ? "Simulación de timeout" : "Menú de ejemplo"}
          </h2>
          <MenuRestaurante key={run.id} estadoReservacion="CONFIRMADA" enabled simulateTimeout={run.mode === "timeout"} />
        </section>
      )}
    </div>
  );
}

export default MenuRestaurante;
