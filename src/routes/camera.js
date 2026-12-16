const express = require("express");
const CameraController = require("../controllers/CameraController");
const { validatePlayaId } = require("../middleware/validation");
const { authenticateUser, checkPlayaAccess } = require("../middleware/auth");
const { authenticateCamera } = require("../middleware/cameraAuth");

const router = express.Router();

/**
 * @route GET /api/camera/plates
 * @desc Pull plates from a playa's camera (operator UI)
 * @access Private — authenticated user with access to the playa
 */
router.get(
  "/plates",
  authenticateUser,
  validatePlayaId,
  checkPlayaAccess,
  CameraController.getPlatesFromCamera
);

/**
 * @route POST/PUT /api/camera/vehicle-detection
 * @desc Receive ANPR push events from a Hikvision camera
 * @access Camera — authenticated by per-playa cam_token
 */
router.post("/vehicle-detection", authenticateCamera, CameraController.receiveVehicleDetection);
router.put("/vehicle-detection", authenticateCamera, CameraController.receiveVehicleDetection);

/**
 * @route POST /api/camera/vehicle-detection/:id_auto/photo
 * @desc Store the plate photo of a vehicle; the body is the JPEG (max 1 MB)
 * @access camera-agent/ — authenticated by per-playa cam_token
 */
router.post("/vehicle-detection/:id_auto/photo", authenticateCamera, CameraController.receiveVehiclePhoto);

module.exports = router;
