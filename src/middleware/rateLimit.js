const rateLimit = require("express-rate-limit");

// Login is the one anonymous, credential-guessing surface — cap attempts per IP.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Demasiados intentos de inicio de sesión. Intenta más tarde.",
  },
});

module.exports = { loginLimiter };
