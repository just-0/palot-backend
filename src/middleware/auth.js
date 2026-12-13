const config = require("../config/server");
const prisma = require("../config/prisma");
const AuthService = require("../services/AuthService");

// Verifica el JWT firmado en el header Authorization: Bearer <token>.
// Las claims van firmadas, así que se confía en ellas sin golpear la DB por
// request; el token expira (config.jwt.expiresIn) para acotar el riesgo.
const authenticateUser = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");

    if (scheme !== "Bearer" || !token) {
      return res.status(config.httpCodes.UNAUTHORIZED).json({
        success: false,
        message: "Authentication required",
      });
    }

    let payload;
    try {
      payload = AuthService.verifyToken(token);
    } catch (err) {
      return res.status(config.httpCodes.UNAUTHORIZED).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    req.user = {
      id: payload.sub,
      type: payload.type,
      nombre: payload.nombre,
    };

    next();
  } catch (error) {
    console.error("Authentication error:", error);
    res.status(config.httpCodes.INTERNAL_ERROR).json({
      success: false,
      message: "Authentication error",
    });
  }
};

const requireAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(config.httpCodes.UNAUTHORIZED).json({
      success: false,
      message: "Authentication required",
    });
  }

  if (req.user.type !== "admin") {
    return res.status(config.httpCodes.FORBIDDEN).json({
      success: false,
      message: "Admin access required",
    });
  }

  next();
};

// Verifica que el usuario tenga acceso a la playa objetivo.
// Las rutas declaran :id, por eso se lee req.params.id (además de query/body).
const checkPlayaAccess = async (req, res, next) => {
  try {
    const raw =
      req.params.id ||
      req.params.id_playa ||
      req.query.id_playa ||
      req.query.idPlaya ||
      req.body.id_playa;

    const playaId = parseInt(raw);
    if (!raw || isNaN(playaId)) {
      return res.status(config.httpCodes.BAD_REQUEST).json({
        success: false,
        message: "Playa ID is required",
      });
    }

    if (req.user.type === "admin") {
      const playa = await prisma.playa.findFirst({
        where: { id_playa: playaId, nombre_admin: req.user.id },
      });
      if (!playa) {
        return res.status(config.httpCodes.FORBIDDEN).json({
          success: false,
          message: "Access denied to this playa",
        });
      }
    } else if (req.user.type === "empleado") {
      const trabaja = await prisma.trabaja.findFirst({
        where: {
          id_empleado: parseInt(req.user.id),
          id_playa: playaId,
        },
      });
      if (!trabaja) {
        return res.status(config.httpCodes.FORBIDDEN).json({
          success: false,
          message: "Access denied to this playa",
        });
      }
    }

    next();
  } catch (error) {
    console.error("Playa access check error:", error);
    res.status(config.httpCodes.INTERNAL_ERROR).json({
      success: false,
      message: "Access verification error",
    });
  }
};

module.exports = {
  authenticateUser,
  requireAdmin,
  checkPlayaAccess,
};
