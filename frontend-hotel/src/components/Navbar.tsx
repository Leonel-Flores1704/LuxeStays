"use client";

import Link from "next/link";
import { gql, useQuery } from "@apollo/client";
import { LogOut, User, BedDouble, Sparkles, CalendarCheck2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { NotificationsDropdown } from "@/components/NotificationsDropdown";
import { useActiveHotelId, useSessionClaims } from "@/lib/session";
import { clearSavedNotifications, notificationScope } from "@/lib/notification-cache";

const GET_ADMIN_HOTEL = gql`
  query ObtenerMiHotelNavbar {
    obtenerMiHotel {
      id
      nombre
      plan
    }
  }
`;

const GET_PUBLIC_HOTEL = gql`
  query ObtenerHotelPublicoNavbar($hotelId: Int!) {
    obtenerHotelPublico(hotelId: $hotelId) {
      id
      nombre
      plan
    }
  }
`;

export function Navbar() {
  const router = useRouter();
  const session = useSessionClaims();
  const token = Boolean(session);
  const userRole = session?.rol ?? null;
  const userPlan = session?.plan ?? null;
  const inboxScope = notificationScope(session);
  const selectedHotelId = useActiveHotelId();
  const activeHotelId = userRole === "ADMIN"
    ? Number(session?.tenantId) || null
    : selectedHotelId;

  const handleLogout = () => {
    if (inboxScope) clearSavedNotifications(inboxScope);
    localStorage.removeItem("token");
    window.dispatchEvent(new Event("auth-change"));
    router.push("/");
  };

  const { data: adminHotelData } = useQuery(GET_ADMIN_HOTEL, {
    skip: !token || userRole !== "ADMIN",
  });
  const { data: publicHotelData } = useQuery(GET_PUBLIC_HOTEL, {
    variables: { hotelId: activeHotelId ?? 0 },
    skip: !activeHotelId || userRole === "ADMIN",
  });

  const activeHotel = userRole === "ADMIN"
    ? adminHotelData?.obtenerMiHotel
    : publicHotelData?.obtenerHotelPublico;
  const activePlan = activeHotel?.plan || userPlan;
  const hotelHref = activeHotelId ? `/habitaciones?hotelId=${activeHotelId}` : "/habitaciones";
  const reservationsHref = activeHotelId ? `/reservaciones?hotelId=${activeHotelId}` : "/reservaciones";

  const getPlanBadge = (plan: string) => {
    if (plan === "GOLD") {
      return (
        <span className="text-xs font-black tracking-wide uppercase px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
          • PLAN ORO
        </span>
      );
    }
    if (plan === "SILVER") {
      return (
        <span className="text-xs font-black tracking-wide uppercase px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-300">
          • PLAN PLATA
        </span>
      );
    }
    if (plan === "BRONZE") {
      return (
        <span className="text-xs font-black tracking-wide uppercase px-2.5 py-1 rounded-full bg-orange-100 text-orange-900 border border-orange-300">
          • PLAN BRONCE
        </span>
      );
    }
    return null;
  };

  return (
    <nav className="sticky top-0 z-50 w-full backdrop-blur-md bg-white/90 border-b border-slate-200/80 shadow-xs transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          {/* Logo */}
          <div className="flex-shrink-0 flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5 group">
              <div className="p-2 bg-blue-600 rounded-xl group-hover:bg-blue-700 shadow-sm shadow-blue-500/20 transition-all">
                <BedDouble className="w-5 h-5 text-white" />
              </div>
              <div className="flex flex-col">
                <span className="font-extrabold text-xl tracking-tight text-slate-900 leading-none">
                  Luxe<span className="text-blue-600">Stays</span>
                </span>
                <span className="text-[10px] font-bold text-slate-400 tracking-wider uppercase">SaaS Hotelero</span>
              </div>
            </Link>
          </div>

          {/* Navigation Links */}
          <div className="flex items-center gap-2 sm:gap-3">
            {token ? (
              <>
                {userRole === 'ADMIN' && (
                  <>
                    <span className="hidden lg:inline text-sm font-bold text-slate-700 max-w-36 truncate">
                      {activeHotel?.nombre || "Hotel"}
                    </span>
                    <Link href="/#planes" title="Ver planes SaaS" className="shrink-0">
                      {activePlan && getPlanBadge(activePlan)}
                    </Link>
                    <div className="flex gap-1.5 items-center">
                    <Link
                      href="/admin/reservaciones"
                      className="text-xs font-bold text-amber-700 hover:text-amber-800 transition-colors bg-amber-50 hover:bg-amber-100/80 border border-amber-200/70 px-2.5 py-1.5 rounded-full flex items-center gap-1"
                      title="Administración de Reservaciones"
                    >
                      <CalendarCheck2 className="w-3.5 h-3.5 text-amber-600" />
                      <span>Reservaciones</span>
                    </Link>
                    <Link
                      href="/admin/habitaciones"
                      className="text-xs font-bold text-indigo-700 hover:text-indigo-800 transition-colors bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-200/60 px-2.5 py-1.5 rounded-full"
                    >
                      Habitaciones
                    </Link>
                    <Link
                      href="/admin/usuarios"
                      className="text-xs font-bold text-indigo-700 hover:text-indigo-800 transition-colors bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-200/60 px-2.5 py-1.5 rounded-full"
                    >
                      Usuarios
                    </Link>
                    <Link
                      href="/admin/dashboard"
                      className="text-xs font-bold text-blue-700 hover:text-blue-800 transition-colors bg-blue-50 hover:bg-blue-100/80 border border-blue-200/60 px-2.5 py-1.5 rounded-full"
                    >
                      Dashboard
                    </Link>
                  </div>
                    <Link
                      href="/#planes"
                      className="hidden lg:inline-flex text-xs font-semibold text-slate-600 hover:text-blue-600 px-2 py-2"
                    >
                      Planes SaaS
                    </Link>
                    <Link
                      href={hotelHref}
                      className="hidden lg:inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-blue-600"
                    >
                      Ver sitio público ↗
                    </Link>
                  </>
                )}

                {userRole !== 'ADMIN' && (
                  <>
                    <span className="hidden sm:inline text-sm font-bold text-slate-700 max-w-36 truncate">
                      {activeHotel?.nombre || ""}
                    </span>
                    <Link
                      href={hotelHref}
                      className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 hover:text-blue-600 hover:bg-blue-50/70 px-3 py-2 rounded-xl transition-all"
                    >
                      <Sparkles className="w-4 h-4 text-blue-600" />
                      <span>Explorar Habitaciones</span>
                    </Link>
                    <Link
                      href={reservationsHref}
                      className="text-xs sm:text-sm font-semibold text-slate-600 hover:text-blue-600 hover:bg-slate-100/70 px-3 py-2 rounded-xl transition-colors"
                    >
                      Mis Reservas
                    </Link>
                  </>
                )}

                {inboxScope && <NotificationsDropdown key={inboxScope} scope={inboxScope} isAdmin={userRole === "ADMIN"} />}

                <button
                  onClick={handleLogout}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100/80 border border-rose-200/60 rounded-full transition-all cursor-pointer"
                  title="Cerrar sesión"
                >
                  <LogOut className="w-4 h-4" />
                  <span className="hidden sm:inline">Salir</span>
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/habitaciones"
                  className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 hover:text-blue-600 px-3 py-2"
                >
                  <Sparkles className="w-4 h-4 text-blue-600" />
                  Explorar Habitaciones
                </Link>
                <Link
                  href="/#planes"
                  className="hidden md:inline-flex text-xs sm:text-sm font-semibold text-slate-600 hover:text-blue-600 hover:bg-slate-100/70 px-3 py-2 rounded-xl transition-colors"
                >
                  Planes SaaS
                </Link>
                <Link
                  href="/login"
                  className="text-xs sm:text-sm font-semibold text-slate-600 hover:text-blue-600 hover:bg-slate-100/70 px-3 py-2 rounded-xl transition-colors"
                >
                  Iniciar Sesión
                </Link>
                <Link
                  href="/registro"
                  className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full shadow-sm shadow-blue-500/25 hover:shadow-md hover:-translate-y-0.5 transition-all"
                >
                  <User className="w-4 h-4" />
                  <span>Registrarse</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
