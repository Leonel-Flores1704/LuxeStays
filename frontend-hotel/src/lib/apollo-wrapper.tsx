"use client";

import { ApolloClient, InMemoryCache, ApolloProvider, createHttpLink, ApolloLink } from '@apollo/client';
import { setContext } from '@apollo/client/link/context';
import { ReactNode, useEffect } from 'react';

// Link base genérico, la URI real se sobreescribirá en el context dinámicamente
const httpLink = createHttpLink({
  uri: 'http://localhost:4001/graphql', // uri de fallback
});

// Link dinámico para enrutar según el operationName
const customRouterLink = new ApolloLink((operation, forward) => {
  const { operationName } = operation;
  let targetUri = 'http://localhost:4001/'; // Auth por defecto

  const catalogOperations = ['ObtenerTodasLasHabitaciones', 'ObtenerHabitacionesDisponibles', 'ObtenerHabitacionPorId', 'CrearHabitacion', 'ActualizarDisponibilidad', 'ActualizarImagen'];
  const reservationOperations = ['ObtenerMisReservaciones', 'VerificarTimeouts', 'IniciarReservacion', 'ActualizarEstadoReservacion', 'CancelarReservacion', 'RegistrarCheckIn'];
  const tarifasOperations = ['CotizarTarifa', 'ValidarCupon', 'ObtenerTemporadas', 'ObtenerCupones', 'ObtenerCuponPorCodigo', 'CrearTemporada', 'ActualizarTemporada', 'EliminarTemporada', 'CrearCupon', 'ActualizarCupon', 'EliminarCupon'];
  const inventarioOperations = ['VerificarDisponibilidad', 'CrearHold', 'LiberarHold', 'BloquearHabitacionMantenimiento'];
  const notificacionesOperations = ['ObtenerMisNotificaciones', 'ObtenerNotificacionesAdmin', 'ConteoNotificaciones', 'MarcarNotificacionLeida', 'MarcarTodasLeidas', 'EliminarNotificacion', 'CrearNotificacion'];

  if (catalogOperations.includes(operationName)) {
    targetUri = 'http://localhost:4003/';
  } else if (reservationOperations.includes(operationName)) {
    targetUri = 'http://localhost:4002/';
  } else if (tarifasOperations.includes(operationName)) {
    targetUri = 'http://localhost:4006/';
  } else if (inventarioOperations.includes(operationName)) {
    targetUri = 'http://localhost:4005/';
  } else if (notificacionesOperations.includes(operationName)) {
    targetUri = 'http://localhost:4007/';
  }

  // Sobreescribimos la URI para esta petición en particular
  operation.setContext({ uri: targetUri });
  return forward(operation);
});

// Middleware para inyectar el token JWT en los headers de cada petición
const authLink = setContext((_, { headers }) => {
  // Obtener el token de localStorage si existe
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

  return {
    headers: {
      ...headers,
      authorization: token ? `Bearer ${token}` : "",
    }
  }
});

// Instancia del cliente Apollo
export const apolloClient = new ApolloClient({
  link: ApolloLink.from([authLink, customRouterLink, httpLink]),
  cache: new InMemoryCache(),
});

export function ApolloWrapper({ children }: { children: ReactNode }) {
  useEffect(() => {
    const clearTenantCache = () => {
      void apolloClient.clearStore().catch((error: unknown) => {
        console.error('No se pudo limpiar la caché Apollo al cambiar la sesión:', error);
      });
    };
    window.addEventListener('auth-change', clearTenantCache);
    return () => window.removeEventListener('auth-change', clearTenantCache);
  }, []);

  return (
    <ApolloProvider client={apolloClient}>
      {children}
    </ApolloProvider>
  );
}
