// admin/src/pages/StockCamaraPage.jsx
// Tablero en vivo de Stock Híbrido (Cámara <-> Mostrador POS <-> Sucursal Virtual)
import { useState, useEffect, useCallback, useMemo } from "react";
import {
  RefreshCw,
  Search,
  AlertTriangle,
  ArrowUpDown,
  Package,
  Scissors,
  Plus,
  Minus,
  History,
  X,
  Check,
} from "lucide-react";
import { VITE_API_URL } from "../config/api";
import { useAdmin } from "../context/AdminContext";
import { useAuth } from "../context/AuthContext";
import { useSocket } from "../context/SocketContext";
import { formatMoney, formatWeight } from "../utils/formatters";

const MOV_TYPE_META = {
  ingreso_compra: { label: "Ingreso", cls: "bg-emerald-50 text-emerald-800" },
  desposte: { label: "Desposte", cls: "bg-blue-50 text-[#002244]" },
  venta_mostrador: { label: "Mostrador", cls: "bg-slate-100 text-slate-700" },
  venta_web: { label: "Web / KDS", cls: "bg-indigo-50 text-indigo-800" },
  consumo_empleado: { label: "Personal", cls: "bg-amber-50 text-amber-800" },
  merma: { label: "Merma", cls: "bg-rose-50 text-[#c53030]" },
  ajuste_manual: { label: "Ajuste", cls: "bg-slate-100 text-slate-700" },
  anulacion: { label: "Reversión", cls: "bg-purple-50 text-purple-800" },
};

export default function StockCamaraPage() {
  const { selectedSucursal, showToast } = useAdmin();
  const { authHeaders, isManager } = useAuth();
  const { socket } = useSocket();
  const sucursalId = selectedSucursal?.id || 1;

  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [subTab, setSubTab] = useState("inventario"); // inventario | kardex
  const [filterMode, setFilterMode] = useState("todos"); // todos | estricto | desposte | alertas
  const [search, setSearch] = useState("");

  // Modal ajuste / merma
  const [ajusteTarget, setAjusteTarget] = useState(null);
  const [ajusteForm, setAjusteForm] = useState({
    tipo: "ajuste_manual",
    modo: "delta", // delta | exacto
    valor: "",
    stock_minimo: "",
    nota: "",
  });
  const [isSavingAjuste, setIsSavingAjuste] = useState(false);

  // Modal parte de desposte (bajada de media res)
  const [desposteOpen, setDesposteOpen] = useState(false);
  const [desposteNota, setDesposteNota] = useState("");
  const [desposteRows, setDesposteRows] = useState([
    { catalogo_id: "", kg: "" },
  ]);
  const [isSavingDesposte, setIsSavingDesposte] = useState(false);

  const fetchStockData = useCallback(async () => {
    const res = await fetch(`${VITE_API_URL}/sucursales/${sucursalId}/stock`, {
      headers: authHeaders,
    });
    if (!res.ok) throw new Error("No se pudo cargar el stock en vivo.");
    return res.json();
  }, [sucursalId, authHeaders]);

  const loadStock = useCallback(async () => {
    setIsLoading(true);
    try {
      const json = await fetchStockData();
      setData(json);
    } catch (err) {
      showToast(err.message || "Error al consultar inventario.", "error");
    } finally {
      setIsLoading(false);
    }
  }, [fetchStockData, showToast]);

  useEffect(() => {
    let isMounted = true;
    fetchStockData()
      .then((json) => {
        if (isMounted) setData(json);
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [fetchStockData]);

  // Sincronización en vivo con Socket.io (POS, KDS, Ingresos, Consumos)
  useEffect(() => {
    if (!socket) return;
    const onStockUpdate = (payload) => {
      if (!payload?.catalogo_id) return;
      setData((prev) => {
        if (!prev?.items) return prev;
        const nextItems = prev.items.map((item) => {
          if (Number(item.id) !== Number(payload.catalogo_id)) return item;
          return {
            ...item,
            stock_actual:
              payload.stock_actual !== undefined
                ? Number(payload.stock_actual)
                : item.stock_actual,
            stock_minimo:
              payload.stock_minimo !== undefined
                ? Number(payload.stock_minimo)
                : item.stock_minimo,
            sin_stock:
              payload.sin_stock !== undefined
                ? Boolean(payload.sin_stock)
                : item.sin_stock,
            en_stock:
              payload.en_stock !== undefined
                ? Boolean(payload.en_stock)
                : item.en_stock,
          };
        });
        return { ...prev, items: nextItems };
      });
    };
    socket.on("stock_actualizado", onStockUpdate);
    return () => socket.off("stock_actualizado", onStockUpdate);
  }, [socket]);

  const itemsFiltrados = useMemo(() => {
    const items = data?.items || [];
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (filterMode === "estricto" && i.modo_stock !== "estricto") return false;
      if (filterMode === "desposte" && i.modo_stock !== "desposte") return false;
      if (filterMode === "alertas") {
        const isAlert =
          i.sin_stock ||
          (i.stock_minimo > 0 && i.stock_actual <= i.stock_minimo);
        if (!isAlert) return false;
      }
      if (!q) return true;
      return `${i.nombre_producto} ${i.categoria} ${i.plu || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [data, filterMode, search]);

  const handleToggleDisponible = async (item) => {
    const nextSinStock = !item.sin_stock;
    try {
      const res = await fetch(`${VITE_API_URL}/catalogo/${item.id}/stock`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ sin_stock: nextSinStock }),
      });
      if (!res.ok) throw new Error();
      showToast(
        nextSinStock
          ? `${item.nombre_producto} pausado en mostrador y web.`
          : `${item.nombre_producto} habilitado nuevamente.`,
      );
      await loadStock();
    } catch {
      showToast("No se pudo cambiar la disponibilidad.", "error");
    }
  };

  const openAjuste = (item, tipoInicial = "ajuste_manual") => {
    setAjusteTarget(item);
    setAjusteForm({
      tipo: tipoInicial,
      modo: tipoInicial === "merma" ? "delta" : "exacto",
      valor: tipoInicial === "merma" ? "" : String(item.stock_actual || 0),
      stock_minimo: String(item.stock_minimo || 0),
      nota: "",
    });
  };

  const handleSaveAjuste = async (e) => {
    e.preventDefault();
    if (!ajusteTarget) return;
    setIsSavingAjuste(true);
    try {
      const payload = {
        catalogo_id: ajusteTarget.id,
        tipo: ajusteForm.tipo,
        nota: ajusteForm.nota.trim(),
        stock_minimo: Number(ajusteForm.stock_minimo) || 0,
      };
      if (ajusteForm.modo === "exacto") {
        payload.nuevo_stock = Number(ajusteForm.valor) || 0;
      } else {
        payload.delta_kg = Number(ajusteForm.valor) || 0;
      }

      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/stock/ajuste`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "No se pudo ajustar stock.");
      showToast(`Stock de ${ajusteTarget.nombre_producto} actualizado en vivo.`);
      setAjusteTarget(null);
      await loadStock();
    } catch (err) {
      showToast(err.message || "Error al guardar ajuste.", "error");
    } finally {
      setIsSavingAjuste(false);
    }
  };

  const handleSaveDesposte = async (e) => {
    e.preventDefault();
    const valid = desposteRows.filter(
      (r) => Number(r.catalogo_id) > 0 && Number(r.kg) > 0,
    );
    if (valid.length === 0) {
      showToast("Cargá al menos un corte con kilos válidos.", "error");
      return;
    }
    setIsSavingDesposte(true);
    try {
      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/stock/desposte`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            nota: desposteNota.trim() || "Desposte media res a mostrador",
            items: valid.map((r) => ({
              catalogo_id: Number(r.catalogo_id),
              kg: Number(r.kg),
            })),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "No se pudo registrar el desposte.");
      showToast(
        `Desposte aplicado: ${json.cortes_actualizados} cortes sumados a mostrador y web.`,
      );
      setDesposteOpen(false);
      setDesposteNota("");
      setDesposteRows([{ catalogo_id: "", kg: "" }]);
      await loadStock();
    } catch (err) {
      showToast(err.message || "Error al registrar desposte.", "error");
    } finally {
      setIsSavingDesposte(false);
    }
  };

  const resumen = data?.resumen;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
            Stock en Vivo — Cámara y Mostrador
          </h1>
          <p className="text-xs text-slate-500">
            Sincronizado en tiempo real con Cajas POS, Comandas Web y {selectedSucursal?.nombre || "Luis Guillón"}. Si se agota acá, se pausa online al instante.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isManager && (
            <button
              type="button"
              onClick={() => setDesposteOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#002244] hover:bg-[#1e3b6c] text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Cargar Desposte</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadStock}
            disabled={isLoading}
            className="p-2 border border-slate-200 bg-white rounded-xl hover:bg-slate-50 text-slate-600 cursor-pointer"
            title="Recargar stock"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-500">
            Stock cargado en cámara/mostrador
          </div>
          <div className="text-xl font-black text-slate-900 tabular-nums mt-1">
            {Number(resumen?.kg_registrados || 0).toLocaleString("es-AR", {
              maximumFractionDigits: 1,
            })}{" "}
            kg/u
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
          <div className="text-[11px] font-bold text-rose-700">
            Agotados (pausados online)
          </div>
          <div className="text-xl font-black text-[#c53030] tabular-nums mt-1">
            {resumen?.agotados ?? 0}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
          <div className="text-[11px] font-bold text-amber-800">
            En mínimo de alerta
          </div>
          <div className="text-xl font-black text-amber-900 tabular-nums mt-1">
            {resumen?.stock_bajo ?? 0}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-500">
            Cámara últimos 30 días
          </div>
          <div className="text-xs font-bold text-slate-800 mt-1 space-y-0.5">
            {(resumen?.camara_rubros_mes || []).slice(0, 2).map((r) => (
              <div key={r.rubro} className="flex justify-between tabular-nums">
                <span className="text-slate-500">{r.rubro}</span>
                <span>{r.kg_ingresados_mes} kg</span>
              </div>
            ))}
            {(!resumen?.camara_rubros_mes ||
              resumen.camara_rubros_mes.length === 0) && (
              <span className="text-slate-400">Sin ingresos registrados</span>
            )}
          </div>
        </div>
      </div>

      {/* Sub-tabs + Filtros */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white p-2.5 rounded-2xl border border-slate-200">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSubTab("inventario")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "inventario"
                ? "bg-[#002244] text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Inventario en vivo</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("kardex")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "kardex"
                ? "bg-[#002244] text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Movimientos ({data?.movimientos?.length || 0})</span>
          </button>
        </div>

        {subTab === "inventario" && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-[11px] font-bold">
              {[
                { id: "todos", label: "Todos" },
                { id: "estricto", label: "Estricto" },
                { id: "desposte", label: "Media Res" },
                { id: "alertas", label: "Alertas" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    filterMode === f.id
                      ? "bg-white text-[#002244] shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar corte o PLU..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs outline-none focus:bg-white focus:border-[#002244] w-48"
              />
            </div>
          </div>
        )}
      </div>

      {/* Tabla Inventario */}
      {subTab === "inventario" ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-native overflow-hidden">
          <div className="erp-table-wrapper">
            <table className="erp-table min-w-[780px]">
              <thead>
                <tr>
                  <th>Corte / Producto</th>
                  <th>PLU</th>
                  <th>Modo</th>
                  <th className="text-right">Mostrador / Web</th>
                  <th className="text-right">Stock Vivo</th>
                  <th>Estado Online</th>
                  <th className="text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {itemsFiltrados.map((item) => {
                  const isLow =
                    !item.sin_stock &&
                    item.stock_minimo > 0 &&
                    item.stock_actual <= item.stock_minimo;
                  return (
                    <tr
                      key={item.id}
                      className={item.sin_stock ? "bg-rose-50/25" : ""}
                    >
                      <td className="font-semibold text-slate-900">
                        <div>{item.nombre_producto}</div>
                        <div className="text-[10px] text-slate-400 capitalize">
                          {item.categoria}
                        </div>
                      </td>
                      <td className="font-mono text-xs text-slate-600">
                        {item.plu || "—"}
                      </td>
                      <td>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            item.modo_stock === "estricto"
                              ? "bg-blue-50 text-[#002244]"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {item.modo_stock === "estricto" ? "Estricto" : "Desposte"}
                        </span>
                      </td>
                      <td className="text-right font-mono text-xs whitespace-nowrap">
                        <div className="font-extrabold text-slate-900">
                          {formatMoney(item.precio_efectivo_mostrador)}
                        </div>
                        {item.precio_mostrador !== null &&
                          item.precio_mostrador !== item.precio && (
                            <div className="text-[10px] text-slate-400">
                              Web {formatMoney(item.precio)}
                            </div>
                          )}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div
                          className={`font-mono font-black text-xs inline-flex items-center gap-1 ${
                            item.sin_stock
                              ? "text-[#c53030]"
                              : isLow
                                ? "text-amber-700"
                                : "text-slate-900"
                          }`}
                        >
                          {isLow && <AlertTriangle className="w-3.5 h-3.5" />}
                          <span>
                            {formatWeight(item.stock_actual, item.unidad_medida)}
                          </span>
                        </div>
                        {item.stock_minimo > 0 && (
                          <div className="text-[10px] text-slate-400 font-mono">
                            Mín {formatWeight(item.stock_minimo, item.unidad_medida)}
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => handleToggleDisponible(item)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            !item.sin_stock
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                              : "bg-rose-50 text-[#c53030] border-rose-200 hover:bg-rose-100"
                          }`}
                        >
                          {!item.sin_stock ? "Disponible" : "Agotado"}
                        </button>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openAjuste(item, "ajuste_manual")}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ArrowUpDown className="w-3 h-3" />
                            <span>Ajustar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openAjuste(item, "merma")}
                            className="px-2 py-1 rounded-lg border border-rose-200 bg-rose-50/50 hover:bg-rose-100 text-[#c53030] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            title="Registrar merma"
                          >
                            <Minus className="w-3 h-3" />
                            <span>Merma</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Tabla Kardex de Movimientos */
        <div className="bg-white rounded-2xl border border-slate-200 shadow-native overflow-hidden">
          <div className="erp-table-wrapper">
            <table className="erp-table min-w-[720px]">
              <thead>
                <tr>
                  <th>Fecha / Hora</th>
                  <th>Tipo</th>
                  <th>Producto</th>
                  <th className="text-right">Variación</th>
                  <th className="text-right">Stock Restante</th>
                  <th>Detalle / Operador</th>
                </tr>
              </thead>
              <tbody>
                {(data?.movimientos || []).map((m) => {
                  const meta = MOV_TYPE_META[m.tipo] || {
                    label: m.tipo,
                    cls: "bg-slate-100 text-slate-700",
                  };
                  return (
                    <tr key={m.id}>
                      <td className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {new Date(m.creado_en).toLocaleString("es-AR", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${meta.cls}`}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="font-semibold text-slate-900">
                        {m.producto_nombre}
                      </td>
                      <td
                        className={`text-right font-mono font-extrabold whitespace-nowrap ${
                          m.delta_kg >= 0 ? "text-emerald-700" : "text-[#c53030]"
                        }`}
                      >
                        {m.delta_kg > 0 ? "+" : ""}
                        {m.delta_kg.toLocaleString("es-AR", {
                          maximumFractionDigits: 3,
                        })}
                      </td>
                      <td className="text-right font-mono font-bold text-slate-700">
                        {m.stock_resultante !== null
                          ? m.stock_resultante.toLocaleString("es-AR", {
                              maximumFractionDigits: 3,
                            })
                          : "—"}
                      </td>
                      <td className="text-xs text-slate-600">
                        {m.nota}
                        {m.usuario_nombre && (
                          <span className="text-slate-400"> · {m.usuario_nombre}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {(!data?.movimientos || data.movimientos.length === 0) && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-slate-400">
                      Todavía no hay movimientos de stock registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Ajuste / Merma */}
      {ajusteTarget && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4"
          onClick={() => !isSavingAjuste && setAjusteTarget(null)}
        >
          <div
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-black text-slate-900">
                  {ajusteForm.tipo === "merma" ? "Registrar Merma" : "Ajustar Stock"} —{" "}
                  {ajusteTarget.nombre_producto}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Stock actual:{" "}
                  {formatWeight(
                    ajusteTarget.stock_actual,
                    ajusteTarget.unidad_medida,
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAjusteTarget(null)}
                className="size-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAjuste} className="p-5 space-y-3.5 text-xs">
              {ajusteForm.tipo !== "merma" && (
                <div className="flex gap-1.5 bg-slate-100 p-1 rounded-xl font-bold">
                  <button
                    type="button"
                    onClick={() => setAjusteForm((f) => ({ ...f, modo: "exacto" }))}
                    className={`flex-1 py-1.5 rounded-lg cursor-pointer ${
                      ajusteForm.modo === "exacto"
                        ? "bg-white text-[#002244] shadow-2xs"
                        : "text-slate-600"
                    }`}
                  >
                    Fijar stock exacto
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setAjusteForm((f) => ({ ...f, modo: "delta", valor: "" }))
                    }
                    className={`flex-1 py-1.5 rounded-lg cursor-pointer ${
                      ajusteForm.modo === "delta"
                        ? "bg-white text-[#002244] shadow-2xs"
                        : "text-slate-600"
                    }`}
                  >
                    Sumar / Restar (+/-)
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {ajusteForm.tipo === "merma"
                      ? `Kilos de merma (${ajusteTarget.unidad_medida})`
                      : ajusteForm.modo === "exacto"
                        ? `Stock real (${ajusteTarget.unidad_medida})`
                        : `Diferencia (+ o -)`}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={ajusteForm.valor}
                    onChange={(e) =>
                      setAjusteForm({ ...ajusteForm, valor: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Stock mínimo alerta
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={ajusteForm.stock_minimo}
                    onChange={(e) =>
                      setAjusteForm({ ...ajusteForm, stock_minimo: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Motivo / Nota
                </label>
                <input
                  type="text"
                  value={ajusteForm.nota}
                  onChange={(e) =>
                    setAjusteForm({ ...ajusteForm, nota: e.target.value })
                  }
                  placeholder="ej: Conteo cámara mañana / Recorte grasa"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAjusteTarget(null)}
                  className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100 font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingAjuste}
                  className="px-4 py-2 rounded-xl bg-[#002244] hover:bg-[#1e3b6c] text-white font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>Aplicar</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Parte de Desposte */}
      {desposteOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4"
          onClick={() => !isSavingDesposte && setDesposteOpen(false)}
        >
          <div
            className="bg-white w-full max-w-xl max-h-[88dvh] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  Parte de Desposte (Bajada a Mostrador)
                </h2>
                <p className="text-xs text-slate-500">
                  Sumá los kilos limpios obtenidos por corte para actualizar mostrador y online en vivo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDesposteOpen(false)}
                className="size-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveDesposte}
              className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3 text-xs"
            >
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Referencia / Lote de media res
                </label>
                <input
                  type="text"
                  value={desposteNota}
                  onChange={(e) => setDesposteNota(e.target.value)}
                  placeholder="ej: Media res novillito mañana — Cámara 1"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>

              <div className="space-y-2">
                {desposteRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={row.catalogo_id}
                      onChange={(e) =>
                        setDesposteRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, catalogo_id: e.target.value } : r,
                          ),
                        )
                      }
                      className="col-span-8 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold outline-none focus:bg-white focus:border-[#002244]"
                    >
                      <option value="">Elegí corte...</option>
                      {(data?.items || []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nombre_producto} (actual: {c.stock_actual} {c.unidad_medida})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="Kg"
                      value={row.kg}
                      onChange={(e) =>
                        setDesposteRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, kg: e.target.value } : r,
                          ),
                        )
                      }
                      className="col-span-3 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold text-right outline-none focus:bg-white focus:border-[#002244]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDesposteRows((prev) =>
                          prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev,
                        )
                      }
                      className="col-span-1 p-2 text-slate-400 hover:text-[#c53030] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  setDesposteRows((prev) => [...prev, { catalogo_id: "", kg: "" }])
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar otro corte</span>
              </button>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDesposteOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100 font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingDesposte}
                  className="px-4 py-2 rounded-xl bg-[#c53030] hover:bg-[#a82525] text-white font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingDesposte ? "Aplicando..." : "Sumar al stock"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
