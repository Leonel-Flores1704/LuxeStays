"use client";

import Link from "next/link";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ExternalLink, Play, Power, RefreshCw, Trash2 } from "lucide-react";

type Service = { name: string; directory: string; port: number; online: boolean; logs: string[] };
type Event = { routingKey: string; receivedAt: string; payload: Record<string, unknown> };
type DashboardData = {
  services: Service[];
  rabbitmq: { port: number; online: boolean };
  messages: Event[];
  logs: Event[];
  heartbeats: Record<string, Event>;
};

const initial: DashboardData = { services: [], rabbitmq: { port: 5672, online: false }, messages: [], logs: [], heartbeats: {} };

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData>(initial);
  const [filter, setFilter] = useState("Todos");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [controlLogs, setControlLogs] = useState<Event[]>([]);

  const refresh = useCallback(async () => {
    try {
      const responses = await Promise.all([authenticatedFetch("/api/orchestrator"), authenticatedFetch("/api/telemetry")]);
      if (responses.some((response) => !response.ok)) {
        setData(initial);
        setAccessError(responses.some((response) => [401, 403].includes(response.status))
          ? "Inicia sesión con una cuenta de operador para acceder." : "No se pudo consultar el estado de los servicios.");
        return;
      }
      const [orchestrator, telemetry] = await Promise.all(responses.map((response) => response.json()));
      setAccessError(null);
      setData({ ...orchestrator, ...telemetry });
    } catch {
      setAccessError("No se pudo consultar el estado de los servicios.");
    }
  }, []);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => { window.clearTimeout(initialRefresh); window.clearInterval(timer); };
  }, [refresh]);

  async function control(action: "start" | "stop", service: string) {
    setLoading(true);
    try {
      const response = await authenticatedFetch("/api/orchestrator", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, service }) });
      const result = await response.json() as { ok?: boolean; error?: string; services?: Service[] };
      const events: Event[] = [];
      if (action === "stop") {
        const services = result.services ?? data.services;
        const affectedServices = service === "all"
          ? services
          : services.filter((item) => item.name === service);
        events.push(...affectedServices.map((item) => ({
          routingKey: `local.${item.name}`,
          receivedAt: new Date().toISOString(),
          payload: {
            service: item.name,
            level: item.online ? "WARN" : "INFO",
            message: item.online
              ? "No se pudo confirmar el apagado del servicio."
              : "Servicio apagado correctamente.",
          },
        })));
      }
      if (!response.ok || !result.ok) {
        const message = result.error ?? `Error HTTP ${response.status}`;
        console.error("Error del orquestador:", message);
        events.unshift({
          routingKey: "local.orchestrator",
          receivedAt: new Date().toISOString(),
          payload: { service: "orchestrator", level: "ERROR", message },
        });
      }
      if (events.length) setControlLogs((current) => [...events, ...current].slice(0, 20));
      await refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error de red al controlar el servicio.";
      console.error("Error del orquestador:", message);
      setControlLogs((current) => [{ routingKey: "local.orchestrator", receivedAt: new Date().toISOString(), payload: { service: "orchestrator", level: "ERROR", message } }, ...current].slice(0, 20));
    } finally { setLoading(false); }
  }

  const logs = useMemo(() => data.logs.filter((item) => filter === "Todos" || item.payload.service === filter), [data.logs, filter]);
  const visibleControlLogs = useMemo(
    () => controlLogs.filter((item) => filter === "Todos" || item.payload.service === filter),
    [controlLogs, filter],
  );
  const allLogs = useMemo(() => {
    const localLogs = data.services.flatMap((service) => service.logs.map((line) => ({
      routingKey: `local.${service.name}`,
      receivedAt: line.slice(0, 24),
      payload: { service: service.name, message: line.slice(25), level: "INFO" },
    })));
    return [...visibleControlLogs, ...logs, ...localLogs].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  }, [data.services, logs, visibleControlLogs]);

  if (accessError) return <p role="alert" className="p-6">{accessError}</p>;

  return (
    <main className="min-h-screen bg-[#f8fafc] px-4 py-8 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-semibold text-blue-600">LuxeStays SOA</p>
            <h1 className="text-2xl font-bold tracking-tight">Panel de Control y Telemetría SOA</h1><Link className="text-blue-700 underline" href="/admin/revision-historica">Revisar reservas históricas</Link> <Link className="ml-4 text-blue-700 underline" href="/admin/revision-pagos">Conciliar pagos pendientes</Link>
            <div className="mt-2 flex items-center gap-2 text-sm text-slate-600"><Status online={data.rabbitmq.online} /> RabbitMQ Broker :5672</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button disabled={loading} onClick={() => control("start", "all")} className="button bg-emerald-600 text-white hover:bg-emerald-700"><Play size={16} />Levantar todos</button>
            <button disabled={loading} onClick={() => control("stop", "all")} className="button bg-rose-600 text-white hover:bg-rose-700"><Power size={16} />Apagar todos</button>
            <button onClick={() => void refresh()} className="button border border-slate-200 bg-white hover:bg-slate-50"><RefreshCw size={16} />Actualizar</button>
            <a className="button border border-slate-200 bg-white hover:bg-slate-50" href="http://localhost:15672" target="_blank" rel="noreferrer"><ExternalLink size={16} />RabbitMQ</a>
          </div>
        </header>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.services.map((service) => <article key={service.name} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between"><div><h2 className="font-bold capitalize">{service.name}</h2><p className="text-sm text-slate-500">:{service.port}</p></div><Status online={service.online} /></div>
            <p className="mt-4 text-xs text-slate-500">Último pulso: {data.heartbeats[service.name] ? new Date(data.heartbeats[service.name].receivedAt).toLocaleTimeString("es-MX") : "sin datos"}</p>
            <div className="mt-4 flex gap-2"><button disabled={loading || service.online} onClick={() => control("start", service.name)} className="button flex-1 bg-emerald-600 text-white disabled:opacity-50"><Play size={14} />Levantar</button><button disabled={loading || !service.online} onClick={() => control("stop", service.name)} className="button flex-1 bg-rose-600 text-white disabled:opacity-50"><Power size={14} />Apagar</button></div>
          </article>)}
          <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-start justify-between"><div><h2 className="font-bold">RabbitMQ Broker</h2><p className="text-sm text-slate-500">:5672</p></div><Status online={data.rabbitmq.online} /></div><p className="mt-4 text-xs text-slate-500">Estado obtenido por socket TCP.</p></article>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-200 p-4"><div className="flex items-center justify-between"><h2 className="font-bold">Logs de servicios</h2><button onClick={() => { setData((current) => ({ ...current, logs: [] })); setControlLogs([]); }} className="button text-slate-600"><Trash2 size={15} />Limpiar</button></div><div className="mt-3 flex gap-2 overflow-x-auto pb-1">{["Todos", ...data.services.map((item) => item.name)].map((name) => <button key={name} onClick={() => setFilter(name)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === name ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"}`}>{name}</button>)}</div></div><div className="h-80 overflow-y-auto bg-slate-950 p-4 font-mono text-xs text-slate-100">{allLogs.length ? allLogs.map((log, index) => <p key={`${log.receivedAt}-${index}`} className="mb-2"><span className="text-slate-500">[{new Date(log.receivedAt).toLocaleTimeString("es-MX")}]</span> <span className="text-blue-300">{String(log.payload.service ?? "sistema")}</span> {String(log.payload.message ?? "")}</p>) : <p className="text-slate-500">Esperando logs...</p>}</div></article>
          <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-200 p-4"><h2 className="font-bold">Monitor de mensajes RabbitMQ</h2><p className="mt-1 text-sm text-slate-500">Últimos 150 eventos del exchange</p></div><div className="h-80 overflow-y-auto divide-y divide-slate-100">{data.messages.length ? data.messages.map((message, index) => <div key={`${message.receivedAt}-${index}`} className="p-4"><button className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setExpanded(expanded === `${message.receivedAt}-${index}` ? null : `${message.receivedAt}-${index}`)}><div><p className="font-mono text-xs font-semibold text-blue-700">{message.routingKey}</p><p className="mt-1 text-xs text-slate-500">{new Date(message.receivedAt).toLocaleTimeString("es-MX")} {message.payload.tenantId ? `· Tenant ${String(message.payload.tenantId)}` : ""}</p></div><Activity size={16} className="text-slate-400" /></button>{expanded === `${message.receivedAt}-${index}` && <pre className="mt-3 overflow-x-auto rounded bg-slate-100 p-3 text-xs text-slate-700">{JSON.stringify(message.payload, null, 2)}</pre>}</div>) : <p className="p-4 text-sm text-slate-500">Esperando eventos...</p>}</div></article>
        </section>
      </div>
    </main>
  );
}

function Status({ online }: { online: boolean }) { return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${online ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}><span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-emerald-500" : "bg-rose-500"}`} />{online ? "En línea" : "Apagado"}</span>; }
