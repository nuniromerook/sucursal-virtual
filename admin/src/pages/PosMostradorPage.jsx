// admin/src/pages/PosMostradorPage.jsx
// Punto de Venta Mostrador para Luis Guillón (Caja 1 y Caja 2):
// - Lector de código de barras EAN-13 compartido por turno (Socket.io o terminal dual F1/F2)
// - Stock en vivo de cámara/mostrador sincronizado con la sucursal virtual
// - Precios diferenciados mostrador vs. web
// - Apertura, movimientos manuales, cobro único/mixto y arqueo de cierre de caja
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  ScanBarcode,
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  CheckCircle2,
  Lock,
  Unlock,
  RefreshCw,
  Search,
  Radio,
  ArrowDownCircle,
  ArrowUpCircle,
  Receipt,
  Ban,
  AlertTriangle,
  X,
  MoreVertical,
} from "lucide-react";
import { VITE_API_URL } from "../config/api";
import { useAdmin } from "../context/AdminContext";
import { useAuth } from "../context/AuthContext";
import { useSocket } from "../context/SocketContext";
import { formatMoney, formatWeight } from "../utils/formatters";
import {
  parseScaleBarcode,
  playScanBeep,
  DEFAULT_CONFIG_BALANZA,
} from "../utils/barcodeEan13";

const MEDIOS_PAGO = [
  { id: "efectivo", label: "Efectivo" },
  { id: "mercadopago", label: "Mercado Pago" },
  { id: "debito", label: "Débito" },
  { id: "credito", label: "Crédito" },
  { id: "transferencia", label: "Transferencia" },
];

export default function PosMostradorPage() {
  const { selectedSucursal, showToast } = useAdmin();
  const { authHeaders, user, isManager } = useAuth();
  const { socket, joinSucursal } = useSocket();
  const sucursalId = selectedSucursal?.id || 1;

  // Datos servidor
  const [catalogo, setCatalogo] = useState([]);
  const [configBalanza, setConfigBalanza] = useState(DEFAULT_CONFIG_BALANZA);
  const [cajasAbiertas, setCajasAbiertas] = useState([]);
  const [ventasHoy, setVentasHoy] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  // Selector de caja activa en esta pantalla (Caja 1 o Caja 2)
  const [activeCaja, setActiveCaja] = useState(1);
  // Carritos independientes por caja (permite 1 PC dual alternando F1/F2 sin perder bolsas)
  const [carts, setCarts] = useState({ 1: [], 2: [] });

  // Lector de código de barras compartido (turno por Socket.io)
  const [scannerState, setScannerState] = useState({
    caja_activa: null,
    holder_nombre: "",
    socket_id: null,
  });
  const [bridgeMode, setBridgeMode] = useState(false); // Activar en la PC donde está enchufado el lector único
  const [barcodeInput, setBarcodeInput] = useState("");
  const barcodeRef = useRef(null);

  // Filtros catálogo rápido
  const [catFilter, setCatFilter] = useState("todos");
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState("pos"); // pos | tickets | caja

  // Cobro
  const [medioPago, setMedioPago] = useState("efectivo");
  const [pagoMixto, setPagoMixto] = useState(false);
  const [mixtoMedio2, setMixtoMedio2] = useState("mercadopago");
  const [mixtoMonto1, setMixtoMonto1] = useState("");
  const [descuento, setDescuento] = useState("");
  const [isCharging, setIsCharging] = useState(false);

  // Modales de Caja (Abrir, Movimiento, Cerrar)
  const [abrirModal, setAbrirModal] = useState(false);
  const [montoInicial, setMontoInicial] = useState("0");
  const [movModal, setMovModal] = useState(false);
  const [movCajaForm, setMovCajaForm] = useState({
    tipo: "egreso_gasto",
    monto: "",
    descripcion: "",
  });
  const [cerrarModal, setCerrarModal] = useState(false);
  const [efectivoReal, setEfectivoReal] = useState("");
  const [notasCierre, setNotasCierre] = useState("");

  // Menú contextual de 3 puntos por fila en tabla de cortes
  const [rowMenu, setRowMenu] = useState(null); // { product, top, right }

  useEffect(() => {
    if (!rowMenu) return;
    const onKey = (e) => {
      if (e.key === "Escape") setRowMenu(null);
    };
    const onScroll = () => setRowMenu(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [rowMenu]);

  const fetchPosEstado = useCallback(async () => {
    const res = await fetch(
      `${VITE_API_URL}/sucursales/${sucursalId}/pos/estado`,
      { headers: authHeaders },
    );
    if (!res.ok) throw new Error("No se pudo cargar el estado del POS.");
    return res.json();
  }, [sucursalId, authHeaders]);

  const applyPosEstado = useCallback((json) => {
    setCatalogo(Array.isArray(json.catalogo) ? json.catalogo : []);
    if (json.config_balanza) setConfigBalanza(json.config_balanza);
    setCajasAbiertas(Array.isArray(json.cajas_abiertas) ? json.cajas_abiertas : []);
    setVentasHoy(Array.isArray(json.ventas_hoy) ? json.ventas_hoy : []);
  }, []);

  const loadPosEstado = useCallback(async () => {
    setIsLoading(true);
    try {
      const json = await fetchPosEstado();
      applyPosEstado(json);
    } catch (err) {
      showToast(err.message || "Error al conectar con el POS.", "error");
    } finally {
      setIsLoading(false);
    }
  }, [fetchPosEstado, applyPosEstado, showToast]);

  useEffect(() => {
    joinSucursal(sucursalId);
    let isMounted = true;
    fetchPosEstado()
      .then((json) => {
        if (isMounted) applyPosEstado(json);
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [sucursalId, joinSucursal, fetchPosEstado, applyPosEstado]);

  // Helper para sumar un ítem al carrito de una caja específica
  const addItemToCaja = useCallback((cajaNum, item) => {
    setCarts((prev) => {
      const list = prev[cajaNum] || [];
      // Si es barcode de balanza, cada bolsa es un renglón separado (para controlar bolsas escaneadas)
      if (item.origen_lectura === "barcode_balanza") {
        return {
          ...prev,
          [cajaNum]: [
            ...list,
            { ...item, _uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
          ],
        };
      }
      // Si es toque manual y ya existe el mismo producto manual, incrementamos +0.5kg o +1u
      const existingIdx = list.findIndex(
        (x) =>
          x.origen_lectura === "manual" &&
          Number(x.catalogo_id) === Number(item.catalogo_id),
      );
      if (existingIdx >= 0) {
        const nextList = [...list];
        const cur = nextList[existingIdx];
        const step = cur.unidad_medida === "u" ? 1 : 0.5;
        const nextKg = Math.round((Number(cur.cantidad_kg) + step) * 1000) / 1000;
        nextList[existingIdx] = {
          ...cur,
          cantidad_kg: nextKg,
          subtotal: Math.round(nextKg * Number(cur.precio_kg_aplicado)),
        };
        return { ...prev, [cajaNum]: nextList };
      }
      return {
        ...prev,
        [cajaNum]: [
          ...list,
          { ...item, _uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
        ],
      };
    });
  }, []);

  // Procesar un código escaneado y asignarlo a targetCaja
  const processBarcode = useCallback(
    (rawCode, targetCaja) => {
      const parsed = parseScaleBarcode(rawCode, catalogo, configBalanza);
      if (!parsed.ok) {
        playScanBeep(false);
        showToast(parsed.error || "Código no reconocido.", "error");
        return;
      }
      const p = parsed.product;
      playScanBeep(true);
      addItemToCaja(targetCaja, {
        catalogo_id: p.id,
        plu: parsed.plu || p.plu || "",
        nombre_producto: p.nombre_producto,
        especie: p.especie || "",
        unidad_medida: p.unidad_medida || "kg",
        cantidad_kg: parsed.cantidad_kg,
        precio_kg_aplicado: parsed.precio_kg_aplicado,
        subtotal: parsed.subtotal,
        origen_lectura:
          parsed.mode === "plu_directo" ? "manual" : "barcode_balanza",
        codigo_barras_raw: parsed.raw || rawCode,
      });
    },
    [catalogo, configBalanza, addItemToCaja, showToast],
  );

  // Listeners Socket.io en vivo (stock + estado lector compartido + escaneos remotos + cajas)
  useEffect(() => {
    if (!socket) return;

    socket.emit("pos_scanner_status", { sucursal_id: sucursalId });

    const onScannerState = (st) => {
      if (Number(st?.sucursal_id || 1) === Number(sucursalId)) {
        setScannerState(st);
      }
    };

    const onRemoteScan = (ev) => {
      if (!ev?.barcode) return;
      if (Number(ev.sucursal_id || 1) !== Number(sucursalId)) return;
      // Si el escaneo viene de otro dispositivo (puente) o apunta a nuestra caja activa
      if (ev.from_socket === socket.id) return;
      const target = Number(ev.target_caja) || 1;
      if (target === activeCaja) {
        processBarcode(ev.barcode, activeCaja);
      }
    };

    const onStockUpdate = (payload) => {
      if (!payload?.catalogo_id) return;
      setCatalogo((prev) =>
        prev.map((p) => {
          if (Number(p.id) !== Number(payload.catalogo_id)) return p;
          return {
            ...p,
            stock_actual:
              payload.stock_actual !== undefined
                ? Number(payload.stock_actual)
                : p.stock_actual,
            sin_stock:
              payload.sin_stock !== undefined
                ? Boolean(payload.sin_stock)
                : p.sin_stock,
            en_stock:
              payload.en_stock !== undefined
                ? Boolean(payload.en_stock)
                : p.en_stock,
          };
        }),
      );
    };

    const onCajaUpdate = () => {
      loadPosEstado();
    };

    socket.on("pos_scanner_state", onScannerState);
    socket.on("pos_barcode_scan", onRemoteScan);
    socket.on("stock_actualizado", onStockUpdate);
    socket.on("pos_caja_actualizada", onCajaUpdate);
    socket.on("pos_venta_registrada", onCajaUpdate);
    socket.on("pos_venta_anulada", onCajaUpdate);

    return () => {
      socket.off("pos_scanner_state", onScannerState);
      socket.off("pos_barcode_scan", onRemoteScan);
      socket.off("stock_actualizado", onStockUpdate);
      socket.off("pos_caja_actualizada", onCajaUpdate);
      socket.off("pos_venta_registrada", onCajaUpdate);
      socket.off("pos_venta_anulada", onCajaUpdate);
    };
  }, [socket, sucursalId, activeCaja, processBarcode, loadPosEstado]);

  // Atajos de teclado F1 (Caja 1), F2 (Caja 2) para terminal dual rápida
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "F1") {
        e.preventDefault();
        setActiveCaja(1);
        barcodeRef.current?.focus();
      } else if (e.key === "F2") {
        e.preventDefault();
        setActiveCaja(2);
        barcodeRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sesionActiva = useMemo(
    () =>
      cajasAbiertas.find((c) => Number(c.numero_caja) === Number(activeCaja)) ||
      null,
    [cajasAbiertas, activeCaja],
  );

  const currentCart = useMemo(() => carts[activeCaja] || [], [carts, activeCaja]);

  const subtotalTicket = useMemo(
    () => currentCart.reduce((acc, it) => acc + (Number(it.subtotal) || 0), 0),
    [currentCart],
  );
  const totalTicket = Math.max(0, subtotalTicket - (Number(descuento) || 0));

  const productosFiltrados = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return catalogo.filter((p) => {
      if (
        catFilter !== "todos" &&
        String(p.categoria || "").toLowerCase() !== catFilter
      ) {
        return false;
      }
      if (!q) return true;
      return `${p.nombre_producto} ${p.plu || ""} ${p.categoria || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [catalogo, catFilter, searchTerm]);

  const handleClaimScanner = (cajaNum) => {
    if (!socket) return;
    socket.emit("pos_scanner_claim", {
      sucursal_id: sucursalId,
      numero_caja: cajaNum,
      holder_nombre: `${user?.apodo || user?.nombre || "Cajera"} (Caja ${cajaNum})`,
    });
    barcodeRef.current?.focus();
  };

  const handleReleaseScanner = () => {
    if (!socket) return;
    socket.emit("pos_scanner_release", {
      sucursal_id: sucursalId,
      numero_caja: activeCaja,
    });
  };

  const handleBarcodeSubmit = (e) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    setBarcodeInput("");

    // Si esta PC está en Modo Puente y otra caja tiene el turno del lector, lo enviamos por Socket.io!
    if (
      bridgeMode &&
      socket &&
      scannerState.caja_activa &&
      Number(scannerState.caja_activa) !== Number(activeCaja)
    ) {
      socket.emit("pos_barcode_broadcast", {
        sucursal_id: sucursalId,
        barcode: code,
        target_caja: scannerState.caja_activa,
      });
      playScanBeep(true);
      showToast(`Etiqueta enviada a Caja ${scannerState.caja_activa}.`);
      return;
    }

    processBarcode(code, activeCaja);
  };

  const handleTapProduct = (p) => {
    const precio = Number(p.precio_efectivo_mostrador ?? p.precio ?? 0);
    const defaultQty = p.unidad_medida === "u" ? 1 : 1;
    addItemToCaja(activeCaja, {
      catalogo_id: p.id,
      plu: p.plu || "",
      nombre_producto: p.nombre_producto,
      especie: p.especie || "",
      unidad_medida: p.unidad_medida || "kg",
      cantidad_kg: defaultQty,
      precio_kg_aplicado: precio,
      subtotal: Math.round(defaultQty * precio),
      origen_lectura: "manual",
      codigo_barras_raw: "",
    });
  };

  const handleUpdateCartQty = (uid, nextQty) => {
    const kg = Math.max(0.05, Number(nextQty) || 0.05);
    setCarts((prev) => ({
      ...prev,
      [activeCaja]: (prev[activeCaja] || []).map((it) =>
        it._uid === uid
          ? {
              ...it,
              cantidad_kg: kg,
              subtotal: Math.round(kg * Number(it.precio_kg_aplicado)),
            }
          : it,
      ),
    }));
  };

  const handleRemoveCartItem = (uid) => {
    setCarts((prev) => ({
      ...prev,
      [activeCaja]: (prev[activeCaja] || []).filter((it) => it._uid !== uid),
    }));
  };

  const handleQuickOutOfStock = async (e, product) => {
    e.stopPropagation();
    const nextSinStock = !product.sin_stock;
    try {
      const res = await fetch(`${VITE_API_URL}/catalogo/${product.id}/stock`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ sin_stock: nextSinStock }),
      });
      if (!res.ok) throw new Error();
      showToast(
        nextSinStock
          ? `${product.nombre_producto} agotado en mostrador y pausado online.`
          : `${product.nombre_producto} disponible nuevamente.`,
      );
    } catch {
      showToast("No se pudo actualizar disponibilidad.", "error");
    }
  };

  const handleCobrar = async () => {
    if (!sesionActiva) {
      showToast(`Abrí Caja ${activeCaja} antes de cobrar.`, "error");
      setAbrirModal(true);
      return;
    }
    if (currentCart.length === 0) return;

    let pagosDetalle = [{ medio: medioPago, monto: totalTicket }];
    if (pagoMixto) {
      const m1 = Math.max(0, Math.min(totalTicket, Number(mixtoMonto1) || 0));
      const m2 = Math.max(0, totalTicket - m1);
      if (m1 <= 0 || m2 <= 0) {
        showToast("Ingresá un monto parcial válido para el pago mixto.", "error");
        return;
      }
      pagosDetalle = [
        { medio: medioPago, monto: m1 },
        { medio: mixtoMedio2, monto: m2 },
      ];
    }

    setIsCharging(true);
    try {
      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/pos/ventas`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            caja_sesion_id: sesionActiva.id,
            numero_caja: activeCaja,
            medio_pago: pagoMixto ? "mixto" : medioPago,
            pagos_detalle: pagosDetalle,
            descuento: Number(descuento) || 0,
            items: currentCart,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo registrar el cobro.");

      playScanBeep(true);
      setCarts((prev) => ({ ...prev, [activeCaja]: [] }));
      setDescuento("");
      setPagoMixto(false);
      setMixtoMonto1("");

      // Liberar automáticamente el lector compartido al terminar el cobro
      if (Number(scannerState.caja_activa) === Number(activeCaja)) {
        handleReleaseScanner();
      }

      if (data.alertas_stock?.length > 0) {
        const names = data.alertas_stock.map((a) => a.producto).join(", ");
        showToast(
          `Ticket #${data.venta.numero_ticket} cobrado. Aviso stock agotado/bajo: ${names}`,
        );
      } else {
        showToast(
          `Ticket #${data.venta.numero_ticket} cobrado (${formatMoney(data.venta.total)}).`,
        );
      }
      await loadPosEstado();
      barcodeRef.current?.focus();
    } catch (err) {
      showToast(err.message || "Error al cobrar.", "error");
    } finally {
      setIsCharging(false);
    }
  };

  const handleAbrirCaja = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/pos/caja/abrir`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            numero_caja: activeCaja,
            nombre_caja: `Caja ${activeCaja}`,
            monto_inicial: Number(montoInicial) || 0,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo abrir la caja.");
      showToast(`Caja ${activeCaja} abierta.`);
      setAbrirModal(false);
      setMontoInicial("0");
      await loadPosEstado();
    } catch (err) {
      showToast(err.message || "Error al abrir caja.", "error");
    }
  };

  const handleSaveMovCaja = async (e) => {
    e.preventDefault();
    if (!sesionActiva) return;
    try {
      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/pos/caja/${sesionActiva.id}/movimiento`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            tipo: movCajaForm.tipo,
            monto: Number(movCajaForm.monto) || 0,
            descripcion: movCajaForm.descripcion.trim(),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo registrar movimiento.");
      showToast("Movimiento de caja registrado.");
      setMovModal(false);
      setMovCajaForm({ tipo: "egreso_gasto", monto: "", descripcion: "" });
      await loadPosEstado();
    } catch (err) {
      showToast(err.message || "Error al guardar movimiento.", "error");
    }
  };

  const handleCerrarCaja = async (e) => {
    e.preventDefault();
    if (!sesionActiva) return;
    try {
      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/pos/caja/${sesionActiva.id}/cerrar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({
            total_efectivo_real: Number(efectivoReal) || 0,
            notas_cierre: notasCierre.trim(),
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo cerrar la caja.");
      const dif = Number(data.diferencia || 0);
      showToast(
        `Caja ${activeCaja} cerrada. Diferencia arqueo: ${dif >= 0 ? "+" : ""}${formatMoney(dif)}.`,
      );
      setCerrarModal(false);
      setEfectivoReal("");
      setNotasCierre("");
      await loadPosEstado();
    } catch (err) {
      showToast(err.message || "Error al cerrar caja.", "error");
    }
  };

  const handleAnularTicket = async (venta) => {
    if (
      !window.confirm(
        `Anular Ticket #${venta.numero_ticket} (${formatMoney(venta.total)}) y devolver el stock?`,
      )
    ) {
      return;
    }
    try {
      const res = await fetch(
        `${VITE_API_URL}/sucursales/${sucursalId}/pos/ventas/${venta.id}/anular`,
        { method: "POST", headers: authHeaders },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo anular.");
      showToast(`Ticket #${venta.numero_ticket} anulado y stock devuelto.`);
      await loadPosEstado();
    } catch (err) {
      showToast(err.message || "Error al anular ticket.", "error");
    }
  };

  const scannerHeldByMe = Number(scannerState.caja_activa) === Number(activeCaja);
  const scannerBusyOther =
    scannerState.caja_activa !== null &&
    Number(scannerState.caja_activa) !== Number(activeCaja);

  return (
    <div className="space-y-4">
      {/* Cabecera POS: Switch Caja 1 / Caja 2 + Lector Compartido + Estado Caja */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-slate-100 p-1 rounded-xl">
            {[1, 2].map((num) => {
              const isOpen = cajasAbiertas.some((c) => Number(c.numero_caja) === num);
              const isSelected = activeCaja === num;
              const count = (carts[num] || []).length;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => {
                    setActiveCaja(num);
                    barcodeRef.current?.focus();
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-2 cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-[#002244] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isOpen ? "bg-emerald-400" : "bg-slate-400"
                    }`}
                  />
                  <span>Caja {num}</span>
                  <kbd
                    className={`text-[9px] px-1 rounded font-mono ${
                      isSelected
                        ? "bg-white/15 text-slate-200"
                        : "bg-slate-200 text-slate-500"
                    }`}
                  >
                    F{num}
                  </kbd>
                  {count > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#c53030] text-white text-[10px] tabular-nums">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Control Turno de Lector Único Compartido */}
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
            <Radio
              className={`w-3.5 h-3.5 ${
                scannerHeldByMe
                  ? "text-emerald-600"
                  : scannerBusyOther
                    ? "text-amber-600"
                    : "text-slate-400"
              }`}
            />
            <span className="font-bold text-slate-700">
              {scannerHeldByMe
                ? `Lector asignado a Caja ${activeCaja}`
                : scannerBusyOther
                  ? `Lector en uso: ${scannerState.holder_nombre || `Caja ${scannerState.caja_activa}`}`
                  : "Lector libre"}
            </span>
            {scannerHeldByMe ? (
              <button
                type="button"
                onClick={handleReleaseScanner}
                className="ml-1 px-2 py-0.5 rounded-md bg-white border border-slate-300 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Liberar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleClaimScanner(activeCaja)}
                className="ml-1 px-2 py-0.5 rounded-md bg-[#002244] text-[11px] font-bold text-white hover:bg-[#1e3b6c] cursor-pointer"
              >
                Tomar lector
              </button>
            )}
            <label
              className="ml-1.5 pl-2 border-l border-slate-200 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer"
              title="Activalo solo en la PC donde está conectado el lector físico compartido para reenviar escaneos a la otra caja"
            >
              <input
                type="checkbox"
                checked={bridgeMode}
                onChange={(e) => setBridgeMode(e.target.checked)}
                className="rounded"
              />
              <span>Puente</span>
            </label>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Sub-vistas POS / Tickets / Caja */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl text-xs font-bold">
            {[
              { id: "pos", label: "Mostrador" },
              { id: "tickets", label: `Tickets (${ventasHoy.length})` },
              { id: "caja", label: "Arqueo Caja" },
            ].map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setViewMode(v.id)}
                className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                  viewMode === v.id
                    ? "bg-white text-[#002244] shadow-2xs"
                    : "text-slate-600"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>

          {sesionActiva ? (
            <>
              <button
                type="button"
                onClick={() => setMovModal(true)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowUpCircle className="w-3.5 h-3.5 text-[#002244]" />
                <span>Mov. Caja</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEfectivoReal(String(sesionActiva.total_efectivo_esperado || 0));
                  setCerrarModal(true);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[#c53030] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Cerrar Caja {activeCaja}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAbrirModal(true)}
              className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Abrir Caja {activeCaja}</span>
            </button>
          )}

          <button
            type="button"
            onClick={loadPosEstado}
            disabled={isLoading}
            className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
            title="Actualizar POS"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* VISTA 1: MOSTRADOR POS */}
      {viewMode === "pos" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-4 items-start">
          {/* Bloque 1: Escáner EAN-13 + Filtros de cortes */}
          <div className="lg:col-span-7 xl:col-span-8 lg:col-start-1 lg:row-start-1 space-y-3">
            {/* Barra de escaneo código de barras EAN-13 / PLU */}
            <form
              onSubmit={handleBarcodeSubmit}
              className="bg-white rounded-2xl border-2 border-[#002244]/20 focus-within:border-[#002244] p-2.5 flex items-center gap-2 shadow-2xs"
            >
              <ScanBarcode className="w-5 h-5 text-[#002244] shrink-0 ml-1" />
              <input
                ref={barcodeRef}
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="Escaneá etiqueta EAN-13 de la balanza o escribí el código PLU + Enter..."
                className="flex-1 text-sm font-mono font-bold text-slate-900 placeholder:font-sans placeholder:font-medium placeholder:text-slate-400 outline-none"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-xl bg-[#002244] hover:bg-[#1e3b6c] text-white text-xs font-bold cursor-pointer shrink-0"
              >
                Leer
              </button>
            </form>

            {/* Buscador y categorías */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-xs font-bold">
                {["todos", "vacuno", "cerdo", "pollo", "preparados", "almacen"].map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCatFilter(cat)}
                      className={`px-3 py-1.5 rounded-xl capitalize whitespace-nowrap border cursor-pointer ${
                        catFilter === cat
                          ? "bg-[#002244] text-white border-[#002244]"
                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {cat}
                    </button>
                  ),
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filtrar corte..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs outline-none focus:border-[#002244] w-full sm:w-48"
                />
              </div>
            </div>
          </div>

          {/* Bloque 2: Ticket Activo de Caja (en mobile queda debajo del filtro y antes de la tabla; en desktop fijo a la derecha) */}
          <div className="lg:col-span-5 xl:col-span-4 lg:col-start-8 xl:col-start-9 lg:row-start-1 lg:row-span-2 bg-white rounded-3xl border border-slate-200 shadow-native overflow-hidden flex flex-col lg:sticky lg:top-20">
            <div className="px-4 py-3 bg-[#002244] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-amber-300" />
                <div>
                  <div className="text-xs font-black">
                    Ticket en curso — Caja {activeCaja}
                  </div>
                  <div className="text-[10px] text-slate-300">
                    {sesionActiva
                      ? `Turno abierto · Efectivo caja: ${formatMoney(sesionActiva.total_efectivo_esperado)}`
                      : "Caja cerrada — abrí turno para cobrar"}
                  </div>
                </div>
              </div>
              {currentCart.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setCarts((prev) => ({ ...prev, [activeCaja]: [] }))
                  }
                  className="text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer"
                >
                  Vaciar
                </button>
              )}
            </div>

            <div className="p-3.5 space-y-2 max-h-[38vh] overflow-y-auto overscroll-contain">
              {currentCart.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Escaneá una etiqueta de balanza o tocá un corte para empezar el ticket.
                </div>
              ) : (
                currentCart.map((it) => (
                  <div
                    key={it._uid}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 truncate">
                        {it.nombre_producto}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1.5 mt-0.5">
                        <span>{formatMoney(it.precio_kg_aplicado)}/{it.unidad_medida}</span>
                        {it.origen_lectura === "barcode_balanza" && (
                          <span className="px-1 rounded bg-emerald-100 text-emerald-800 font-sans font-bold">
                            Balanza
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateCartQty(
                            it._uid,
                            Math.max(
                              0.05,
                              Number(it.cantidad_kg) -
                                (it.unidad_medida === "u" ? 1 : 0.25),
                            ),
                          )
                        }
                        className="size-6 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        step="0.05"
                        min="0.05"
                        value={it.cantidad_kg}
                        onChange={(e) =>
                          handleUpdateCartQty(it._uid, e.target.value)
                        }
                        className="w-16 px-1.5 py-1 rounded-md bg-white border border-slate-200 text-center font-mono font-bold text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateCartQty(
                            it._uid,
                            Number(it.cantidad_kg) +
                              (it.unidad_medida === "u" ? 1 : 0.25),
                          )
                        }
                        className="size-6 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="text-right font-mono font-black text-slate-900 w-20 shrink-0">
                      {formatMoney(it.subtotal)}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveCartItem(it._uid)}
                      className="p-1 text-slate-400 hover:text-[#c53030] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Panel Pago */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-600">Medio de pago</span>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#002244] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pagoMixto}
                    onChange={(e) => setPagoMixto(e.target.checked)}
                    className="rounded"
                  />
                  <span>Pago mixto</span>
                </label>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {MEDIOS_PAGO.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMedioPago(m.id)}
                    className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border cursor-pointer ${
                      medioPago === m.id
                        ? "bg-[#002244] text-white border-[#002244]"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {pagoMixto && (
                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-white border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Monto {medioPago}
                    </label>
                    <input
                      type="number"
                      min="1"
                      max={totalTicket}
                      value={mixtoMonto1}
                      onChange={(e) => setMixtoMonto1(e.target.value)}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Resto ({formatMoney(Math.max(0, totalTicket - (Number(mixtoMonto1) || 0)))})
                    </label>
                    <select
                      value={mixtoMedio2}
                      onChange={(e) => setMixtoMedio2(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 font-bold"
                    >
                      {MEDIOS_PAGO.filter((m) => m.id !== medioPago).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-500">Descuento ($)</span>
                <input
                  type="number"
                  min="0"
                  value={descuento}
                  onChange={(e) => setDescuento(e.target.value)}
                  placeholder="0"
                  className="w-28 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-right font-mono font-bold"
                />
              </div>

              <div className="flex items-baseline justify-between pt-2 border-t border-slate-200">
                <span className="text-sm font-black text-slate-800">TOTAL</span>
                <span className="text-2xl font-black text-[#002244] font-mono tabular-nums">
                  {formatMoney(totalTicket)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleCobrar}
                disabled={isCharging || currentCart.length === 0}
                className="w-full py-3 rounded-2xl bg-[#c53030] hover:bg-[#a82525] text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-native"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {isCharging
                    ? "Registrando cobro..."
                    : `Cobrar ${formatMoney(totalTicket)}`}
                </span>
              </button>
            </div>
          </div>

          {/* Bloque 3: Tabla ordenada de cortes con Stock Vivo de Cámara/Mostrador */}
          <div className="lg:col-span-7 xl:col-span-8 lg:col-start-1 lg:row-start-2 bg-white rounded-2xl border border-slate-200 shadow-native overflow-hidden">
            {productosFiltrados.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                No se encontraron cortes con ese filtro.
              </div>
            ) : (
              <div className="erp-table-wrapper">
                <table className="erp-table min-w-[540px]">
                  <thead>
                    <tr>
                      <th scope="col">Corte / PLU</th>
                      <th scope="col" className="text-right">
                        Precio Mostrador
                      </th>
                      <th scope="col" className="text-right">
                        Stock Vivo
                      </th>
                      <th scope="col" className="text-right">
                        Acciones
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {productosFiltrados.map((p) => {
                      const precioMos = Number(
                        p.precio_efectivo_mostrador ?? p.precio ?? 0,
                      );
                      const difWeb =
                        p.precio_mostrador !== null &&
                        Number(p.precio_mostrador) !== Number(p.precio);
                      const isLow =
                        !p.sin_stock &&
                        p.stock_minimo > 0 &&
                        p.stock_actual <= p.stock_minimo;

                      return (
                        <tr
                          key={p.id}
                          onClick={() => handleTapProduct(p)}
                          className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                            p.sin_stock
                              ? "bg-rose-50/30"
                              : isLow
                                ? "bg-amber-50/25"
                                : ""
                          }`}
                        >
                          <th scope="row" className="whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900">
                                {p.nombre_producto}
                              </span>
                              {p.plu && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] font-bold">
                                  PLU {p.plu}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-medium text-slate-400 capitalize">
                              {p.categoria} · x {p.unidad_medida || "kg"}
                            </div>
                          </th>

                          <td className="text-right whitespace-nowrap">
                            <div className="font-mono font-black text-[#002244] text-xs">
                              {formatMoney(precioMos)}
                              <span className="text-[10px] font-sans font-medium text-slate-400">
                                /{p.unidad_medida || "kg"}
                              </span>
                            </div>
                            {difWeb && (
                              <div className="text-[10px] font-mono text-slate-400">
                                Web {formatMoney(p.precio)}
                              </div>
                            )}
                          </td>

                          <td className="text-right whitespace-nowrap">
                            <span
                              className={`text-[11px] font-bold font-mono inline-flex items-center gap-1 ${
                                p.sin_stock
                                  ? "text-[#c53030]"
                                  : isLow
                                    ? "text-amber-700"
                                    : "text-emerald-700"
                              }`}
                            >
                              {isLow && <AlertTriangle className="w-3 h-3" />}
                              <span>
                                {p.sin_stock
                                  ? "Agotado"
                                  : p.stock_actual > 0 || p.modo_stock === "estricto"
                                    ? formatWeight(p.stock_actual, p.unidad_medida)
                                    : "Disponible"}
                              </span>
                            </span>
                          </td>

                          <td className="text-right whitespace-nowrap">
                            <button
                              type="button"
                              aria-label={`Opciones para ${p.nombre_producto}`}
                              title="Opciones"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                const openUp = window.innerHeight - rect.bottom < 120;
                                setRowMenu((prev) =>
                                  prev?.product?.id === p.id
                                    ? null
                                    : {
                                        product: p,
                                        top: openUp ? rect.top - 8 : rect.bottom + 6,
                                        right: Math.max(12, window.innerWidth - rect.right),
                                        openUp,
                                      },
                                );
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 inline-flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Menú flotante de opciones por corte (3 puntos) */}
      {rowMenu?.product && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setRowMenu(null)}
        >
          <div
            role="menu"
            onClick={(e) => e.stopPropagation()}
            style={{
              top: rowMenu.top,
              right: rowMenu.right,
              transform: rowMenu.openUp ? "translateY(-100%)" : undefined,
            }}
            className="fixed w-56 bg-white rounded-2xl border border-slate-200 shadow-xl py-1.5 text-xs overflow-hidden"
          >
            <div className="px-3 py-1.5 border-b border-slate-100">
              <div className="font-extrabold text-slate-900 truncate">
                {rowMenu.product.nombre_producto}
              </div>
              <div className="text-[10px] text-slate-400">
                Opciones del producto
              </div>
            </div>

            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                const target = rowMenu.product;
                setRowMenu(null);
                handleQuickOutOfStock(e, target);
              }}
              className={`w-full px-3 py-2 text-left font-bold flex items-center gap-2 cursor-pointer transition-colors ${
                rowMenu.product.sin_stock
                  ? "text-emerald-700 hover:bg-emerald-50"
                  : "text-[#c53030] hover:bg-rose-50"
              }`}
            >
              {rowMenu.product.sin_stock ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Habilitar en mostrador y web</span>
                </>
              ) : (
                <>
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>Marcar como agotado</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* VISTA 2: TICKETS DEL DÍA */}
      {viewMode === "tickets" && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-native overflow-hidden">
          <div className="erp-table-wrapper">
            <table className="erp-table min-w-[720px]">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Hora / Caja</th>
                  <th>Productos</th>
                  <th>Pago</th>
                  <th className="text-right">Total</th>
                  {isManager && <th className="text-right">Acción</th>}
                </tr>
              </thead>
              <tbody>
                {ventasHoy.map((v) => (
                  <tr
                    key={v.id}
                    className={v.estado === "anulada" ? "opacity-50 line-through" : ""}
                  >
                    <td className="font-mono font-bold text-slate-900 whitespace-nowrap">
                      <Receipt className="w-3.5 h-3.5 inline mr-1 text-slate-400" />
                      #{v.numero_ticket}
                    </td>
                    <td className="whitespace-nowrap text-xs text-slate-600">
                      {new Date(v.creado_en).toLocaleTimeString("es-AR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      · Caja {v.numero_caja} ({v.cajera_nombre})
                    </td>
                    <td className="text-xs text-slate-700">
                      {(v.items || [])
                        .map((i) => `${i.nombre_producto} (${i.cantidad_kg} kg)`)
                        .join(", ")}
                    </td>
                    <td className="uppercase text-[11px] font-bold text-slate-700">
                      {v.medio_pago}
                    </td>
                    <td className="text-right font-mono font-black text-slate-900">
                      {formatMoney(v.total)}
                    </td>
                    {isManager && (
                      <td className="text-right">
                        {v.estado !== "anulada" && (
                          <button
                            type="button"
                            onClick={() => handleAnularTicket(v)}
                            className="px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-[#c53030] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Ban className="w-3 h-3" />
                            <span>Anular</span>
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {ventasHoy.length === 0 && (
                  <tr>
                    <td
                      colSpan={isManager ? 6 : 5}
                      className="py-10 text-center text-xs text-slate-400"
                    >
                      Todavía no hay ventas de mostrador registradas hoy.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VISTA 3: ARQUEO Y MOVIMIENTOS DE CAJA */}
      {viewMode === "caja" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[1, 2].map((num) => {
            const ses = cajasAbiertas.find((c) => Number(c.numero_caja) === num);
            return (
              <div
                key={num}
                className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-black text-slate-900">
                      Caja {num} — {ses ? "Turno Abierto" : "Cerrada"}
                    </h3>
                    {ses && (
                      <p className="text-[11px] text-slate-500">
                        Operador: {ses.cajera_nombre} · Desde{" "}
                        {new Date(ses.abierta_en).toLocaleTimeString("es-AR", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    )}
                  </div>
                  {!ses && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCaja(num);
                        setAbrirModal(true);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Abrir Caja {num}
                    </button>
                  )}
                </div>

                {ses && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                        <div className="text-[10px] font-bold text-emerald-800">
                          Efectivo esperado
                        </div>
                        <div className="text-base font-black text-emerald-900 font-mono">
                          {formatMoney(ses.total_efectivo_esperado)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] font-bold text-slate-500">
                          Mercado Pago
                        </div>
                        <div className="text-base font-black text-slate-900 font-mono">
                          {formatMoney(ses.total_mp)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="text-[10px] font-bold text-slate-500">
                          Débito / Crédito / Transf.
                        </div>
                        <div className="text-base font-black text-slate-900 font-mono">
                          {formatMoney(
                            Number(ses.total_debito || 0) +
                              Number(ses.total_credito || 0) +
                              Number(ses.total_transferencia || 0),
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-slate-100 pt-2.5">
                      <div className="text-[11px] font-extrabold text-slate-600 mb-2">
                        Ingresos / Egresos y Adelantos en efectivo ({ses.movimientos?.length || 0})
                      </div>
                      {ses.movimientos?.length > 0 ? (
                        <div className="space-y-1.5 max-h-52 overflow-y-auto text-xs">
                          {ses.movimientos.map((m) => (
                            <div
                              key={m.id}
                              className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-800 truncate">
                                  {m.descripcion}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {m.usuario_nombre} ·{" "}
                                  {new Date(m.creado_en).toLocaleTimeString("es-AR", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </div>
                              </div>
                              <span
                                className={`font-mono font-extrabold shrink-0 ${
                                  m.tipo === "ingreso_manual"
                                    ? "text-emerald-700"
                                    : "text-[#c53030]"
                                }`}
                              >
                                {m.tipo === "ingreso_manual" ? "+" : "-"}
                                {formatMoney(m.monto)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Sin egresos ni adelantos en este turno.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Abrir Caja */}
      {abrirModal && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4"
          onClick={() => setAbrirModal(false)}
        >
          <form
            onSubmit={handleAbrirCaja}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-sm rounded-3xl shadow-2xl border border-slate-200 p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">
                Abrir Caja {activeCaja}
              </h3>
              <button
                type="button"
                onClick={() => setAbrirModal(false)}
                className="size-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Fondo de cambio inicial en efectivo ($)
              </label>
              <input
                type="number"
                min="0"
                required
                value={montoInicial}
                onChange={(e) => setMontoInicial(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-base font-black outline-none focus:bg-white focus:border-[#002244]"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-black cursor-pointer"
            >
              Confirmar apertura
            </button>
          </form>
        </div>
      )}

      {/* Modal Movimiento Manual de Caja */}
      {movModal && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4"
          onClick={() => setMovModal(false)}
        >
          <form
            onSubmit={handleSaveMovCaja}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-5 space-y-3.5 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">
                Movimiento de Efectivo — Caja {activeCaja}
              </h3>
              <button
                type="button"
                onClick={() => setMovModal(false)}
                className="size-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5 font-bold">
              {[
                { id: "egreso_gasto", label: "Gasto", icon: ArrowUpCircle },
                { id: "retiro_administracion", label: "Retiro Sol", icon: ArrowUpCircle },
                { id: "ingreso_manual", label: "Ingreso", icon: ArrowDownCircle },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMovCajaForm((f) => ({ ...f, tipo: t.id }))}
                  className={`py-2 px-2 rounded-xl border cursor-pointer ${
                    movCajaForm.tipo === t.id
                      ? "bg-[#002244] text-white border-[#002244]"
                      : "bg-slate-50 text-slate-700 border-slate-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Monto ($)</label>
              <input
                type="number"
                min="1"
                required
                value={movCajaForm.monto}
                onChange={(e) =>
                  setMovCajaForm({ ...movCajaForm, monto: e.target.value })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Motivo</label>
              <input
                type="text"
                required
                value={movCajaForm.descripcion}
                onChange={(e) =>
                  setMovCajaForm({ ...movCajaForm, descripcion: e.target.value })
                }
                placeholder="ej: Pago bolsas / Retiro caja administración"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#002244] text-white font-black cursor-pointer"
            >
              Guardar movimiento
            </button>
          </form>
        </div>
      )}

      {/* Modal Cerrar Caja con Arqueo */}
      {cerrarModal && sesionActiva && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4"
          onClick={() => setCerrarModal(false)}
        >
          <form
            onSubmit={handleCerrarCaja}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">
                Arqueo y Cierre — Caja {activeCaja}
              </h3>
              <button
                type="button"
                onClick={() => setCerrarModal(false)}
                className="size-8 rounded-full bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">Efectivo esperado en caja</span>
                <span className="font-mono font-black text-slate-900">
                  {formatMoney(sesionActiva.total_efectivo_esperado)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Mercado Pago + Tarjetas + Transf.</span>
                <span className="font-mono font-bold text-slate-700">
                  {formatMoney(
                    Number(sesionActiva.total_mp || 0) +
                      Number(sesionActiva.total_debito || 0) +
                      Number(sesionActiva.total_credito || 0) +
                      Number(sesionActiva.total_transferencia || 0),
                  )}
                </span>
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Efectivo real contado en cajón ($)
              </label>
              <input
                type="number"
                min="0"
                required
                value={efectivoReal}
                onChange={(e) => setEfectivoReal(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-base font-black"
              />
              <div className="mt-1 text-[11px] font-bold">
                Diferencia:{" "}
                <span
                  className={
                    Number(efectivoReal || 0) -
                      Number(sesionActiva.total_efectivo_esperado || 0) <
                    0
                      ? "text-[#c53030]"
                      : "text-emerald-700"
                  }
                >
                  {formatMoney(
                    Number(efectivoReal || 0) -
                      Number(sesionActiva.total_efectivo_esperado || 0),
                  )}
                </span>
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Notas del cierre (opcional)
              </label>
              <input
                type="text"
                value={notasCierre}
                onChange={(e) => setNotasCierre(e.target.value)}
                placeholder="ej: Sin novedades / Sobrante de cambio"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#c53030] hover:bg-[#a82525] text-white font-black cursor-pointer"
            >
              Confirmar cierre de turno
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
