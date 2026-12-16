const express = require("express");
const authRoutes = require("./auth");
const playaRoutes = require("./playas");
const vehicleRoutes = require("./vehicles");
const cameraRoutes = require("./camera");
const userRoutes = require("./users");
const {
  authenticateUser,
  checkPlayaAccess,
  checkAutoPlayaAccess,
  checkMotoPlayaAccess,
  checkAbonoPlayaAccess,
} = require("../middleware/auth");

const router = express.Router();

// Health check endpoint
router.get("/health", (req, res) => {
  res.json({
    status: "OK",
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development",
  });
});

// API Routes
router.use("/auth", authRoutes);
router.use("/playas", playaRoutes);
router.use("/vehicles", vehicleRoutes);
router.use("/camera", cameraRoutes);
router.use("/users", userRoutes);

// Legacy routes for backward compatibility (now authenticated)
const AuthController = require("../controllers/AuthController");
const PlayaController = require("../controllers/PlayaController");
const VehicleController = require("../controllers/VehicleController");
const AbonoController = require("../controllers/AbonoController");
const CameraController = require("../controllers/CameraController");
const {
  validateLogin,
  validatePlayaId,
  validateManualVehicle,
} = require("../middleware/validation");
const { loginLimiter } = require("../middleware/rateLimit");

router.post("/login", loginLimiter, validateLogin, AuthController.login);
router.get("/showPlayas", authenticateUser, PlayaController.getAllPlayas);
router.get("/getPlacas", authenticateUser, validatePlayaId, checkPlayaAccess, VehicleController.getAutos);
router.get("/getPlacasMotos", authenticateUser, validatePlayaId, checkPlayaAccess, VehicleController.getMotos);
router.put("/updateStateAuto/:id_auto", authenticateUser, checkAutoPlayaAccess, VehicleController.updateAutoState);
router.put("/updateStateMoto/:id_moto", authenticateUser, checkMotoPlayaAccess, VehicleController.updateMotoState);
router.patch("/autos/:id_auto/placa", authenticateUser, checkAutoPlayaAccess, VehicleController.updateAutoPlate);
router.patch("/motos/:id_moto/placa", authenticateUser, checkMotoPlayaAccess, VehicleController.updateMotoPlate);
router.put("/carroPagoTicketVenta", authenticateUser, checkAutoPlayaAccess, VehicleController.processAutoPayment);
router.put("/motoPagoTicketVenta", authenticateUser, checkMotoPlayaAccess, VehicleController.processMotoPayment);
router.put("/createManualCar", authenticateUser, validateManualVehicle, checkPlayaAccess, VehicleController.createManualAuto);
router.put("/createManualBike", authenticateUser, validateManualVehicle, checkPlayaAccess, VehicleController.createManualMoto);
// Cancel an abono; the playa is resolved from the abono row itself.
router.delete("/abonos/:id_abono", authenticateUser, checkAbonoPlayaAccess, AbonoController.cancel);
router.get("/getBoletas", authenticateUser, validatePlayaId, checkPlayaAccess, VehicleController.getBoletas);
router.get("/api/ISAPI/Traffic/channels/1/vehicleDetect/plates", authenticateUser, validatePlayaId, checkPlayaAccess, CameraController.getPlatesFromCamera);

module.exports = router;
