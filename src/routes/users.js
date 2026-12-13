const express = require("express");
const UserController = require("../controllers/UserController");
const { authenticateUser, requireAdmin } = require("../middleware/auth");

const router = express.Router();

// Gestión de usuarios: solo administradores autenticados.
router.use(authenticateUser, requireAdmin);

router.get("/", UserController.getAllUsers);
router.post("/", UserController.createUser);
router.put("/:id/:tipo", UserController.updateUser);
router.delete("/:id/:tipo", UserController.deleteUser);
router.get("/:id/:tipo/playas", UserController.getUserPlayas);

module.exports = router;
