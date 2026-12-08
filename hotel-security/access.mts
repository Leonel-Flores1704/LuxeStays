export function configuredSecret(value: string | undefined): value is string {
  return typeof value === "string" && value.length >= 32 && !/cambiar|change.?me/i.test(value);
}

export type Actor = { id: bigint; role: "ADMIN" | "HUESPED"; tenantId: number | null };
type Account = { id: bigint; rol: string; tenantId: number | null; activo: boolean };

export function resourceId(value: unknown): number | null {
  if (typeof value === "string" && /^[1-9][0-9]*$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2_147_483_647 ? value : null;
}

export async function authenticate(
  header: string | undefined,
  verify: (token: string) => unknown,
  findAccount: (id: bigint) => PromiseLike<Account | null>,
): Promise<Actor | null> {
  const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
  if (!token) return null;
  let claims: unknown;
  try { claims = verify(token); } catch { return null; }
  if (typeof claims !== "object" || !claims || !("userId" in claims) ||
      typeof claims.userId !== "string" || !/^[1-9][0-9]{0,18}$/.test(claims.userId) ||
      !("exp" in claims) || typeof claims.exp !== "number") return null;
  const id = BigInt(claims.userId);
  if (id > 9_223_372_036_854_775_807n) return null;
  const account = await findAccount(id);
  if (!account?.activo || (account.rol !== "ADMIN" && account.rol !== "HUESPED")) return null;
  return { id: account.id, role: account.rol, tenantId: account.tenantId };
}

// Guests may book across hotels. Ownership comes from the reservation, not the guest profile.
export function reservationScope(actor: Actor) {
  if (actor.role === "HUESPED") return { usuarioId: actor.id, tenantId: { not: null } };
  return actor.tenantId === null ? null : { tenantId: actor.tenantId };
}
