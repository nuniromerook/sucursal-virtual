// src/components/home/BranchesSection.jsx
import React, { useState, useEffect, useCallback } from "react";
import {
  ArrowRight,
  MessageCircle,
  MapPin,
  Clock,
  RefreshCw,
} from "lucide-react";
import { useLocation, CASA_CENTRAL_BRANCH } from "@/context/LocationContext";
import { getBranchOpenStatus } from "@/utils/horarios";
import { API_URL } from "@/config/api";
import { getSocket } from "@/utils/socket";

const InstagramIcon = ({ className = "size-4" }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
    <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
  </svg>
);

const FacebookIcon = ({ className = "size-4" }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
  </svg>
);

const TikTokIcon = ({ className = "size-4" }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
  </svg>
);

const BranchColumn = ({
  zona,
  nombre,
  openStatus,
  descripcion,
  direccion,
  horarioTexto,
  whatsappHref,
  whatsappLabel,
  mapsHref,
  badgeExtra,
}) => (
  <div className="flex flex-col justify-between gap-4 h-full">
    <div className="space-y-3">
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-extrabold text-[#003366] uppercase tracking-wider">
            {zona}
          </span>
          {badgeExtra && (
            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
              {badgeExtra}
            </span>
          )}
        </div>

        <div className="flex flex-col text-xl font-black text-slate-900 pt-1.5 pb-1 gap-1.5">
          <h3>{nombre}</h3>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold w-fit ${
              openStatus.isOpen
                ? "bg-emerald-100 text-emerald-800"
                : "bg-amber-100 text-amber-900"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                openStatus.isOpen ? "bg-emerald-600" : "bg-amber-600"
              }`}
            />
            <span>{openStatus.badgeText}</span>
          </span>
        </div>

        <p className="text-xs text-slate-500 leading-relaxed mt-1">
          {descripcion}
        </p>
      </div>

      <div className="space-y-2 text-xs text-slate-600 pt-1">
        <p className="flex items-start gap-2 font-medium">
          <MapPin className="size-4 text-[#003366] shrink-0 mt-0.5" />
          <span>{direccion}</span>
        </p>
        <p className="flex items-start gap-2 font-medium">
          <Clock className="size-4 text-[#003366] shrink-0 mt-0.5" />
          <span>{horarioTexto}</span>
        </p>
      </div>
    </div>

    <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
      <a
        href={whatsappHref}
        target="_blank"
        rel="noreferrer"
        className="px-3.5 py-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-emerald-100 transition-colors"
      >
        <MessageCircle className="size-4 shrink-0" />
        <span>{whatsappLabel}</span>
        <ArrowRight className="size-3.5 shrink-0" />
      </a>
      <a
        href={mapsHref}
        target="_blank"
        rel="noreferrer"
        className="px-3.5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors"
      >
        Cómo llegar
      </a>
    </div>
  </div>
);

export const BranchesSection = () => {
  const { selectedBranch } = useLocation();
  const branch = selectedBranch || CASA_CENTRAL_BRANCH;

  const [footerConfig, setFooterConfig] = useState(null);
  const [isLoadingFooter, setIsLoadingFooter] = useState(true);
  const [footerError, setFooterError] = useState(false);
  const [clockTick, setClockTick] = useState(0);

  // Actualizar estados abierto/cerrado cada minuto en vivo
  useEffect(() => {
    const id = setInterval(() => setClockTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  const fetchFooterConfig = useCallback(async () => {
    const res = await fetch(`${API_URL}/configuracion/footer`);
    if (!res.ok) throw new Error("No se pudo cargar la info de sucursales.");
    const data = await res.json();
    if (!data?.valor || typeof data.valor !== "object") {
      throw new Error("Respuesta inválida.");
    }
    return data.valor;
  }, []);

  const loadFooterConfig = useCallback(async () => {
    setIsLoadingFooter(true);
    setFooterError(false);
    try {
      const valor = await fetchFooterConfig();
      setFooterConfig(valor);
    } catch {
      setFooterError(true);
    } finally {
      setIsLoadingFooter(false);
    }
  }, [fetchFooterConfig]);

  useEffect(() => {
    let isMounted = true;
    fetchFooterConfig()
      .then((valor) => {
        if (isMounted) {
          setFooterConfig(valor);
          setFooterError(false);
        }
      })
      .catch(() => {
        if (isMounted) setFooterError(true);
      })
      .finally(() => {
        if (isMounted) setIsLoadingFooter(false);
      });

    const socket = getSocket();
    const handleContenido = (payload) => {
      if (
        payload?.clave === "sucursales_fisicas_redes" &&
        payload?.valor &&
        typeof payload.valor === "object"
      ) {
        setFooterConfig(payload.valor);
        setFooterError(false);
        setIsLoadingFooter(false);
      }
    };
    socket.on("contenido_actualizado", handleContenido);
    return () => {
      isMounted = false;
      socket.off("contenido_actualizado", handleContenido);
    };
  }, [fetchFooterConfig]);

  void clockTick;
  const openStatusGuillon = getBranchOpenStatus(branch);
  const moreno = footerConfig?.sucursal_moreno || null;
  const openStatusMoreno = moreno ? getBranchOpenStatus(moreno) : null;
  const redes = footerConfig?.redes || null;

  const guillonPhoneClean = String(branch.telefono || "1135534033").replace(
    /\D/g,
    "",
  );
  const guillonWa = guillonPhoneClean.startsWith("54")
    ? guillonPhoneClean
    : `549${guillonPhoneClean}`;

  const socialItems = redes
    ? [
        {
          id: "instagram",
          label: "Instagram",
          href: redes.instagram,
          icon: InstagramIcon,
        },
        {
          id: "facebook",
          label: "Facebook",
          href: redes.facebook,
          icon: FacebookIcon,
        },
        {
          id: "tiktok",
          label: "TikTok",
          href: redes.tiktok,
          icon: TikTokIcon,
        },
      ].filter((s) => Boolean(s.href))
    : [];

  return (
    <footer
      aria-label="Sucursales y redes de Abastecedora Valette"
      className="bg-white border border-slate-200/90 rounded-3xl shadow-native p-5 sm:p-6 mb-8"
    >
      {/* Dos bloques verticales en mobile, lado a lado en desktop */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
        {/* Bloque 1: Luis Guillón (Sucursal Virtual + Física) */}
        <BranchColumn
          zona="Sucursal Central · Zona Sur"
          nombre="Luis Guillón"
          openStatus={openStatusGuillon}
          descripcion="Sucursal física abierta al público, retiro express sin fila y envíos a domicilio en el día."
          direccion={
            branch.direccion ||
            "Av. Luciano Valette 1696, Luis Guillon, Provincia de Buenos Aires"
          }
          horarioTexto={
            branch.horario_atencion ||
            branch.horario ||
            "Lunes a Sábados de 07:00 a 15:00hs y Domingos de 08:00 a 13:00hs"
          }
          whatsappHref={`https://wa.me/${guillonWa}`}
          whatsappLabel="WhatsApp Mostrador"
          mapsHref="https://maps.google.com/?q=Av.+Luciano+Valette+1696,+Luis+Guillon,+Provincia+de+Buenos+Aires"
          badgeExtra="Tienda Online + Envíos"
        />

        {/* Bloque 2: Moreno (Sucursal Física + Pedidos por WhatsApp sin fila) */}
        <div className="pt-6 border-t border-slate-100 md:pt-0 md:border-t-0 md:border-l md:pl-8">
          {isLoadingFooter && !moreno ? (
            <div className="space-y-3 animate-pulse" aria-busy="true">
              <div className="h-3 w-40 bg-slate-100 rounded" />
              <div className="h-6 w-28 bg-slate-200 rounded" />
              <div className="h-6 w-48 bg-slate-100 rounded-lg" />
              <div className="h-10 w-full bg-slate-100 rounded-xl" />
              <div className="flex gap-2 pt-2">
                <div className="h-9 w-40 bg-slate-100 rounded-xl" />
                <div className="h-9 w-28 bg-slate-100 rounded-xl" />
              </div>
            </div>
          ) : footerError && !moreno ? (
            <div className="h-full flex flex-col items-start justify-center gap-2.5 text-xs text-slate-500 py-4">
              <p className="font-bold text-slate-700">
                No pudimos cargar los horarios de la sucursal Moreno.
              </p>
              <button
                type="button"
                onClick={loadFooterConfig}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw className="size-3.5" />
                <span>Reintentar</span>
              </button>
            </div>
          ) : moreno && openStatusMoreno ? (
            <BranchColumn
              zona={moreno.zona || "Sucursal Física · Zona Oeste"}
              nombre={moreno.nombre || "Moreno"}
              openStatus={openStatusMoreno}
              descripcion={moreno.descripcion}
              direccion={moreno.direccion}
              horarioTexto={moreno.horario_atencion}
              whatsappHref={`https://wa.me/${moreno.telefono_whatsapp || "5491130531313"}`}
              whatsappLabel="Pedir por WhatsApp"
              mapsHref={
                moreno.maps_url ||
                "https://maps.google.com/?q=Av.+del+Libertador+3910,+Moreno,+Provincia+de+Buenos+Aires"
              }
              badgeExtra="Solo retiro · Sin envíos"
            />
          ) : null}
        </div>
      </div>

      {/* Barra inferior integral: Marca + Redes Sociales */}
      <div className="mt-6 pt-5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-black text-slate-900 tracking-tight">
            Abastecedora Valette
          </p>
          <p className="text-xs text-slate-500">
            Seguinos para enterarte de ingresos, promos y novedades de las sucursales.
          </p>
        </div>

        {socialItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {socialItems.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Seguinos en ${item.label}`}
                  className="px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-[#003366] text-slate-700 hover:text-white border border-slate-200/90 hover:border-[#003366] text-xs font-bold inline-flex items-center gap-2 transition-colors shadow-2xs"
                >
                  <Icon className="size-4 shrink-0" />
                  <span>{item.label}</span>
                </a>
              );
            })}
          </div>
        )}
      </div>
    </footer>
  );
};
