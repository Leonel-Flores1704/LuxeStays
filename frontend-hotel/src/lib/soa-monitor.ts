import amqplib from "amqplib";

export const SERVICES = [
  { name: "auth", directory: "auth-service", port: 4001 },
  { name: "reservaciones", directory: "reservaciones-service", port: 4002 },
  { name: "catalogo", directory: "catalogo-service", port: 4003 },
  { name: "pagos", directory: "pagos-service", port: 4004 },
  { name: "tarifas", directory: "tarifas-service", port: 4006 },
  { name: "notificaciones", directory: "notificaciones-service", port: 4007 },
  { name: "facturacion", directory: "facturacion-service", port: 4008 },
] as const;

export type ServiceName = (typeof SERVICES)[number]["name"];
export type TelemetryMessage = {
  routingKey: string;
  receivedAt: string;
  payload: Record<string, unknown>;
};

type MonitorState = {
  connection?: Awaited<ReturnType<typeof amqplib.connect>>;
  starting?: Promise<void>;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  messages: TelemetryMessage[];
  logs: TelemetryMessage[];
  heartbeats: Record<string, TelemetryMessage>;
};

const state = globalThis as typeof globalThis & { __luxeStaysMonitor?: MonitorState };
const monitor: MonitorState = state.__luxeStaysMonitor ?? {
  messages: [],
  logs: [],
  heartbeats: {},
};
state.__luxeStaysMonitor = monitor;

function addMessage(message: TelemetryMessage) {
  monitor.messages.unshift(message);
  monitor.messages.splice(150);
  if (message.routingKey.startsWith("log.")) {
    monitor.logs.unshift(message);
    monitor.logs.splice(300);
  }
  if (message.routingKey.startsWith("status.")) {
    const service = String(message.payload.service ?? message.routingKey.slice(7));
    monitor.heartbeats[service] = message;
  }
}

function scheduleReconnect() {
  if (monitor.reconnectTimer) return;
  monitor.reconnectTimer = setTimeout(() => {
    monitor.reconnectTimer = undefined;
    void ensureTelemetryConsumer();
  }, 5000);
}

export function ensureTelemetryConsumer(): Promise<void> {
  if (monitor.connection) return Promise.resolve();
  if (monitor.starting) return monitor.starting;
  monitor.starting = (async () => {
    try {
      const connection = await amqplib.connect(process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672");
      const channel = await connection.createChannel();
      await channel.assertExchange("luxestays.events", "topic", { durable: true });
      const queue = await channel.assertQueue("luxestays_dashboard_stream", { durable: true });
      await Promise.all(["status.*", "log.*", "mensaje.*"].map((key) => channel.bindQueue(queue.queue, "luxestays.events", key)));
      await channel.consume(queue.queue, (message) => {
        if (!message) return;
        try {
          addMessage({
            routingKey: message.fields.routingKey,
            receivedAt: new Date().toISOString(),
            payload: JSON.parse(message.content.toString()) as Record<string, unknown>,
          });
          channel.ack(message);
        } catch {
          channel.nack(message, false, false);
        }
      });
      connection.on("close", () => {
        monitor.connection = undefined;
        scheduleReconnect();
      });
      connection.on("error", () => undefined);
      monitor.connection = connection;
    } catch {
      scheduleReconnect();
    } finally {
      monitor.starting = undefined;
    }
  })();
  return monitor.starting;
}

export function getTelemetrySnapshot() {
  return { messages: monitor.messages, logs: monitor.logs, heartbeats: monitor.heartbeats };
}
