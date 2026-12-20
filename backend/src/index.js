const express = require("express");
const http = require("http");
const morgan = require("morgan");
const cors = require("cors");
const helmet = require("helmet");
const { initSocket } = require("./socket");
const { apiLimiter } = require("./middlewares/rateLimiter");

const catalogoRoutes = require("./routes/catalogo.routes");
const combosRoutes = require("./routes/combos.routes");
const sucursalRoutes = require("./routes/sucursales.routes");
const pedidosRoutes = require("./routes/pedidos.routes");
const clientesRoutes = require("./routes/clientes.routes");
const carritosRoutes = require("./routes/carritos.routes");
const empleadosRoutes = require("./routes/empleados.routes");
const analyticsRoutes = require("./routes/analytics.routes");
const bannersRoutes = require("./routes/banners.routes");
const dashboardRoutes = require("./routes/dashboard.routes");
const notificacionesRoutes = require("./routes/notificaciones.routes");
const seoRoutes = require("./routes/seo.routes");
const configuracionRoutes = require("./routes/configuracion.routes");
const ingresosRoutes = require("./routes/ingresos.routes");
const sueldosRoutes = require("./routes/sueldos.routes");
const stockRoutes = require("./routes/stock.routes");
const posRoutes = require("./routes/pos.routes");
const { runEcosystemMigrations } = require("./dbMigrations");
const { DEFAULT_HOME_CONFIG } = require("./controllers/configuracion.controller");

const app = express();
app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: false,
  })
);

const httpServer = http.createServer(app);

// CORS: Permite dominios oficiales, variables de entorno y localhost de desarrollo
const defaultAllowedOrigins = [
  "https://abastecedoravalette.digital",
  "https://www.abastecedoravalette.digital",
  "https://admin.abastecedoravalette.digital",
  "https://api.abastecedoravalette.digital",
  "https://abastecedora-calette.vercel.app",
  "https://abastecedora-valette.vercel.app",
];

const envAllowed = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
  : [];

const allowedOrigins = Array.from(new Set([...defaultAllowedOrigins, ...envAllowed]));

const isOriginAllowed = (origin) => {
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/$/, "");
  // Permitir localhost, 127.0.0.1 e IPs de red local (192.168.x.x, 10.x.x.x, 172.16-31.x.x) en cualquier puerto
  if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(cleanOrigin)) return true;
  // Permitir cualquier subdominio o dominio principal abastecedoravalette.digital (con o sin www)
  if (/^https:\/\/(.*\.)?abastecedoravalette\.digital$/.test(cleanOrigin)) return true;
  // Permitir dominios y previews de Vercel para abastecedora calette / valette
  if (/^https:\/\/abastecedora-(calette|valette)(.*)?\.vercel\.app$/.test(cleanOrigin)) return true;
  // Permitir lista configurada o wildcard
  if (allowedOrigins.includes("*") || allowedOrigins.includes(cleanOrigin) || allowedOrigins.includes(origin)) return true;
  return false;
};

app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }

      console.warn(`[CORS] Origen bloqueado: ${origin}`);
      callback(new Error(`CORS bloqueado: ${origin}`));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "X-Sesion-Id",
      "x-sesion-id",
      "X-Device-Id",
      "x-device-id",
    ],
    credentials: true,
  })
);

// Inicializar Socket.io sobre el servidor HTTP
initSocket(httpServer);
app.use(morgan("dev"));
app.use(express.json());
app.use(apiLimiter);

app.use(catalogoRoutes);
app.use(combosRoutes);
app.use(sucursalRoutes);
app.use(pedidosRoutes);
app.use(clientesRoutes);
app.use(carritosRoutes);
app.use(empleadosRoutes);
app.use(analyticsRoutes);
app.use(bannersRoutes);
app.use(dashboardRoutes);
app.use(notificacionesRoutes);
app.use(seoRoutes);
app.use(configuracionRoutes);
app.use(ingresosRoutes);
app.use(sueldosRoutes);
app.use(stockRoutes);
app.use(posRoutes);

app.get("/", (req, res) => {
  res.send("Sucursal Virtual running with Socket.io!");
});

// Middleware centralizado de captura de errores
app.use((err, req, res, next) => {
  console.error("💥 [Unhandled Express Error]:", err.stack || err.message);
  if (res.headersSent) {
    return next(err);
  }
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    error:
      process.env.NODE_ENV === "production"
        ? "Ha ocurrido un error interno en el servidor."
        : err.message || "Error interno del servidor",
  });
});

// Eventos de proceso para prevenir caídas silenciosas
process.on("unhandledRejection", (reason) => {
  console.error("💥 [Unhandled Rejection at Promise]:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("💥 [Uncaught Exception]:", err.message, err.stack);
});

const pool = require("./db");

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, async () => {
  console.log(`Server & Socket.io running on port ${PORT}`);
  try {
    await pool.query("ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS sin_stock BOOLEAN DEFAULT false;");
    await pool.query("ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS opciones_corte JSONB DEFAULT '[]'::jsonb;");
    await pool.query("ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS metodos_coccion JSONB DEFAULT '[]'::jsonb;");
    await pool.query("ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS rinde_personas VARCHAR(255);");
    await pool.query("ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS badge VARCHAR(255);");
    await pool.query("ALTER TABLE clientes ADD COLUMN IF NOT EXISTS direccion_datos JSONB DEFAULT NULL;");
    await pool.query("ALTER TABLE clientes ADD COLUMN IF NOT EXISTS referral_code VARCHAR(20);");
    // Backfill de ID numérico único de 5 dígitos (referral_code) para clientes sin código válido
    const sinCodigo = await pool.query(
      "SELECT id FROM clientes WHERE referral_code IS NULL OR TRIM(referral_code) = '' OR referral_code !~ '^[0-9]{5}$'"
    );
    for (const row of sinCodigo.rows) {
      let assigned = false;
      for (let attempt = 0; attempt < 25 && !assigned; attempt++) {
        const candidate = String(Math.floor(10000 + Math.random() * 90000));
        const exists = await pool.query(
          "SELECT 1 FROM clientes WHERE referral_code = $1 LIMIT 1",
          [candidate]
        );
        if (exists.rows.length === 0) {
          await pool.query("UPDATE clientes SET referral_code = $1 WHERE id = $2", [
            candidate,
            row.id,
          ]);
          assigned = true;
        }
      }
    }
    await pool.query(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_clientes_referral_code_unique ON clientes (referral_code) WHERE referral_code IS NOT NULL;"
    );
    await pool.query("ALTER TABLE banners_publicidad ADD COLUMN IF NOT EXISTS texto_secundario VARCHAR(160) DEFAULT '';");
    await pool.query("ALTER TABLE banners_publicidad ADD COLUMN IF NOT EXISTS accion_tipo VARCHAR(40) DEFAULT 'categoria';");
    await pool.query(`
      CREATE TABLE IF NOT EXISTS configuracion_sitio (
        clave VARCHAR(80) PRIMARY KEY,
        valor JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(
      `INSERT INTO configuracion_sitio (clave, valor)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (clave) DO NOTHING`,
      ["home_inicio", JSON.stringify(DEFAULT_HOME_CONFIG)],
    );
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ingresos_mercaderia (
        id SERIAL PRIMARY KEY,
        sucursal_id INTEGER NOT NULL DEFAULT 1,
        lote VARCHAR(40) NOT NULL,
        proveedor VARCHAR(120) NOT NULL,
        remito VARCHAR(80) DEFAULT '',
        tropa VARCHAR(60) DEFAULT '',
        mercaderia VARCHAR(160) NOT NULL,
        rubro VARCHAR(40) NOT NULL DEFAULT 'Vacuno',
        kg_remito NUMERIC(10, 2) NOT NULL DEFAULT 0,
        kg_balanza NUMERIC(10, 2) NOT NULL DEFAULT 0,
        costo_kg NUMERIC(12, 2) NOT NULL DEFAULT 0,
        camara VARCHAR(60) NOT NULL DEFAULT 'Cámara 1',
        temperatura VARCHAR(24) DEFAULT '',
        notas TEXT DEFAULT '',
        estado VARCHAR(30) NOT NULL DEFAULT 'confirmado',
        usuario_id INTEGER,
        usuario_nombre VARCHAR(120) DEFAULT '',
        creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(
      "CREATE INDEX IF NOT EXISTS idx_ingresos_sucursal_fecha ON ingresos_mercaderia (sucursal_id, creado_en DESC);",
    );
    await runEcosystemMigrations(pool);
    console.log("✅ [DB Auto-Migration] Tablas, columnas e índices verificados (ecosistema completo Valette OS).");
  } catch (err) {
    console.error("⚠️ [DB Auto-Migration Error]:", err.message);
  }
});
