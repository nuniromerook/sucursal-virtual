// backend/src/routes/pos.routes.js
const { Router } = require("express");
const {
  getPosEstado,
  abrirCaja,
  registrarMovimientoCaja,
  cerrarCaja,
  createVentaMostrador,
  anularVentaMostrador,
} = require("../controllers/pos.controller");
const { requireCaja, requireAdmin } = require("../utils/auth");

const router = Router();

router.get("/sucursales/:id/pos/estado", requireCaja, getPosEstado);
router.post("/sucursales/:id/pos/caja/abrir", requireCaja, abrirCaja);
router.post(
  "/sucursales/:id/pos/caja/:sesionId/movimiento",
  requireCaja,
  registrarMovimientoCaja,
);
router.post("/sucursales/:id/pos/caja/:sesionId/cerrar", requireCaja, cerrarCaja);
router.post("/sucursales/:id/pos/ventas", requireCaja, createVentaMostrador);
router.post(
  "/sucursales/:id/pos/ventas/:ventaId/anular",
  requireAdmin,
  anularVentaMostrador,
);

module.exports = router;
