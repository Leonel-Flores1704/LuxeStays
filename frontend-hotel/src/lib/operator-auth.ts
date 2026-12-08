import jwt from "jsonwebtoken";

export function rejectNonOperator(request: Request): Response | null {
  const secret = process.env.JWT_SECRET;
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!secret || secret.length < 32 || /cambiar|change.?me/i.test(secret) || !token) return Response.json({ error: "Se requiere una sesión válida." }, { status: 401 });

  const allowed = (process.env.SOA_OPERATOR_USER_IDS ?? "").split(",").map((id) => id.trim());
  try {
    const claims = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof claims !== "object" || typeof claims.exp !== "number") {
      return Response.json({ error: "Se requiere una sesión válida." }, { status: 401 });
    }
    if (claims.rol === "ADMIN" && claims.tenantId === null && typeof claims.userId === "string" &&
        /^[1-9][0-9]*$/.test(claims.userId) && allowed.includes(claims.userId)) return null;
  } catch {
    return Response.json({ error: "Se requiere una sesión válida." }, { status: 401 });
  }
  return Response.json({ error: "Se requiere permiso de operador." }, { status: 403 });
}
