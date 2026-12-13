const config = require("../config/server");
const prisma = require("../config/prisma");

// La cámara Hikvision no puede firmar un JWT, así que se autentica con un
// secreto por playa (cam_token) que envía en el header x-camera-token o en
// ?token=. Identificamos la playa por ese token — NO por la IP de origen, que
// es spoofeable. Sin token válido, se rechaza.
const authenticateCamera = async (req, res, next) => {
  try {
    const token =
      req.headers["x-camera-token"] || req.query.token || req.body?.token;

    if (!token) {
      return res.status(config.httpCodes.UNAUTHORIZED).json({
        success: false,
        message: "Camera token required",
      });
    }

    const playa = await prisma.playa.findFirst({
      where: { cam_token: String(token) },
    });

    if (!playa) {
      return res.status(config.httpCodes.UNAUTHORIZED).json({
        success: false,
        message: "Invalid camera token",
      });
    }

    req.cameraPlaya = playa;
    next();
  } catch (error) {
    console.error("Camera auth error:", error);
    res.status(config.httpCodes.INTERNAL_ERROR).json({
      success: false,
      message: "Camera authentication error",
    });
  }
};

module.exports = { authenticateCamera };
