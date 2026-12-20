// backend/src/services/stock.service.js
// Servicio centralizado de stock híbrido en vivo (Cámara <-> Mostrador <-> Sucursal Virtual)
const { emitirCambioStock, emitirCambioCatalogo } = require("../socket");

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Ajusta stock dentro de una transacción activa (dbClient) y devuelve el payload
 * para emitir por Socket.io luego del COMMIT.
 *
 * Reglas de negocio (Stock Híbrido):
 * - Productos 'estricto': llevan stock numérico en stock_sucursal. Si baja a <= 0,
 *   marca automáticamente catalogo.sin_stock = true (desaparece online). Si sube > 0
 *   (por ingreso o reversión), vuelve a habilitarlo (sin_stock = false).
 * - Productos 'desposte': también actualizan stock_sucursal si tienen stock cargado y
 *   dejan trazabilidad en movimientos_stock, pero si ya estaban en 0 no fuerzan
 *   sin_stock automáticamente en cada venta (se maneja con desposte/disponibilidad rápida
 *   o agotando en 1 click en mostrador). Si tenían stock cargado (> 0) y el descuento
 *   los llevó a <= 0, sí avisa/actualiza sin_stock cuando syncAutoOutOfStock = true.
 */
async function adjustStockTx(
  dbClient,
  {
    sucursalId = 1,
    catalogoId,
    deltaKg,
    tipo,
    ingresoId = null,
    referenciaTipo = "",
    referenciaId = null,
    nota = "",
    usuarioId = null,
    usuarioNombre = "",
    syncAutoOutOfStock = true,
  },
) {
  const catId = Number(catalogoId);
  const delta = round3(deltaKg);
  if (!Number.isInteger(catId) || catId <= 0 || delta === 0) {
    return null;
  }

  const catRes = await dbClient.query(
    `SELECT id, nombre_producto, modo_stock, sin_stock, precio, precio_mostrador, plu
     FROM catalogo
     WHERE id = $1
     LIMIT 1`,
    [catId],
  );
  if (catRes.rows.length === 0) return null;

  const producto = catRes.rows[0];
  const modoStock = producto.modo_stock || "desposte";

  // Asegurar fila en stock_sucursal con lock para evitar race conditions entre Caja 1, Caja 2 y Web
  await dbClient.query(
    `INSERT INTO stock_sucursal (sucursal_id, catalogo_id, stock_actual, stock_minimo)
     VALUES ($1, $2, 0, 0)
     ON CONFLICT (sucursal_id, catalogo_id) DO NOTHING`,
    [sucursalId, catId],
  );

  const curRes = await dbClient.query(
    `SELECT stock_actual, stock_minimo
     FROM stock_sucursal
     WHERE sucursal_id = $1 AND catalogo_id = $2
     FOR UPDATE`,
    [sucursalId, catId],
  );

  const prevStock = Number(curRes.rows[0]?.stock_actual || 0);
  const stockMinimo = Number(curRes.rows[0]?.stock_minimo || 0);
  // Evitar negativos absurdos en estricto? Permitimos piso en 0 en stock_actual
  // guardando el delta real en movimientos_stock para auditar faltantes.
  const rawNext = round3(prevStock + delta);
  const nextStock = rawNext < 0 ? 0 : rawNext;
  const stockInsuficiente = rawNext < 0;

  await dbClient.query(
    `UPDATE stock_sucursal
     SET stock_actual = $1, actualizado_en = NOW()
     WHERE sucursal_id = $2 AND catalogo_id = $3`,
    [nextStock, sucursalId, catId],
  );

  await dbClient.query(
    `INSERT INTO movimientos_stock (
       sucursal_id, catalogo_id, producto_nombre, ingreso_id, tipo,
       delta_kg, stock_resultante, referencia_tipo, referencia_id,
       nota, usuario_id, usuario_nombre
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      sucursalId,
      catId,
      producto.nombre_producto,
      ingresoId,
      tipo,
      delta,
      nextStock,
      referenciaTipo,
      referenciaId,
      nota || "",
      usuarioId,
      usuarioNombre || "",
    ],
  );

  let nextSinStock = Boolean(producto.sin_stock);
  let catalogoChanged = false;

  if (syncAutoOutOfStock) {
    if (modoStock === "estricto") {
      if (nextStock <= 0 && !nextSinStock) {
        nextSinStock = true;
        catalogoChanged = true;
      } else if (nextStock > 0 && delta > 0 && nextSinStock) {
        nextSinStock = false;
        catalogoChanged = true;
      }
    } else if (modoStock === "desposte") {
      // Si el corte de media res tenía stock cargado en cámara/mostrador (> 0) y se agotó a 0,
      // sincronizamos con online; si ya operaba en 0 abierto no forzamos bloqueo.
      if (prevStock > 0 && nextStock <= 0 && !nextSinStock) {
        nextSinStock = true;
        catalogoChanged = true;
      } else if (nextStock > 0 && delta > 0 && nextSinStock) {
        nextSinStock = false;
        catalogoChanged = true;
      }
    }
  }

  let updatedProduct = producto;
  if (catalogoChanged) {
    const upd = await dbClient.query(
      `UPDATE catalogo
       SET sin_stock = $1, actualizado_en = NOW()
       WHERE id = $2
       RETURNING *, NOT sin_stock AS en_stock`,
      [nextSinStock, catId],
    );
    if (upd.rows.length > 0) updatedProduct = upd.rows[0];
  }

  return {
    sucursal_id: sucursalId,
    catalogo_id: catId,
    producto_id: catId,
    nombre_producto: producto.nombre_producto,
    modo_stock: modoStock,
    stock_actual: nextStock,
    stock_minimo: stockMinimo,
    sin_stock: nextSinStock,
    en_stock: !nextSinStock,
    stock_insuficiente: stockInsuficiente,
    catalogo_changed: catalogoChanged,
    producto: updatedProduct,
  };
}

/**
 * Emite por Socket.io todos los cambios acumulados luego de hacer COMMIT.
 */
function emitStockUpdates(events) {
  if (!Array.isArray(events)) return;
  for (const ev of events) {
    if (!ev) continue;
    emitirCambioStock(ev.sucursal_id || 1, {
      producto_id: ev.catalogo_id,
      catalogo_id: ev.catalogo_id,
      sucursal_id: ev.sucursal_id || 1,
      stock_actual: ev.stock_actual,
      stock_minimo: ev.stock_minimo,
      sin_stock: ev.sin_stock,
      en_stock: ev.en_stock,
      modo_stock: ev.modo_stock,
    });
    if (ev.catalogo_changed && ev.producto) {
      emitirCambioCatalogo({ tipo: "stock", producto: ev.producto });
    }
  }
}

module.exports = {
  adjustStockTx,
  emitStockUpdates,
  round3,
};
