import amqplib from "amqplib";

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://guest:guest@localhost:5672";
const EXCHANGE = "luxestays.events";
const SERVICE_NAME = "reservaciones";
const SERVICE_PORT = Number(process.env.PORT || 4002);

type AmqpConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection["createChannel"]>>;

let connection: AmqpConnection | null = null;
let channel: AmqpChannel | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

export async function conectarRabbitMQ(): Promise<AmqpChannel> {
  try {
    connection = await amqplib.connect(RABBITMQ_URL);
    channel = await connection.createChannel();
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });

    connection.on("error", (err: Error) => {
      console.error(`[RabbitMQ][${SERVICE_NAME}] Connection error:`, err.message);
      scheduleReconnect();
    });

    connection.on("close", () => {
      console.warn(`[RabbitMQ][${SERVICE_NAME}] Connection closed, reconnecting...`);
      scheduleReconnect();
    });

    iniciarHeartbeat();
    emitirLog("INFO", "RabbitMQ connected and exchange declared");
    return channel;
  } catch (err: any) {
    console.error(`[RabbitMQ][${SERVICE_NAME}] Failed to connect:`, err?.message || err);
    scheduleReconnect();
    throw err;
  }
}

function scheduleReconnect(): void {
  channel = null;
  connection = null;
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    conectarRabbitMQ().catch(() => {});
  }, 5000);
}

function iniciarHeartbeat(): void {
  if (heartbeatInterval) clearInterval(heartbeatInterval);
  const enviarPulso = () => {
    publicar(`status.${SERVICE_NAME}`, {
      service: SERVICE_NAME,
      port: SERVICE_PORT,
      status: "ONLINE",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  };
  enviarPulso();
  heartbeatInterval = setInterval(enviarPulso, 8000);
}

export function publicar(routingKey: string, payload: Record<string, unknown>): void {
  if (!channel) return;
  try {
    channel.publish(EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)), {
      persistent: true,
    });
  } catch (err: any) {
    console.error(`[RabbitMQ][${SERVICE_NAME}] Publish error:`, err?.message || err);
  }
}

export function emitirLog(
  nivel: "INFO" | "WARN" | "ERROR",
  mensaje: string,
  detalle?: unknown
): void {
  publicar(`log.${SERVICE_NAME}`, {
    service: SERVICE_NAME,
    level: nivel,
    message: mensaje,
    detail: detalle ?? null,
    timestamp: new Date().toISOString(),
  });
}

process.on("uncaughtException", (err: Error) => {
  emitirLog("ERROR", "Uncaught exception", err.message);
});

process.on("unhandledRejection", (reason: unknown) => {
  emitirLog("ERROR", "Unhandled rejection", reason instanceof Error ? reason.message : String(reason));
});
