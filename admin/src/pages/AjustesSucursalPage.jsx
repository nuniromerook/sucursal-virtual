// admin/src/pages/AjustesSucursalPage.jsx
import { useState, useEffect, useCallback } from "react";
import { Store, Clock, Save, RefreshCw, ScanBarcode } from "lucide-react";
import { VITE_API_URL } from "../config/api";
import { useAdmin } from "../context/AdminContext";
import { useAuth } from "../context/AuthContext";
import { DEFAULT_CONFIG_BALANZA } from "../utils/barcodeEan13";

const DAYS = [
  { key: "lunes", label: "Lunes" },
  { key: "martes", label: "Martes" },
  { key: "miercoles", label: "Miércoles" },
  { key: "jueves", label: "Jueves" },
  { key: "viernes", label: "Viernes" },
  { key: "sabado", label: "Sábado" },
  { key: "domingo", label: "Domingo" },
];

const DEFAULT_HORARIOS = {
  lunes: { abierto: true, apertura: "07:00", cierre: "15:00" },
  martes: { abierto: true, apertura: "07:00", cierre: "15:00" },
  miercoles: { abierto: true, apertura: "07:00", cierre: "15:00" },
  jueves: { abierto: true, apertura: "07:00", cierre: "15:00" },
  viernes: { abierto: true, apertura: "07:00", cierre: "15:00" },
  sabado: { abierto: true, apertura: "07:00", cierre: "15:00" },
  domingo: { abierto: true, apertura: "08:00", cierre: "13:00" },
};

const DEFAULT_HORARIOS_MORENO = {
  lunes: { abierto: true, apertura: "06:00", cierre: "15:00" },
  martes: { abierto: true, apertura: "06:00", cierre: "15:00" },
  miercoles: { abierto: true, apertura: "06:00", cierre: "15:00" },
  jueves: { abierto: true, apertura: "06:00", cierre: "15:00" },
  viernes: { abierto: true, apertura: "06:00", cierre: "15:00" },
  sabado: { abierto: true, apertura: "06:00", cierre: "15:00" },
  domingo: { abierto: false, apertura: "00:00", cierre: "00:00" },
};

const DEFAULT_FOOTER_FORM = {
  sucursal_moreno: {
    zona: "Sucursal Física · Zona Oeste",
    nombre: "Moreno",
    direccion: "Av. del Libertador 3910, Moreno, Provincia de Buenos Aires",
    descripcion:
      "Únicamente sucursal física (sin envíos). Pedidos y retiro sin fila por WhatsApp.",
    horario_atencion: "Lunes a Sábados de 06:00 a 15:00 hs · Domingos cerrado",
    telefono_whatsapp: "5491130531313",
    activa: true,
    horarios_apertura: DEFAULT_HORARIOS_MORENO,
  },
  redes: {
    instagram: "https://instagram.com/abastecedora.valette",
    facebook: "https://www.facebook.com/profile.php?id=61590666390417",
    tiktok: "https://www.tiktok.com/@abastecedoravalette",
  },
};

export default function AjustesSucursalPage() {
  const { showToast } = useAdmin();
  const { authHeaders } = useAuth();

  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingFooter, setIsSavingFooter] = useState(false);
  const [footerForm, setFooterForm] = useState(DEFAULT_FOOTER_FORM);

  const [form, setForm] = useState({
    nombre: "Luis Guillón (Casa Central)",
    direccion: "Av. Luciano Valette 1696, Luis Guillon, Provincia de Buenos Aires",
    ciudad: "Luis Guillón",
    telefono: "1135534033",
    horario_atencion:
      "Lunes a Sábados de 07:00 a 15:00hs y Domingos de 08:00 a 13:00hs",
    activa: true,
    horarios_apertura: DEFAULT_HORARIOS,
    config_balanza: DEFAULT_CONFIG_BALANZA,
  });

  const fetchSucursalData = useCallback(async () => {
    const res = await fetch(`${VITE_API_URL}/sucursales`);
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list) || list.length === 0) return null;
    return list.find((s) => Number(s.id) === 1) || list[0];
  }, []);

  const hydrateForm = (suc) => {
    if (!suc) return;
    setForm({
      nombre: suc.nombre || "Luis Guillón (Casa Central)",
      direccion: suc.direccion || "",
      ciudad: suc.ciudad || "Luis Guillón",
      telefono: suc.telefono || "",
      horario_atencion: suc.horario_atencion || "",
      activa: suc.activa !== false,
      horarios_apertura: {
        ...DEFAULT_HORARIOS,
        ...(suc.horarios_apertura && typeof suc.horarios_apertura === "object"
          ? suc.horarios_apertura
          : {}),
      },
      config_balanza: {
        ...DEFAULT_CONFIG_BALANZA,
        ...(suc.config_balanza && typeof suc.config_balanza === "object"
          ? suc.config_balanza
          : {}),
      },
    });
  };

  const fetchFooterData = useCallback(async () => {
    const res = await fetch(`${VITE_API_URL}/configuracion/footer`);
    if (!res.ok) return null;
    const data = await res.json();
    return data?.valor || null;
  }, []);

  const hydrateFooter = (val) => {
    if (!val || typeof val !== "object") return;
    setFooterForm({
      sucursal_moreno: {
        ...DEFAULT_FOOTER_FORM.sucursal_moreno,
        ...(val.sucursal_moreno || {}),
        horarios_apertura: {
          ...DEFAULT_HORARIOS_MORENO,
          ...(val.sucursal_moreno?.horarios_apertura || {}),
        },
      },
      redes: {
        ...DEFAULT_FOOTER_FORM.redes,
        ...(val.redes || {}),
      },
    });
  };

  const loadSucursal = async () => {
    setIsLoading(true);
    try {
      const [suc, foot] = await Promise.all([
        fetchSucursalData(),
        fetchFooterData(),
      ]);
      hydrateForm(suc);
      hydrateFooter(foot);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    let isMounted = true;
    Promise.all([fetchSucursalData(), fetchFooterData()])
      .then(([suc, foot]) => {
        if (!isMounted) return;
        if (suc) hydrateForm(suc);
        if (foot) hydrateFooter(foot);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [fetchSucursalData, fetchFooterData]);

  const updateMorenoDay = (dayKey, field, value) => {
    setFooterForm((prev) => ({
      ...prev,
      sucursal_moreno: {
        ...prev.sucursal_moreno,
        horarios_apertura: {
          ...prev.sucursal_moreno.horarios_apertura,
          [dayKey]: {
            ...prev.sucursal_moreno.horarios_apertura[dayKey],
            [field]: value,
          },
        },
      },
    }));
  };

  const handleSaveFooter = async (e) => {
    e.preventDefault();
    setIsSavingFooter(true);
    try {
      const res = await fetch(`${VITE_API_URL}/configuracion/footer`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ valor: footerForm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data.error || "No se pudo guardar Moreno y redes.");
      showToast("Sucursal física Moreno y redes actualizadas en vivo.");
    } catch (err) {
      showToast(err.message || "Error al guardar Moreno y redes.", "error");
    } finally {
      setIsSavingFooter(false);
    }
  };

  const updateDay = (dayKey, field, value) => {
    setForm((prev) => ({
      ...prev,
      horarios_apertura: {
        ...prev.horarios_apertura,
        [dayKey]: {
          ...prev.horarios_apertura[dayKey],
          [field]: value,
        },
      },
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const res = await fetch(`${VITE_API_URL}/sucursales/1`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudieron guardar los ajustes.");
      showToast("Datos y horarios de sucursal actualizados en vivo.");
    } catch (err) {
      showToast(err.message || "Error al guardar ajustes.", "error");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
            Sucursal y Horarios de Atención
          </h1>
          <p className="text-xs text-slate-500">
            Controlan en tiempo real el estado Abierto / Cerrado y los mensajes dinámicos del inicio (hora Argentina).
          </p>
        </div>

        <button
          type="button"
          onClick={loadSucursal}
          disabled={isLoading}
          className="p-2 border border-slate-200 bg-white rounded-lg hover:bg-slate-50 text-slate-600 cursor-pointer self-start sm:self-auto"
          title="Recargar datos"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        {/* Datos Generales */}
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 shadow-native space-y-3.5">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <Store className="w-4 h-4 text-[#002244]" />
            <h2 className="font-black text-slate-900 text-sm">
              Información Casa Central
            </h2>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Nombre Comercial de la Sucursal
            </label>
            <input
              type="text"
              required
              value={form.nombre}
              onChange={(e) => setForm({ ...form, nombre: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-bold outline-none focus:bg-white focus:border-[#002244]"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Dirección Pública
            </label>
            <input
              type="text"
              required
              value={form.direccion}
              onChange={(e) => setForm({ ...form, direccion: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Localidad / Ciudad
              </label>
              <input
                type="text"
                value={form.ciudad}
                onChange={(e) => setForm({ ...form, ciudad: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Teléfono / WhatsApp Mostrador
              </label>
              <input
                type="text"
                value={form.telefono}
                onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono outline-none focus:bg-white focus:border-[#002244]"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Texto Resumen de Horarios (visible en ficha)
            </label>
            <input
              type="text"
              value={form.horario_atencion}
              onChange={(e) =>
                setForm({ ...form, horario_atencion: e.target.value })
              }
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
            />
          </div>

          <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
            <div>
              <span className="font-bold text-slate-900 block">
                Sucursal Abierta / Operativa
              </span>
              <span className="text-[11px] text-slate-500">
                Desactivalo solo si cerrás excepcionalmente (ej: feriado extraordinario)
              </span>
            </div>
            <input
              type="checkbox"
              checked={form.activa}
              onChange={(e) => setForm({ ...form, activa: e.target.checked })}
              className="size-4 rounded"
            />
          </label>

          {/* Configuración de Balanza Etiquetadora EAN-13 */}
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center gap-2">
              <ScanBarcode className="w-4 h-4 text-[#002244]" />
              <h3 className="font-black text-slate-900 text-xs">
                Formato Etiqueta Balanza EAN-13 (Systel / Kretz)
              </h3>
            </div>
            <p className="text-[11px] text-slate-500">
              Define cómo el POS de mostrador interpreta los 13 dígitos de las bolsas etiquetadas.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-[11px]">
                  Prefijo Peso
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={form.config_balanza?.prefijo_peso || "20"}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      config_balanza: {
                        ...prev.config_balanza,
                        prefijo_peso: e.target.value.replace(/\D/g, ""),
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-[11px]">
                  Prefijo Importe
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={form.config_balanza?.prefijo_importe || "21"}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      config_balanza: {
                        ...prev.config_balanza,
                        prefijo_importe: e.target.value.replace(/\D/g, ""),
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-[11px]">
                  Dígitos PLU
                </label>
                <input
                  type="number"
                  min={4}
                  max={6}
                  value={form.config_balanza?.digitos_plu ?? 5}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      config_balanza: {
                        ...prev.config_balanza,
                        digitos_plu: Number(e.target.value) || 5,
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1 text-[11px]">
                  Dígitos Valor
                </label>
                <input
                  type="number"
                  min={4}
                  max={6}
                  value={form.config_balanza?.digitos_valor ?? 5}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      config_balanza: {
                        ...prev.config_balanza,
                        digitos_valor: Number(e.target.value) || 5,
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono font-bold outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Grilla semanal de Horarios */}
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 shadow-native space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <Clock className="w-4 h-4 text-[#002244]" />
            <h2 className="font-bold text-slate-900 text-sm">
              Horarios por día (hora Argentina)
            </h2>
          </div>

          <div className="space-y-2">
            {DAYS.map(({ key, label }) => {
              const cfg = form.horarios_apertura[key] || {
                abierto: true,
                apertura: "07:00",
                cierre: "15:00",
              };
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70"
                >
                  <label className="flex items-center gap-2 font-bold text-slate-800 w-28 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(cfg.abierto)}
                      onChange={(e) => updateDay(key, "abierto", e.target.checked)}
                      className="rounded"
                    />
                    <span>{label}</span>
                  </label>

                  {cfg.abierto ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={cfg.apertura}
                        onChange={(e) => updateDay(key, "apertura", e.target.value)}
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 font-mono font-bold text-slate-800 outline-none"
                      />
                      <span className="text-slate-400 font-bold">a</span>
                      <input
                        type="time"
                        value={cfg.cierre}
                        onChange={(e) => updateDay(key, "cierre", e.target.value)}
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 font-mono font-bold text-slate-800 outline-none"
                      />
                    </div>
                  ) : (
                    <span className="text-[11px] font-bold text-rose-600 px-2">
                      Cerrado todo el día
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="w-full mt-2 py-2.5 rounded-lg bg-[#002244] hover:bg-[#1e3b6c] text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? "Guardando cambios..." : "Guardar ajustes de sucursal"}</span>
          </button>
        </div>
      </form>

      {/* Sucursal Física Moreno (solo informativa en footer) + Redes Sociales */}
      <form
        onSubmit={handleSaveFooter}
        className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs"
      >
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 shadow-native space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <Store className="w-4 h-4 text-[#002244]" />
            <div>
              <h2 className="font-black text-slate-900 text-sm">
                Sucursal Física Moreno y Redes (Footer)
              </h2>
              <p className="text-[11px] text-slate-500">
                Guardado en PostgreSQL para el footer sin crear sucursal de envíos.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-bold text-slate-700 mb-1">
                Dirección Moreno
              </label>
              <input
                type="text"
                value={footerForm.sucursal_moreno.direccion}
                onChange={(e) =>
                  setFooterForm((prev) => ({
                    ...prev,
                    sucursal_moreno: {
                      ...prev.sucursal_moreno,
                      direccion: e.target.value,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                WhatsApp Moreno (solo números)
              </label>
              <input
                type="text"
                value={footerForm.sucursal_moreno.telefono_whatsapp}
                onChange={(e) =>
                  setFooterForm((prev) => ({
                    ...prev,
                    sucursal_moreno: {
                      ...prev.sucursal_moreno,
                      telefono_whatsapp: e.target.value,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono outline-none focus:bg-white focus:border-[#002244]"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Texto horario Moreno
              </label>
              <input
                type="text"
                value={footerForm.sucursal_moreno.horario_atencion}
                onChange={(e) =>
                  setFooterForm((prev) => ({
                    ...prev,
                    sucursal_moreno: {
                      ...prev.sucursal_moreno,
                      horario_atencion: e.target.value,
                    },
                  }))
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 outline-none focus:bg-white focus:border-[#002244]"
              />
            </div>
          </div>

          <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
            <span className="font-bold text-slate-800">
              Moreno operativa (desactivalo solo por feriado excepcional)
            </span>
            <input
              type="checkbox"
              checked={footerForm.sucursal_moreno.activa}
              onChange={(e) =>
                setFooterForm((prev) => ({
                  ...prev,
                  sucursal_moreno: {
                    ...prev.sucursal_moreno,
                    activa: e.target.checked,
                  },
                }))
              }
              className="size-4 rounded"
            />
          </label>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="font-black text-slate-800">Redes Sociales Oficiales</div>
            {[
              { key: "instagram", label: "Instagram" },
              { key: "facebook", label: "Facebook" },
              { key: "tiktok", label: "TikTok" },
            ].map((r) => (
              <div key={r.key} className="grid grid-cols-12 items-center gap-2">
                <label className="col-span-3 font-bold text-slate-600">
                  {r.label}
                </label>
                <input
                  type="url"
                  value={footerForm.redes[r.key] || ""}
                  onChange={(e) =>
                    setFooterForm((prev) => ({
                      ...prev,
                      redes: { ...prev.redes, [r.key]: e.target.value },
                    }))
                  }
                  className="col-span-9 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] outline-none focus:bg-white focus:border-[#002244]"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 shadow-native space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <Clock className="w-4 h-4 text-[#002244]" />
            <h2 className="font-bold text-slate-900 text-sm">
              Horarios automáticos Moreno (hora Argentina)
            </h2>
          </div>

          <div className="space-y-2">
            {DAYS.map(({ key, label }) => {
              const cfg = footerForm.sucursal_moreno.horarios_apertura[key] || {
                abierto: key !== "domingo",
                apertura: "06:00",
                cierre: "15:00",
              };
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70"
                >
                  <label className="flex items-center gap-2 font-bold text-slate-800 w-28 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(cfg.abierto)}
                      onChange={(e) =>
                        updateMorenoDay(key, "abierto", e.target.checked)
                      }
                      className="rounded"
                    />
                    <span>{label}</span>
                  </label>

                  {cfg.abierto ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={cfg.apertura}
                        onChange={(e) =>
                          updateMorenoDay(key, "apertura", e.target.value)
                        }
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 font-mono font-bold text-slate-800 outline-none"
                      />
                      <span className="text-slate-400 font-bold">a</span>
                      <input
                        type="time"
                        value={cfg.cierre}
                        onChange={(e) =>
                          updateMorenoDay(key, "cierre", e.target.value)
                        }
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 font-mono font-bold text-slate-800 outline-none"
                      />
                    </div>
                  ) : (
                    <span className="text-[11px] font-bold text-rose-600 px-2">
                      Cerrado todo el día
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={isSavingFooter}
            className="w-full mt-2 py-2.5 rounded-lg bg-[#002244] hover:bg-[#1e3b6c] text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>
              {isSavingFooter
                ? "Guardando Moreno y redes..."
                : "Guardar Moreno y redes"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
