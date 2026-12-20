// backend/src/controllers/pos.controller.js
const pool = require("../db");
const { adjustStockTx, emitStockUpdates, round3 } = require("../services/stock.service");
const { emitirEventoPOS } = require("../socket");
const { DEFAULT_CONFIG_BALANZA } = require("../dbMigrations");

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const MEDIOS_MAP = {
  efectivo: "total_efectivo_esperado",
  mercadopago: "total_mp",
  mp: "total_mp",
  debito: "total_debito",
  credito: "total_credito",
  transferencia: "total_transferencia",
};

// GET /sucursales/:id/pos/estado
// Devuelve cajas abiertas/recientes, movimientos de caja, ventas del día, catálogo vivo y config balanza
const getPosEstado = async (req, res, next) => {
  try {
    const sucursalId = Number(req.params.id) || 1;

    const [sucRes, cajasRes, ventasRes, catalogoRes] = await Promise.all([
      pool.query(
        `SELECT id, nombre, slug, config_balanza
         FROM sucursales WHERE id = $1 LIMIT 1`,
        [sucursalId],
      ),
      pool.query(
        `SELECT *
         FROM caja_sesiones
         WHERE sucursal_id = $1
           AND (estado = 'abierta' OR abierta_en >= CURRENT_DATE - INTERVAL '3 days')
         ORDER BY CASE WHEN estado = 'abierta' THEN 0 ELSE 1 END, numero_caja ASC, abierta_en DESC
         LIMIT 20`,
        [sucursalId],
      ),
      pool.query(
        `SELECT v.*,
                COALESCE(
                  (
                    SELECT jsonb_agg(
                      jsonb_build_object(
                        'id', vi.id,
                        'catalogo_id', vi.catalogo_id,
                        'plu', vi.plu,
                        'nombre_producto', vi.nombre_producto,
                        'especie', vi.especie,
                        'cantidad_kg', vi.cantidad_kg,
                        'precio_kg_aplicado', vi.precio_kg_aplicado,
                        'subtotal', vi.subtotal,
                        'origen_lectura', vi.origen_lectura
                      ) ORDER BY vi.id ASC
                    )
                    FROM ventas_mostrador_items vi
                    WHERE vi.venta_id = v.id
                  ),
                  '[]'::jsonb
                ) AS items
         FROM ventas_mostrador v
         WHERE v.sucursal_id = $1
           AND v.creado_en >= (date_trunc('day', NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires') AT TIME ZONE 'America/Argentina/Buenos_Aires')
         ORDER BY v.creado_en DESC, v.id DESC
         LIMIT 150`,
        [sucursalId],
      ),
      pool.query(
        `SELECT c.id, c.nombre_producto, c.categoria, c.especie, c.unidad_medida,
                c.precio, c.precio_mostrador,
                COALESCE(c.precio_mostrador, c.precio)::numeric AS precio_efectivo_mostrador,
                c.plu, COALESCE(c.modo_stock, 'desposte') AS modo_stock,
                c.sin_stock, NOT c.sin_stock AS en_stock, c.imagen_url,
                COALESCE(ss.stock_actual, 0)::numeric AS stock_actual,
                COALESCE(ss.stock_minimo, 0)::numeric AS stock_minimo
         FROM catalogo c
         LEFT JOIN stock_sucursal ss ON ss.catalogo_id = c.id AND ss.sucursal_id = $1
         WHERE c.activo = true
         ORDER BY c.nombre_producto ASC`,
        [sucursalId],
      ),
    ]);

    const openIds = cajasRes.rows
      .filter((c) => c.estado === "abierta")
      .map((c) => c.id);
    let movsByCaja = {};
    if (openIds.length > 0) {
      const movsRes = await pool.query(
        `SELECT * FROM caja_movimientos
         WHERE caja_sesion_id = ANY($1::int[])
         ORDER BY creado_en DESC, id DESC`,
        [openIds],
      );
      for (const m of movsRes.rows) {
        if (!movsByCaja[m.caja_sesion_id]) movsByCaja[m.caja_sesion_id] = [];
        movsByCaja[m.caja_sesion_id].push({
          ...m,
          monto: Number(m.monto || 0),
        });
      }
    }

    const cajas = cajasRes.rows.map((c) => ({
      ...c,
      monto_inicial: Number(c.monto_inicial || 0),
      total_efectivo_esperado: Number(c.total_efectivo_esperado || 0),
      total_efectivo_real:
        c.total_efectivo_real !== null ? Number(c.total_efectivo_real) : null,
      diferencia: c.diferencia !== null ? Number(c.diferencia) : null,
      total_mp: Number(c.total_mp || 0),
      total_debito: Number(c.total_debito || 0),
      total_credito: Number(c.total_credito || 0),
      total_transferencia: Number(c.total_transferencia || 0),
      movimientos: movsByCaja[c.id] || [],
    }));

    return res.json({
      sucursal: sucRes.rows[0] || { id: sucursalId, nombre: "Luis Guillón" },
      config_balanza:
        sucRes.rows[0]?.config_balanza || DEFAULT_CONFIG_BALANZA,
      cajas_abiertas: cajas.filter((c) => c.estado === "abierta"),
      cajas_recientes: cajas,
      ventas_hoy: ventasRes.rows.map((v) => ({
        ...v,
        subtotal: Number(v.subtotal || 0),
        descuento: Number(v.descuento || 0),
        total: Number(v.total || 0),
      })),
      catalogo: catalogoRes.rows.map((p) => ({
        ...p,
        precio: Number(p.precio || 0),
        precio_mostrador:
          p.precio_mostrador !== null ? Number(p.precio_mostrador) : null,
        precio_efectivo_mostrador: Number(p.precio_efectivo_mostrador || 0),
        stock_actual: Number(p.stock_actual || 0),
        stock_minimo: Number(p.stock_minimo || 0),
      })),
    });
  } catch (error) {
    next(error);
  }
};

// POST /sucursales/:id/pos/caja/abrir
const abrirCaja = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const numeroCaja = Number(req.body?.numero_caja) === 2 ? 2 : 1;
  const nombreCaja =
    String(req.body?.nombre_caja || `Caja ${numeroCaja}`).trim().slice(0, 40);
  const montoInicial = Math.max(0, round2(req.body?.monto_inicial || 0));

  try {
    const existing = await pool.query(
      `SELECT id FROM caja_sesiones
       WHERE sucursal_id = $1 AND numero_caja = $2 AND estado = 'abierta'
       LIMIT 1`,
      [sucursalId, numeroCaja],
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: `La ${nombreCaja} ya tiene un turno abierto.`,
      });
    }

    const ins = await pool.query(
      `INSERT INTO caja_sesiones (
         sucursal_id, numero_caja, nombre_caja, cajera_id, cajera_nombre,
         estado, monto_inicial, total_efectivo_esperado
       )
       VALUES ($1, $2, $3, $4, $5, 'abierta', $6, $6)
       RETURNING *`,
      [
        sucursalId,
        numeroCaja,
        nombreCaja,
        req.user?.id || null,
        String(req.user?.nombre || "Cajera").trim().slice(0, 120),
        montoInicial,
      ],
    );

    const sesion = ins.rows[0];
    emitirEventoPOS(sucursalId, "pos_caja_actualizada", {
      tipo: "abierta",
      sesion,
    });
    return res.status(201).json(sesion);
  } catch (error) {
    next(error);
  }
};

// POST /sucursales/:id/pos/caja/:sesionId/movimiento
const registrarMovimientoCaja = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const sesionId = Number(req.params.sesionId);
  const tipo = ["ingreso_manual", "egreso_gasto", "retiro_administracion"].includes(
    String(req.body?.tipo),
  )
    ? String(req.body.tipo)
    : "egreso_gasto";
  const monto = round2(req.body?.monto);
  const descripcion = String(req.body?.descripcion || "").trim().slice(0, 240);

  if (!Number.isInteger(sesionId) || sesionId <= 0) {
    return res.status(400).json({ error: "Sesión de caja inválida." });
  }
  if (monto <= 0 || !descripcion) {
    return res.status(400).json({ error: "Monto mayor a 0 y motivo son obligatorios." });
  }

  const dbClient = await pool.connect();
  try {
    await dbClient.query("BEGIN");
    const sesRes = await dbClient.query(
      `SELECT * FROM caja_sesiones WHERE id = $1 AND sucursal_id = $2 FOR UPDATE`,
      [sesionId, sucursalId],
    );
    if (sesRes.rows.length === 0 || sesRes.rows[0].estado !== "abierta") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({ error: "La caja no está abierta." });
    }

    const ins = await dbClient.query(
      `INSERT INTO caja_movimientos (
         caja_sesion_id, sucursal_id, tipo, monto, descripcion, usuario_id, usuario_nombre
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        sesionId,
        sucursalId,
        tipo,
        monto,
        descripcion,
        req.user?.id || null,
        String(req.user?.nombre || "").trim().slice(0, 120),
      ],
    );

    const deltaEfectivo = tipo === "ingreso_manual" ? monto : -monto;
    const upd = await dbClient.query(
      `UPDATE caja_sesiones
       SET total_efectivo_esperado = total_efectivo_esperado + $1
       WHERE id = $2
       RETURNING *`,
      [deltaEfectivo, sesionId],
    );

    await dbClient.query("COMMIT");
    emitirEventoPOS(sucursalId, "pos_caja_actualizada", {
      tipo: "movimiento",
      sesion: upd.rows[0],
    });
    return res.status(201).json({ movimiento: ins.rows[0], sesion: upd.rows[0] });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sucursales/:id/pos/caja/:sesionId/cerrar
const cerrarCaja = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const sesionId = Number(req.params.sesionId);
  const efectivoReal = Math.max(0, round2(req.body?.total_efectivo_real ?? 0));
  const notasCierre = String(req.body?.notas_cierre || "").trim().slice(0, 500);

  if (!Number.isInteger(sesionId) || sesionId <= 0) {
    return res.status(400).json({ error: "Sesión de caja inválida." });
  }

  const dbClient = await pool.connect();
  try {
    await dbClient.query("BEGIN");
    const sesRes = await dbClient.query(
      `SELECT * FROM caja_sesiones WHERE id = $1 AND sucursal_id = $2 FOR UPDATE`,
      [sesionId, sucursalId],
    );
    if (sesRes.rows.length === 0) {
      await dbClient.query("ROLLBACK");
      return res.status(404).json({ error: "Sesión de caja no encontrada." });
    }
    const ses = sesRes.rows[0];
    if (ses.estado !== "abierta") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({ error: "Esta caja ya fue cerrada." });
    }

    const esperado = round2(ses.total_efectivo_esperado);
    const diferencia = round2(efectivoReal - esperado);

    const upd = await dbClient.query(
      `UPDATE caja_sesiones
       SET estado = 'cerrada',
           total_efectivo_real = $1,
           diferencia = $2,
           notas_cierre = $3,
           cerrada_en = NOW()
       WHERE id = $4
       RETURNING *`,
      [efectivoReal, diferencia, notasCierre, sesionId],
    );

    await dbClient.query("COMMIT");
    emitirEventoPOS(sucursalId, "pos_caja_actualizada", {
      tipo: "cerrada",
      sesion: upd.rows[0],
    });
    return res.json(upd.rows[0]);
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sucursales/:id/pos/ventas
// Registra una venta física de mostrador, suma a caja y descuenta stock en vivo (sin trabar cobro)
const createVentaMostrador = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const body = req.body || {};
  const numeroCaja = Number(body.numero_caja) === 2 ? 2 : 1;
  const items = Array.isArray(body.items) ? body.items : [];
  const descuento = Math.max(0, round2(body.descuento || 0));
  const notas = String(body.notas || "").trim().slice(0, 240);

  if (items.length === 0) {
    return res.status(400).json({ error: "Agregá al menos un producto al ticket." });
  }

  const dbClient = await pool.connect();
  const stockEvents = [];

  try {
    await dbClient.query("BEGIN");

    // Buscar sesión de caja abierta para ese número de caja
    let cajaSesion = null;
    if (body.caja_sesion_id) {
      const cRes = await dbClient.query(
        `SELECT * FROM caja_sesiones
         WHERE id = $1 AND sucursal_id = $2 AND estado = 'abierta'
         FOR UPDATE`,
        [Number(body.caja_sesion_id), sucursalId],
      );
      if (cRes.rows.length > 0) cajaSesion = cRes.rows[0];
    }
    if (!cajaSesion) {
      const cRes = await dbClient.query(
        `SELECT * FROM caja_sesiones
         WHERE sucursal_id = $1 AND numero_caja = $2 AND estado = 'abierta'
         ORDER BY abierta_en DESC LIMIT 1
         FOR UPDATE`,
        [sucursalId, numeroCaja],
      );
      if (cRes.rows.length > 0) cajaSesion = cRes.rows[0];
    }

    if (!cajaSesion) {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({
        error: `Abrí un turno en Caja ${numeroCaja} antes de cobrar.`,
      });
    }

    // Procesar ítems validando precios contra catálogo si tienen catalogo_id
    const processedItems = [];
    let subtotalCalc = 0;

    for (const raw of items) {
      const cantidadKg = Math.max(0.005, round3(raw.cantidad_kg || 1));
      const catId = raw.catalogo_id ? Number(raw.catalogo_id) : null;
      let nombre = String(raw.nombre_producto || "Producto mostrador").trim().slice(0, 160);
      let especie = String(raw.especie || "").trim().slice(0, 60);
      let plu = String(raw.plu || "").trim().slice(0, 12);
      let precioKg = round2(raw.precio_kg_aplicado || 0);

      if (catId) {
        const catRes = await dbClient.query(
          `SELECT id, nombre_producto, especie, plu, precio, precio_mostrador
           FROM catalogo WHERE id = $1 LIMIT 1`,
          [catId],
        );
        if (catRes.rows.length > 0) {
          const c = catRes.rows[0];
          nombre = c.nombre_producto;
          especie = c.especie || "";
          plu = c.plu || plu;
          if (precioKg <= 0) {
            precioKg = round2(c.precio_mostrador ?? c.precio ?? 0);
          }
        }
      }

      const itemSubtotal =
        raw.subtotal && Number(raw.subtotal) > 0
          ? round2(raw.subtotal)
          : Math.round(cantidadKg * precioKg);

      subtotalCalc = round2(subtotalCalc + itemSubtotal);
      processedItems.push({
        catalogo_id: catId,
        plu,
        nombre_producto: nombre,
        especie,
        cantidad_kg: cantidadKg,
        precio_kg_aplicado: precioKg,
        subtotal: itemSubtotal,
        origen_lectura:
          raw.origen_lectura === "barcode_balanza" ? "barcode_balanza" : "manual",
        codigo_barras_raw: String(raw.codigo_barras_raw || "").slice(0, 40),
      });
    }

    const totalFinal = Math.max(0, round2(subtotalCalc - descuento));

    // Normalizar pagos (único o pago mixto)
    let pagosDetalle = [];
    if (Array.isArray(body.pagos_detalle) && body.pagos_detalle.length > 0) {
      pagosDetalle = body.pagos_detalle
        .map((p) => ({
          medio: String(p.medio || "efectivo").toLowerCase(),
          monto: Math.max(0, round2(p.monto)),
        }))
        .filter((p) => p.monto > 0);
    }
    if (pagosDetalle.length === 0) {
      pagosDetalle = [
        {
          medio: String(body.medio_pago || "efectivo").toLowerCase(),
          monto: totalFinal,
        },
      ];
    }

    const medioPrincipal =
      pagosDetalle.length > 1 ? "mixto" : pagosDetalle[0].medio;

    const seqRes = await dbClient.query(
      `SELECT COALESCE(MAX(numero_ticket), 0) + 1 AS next_ticket
       FROM ventas_mostrador WHERE sucursal_id = $1`,
      [sucursalId],
    );
    const numeroTicket = Number(seqRes.rows[0]?.next_ticket || 1);

    const cajeraId = req.user?.id || null;
    const cajeraNombre = String(req.user?.nombre || "Cajera").trim().slice(0, 120);

    const ventaIns = await dbClient.query(
      `INSERT INTO ventas_mostrador (
         sucursal_id, caja_sesion_id, numero_caja, numero_ticket,
         cajera_id, cajera_nombre, medio_pago, pagos_detalle,
         subtotal, descuento, total, estado, notas
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,'completada',$12)
       RETURNING *`,
      [
        sucursalId,
        cajaSesion.id,
        numeroCaja,
        numeroTicket,
        cajeraId,
        cajeraNombre,
        medioPrincipal,
        JSON.stringify(pagosDetalle),
        subtotalCalc,
        descuento,
        totalFinal,
        notas,
      ],
    );

    const venta = ventaIns.rows[0];
    const alertasStock = [];

    for (const it of processedItems) {
      await dbClient.query(
        `INSERT INTO ventas_mostrador_items (
           venta_id, catalogo_id, plu, nombre_producto, especie,
           cantidad_kg, precio_kg_aplicado, subtotal, origen_lectura, codigo_barras_raw
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          venta.id,
          it.catalogo_id,
          it.plu,
          it.nombre_producto,
          it.especie,
          it.cantidad_kg,
          it.precio_kg_aplicado,
          it.subtotal,
          it.origen_lectura,
          it.codigo_barras_raw,
        ],
      );

      if (it.catalogo_id) {
        const ev = await adjustStockTx(dbClient, {
          sucursalId,
          catalogoId: it.catalogo_id,
          deltaKg: -it.cantidad_kg,
          tipo: "venta_mostrador",
          referenciaTipo: "venta_mostrador",
          referenciaId: venta.id,
          nota: `POS Caja ${numeroCaja} Ticket #${numeroTicket}`,
          usuarioId: cajeraId,
          usuarioNombre: cajeraNombre,
        });
        if (ev) {
          stockEvents.push(ev);
          if (ev.stock_insuficiente || ev.sin_stock) {
            alertasStock.push({
              producto: ev.nombre_producto,
              stock_actual: ev.stock_actual,
              sin_stock: ev.sin_stock,
            });
          }
        }
      }
    }

    // Actualizar totales acumulados de la sesión de caja
    const deltas = {
      total_efectivo_esperado: 0,
      total_mp: 0,
      total_debito: 0,
      total_credito: 0,
      total_transferencia: 0,
    };
    for (const pago of pagosDetalle) {
      const col = MEDIOS_MAP[pago.medio] || "total_efectivo_esperado";
      deltas[col] = round2(deltas[col] + pago.monto);
    }

    const cajaUpd = await dbClient.query(
      `UPDATE caja_sesiones
       SET total_efectivo_esperado = total_efectivo_esperado + $1,
           total_mp = total_mp + $2,
           total_debito = total_debito + $3,
           total_credito = total_credito + $4,
           total_transferencia = total_transferencia + $5
       WHERE id = $6
       RETURNING *`,
      [
        deltas.total_efectivo_esperado,
        deltas.total_mp,
        deltas.total_debito,
        deltas.total_credito,
        deltas.total_transferencia,
        cajaSesion.id,
      ],
    );

    await dbClient.query("COMMIT");

    emitStockUpdates(stockEvents);
    emitirEventoPOS(sucursalId, "pos_venta_registrada", {
      venta: { ...venta, items: processedItems },
      sesion: cajaUpd.rows[0],
    });

    return res.status(201).json({
      venta: { ...venta, total: Number(venta.total), items: processedItems },
      sesion: cajaUpd.rows[0],
      alertas_stock: alertasStock,
    });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sucursales/:id/pos/ventas/:ventaId/anular
const anularVentaMostrador = async (req, res, next) => {
  const sucursalId = Number(req.params.id) || 1;
  const ventaId = Number(req.params.ventaId);
  if (!Number.isInteger(ventaId) || ventaId <= 0) {
    return res.status(400).json({ error: "ID de ticket inválido." });
  }

  const dbClient = await pool.connect();
  const stockEvents = [];

  try {
    await dbClient.query("BEGIN");

    const vRes = await dbClient.query(
      `SELECT * FROM ventas_mostrador WHERE id = $1 AND sucursal_id = $2 FOR UPDATE`,
      [ventaId, sucursalId],
    );
    if (vRes.rows.length === 0) {
      await dbClient.query("ROLLBACK");
      return res.status(404).json({ error: "Ticket no encontrado." });
    }
    const venta = vRes.rows[0];
    if (venta.estado === "anulada") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({ error: "Este ticket ya estaba anulado." });
    }

    await dbClient.query(
      `UPDATE ventas_mostrador SET estado = 'anulada' WHERE id = $1`,
      [ventaId],
    );

    // Revertir stock de todos los ítems
    const itemsRes = await dbClient.query(
      `SELECT * FROM ventas_mostrador_items WHERE venta_id = $1`,
      [ventaId],
    );
    for (const it of itemsRes.rows) {
      if (!it.catalogo_id) continue;
      const ev = await adjustStockTx(dbClient, {
        sucursalId,
        catalogoId: it.catalogo_id,
        deltaKg: Number(it.cantidad_kg || 0),
        tipo: "anulacion",
        referenciaTipo: "venta_mostrador",
        referenciaId: ventaId,
        nota: `Anulación Ticket POS #${venta.numero_ticket}`,
        usuarioId: req.user?.id || null,
        usuarioNombre: String(req.user?.nombre || "").trim().slice(0, 120),
      });
      if (ev) stockEvents.push(ev);
    }

    // Revertir totales de caja si sigue abierta
    if (venta.caja_sesion_id) {
      const sesRes = await dbClient.query(
        `SELECT id, estado FROM caja_sesiones WHERE id = $1 FOR UPDATE`,
        [venta.caja_sesion_id],
      );
      if (sesRes.rows[0]?.estado === "abierta") {
        const pagos = Array.isArray(venta.pagos_detalle)
          ? venta.pagos_detalle
          : [{ medio: venta.medio_pago, monto: Number(venta.total || 0) }];
        const deltas = {
          total_efectivo_esperado: 0,
          total_mp: 0,
          total_debito: 0,
          total_credito: 0,
          total_transferencia: 0,
        };
        for (const p of pagos) {
          const col = MEDIOS_MAP[String(p.medio || "").toLowerCase()] || "total_efectivo_esperado";
          deltas[col] = round2(deltas[col] + Number(p.monto || 0));
        }
        await dbClient.query(
          `UPDATE caja_sesiones
           SET total_efectivo_esperado = total_efectivo_esperado - $1,
               total_mp = total_mp - $2,
               total_debito = total_debito - $3,
               total_credito = total_credito - $4,
               total_transferencia = total_transferencia - $5
           WHERE id = $6`,
          [
            deltas.total_efectivo_esperado,
            deltas.total_mp,
            deltas.total_debito,
            deltas.total_credito,
            deltas.total_transferencia,
            venta.caja_sesion_id,
          ],
        );
      }
    }

    await dbClient.query("COMMIT");
    emitStockUpdates(stockEvents);
    emitirEventoPOS(sucursalId, "pos_venta_anulada", { venta_id: ventaId });
    return res.json({ anulada: true, id: ventaId });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

module.exports = {
  getPosEstado,
  abrirCaja,
  registrarMovimientoCaja,
  cerrarCaja,
  createVentaMostrador,
  anularVentaMostrador,
};
