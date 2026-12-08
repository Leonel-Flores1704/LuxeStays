"use client";

import Link from "next/link";
import { gql, useMutation } from "@apollo/client";
import { useState } from "react";
import type { CSSProperties } from "react";
import { 
  CalendarCheck2, 
  CreditCard, 
  FileText, 
  Check, 
  X, 
  ArrowRight, 
  Sparkles, 
  Clock, 
  Coins, 
  Hotel,
  Loader2,
  AlertCircle
} from "lucide-react";
import { useSessionClaims } from "@/lib/session";

type PlanCode = "BRONZE" | "SILVER" | "GOLD";

const PLAN_LEVELS: Record<PlanCode, number> = {
  BRONZE: 1,
  SILVER: 2,
  GOLD: 3,
};

const PLAN_NAMES: Record<PlanCode, string> = {
  BRONZE: "Bronce",
  SILVER: "Plata",
  GOLD: "Oro",
};

const CAMBIAR_PLAN_HOTEL = gql`
  mutation CambiarPlanHotel($plan: Plan!) {
    cambiarPlanHotel(plan: $plan) {
      token
      usuario {
        id
        nombre
        email
        activo
        rol
        tenantId
        plan
      }
    }
  }
`;

function isPlanCode(plan: string | null | undefined): plan is PlanCode {
  return plan === "BRONZE" || plan === "SILVER" || plan === "GOLD";
}

export default function SaaSCommercialHomePage() {
  const session = useSessionClaims();
  const currentPlan = isPlanCode(session?.plan) ? session.plan : null;
  const isHotelAdmin = session?.rol === "ADMIN" && Boolean(session.tenantId) && currentPlan !== null;
  const [selectedPlan, setSelectedPlan] = useState<PlanCode | null>(null);
  const [planChangeError, setPlanChangeError] = useState<string | null>(null);
  const [cambiarPlanHotel, { loading: changingPlan }] = useMutation(CAMBIAR_PLAN_HOTEL);

  const isCurrentPlan = (plan: PlanCode) => isHotelAdmin && currentPlan === plan;

  const renderPlanAction = (plan: PlanCode, className: string, style?: CSSProperties) => {
    if (!isHotelAdmin || !currentPlan) {
      return (
        <Link href={`/registro?plan=${plan}`} className={className} style={style}>
          Elegir Plan {PLAN_NAMES[plan]}
        </Link>
      );
    }

    const isCurrent = currentPlan === plan;
    const action = PLAN_LEVELS[plan] > PLAN_LEVELS[currentPlan] ? "Mejorar a" : "Bajar a";

    return (
      <button
        type="button"
        className={`${className} disabled:cursor-not-allowed disabled:opacity-60`}
        style={style}
        disabled={isCurrent || changingPlan}
        onClick={() => {
          setPlanChangeError(null);
          setSelectedPlan(plan);
        }}
      >
        {changingPlan && selectedPlan === plan && <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />}
        {isCurrent ? "Plan Actual" : `${action} Plan ${PLAN_NAMES[plan]}`}
      </button>
    );
  };

  const confirmarCambioPlan = async () => {
    if (!selectedPlan) return;
    setPlanChangeError(null);
    try {
      const { data } = await cambiarPlanHotel({ variables: { plan: selectedPlan } });
      const token = data?.cambiarPlanHotel?.token;
      if (!token) throw new Error("El servicio no devolvió el token actualizado.");
      localStorage.setItem("token", token);
      setSelectedPlan(null);
      window.dispatchEvent(new Event("auth-change"));
    } catch (error: unknown) {
      setPlanChangeError(
        error instanceof Error ? error.message : "No se pudo actualizar el plan. Inténtalo de nuevo."
      );
    }
  };

  return (
    <div className="bg-[#f8fafc] text-slate-900 overflow-hidden">
      
      {/* ============================================================ */}
      {/* HERO SECTION                                                  */}
      {/* ============================================================ */}
      <section className="relative pt-12 pb-20 md:pt-20 md:pb-32 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        {/* Glow de fondo decorativo */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[350px] bg-blue-400/10 rounded-full blur-3xl pointer-events-none -z-10" />

        <div className="text-center max-w-4xl mx-auto">
          {/* Badge de introducción */}
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-blue-50 border border-blue-200/80 text-blue-700 text-xs sm:text-sm font-semibold mb-6 shadow-xs animate-fade-in">
            <Sparkles className="w-4 h-4 text-blue-600" />
            <span>Plataforma Cloud B2B Multi-Tenant para Hotelería Moderna</span>
          </div>

          {/* Título Principal */}
          <h1 className="text-4xl sm:text-5xl md:text-6xl font-black text-slate-900 tracking-tight leading-[1.15] mb-6">
            Integra un sistema de reservaciones para tu hotel{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600">
              a tu medida
            </span>
          </h1>

          {/* Subtítulo Persuasivo */}
          <p className="text-lg sm:text-xl text-slate-600 leading-relaxed max-w-3xl mx-auto mb-10">
            Plataforma integral en la nube con motor de reservas en tiempo real, 
            pasarela de pagos integrada y facturación electrónica CFDI 4.0 automática. 
            Elige la edición perfecta para tu hotel y comienza a recibir reservaciones hoy mismo.
          </p>

          {/* Botones de Acción (CTA) */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <a
              href="#planes"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-8 py-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-base shadow-lg shadow-blue-500/25 hover:shadow-xl hover:shadow-blue-500/30 hover:-translate-y-0.5 transition-all"
            >
              <span>Ver Planes y Precios</span>
              <ArrowRight className="w-5 h-5" />
            </a>

            <Link
              href="/habitaciones"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-8 py-4 rounded-2xl bg-white hover:bg-slate-50 text-slate-800 font-bold text-base border border-slate-200 shadow-sm hover:border-slate-300 hover:-translate-y-0.5 transition-all"
            >
              <Hotel className="w-5 h-5 text-blue-600" />
              <span>Probar Demo de Reservas</span>
            </Link>
          </div>

          {/* Métricas / Trust indicators */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-16 pt-10 border-t border-slate-200/80 max-w-4xl mx-auto">
            <div className="p-4 bg-white/70 backdrop-blur-xs rounded-2xl border border-slate-200/60 shadow-xs">
              <div className="text-2xl sm:text-3xl font-black text-blue-600">3 Ediciones</div>
              <div className="text-xs sm:text-sm font-semibold text-slate-500 mt-1">Bronce, Plata y Oro</div>
            </div>
            <div className="p-4 bg-white/70 backdrop-blur-xs rounded-2xl border border-slate-200/60 shadow-xs">
              <div className="text-2xl sm:text-3xl font-black text-blue-600">CFDI 4.0</div>
              <div className="text-xs sm:text-sm font-semibold text-slate-500 mt-1">Facturación SAT Automática</div>
            </div>
            <div className="p-4 bg-white/70 backdrop-blur-xs rounded-2xl border border-slate-200/60 shadow-xs">
              <div className="text-2xl sm:text-3xl font-black text-blue-600">Conekta</div>
              <div className="text-xs sm:text-sm font-semibold text-slate-500 mt-1">Pagos Tarjetas & OXXO</div>
            </div>
            <div className="p-4 bg-white/70 backdrop-blur-xs rounded-2xl border border-slate-200/60 shadow-xs">
              <div className="text-2xl sm:text-3xl font-black text-blue-600">Multi-Tenant</div>
              <div className="text-xs sm:text-sm font-semibold text-slate-500 mt-1">Aislamiento & Seguridad AAA</div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================ */}
      {/* SECCIÓN DE CARACTERÍSTICAS DE LA PLATAFORMA                 */}
      {/* ============================================================ */}
      <section className="py-16 bg-white border-y border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-14">
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-blue-600 mb-2">
              Infraestructura Todo en Uno
            </h2>
            <p className="text-3xl sm:text-4xl font-extrabold text-slate-900">
              Todo lo que tu hotel necesita para operar sin fricción
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="p-8 rounded-3xl bg-slate-50 border border-slate-200/80 hover:border-blue-200 transition-all hover:shadow-md">
              <div className="w-12 h-12 rounded-2xl bg-blue-100 flex items-center justify-center text-blue-600 mb-6">
                <CalendarCheck2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-3">Motor de Reservas en Vivo</h3>
              <p className="text-slate-600 text-sm leading-relaxed">
                Disponibilidad inmediata, hold temporal de habitaciones, cotizador inteligente con 
                temporadas altas/bajas y cupones de descuento automáticos.
              </p>
            </div>

            <div className="p-8 rounded-3xl bg-slate-50 border border-slate-200/80 hover:border-blue-200 transition-all hover:shadow-md">
              <div className="w-12 h-12 rounded-2xl bg-indigo-100 flex items-center justify-center text-indigo-600 mb-6">
                <CreditCard className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-3">Pasarela de Pagos Conekta</h3>
              <p className="text-slate-600 text-sm leading-relaxed">
                Cobros seguros con tarjetas de crédito/débito y efectivo OXXO con conciliación 
                automática, antifraude integrado y confirmaciones en tiempo real.
              </p>
            </div>

            <div className="p-8 rounded-3xl bg-slate-50 border border-slate-200/80 hover:border-blue-200 transition-all hover:shadow-md">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 flex items-center justify-center text-emerald-600 mb-6">
                <FileText className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 mb-3">CFDI 4.0 & Facturación Fiscal</h3>
              <p className="text-slate-600 text-sm leading-relaxed">
                Emisión automatizada con cálculo de IVA e Impuesto sobre Hospedaje (ISH), 
                descarga instantánea de XML timbrado, sellos digitales y representación gráfica.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================ */}
      {/* SECCIÓN DE PLANES SAAS (PRICING CARDS)                      */}
      {/* ============================================================ */}
      <section id="planes" className="py-20 md:py-32 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto scroll-mt-12">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="inline-block px-3.5 py-1 rounded-full bg-slate-200/70 text-slate-700 text-xs font-bold uppercase tracking-wider mb-3">
            Precios y Ediciones SaaS
          </span>
          <h2 className="text-3xl sm:text-5xl font-black text-slate-900 tracking-tight mb-4">
            Planes diseñados para cada etapa de tu hotel
          </h2>
          <p className="text-base sm:text-lg text-slate-600">
            Escala desde una pequeña posada hasta complejos hoteleros con control por tenant, 
            créditos de consumo y seguridad de nivel empresarial.
          </p>
        </div>

        {/* 3 Pricing Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
          
          {/* ========================================================= */}
          {/* 1. PLAN BRONCE                                            */}
          {/* ========================================================= */}
          <div className={`bg-white rounded-3xl p-8 border-2 border-[#CD7F32]/30 shadow-md hover:shadow-xl hover:border-[#CD7F32]/70 transition-all flex flex-col relative ${isCurrentPlan("BRONZE") ? "border-[#CD7F32] ring-4 ring-[#CD7F32]/40 ring-offset-2" : ""}`}>
            {/* Tag Bronceado */}
            <div className="flex justify-between items-center mb-6">
              <span 
                className="text-xs font-black tracking-wider uppercase px-3.5 py-1.5 rounded-full border shadow-2xs"
                style={{ 
                  color: "#995215", 
                  backgroundColor: "#fff7ed", 
                  borderColor: "#fed7aa" 
                }}
              >
                ● Bronceado
              </span>
              {isCurrentPlan("BRONZE") ? (
                <span className="rounded-full bg-orange-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-orange-900">Plan Actual</span>
              ) : (
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Edición Básica</span>
              )}
            </div>

            <h3 className="text-2xl font-black text-slate-900 mb-2">Plan Bronce</h3>
            <p className="text-sm text-slate-500 mb-6 min-h-[40px]">
              Enfocado a posadas, cabañas y hoteles boutique pequeños que inician su digitalización.
            </p>

            <div className="mb-6 p-4 rounded-2xl bg-orange-50/60 border border-orange-100">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl sm:text-4xl font-black text-slate-900">$499</span>
                <span className="text-xs font-bold text-slate-500">MXN / mes</span>
              </div>
              <p className="text-[11px] font-semibold text-orange-900 mt-1">Ideal para operaciones pequeñas</p>
            </div>

            {/* Lista de características */}
            <ul className="space-y-3.5 text-sm text-slate-600 mb-8 flex-1">
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Motor de reservaciones básico en tiempo real</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Límite de hasta <strong className="text-slate-900 font-bold">3 reservaciones activas simultáneas</strong></span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Estadías de <strong className="text-slate-900 font-bold">máximo 7 noches</strong> por reserva</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Gestión básica de habitaciones y tarifas</span>
              </li>
              <li className="flex items-start gap-3 text-slate-400">
                <X className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <span>Sin acceso a Special Functions (Facturación CFDI bloqueada)</span>
              </li>
              <li className="flex items-start gap-3 text-slate-400">
                <X className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <span>Sin reportes avanzados ni analítica de ocupación</span>
              </li>
            </ul>

            {/* CTA Bronce */}
            {renderPlanAction(
              "BRONZE",
              "w-full text-center py-3.5 px-4 rounded-xl font-bold text-sm text-white transition-all shadow-md hover:-translate-y-0.5",
              { backgroundColor: "#CD7F32" }
            )}
          </div>

          {/* ========================================================= */}
          {/* 2. PLAN PLATA (MÁS POPULAR)                               */}
          {/* ========================================================= */}
          <div className={`bg-white rounded-3xl p-8 border-2 border-blue-500 shadow-xl shadow-blue-500/10 hover:shadow-2xl hover:shadow-blue-500/20 transition-all flex flex-col relative lg:-translate-y-2 ${isCurrentPlan("SILVER") ? "ring-4 ring-blue-500/40 ring-offset-2" : ""}`}>
            
            {/* Ribbon "Más Popular" */}
            <div className="absolute -top-4 left-1/2 -translate-x-1/2 bg-blue-600 text-white text-xs font-black uppercase tracking-wider px-4 py-1.5 rounded-full shadow-md flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Más Popular</span>
            </div>

            {/* Tag Plateado */}
            <div className="flex justify-between items-center mb-6 mt-2">
              <span 
                className="text-xs font-black tracking-wider uppercase px-3.5 py-1.5 rounded-full border shadow-2xs"
                style={{ 
                  color: "#475569", 
                  backgroundColor: "#f1f5f9", 
                  borderColor: "#cbd5e1" 
                }}
              >
                ◆ Plateado
              </span>
              {isCurrentPlan("SILVER") ? (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-slate-700">Plan Actual</span>
              ) : (
                <span className="text-xs font-bold text-blue-600 uppercase tracking-wider">Edición Intermedia</span>
              )}
            </div>

            <h3 className="text-2xl font-black text-slate-900 mb-2">Plan Plata</h3>
            <p className="text-sm text-slate-500 mb-6 min-h-[40px]">
              Enfocado a hoteles medianos en crecimiento que necesitan facturación electrónica y reportes.
            </p>

            <div className="mb-6 p-4 rounded-2xl bg-blue-50/70 border border-blue-100">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl sm:text-4xl font-black text-blue-700">$1,299</span>
                <span className="text-xs font-bold text-slate-500">MXN / mes</span>
              </div>
              <p className="text-[11px] font-semibold text-blue-800 mt-1">
                Incluye bolsa mensual de 100 Créditos y 20 Horas de uso
              </p>
            </div>

            {/* Lista de características */}
            <ul className="space-y-3.5 text-sm text-slate-600 mb-8 flex-1">
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span><strong className="text-slate-900 font-bold">Reservaciones y noches ilimitadas</strong> sin tope</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Acceso a <strong className="text-slate-900 font-bold">Special Functions</strong> (Facturación CFDI 4.0 con IVA/ISH)</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Módulo de <strong className="text-slate-900 font-bold">Reportes Avanzados</strong> de ingresos y ocupación</span>
              </li>
              <li className="flex items-start gap-3">
                <Coins className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <span>Consumo sujeto a cartera de <strong className="text-slate-900 font-bold">Créditos</strong> por timbrado/reporte</span>
              </li>
              <li className="flex items-start gap-3">
                <Clock className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                <span>Medición de <strong className="text-slate-900 font-bold">Tiempo</strong> de sesión (`class`, `hours`, `minutes`)</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Soporte estándar vía tickets y notificaciones SOA</span>
              </li>
            </ul>

            {/* CTA Plata */}
            {renderPlanAction(
              "SILVER",
              "w-full text-center py-4 px-4 rounded-xl font-bold text-sm text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/25 hover:shadow-xl hover:-translate-y-0.5"
            )}
          </div>

          {/* ========================================================= */}
          {/* 3. PLAN ORO                                               */}
          {/* ========================================================= */}
          <div className={`bg-white rounded-3xl p-8 border-2 border-[#D4AF37]/50 shadow-md hover:shadow-xl hover:border-[#D4AF37] transition-all flex flex-col relative ${isCurrentPlan("GOLD") ? "border-[#D4AF37] ring-4 ring-[#D4AF37]/45 ring-offset-2" : ""}`}>
            {/* Tag Dorado */}
            <div className="flex justify-between items-center mb-6">
              <span 
                className="text-xs font-black tracking-wider uppercase px-3.5 py-1.5 rounded-full border shadow-2xs"
                style={{ 
                  color: "#856404", 
                  backgroundColor: "#fffdf0", 
                  borderColor: "#fde047" 
                }}
              >
                ★ Dorado
              </span>
              {isCurrentPlan("GOLD") ? (
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-amber-900">Plan Actual</span>
              ) : (
                <span className="text-xs font-bold text-amber-700 uppercase tracking-wider">Edición Completa</span>
              )}
            </div>

            <h3 className="text-2xl font-black text-slate-900 mb-2">Plan Oro</h3>
            <p className="text-sm text-slate-500 mb-6 min-h-[40px]">
              Enfocado a cadenas hoteleras, resorts y administraciones de alta demanda que exigen acceso sin límites.
            </p>

            <div className="mb-6 p-4 rounded-2xl bg-amber-50/70 border border-amber-200">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl sm:text-4xl font-black text-slate-900">$2,799</span>
                <span className="text-xs font-bold text-slate-500">MXN / mes</span>
              </div>
              <p className="text-[11px] font-semibold text-amber-900 mt-1">Acceso ilimitado sin consumo de créditos</p>
            </div>

            {/* Lista de características */}
            <ul className="space-y-3.5 text-sm text-slate-600 mb-8 flex-1">
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span><strong className="text-slate-900 font-bold">Todo lo de Plan Plata de forma ilimitada</strong></span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Acceso <strong className="text-slate-900 font-bold">sin restricciones ni deducción de créditos</strong> a todas las Special Functions</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Timbrado fiscal CFDI 4.0 ilimitado con CSD propio</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Trazabilidad y auditoría inmutable de todas las operaciones</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span>Métricas avanzadas de ingresos y ocupación en tiempo real</span>
              </li>
              <li className="flex items-start gap-3">
                <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <span><strong className="text-slate-900 font-bold">Soporte prioritario 24/7</strong> y SLA empresarial garantizado</span>
              </li>
            </ul>

            {/* CTA Oro */}
            {renderPlanAction(
              "GOLD",
              "w-full text-center py-3.5 px-4 rounded-xl font-bold text-sm text-slate-900 hover:text-white transition-all shadow-md hover:-translate-y-0.5",
              { backgroundColor: "#D4AF37" }
            )}
          </div>

        </div>

        {/* Nota comparativa de Accountability & Multi-tenant */}
        <div className="mt-12 p-6 rounded-2xl bg-slate-100/80 border border-slate-200/80 text-center max-w-4xl mx-auto">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            <strong className="text-slate-900">Control Inteligente por Tenant:</strong> Todas las ediciones 
            están respaldadas por nuestra arquitectura de microservicios con validación de planes mediante tokens JWT seguros y registro inmutable de auditoría (Accountability Logs). Puedes cambiar de plan en cualquier momento desde tu panel de administración.
          </p>
        </div>
      </section>

      {/* ============================================================ */}
      {/* SECCIÓN DEMO EN VIVO                                         */}
      {/* ============================================================ */}
      <section className="py-16 bg-gradient-to-br from-blue-900 via-indigo-950 to-slate-900 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <span className="inline-block px-3 py-1 rounded-full bg-blue-500/20 text-blue-300 text-xs font-bold uppercase tracking-wider mb-4 border border-blue-400/30">
            Experiencia de Huésped
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold mb-4">
            ¿Quieres ver cómo vivirán la experiencia tus huéspedes?
          </h2>
          <p className="text-slate-300 text-base sm:text-lg max-w-2xl mx-auto mb-8">
            Navega por el catálogo de habitaciones, prueba el cotizador con temporadas y cupones, 
            y simula el proceso de pago y timbrado electrónico en vivo.
          </p>
          <Link
            href="/habitaciones"
            className="inline-flex items-center gap-2 px-8 py-4 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-base shadow-xl shadow-blue-600/30 hover:-translate-y-0.5 transition-all"
          >
            <span>Explorar Demo de Habitaciones</span>
            <ArrowRight className="w-5 h-5" />
          </Link>
        </div>
      </section>

      {/* ============================================================ */}
      {/* FOOTER                                                       */}
      {/* ============================================================ */}
      <footer className="bg-slate-900 text-slate-400 py-12 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-600 rounded-xl">
              <Hotel className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-extrabold text-lg text-white">LuxeStays SaaS</span>
              <p className="text-xs text-slate-500">Gestión Hotelera B2B Multi-Tenant SOA</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-sm font-semibold">
            <Link href="/habitaciones" className="hover:text-white transition-colors">
              Demo Hotel
            </Link>
            <a href="#planes" className="hover:text-white transition-colors">
              Planes y Precios
            </a>
            <Link href="/login" className="hover:text-white transition-colors">
              Acceso Clientes
            </Link>
            <Link href="/registro" className="hover:text-white transition-colors">
              Registrar Hotel
            </Link>
          </div>

          <p className="text-xs text-slate-500">
            © 2026 LuxeStays SaaS. Todos los derechos reservados.
          </p>
        </div>
      </footer>

      {selectedPlan && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-change-title"
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-blue-600">Confirmación de plan</p>
                <h2 id="plan-change-title" className="mt-1 text-xl font-black text-slate-900">
                  ¿Cambiar a Plan {PLAN_NAMES[selectedPlan]}?
                </h2>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                disabled={changingPlan}
                onClick={() => setSelectedPlan(null)}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm leading-relaxed text-slate-600">
              Tu plan cambiará de {currentPlan ? PLAN_NAMES[currentPlan] : "actual"} a {PLAN_NAMES[selectedPlan]} y las capacidades del hotel se actualizarán inmediatamente.
            </p>
            {planChangeError && (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{planChangeError}</span>
              </div>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={changingPlan}
                onClick={() => setSelectedPlan(null)}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={changingPlan}
                onClick={confirmarCambioPlan}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {changingPlan && <Loader2 className="h-4 w-4 animate-spin" />}
                {changingPlan ? "Actualizando..." : "Confirmar cambio"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
