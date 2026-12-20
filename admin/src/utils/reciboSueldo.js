// admin/src/utils/reciboSueldo.js
// Generador de comprobante de sueldo profesional estilo factura A4 (WebP / JPG)
// y resumen de texto estructurado para WhatsApp.

const fmtArs = (n) =>
  "$ " +
  Math.round(Number(n || 0)).toLocaleString("es-AR", {
    maximumFractionDigits: 0,
  });

export const formatShortDate = (dateStr) => {
  if (!dateStr) return "—";
  const str = String(dateStr).slice(0, 10);
  const parts = str.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export const formatFullDate = (dateStr) => {
  if (!dateStr) return "—";
  const str = String(dateStr).slice(0, 10);
  const parts = str.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("es-AR");
};

export const TIPO_MOV_LABEL = {
  adelanto_dinero: "Adelanto",
  descuento_carne: "Carne",
  bono: "Bono / Extra",
  otro_descuento: "Descuento",
};

/**
 * Construye texto limpio, claro y profesional para copiar y pegar en WhatsApp
 * siguiendo la voz de Abastecedora Valette (sin clichés ni emojis excesivos).
 */
export function buildWhatsAppResumen(empleado, periodo) {
  if (!empleado || !periodo) return "";

  const nombreLinea = empleado.apodo
    ? `${empleado.nombre} (${empleado.apodo.toUpperCase()})`
    : empleado.nombre;
  const sucursal = empleado.sucursal_nombre || "Luis Guillón";
  const movs = Array.isArray(periodo.movimientos) ? periodo.movimientos : [];
  const totalDescontado =
    Number(periodo.total_adelantos || 0) + Number(periodo.total_descuentos_carne || 0);
  const totalBonos = Number(periodo.total_bonos || 0);
  const sueldoBase = Number(periodo.sueldo_base_congelado || 0);
  const saldoNeto = Number(periodo.saldo_neto || 0);

  const lines = [
    "*ABASTECEDORA VALETTE*",
    `Resumen de sueldo — ${periodo.titulo_periodo}`,
    `Sucursal: ${sucursal}`,
    `Empleado: *${nombreLinea}*`,
    `Estado: ${periodo.estado === "liquidado" ? "Liquidado" : "Período en curso"}`,
    "--------------------------------",
    `Sueldo base: *${fmtArs(sueldoBase)}*`,
  ];

  if (totalBonos > 0) {
    lines.push(`Bonos / Extras: +${fmtArs(totalBonos)}`);
  }

  lines.push("");
  if (movs.length === 0) {
    lines.push("Sin adelantos ni descuentos registrados.");
  } else {
    lines.push("*Detalle de movimientos:*");
    for (const m of movs) {
      const fecha = formatShortDate(m.fecha);
      const signo = m.tipo === "bono" ? "+" : "-";
      const detalleCarne =
        m.tipo === "descuento_carne" && m.producto_nombre
          ? `${m.producto_nombre}${m.cantidad_kg ? ` (${Number(m.cantidad_kg).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg)` : ""}`
          : "";
      const medio = m.origen_fondo || TIPO_MOV_LABEL[m.tipo] || "Movimiento";
      const extra = [detalleCarne, m.observacion].filter(Boolean).join(" · ");
      lines.push(
        `• ${fecha} | ${signo}${fmtArs(m.monto)} | ${medio}${extra ? ` (${extra})` : ""}`,
      );
    }
  }

  lines.push("--------------------------------");
  lines.push(`Total descontado: *-${fmtArs(totalDescontado)}*`);
  lines.push(
    `${periodo.estado === "liquidado" ? "Saldo liquidado" : "Saldo a cobrar"}: *${fmtArs(saldoNeto)}*`,
  );

  if (periodo.estado === "liquidado" && periodo.medio_pago_liquidacion) {
    lines.push(`Medio de pago saldo: ${periodo.medio_pago_liquidacion}`);
  }
  if (periodo.notas) {
    lines.push(`Nota: ${periodo.notas}`);
  }

  return lines.join("\n");
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx, text, maxWidth) {
  const str = String(text || "");
  if (ctx.measureText(str).width <= maxWidth) return str;
  let cut = str;
  while (cut.length > 1 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

/**
 * Renderiza un recibo estilo factura A4 (1240 x 1754 px o altura extendida si hay muchos ítems)
 * en un <canvas> offscreen y devuelve un Blob en WebP o JPEG listo para descargar o compartir.
 */
export async function generateReciboImageBlob(
  empleado,
  periodo,
  format = "webp",
) {
  const movs = Array.isArray(periodo.movimientos) ? periodo.movimientos : [];
  const W = 1240;
  const extraRows = Math.max(0, movs.length - 12);
  const H = 1754 + extraRows * 58;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  const FONT_SANS =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const FONT_MONO =
    '"JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace';

  // Fondo blanco hoja A4
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  // Marco sutil perimetral
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 36, 36, W - 72, H - 72, 24);
  ctx.stroke();

  // Banda superior corporativa (#002244)
  ctx.save();
  drawRoundedRect(ctx, 36, 36, W - 72, 188, 24);
  ctx.clip();
  ctx.fillStyle = "#002244";
  ctx.fillRect(36, 36, W - 72, 188);
  // Acento rojo Valette en base de cabecera
  ctx.fillStyle = "#c53030";
  ctx.fillRect(36, 214, W - 72, 10);
  ctx.restore();

  // Monograma AV
  ctx.fillStyle = "#ffffff";
  drawRoundedRect(ctx, 76, 78, 76, 76, 18);
  ctx.fill();
  ctx.fillStyle = "#002244";
  ctx.font = `900 34px ${FONT_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("AV", 114, 118);

  // Marca izquierda
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.font = `900 34px ${FONT_SANS}`;
  ctx.fillText("ABASTECEDORA VALETTE", 174, 114);
  ctx.fillStyle = "#cbd5e1";
  ctx.font = `600 18px ${FONT_SANS}`;
  const sucursalNombre = empleado.sucursal_nombre || "Luis Guillón";
  ctx.fillText(
    `Sucursal ${sucursalNombre}  ·  Comprobante Interno de Liquidación`,
    174,
    146,
  );

  // Meta derecha en cabecera
  const compNum = `LS-${String(periodo.id || 0).padStart(4, "0")}`;
  ctx.textAlign = "right";
  ctx.fillStyle = "#94a3b8";
  ctx.font = `700 16px ${FONT_SANS}`;
  ctx.fillText("COMPROBANTE N°", W - 76, 98);
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 28px ${FONT_MONO}`;
  ctx.fillText(compNum, W - 76, 132);
  ctx.fillStyle = "#cbd5e1";
  ctx.font = `500 16px ${FONT_SANS}`;
  ctx.fillText(
    `Emitido: ${new Date().toLocaleDateString("es-AR")}`,
    W - 76,
    162,
  );

  // Tarjeta de datos del empleado + Sueldo Base
  const cardY = 264;
  const cardH = 192;
  ctx.fillStyle = "#f8fafc";
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 76, cardY, W - 152, cardH, 20);
  ctx.fill();
  ctx.stroke();

  // Columna izquierda: Empleado
  ctx.textAlign = "left";
  ctx.fillStyle = "#64748b";
  ctx.font = `700 15px ${FONT_SANS}`;
  ctx.fillText("TITULAR", 110, cardY + 42);

  ctx.fillStyle = "#0f172a";
  ctx.font = `900 36px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, empleado.nombre || "Empleado", 540), 110, cardY + 86);

  // Pill de apodo + período + estado
  let pillX = 110;
  const pillY = cardY + 114;
  if (empleado.apodo) {
    const apodoText = empleado.apodo.toUpperCase();
    ctx.font = `800 17px ${FONT_SANS}`;
    const pw = ctx.measureText(apodoText).width + 28;
    ctx.fillStyle = "#002244";
    drawRoundedRect(ctx, pillX, pillY, pw, 36, 10);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillText(apodoText, pillX + 14, pillY + 24);
    pillX += pw + 12;
  }

  const periodoTag = String(periodo.titulo_periodo || "Período actual");
  ctx.font = `700 17px ${FONT_SANS}`;
  const perW = ctx.measureText(periodoTag).width + 28;
  ctx.fillStyle = "#e2e8f0";
  drawRoundedRect(ctx, pillX, pillY, perW, 36, 10);
  ctx.fill();
  ctx.fillStyle = "#1e293b";
  ctx.fillText(periodoTag, pillX + 14, pillY + 24);
  pillX += perW + 12;

  const estadoLabel =
    periodo.estado === "liquidado" ? "LIQUIDADO" : "EN CURSO";
  ctx.font = `800 15px ${FONT_SANS}`;
  const estW = ctx.measureText(estadoLabel).width + 26;
  ctx.fillStyle = periodo.estado === "liquidado" ? "#dcfce7" : "#fef3c7";
  drawRoundedRect(ctx, pillX, pillY, estW, 36, 10);
  ctx.fill();
  ctx.fillStyle = periodo.estado === "liquidado" ? "#166534" : "#92400e";
  ctx.fillText(estadoLabel, pillX + 13, pillY + 24);

  // Fechas período abajo
  ctx.fillStyle = "#64748b";
  ctx.font = `500 15px ${FONT_SANS}`;
  const rangoText = periodo.fecha_fin
    ? `Período: ${formatFullDate(periodo.fecha_inicio)} al ${formatFullDate(periodo.fecha_fin)}`
    : `Inicio de período: ${formatFullDate(periodo.fecha_inicio)}`;
  ctx.fillText(rangoText, 110, cardY + 174);

  // Separador vertical
  ctx.strokeStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.moveTo(W - 410, cardY + 26);
  ctx.lineTo(W - 410, cardY + cardH - 26);
  ctx.stroke();

  // Columna derecha: Sueldo Base
  ctx.textAlign = "right";
  ctx.fillStyle = "#64748b";
  ctx.font = `700 15px ${FONT_SANS}`;
  ctx.fillText("SUELDO BASE DEL PERÍODO", W - 110, cardY + 52);

  ctx.fillStyle = "#002244";
  ctx.font = `900 44px ${FONT_SANS}`;
  ctx.fillText(fmtArs(periodo.sueldo_base_congelado), W - 110, cardY + 110);

  ctx.fillStyle = "#64748b";
  ctx.font = `600 16px ${FONT_SANS}`;
  const freqMap = {
    mensual: "Liquidación mensual",
    quincenal: "Liquidación quincenal",
    semanal: "Liquidación semanal",
  };
  ctx.fillText(
    freqMap[empleado.frecuencia_pago] || "Liquidación mensual",
    W - 110,
    cardY + 148,
  );

  // Título de tabla
  let y = cardY + cardH + 54;
  ctx.textAlign = "left";
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 22px ${FONT_SANS}`;
  ctx.fillText("DETALLE DE ADELANTOS Y DESCUENTOS", 76, y);
  ctx.textAlign = "right";
  ctx.fillStyle = "#64748b";
  ctx.font = `600 16px ${FONT_SANS}`;
  ctx.fillText(
    `${movs.length} ${movs.length === 1 ? "movimiento" : "movimientos"}`,
    W - 76,
    y,
  );

  // Encabezado de tabla
  y += 22;
  const tableX = 76;
  const tableW = W - 152;
  ctx.fillStyle = "#0f172a";
  drawRoundedRect(ctx, tableX, y, tableW, 50, 12);
  ctx.fill();

  const colFecha = tableX + 24;
  const colConcepto = tableX + 150;
  const colModo = tableX + 610;
  const colMonto = tableX + tableW - 24;

  ctx.fillStyle = "#ffffff";
  ctx.font = `700 15px ${FONT_SANS}`;
  ctx.textAlign = "left";
  ctx.fillText("FECHA", colFecha, y + 31);
  ctx.fillText("CONCEPTO / DETALLE", colConcepto, y + 31);
  ctx.fillText("MODO / ORIGEN", colModo, y + 31);
  ctx.textAlign = "right";
  ctx.fillText("MONTO", colMonto, y + 31);

  y += 58;

  if (movs.length === 0) {
    ctx.fillStyle = "#f8fafc";
    drawRoundedRect(ctx, tableX, y, tableW, 88, 12);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = "#64748b";
    ctx.font = `600 19px ${FONT_SANS}`;
    ctx.fillText(
      "Sin adelantos ni descuentos registrados en este período.",
      W / 2,
      y + 52,
    );
    y += 108;
  } else {
    movs.forEach((m, idx) => {
      const rowH = 58;
      if (idx % 2 === 1) {
        ctx.fillStyle = "#f8fafc";
        drawRoundedRect(ctx, tableX, y, tableW, rowH, 8);
        ctx.fill();
      }
      ctx.strokeStyle = "#f1f5f9";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tableX + 10, y + rowH);
      ctx.lineTo(tableX + tableW - 10, y + rowH);
      ctx.stroke();

      // Fecha
      ctx.textAlign = "left";
      ctx.fillStyle = "#334155";
      ctx.font = `700 19px ${FONT_MONO}`;
      ctx.fillText(formatShortDate(m.fecha), colFecha, y + 36);

      // Concepto / detalle
      const baseTipo = TIPO_MOV_LABEL[m.tipo] || "Movimiento";
      const carneStr =
        m.tipo === "descuento_carne" && m.producto_nombre
          ? `${m.producto_nombre}${m.cantidad_kg ? ` (${Number(m.cantidad_kg).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg)` : ""}`
          : "";
      const detalleTexto = [baseTipo, carneStr, m.observacion]
        .filter(Boolean)
        .join(" · ");

      ctx.fillStyle = "#0f172a";
      ctx.font = `600 19px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, detalleTexto, 440), colConcepto, y + 36);

      // Modo / origen
      ctx.fillStyle = "#475569";
      ctx.font = `600 18px ${FONT_SANS}`;
      ctx.fillText(
        truncateText(ctx, m.origen_fondo || "—", 240),
        colModo,
        y + 36,
      );

      // Monto
      ctx.textAlign = "right";
      const isBono = m.tipo === "bono";
      ctx.fillStyle = isBono ? "#15803d" : "#0f172a";
      ctx.font = `800 21px ${FONT_MONO}`;
      ctx.fillText(
        `${isBono ? "+ " : ""}${fmtArs(m.monto)}`,
        colMonto,
        y + 36,
      );

      y += rowH;
    });
    y += 24;
  }

  // Bloque Resumen Financiero (espejo limpio del cálculo del papel)
  const summaryTop = Math.max(y + 16, H - 520);
  const boxX = W - 640;
  const boxW = 564;

  const totalAdelantos = Number(periodo.total_adelantos || 0);
  const totalCarne = Number(periodo.total_descuentos_carne || 0);
  const totalBonos = Number(periodo.total_bonos || 0);
  const totalDescontado = totalAdelantos + totalCarne;
  const sueldoBase = Number(periodo.sueldo_base_congelado || 0);
  const saldoNeto = Number(periodo.saldo_neto || 0);

  // Notas a la izquierda del resumen
  if (periodo.notas) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#64748b";
    ctx.font = `700 15px ${FONT_SANS}`;
    ctx.fillText("OBSERVACIONES", 76, summaryTop + 22);
    ctx.fillStyle = "#334155";
    ctx.font = `500 17px ${FONT_SANS}`;
    const words = String(periodo.notas).split(" ");
    let line = "";
    let noteY = summaryTop + 52;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > 480) {
        ctx.fillText(line, 76, noteY);
        line = w;
        noteY += 26;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, 76, noteY);
  }

  // Caja resumen derecha
  const rowsSummary = [
    { label: "Sueldo base", value: fmtArs(sueldoBase), color: "#0f172a" },
    ...(totalBonos > 0
      ? [{ label: "Bonos / Extras", value: `+ ${fmtArs(totalBonos)}`, color: "#15803d" }]
      : []),
    {
      label: "Total adelantos de dinero",
      value: `- ${fmtArs(totalAdelantos)}`,
      color: "#b91c1c",
    },
    ...(totalCarne > 0
      ? [
          {
            label: "Total descuentos de carne",
            value: `- ${fmtArs(totalCarne)}`,
            color: "#b91c1c",
          },
        ]
      : []),
    {
      label: "Subtotal descontado",
      value: `- ${fmtArs(totalDescontado)}`,
      color: "#334155",
      bold: true,
    },
  ];

  const boxInnerH = rowsSummary.length * 46 + 132;
  ctx.fillStyle = "#f8fafc";
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, boxX, summaryTop, boxW, boxInnerH, 20);
  ctx.fill();
  ctx.stroke();

  let sy = summaryTop + 42;
  for (const row of rowsSummary) {
    ctx.textAlign = "left";
    ctx.fillStyle = row.bold ? "#0f172a" : "#475569";
    ctx.font = `${row.bold ? "800" : "600"} 19px ${FONT_SANS}`;
    ctx.fillText(row.label, boxX + 28, sy);

    ctx.textAlign = "right";
    ctx.fillStyle = row.color;
    ctx.font = `${row.bold ? "800" : "700"} 21px ${FONT_MONO}`;
    ctx.fillText(row.value, boxX + boxW - 28, sy);
    sy += 44;
  }

  // Banner destacado final (Saldo Neto a Cobrar / Liquidado)
  const netY = sy + 6;
  ctx.fillStyle = "#002244";
  drawRoundedRect(ctx, boxX + 18, netY, boxW - 36, 92, 16);
  ctx.fill();

  // Resalte superior estilo marcador amarillo sutil
  ctx.fillStyle = "#facc15";
  drawRoundedRect(ctx, boxX + 34, netY + 18, 8, 56, 4);
  ctx.fill();

  ctx.textAlign = "left";
  ctx.fillStyle = "#cbd5e1";
  ctx.font = `700 15px ${FONT_SANS}`;
  ctx.fillText(
    periodo.estado === "liquidado" ? "SALDO LIQUIDADO" : "SALDO NETO A COBRAR",
    boxX + 58,
    netY + 38,
  );
  if (periodo.estado === "liquidado" && periodo.medio_pago_liquidacion) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = `500 14px ${FONT_SANS}`;
    ctx.fillText(
      `Pago: ${periodo.medio_pago_liquidacion}`,
      boxX + 58,
      netY + 66,
    );
  }

  ctx.textAlign = "right";
  ctx.fillStyle = "#fef08a";
  ctx.font = `900 40px ${FONT_MONO}`;
  ctx.fillText(fmtArs(saldoNeto), boxX + boxW - 38, netY + 62);

  // Pie de página con firmas
  const footerY = H - 124;
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1.5;

  // Firma administración
  ctx.beginPath();
  ctx.moveTo(100, footerY);
  ctx.lineTo(440, footerY);
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = "#64748b";
  ctx.font = `600 15px ${FONT_SANS}`;
  ctx.fillText("Administración — Abastecedora Valette", 270, footerY + 26);

  // Firma empleado
  ctx.beginPath();
  ctx.moveTo(W - 440, footerY);
  ctx.lineTo(W - 100, footerY);
  ctx.stroke();
  ctx.fillText(
    `Conformidad — ${empleado.nombre || "Empleado"}`,
    W - 270,
    footerY + 26,
  );

  // Pie institucional
  ctx.textAlign = "center";
  ctx.fillStyle = "#94a3b8";
  ctx.font = `500 14px ${FONT_SANS}`;
  ctx.fillText(
    "Valette OS · Documento interno de liquidación de haberes y adelantos",
    W / 2,
    H - 56,
  );

  const mime = format === "jpg" || format === "jpeg" ? "image/jpeg" : "image/webp";
  const quality = 0.94;

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error("No se pudo generar la imagen del comprobante."));
        else resolve(blob);
      },
      mime,
      quality,
    );
  });
}

export async function downloadReciboImage(empleado, periodo, format = "webp") {
  const blob = await generateReciboImageBlob(empleado, periodo, format);
  const ext = format === "jpg" || format === "jpeg" ? "jpg" : "webp";
  const safeName = String(empleado.apodo || empleado.nombre || "empleado")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/(^-|-$)/g, "");
  const safePer = String(periodo.titulo_periodo || "periodo")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/(^-|-$)/g, "");
  const fileName = `recibo-${safeName}-${safePer}.${ext}`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return fileName;
}

export async function shareReciboImage(empleado, periodo) {
  const blob = await generateReciboImageBlob(empleado, periodo, "jpg");
  const safeName = String(empleado.apodo || empleado.nombre || "empleado")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-");
  const file = new File([blob], `recibo-${safeName}.jpg`, {
    type: "image/jpeg",
  });

  if (
    typeof navigator !== "undefined" &&
    navigator.canShare &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({
      title: `Resumen de sueldo — ${empleado.nombre}`,
      text: `Resumen ${periodo.titulo_periodo} — Abastecedora Valette`,
      files: [file],
    });
    return true;
  }
  return false;
}
