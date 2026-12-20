// admin/src/utils/barcodeEan13.js
// Parser configurable de etiquetas EAN-13 emitidas por balanzas comerciales
// (Systel Cuora / Kretz Report NX / LT) + feedback sonoro corto "pip".

export const DEFAULT_CONFIG_BALANZA = {
  prefijo_peso: "20",
  prefijo_importe: "21",
  digitos_plu: 5,
  digitos_valor: 5,
  modo_default: "peso",
};

const normalizePlu = (raw) => {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.replace(/^0+/, "") || digits;
};

/**
 * Busca el producto del catálogo por PLU (comparando con o sin ceros a la izquierda)
 */
export function findProductByPlu(catalogo, rawPlu) {
  if (!Array.isArray(catalogo) || !rawPlu) return null;
  const target = normalizePlu(rawPlu);
  const rawClean = String(rawPlu).trim();

  return (
    catalogo.find((p) => {
      if (!p.plu) return false;
      const pClean = String(p.plu).trim();
      return pClean === rawClean || normalizePlu(pClean) === target;
    }) ||
    // Fallback si cargaron el ID como PLU en pruebas
    catalogo.find((p) => String(p.id) === target) ||
    null
  );
}

/**
 * Parsea un código escaneado (EAN-13 de balanza o PLU manual).
 * Formato estándar Argentina (13 dígitos):
 * [Prefijo 2 dígitos][PLU 4 o 5 dígitos][Valor 5 dígitos (gramos o centavos/pesos)][DV 1 dígito]
 */
export function parseScaleBarcode(rawCode, catalogo = [], config = DEFAULT_CONFIG_BALANZA) {
  const cfg = { ...DEFAULT_CONFIG_BALANZA, ...(config || {}) };
  const digits = String(rawCode || "").replace(/\D/g, "");

  if (!digits) {
    return { ok: false, error: "Código vacío." };
  }

  // Caso 1: Código EAN-13 completo (12 o 13 dígitos) con prefijo de balanza
  if (digits.length === 13 || digits.length === 12) {
    const prefijo = digits.slice(0, 2);
    const isPeso = prefijo === String(cfg.prefijo_peso || "20");
    const isImporte = prefijo === String(cfg.prefijo_importe || "21");

    if (isPeso || isImporte) {
      const lenPlu = Math.min(6, Math.max(4, Number(cfg.digitos_plu) || 5));
      const lenVal = Math.min(6, Math.max(4, Number(cfg.digitos_valor) || 5));

      const rawPlu = digits.slice(2, 2 + lenPlu);
      const rawVal = digits.slice(2 + lenPlu, 2 + lenPlu + lenVal);
      const valNum = parseInt(rawVal, 10);

      const product = findProductByPlu(catalogo, rawPlu);
      if (!product) {
        return {
          ok: false,
          plu: rawPlu,
          error: `No se encontró ningún producto con PLU ${rawPlu}.`,
        };
      }

      const precioKg = Number(product.precio_mostrador ?? product.precio ?? 0);
      if (isPeso) {
        // 5 dígitos en gramos (ej. 01250 = 1.250 kg)
        const kg = Math.round((valNum / 1000) * 1000) / 1000;
        const subtotal = Math.round(kg * precioKg);
        return {
          ok: true,
          mode: "barcode_peso",
          product,
          plu: rawPlu,
          cantidad_kg: kg > 0 ? kg : 0.1,
          precio_kg_aplicado: precioKg,
          subtotal,
          raw: digits,
        };
      } else {
        // Prefijo importe: 5 dígitos en pesos o centavos según magnitud (en AR suelen ser pesos enteros o /100)
        // Si valNum > 0 calculamos kg estimado contra precio mostrador
        const importe = valNum;
        const kg =
          precioKg > 0 ? Math.max(0.01, Math.round((importe / precioKg) * 1000) / 1000) : 1;
        return {
          ok: true,
          mode: "barcode_importe",
          product,
          plu: rawPlu,
          cantidad_kg: kg,
          precio_kg_aplicado: precioKg,
          subtotal: importe,
          raw: digits,
        };
      }
    }
  }

  // Caso 2: Ingreso rápido por PLU directo (1 a 6 dígitos)
  if (digits.length <= 6) {
    const product = findProductByPlu(catalogo, digits);
    if (product) {
      const precioKg = Number(product.precio_mostrador ?? product.precio ?? 0);
      return {
        ok: true,
        mode: "plu_directo",
        product,
        plu: product.plu || digits,
        cantidad_kg: 1,
        precio_kg_aplicado: precioKg,
        subtotal: Math.round(precioKg),
        raw: digits,
      };
    }
  }

  return {
    ok: false,
    error: `Código "${rawCode}" no coincide con el formato de balanza ni con un PLU cargado.`,
  };
}

/**
 * Feedback sonoro breve ("pip") al escanear bolsa o cobrar ticket
 */
export function playScanBeep(ok = true) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = ok ? "sine" : "sawtooth";
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(ok ? 1180 : 280, now);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (ok ? 0.09 : 0.22));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (ok ? 0.1 : 0.24));
  } catch {
    // Audio no disponible
  }
}
