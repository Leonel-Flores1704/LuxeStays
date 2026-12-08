import { execFile, spawn, type ChildProcess } from "child_process";
import { existsSync } from "fs";
import net from "net";
import path from "path";
import { promisify } from "util";
import { rejectNonOperator } from "../../../lib/operator-auth";
import { SERVICES, type ServiceName } from "../../../lib/soa-monitor";

type ProcessInfo = { pid?: number; logs: string[]; child?: ChildProcess };
const state = globalThis as typeof globalThis & { __luxeStaysProcesses?: Partial<Record<ServiceName, ProcessInfo>> };
const processes = state.__luxeStaysProcesses ?? {};
state.__luxeStaysProcesses = processes;
const execFileAsync = promisify(execFile);

function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(700);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

async function waitForListening(port: number, child: ChildProcess, timeoutMs = 20000): Promise<"listening" | "exited" | "timeout"> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isListening(port)) return "listening";
    if (child.exitCode !== null || child.signalCode !== null) return "exited";
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return "timeout";
}

function appendLog(name: ServiceName, data: Buffer | string) {
  const info = processes[name];
  if (!info) return;
  const lines = data.toString().split(/\r?\n/).filter(Boolean);
  info.logs.push(...lines.map((line) => `${new Date().toISOString()} ${line}`));
  info.logs.splice(0, Math.max(0, info.logs.length - 300));
}

async function stopService(name: ServiceName) {
  const child = processes[name]?.child;
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) {
    const service = SERVICES.find((candidate) => candidate.name === name);
    if (service && await isListening(service.port)) throw new Error("El proceso se inició fuera del orquestador.");
    return;
  }
  await execFileAsync("taskkill", ["/pid", String(child.pid), "/f", "/t"]);
}

async function startService(name: ServiceName) {
  const service = SERVICES.find((item) => item.name === name);
  if (!service) throw new Error("Servicio desconocido");
  if (await isListening(service.port)) return;
  const serviceDir = path.resolve(process.cwd(), "..", service.directory);
  if (!existsSync(serviceDir)) {
    const error = new Error(`No existe el directorio del servicio: ${serviceDir}`);
    (error as Error & { status: number }).status = 404;
    throw error;
  }
  const entry = ["index.ts", "server.ts"].find((file) => existsSync(path.join(serviceDir, file)));
  if (!entry) {
    const error = new Error(`No se encontró server.ts ni index.ts en ${serviceDir}`);
    (error as Error & { status: number }).status = 404;
    throw error;
  }

  const localTsxCli = [serviceDir, path.dirname(serviceDir)]
    .map((dir) => path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"))
    .find(existsSync);
  if (!localTsxCli) throw new Error("No se encontró el ejecutable local de tsx.");
  const child = spawn(process.execPath, [localTsxCli, "watch", entry], {
    cwd: serviceDir,
    env: { ...process.env, PORT: String(service.port) },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (!child.pid) throw new Error(`No se obtuvo PID para ${name}.`);
  processes[name] = { pid: child.pid, logs: [], child };
  child.stdout?.on("data", (data) => appendLog(name, data));
  child.stderr?.on("data", (data) => appendLog(name, data));
  child.on("error", (error) => {
    appendLog(name, `Error al iniciar proceso: ${error.message}`);
    if (processes[name]) processes[name]!.pid = undefined;
  });
  child.on("exit", (code) => {
    appendLog(name, `Proceso finalizado con código ${code ?? "desconocido"}`);
    if (processes[name]) {
      processes[name]!.pid = undefined;
      processes[name]!.child = undefined;
    }
  });
  const startupResult = await waitForListening(service.port, child);
  if (startupResult !== "listening") {
    const logs = processes[name]?.logs.join("\n") || "Sin salida del proceso.";
    if (startupResult === "timeout" && child.exitCode === null && child.signalCode === null) {
      try { await execFileAsync("taskkill", ["/pid", String(child.pid), "/f", "/t"]); } catch { /* Nothing to stop. */ }
    }
    const reason = startupResult === "exited"
      ? `el proceso terminó antes de abrir el puerto ${service.port} (código ${child.exitCode ?? "desconocido"})`
      : `no abrió el puerto ${service.port} en 20 segundos`;
    throw new Error(`${name} ${reason}. ${logs}`);
  }
}

async function snapshot() {
  const services = await Promise.all(SERVICES.map(async (service) => ({
    ...service,
    online: await isListening(service.port),
    logs: processes[service.name]?.logs ?? [],
  })));
  return { services, rabbitmq: { port: 5672, online: await isListening(5672) } };
}

const busy = new Set<ServiceName>();

export async function GET(request: Request) {
  const denied = rejectNonOperator(request);
  if (denied) return denied;
  return Response.json(await snapshot(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const denied = rejectNonOperator(request);
  if (denied) return denied;
  let body: { action?: unknown; service?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "JSON inválido." }, { status: 400 });
  }
  if (!body || !["start", "stop", "start-all", "stop-all"].includes(String(body.action)) ||
      typeof body.action !== "string") {
    return Response.json({ ok: false, error: "Acción inválida." }, { status: 400 });
  }
  const action = body.action === "start-all" ? "start" : body.action === "stop-all" ? "stop" : body.action;
  const isBulk = body.action === "start-all" || body.action === "stop-all" || body.service === "all";
  const target = SERVICES.find((service) => service.name === body.service);
  if (!isBulk && !target) return Response.json({ ok: false, error: "Servicio inválido." }, { status: 400 });
  const targets = isBulk ? SERVICES.map((service) => service.name) : [target!.name];
  if (targets.some((service) => busy.has(service))) {
    return Response.json({ ok: false, error: "Ya hay una operación en curso." }, { status: 409 });
  }
  targets.forEach((service) => busy.add(service));
  try {
    const failures: { service: ServiceName; error: string }[] = [];
    for (const service of targets) {
      try {
        if (action === "start") await startService(service);
        else await stopService(service);
      } catch (error) {
        failures.push({
          service,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const error = failures.length
      ? failures.map((failure) => `${failure.service}: ${failure.error}`).join("\n")
      : undefined;
    return Response.json(
      { ok: failures.length === 0, ...(error ? { error, failures } : {}), ...(await snapshot()) },
      { status: failures.length ? 500 : 200 },
    );
  } finally {
    targets.forEach((service) => busy.delete(service));
  }
}
