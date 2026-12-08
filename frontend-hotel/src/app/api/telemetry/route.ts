import { rejectNonOperator } from "../../../lib/operator-auth";
import { ensureTelemetryConsumer, getTelemetrySnapshot } from "../../../lib/soa-monitor";

export async function GET(request: Request) {
  const denied = rejectNonOperator(request);
  if (denied) return denied;
  await ensureTelemetryConsumer();
  return Response.json(getTelemetrySnapshot(), { headers: { "Cache-Control": "no-store" } });
}
