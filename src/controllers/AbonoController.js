const AbonoService = require("../services/AbonoService");
const config = require("../config/server");

// Maps a failed service result to an HTTP status.
const failureStatus = (result) => {
  if (result.code === "INVALID") return config.httpCodes.BAD_REQUEST;
  if (result.code === "ABONO_OVERLAP") return config.httpCodes.CONFLICT;
  if (result.code === "PLAYA_NOT_FOUND") return config.httpCodes.NOT_FOUND;
  return config.httpCodes.INTERNAL_ERROR;
};

const sendFailure = (res, result) =>
  res.status(failureStatus(result)).json({
    success: false,
    code: result.code,
    message: result.message,
    ...(result.conflict ? { conflict: result.conflict } : {}),
  });

// Every handler acts on the ids the access middleware verified
// (req.playaId / req.abono), never on an id re-read from the request.
class AbonoController {
  static async list(req, res) {
    try {
      const result = await AbonoService.list(req.playaId);
      if (!result.success) return sendFailure(res, result);
      res.status(config.httpCodes.OK).json(result.data);
    } catch (error) {
      console.error("List abonos controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al obtener los abonos",
      });
    }
  }

  static async create(req, res) {
    try {
      const result = await AbonoService.create(req.playaId, req.body, req.user);
      if (!result.success) return sendFailure(res, result);
      res.status(config.httpCodes.CREATED).json(result.data);
    } catch (error) {
      console.error("Create abono controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al registrar el abono",
      });
    }
  }

  static async cancel(req, res) {
    try {
      const result = await AbonoService.cancel(req.abono.id_abono);
      if (!result.success) return sendFailure(res, result);
      res.status(config.httpCodes.OK).json(result);
    } catch (error) {
      console.error("Cancel abono controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al anular el abono",
      });
    }
  }
}

module.exports = AbonoController;
