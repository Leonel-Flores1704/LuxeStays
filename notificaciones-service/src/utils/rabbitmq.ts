import amqplib from "amqplib";

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://guest:guest@localhost:5672";
const EXCHANGE = "luxestays.events";
const SERVICE_NAME = "notificaciones";
const SERVICE_PORT = Number(process.env.PORT || 4007);

type AmqpConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection["createChannel"]>>;
export type BusinessEventHandler = (routingKey: string, payload: Record<string, any>) => Promise<void>;

let connection: AmqpConnection | null = null;
let channel: AmqpChannel | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let eventHandler: BusinessEventHandler | null = null;

export async function conectarRabbitMQ(onBusinessEvent?: BusinessEventHandler): Promise<AmqpChannel> {
  if (onBusinessEvent) {
    eventHandler = onBusinessEvent;
  }

  try {
    connection = await amqplib.connect(RABBITMQ_URL);
    channel = await connection.createChannel();
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });

    const queueInfo = await channel.assertQueue("luxestays_notificaciones_consumer", { durable: true });
    await channel.bindQueue(queueInfo.queue, EXCHANGE, "mensaje.reservacion.*");
    await channel.bindQueue(queueInfo.queue, EXCHANGE, "mensaje.pago.*");
    await channel.bindQueue(queueInfo.queue, EXCHANGE, "mensaje.factura.*");

    await channel.consume(queueInfo.queue, async (msg) => {
      if (!msg) return;
      try {
        const raw = msg.content.toString();
        const payload = JSON.parse(raw) as Record<string, any>;
        const routingKey = msg.fields.routingKey;
        if (eventHandler) {
          await eventHandler(routingKey, payload);
        }
        channel?.ack(msg);
      } catch (err: any) {
        console.error(`[RabbitMQ][${SERVICE_NAME}] Consumer error:`, err?.message || err);
        emitirLog("ERROR", "Error processing consumed business event", err?.message || err);
        channel?.nack(msg, false, false);
      }
    });

    connection.on("error", (err: Error) => {
      console.error(`[RabbitMQ][${SERVICE_NAME}] Connection error:`, err.message);
      scheduleReconnect();
    });

    connection.on("close", () => {
      console.warn(`[RabbitMQ][${SERVICE_NAME}] Connection closed, reconnecting...`);
      scheduleReconnect();
    });

    iniciarHeartbeat();
    emitirLog("INFO", "RabbitMQ connected, exchange declared and consumer subscribed");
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
