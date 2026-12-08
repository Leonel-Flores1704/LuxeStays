"use client";

import { gql, useQuery, useMutation } from "@apollo/client";
import { BedDouble, Plus, Search, Edit2, AlertCircle, Loader2, CheckCircle2, Image as ImageIcon } from "lucide-react";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useIsClient, useSessionClaims, useSessionToken } from "@/lib/session";

const GET_HABITACIONES = gql`
  query ObtenerTodasLasHabitaciones {
    obtenerHabitaciones {
      id
      nombre
      descripcion
      precio
      disponible
      imagen
    }
  }
`;

const GET_HOTEL_FEATURES = gql`
  query ObtenerMiHotelFeatures {
    obtenerMiHotel {
      features {
        maxHabitaciones
        facturacionSat
        roomService
        pagosOnlineConekta
      }
    }
  }
`;

const CREAR_HABITACION = gql`
  mutation CrearHabitacion($nombre: String!, $descripcion: String!, $precio: Float!, $imagen: String) {
    crearHabitacion(nombre: $nombre, descripcion: $descripcion, precio: $precio, imagen: $imagen) {
      id
      nombre
      descripcion
      precio
      disponible
      imagen
    }
  }
`;

const ACTUALIZAR_IMAGEN = gql`
  mutation ActualizarImagen($id: Int!, $imagen: String!) {
    actualizarImagen(id: $id, imagen: $imagen) {
      id
      nombre
      imagen
    }
  }
`;

const ACTUALIZAR_DISPONIBILIDAD = gql`
  mutation ActualizarDisponibilidad($id: Int!, $disponible: Boolean!) {
    actualizarDisponibilidad(id: $id, disponible: $disponible) {
      id
      disponible
    }
  }
`;

export default function AdminHabitacionesPage() {
  const router = useRouter();
  const token = useSessionToken();
  const claims = useSessionClaims();
  const isClient = useIsClient();
  const authorized = claims?.rol === "ADMIN" && !!claims.tenantId;

  useEffect(() => {
    if (!isClient) return;
    if (!token) {
      router.push("/login");
      return;
    }
    if (!authorized) {
      router.push("/");
    }
  }, [authorized, isClient, router, token]);

  const { data, loading, error, refetch } = useQuery(GET_HABITACIONES, {
    skip: !authorized,
    fetchPolicy: "network-only"
  });
  const { data: hotelData, loading: hotelLoading, error: hotelFeaturesError } = useQuery(GET_HOTEL_FEATURES, {
    skip: !authorized,
  });

  const [crearHabitacion, { loading: creating }] = useMutation(CREAR_HABITACION, {
    onCompleted: () => refetch()
  });

  const [actualizarDisponibilidad, { loading: updating }] = useMutation(ACTUALIZAR_DISPONIBILIDAD);
  const [actualizarImagen, { loading: updatingImage }] = useMutation(ACTUALIZAR_IMAGEN, {
    onCompleted: () => {
      refetch();
      setIsImageModalOpen(false);
      setActionSuccess("Imagen actualizada con éxito");
      setTimeout(() => setActionSuccess(""), 3000);
    }
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [precio, setPrecio] = useState("");
  const [imagen, setImagen] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  const [isImageModalOpen, setIsImageModalOpen] = useState(false);
  const [selectedHab, setSelectedHab] = useState<any>(null);
  const [editImageUrl, setEditImageUrl] = useState("");

  const handleToggleDisponibilidad = async (id: string, currentDisp: boolean) => {
    try {
      await actualizarDisponibilidad({
        variables: { id: parseInt(id, 10), disponible: !currentDisp }
      });
      refetch();
    } catch (err: any) {
      alert("Error al actualizar disponibilidad: " + err.message);
    }
  };

  const handleOpenImageModal = (hab: any) => {
    setSelectedHab(hab);
    setEditImageUrl(hab.imagen || "");
    setIsImageModalOpen(true);
  };

  const handleUpdateImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHab) return;
    try {
      await actualizarImagen({
        variables: {
          id: parseInt(selectedHab.id, 10),
          imagen: editImageUrl.trim()
        }
      });
    } catch (err: any) {
      alert("Error al actualizar imagen: " + err.message);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await crearHabitacion({
        variables: {
          nombre,
          descripcion,
          precio: parseFloat(precio),
          imagen: imagen.trim() || null
        }
      });
      setIsModalOpen(false);
      setNombre("");
      setDescripcion("");
      setPrecio("");
      setImagen("");
      setActionSuccess("Habitación creada con éxito");
      setTimeout(() => setActionSuccess(""), 3000);
    } catch (err: any) {
      alert("Error al crear habitación: " + err.message);
    }
  };

  if (!isClient || !authorized) return null;

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-600"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4">
        <div className="bg-rose-50 text-rose-800 border border-rose-200 p-6 rounded-2xl flex items-center gap-3 shadow-xs">
          <AlertCircle className="w-6 h-6 text-rose-600" />
          <p className="font-medium">Error al cargar habitaciones: {error.message}</p>
        </div>
      </div>
    );
  }

  const habitaciones = data?.obtenerHabitaciones || [];
  const maxHabitaciones: number | undefined = hotelData?.obtenerMiHotel?.features?.maxHabitaciones;
  const limiteHabitaciones = maxHabitaciones !== undefined && habitaciones.length >= maxHabitaciones;
  const noSePudieronCargarLimites = Boolean(hotelFeaturesError) || maxHabitaciones === undefined;
  const filteredHabitaciones = habitaciones.filter((h: any) => 
    h.nombre.toLowerCase().includes(searchTerm.toLowerCase()) || 
    h.id.toString().includes(searchTerm)
  );

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#f8fafc] text-slate-900 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        {/* Cabecera */}
      <div className="sm:flex sm:items-center sm:justify-between mb-8">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">Gestión de Habitaciones</h1>
          <p className="mt-2 text-sm text-slate-600">
            Administra el catálogo, agrega nuevas habitaciones o modifica su disponibilidad.
          </p>
        </div>
        <div className="mt-4 sm:mt-0 flex gap-3">
          <button
            onClick={() => setIsModalOpen(true)}
            disabled={hotelLoading || noSePudieronCargarLimites || limiteHabitaciones}
            className="inline-flex items-center gap-2 justify-center rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-blue-500/25 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-2 transition-all hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {limiteHabitaciones ? "Límite alcanzado" : "Nueva Habitación"}
          </button>
        </div>
      </div>

      {limiteHabitaciones && (
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
          <p className="font-semibold text-amber-900">
            Tu plan permite hasta {maxHabitaciones} habitaciones. Actualiza a Plan Plata para ampliar el catálogo.
          </p>
          <Link href="/#planes" className="shrink-0 font-bold text-blue-700 hover:text-blue-800 underline">
            Ver planes SaaS
          </Link>
        </div>
      )}
      {noSePudieronCargarLimites && !hotelLoading && (
        <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-800">
          No se pudieron consultar las capacidades del plan. La creación de habitaciones está deshabilitada hasta recuperar esa información.
          {hotelFeaturesError && <p className="mt-1 text-xs">{hotelFeaturesError.message}</p>}
        </div>
      )}

      {actionSuccess && (
        <div className="mb-6 flex items-center">
          <div className="bg-emerald-50 text-emerald-800 border border-emerald-200 px-4 py-3 rounded-xl flex items-center gap-2 shadow-xs w-full animate-fade-in-up">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span className="font-semibold text-sm">{actionSuccess}</span>
          </div>
        </div>
      )}

      <div className="bg-white shadow-sm rounded-2xl overflow-hidden border border-slate-200/80">
        <div className="p-4 border-b border-slate-200 bg-slate-50/60 flex items-center">
          <div className="relative max-w-sm w-full">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
              <Search className="h-5 w-5 text-slate-400" />
            </div>
            <input
              type="text"
              placeholder="Buscar por nombre o ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="block w-full pl-10 pr-3.5 py-2 border border-slate-200 rounded-xl leading-5 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 sm:text-sm transition-all"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50/80">
              <tr>
                <th scope="col" className="px-6 py-4 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">ID</th>
                <th scope="col" className="px-6 py-4 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Habitación</th>
                <th scope="col" className="px-6 py-4 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Precio</th>
                <th scope="col" className="px-6 py-4 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Estado</th>
                <th scope="col" className="px-6 py-4 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">Acciones</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-slate-100">
              {filteredHabitaciones.map((hab: any) => (
                <tr key={hab.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-4 px-6 text-sm text-slate-500 font-mono">#{hab.id}</td>
                  <td className="py-4 px-6 text-sm">
                    <div className="flex items-center gap-3">
                      <div className="relative w-12 h-12 rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center shrink-0 border border-slate-200">
                        {hab.imagen ? (
                          <img
                            src={hab.imagen}
                            alt={hab.nombre}
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const fallback = e.currentTarget.nextElementSibling as HTMLElement;
                              if (fallback) fallback.style.display = 'flex';
                            }}
                          />
                        ) : null}
                        <div className={`${hab.imagen ? 'hidden' : 'flex'} items-center justify-center w-full h-full text-slate-400`}>
                          <BedDouble className="w-5 h-5" />
                        </div>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900">{hab.nombre}</div>
                        <div className="text-xs text-slate-500 line-clamp-1 max-w-xs">{hab.descripcion}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-4 px-6 text-sm text-slate-600 font-medium">${hab.precio}</td>
                  <td className="py-4 px-6 text-sm">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      hab.disponible 
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}>
                      {hab.disponible ? 'Disponible' : 'Agotada'}
                    </span>
                  </td>
                  <td className="py-4 px-6 text-sm text-right space-x-2">
                    <button 
                      onClick={() => handleOpenImageModal(hab)}
                      title="Actualizar Imagen"
                      className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-bold transition-colors border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100"
                    >
                      <ImageIcon className="w-3.5 h-3.5 mr-1" />
                      Foto
                    </button>
                    <button 
                      onClick={() => handleToggleDisponibilidad(hab.id, hab.disponible)}
                      disabled={updating}
                      className={`inline-flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-50 border ${
                        hab.disponible 
                          ? 'border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100' 
                          : 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                      }`}
                    >
                      {hab.disponible ? 'Marcar Agotada' : 'Marcar Disponible'}
                    </button>
                  </td>
                </tr>
              ))}
              {filteredHabitaciones.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500 text-sm">
                    No hay habitaciones registradas.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Crear */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden border border-slate-200/80 animate-scale-up">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-bold text-slate-900">
                Nueva Habitación
              </h3>
            </div>
            <form onSubmit={handleCreate} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Nombre</label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={e => setNombre(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-sm transition-all"
                  placeholder="Ej. Suite Presidencial"
                />
              </div>
              
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Descripción</label>
                <textarea
                  required
                  rows={3}
                  value={descripcion}
                  onChange={e => setDescripcion(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-sm transition-all"
                  placeholder="Ej. Habitación de lujo con vista al mar..."
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Precio por noche</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={precio}
                  onChange={e => setPrecio(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-sm transition-all"
                  placeholder="Ej. 1500.00"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">URL de la Imagen (opcional)</label>
                <input
                  type="url"
                  value={imagen}
                  onChange={e => setImagen(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-sm transition-all"
                  placeholder="https://ejemplo.com/imagenes/suite.jpg"
                />
                {imagen && (
                  <div className="mt-2 relative w-full h-28 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center">
                    <img
                      src={imagen}
                      alt="Vista previa"
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="pt-4 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-xl border border-slate-200 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 flex items-center justify-center gap-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-50 transition-all shadow-sm shadow-indigo-500/20"
                >
                  {creating && <Loader2 className="w-4 h-4 animate-spin" />}
                  Crear Habitación
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Actualizar Imagen */}
      {isImageModalOpen && selectedHab && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden border border-slate-200/80 animate-scale-up">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-indigo-600" />
                Actualizar Imagen de #{selectedHab.id}
              </h3>
            </div>
            <form onSubmit={handleUpdateImage} className="p-6 space-y-4">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-3">
                  Habitación: <span className="font-bold text-slate-900">{selectedHab.nombre}</span>
                </p>
                <label className="block text-sm font-semibold text-slate-700 mb-1">URL de la Imagen</label>
                <input
                  type="url"
                  required
                  value={editImageUrl}
                  onChange={e => setEditImageUrl(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 text-sm transition-all"
                  placeholder="https://ejemplo.com/imagenes/foto.jpg"
                />
              </div>

              {editImageUrl && (
                <div>
                  <span className="block text-xs font-semibold text-slate-500 mb-1">Vista previa:</span>
                  <div className="relative w-full h-36 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center">
                    <img
                      src={editImageUrl}
                      alt="Vista previa"
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                        const fallback = e.currentTarget.nextElementSibling as HTMLElement;
                        if (fallback) fallback.style.display = 'flex';
                      }}
                    />
                    <div className="hidden items-center justify-center text-rose-500 text-xs p-2 text-center w-full h-full">
                      No se pudo cargar la imagen desde esta URL.
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsImageModalOpen(false)}
                  className="px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-xl border border-slate-200 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={updatingImage}
                  className="px-4 py-2 flex items-center justify-center gap-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-50 transition-all shadow-sm shadow-indigo-500/20"
                >
                  {updatingImage && <Loader2 className="w-4 h-4 animate-spin" />}
                  Guardar Imagen
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
