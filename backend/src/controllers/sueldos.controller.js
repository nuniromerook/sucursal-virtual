// backend/src/controllers/sueldos.controller.js
const pool = require("../db");
const { adjustStockTx, emitStockUpdates } = require("../services/stock.service");

const VALID_TIPOS = [
  "adelanto_dinero",
  "descuento_carne",
  "bono",
  "otro_descuento",
];

const MESES_AR = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const defaultTituloPeriodo = (frecuencia = "mensual") => {
  const now = new Date();
  const mes = MESES_AR[now.getMonth()];
  const anio = now.getFullYear();
  if (frecuencia === "quincenal") {
    const q = now.getDate() <= 15 ? "1ra Quincena" : "2da Quincena";
    return `${q} ${mes} ${anio}`;
  }
  if (frecuencia === "semanal") {
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    return `Semana del ${dd}/${mm}/${anio}`;
  }
  return `${mes} ${anio}`;
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Recalcula totales de un período dentro de la transacción activa
 */
async function recalculatePeriodoTx(dbClient, periodoId) {
  const perRes = await dbClient.query(
    `SELECT * FROM empleado_periodos_sueldo WHERE id = $1 FOR UPDATE`,
    [periodoId],
  );
  if (perRes.rows.length === 0) return null;

  const per = perRes.rows[0];
  const sumsRes = await dbClient.query(
    `SELECT
       COALESCE(SUM(CASE WHEN tipo IN ('adelanto_dinero', 'otro_descuento') THEN monto ELSE 0 END), 0) AS total_adelantos,
       COALESCE(SUM(CASE WHEN tipo = 'descuento_carne' THEN monto ELSE 0 END), 0) AS total_descuentos_carne,
       COALESCE(SUM(CASE WHEN tipo = 'bono' THEN monto ELSE 0 END), 0) AS total_bonos
     FROM empleado_movimientos
     WHERE periodo_id = $1`,
    [periodoId],
  );

  const totalAdelantos = round2(sumsRes.rows[0]?.total_adelantos);
  const totalCarne = round2(sumsRes.rows[0]?.total_descuentos_carne);
  const totalBonos = round2(sumsRes.rows[0]?.total_bonos);
  const sueldoBase = round2(per.sueldo_base_congelado);
  const saldoNeto = round2(sueldoBase + totalBonos - totalAdelantos - totalCarne);

  const upd = await dbClient.query(
    `UPDATE empleado_periodos_sueldo
     SET total_adelantos = $1,
         total_descuentos_carne = $2,
         total_bonos = $3,
         saldo_neto = $4,
         actualizado_en = NOW()
     WHERE id = $5
     RETURNING *`,
    [totalAdelantos, totalCarne, totalBonos, saldoNeto, periodoId],
  );
  return upd.rows[0];
}

/**
 * Obtiene la cuenta completa de sueldos de un empleado (períodos + movimientos)
 */
async function fetchCuentaEmpleado(empleadoId) {
  const empRes = await pool.query(
    `SELECT e.id, e.nombre, e.apodo, e.rol, e.email, e.telefono, e.sucursal_id, e.activo,
            COALESCE(e.sueldo_base, 0)::numeric AS sueldo_base,
            COALESCE(e.frecuencia_pago, 'mensual') AS frecuencia_pago,
            COALESCE(e.dia_cierre_habitual, 1)::int AS dia_cierre_habitual,
            s.nombre AS sucursal_nombre
     FROM empleados e
     LEFT JOIN sucursales s ON s.id = e.sucursal_id
     WHERE e.id = $1
     LIMIT 1`,
    [empleadoId],
  );

  if (empRes.rows.length === 0) return null;
  const empleado = empRes.rows[0];

  const periodosRes = await pool.query(
    `SELECT *
     FROM empleado_periodos_sueldo
     WHERE empleado_id = $1
     ORDER BY CASE WHEN estado = 'abierto' THEN 0 ELSE 1 END, creado_en DESC, id DESC
     LIMIT 36`,
    [empleadoId],
  );

  const periodoIds = periodosRes.rows.map((p) => p.id);
  let movsByPeriodo = {};
  if (periodoIds.length > 0) {
    const movsRes = await pool.query(
      `SELECT m.*,
              c.unidad_medida AS producto_unidad
       FROM empleado_movimientos m
       LEFT JOIN catalogo c ON c.id = m.catalogo_id
       WHERE m.periodo_id = ANY($1::int[])
       ORDER BY m.fecha ASC, m.id ASC`,
      [periodoIds],
    );
    for (const m of movsRes.rows) {
      if (!movsByPeriodo[m.periodo_id]) movsByPeriodo[m.periodo_id] = [];
      movsByPeriodo[m.periodo_id].push(m);
    }
  }

  const periodos = periodosRes.rows.map((p) => ({
    ...p,
    sueldo_base_congelado: Number(p.sueldo_base_congelado || 0),
    total_adelantos: Number(p.total_adelantos || 0),
    total_descuentos_carne: Number(p.total_descuentos_carne || 0),
    total_bonos: Number(p.total_bonos || 0),
    saldo_neto: Number(p.saldo_neto || 0),
    movimientos: (movsByPeriodo[p.id] || []).map((m) => ({
      ...m,
      monto: Number(m.monto || 0),
      cantidad_kg: m.cantidad_kg !== null ? Number(m.cantidad_kg) : null,
    })),
  }));

  return {
    empleado: {
      ...empleado,
      sueldo_base: Number(empleado.sueldo_base || 0),
    },
    periodo_abierto: periodos.find((p) => p.estado === "abierto") || null,
    periodos,
  };
}

// GET /empleados/me/sueldos (Autogestión privada del empleado logueado)
const getMisSueldos = async (req, res, next) => {
  try {
    const empleadoId = Number(req.user?.id);
    if (!empleadoId) {
      return res.status(401).json({ error: "Sesión de empleado no válida." });
    }
    const cuenta = await fetchCuentaEmpleado(empleadoId);
    if (!cuenta) {
      return res.status(404).json({ error: "Empleado no encontrado." });
    }
    return res.json(cuenta);
  } catch (error) {
    next(error);
  }
};

// GET /empleados/:id/sueldos (Sol / Admin / Encargado)
const getSueldosEmpleado = async (req, res, next) => {
  try {
    const empleadoId = Number(req.params.id);
    if (!Number.isInteger(empleadoId) || empleadoId <= 0) {
      return res.status(400).json({ error: "ID de empleado inválido." });
    }
    const cuenta = await fetchCuentaEmpleado(empleadoId);
    if (!cuenta) {
      return res.status(404).json({ error: "Empleado no encontrado." });
    }
    return res.json(cuenta);
  } catch (error) {
    next(error);
  }
};

// POST /empleados/:id/sueldos/periodos (Abrir un nuevo recibo/período)
const createPeriodoSueldo = async (req, res, next) => {
  const empleadoId = Number(req.params.id);
  if (!Number.isInteger(empleadoId) || empleadoId <= 0) {
    return res.status(400).json({ error: "ID de empleado inválido." });
  }

  try {
    const empRes = await pool.query(
      `SELECT id, sucursal_id, sueldo_base, frecuencia_pago
       FROM empleados WHERE id = $1 LIMIT 1`,
      [empleadoId],
    );
    if (empRes.rows.length === 0) {
      return res.status(404).json({ error: "Empleado no encontrado." });
    }
    const emp = empRes.rows[0];

    const body = req.body || {};
    const titulo =
      String(body.titulo_periodo || "").trim().slice(0, 80) ||
      defaultTituloPeriodo(emp.frecuencia_pago);
    const fechaInicio = body.fecha_inicio || new Date().toISOString().slice(0, 10);
    const fechaFin = body.fecha_fin || null;
    const sueldoBase =
      body.sueldo_base_congelado !== undefined && body.sueldo_base_congelado !== ""
        ? Math.max(0, round2(body.sueldo_base_congelado))
        : Math.max(0, round2(emp.sueldo_base));
    const notas = String(body.notas || "").trim().slice(0, 500);

    const ins = await pool.query(
      `INSERT INTO empleado_periodos_sueldo (
         sucursal_id, empleado_id, titulo_periodo, fecha_inicio, fecha_fin,
         sueldo_base_congelado, saldo_neto, estado, notas
       )
       VALUES ($1, $2, $3, $4, $5, $6, $6, 'abierto', $7)
       RETURNING *`,
      [
        emp.sucursal_id || 1,
        empleadoId,
        titulo,
        fechaInicio,
        fechaFin,
        sueldoBase,
        notas,
      ],
    );

    return res.status(201).json({
      ...ins.rows[0],
      sueldo_base_congelado: Number(ins.rows[0].sueldo_base_congelado || 0),
      saldo_neto: Number(ins.rows[0].saldo_neto || 0),
      movimientos: [],
    });
  } catch (error) {
    next(error);
  }
};

// PUT /sueldos/periodos/:periodoId
const updatePeriodoSueldo = async (req, res, next) => {
  const periodoId = Number(req.params.periodoId);
  if (!Number.isInteger(periodoId) || periodoId <= 0) {
    return res.status(400).json({ error: "ID de período inválido." });
  }

  const dbClient = await pool.connect();
  try {
    await dbClient.query("BEGIN");
    const existing = await dbClient.query(
      `SELECT * FROM empleado_periodos_sueldo WHERE id = $1 FOR UPDATE`,
      [periodoId],
    );
    if (existing.rows.length === 0) {
      await dbClient.query("ROLLBACK");
      return res.status(404).json({ error: "Período no encontrado." });
    }
    const per = existing.rows[0];
    if (per.estado !== "abierto") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({
        error: "Este período ya está liquidado. Reabrilo si necesitás modificarlo.",
      });
    }

    const body = req.body || {};
    const titulo =
      body.titulo_periodo !== undefined
        ? String(body.titulo_periodo).trim().slice(0, 80) || per.titulo_periodo
        : per.titulo_periodo;
    const sueldoBase =
      body.sueldo_base_congelado !== undefined && body.sueldo_base_congelado !== ""
        ? Math.max(0, round2(body.sueldo_base_congelado))
        : Number(per.sueldo_base_congelado || 0);
    const fechaInicio = body.fecha_inicio || per.fecha_inicio;
    const fechaFin = body.fecha_fin !== undefined ? body.fecha_fin || null : per.fecha_fin;
    const notas =
      body.notas !== undefined ? String(body.notas).trim().slice(0, 500) : per.notas;

    await dbClient.query(
      `UPDATE empleado_periodos_sueldo
       SET titulo_periodo = $1,
           sueldo_base_congelado = $2,
           fecha_inicio = $3,
           fecha_fin = $4,
           notas = $5,
           actualizado_en = NOW()
       WHERE id = $6`,
      [titulo, sueldoBase, fechaInicio, fechaFin, notas, periodoId],
    );

    const updated = await recalculatePeriodoTx(dbClient, periodoId);
    await dbClient.query("COMMIT");
    return res.json(updated);
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sueldos/periodos/:periodoId/movimientos
const createMovimientoSueldo = async (req, res, next) => {
  const periodoId = Number(req.params.periodoId);
  if (!Number.isInteger(periodoId) || periodoId <= 0) {
    return res.status(400).json({ error: "ID de período inválido." });
  }

  const body = req.body || {};
  const tipo = VALID_TIPOS.includes(String(body.tipo))
    ? String(body.tipo)
    : "adelanto_dinero";
  const monto = round2(body.monto);
  if (monto <= 0) {
    return res.status(400).json({ error: "El monto debe ser mayor a 0." });
  }

  const fecha = body.fecha || new Date().toISOString().slice(0, 10);
  const origenFondo =
    String(body.origen_fondo || "").trim().slice(0, 60) ||
    (tipo === "descuento_carne" ? "Consumo Carne" : "Efectivo Caja");
  const afectaCaja =
    tipo === "adelanto_dinero" &&
    (body.afecta_caja === true ||
      origenFondo.toLowerCase().includes("efectivo caja"));
  const catalogoId =
    body.catalogo_id && Number(body.catalogo_id) > 0
      ? Number(body.catalogo_id)
      : null;
  const cantidadKg =
    body.cantidad_kg !== undefined && body.cantidad_kg !== null && body.cantidad_kg !== ""
      ? Math.max(0, Number(body.cantidad_kg) || 0)
      : null;
  let productoNombre = String(body.producto_nombre || "").trim().slice(0, 160);
  const observacion = String(body.observacion || "").trim().slice(0, 240);
  const cajaSesionIdReq =
    body.caja_sesion_id && Number(body.caja_sesion_id) > 0
      ? Number(body.caja_sesion_id)
      : null;

  const dbClient = await pool.connect();
  const stockEvents = [];

  try {
    await dbClient.query("BEGIN");

    const perRes = await dbClient.query(
      `SELECT p.*, e.nombre AS empleado_nombre, e.apodo AS empleado_apodo
       FROM empleado_periodos_sueldo p
       JOIN empleados e ON e.id = p.empleado_id
       WHERE p.id = $1
       FOR UPDATE OF p`,
      [periodoId],
    );
    if (perRes.rows.length === 0) {
      await dbClient.query("ROLLBACK");
      return res.status(404).json({ error: "Período no encontrado." });
    }
    const per = perRes.rows[0];
    if (per.estado !== "abierto") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({
        error: "No se pueden agregar movimientos a un período liquidado.",
      });
    }

    if (catalogoId && !productoNombre) {
      const catRes = await dbClient.query(
        `SELECT nombre_producto FROM catalogo WHERE id = $1 LIMIT 1`,
        [catalogoId],
      );
      if (catRes.rows.length > 0) {
        productoNombre = catRes.rows[0].nombre_producto;
      }
    }

    const regId = req.user?.id || null;
    const regNombre = String(req.user?.nombre || "").trim().slice(0, 120);

    const insMov = await dbClient.query(
      `INSERT INTO empleado_movimientos (
         periodo_id, sucursal_id, empleado_id, fecha, tipo, monto,
         origen_fondo, afecta_caja, catalogo_id, producto_nombre,
         cantidad_kg, observacion, registrado_por_id, registrado_por_nombre
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [
        periodoId,
        per.sucursal_id,
        per.empleado_id,
        fecha,
        tipo,
        monto,
        origenFondo,
        afectaCaja,
        catalogoId,
        productoNombre,
        cantidadKg,
        observacion,
        regId,
        regNombre,
      ],
    );

    const mov = insMov.rows[0];
    let cajaVinculada = false;
    let cajaMovimientoId = null;

    // Si es adelanto en Efectivo Caja, impactar en la sesión de caja abierta de la sucursal
    if (afectaCaja) {
      let cajaRes;
      if (cajaSesionIdReq) {
        cajaRes = await dbClient.query(
          `SELECT id, numero_caja, nombre_caja
           FROM caja_sesiones
           WHERE id = $1 AND sucursal_id = $2 AND estado = 'abierta'
           LIMIT 1`,
          [cajaSesionIdReq, per.sucursal_id],
        );
      } else {
        cajaRes = await dbClient.query(
          `SELECT id, numero_caja, nombre_caja
           FROM caja_sesiones
           WHERE sucursal_id = $1 AND estado = 'abierta'
           ORDER BY numero_caja ASC, abierta_en DESC
           LIMIT 1`,
          [per.sucursal_id],
        );
      }

      if (cajaRes.rows.length > 0) {
        const caja = cajaRes.rows[0];
        const alias = per.empleado_apodo
          ? `${per.empleado_nombre} (${per.empleado_apodo})`
          : per.empleado_nombre;
        const desc = `Adelanto sueldo: ${alias}${observacion ? ` — ${observacion}` : ""}`.slice(0, 240);

        const insCaja = await dbClient.query(
          `INSERT INTO caja_movimientos (
             caja_sesion_id, sucursal_id, tipo, monto, descripcion,
             empleado_movimiento_id, usuario_id, usuario_nombre
           )
           VALUES ($1, $2, 'adelanto_empleado', $3, $4, $5, $6, $7)
           RETURNING id`,
          [caja.id, per.sucursal_id, monto, desc, mov.id, regId, regNombre],
        );
        cajaMovimientoId = insCaja.rows[0].id;
        cajaVinculada = true;

        await dbClient.query(
          `UPDATE empleado_movimientos SET caja_movimiento_id = $1 WHERE id = $2`,
          [cajaMovimientoId, mov.id],
        );
        await dbClient.query(
          `UPDATE caja_sesiones
           SET total_efectivo_esperado = total_efectivo_esperado - $1
           WHERE id = $2`,
          [monto, caja.id],
        );
      }
    }

    // Si es descuento de carne vinculado a producto y kilos, descontar stock en vivo
    if (tipo === "descuento_carne" && catalogoId && cantidadKg && cantidadKg > 0) {
      const alias = per.empleado_apodo || per.empleado_nombre;
      const ev = await adjustStockTx(dbClient, {
        sucursalId: per.sucursal_id,
        catalogoId,
        deltaKg: -cantidadKg,
        tipo: "consumo_empleado",
        referenciaTipo: "empleado_movimiento",
        referenciaId: mov.id,
        nota: `Consumo personal: ${alias}`,
        usuarioId: regId,
        usuarioNombre: regNombre,
      });
      if (ev) stockEvents.push(ev);
    }

    const periodoActualizado = await recalculatePeriodoTx(dbClient, periodoId);
    await dbClient.query("COMMIT");

    emitStockUpdates(stockEvents);

    return res.status(201).json({
      movimiento: {
        ...mov,
        monto: Number(mov.monto),
        cantidad_kg: mov.cantidad_kg !== null ? Number(mov.cantidad_kg) : null,
        caja_movimiento_id: cajaMovimientoId,
      },
      periodo: periodoActualizado,
      caja_vinculada: cajaVinculada,
      stock_descontado: stockEvents.length > 0,
    });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// DELETE /sueldos/movimientos/:movId
const deleteMovimientoSueldo = async (req, res, next) => {
  const movId = Number(req.params.movId);
  if (!Number.isInteger(movId) || movId <= 0) {
    return res.status(400).json({ error: "ID de movimiento inválido." });
  }

  const dbClient = await pool.connect();
  const stockEvents = [];

  try {
    await dbClient.query("BEGIN");

    const movRes = await dbClient.query(
      `SELECT m.*, p.estado AS periodo_estado
       FROM empleado_movimientos m
       JOIN empleado_periodos_sueldo p ON p.id = m.periodo_id
       WHERE m.id = $1
       FOR UPDATE OF m`,
      [movId],
    );
    if (movRes.rows.length === 0) {
      await dbClient.query("ROLLBACK");
      return res.status(404).json({ error: "Movimiento no encontrado." });
    }
    const mov = movRes.rows[0];
    if (mov.periodo_estado !== "abierto") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({
        error: "No podés eliminar movimientos de un período ya liquidado.",
      });
    }

    // Revertir egreso de caja si estaba vinculado y la caja sigue abierta
    if (mov.caja_movimiento_id) {
      const cmRes = await dbClient.query(
        `SELECT cm.id, cm.caja_sesion_id, cm.monto, cs.estado
         FROM caja_movimientos cm
         JOIN caja_sesiones cs ON cs.id = cm.caja_sesion_id
         WHERE cm.id = $1`,
        [mov.caja_movimiento_id],
      );
      if (cmRes.rows.length > 0) {
        const cm = cmRes.rows[0];
        if (cm.estado === "abierta") {
          await dbClient.query(
            `UPDATE caja_sesiones
             SET total_efectivo_esperado = total_efectivo_esperado + $1
             WHERE id = $2`,
            [cm.monto, cm.caja_sesion_id],
          );
        }
        await dbClient.query(`DELETE FROM caja_movimientos WHERE id = $1`, [cm.id]);
      }
    }

    // Revertir descuento de stock si era carne
    if (
      mov.tipo === "descuento_carne" &&
      mov.catalogo_id &&
      Number(mov.cantidad_kg) > 0
    ) {
      const ev = await adjustStockTx(dbClient, {
        sucursalId: mov.sucursal_id,
        catalogoId: mov.catalogo_id,
        deltaKg: Number(mov.cantidad_kg),
        tipo: "anulacion",
        referenciaTipo: "empleado_movimiento",
        referenciaId: mov.id,
        nota: "Reversión consumo personal eliminado",
        usuarioId: req.user?.id || null,
        usuarioNombre: String(req.user?.nombre || "").trim().slice(0, 120),
      });
      if (ev) stockEvents.push(ev);
    }

    await dbClient.query(`DELETE FROM empleado_movimientos WHERE id = $1`, [movId]);
    const periodoActualizado = await recalculatePeriodoTx(dbClient, mov.periodo_id);

    await dbClient.query("COMMIT");
    emitStockUpdates(stockEvents);

    return res.json({ deleted: true, periodo: periodoActualizado });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sueldos/periodos/:periodoId/liquidar
const liquidarPeriodoSueldo = async (req, res, next) => {
  const periodoId = Number(req.params.periodoId);
  if (!Number.isInteger(periodoId) || periodoId <= 0) {
    return res.status(400).json({ error: "ID de período inválido." });
  }

  const body = req.body || {};
  const medioPago =
    String(body.medio_pago_liquidacion || "Efectivo Caja").trim().slice(0, 60);
  const registrarEnCaja = Boolean(body.registrar_en_caja);
  const notas = body.notas !== undefined ? String(body.notas).trim().slice(0, 500) : null;

  const dbClient = await pool.connect();
  try {
    await dbClient.query("BEGIN");

    const per = await recalculatePeriodoTx(dbClient, periodoId);
    if (!per) {
      await dbClient.query("ROLLBACK");
      return res.status(404).json({ error: "Período no encontrado." });
    }
    if (per.estado === "liquidado") {
      await dbClient.query("ROLLBACK");
      return res.status(400).json({ error: "El período ya fue liquidado." });
    }

    const liqId = req.user?.id || null;
    const liqNombre = String(req.user?.nombre || "").trim().slice(0, 120);

    const upd = await dbClient.query(
      `UPDATE empleado_periodos_sueldo
       SET estado = 'liquidado',
           liquidado_por_id = $1,
           liquidado_por_nombre = $2,
           liquidado_en = NOW(),
           fecha_fin = COALESCE(fecha_fin, CURRENT_DATE),
           medio_pago_liquidacion = $3,
           notas = COALESCE($4, notas),
           actualizado_en = NOW()
       WHERE id = $5
       RETURNING *`,
      [liqId, liqNombre, medioPago, notas, periodoId],
    );

    let cajaVinculada = false;
    const saldoNeto = Number(upd.rows[0].saldo_neto || 0);
    if (
      registrarEnCaja &&
      saldoNeto > 0 &&
      medioPago.toLowerCase().includes("efectivo")
    ) {
      const cajaRes = await dbClient.query(
        `SELECT id FROM caja_sesiones
         WHERE sucursal_id = $1 AND estado = 'abierta'
         ORDER BY numero_caja ASC, abierta_en DESC
         LIMIT 1`,
        [per.sucursal_id],
      );
      if (cajaRes.rows.length > 0) {
        const empRes = await dbClient.query(
          `SELECT nombre, apodo FROM empleados WHERE id = $1`,
          [per.empleado_id],
        );
        const emp = empRes.rows[0];
        const alias = emp?.apodo ? `${emp.nombre} (${emp.apodo})` : emp?.nombre || "Empleado";
        await dbClient.query(
          `INSERT INTO caja_movimientos (
             caja_sesion_id, sucursal_id, tipo, monto, descripcion, usuario_id, usuario_nombre
           )
           VALUES ($1, $2, 'adelanto_empleado', $3, $4, $5, $6)`,
          [
            cajaRes.rows[0].id,
            per.sucursal_id,
            saldoNeto,
            `Liquidación saldo sueldo (${per.titulo_periodo}): ${alias}`.slice(0, 240),
            liqId,
            liqNombre,
          ],
        );
        await dbClient.query(
          `UPDATE caja_sesiones
           SET total_efectivo_esperado = total_efectivo_esperado - $1
           WHERE id = $2`,
          [saldoNeto, cajaRes.rows[0].id],
        );
        cajaVinculada = true;
      }
    }

    await dbClient.query("COMMIT");
    return res.json({ periodo: upd.rows[0], caja_vinculada: cajaVinculada });
  } catch (error) {
    await dbClient.query("ROLLBACK");
    next(error);
  } finally {
    dbClient.release();
  }
};

// POST /sueldos/periodos/:periodoId/reabrir
const reabrirPeriodoSueldo = async (req, res, next) => {
  const periodoId = Number(req.params.periodoId);
  if (!Number.isInteger(periodoId) || periodoId <= 0) {
    return res.status(400).json({ error: "ID de período inválido." });
  }

  try {
    const upd = await pool.query(
      `UPDATE empleado_periodos_sueldo
       SET estado = 'abierto',
           liquidado_en = NULL,
           actualizado_en = NOW()
       WHERE id = $1
       RETURNING *`,
      [periodoId],
    );
    if (upd.rows.length === 0) {
      return res.status(404).json({ error: "Período no encontrado." });
    }
    return res.json(upd.rows[0]);
  } catch (error) {
    next(error);
  }
};

// GET /sucursales/:id/sueldos/resumen
const getResumenSueldosSucursal = async (req, res, next) => {
  try {
    const sucursalId = Number(req.params.id) || 1;
    const result = await pool.query(
      `SELECT
         COUNT(p.id)::int AS periodos_abiertos,
         COALESCE(SUM(p.sueldo_base_congelado), 0)::numeric AS total_sueldos_base,
         COALESCE(SUM(p.total_adelantos), 0)::numeric AS total_adelantos,
         COALESCE(SUM(p.total_descuentos_carne), 0)::numeric AS total_descuentos_carne,
         COALESCE(SUM(p.total_bonos), 0)::numeric AS total_bonos,
         COALESCE(SUM(p.saldo_neto), 0)::numeric AS total_saldo_pendiente
       FROM empleado_periodos_sueldo p
       WHERE p.sucursal_id = $1 AND p.estado = 'abierto'`,
      [sucursalId],
    );
    const row = result.rows[0] || {};
    return res.json({
      periodos_abiertos: Number(row.periodos_abiertos || 0),
      total_sueldos_base: Number(row.total_sueldos_base || 0),
      total_adelantos: Number(row.total_adelantos || 0),
      total_descuentos_carne: Number(row.total_descuentos_carne || 0),
      total_bonos: Number(row.total_bonos || 0),
      total_saldo_pendiente: Number(row.total_saldo_pendiente || 0),
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getMisSueldos,
  getSueldosEmpleado,
  createPeriodoSueldo,
  updatePeriodoSueldo,
  createMovimientoSueldo,
  deleteMovimientoSueldo,
  liquidarPeriodoSueldo,
  reabrirPeriodoSueldo,
  getResumenSueldosSucursal,
};
