// backend/src/routes/sueldos.routes.js
const { Router } = require("express");
const {
  getMisSueldos,
  getSueldosEmpleado,
  createPeriodoSueldo,
  updatePeriodoSueldo,
  createMovimientoSueldo,
  deleteMovimientoSueldo,
  liquidarPeriodoSueldo,
  reabrirPeriodoSueldo,
  getResumenSueldosSucursal,
} = require("../controllers/sueldos.controller");
const { requireStaff, requireAdmin } = require("../utils/auth");

const router = Router();

// Autogestión del empleado logueado (todos los roles: cortador, cajero, encargado, admin, propietario)
router.get("/empleados/me/sueldos", requireStaff, getMisSueldos);

// Gestión administrativa (Sol / Admin / Encargado)
router.get("/sucursales/:id/sueldos/resumen", requireAdmin, getResumenSueldosSucursal);
router.get("/empleados/:id/sueldos", requireAdmin, getSueldosEmpleado);
router.post("/empleados/:id/sueldos/periodos", requireAdmin, createPeriodoSueldo);
router.put("/sueldos/periodos/:periodoId", requireAdmin, updatePeriodoSueldo);
router.post("/sueldos/periodos/:periodoId/movimientos", requireAdmin, createMovimientoSueldo);
router.delete("/sueldos/movimientos/:movId", requireAdmin, deleteMovimientoSueldo);
router.post("/sueldos/periodos/:periodoId/liquidar", requireAdmin, liquidarPeriodoSueldo);
router.post("/sueldos/periodos/:periodoId/reabrir", requireAdmin, reabrirPeriodoSueldo);

module.exports = router;
