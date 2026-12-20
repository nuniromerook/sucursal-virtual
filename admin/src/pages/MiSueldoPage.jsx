// admin/src/pages/MiSueldoPage.jsx
// Portal de autogestión para cada integrante del equipo:
// permite consultar sueldo base, adelantos, carne descontada, saldo en vivo e historial de recibos.
import { useState, useEffect, useCallback, useMemo } from "react";
import {
  RefreshCw,
  ImageDown,
  Copy,
  Share2,
  Calendar,
  KeyRound,
  Check,
  Wallet,
} from "lucide-react";
import { VITE_API_URL } from "../config/api";
import { useAuth } from "../context/AuthContext";
import { useAdmin } from "../context/AdminContext";
import { formatMoney } from "../utils/formatters";
import {
  buildWhatsAppResumen,
  downloadReciboImage,
  shareReciboImage,
  formatShortDate,
  TIPO_MOV_LABEL,
} from "../utils/reciboSueldo";

export default function MiSueldoPage() {
  const { authHeaders, user } = useAuth();
  const { showToast } = useAdmin();

  const [cuenta, setCuenta] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  // Cambio rápido de contraseña propia
  const [passOpen, setPassOpen] = useState(false);
  const [passForm, setPassForm] = useState({ currentPassword: "", newPassword: "" });
  const [isSavingPass, setIsSavingPass] = useState(false);

  const fetchCuentaData = useCallback(async () => {
    const res = await fetch(`${VITE_API_URL}/empleados/me/sueldos`, {
      headers: authHeaders,
    });
    if (!res.ok) throw new Error("No se pudo cargar tu resumen de sueldo.");
    return res.json();
  }, [authHeaders]);

  const loadCuenta = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await fetchCuentaData();
      setCuenta(data);
      setSelectedId((prev) => {
        if (prev && data.periodos?.some((p) => p.id === prev)) return prev;
        return data.periodo_abierto?.id || data.periodos?.[0]?.id || null;
      });
    } catch (err) {
      showToast(err.message || "Error al consultar tu sueldo.", "error");
    } finally {
      setIsLoading(false);
    }
  }, [fetchCuentaData, showToast]);

  useEffect(() => {
    let isMounted = true;
    fetchCuentaData()
      .then((data) => {
        if (!isMounted) return;
        setCuenta(data);
        setSelectedId((prev) => {
          if (prev && data.periodos?.some((p) => p.id === prev)) return prev;
          return data.periodo_abierto?.id || data.periodos?.[0]?.id || null;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [fetchCuentaData]);

  const periodo = useMemo(() => {
    if (!cuenta?.periodos?.length) return null;
    return (
      cuenta.periodos.find((p) => p.id === selectedId) ||
      cuenta.periodo_abierto ||
      cuenta.periodos[0]
    );
  }, [cuenta, selectedId]);

  const handleCopy = async () => {
    if (!cuenta?.empleado || !periodo) return;
    try {
      await navigator.clipboard.writeText(
        buildWhatsAppResumen(cuenta.empleado, periodo),
      );
      showToast("Resumen copiado.");
    } catch {
      showToast("No se pudo copiar.", "error");
    }
  };

  const handleDownload = async (format) => {
    if (!cuenta?.empleado || !periodo) return;
    try {
      await downloadReciboImage(cuenta.empleado, periodo, format);
      showToast(`Comprobante descargado en ${format.toUpperCase()}.`);
    } catch {
      showToast("No se pudo generar el comprobante.", "error");
    }
  };

  const handleShare = async () => {
    if (!cuenta?.empleado || !periodo) return;
    try {
      const ok = await shareReciboImage(cuenta.empleado, periodo);
      if (!ok) {
        await downloadReciboImage(cuenta.empleado, periodo, "jpg");
        showToast("Comprobante JPG descargado.");
      }
    } catch {
      // Cancelado por usuario
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (passForm.newPassword.trim().length < 4) {
      showToast("Usá al menos 4 caracteres para la contraseña nueva.", "error");
      return;
    }
    setIsSavingPass(true);
    try {
      const res = await fetch(`${VITE_API_URL}/empleados/cambiar-password`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(passForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo cambiar la contraseña.");
      showToast("Contraseña actualizada.");
      setPassForm({ currentPassword: "", newPassword: "" });
      setPassOpen(false);
    } catch (err) {
      showToast(err.message || "Error al actualizar contraseña.", "error");
    } finally {
      setIsSavingPass(false);
    }
  };

  const emp = cuenta?.empleado || user;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
              Mi Sueldo y Adelantos
            </h1>
            {emp?.apodo && (
              <span className="px-2 py-0.5 rounded-md bg-[#002244] text-white text-[10px] font-black uppercase">
                {emp.apodo}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Consultá en vivo tus adelantos, carne descontada y saldo a cobrar sin esperar el cierre.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPassOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Mi contraseña</span>
          </button>
          <button
            type="button"
            onClick={loadCuenta}
            disabled={isLoading}
            className="p-2 border border-slate-200 bg-white rounded-xl hover:bg-slate-50 text-slate-600 cursor-pointer"
            title="Actualizar"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {passOpen && (
        <form
          onSubmit={handleChangePassword}
          className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs"
        >
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Contraseña actual
            </label>
            <input
              type="password"
              required
              value={passForm.currentPassword}
              onChange={(e) =>
                setPassForm({ ...passForm, currentPassword: e.target.value })
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Contraseña nueva
            </label>
            <input
              type="password"
              required
              value={passForm.newPassword}
              onChange={(e) =>
                setPassForm({ ...passForm, newPassword: e.target.value })
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
            />
          </div>
          <button
            type="submit"
            disabled={isSavingPass}
            className="px-4 py-2 rounded-xl bg-[#002244] hover:bg-[#1e3b6c] text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            <span>{isSavingPass ? "Guardando..." : "Cambiar contraseña"}</span>
          </button>
        </form>
      )}

      {isLoading && !cuenta ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">
          Cargando tu historial...
        </div>
      ) : !periodo ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
          <Wallet className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">
            Todavía no hay períodos cargados en tu cuenta
          </div>
          <p className="text-xs text-slate-500">
            Cuando administración abra tu período actual vas a ver acá tu sueldo base, adelantos y saldo en tiempo real.
          </p>
        </div>
      ) : (
        <>
          {/* Selector de períodos */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(cuenta?.periodos || []).map((p) => {
              const active = p.id === periodo.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedId(p.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#002244] text-white border-[#002244]"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <span>{p.titulo_periodo}</span>
                  <span
                    className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded ${
                      p.estado === "liquidado"
                        ? active
                          ? "bg-emerald-500/20 text-emerald-200"
                          : "bg-emerald-50 text-emerald-700"
                        : active
                          ? "bg-amber-400/20 text-amber-200"
                          : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {p.estado === "liquidado" ? "Liquidado" : "En curso"}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Resumen KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs">
              <div className="text-[11px] font-bold text-slate-500">Sueldo base</div>
              <div className="text-xl font-black text-slate-900 tabular-nums mt-1">
                {formatMoney(periodo.sueldo_base_congelado)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs">
              <div className="text-[11px] font-bold text-rose-700">Adelantos</div>
              <div className="text-xl font-black text-[#c53030] tabular-nums mt-1">
                - {formatMoney(periodo.total_adelantos)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs">
              <div className="text-[11px] font-bold text-amber-800">
                Carne descontada
              </div>
              <div className="text-xl font-black text-amber-900 tabular-nums mt-1">
                - {formatMoney(periodo.total_descuentos_carne)}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#002244] text-white shadow-native">
              <div className="text-[11px] font-bold text-slate-300">
                {periodo.estado === "liquidado" ? "Saldo liquidado" : "Saldo a cobrar"}
              </div>
              <div className="text-2xl font-black text-amber-300 tabular-nums mt-1">
                {formatMoney(periodo.saldo_neto)}
              </div>
            </div>
          </div>

          {/* Tabla de movimientos */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-native overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-slate-800 inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#002244]" />
                <span>Detalle de movimientos — {periodo.titulo_periodo}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDownload("webp")}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImageDown className="w-3.5 h-3.5 text-[#002244]" />
                  <span>Recibo WebP</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload("jpg")}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImageDown className="w-3.5 h-3.5" />
                  <span>JPG A4</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Copiar</span>
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#002244]" />
                  <span>Compartir</span>
                </button>
              </div>
            </div>

            {periodo.movimientos.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No tenés adelantos ni descuentos cargados en este período.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-[11px] uppercase">
                      <th className="py-2.5 px-4 text-left">Fecha</th>
                      <th className="py-2.5 px-3 text-left">Concepto</th>
                      <th className="py-2.5 px-3 text-left">Modo / Origen</th>
                      <th className="py-2.5 px-4 text-right">Monto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {periodo.movimientos.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                          {formatShortDate(m.fecha)}
                        </td>
                        <td className="py-3 px-3 text-slate-800">
                          <span className="font-bold">
                            {TIPO_MOV_LABEL[m.tipo] || m.tipo}
                          </span>
                          {m.producto_nombre && (
                            <span className="text-slate-600">
                              {" "}
                              · {m.producto_nombre}
                              {m.cantidad_kg ? ` (${m.cantidad_kg} kg)` : ""}
                            </span>
                          )}
                          {m.observacion && (
                            <span className="text-slate-500"> · {m.observacion}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                            {m.origen_fondo}
                          </span>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-extrabold whitespace-nowrap ${
                            m.tipo === "bono" ? "text-emerald-700" : "text-slate-900"
                          }`}
                        >
                          {m.tipo === "bono" ? "+ " : ""}
                          {formatMoney(m.monto)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
