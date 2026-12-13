const express = require("express");
const AuthController = require("../controllers/AuthController");
const { validateLogin } = require("../middleware/validation");
const { loginLimiter } = require("../middleware/rateLimit");

const router = express.Router();

/**
 * @route POST /api/auth/login
 * @desc Authenticate user, returns a signed JWT
 * @access Public (rate-limited)
 */
router.post("/login", loginLimiter, validateLogin, AuthController.login);

module.exports = router;
