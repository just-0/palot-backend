const express = require("express");
const VehicleController = require("../controllers/VehicleController");
const {
  validatePlayaId,
  validateVehicleId,
  validateManualVehicle,
} = require("../middleware/validation");
const { authenticateUser, checkPlayaAccess } = require("../middleware/auth");

const router = express.Router();

// Todo lo de vehículos requiere sesión autenticada.
router.use(authenticateUser);

router.get("/autos", validatePlayaId, checkPlayaAccess, VehicleController.getAutos);
router.get("/motos", validatePlayaId, checkPlayaAccess, VehicleController.getMotos);
router.put("/autos/:id_auto/state", validateVehicleId, VehicleController.updateAutoState);
router.put("/motos/:id_moto/state", validateVehicleId, VehicleController.updateMotoState);
router.put("/autos/payment", VehicleController.processAutoPayment);
router.put("/motos/payment", VehicleController.processMotoPayment);
router.put("/autos/manual", validateManualVehicle, checkPlayaAccess, VehicleController.createManualAuto);
router.put("/motos/manual", validateManualVehicle, checkPlayaAccess, VehicleController.createManualMoto);
router.get("/boletas", validatePlayaId, checkPlayaAccess, VehicleController.getBoletas);
router.get("/tickets", validatePlayaId, checkPlayaAccess, VehicleController.getTickets);

module.exports = router;
