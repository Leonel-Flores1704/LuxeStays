"use client";

import { gql, useQuery, useMutation } from "@apollo/client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Users, UserPlus, Trash2, Edit2, Shield, Loader2, AlertCircle, X } from "lucide-react";

const GET_USUARIOS = gql`
  query ObtenerUsuarios {
    obtenerUsuarios {
      id
      nombre
      email
      rol
      activo
    }
  }
`;

const CREAR_USUARIO_ADMIN = gql`
  mutation CrearUsuarioAdmin($nombre: String!, $email: String!, $contrasena: String!, $rol: String!) {
    crearUsuarioAdmin(nombre: $nombre, email: $email, contrasena: $contrasena, rol: $rol) {
      id
      nombre
      rol
    }
  }
`;

const EDITAR_USUARIO = gql`
  mutation EditarUsuario($id: ID!, $nombre: String, $rol: String, $activo: Boolean) {
    editarUsuario(id: $id, nombre: $nombre, rol: $rol, activo: $activo) {
      id
      nombre
      rol
      activo
    }
  }
`;

const ELIMINAR_USUARIO = gql`
  mutation EliminarUsuario($id: ID!) {
    eliminarUsuario(id: $id)
  }
`;

export default function AdminUsuariosPage() {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<any>(null);

  // Form states
  const [nombre, setNombre] = useState("");
  const [email, setEmail] = useState("");
  const [contrasena, setContrasena] = useState("");
  const [rol, setRol] = useState("HUESPED");
  const [activo, setActivo] = useState(true);

  useEffect(() => {
    setMounted(true);
    const token = localStorage.getItem("token");
    if (!token) {
      router.push("/login");
    }
    // Ideally decode token to check if ADMIN, but API will protect it anyway.
  }, [router]);

  const { data, loading, error, refetch } = useQuery(GET_USUARIOS, {
    skip: !mounted || !localStorage.getItem("token"),
  });

  const [crearUsuario, { loading: creating }] = useMutation(CREAR_USUARIO_ADMIN, {
    onCompleted: () => {
      closeModal();
      refetch();
    },
    onError: (err) => alert("Error al crear usuario: " + err.message)
  });

  const [editarUsuario, { loading: editing }] = useMutation(EDITAR_USUARIO, {
    onCompleted: () => {
      closeModal();
      refetch();
    },
    onError: (err) => alert("Error al editar usuario: " + err.message)
  });

  const [eliminarUsuario, { loading: deleting }] = useMutation(ELIMINAR_USUARIO, {
    onCompleted: () => refetch(),
    onError: (err) => alert("Error al eliminar usuario: " + err.message)
  });

  if (!mounted) return null;

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center">
        <Loader2 className="w-10 h-10 animate-spin text-blue-600" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-4xl mx-auto p-4 mt-8">
        <div className="bg-rose-50 text-rose-800 border border-rose-200 p-6 rounded-2xl flex items-center gap-3 shadow-xs">
          <AlertCircle className="w-6 h-6 text-rose-600" />
          <p className="font-medium">Error al cargar usuarios (¿Eres ADMIN?): {error.message}</p>
        </div>
      </div>
    );
  }

  const usuarios = data?.obtenerUsuarios || [];

  const openNewUserModal = () => {
    setEditingUser(null);
    setNombre("");
    setEmail("");
    setContrasena("");
    setRol("HUESPED");
    setActivo(true);
    setIsModalOpen(true);
  };

  const openEditModal = (user: any) => {
    setEditingUser(user);
    setNombre(user.nombre);
    setEmail(user.email);
    setContrasena(""); // Dejar en blanco en edición
    setRol(user.rol);
    setActivo(user.activo);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUser(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingUser) {
      editarUsuario({
        variables: {
          id: editingUser.id,
          nombre,
          rol,
          activo
        }
      });
    } else {
      crearUsuario({
        variables: {
          nombre,
          email,
          contrasena,
          rol
        }
      });
    }
  };

  const handleDelete = (id: string) => {
    if (confirm("¿Estás seguro de que deseas eliminar este usuario de forma permanente?")) {
      eliminarUsuario({ variables: { id } });
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#f8fafc] text-slate-900 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-3">
            <Shield className="w-8 h-8 text-indigo-600" />
            Gestión de Usuarios
          </h1>
          <p className="text-slate-500 mt-2 text-sm">
            Administra los accesos, roles y el estado de las cuentas.
          </p>
        </div>
        <button
          onClick={openNewUserModal}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 border border-transparent rounded-xl shadow-sm shadow-indigo-500/25 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-all hover:-translate-y-0.5"
        >
          <UserPlus className="w-4 h-4" />
          Nuevo Usuario
        </button>
      </div>

      <div className="bg-white shadow-sm rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200">
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 uppercase tracking-wider">ID</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 uppercase tracking-wider">Nombre</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 uppercase tracking-wider">Email</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 uppercase tracking-wider">Rol</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 uppercase tracking-wider">Estado</th>
                <th className="py-4 px-6 text-xs font-semibold text-slate-500 uppercase tracking-wider text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {usuarios.map((user: any) => (
                <tr key={user.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-4 px-6 text-sm text-slate-500 font-mono">#{user.id}</td>
                  <td className="py-4 px-6 text-sm font-semibold text-slate-900">{user.nombre}</td>
                  <td className="py-4 px-6 text-sm text-slate-600">{user.email}</td>
                  <td className="py-4 px-6 text-sm">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      user.rol === 'ADMIN' 
                        ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' 
                        : 'bg-blue-50 text-blue-700 border border-blue-200'
                    }`}>
                      {user.rol}
                    </span>
                  </td>
                  <td className="py-4 px-6 text-sm">
                    {user.activo ? (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Activo
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                        Suspendido
                      </span>
                    )}
                  </td>
                  <td className="py-4 px-6 text-sm text-right">
                    <div className="flex justify-end gap-2">
                      <button 
                        onClick={() => openEditModal(user)}
                        className="text-slate-400 hover:text-blue-600 hover:bg-blue-50 p-1.5 rounded-lg transition-colors"
                        title="Editar"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button 
                        onClick={() => handleDelete(user.id)}
                        disabled={deleting}
                        className="text-slate-400 hover:text-rose-600 hover:bg-rose-50 p-1.5 rounded-lg transition-colors disabled:opacity-50"
                        title="Eliminar"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {usuarios.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500 text-sm">
                    No hay usuarios registrados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Crear/Editar */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden border border-slate-200/80 animate-scale-up">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-bold text-slate-900">
                {editingUser ? 'Editar Usuario' : 'Nuevo Usuario'}
              </h3>
              <button onClick={closeModal} className="text-slate-400 hover:text-slate-600 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Nombre</label>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={e => setNombre(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 text-sm transition-all"
                />
              </div>

              {!editingUser && (
                <>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 text-sm transition-all"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1">Contraseña</label>
                    <input
                      type="password"
                      required
                      value={contrasena}
                      onChange={e => setContrasena(e.target.value)}
                      className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 text-sm transition-all"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Rol</label>
                <select
                  value={rol}
                  onChange={e => setRol(e.target.value)}
                  className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 text-sm transition-all"
                >
                  <option value="HUESPED">HUESPED</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </div>

              {editingUser && (
                <div className="flex items-center gap-2 mt-4">
                  <input
                    type="checkbox"
                    id="activo"
                    checked={activo}
                    onChange={e => setActivo(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500"
                  />
                  <label htmlFor="activo" className="text-sm font-semibold text-slate-700">
                    Cuenta activa
                  </label>
                </div>
              )}

              <div className="pt-4 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-xl transition-colors border border-slate-200"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating || editing}
                  className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-sm shadow-indigo-500/20 flex items-center gap-2 disabled:opacity-50"
                >
                  {(creating || editing) && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editingUser ? 'Guardar Cambios' : 'Crear Usuario'}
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
