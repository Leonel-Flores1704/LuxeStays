"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@apollo/client";
import type { DocumentNode } from "graphql";
import { readSavedNotifications, saveNotifications } from "./notification-cache";
import type { Notificacion, SavedNotifications } from "./notification-cache";
import { useSessionToken } from "./session";

type InboxField = "obtenerNotificacionesAdmin" | "obtenerMisNotificaciones";

export function useNotificationInbox(
  query: DocumentNode,
  field: InboxField,
  scope: string,
  pollInterval = 0,
) {
  const [saved, setSaved] = useState<SavedNotifications | null>(null);
  const [noSavedCopy, setNoSavedCopy] = useState(false);
  const [lastLive, setLastLive] = useState<Notificacion[]>();
  const token = useSessionToken();
  const { data, loading, error, refetch } = useQuery<Partial<Record<InboxField, Notificacion[]>>>(query, {
    pollInterval,
    fetchPolicy: "no-cache",
    notifyOnNetworkStatusChange: true,
    context: { queryDeduplication: false },
    skip: !token,
  });

  const networkError = error?.networkError;
  const status = networkError && "statusCode" in networkError ? networkError.statusCode : undefined;
  const unavailable = Boolean(networkError && (status === undefined || status >= 500));
  const live = error ? undefined : data?.[field];
  const confirmedLive = !loading && Array.isArray(live) ? live : undefined;
  const copy = unavailable || (loading && !live && !error) ? saved : null;

  if (confirmedLive !== lastLive) {
    setLastLive(confirmedLive);
    if (confirmedLive) {
      setSaved(null);
      setNoSavedCopy(false);
    }
  }

  useEffect(() => {
    if (confirmedLive && token && window.localStorage.getItem("token") === token) {
      saveNotifications(scope, confirmedLive);
    }
  }, [confirmedLive, scope, token]);

  function showSaved() {
    if (!token || window.localStorage.getItem("token") !== token) return;
    const snapshot = readSavedNotifications(scope);
    setSaved(snapshot);
    setNoSavedCopy(snapshot === null);
  }

  function retry() {
    void refetch().catch(() => {
      // Apollo expone el error de consulta en el siguiente render.
    });
  }

  return {
    items: copy?.items ?? live ?? [],
    loading,
    error,
    unavailable,
    copy,
    noSavedCopy,
    showSaved,
    retry,
    canMarkRead: Array.isArray(live) && !copy,
  };
}
