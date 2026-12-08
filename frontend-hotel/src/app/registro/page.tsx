"use client";

import { useState, useEffect, Suspense } from "react";
import { gql, useMutation } from "@apollo/client";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { 
  User, 
  Mail, 
  Lock, 
  ArrowRight, 
  Loader2, 
  Building2, 
  Sparkles, 
  ShieldCheck, 
  Hotel,
  CheckCircle2,
  AlertCircle
} from "lucide-react";

const REGISTER_MUTATION = gql`
  mutation RegistrarUsuario(
    $nombre: String!
    $apellidos: String
    $email: String!
    $contrasena: String!
    $nombreHotel: String
    $plan: Plan
  ) {
    registrarUsuario(
      nombre: $nombre
      apellidos: $apellidos
      email: $email
      contrasena: $contrasena
      nombreHotel: $nombreHotel
      plan: $plan
    ) {
      token
      usuario {
        id
        nombre
        email
        rol
        tenantId
        plan
        activo
      }
    }
  }
`;

type PlanType = "GOLD" | "SILVER" | "BRONZE";

interface PlanMetadata {
  tag: string;
  nombre: string;
  color: string;
  bg: string;
  border: string;
  subtitulo: string;
  precio: string;
}

const PLAN_CONFIG: Record<PlanType, PlanMetadata> = {
  GOLD: {
    tag: "Dorado",
    nombre: "Plan Oro (Edición Completa)",
    color: "#D4AF37",
    bg: "#fffdf0",
    border: "#fde047",
    subtitulo: "Acceso total ilimitado a Special Functions sin consumo de créditos",
    precio: "$2,799 MXN / mes",
  },
  SILVER: {
    tag: "Plateado",
    nombre: "Plan Plata (Edición Intermedia)",
    color: "#475569",
    bg: "#f8fafc",
    border: "#cbd5e1",
    subtitulo: "Reservaciones ilimitadas con bolsa de Créditos & Tiempo de uso",
    precio: "$1,299 MXN / mes",
  },
  BRONZE: {
    tag: "Bronceado",
    nombre: "Plan Bronce (Edición Básica)",
    color: "#CD7F32",
    bg: "#fff7ed",
    border: "#fed7aa",
    subtitulo: "Hasta 3 reservas activas simultáneas y estadías de máximo 7 noches",
    precio: "$499 MXN / mes",
  },
};

function RegisterFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Leer plan de la URL
  const planQuery = searchParams.get("plan")?.toUpperCase() as PlanType | undefined;
  const initialPlan = planQuery && PLAN_CONFIG[planQuery] ? planQuery : null;

  const [selectedPlan, setSelectedPlan] = useState<PlanType | null>(initialPlan);
  const [nombreHotel, setNombreHotel] = useState("");
  const [nombre, setNombre] = useState("");
  const [apellidos, setApellidos] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [successInfo, setSuccessInfo] = useState<string | null>(null);

  useEffect(() => {
    if (planQuery && PLAN_CONFIG[planQuery]) {
      setSelectedPlan(planQuery);
    }
  }, [planQuery]);

  const [register, { loading }] = useMutation(REGISTER_MUTATION, {
    onCompleted: (data) => {
      const { token, usuario } = data.registrarUsuario;
      localStorage.setItem("token", token);
      window.dispatchEvent(new Event("auth-change"));

      if (usuario.tenantId) {
        setSuccessInfo(`¡Bienvenido a LuxeStays! Tu Hotel ha sido registrado con éxito en Plan ${selectedPlan ? PLAN_CONFIG[selectedPlan]?.tag : ""}.`);
        setTimeout(() => {
          router.push("/admin/habitaciones");
        }, 1800);
      } else {
        router.push("/habitaciones");
      }
    },
    onError: (err) => {
      setErrorMsg(err.message || "Error al registrar la cuenta");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    if (selectedPlan && !nombreHotel.trim()) {
      setErrorMsg("Por favor ingresa el nombre de tu Hotel o Empresa.");
      return;
    }

    register({
      variables: {
        nombre: nombre.trim(),
        apellidos: apellidos.trim() || null,
        email: email.trim().toLowerCase(),
        contrasena: password,
        nombreHotel: selectedPlan ? nombreHotel.trim() : null,
        plan: selectedPlan || null,
      },
    });
  };

  const currentPlanMeta = selectedPlan ? PLAN_CONFIG[selectedPlan] : null;

  return (
    <div className="w-full max-w-xl">
      <div className="bg-white rounded-3xl shadow-xl shadow-slate-200/60 overflow-hidden border border-slate-200/80">
        
        {/* ======================================================== */}
        {/* HEADER CONTEXTUAL DEL REGISTRO                           */}
        {/* ======================================================== */}
        <div className="p-8 pb-6 border-b border-slate-100">
          <div className="text-center">
            <div className="inline-flex items-center justify-center p-3 bg-blue-50 text-blue-600 rounded-2xl mb-3 shadow-2xs">
              <Hotel className="w-7 h-7" />
            </div>
            
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight mb-2">
              {selectedPlan ? "Registrar Hotel & Cuenta Admin" : "Crear Cuenta en LuxeStays"}
            </h1>
            
            <p className="text-slate-500 text-sm">
              {selectedPlan 
                ? "Configura tu Tenant hotelero y accede de inmediato al panel de administración" 
                : "Únete a nuestra plataforma para explorar habitaciones y gestionar estancias"}
            </p>
          </div>

          {/* ====================================================== */}
          {/* BADGE VISUAL DEL PLAN SELECCIONADO                    */}
          {/* ====================================================== */}
          {currentPlanMeta ? (
            <div 
              className="mt-6 p-4 rounded-2xl border flex items-center justify-between gap-4 transition-all"
              style={{ 
                backgroundColor: currentPlanMeta.bg, 
                borderColor: currentPlanMeta.border 
              }}
            >
              <div className="flex items-center gap-3">
                <span 
                  className="text-xs font-black tracking-wider uppercase px-3 py-1 rounded-full border shadow-2xs shrink-0"
                  style={{ 
                    color: currentPlanMeta.color === "#D4AF37" ? "#856404" : currentPlanMeta.color,
                    backgroundColor: "#ffffff",
                    borderColor: currentPlanMeta.border
                  }}
                >
                  {selectedPlan === "GOLD" ? "★" : selectedPlan === "SILVER" ? "◆" : "●"} {currentPlanMeta.tag}
                </span>
                <div>
                  <h4 className="text-sm font-bold text-slate-900">{currentPlanMeta.nombre}</h4>
                  <p className="text-xs text-slate-500 line-clamp-1">{currentPlanMeta.subtitulo}</p>
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-xs font-bold text-slate-700 block">{currentPlanMeta.precio}</span>
                <Link
                  href="/#planes"
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 underline"
                >
                  Cambiar
                </Link>
              </div>
            </div>
          ) : (
            /* Selector rápido si no viene parámetro en URL */
            <div className="mt-4 p-3 bg-slate-50 rounded-2xl border border-slate-200/80 flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">¿Eres dueño o administrador de un hotel?</span>
              <div className="flex gap-1.5">
                {(["BRONZE", "SILVER", "GOLD"] as PlanType[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSelectedPlan(p)}
                    className="px-2.5 py-1 rounded-lg font-bold transition-all border text-[11px]"
                    style={{
                      borderColor: PLAN_CONFIG[p].border,
                      backgroundColor: PLAN_CONFIG[p].bg,
                      color: PLAN_CONFIG[p].color === "#D4AF37" ? "#856404" : PLAN_CONFIG[p].color,
                    }}
                  >
                    {PLAN_CONFIG[p].tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ======================================================== */}
        {/* FORMULARIO DE REGISTRO                                   */}
        {/* ======================================================== */}
        <div className="p-8 pt-6">
          
          {errorMsg && (
            <div className="mb-6 p-4 bg-rose-50 text-rose-700 text-sm rounded-2xl border border-rose-200 flex items-center gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 text-rose-600" />
              <p className="font-medium">{errorMsg}</p>
            </div>
          )}

          {successInfo && (
            <div className="mb-6 p-4 bg-emerald-50 text-emerald-800 text-sm rounded-2xl border border-emerald-200 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
              <p className="font-semibold">{successInfo}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            
            {/* Si es registro de Tenant / Hotel, pedimos el nombre de la empresa */}
            {selectedPlan && (
              <div className="p-4 bg-blue-50/50 rounded-2xl border border-blue-100/80 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-700">
                  <Building2 className="w-4 h-4" />
                  <span>Datos del Hotel / Empresa (Tenant)</span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nombre del Hotel o Establecimiento *
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                      <Hotel className="h-4 w-4 text-slate-400" />
                    </div>
                    <input
                      type="text"
                      required
                      value={nombreHotel}
                      onChange={(e) => setNombreHotel(e.target.value)}
                      className="block w-full pl-10 pr-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 bg-white text-slate-900 placeholder:text-slate-400 transition-all text-sm"
                      placeholder="Ej. Hotel Gran Paraíso Boutique"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Datos personales del Usuario / Administrador */}
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {selectedPlan ? "Cuenta de Administrador Principal" : "Datos Personales"}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nombre *
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                      <User className="h-4 w-4 text-slate-400" />
                    </div>
                    <input
                      type="text"
                      required
                      value={nombre}
                      onChange={(e) => setNombre(e.target.value)}
                      className="block w-full pl-10 pr-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 placeholder:text-slate-400 transition-all text-sm"
                      placeholder="Carlos"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Apellidos
                  </label>
                  <input
                    type="text"
                    value={apellidos}
                    onChange={(e) => setApellidos(e.target.value)}
                    className="block w-full px-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 placeholder:text-slate-400 transition-all text-sm"
                    placeholder="Mendoza"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Correo Electrónico *
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Mail className="h-4 w-4 text-slate-400" />
                  </div>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="block w-full pl-10 pr-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 placeholder:text-slate-400 transition-all text-sm"
                    placeholder="admin@tu-hotel.com"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contraseña de Acceso *
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Lock className="h-4 w-4 text-slate-400" />
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="block w-full pl-10 pr-3.5 py-2.5 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 bg-slate-50/60 hover:bg-white focus:bg-white text-slate-900 placeholder:text-slate-400 transition-all text-sm"
                    placeholder="Mínimo 6 caracteres"
                    minLength={6}
                  />
                </div>
              </div>
            </div>

            {/* Botón de Submit */}
            <button
              type="submit"
              disabled={loading || !!successInfo}
              className="w-full flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl shadow-md shadow-blue-500/25 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:shadow-lg hover:-translate-y-0.5 mt-6"
            >
              {loading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <>
                  <span>
                    {selectedPlan 
                      ? `Registrar Hotel con Plan ${currentPlanMeta?.tag}` 
                      : "Crear Cuenta"}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>

        {/* Footer del card */}
        <div className="px-8 py-4 bg-slate-50 border-t border-slate-100 text-center">
          <p className="text-xs text-slate-600">
            ¿Ya tienes una cuenta registrada?{" "}
            <Link href="/login" className="font-bold text-blue-600 hover:text-blue-700 transition-colors">
              Iniciar Sesión
            </Link>
          </p>
        </div>

      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4 py-12">
      <Suspense fallback={
        <div className="w-full max-w-md bg-white p-8 rounded-3xl border border-slate-200 text-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-600">Cargando formulario de registro...</p>
        </div>
      }>
        <RegisterFormContent />
      </Suspense>
    </div>
  );
}
