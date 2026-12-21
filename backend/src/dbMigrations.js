// backend/src/dbMigrations.js
// Auto-migraciones idempotentes del ecosistema Valette OS:
// Sueldos/Adelantos, Stock Híbrido en vivo, POS Mostrador (2 cajas + EAN-13) y Caja Diaria.

const { DEFAULT_FOOTER_CONFIG } = require("./controllers/configuracion.controller");

const DEFAULT_CONFIG_BALANZA = {
  prefijo_peso: "20",
  prefijo_importe: "21",
  digitos_plu: 5,
  digitos_valor: 5,
  modo_default: "peso",
};

async function runEcosystemMigrations(pool) {
  // 1. Extensión de empleados (sueldo base y frecuencia)
  await pool.query(`
    ALTER TABLE empleados ADD COLUMN IF NOT EXISTS sueldo_base NUMERIC(12, 2) NOT NULL DEFAULT 0;
    ALTER TABLE empleados ADD COLUMN IF NOT EXISTS frecuencia_pago VARCHAR(20) NOT NULL DEFAULT 'mensual';
    ALTER TABLE empleados ADD COLUMN IF NOT EXISTS dia_cierre_habitual INTEGER DEFAULT 1;
  `);

  // 2. Períodos de liquidación de sueldo (cada recibo / "papel" de Sol)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS empleado_periodos_sueldo (
      id SERIAL PRIMARY KEY,
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      empleado_id INTEGER NOT NULL REFERENCES empleados(id) ON DELETE CASCADE,
      titulo_periodo VARCHAR(80) NOT NULL,
      fecha_inicio DATE NOT NULL DEFAULT CURRENT_DATE,
      fecha_fin DATE,
      sueldo_base_congelado NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_adelantos NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_descuentos_carne NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_bonos NUMERIC(12, 2) NOT NULL DEFAULT 0,
      saldo_neto NUMERIC(12, 2) NOT NULL DEFAULT 0,
      estado VARCHAR(20) NOT NULL DEFAULT 'abierto',
      liquidado_por_id INTEGER,
      liquidado_por_nombre VARCHAR(120) DEFAULT '',
      liquidado_en TIMESTAMPTZ,
      medio_pago_liquidacion VARCHAR(60) DEFAULT '',
      notas TEXT DEFAULT '',
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_emp_periodos_emp ON empleado_periodos_sueldo (empleado_id, estado, creado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_emp_periodos_suc ON empleado_periodos_sueldo (sucursal_id, estado);
  `);

  // 3. Movimientos de cada período (adelantos, descuentos de carne, bonos)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS empleado_movimientos (
      id SERIAL PRIMARY KEY,
      periodo_id INTEGER NOT NULL REFERENCES empleado_periodos_sueldo(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      empleado_id INTEGER NOT NULL REFERENCES empleados(id) ON DELETE CASCADE,
      fecha DATE NOT NULL DEFAULT CURRENT_DATE,
      tipo VARCHAR(30) NOT NULL DEFAULT 'adelanto_dinero',
      monto NUMERIC(12, 2) NOT NULL DEFAULT 0,
      origen_fondo VARCHAR(60) NOT NULL DEFAULT 'Efectivo Caja',
      afecta_caja BOOLEAN NOT NULL DEFAULT false,
      caja_movimiento_id INTEGER,
      catalogo_id INTEGER,
      producto_nombre VARCHAR(160) DEFAULT '',
      cantidad_kg NUMERIC(10, 3),
      observacion VARCHAR(240) DEFAULT '',
      registrado_por_id INTEGER,
      registrado_por_nombre VARCHAR(120) DEFAULT '',
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_emp_movs_periodo ON empleado_movimientos (periodo_id, fecha ASC, id ASC);
    CREATE INDEX IF NOT EXISTS idx_emp_movs_emp ON empleado_movimientos (empleado_id, fecha DESC);
  `);

  // 4. Extensión de catálogo: precio mostrador, código PLU de balanza y modo de stock híbrido
  await pool.query(`
    ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS precio_mostrador NUMERIC(12, 2) DEFAULT NULL;
    ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS plu VARCHAR(12) DEFAULT NULL;
    ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS modo_stock VARCHAR(20) NOT NULL DEFAULT 'desposte';
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_catalogo_plu_unique
    ON catalogo (plu)
    WHERE plu IS NOT NULL AND TRIM(plu) != '';
  `);

  // 5. Stock en vivo por sucursal (cámara + mostrador) y kardex de movimientos
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_sucursal (
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      catalogo_id INTEGER NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE,
      stock_actual NUMERIC(10, 3) NOT NULL DEFAULT 0,
      stock_minimo NUMERIC(10, 3) NOT NULL DEFAULT 0,
      actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (sucursal_id, catalogo_id)
    );
    CREATE INDEX IF NOT EXISTS idx_stock_sucursal_suc ON stock_sucursal (sucursal_id);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS movimientos_stock (
      id SERIAL PRIMARY KEY,
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      catalogo_id INTEGER,
      producto_nombre VARCHAR(160) DEFAULT '',
      ingreso_id INTEGER,
      tipo VARCHAR(30) NOT NULL,
      delta_kg NUMERIC(10, 3) NOT NULL DEFAULT 0,
      stock_resultante NUMERIC(10, 3),
      referencia_tipo VARCHAR(40) DEFAULT '',
      referencia_id INTEGER,
      nota VARCHAR(240) DEFAULT '',
      usuario_id INTEGER,
      usuario_nombre VARCHAR(120) DEFAULT '',
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mov_stock_suc_fecha ON movimientos_stock (sucursal_id, creado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_mov_stock_cat ON movimientos_stock (catalogo_id, creado_en DESC);
  `);

  // 6. Extensión de ingresos_mercaderia para vínculo con catálogo y stock
  await pool.query(`
    ALTER TABLE ingresos_mercaderia ADD COLUMN IF NOT EXISTS catalogo_id INTEGER DEFAULT NULL;
    ALTER TABLE ingresos_mercaderia ADD COLUMN IF NOT EXISTS impacto_stock_aplicado BOOLEAN NOT NULL DEFAULT false;
  `);

  // 7. Extensión de pedidos para marcar cuándo ya impactó stock (evita doble descuento)
  await pool.query(`
    ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS stock_descontado BOOLEAN NOT NULL DEFAULT false;
  `);

  // 8. Configuración de balanza EAN-13 por sucursal (DDL no admite bind $1 en PostgreSQL)
  const defaultBalanzaLiteral = JSON.stringify(DEFAULT_CONFIG_BALANZA).replace(
    /'/g,
    "''",
  );
  await pool.query(
    `ALTER TABLE sucursales ADD COLUMN IF NOT EXISTS config_balanza JSONB NOT NULL DEFAULT '${defaultBalanzaLiteral}'::jsonb;`,
  );

  // 9. Sesiones de Caja Diaria (Caja 1 y Caja 2 en Luis Guillón)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS caja_sesiones (
      id SERIAL PRIMARY KEY,
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      numero_caja INTEGER NOT NULL DEFAULT 1,
      nombre_caja VARCHAR(40) NOT NULL DEFAULT 'Caja 1',
      cajera_id INTEGER,
      cajera_nombre VARCHAR(120) DEFAULT '',
      estado VARCHAR(20) NOT NULL DEFAULT 'abierta',
      monto_inicial NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_efectivo_esperado NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_efectivo_real NUMERIC(12, 2),
      diferencia NUMERIC(12, 2),
      total_mp NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_debito NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_credito NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total_transferencia NUMERIC(12, 2) NOT NULL DEFAULT 0,
      abierta_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      cerrada_en TIMESTAMPTZ,
      notas_cierre TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_caja_sesiones_suc_estado ON caja_sesiones (sucursal_id, estado, abierta_en DESC);
  `);

  // 10. Movimientos manuales / adelantos en caja
  await pool.query(`
    CREATE TABLE IF NOT EXISTS caja_movimientos (
      id SERIAL PRIMARY KEY,
      caja_sesion_id INTEGER NOT NULL REFERENCES caja_sesiones(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      tipo VARCHAR(30) NOT NULL,
      monto NUMERIC(12, 2) NOT NULL DEFAULT 0,
      descripcion VARCHAR(240) NOT NULL DEFAULT '',
      empleado_movimiento_id INTEGER,
      usuario_id INTEGER,
      usuario_nombre VARCHAR(120) DEFAULT '',
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_caja_movs_sesion ON caja_movimientos (caja_sesion_id, creado_en DESC);
  `);

  // 11. Ventas de Mostrador (POS) y sus ítems
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ventas_mostrador (
      id SERIAL PRIMARY KEY,
      sucursal_id INTEGER NOT NULL DEFAULT 1,
      caja_sesion_id INTEGER REFERENCES caja_sesiones(id) ON DELETE SET NULL,
      numero_caja INTEGER NOT NULL DEFAULT 1,
      numero_ticket INTEGER NOT NULL DEFAULT 1,
      cajera_id INTEGER,
      cajera_nombre VARCHAR(120) DEFAULT '',
      medio_pago VARCHAR(40) NOT NULL DEFAULT 'efectivo',
      pagos_detalle JSONB NOT NULL DEFAULT '[]'::jsonb,
      subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
      descuento NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      estado VARCHAR(20) NOT NULL DEFAULT 'completada',
      notas VARCHAR(240) DEFAULT '',
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ventas_pos_suc_fecha ON ventas_mostrador (sucursal_id, creado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_ventas_pos_caja ON ventas_mostrador (caja_sesion_id);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ventas_mostrador_items (
      id SERIAL PRIMARY KEY,
      venta_id INTEGER NOT NULL REFERENCES ventas_mostrador(id) ON DELETE CASCADE,
      catalogo_id INTEGER,
      plu VARCHAR(12) DEFAULT '',
      nombre_producto VARCHAR(160) NOT NULL,
      especie VARCHAR(60) DEFAULT '',
      cantidad_kg NUMERIC(10, 3) NOT NULL DEFAULT 1,
      precio_kg_aplicado NUMERIC(12, 2) NOT NULL DEFAULT 0,
      subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
      origen_lectura VARCHAR(30) NOT NULL DEFAULT 'manual',
      codigo_barras_raw VARCHAR(40) DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_ventas_pos_items_venta ON ventas_mostrador_items (venta_id);
  `);

  // 12. Seed idempotente en configuracion_sitio para Sucursal Física Moreno y Redes Sociales
  await pool.query(
    `INSERT INTO configuracion_sitio (clave, valor)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (clave) DO NOTHING`,
    ["sucursales_fisicas_redes", JSON.stringify(DEFAULT_FOOTER_CONFIG)],
  );
}

module.exports = {
  runEcosystemMigrations,
  DEFAULT_CONFIG_BALANZA,
};
