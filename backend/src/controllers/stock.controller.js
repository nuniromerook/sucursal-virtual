// backend/src/controllers/stock.controller.js
const pool = require("../db");
const { adjustStockTx, emitStockUpdates, round3 } = require("../services/stock.service");

// GET /sucursales/:id/stock
// Devuelve el inventario en vivo (cámara + mostrador + web) de una sucursal
const getStockSucursal = async (req, res, next) => {
  try {
    const sucursalId = Number(req.params.id) || 1;

    const [itemsRes, camaraRes, movsRes] = await Promise.all([
      pool.query(
        `SELECT
           c.id,
           c.nombre_producto,
           c.categoria,
           c.especie,
           c.unidad_medida,
           c.precio,
           c.precio_mostrador,
           COALESCE(c.precio_mostrador, c.precio)::numeric AS precio_efectivo_mostrador,
           c.plu,
           COALESCE(c.modo_stock, 'desposte') AS modo_stock,
           c.sin_stock,
           NOT c.sin_stock AS en_stock,
           c.activo,
           COALESCE(ss.stock_actual, 0)::numeric AS stock_actual,
           COALESCE(ss.stock_minimo, 0)::numeric AS stock_minimo,
           ss.actualizado_en AS stock_actualizado_en
         FROM catalogo c
         LEFT JOIN stock_sucursal ss
           ON ss.catalogo_id = c.id AND ss.sucursal_id = $1
         WHERE c.activo = true
         ORDER BY c.nombre_producto ASC`,
        [sucursalId],
      ),
      pool.query(
        `SELECT
           rubro,
           COUNT(id)::int AS lotes_mes,
           COALESCE(SUM(kg_balanza), 0)::numeric AS kg_ingresados_mes
         FROM ingresos_mercaderia
         WHERE sucursal_id = $1 AND creado_en >= NOW() - INTERVAL '30 days'
         GROUP BY rubro
         ORDER BY kg_ingresados_mes DESC`,
        [sucursalId],
      ),
      pool.query(
        `SELECT id, catalogo_id, producto_nombre, ingreso_id, tipo,
                delta_kg, stock_resultante, referencia_tipo, referencia_id,
                nota, usuario_nombre, creado_en
         FROM movimientos_stock
         WHERE sucursal_id = $1
         ORDER BY creado_en DESC, id DESC
         LIMIT 80`,
        [sucursalId],
      ),
    ]);

    const items = itemsRes.rows.map((r) => ({
      ...r,
      precio: Number(r.precio || 0),
      precio_mostrador: r.precio_mostrador !== null ? Number(r.precio_mostrador) : null,
      precio_efectivo_mostrador: Number(r.precio_efectivo_mostrador || 0),
      stock_actual: Number(r.stock_actual || 0),
      stock_minimo: Number(r.stock_minimo || 0),
    }));

    const resumen = {
      total_productos: items.length,
      agotados: items.filter((i) => i.sin_stock).length,
      stock_bajo: items.filter(
        (i) =>
          !i.sin_stock &&
          i.stock_minimo > 0 &&
          i.stock_actual <= i.stock_minimo,
      ).length,
      kg_registrados: round3(
        items.reduce((sum, i) => sum + (Number(i.stock_actual) || 0), 0),
      ),
      camara_rubros_mes: camaraRes.rows.map((r) => ({
        rubro: r.rubro,
        lotes_mes: Number(r.lotes_mes || 0),
        kg_ingresados_mes: round3(r.kg_ingresados_mes),
      })),
    };

    return res.json({
      sucursal_id: sucursalId,
      resumen,
      items,
      movimientos: movsRes.rows.map((m) => ({
        ...m,
        delta_kg: Number(m.delta_kg || 0),
        stock_resultante:
          m.stock_resultante !== null ? Number(m.stock_resultante) : null,
      })),
    });
  } catch (error) {
    next(error);
  }
};

// POST /sucursales/:id/stock/ajuste
// Permite ajuste relativo (delta_kg), seteo absoluto (nuevo_stock), cambio de stock_minimo o merma
const ajustarStock = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const body = req.body || {};
  const catalogoId = Number(body.catalogo_id);
  if (!Number.isInteger(catalogoId) || catalogoId <= 0) {
    return res.status(400).json({ error: "Producto inválido." });
  }

  const tipo = ["ajuste_manual", "merma", "desposte", "ingreso_compra"].includes(
    String(body.tipo),
  )
    ? String(body.tipo)
    : "ajuste_manual";
  const nota = String(body.nota || "").trim().slice(0, 240);
  const hasNuevoStock =
    body.nuevo_stock !== undefined && body.nuevo_stock !== null && body.nuevo_stock !== "";
  const hasDelta =
    body.delta_kg !== undefined && body.delta_kg !== null && body.delta_kg !== "";
  const hasMinimo =
    body.stock_minimo !== undefined && body.stock_minimo !== null && body.stock_minimo !== "";

  const dbClient = await pool.connect();
  const events = [];

  try {
    await dbClient.query("BEGIN");

    await dbClient.query(
      `INSERT INTO stock_sucursal (sucursal_id, catalogo_id, stock_actual, stock_minimo)
       VALUES ($1, $2, 0, 0)
       ON CONFLICT (sucursal_id, catalogo_id) DO NOTHING`,
      [sucursalId, catalogoId],
    );

    if (hasMinimo) {
      await dbClient.query(
        `UPDATE stock_sucursal
         SET stock_minimo = $1, actualizado_en = NOW()
         WHERE sucursal_id = $2 AND catalogo_id = $3`,
        [Math.max(0, round3(body.stock_minimo)), sucursalId, catalogoId],
      );
    }

    let delta = 0;
    if (hasNuevoStock) {
      const cur = await dbClient.query(
        `SELECT stock_actual FROM stock_sucursal WHERE sucursal_id = $1 AND catalogo_id = $2`,
        [sucursalId, catalogoId],
      );
      const prev = Number(cur.rows[0]?.stock_actual || 0);
      delta = round3(Math.max(0, Number(body.nuevo_stock) || 0) - prev);
    } else if (hasDelta) {
      delta = round3(body.delta_kg);
      if (tipo === "merma" && delta > 0) delta = -delta;
    }

    let ev = null;
    if (delta !== 0) {
      ev = await adjustStockTx(dbClient, {
        sucursalId,
        catalogoId,
        deltaKg: delta,
        tipo,
        nota: nota || (tipo === "merma" ? "Merma registrada en mostrador/cámara" : "Ajuste manual"),
        usuarioId: req.user?.id || null,
        usuarioNombre: String(req.user?.nombre || "").trim().slice(0, 120),
      });
      if (ev) events.push(ev);
    }

    await dbClient.query("COMMIT");
    emitStockUpdates(events);

    return res.json({
      ok: true,
      cambio: ev,
    });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sucursales/:id/stock/desposte
// Registra un parte de desposte (bajada de media res / lote a múltiples cortes en 1 transacción)
const registrarDesposte = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const { ingreso_id = null, nota = "", items = [] } = req.body || {};

  if (!Array.isArray(items) || items.length === 0) {
    return res
      .status(400)
      .json({ error: "Cargá al menos un corte con kilos para registrar el desposte." });
  }

  const dbClient = await pool.connect();
  const events = [];

  try {
    await dbClient.query("BEGIN");

    for (const row of items) {
      const catId = Number(row.catalogo_id);
      const kg = round3(row.kg);
      if (!Number.isInteger(catId) || catId <= 0 || kg <= 0) continue;

      const ev = await adjustStockTx(dbClient, {
        sucursalId,
        catalogoId: catId,
        deltaKg: kg,
        tipo: "desposte",
        ingresoId: ingreso_id ? Number(ingreso_id) : null,
        nota: String(nota || "Parte de desposte a mostrador").slice(0, 240),
        usuarioId: req.user?.id || null,
        usuarioNombre: String(req.user?.nombre || "").trim().slice(0, 120),
      });
      if (ev) events.push(ev);
    }

    await dbClient.query("COMMIT");
    emitStockUpdates(events);

    return res.status(201).json({
      ok: true,
      cortes_actualizados: events.length,
      cambios: events,
    });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

module.exports = {
  getStockSucursal,
  ajustarStock,
  registrarDesposte,
};
