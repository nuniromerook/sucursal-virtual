// admin/src/components/equipo/SueldoModal.jsx
import { useState, useEffect, useCallback, useMemo } from "react";
import {
  X,
  Plus,
  Trash2,
  CheckCircle2,
  RotateCcw,
  Copy,
  ImageDown,
  Share2,
  Printer,
  Wallet,
  Beef,
  Gift,
  Calendar,
  FilePlus2,
  Edit3,
  Check,
} from "lucide-react";
import { VITE_API_URL } from "../../config/api";
import { useAuth } from "../../context/AuthContext";
import { useAdmin } from "../../context/AdminContext";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { formatMoney } from "../../utils/formatters";
import {
  buildWhatsAppResumen,
  downloadReciboImage,
  shareReciboImage,
  formatShortDate,
  TIPO_MOV_LABEL,
} from "../../utils/reciboSueldo";

const ORIGEN_SUGGESTIONS = [
  "Efectivo Caja",
  "MP Gonza",
  "MP Local",
  "Transferencia",
  "Efectivo Administración",
];

const todayISO = () => new Date().toISOString().slice(0, 10);

const EMPTY_MOV = {
  fecha: todayISO(),
  tipo: "adelanto_dinero",
  monto: "",
  origen_fondo: "Efectivo Caja",
  afecta_caja: true,
  catalogo_id: "",
  producto_nombre: "",
  cantidad_kg: "",
  observacion: "",
};

export default function SueldoModal({ empleado, open, onClose, onUpdated }) {
  const { authHeaders } = useAuth();
  const { showToast } = useAdmin();
  const { handleBackdropClick, modalRef, dragHandleProps } = useModalBehavior(
    open,
    onClose,
  );

  const [cuenta, setCuenta] = useState(null);
  const [selectedPeriodoId, setSelectedPeriodoId] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [catalogo, setCatalogo] = useState([]);

  // Nuevo movimiento
  const [movForm, setMovForm] = useState(EMPTY_MOV);
  const [isSavingMov, setIsSavingMov] = useState(false);

  // Nuevo período
  const [newPeriodoOpen, setNewPeriodoOpen] = useState(false);
  const [newPeriodoForm, setNewPeriodoForm] = useState({
    titulo_periodo: "",
    sueldo_base_congelado: "",
    fecha_inicio: todayISO(),
  });

  // Editar sueldo base del período en curso
  const [editingBase, setEditingBase] = useState(false);
  const [baseDraft, setBaseDraft] = useState("");

  // Liquidación
  const [liquidarOpen, setLiquidarOpen] = useState(false);
  const [liquidarMedio, setLiquidarMedio] = useState("Efectivo Caja");
  const [liquidarEnCaja, setLiquidarEnCaja] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);

  const empleadoId = empleado?.id;

  const fetchCuentaData = useCallback(async () => {
    if (!empleadoId) return null;
    const res = await fetch(`${VITE_API_URL}/empleados/${empleadoId}/sueldos`, {
      headers: authHeaders,
    });
    if (!res.ok) throw new Error("No se pudo cargar la cuenta del empleado.");
    return res.json();
  }, [empleadoId, authHeaders]);

  const loadCuenta = useCallback(async () => {
    if (!empleadoId) return;
    setIsLoading(true);
    try {
      const data = await fetchCuentaData();
      if (!data) return;
      setCuenta(data);
      setSelectedPeriodoId((prev) => {
        if (prev && data.periodos?.some((p) => p.id === prev)) return prev;
        return data.periodo_abierto?.id || data.periodos?.[0]?.id || null;
      });
    } catch (err) {
      showToast(err.message || "Error al cargar sueldos.", "error");
    } finally {
      setIsLoading(false);
    }
  }, [empleadoId, fetchCuentaData, showToast]);

  useEffect(() => {
    if (!open || !empleadoId) return;
    let isMounted = true;
    fetchCuentaData()
      .then((data) => {
        if (!isMounted || !data) return;
        setCuenta(data);
        setSelectedPeriodoId(
          data.periodo_abierto?.id || data.periodos?.[0]?.id || null,
        );
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [open, empleadoId, fetchCuentaData]);

  // Cargar catálogo para descuentos de carne (una sola vez al abrir)
  useEffect(() => {
    if (!open || catalogo.length > 0) return;
    fetch(`${VITE_API_URL}/catalogo?activo=true`, { headers: authHeaders })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (Array.isArray(rows)) setCatalogo(rows);
      })
      .catch(() => {});
  }, [open, catalogo.length, authHeaders]);

  const periodoActivo = useMemo(() => {
    if (!cuenta?.periodos?.length) return null;
    return (
      cuenta.periodos.find((p) => p.id === selectedPeriodoId) ||
      cuenta.periodo_abierto ||
      cuenta.periodos[0]
    );
  }, [cuenta, selectedPeriodoId]);

  if (!open || !empleado) return null;

  const isAbierto = periodoActivo?.estado === "abierto";

  const handleOpenNewPeriodo = () => {
    setNewPeriodoForm({
      titulo_periodo: "",
      sueldo_base_congelado: String(cuenta?.empleado?.sueldo_base || empleado.sueldo_base || ""),
      fecha_inicio: todayISO(),
    });
    setNewPeriodoOpen(true);
  };

  const handleCreatePeriodo = async (e) => {
    e.preventDefault();
    setIsProcessing(true);
    try {
      const res = await fetch(
        `${VITE_API_URL}/empleados/${empleado.id}/sueldos/periodos`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify(newPeriodoForm),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo abrir el período.");
      showToast("Período abierto.");
      setNewPeriodoOpen(false);
      await loadCuenta();
      setSelectedPeriodoId(data.id);
      onUpdated?.();
    } catch (err) {
      showToast(err.message || "Error al abrir período.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveBase = async () => {
    if (!periodoActivo) return;
    setIsProcessing(true);
    try {
      const res = await fetch(
        `${VITE_API_URL}/sueldos/periodos/${periodoActivo.id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ sueldo_base_congelado: Number(baseDraft) || 0 }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo actualizar el sueldo.");
      setEditingBase(false);
      showToast("Sueldo base del período actualizado.");
      await loadCuenta();
      onUpdated?.();
    } catch (err) {
      showToast(err.message || "Error al actualizar sueldo.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSelectProductoCarne = (catId) => {
    const prod = catalogo.find((c) => String(c.id) === String(catId));
    if (!prod) {
      setMovForm((f) => ({ ...f, catalogo_id: "", producto_nombre: "" }));
      return;
    }
    const precioRef = Number(prod.precio_mostrador || prod.precio || 0);
    const kg = Number(movForm.cantidad_kg) || 0;
    const montoCalc = kg > 0 && precioRef > 0 ? Math.round(kg * precioRef) : "";
    setMovForm((f) => ({
      ...f,
      catalogo_id: String(prod.id),
      producto_nombre: prod.nombre_producto,
      monto: montoCalc !== "" ? String(montoCalc) : f.monto,
    }));
  };

  const handleChangeKgCarne = (val) => {
    const prod = catalogo.find((c) => String(c.id) === String(movForm.catalogo_id));
    const precioRef = Number(prod?.precio_mostrador || prod?.precio || 0);
    const kg = Number(val) || 0;
    setMovForm((f) => ({
      ...f,
      cantidad_kg: val,
      monto:
        prod && kg > 0 && precioRef > 0
          ? String(Math.round(kg * precioRef))
          : f.monto,
    }));
  };

  const handleAddMovimiento = async (e) => {
    e.preventDefault();
    if (!periodoActivo) return;
    if (!Number(movForm.monto) || Number(movForm.monto) <= 0) {
      showToast("Ingresá un monto mayor a 0.", "error");
      return;
    }

    setIsSavingMov(true);
    try {
      const payload = {
        fecha: movForm.fecha || todayISO(),
        tipo: movForm.tipo,
        monto: Number(movForm.monto),
        origen_fondo:
          movForm.tipo === "descuento_carne"
            ? "Consumo Carne"
            : movForm.origen_fondo.trim() || "Efectivo Caja",
        afecta_caja:
          movForm.tipo === "adelanto_dinero" &&
          Boolean(movForm.afecta_caja) &&
          movForm.origen_fondo.toLowerCase().includes("efectivo"),
        catalogo_id: movForm.tipo === "descuento_carne" && movForm.catalogo_id
          ? Number(movForm.catalogo_id)
          : null,
        producto_nombre:
          movForm.tipo === "descuento_carne" ? movForm.producto_nombre : "",
        cantidad_kg:
          movForm.tipo === "descuento_carne" && movForm.cantidad_kg
            ? Number(movForm.cantidad_kg)
            : null,
        observacion: movForm.observacion.trim(),
      };

      const res = await fetch(
        `${VITE_API_URL}/sueldos/periodos/${periodoActivo.id}/movimientos`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo registrar el movimiento.");

      let msg = "Movimiento registrado.";
      if (data.caja_vinculada) msg = "Adelanto registrado y descontado de caja abierta.";
      else if (payload.afecta_caja) {
        msg = "Adelanto registrado (sin caja abierta para descontar en este momento).";
      } else if (data.stock_descontado) {
        msg = "Descuento de carne registrado y stock actualizado en vivo.";
      }

      showToast(msg);
      setMovForm({
        ...EMPTY_MOV,
        fecha: movForm.fecha || todayISO(),
        tipo: movForm.tipo,
        origen_fondo: movForm.origen_fondo,
        afecta_caja: movForm.afecta_caja,
      });
      await loadCuenta();
      onUpdated?.();
    } catch (err) {
      showToast(err.message || "Error al guardar movimiento.", "error");
    } finally {
      setIsSavingMov(false);
    }
  };

  const handleDeleteMov = async (mov) => {
    if (!window.confirm("Eliminar este movimiento del recibo?")) return;
    try {
      const res = await fetch(`${VITE_API_URL}/sueldos/movimientos/${mov.id}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo eliminar.");
      showToast("Movimiento eliminado.");
      await loadCuenta();
      onUpdated?.();
    } catch (err) {
      showToast(err.message || "Error al eliminar movimiento.", "error");
    }
  };

  const handleLiquidar = async () => {
    if (!periodoActivo) return;
    setIsProcessing(true);
    try {
      const res = await fetch(
        `${VITE_API_URL}/sueldos/periodos/${periodoActivo.id}/liquidar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            medio_pago_liquidacion: liquidarMedio,
            registrar_en_caja: liquidarEnCaja,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo liquidar.");
      showToast(
        data.caja_vinculada
          ? "Sueldo liquidado y saldo descontado de caja."
          : "Sueldo liquidado y cerrado.",
      );
      setLiquidarOpen(false);
      await loadCuenta();
      onUpdated?.();
    } catch (err) {
      showToast(err.message || "Error al liquidar.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReabrir = async () => {
    if (!periodoActivo) return;
    setIsProcessing(true);
    try {
      const res = await fetch(
        `${VITE_API_URL}/sueldos/periodos/${periodoActivo.id}/reabrir`,
        {
          method: "POST",
          headers: authHeaders,
        },
      );
      if (!res.ok) throw new Error("No se pudo reabrir el período.");
      showToast("Período reabierto.");
      await loadCuenta();
      onUpdated?.();
    } catch (err) {
      showToast(err.message || "Error al reabrir.", "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCopyWhatsApp = async () => {
    if (!cuenta?.empleado || !periodoActivo) return;
    const text = buildWhatsAppResumen(cuenta.empleado, periodoActivo);
    try {
      await navigator.clipboard.writeText(text);
      showToast("Resumen copiado para pegar en WhatsApp.");
    } catch {
      showToast("No se pudo copiar al portapapeles.", "error");
    }
  };

  const handleDownloadImg = async (format) => {
    if (!cuenta?.empleado || !periodoActivo) return;
    try {
      await downloadReciboImage(cuenta.empleado, periodoActivo, format);
      showToast(`Comprobante descargado en ${format.toUpperCase()}.`);
    } catch (err) {
      showToast(err.message || "No se pudo generar la imagen.", "error");
    }
  };

  const handleShareImg = async () => {
    if (!cuenta?.empleado || !periodoActivo) return;
    try {
      const shared = await shareReciboImage(cuenta.empleado, periodoActivo);
      if (!shared) {
        await downloadReciboImage(cuenta.empleado, periodoActivo, "jpg");
        showToast("Comprobante JPG descargado para adjuntar en WhatsApp.");
      }
    } catch {
      // Cancelado por usuario
    }
  };

  const totalDescontado =
    Number(periodoActivo?.total_adelantos || 0) +
    Number(periodoActivo?.total_descuentos_carne || 0);

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 z-50 flex items-end sm:items-center justify-center sm:p-4"
      onClick={handleBackdropClick}
    >
      <div
        ref={modalRef}
        className="bg-white w-full sm:max-w-4xl max-h-[94dvh] rounded-t-4xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header uniforme */}
        <div
          {...dragHandleProps}
          className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-black text-slate-900 truncate">
                {empleado.nombre}
              </h2>
              {empleado.apodo && (
                <span className="px-2 py-0.5 rounded-md bg-[#002244] text-white text-[10px] font-black uppercase tracking-wider">
                  {empleado.apodo}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Cuenta corriente de sueldo, adelantos y consumos de carne
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="size-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Barra de períodos */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
            {(cuenta?.periodos || []).map((p) => {
              const active = periodoActivo?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPeriodoId(p.id);
                    setEditingBase(false);
                    setLiquidarOpen(false);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#002244] text-white border-[#002244]"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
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
                    {p.estado === "liquidado" ? "Liquidado" : "Abierto"}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={handleOpenNewPeriodo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer shrink-0"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-[#002244]" />
            <span>Nuevo período</span>
          </button>
        </div>

        {/* Contenido con scroll */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-5">
          {newPeriodoOpen && (
            <form
              onSubmit={handleCreatePeriodo}
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs"
            >
              <div className="font-extrabold text-slate-800">
                Abrir nuevo período de liquidación
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-600 mb-1">
                    Nombre del período (opcional)
                  </label>
                  <input
                    type="text"
                    value={newPeriodoForm.titulo_periodo}
                    onChange={(e) =>
                      setNewPeriodoForm({
                        ...newPeriodoForm,
                        titulo_periodo: e.target.value,
                      })
                    }
                    placeholder="ej: Diciembre 2026"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 outline-none focus:border-[#002244]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">
                    Sueldo base del período *
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={newPeriodoForm.sueldo_base_congelado}
                    onChange={(e) =>
                      setNewPeriodoForm({
                        ...newPeriodoForm,
                        sueldo_base_congelado: e.target.value,
                      })
                    }
                    placeholder="1300000"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 font-mono font-bold outline-none focus:border-[#002244]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">
                    Fecha inicio
                  </label>
                  <input
                    type="date"
                    value={newPeriodoForm.fecha_inicio}
                    onChange={(e) =>
                      setNewPeriodoForm({
                        ...newPeriodoForm,
                        fecha_inicio: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 outline-none focus:border-[#002244]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewPeriodoOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-200 font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-4 py-1.5 rounded-lg bg-[#002244] text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  Crear período
                </button>
              </div>
            </form>
          )}

          {isLoading && !cuenta ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Cargando historial de sueldos...
            </div>
          ) : !periodoActivo ? (
            <div className="py-12 text-center space-y-3 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
              <p className="text-xs font-semibold text-slate-600">
                Todavía no hay períodos abiertos para {empleado.nombre}.
              </p>
              <button
                type="button"
                onClick={handleOpenNewPeriodo}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#002244] text-white text-xs font-bold cursor-pointer"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>Abrir primer período</span>
              </button>
            </div>
          ) : (
            <>
              {/* KPIs estilo recibo */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                    <span>Sueldo base</span>
                    {isAbierto && !editingBase && (
                      <button
                        type="button"
                        onClick={() => {
                          setBaseDraft(String(periodoActivo.sueldo_base_congelado));
                          setEditingBase(true);
                        }}
                        className="text-[#002244] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Editar</span>
                      </button>
                    )}
                  </div>
                  {editingBase ? (
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <input
                        type="number"
                        value={baseDraft}
                        onChange={(e) => setBaseDraft(e.target.value)}
                        className="w-full px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-mono font-bold"
                      />
                      <button
                        type="button"
                        onClick={handleSaveBase}
                        disabled={isProcessing}
                        className="p-1.5 rounded-lg bg-[#002244] text-white cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="text-lg font-black text-slate-900 tabular-nums mt-1">
                      {formatMoney(periodoActivo.sueldo_base_congelado)}
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200/80">
                  <div className="text-[11px] font-bold text-rose-700">
                    Adelantos plata
                  </div>
                  <div className="text-lg font-black text-[#c53030] tabular-nums mt-1">
                    - {formatMoney(periodoActivo.total_adelantos)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80">
                  <div className="text-[11px] font-bold text-amber-800">
                    Descuentos carne
                  </div>
                  <div className="text-lg font-black text-amber-900 tabular-nums mt-1">
                    - {formatMoney(periodoActivo.total_descuentos_carne)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-[#002244] text-white border border-[#002244]">
                  <div className="text-[11px] font-bold text-slate-300">
                    {isAbierto ? "Saldo neto a cobrar" : "Saldo liquidado"}
                  </div>
                  <div className="text-xl font-black text-amber-300 tabular-nums mt-1">
                    {formatMoney(periodoActivo.saldo_neto)}
                  </div>
                </div>
              </div>

              {/* Formulario rápido de carga de movimiento (solo si período abierto) */}
              {isAbierto && (
                <form
                  onSubmit={handleAddMovimiento}
                  className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="font-extrabold text-slate-800">
                      Cargar adelanto o descuento de carne
                    </span>
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                      {[
                        { id: "adelanto_dinero", label: "Adelanto", icon: Wallet },
                        { id: "descuento_carne", label: "Carne", icon: Beef },
                        { id: "bono", label: "Bono", icon: Gift },
                      ].map((t) => {
                        const Icon = t.icon;
                        const active = movForm.tipo === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() =>
                              setMovForm((f) => ({
                                ...f,
                                tipo: t.id,
                                origen_fondo:
                                  t.id === "descuento_carne"
                                    ? "Consumo Carne"
                                    : f.origen_fondo === "Consumo Carne"
                                      ? "Efectivo Caja"
                                      : f.origen_fondo,
                              }))
                            }
                            className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              active
                                ? "bg-white text-[#002244] shadow-2xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{t.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {movForm.tipo === "descuento_carne" && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-amber-50/50 border border-amber-200/70">
                      <div className="sm:col-span-2">
                        <label className="block font-bold text-slate-700 mb-1">
                          Corte / Producto (descuenta stock en vivo)
                        </label>
                        <select
                          value={movForm.catalogo_id}
                          onChange={(e) => handleSelectProductoCarne(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 font-semibold outline-none focus:border-[#002244]"
                        >
                          <option value="">
                            Elegí corte del catálogo (opcional)
                          </option>
                          {catalogo.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nombre_producto} — {formatMoney(c.precio_mostrador || c.precio)}/kg
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Cantidad (kg / u)
                        </label>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={movForm.cantidad_kg}
                          onChange={(e) => handleChangeKgCarne(e.target.value)}
                          placeholder="ej: 2.5"
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 font-mono font-bold outline-none focus:border-[#002244]"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5">
                    <div className="col-span-1 sm:col-span-3">
                      <label className="block font-bold text-slate-600 mb-1">
                        Fecha
                      </label>
                      <input
                        type="date"
                        value={movForm.fecha}
                        onChange={(e) =>
                          setMovForm({ ...movForm, fecha: e.target.value })
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-3">
                      <label className="block font-bold text-slate-600 mb-1">
                        Monto ($) *
                      </label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={movForm.monto}
                        onChange={(e) =>
                          setMovForm({ ...movForm, monto: e.target.value })
                        }
                        placeholder="300000"
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                      />
                    </div>
                    {movForm.tipo !== "descuento_carne" && (
                      <div className="col-span-2 sm:col-span-3">
                        <label className="block font-bold text-slate-600 mb-1">
                          Modo / Cuenta
                        </label>
                        <input
                          list="origen-fondo-options"
                          type="text"
                          value={movForm.origen_fondo}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMovForm({
                              ...movForm,
                              origen_fondo: val,
                              afecta_caja: val.toLowerCase().includes("efectivo caja"),
                            });
                          }}
                          placeholder="Efectivo Caja / MP Gonza"
                          className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold outline-none focus:bg-white focus:border-[#002244]"
                        />
                        <datalist id="origen-fondo-options">
                          {ORIGEN_SUGGESTIONS.map((o) => (
                            <option key={o} value={o} />
                          ))}
                        </datalist>
                      </div>
                    )}
                    <div
                      className={`col-span-2 ${
                        movForm.tipo === "descuento_carne"
                          ? "sm:col-span-6"
                          : "sm:col-span-3"
                      }`}
                    >
                      <label className="block font-bold text-slate-600 mb-1">
                        Nota (opcional)
                      </label>
                      <input
                        type="text"
                        value={movForm.observacion}
                        onChange={(e) =>
                          setMovForm({ ...movForm, observacion: e.target.value })
                        }
                        placeholder="ej: Adelanto semana"
                        className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
                    {movForm.tipo === "adelanto_dinero" ? (
                      <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={movForm.afecta_caja}
                          onChange={(e) =>
                            setMovForm({ ...movForm, afecta_caja: e.target.checked })
                          }
                          className="rounded"
                        />
                        <span>Descontar del efectivo de la caja abierta del local</span>
                      </label>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        {movForm.tipo === "descuento_carne"
                          ? "Si elegís corte y kilos, descuenta el stock en vivo."
                          : "Suma al saldo neto a cobrar del período."}
                      </span>
                    )}

                    <button
                      type="submit"
                      disabled={isSavingMov}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#c53030] hover:bg-[#a82525] text-white font-black cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{isSavingMov ? "Guardando..." : "Agregar al recibo"}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Tabla de movimientos (espejo digital del papel de Sol) */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-extrabold text-slate-800 inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#002244]" />
                    <span>Movimientos — {periodoActivo.titulo_periodo}</span>
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                    Total descontado: - {formatMoney(totalDescontado)}
                  </span>
                </div>

                {periodoActivo.movimientos.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Todavía no hay adelantos ni descuentos en este período.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 text-[11px] uppercase">
                          <th className="py-2.5 px-4 text-left">Fecha</th>
                          <th className="py-2.5 px-3 text-left">Detalle</th>
                          <th className="py-2.5 px-3 text-left">Modo / Origen</th>
                          <th className="py-2.5 px-4 text-right">Monto</th>
                          {isAbierto && <th className="py-2.5 px-3 text-right w-10" />}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {periodoActivo.movimientos.map((m) => (
                          <tr key={m.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                              {formatShortDate(m.fecha)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-800">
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
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                                {m.origen_fondo}
                              </span>
                              {m.caja_movimiento_id && (
                                <span className="ml-1.5 text-[10px] font-bold text-emerald-700">
                                  Caja
                                </span>
                              )}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-right font-mono font-extrabold whitespace-nowrap ${
                                m.tipo === "bono" ? "text-emerald-700" : "text-slate-900"
                              }`}
                            >
                              {m.tipo === "bono" ? "+ " : ""}
                              {formatMoney(m.monto)}
                            </td>
                            {isAbierto && (
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMov(m)}
                                  title="Eliminar renglón"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-[#c53030] hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Panel de confirmación de liquidación */}
              {liquidarOpen && isAbierto && (
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3 text-xs">
                  <div className="font-extrabold text-emerald-900">
                    Cerrar y liquidar {periodoActivo.titulo_periodo} — Saldo a entregar:{" "}
                    {formatMoney(periodoActivo.saldo_neto)}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div>
                      <label className="block font-bold text-emerald-900 mb-1">
                        Medio de pago del saldo final
                      </label>
                      <input
                        list="origen-fondo-options"
                        type="text"
                        value={liquidarMedio}
                        onChange={(e) => setLiquidarMedio(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-emerald-300 font-semibold outline-none"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 font-semibold text-emerald-900 pt-4 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={liquidarEnCaja}
                        onChange={(e) => setLiquidarEnCaja(e.target.checked)}
                        className="rounded"
                      />
                      <span>Descontar saldo en efectivo de la caja abierta</span>
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setLiquidarOpen(false)}
                      className="px-3 py-1.5 rounded-lg text-slate-700 hover:bg-white font-bold cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleLiquidar}
                      disabled={isProcessing}
                      className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Confirmar liquidación</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer fijo con acciones de exportación / comprobante A4 y liquidación */}
        {periodoActivo && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDownloadImg("webp")}
                className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ImageDown className="w-3.5 h-3.5 text-[#002244]" />
                <span>Recibo WebP</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadImg("jpg")}
                className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ImageDown className="w-3.5 h-3.5 text-slate-600" />
                <span>JPG A4</span>
              </button>
              <button
                type="button"
                onClick={handleCopyWhatsApp}
                className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-700" />
                <span>Texto WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={handleShareImg}
                className="px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#002244]" />
                <span>Enviar</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="hidden sm:inline-flex px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-600 text-xs font-bold items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir</span>
              </button>
            </div>

            <div>
              {isAbierto ? (
                <button
                  type="button"
                  onClick={() => setLiquidarOpen((v) => !v)}
                  className="px-4 py-2 rounded-xl bg-[#002244] hover:bg-[#1e3b6c] text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Cerrar y liquidar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleReabrir}
                  disabled={isProcessing}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reabrir período</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
