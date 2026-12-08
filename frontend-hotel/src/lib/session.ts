"use client";

import { useMemo, useSyncExternalStore } from "react";

interface SessionClaims {
  userId?: string;
  rol?: string;
  tenantId?: number | null;
  plan?: string | null;
}

function subscribeToSessionChanges(onChange: () => void) {
  window.addEventListener("auth-change", onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("auth-change", onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

function readToken() {
  return localStorage.getItem("token");
}

function parseClaims(token: string | null): SessionClaims | null {
  if (!token) return null;
  try {
    const encoded = token.split(".")[1];
    if (!encoded) return null;
    const payload = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = decodeURIComponent(
      atob(payload)
        .split("")
        .map((character) => `%${(`00${character.charCodeAt(0).toString(16)}`).slice(-2)}`)
        .join("")
    );
    return JSON.parse(decoded) as SessionClaims;
  } catch {
    return null;
  }
}

export function useSessionToken() {
  return useSyncExternalStore(subscribeToSessionChanges, readToken, () => null);
}

export function useSessionClaims() {
  const token = useSessionToken();
  return useMemo(() => parseClaims(token), [token]);
}

export function useActiveHotelId() {
  return useSyncExternalStore(
    subscribeToSessionChanges,
    () => {
      const queryHotelId = Number(new URLSearchParams(window.location.search).get("hotelId"));
      if (Number.isInteger(queryHotelId) && queryHotelId > 0) return queryHotelId;
      const tenantId = Number(parseClaims(readToken())?.tenantId);
      return Number.isInteger(tenantId) && tenantId > 0 ? tenantId : null;
    },
    () => null
  );
}

export function useIsClient() {
  return useSyncExternalStore(subscribeToSessionChanges, () => true, () => false);
}
