export const MENU_TIMEOUT_MS = 2500;
export const MENU_MAX_ATTEMPTS = 3;

type FailureKind = "timeout" | "connection" | "http" | "response";

export type MenuAttempt = {
  number: number;
  state: "running" | "success" | FailureKind;
  elapsedMs?: number;
  status?: number;
};

export class MenuRequestError extends Error {
  constructor(readonly kind: FailureKind, message: string, readonly status?: number) {
    super(message);
    this.name = "MenuRequestError";
  }
}

export function waitForMenu(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function loadMenuWithRetries<T>(
  request: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  onAttempt: (attempt: MenuAttempt) => void,
): Promise<T> {
  for (let number = 1; ; number++) {
    signal.throwIfAborted();
    const deadline = new AbortController();
    const attemptSignal = AbortSignal.any([signal, deadline.signal]);
    const timer = setTimeout(() => deadline.abort(), MENU_TIMEOUT_MS);
    const startedAt = performance.now();
    onAttempt({ number, state: "running" });

    try {
      const data = await request(attemptSignal);
      attemptSignal.throwIfAborted();
      onAttempt({ number, state: "success", elapsedMs: Math.round(performance.now() - startedAt) });
      return data;
    } catch (error) {
      signal.throwIfAborted();
      const failure = deadline.signal.aborted
        ? new MenuRequestError("timeout", `Tiempo de espera agotado (${MENU_TIMEOUT_MS} ms por intento).`)
        : error instanceof MenuRequestError
          ? error
          : error instanceof TypeError
            ? new MenuRequestError("connection", "El navegador no pudo conectar con el restaurante. Revisa la URL, la red o CORS.")
            : new MenuRequestError("response", "El restaurante devolvió una respuesta inválida.");
      const { kind, status } = failure;
      onAttempt({ number, state: kind, elapsedMs: Math.round(performance.now() - startedAt), status });
      const retryable = kind === "timeout" || kind === "connection" || (status !== undefined && status >= 500);
      if (number === MENU_MAX_ATTEMPTS || !retryable) throw failure;
    } finally {
      clearTimeout(timer);
    }

    await waitForMenu(400 * number, signal);
  }
}
