const config = require("../config/server");
const prisma = require("../config/prisma");
const AuthService = require("../services/AuthService");
const Auto = require("../models/Auto");
const Moto = require("../models/Moto");
const Abono = require("../models/Abono");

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

// Single source of truth for "may this user act on this playa?".
// An admin only on playas they own; an empleado only on playas they are
// assigned to (Trabaja). Any other user type is denied.
const userCanAccessPlaya = async (user, playaId) => {
  if (!user || isNaN(playaId)) return false;

  if (user.type === "admin") {
    const playa = await prisma.playa.findFirst({
      where: { id_playa: playaId, nombre_admin: user.id },
    });
    return !!playa;
  }

  if (user.type === "empleado") {
    const trabaja = await prisma.trabaja.findFirst({
      where: {
        id_empleado: parseInt(user.id),
        id_playa: playaId,
      },
    });
    return !!trabaja;
  }

  return false;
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

    if (!(await userCanAccessPlaya(req.user, playaId))) {
      return res.status(config.httpCodes.FORBIDDEN).json({
        success: false,
        message: "Access denied to this playa",
      });
    }

    // The playa id that was actually verified. Handlers that write must use
    // this value, never re-read a playa id from the request.
    req.playaId = playaId;

    next();
  } catch (error) {
    console.error("Playa access check error:", error);
    res.status(config.httpCodes.INTERNAL_ERROR).json({
      success: false,
      message: "Access verification error",
    });
  }
};

// For routes that identify a vehicle by id (state updates, payments). The
// playa is resolved from the vehicle row in the DB, so a client-supplied playa
// id is never trusted. `model` is the Auto or Moto model.
const checkVehiclePlayaAccess = (model, label) => async (req, res, next) => {
  try {
    const raw = req.params.id_auto || req.params.id_moto || req.body.id;
    const vehicleId = parseInt(raw);
    if (!raw || isNaN(vehicleId)) {
      return res.status(config.httpCodes.BAD_REQUEST).json({
        success: false,
        message: "Vehicle ID is required",
      });
    }

    const vehicle = await model.findById(vehicleId);
    if (!vehicle) {
      return res.status(config.httpCodes.NOT_FOUND).json({
        success: false,
        message: `${label} not found`,
      });
    }

    if (!(await userCanAccessPlaya(req.user, parseInt(vehicle.id_playa)))) {
      return res.status(config.httpCodes.FORBIDDEN).json({
        success: false,
        message: "Access denied to this playa",
      });
    }

    // The ids that were actually verified; handlers must act on these.
    req.vehicleId = vehicleId;
    req.playaId = vehicle.id_playa;

    next();
  } catch (error) {
    console.error("Vehicle playa access check error:", error);
    res.status(config.httpCodes.INTERNAL_ERROR).json({
      success: false,
      message: "Access verification error",
    });
  }
};

// For routes that identify an abono by id (cancel). Same rule as vehicles:
// the playa comes from the abono row, never from the request.
const checkAbonoPlayaAccess = async (req, res, next) => {
  try {
    const raw = req.params.id_abono;
    const abonoId = parseInt(raw);
    if (!raw || isNaN(abonoId)) {
      return res.status(config.httpCodes.BAD_REQUEST).json({
        success: false,
        message: "Abono ID is required",
      });
    }

    const abono = await Abono.findById(abonoId);
    if (!abono) {
      return res.status(config.httpCodes.NOT_FOUND).json({
        success: false,
        message: "Abono no encontrado",
      });
    }

    if (!(await userCanAccessPlaya(req.user, parseInt(abono.id_playa)))) {
      return res.status(config.httpCodes.FORBIDDEN).json({
        success: false,
        message: "Access denied to this playa",
      });
    }

    req.abono = abono;
    req.playaId = abono.id_playa;

    next();
  } catch (error) {
    console.error("Abono playa access check error:", error);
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
  checkAbonoPlayaAccess,
  checkAutoPlayaAccess: checkVehiclePlayaAccess(Auto, "Auto"),
  checkMotoPlayaAccess: checkVehiclePlayaAccess(Moto, "Moto"),
};
