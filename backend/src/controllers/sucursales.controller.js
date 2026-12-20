// src/controllers/sucursales.controller.js
const pool = require("../db");
const { MANAGER_ROLES } = require("../utils/auth");

// GET /sucursales
// Listado liviano — lo usa la Sidebar para armar el menú dinámico
const getAllSucursales = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, nombre, ciudad, slug, activa, horario_atencion, direccion, telefono, latitud, longitud, horarios_apertura, config_balanza FROM sucursales ORDER BY nombre`,
    );

    res.json(result.rows);
  } catch (error) {
    console.log(error.message);
    res.json({ error: "Error al obtener las sucursales" });
  }
};

// GET /sucursales/:slug
// Detalle completo de una sucursal (lo usa Sucursal.jsx)
const getSucursal = async (req, res) => {
  const { slug } = req.params;

  try {
    const result = await pool.query(
      `SELECT * FROM sucursales WHERE slug = $1`,
      [slug],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.log(error.message);
    res.json({ error: "Error al obtener la sucursal" });
  }
};

// POST /sucursales
// Alta de una nueva sucursal
const createSucursal = async (req, res) => {
  const {
    nombre,
    direccion,
    ciudad,
    latitud,
    longitud,
    telefono,
    horario_atencion,
    slug,
  } = req.body;

  try {
    const result = await pool.query(
      `INSERT INTO sucursales
         (nombre, direccion, ciudad, latitud, longitud, telefono, horario_atencion, slug)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        nombre,
        direccion,
        ciudad,
        latitud || null,
        longitud || null,
        telefono,
        horario_atencion,
        slug,
      ],
    );

    res.json(result.rows[0]);
  } catch (error) {
    console.log(error.message);
    res.json({ error: "Error al crear la sucursal" });
  }
};

// PUT /sucursales/:id
// Actualiza datos y horarios de apertura de la sucursal (Admin)
const updateSucursal = async (req, res) => {
  const { id } = req.params;
  const {
    nombre,
    direccion,
    ciudad,
    telefono,
    horario_atencion,
    horarios_apertura,
    config_balanza,
    activa,
    latitud,
    longitud,
  } = req.body;

  try {
    const horariosPayload =
      horarios_apertura !== undefined
        ? typeof horarios_apertura === "string"
          ? horarios_apertura
          : JSON.stringify(horarios_apertura)
        : null;
    const balanzaPayload =
      config_balanza !== undefined
        ? typeof config_balanza === "string"
          ? config_balanza
          : JSON.stringify(config_balanza)
        : null;

    const result = await pool.query(
      `UPDATE sucursales
       SET nombre = COALESCE($1, nombre),
           direccion = COALESCE($2, direccion),
           ciudad = COALESCE($3, ciudad),
           telefono = COALESCE($4, telefono),
           horario_atencion = COALESCE($5, horario_atencion),
           horarios_apertura = COALESCE($6::jsonb, horarios_apertura),
           activa = COALESCE($7, activa),
           latitud = COALESCE($8, latitud),
           longitud = COALESCE($9, longitud),
           config_balanza = COALESCE($10::jsonb, config_balanza)
       WHERE id::text = $11 OR slug = $11
       RETURNING *`,
      [
        nombre !== undefined ? nombre.trim() : null,
        direccion !== undefined ? direccion.trim() : null,
        ciudad !== undefined ? ciudad.trim() : null,
        telefono !== undefined ? telefono.trim() : null,
        horario_atencion !== undefined ? horario_atencion.trim() : null,
        horariosPayload,
        activa !== undefined ? Boolean(activa) : null,
        latitud !== undefined && latitud !== "" ? Number(latitud) : null,
        longitud !== undefined && longitud !== "" ? Number(longitud) : null,
        balanzaPayload,
        id,
      ],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Error al actualizar sucursal:", error.message);
    res.status(500).json({ error: "Error al actualizar la sucursal" });
  }
};

/**
 * GET /sucursales/:id/metricas
 * Devuelve métricas financieras, volumen en kg, top cortes ganadores y estancados
 * Filtro por rango: ?rango=hoy | semana | mes | anio
 */
const getMetricasSucursal = async (req, res) => {
  const { id } = req.params; // Puede ser id numérico o slug
  const { rango = "hoy" } = req.query;

  let timeFilter = "p.creado_en >= CURRENT_DATE";
  if (rango === "semana") timeFilter = "p.creado_en >= CURRENT_DATE - INTERVAL '7 days'";
  if (rango === "mes") timeFilter = "p.creado_en >= DATE_TRUNC('month', CURRENT_DATE)";
  if (rango === "anio") timeFilter = "p.creado_en >= DATE_TRUNC('year', CURRENT_DATE)";

  try {
    // 1. Obtener id de la sucursal
    const sucRes = await pool.query(
      `SELECT id, nombre, slug FROM sucursales WHERE id::text = $1 OR slug = $1 LIMIT 1`,
      [id]
    );

    if (sucRes.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    const sucursalId = sucRes.rows[0].id;

    // 2. Métricas generales de pedidos y facturación
    const resumenRes = await pool.query(
      `SELECT
         COALESCE(SUM(COALESCE(p.monto_total_final, p.monto_total_estimado)), 0) AS facturacion_total,
         COUNT(p.id) AS pedidos_total,
         COUNT(CASE WHEN p.estado_local = 'entregado' THEN 1 END) AS pedidos_completados,
         COUNT(CASE WHEN p.estado_local NOT IN ('entregado', 'cancelado') THEN 1 END) AS pedidos_pendientes,
         COALESCE(AVG(COALESCE(p.monto_total_final, p.monto_total_estimado)), 0) AS ticket_promedio
       FROM pedidos p
       WHERE p.sucursal_id = $1 AND ${timeFilter} AND p.estado_local != 'cancelado'`,
      [sucursalId]
    );

    const resumen = resumenRes.rows[0];

    // 3. Volumen de kg y desglose por especie
    const kgRes = await pool.query(
      `SELECT
         COALESCE(SUM(pi.cantidad_kg_solicitada), 0) AS total_kg,
         COALESCE(SUM(CASE WHEN LOWER(c.especie) = 'vacuno' THEN pi.cantidad_kg_solicitada ELSE 0 END), 0) AS vacuno_kg,
         COALESCE(SUM(CASE WHEN LOWER(c.especie) = 'cerdo' THEN pi.cantidad_kg_solicitada ELSE 0 END), 0) AS cerdo_kg,
         COALESCE(SUM(CASE WHEN LOWER(c.especie) = 'pollo' THEN pi.cantidad_kg_solicitada ELSE 0 END), 0) AS pollo_kg,
         COALESCE(SUM(CASE WHEN LOWER(c.especie) NOT IN ('vacuno', 'cerdo', 'pollo') THEN pi.cantidad_kg_solicitada ELSE 0 END), 0) AS elaborados_kg
       FROM pedido_items pi
       JOIN pedidos p ON pi.pedido_id = p.id
       JOIN catalogo c ON pi.catalogo_id = c.id
       WHERE p.sucursal_id = $1 AND ${timeFilter} AND p.estado_local != 'cancelado'`,
      [sucursalId]
    );

    const kgData = kgRes.rows[0];

    // 4. Cortes Ganadores (Top 5 más vendidos en kg)
    const ganadoresRes = await pool.query(
      `SELECT
         c.id,
         c.nombre_producto,
         c.especie,
         c.imagen_url,
         c.precio,
         COALESCE(SUM(pi.cantidad_kg_solicitada), 0) AS kg_vendidos,
         COALESCE(SUM(pi.cantidad_kg_solicitada * COALESCE(pi.precio_por_kg_congelado, c.precio)), 0) AS total_facturado
       FROM pedido_items pi
       JOIN pedidos p ON pi.pedido_id = p.id
       JOIN catalogo c ON pi.catalogo_id = c.id
       WHERE p.sucursal_id = $1 AND ${timeFilter} AND p.estado_local != 'cancelado'
       GROUP BY c.id, c.nombre_producto, c.especie, c.imagen_url, c.precio
       ORDER BY kg_vendidos DESC
       LIMIT 5`,
      [sucursalId]
    );

    // 5. Cortes con menor rotación o estancados
    const estancadosRes = await pool.query(
      `SELECT
         c.id,
         c.nombre_producto,
         c.especie,
         c.imagen_url,
         c.precio,
         COALESCE(SUM(CASE WHEN p.sucursal_id = $1 AND ${timeFilter} AND p.estado_local != 'cancelado' THEN pi.cantidad_kg_solicitada ELSE 0 END), 0) AS kg_vendidos
       FROM catalogo c
       LEFT JOIN pedido_items pi ON c.id = pi.catalogo_id
       LEFT JOIN pedidos p ON pi.pedido_id = p.id
       WHERE c.activo = true
       GROUP BY c.id, c.nombre_producto, c.especie, c.imagen_url, c.precio
       ORDER BY kg_vendidos ASC, c.nombre_producto ASC
       LIMIT 5`,
      [sucursalId]
    );

    // 6. Cierre unificado con POS Mostrador, Cajas, Ingresos y Nómina abierta
    const timeFilterPos = timeFilter.replace(/p\.creado_en/g, "v.creado_en");
    const timeFilterIng = timeFilter.replace(/p\.creado_en/g, "creado_en");
    const timeFilterCaja = timeFilter.replace(/p\.creado_en/g, "abierta_en");

    const [posRes, posKgRes, cajasRes, ingresosRes, sueldosRes] = await Promise.all([
      pool.query(
        `SELECT
           COALESCE(SUM(v.total), 0)::numeric AS facturacion_mostrador,
           COUNT(v.id)::int AS tickets_mostrador,
           COALESCE(AVG(v.total), 0)::numeric AS ticket_promedio_mostrador
         FROM ventas_mostrador v
         WHERE v.sucursal_id = $1 AND ${timeFilterPos} AND v.estado = 'completada'`,
        [sucursalId],
      ),
      pool.query(
        `SELECT COALESCE(SUM(vi.cantidad_kg), 0)::numeric AS kg_mostrador
         FROM ventas_mostrador_items vi
         JOIN ventas_mostrador v ON v.id = vi.venta_id
         WHERE v.sucursal_id = $1 AND ${timeFilterPos} AND v.estado = 'completada'`,
        [sucursalId],
      ),
      pool.query(
        `SELECT
           COUNT(id)::int AS total_turnos,
           COUNT(CASE WHEN estado = 'abierta' THEN 1 END)::int AS cajas_abiertas,
           COALESCE(SUM(total_efectivo_esperado), 0)::numeric AS efectivo_esperado,
           COALESCE(SUM(total_mp), 0)::numeric AS total_mp,
           COALESCE(SUM(total_debito + total_credito + total_transferencia), 0)::numeric AS total_bancos,
           COALESCE(SUM(COALESCE(diferencia, 0)), 0)::numeric AS diferencia_arqueo
         FROM caja_sesiones
         WHERE sucursal_id = $1 AND ${timeFilterCaja}`,
        [sucursalId],
      ),
      pool.query(
        `SELECT
           COALESCE(SUM(kg_balanza), 0)::numeric AS kg_ingresados,
           COALESCE(SUM(kg_balanza * costo_kg), 0)::numeric AS costo_mercaderia
         FROM ingresos_mercaderia
         WHERE sucursal_id = $1 AND ${timeFilterIng}`,
        [sucursalId],
      ),
      pool.query(
        `SELECT
           COALESCE(SUM(total_adelantos), 0)::numeric AS adelantos_abiertos,
           COALESCE(SUM(total_descuentos_carne), 0)::numeric AS carne_personal_abierta,
           COALESCE(SUM(saldo_neto), 0)::numeric AS sueldos_pendientes
         FROM empleado_periodos_sueldo
         WHERE sucursal_id = $1 AND estado = 'abierto'`,
        [sucursalId],
      ),
    ]);

    const posData = posRes.rows[0] || {};
    const factMostrador = Number(posData.facturacion_mostrador || 0);
    const factWeb = Number(resumen.facturacion_total || 0);

    res.json({
      sucursal: sucRes.rows[0],
      rango,
      facturacion_total: factWeb,
      facturacion_mostrador: factMostrador,
      facturacion_unificada: factWeb + factMostrador,
      tickets_mostrador: Number(posData.tickets_mostrador || 0),
      ticket_promedio_mostrador: Math.round(Number(posData.ticket_promedio_mostrador || 0)),
      kg_mostrador: Number(posKgRes.rows[0]?.kg_mostrador || 0),
      cajas_resumen: {
        total_turnos: Number(cajasRes.rows[0]?.total_turnos || 0),
        cajas_abiertas: Number(cajasRes.rows[0]?.cajas_abiertas || 0),
        efectivo_esperado: Number(cajasRes.rows[0]?.efectivo_esperado || 0),
        total_mp: Number(cajasRes.rows[0]?.total_mp || 0),
        total_bancos: Number(cajasRes.rows[0]?.total_bancos || 0),
        diferencia_arqueo: Number(cajasRes.rows[0]?.diferencia_arqueo || 0),
      },
      ingresos_resumen: {
        kg_ingresados: Number(ingresosRes.rows[0]?.kg_ingresados || 0),
        costo_mercaderia: Number(ingresosRes.rows[0]?.costo_mercaderia || 0),
      },
      sueldos_resumen: {
        adelantos_abiertos: Number(sueldosRes.rows[0]?.adelantos_abiertos || 0),
        carne_personal_abierta: Number(sueldosRes.rows[0]?.carne_personal_abierta || 0),
        sueldos_pendientes: Number(sueldosRes.rows[0]?.sueldos_pendientes || 0),
      },
      pedidos_total: Number(resumen.pedidos_total),
      pedidos_completados: Number(resumen.pedidos_completados),
      pedidos_pendientes: Number(resumen.pedidos_pendientes),
      ticket_promedio: Math.round(Number(resumen.ticket_promedio)),
      volumen_kg: {
        total: Number(kgData.total_kg),
        vacuno: Number(kgData.vacuno_kg),
        cerdo: Number(kgData.cerdo_kg),
        pollo: Number(kgData.pollo_kg),
        elaborados: Number(kgData.elaborados_kg),
      },
      cortes_ganadores: ganadoresRes.rows.map((row) => ({
        ...row,
        kg_vendidos: Number(row.kg_vendidos),
        total_facturado: Number(row.total_facturado),
      })),
      cortes_estancados: estancadosRes.rows.map((row) => ({
        ...row,
        kg_vendidos: Number(row.kg_vendidos),
      })),
    });
  } catch (error) {
    console.error("Error al obtener métricas de sucursal:", error);
    res.status(500).json({ error: "Error al calcular métricas de la sucursal" });
  }
};

/**
 * GET /sucursales/:id/pedidos
 * Devuelve todos los pedidos de la sucursal con sus items y clientes
 */
const getPedidosSucursal = async (req, res) => {
  const { id } = req.params;
  const { estado } = req.query;

  try {
    const sucRes = await pool.query(
      `SELECT id FROM sucursales WHERE id::text = $1 OR slug = $1 LIMIT 1`,
      [id]
    );

    if (sucRes.rows.length === 0) {
      return res.status(404).json({ error: "Sucursal no encontrada" });
    }

    const sucursalId = sucRes.rows[0].id;

    let query = `
      SELECT
        p.*,
        p.estado_local AS estado,
        p.monto_total_final AS monto_final_real,
        c.nombre AS cliente_nombre,
        c.usuario AS cliente_usuario,
        c.telefono AS cliente_telefono,
        c.email AS cliente_email,
        e.nombre AS cortador_nombre,
        e.apodo AS cortador_apodo,
        COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', pi.id,
                'catalogo_id', pi.catalogo_id,
                'nombre_producto', cat.nombre_producto,
                'cantidad_kg', pi.cantidad_kg_solicitada,
                'cantidad_kg_solicitada', pi.cantidad_kg_solicitada,
                'precio_al_agregar', pi.precio_por_kg_congelado,
                'precio_por_kg_congelado', pi.precio_por_kg_congelado,
                'precio_estimado', pi.precio_estimado,
                'peso_real', pi.peso_real,
                'precio_final', pi.precio_final,
                'opciones_corte_seleccionada', pi.opciones_corte_seleccionada,
                'estado_item', pi.estado_item,
                'unidad_medida', cat.unidad_medida,
                'especie', cat.especie,
                'categoria', cat.categoria,
                'imagen_url', cat.imagen_url
              )
            )
            FROM pedido_items pi
            JOIN catalogo cat ON pi.catalogo_id = cat.id
            WHERE pi.pedido_id = p.id
          ),
          '[]'::jsonb
        ) AS items
      FROM pedidos p
      JOIN clientes c ON p.cliente_id = c.id
      LEFT JOIN empleados e ON p.cortador_id = e.id
      WHERE p.sucursal_id = $1
    `;

    const params = [sucursalId];

    if (estado && estado !== "todos") {
      params.push(estado);
      query += ` AND p.estado_local = $2`;
    }

    query += ` ORDER BY p.creado_en DESC LIMIT 100`;

    const result = await pool.query(query, params);
    const canSeePrivateData = MANAGER_ROLES.includes(
      String(req.user?.rol || "").toLowerCase()
    );

    const rows = canSeePrivateData
      ? result.rows
      : result.rows.map((p) => ({
          ...p,
          direccion_entrega: null,
          cliente_telefono: null,
          cliente_email: null,
        }));

    res.json(rows);
  } catch (error) {
    console.error("Error al obtener pedidos de sucursal:", error);
    res.status(500).json({ error: "Error al obtener pedidos de la sucursal" });
  }
};

module.exports = {
  getAllSucursales,
  getSucursal,
  createSucursal,
  updateSucursal,
  getMetricasSucursal,
  getPedidosSucursal,
};
