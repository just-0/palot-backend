const VehicleService = require('../services/VehicleService');
const config = require('../config/server');

// Maps a failed service result to an HTTP status.
const failureStatus = (result) => {
  if (result.code === 'INVALID_STATE' || result.code === 'INVALID_PLATE') {
    return config.httpCodes.BAD_REQUEST;
  }
  if (
    [
      'INVALID_TRANSITION',
      'PLAYA_CLOSED',
      'STAY_CLOSED',
      'PLATE_INSIDE',
      'VEHICLE_DISCARDED'
    ].includes(result.code)
  ) {
    return config.httpCodes.CONFLICT;
  }
  if (result.code === 'PLAYA_NOT_FOUND') return config.httpCodes.NOT_FOUND;
  if ((result.message || '').includes('not found')) {
    return config.httpCodes.NOT_FOUND;
  }
  return config.httpCodes.INTERNAL_ERROR;
};

class VehicleController {
  static async getAutos(req, res) {
    try {
      const idPlaya = req.playaId ?? (req.query.idPlaya || req.query.id_playa);
      const result = await VehicleService.getAutos(idPlaya);

      if (result.success) {
        res.status(config.httpCodes.OK).json(result.data);
      } else {
        res.status(config.httpCodes.INTERNAL_ERROR).json({
          success: false,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Get autos controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async getMotos(req, res) {
    try {
      const idPlaya = req.playaId ?? (req.query.idPlaya || req.query.id_playa);
      const result = await VehicleService.getMotos(idPlaya);

      if (result.success) {
        res.status(config.httpCodes.OK).json(result.data);
      } else {
        res.status(config.httpCodes.INTERNAL_ERROR).json({
          success: false,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Get motos controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async updateAutoState(req, res) {
    try {
      // Prefer the id the access middleware verified.
      const id = req.vehicleId ?? req.params.id_auto;
      // `??` en vez de `||`: state=0 es válido y no debe caer al query param.
      const rawState = req.body.state ?? req.query.state;
      const state = parseInt(rawState);
      if (rawState === undefined || rawState === null || isNaN(state)) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "state must be a number",
        });
      }

      const result = await VehicleService.updateAutoState(id, state);

      if (result.success) {
        res.status(config.httpCodes.OK).json(result);
      } else {
        res.status(failureStatus(result)).json(result);
      }
    } catch (error) {
      console.error('Update auto state controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async updateMotoState(req, res) {
    try {
      const id = req.vehicleId ?? req.params.id_moto;
      const rawState = req.body.state ?? req.query.state;
      const state = parseInt(rawState);
      if (rawState === undefined || rawState === null || isNaN(state)) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "state must be a number",
        });
      }

      const result = await VehicleService.updateMotoState(id, state);

      if (result.success) {
        res.status(config.httpCodes.OK).json(result);
      } else {
        res.status(failureStatus(result)).json(result);
      }
    } catch (error) {
      console.error('Update moto state controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async processAutoPayment(req, res) {
    try {
      // Act on the vehicle id the access middleware verified.
      const result = await VehicleService.processAutoPayment({
        ...req.body,
        id: req.vehicleId ?? req.body.id,
      });

      if (result.success) {
        res.status(config.httpCodes.OK).json(result.data);
      } else {
        res.status(failureStatus(result)).json({
          success: false,
          code: result.code,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Process auto payment controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async processMotoPayment(req, res) {
    try {
      const result = await VehicleService.processMotoPayment({
        ...req.body,
        id: req.vehicleId ?? req.body.id,
      });

      if (result.success) {
        res.status(config.httpCodes.OK).json(result.data);
      } else {
        res.status(failureStatus(result)).json({
          success: false,
          code: result.code,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Process moto payment controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  // Shared by the auto and moto plate edit: `update` is the service method,
  // `type` tells the other cashier screens which list the row belongs to.
  static async respondPlateUpdate(req, res, update, type, id) {
    try {
      const result = await update({ id, placa: req.body?.placa, user: req.user });

      if (!result.success) {
        return res.status(failureStatus(result)).json({
          success: false,
          code: result.code,
          message: result.message
        });
      }

      // Keep the other screens of this playa in sync (same room and shape as
      // the camera events).
      if (result.changed && global.io) {
        global.io.to(`playa-${result.data.id_playa}`).emit('vehicle-plate-updated', {
          type,
          vehicle: result.data,
          timestamp: new Date().toISOString()
        });
      }

      res.status(config.httpCodes.OK).json(result.data);
    } catch (error) {
      console.error('Update plate controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static updateAutoPlate(req, res) {
    return VehicleController.respondPlateUpdate(
      req,
      res,
      (data) => VehicleService.updateAutoPlate(data),
      'auto',
      req.vehicleId ?? req.params.id_auto
    );
  }

  static updateMotoPlate(req, res) {
    return VehicleController.respondPlateUpdate(
      req,
      res,
      (data) => VehicleService.updateMotoPlate(data),
      'moto',
      req.vehicleId ?? req.params.id_moto
    );
  }

  // Shared by the auto and moto discard, like respondPlateUpdate.
  static async respondDiscard(req, res, discard, type) {
    try {
      const result = await discard({ id: req.vehicleId, user: req.user });

      if (!result.success) {
        return res.status(failureStatus(result)).json({
          success: false,
          code: result.code,
          message: result.message
        });
      }

      if (global.io) {
        global.io.to(`playa-${result.data.id_playa}`).emit('vehicle-discarded', {
          type,
          vehicle: result.data,
          timestamp: new Date().toISOString()
        });
      }

      res.status(config.httpCodes.OK).json(result.data);
    } catch (error) {
      console.error('Discard vehicle controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static discardAuto(req, res) {
    return VehicleController.respondDiscard(
      req,
      res,
      (data) => VehicleService.discardAuto(data),
      'auto'
    );
  }

  static discardMoto(req, res) {
    return VehicleController.respondDiscard(
      req,
      res,
      (data) => VehicleService.discardMoto(data),
      'moto'
    );
  }

  static async createManualAuto(req, res) {
    try {
      // Create in the playa the access middleware verified.
      const result = await VehicleService.createManualAuto({
        ...req.body,
        id_playa: req.playaId ?? req.body.id_playa,
      });

      if (result.success) {
        res.status(config.httpCodes.CREATED).json(result.data);
      } else {
        res.status(failureStatus(result)).json({
          success: false,
          code: result.code,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Create manual auto controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async createManualMoto(req, res) {
    try {
      const result = await VehicleService.createManualMoto({
        ...req.body,
        id_playa: req.playaId ?? req.body.id_playa,
      });

      if (result.success) {
        res.status(config.httpCodes.CREATED).json(result.data);
      } else {
        res.status(failureStatus(result)).json({
          success: false,
          code: result.code,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Create manual moto controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async getBoletas(req, res) {
    try {
      const idPlaya = req.query.id_playa;
      const result = await VehicleService.getBoletas(idPlaya);

      if (result.success) {
        res.status(config.httpCodes.OK).json(result.data);
      } else {
        res.status(config.httpCodes.INTERNAL_ERROR).json({
          success: false,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Get boletas controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }

  static async getTickets(req, res) {
    try {
      const idPlaya = req.query.id_playa;
      const result = await VehicleService.getTickets(idPlaya);

      if (result.success) {
        res.status(config.httpCodes.OK).json(result.data);
      } else {
        res.status(config.httpCodes.INTERNAL_ERROR).json({
          success: false,
          message: result.message
        });
      }
    } catch (error) {
      console.error('Get tickets controller error:', error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: 'Internal server error'
      });
    }
  }
}

module.exports = VehicleController;