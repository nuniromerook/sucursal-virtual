// backend/src/routes/stock.routes.js
const { Router } = require("express");
const {
  getStockSucursal,
  ajustarStock,
  registrarDesposte,
} = require("../controllers/stock.controller");
const { requireStaff, requireAdmin } = require("../utils/auth");

const router = Router();

router.get("/sucursales/:id/stock", requireStaff, getStockSucursal);
router.post("/sucursales/:id/stock/ajuste", requireStaff, ajustarStock);
router.post("/sucursales/:id/stock/desposte", requireAdmin, registrarDesposte);

module.exports = router;
