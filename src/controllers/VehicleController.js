const VehicleService = require('../services/VehicleService');
const config = require('../config/server');

// Maps a failed service result to an HTTP status.
const failureStatus = (result) => {
  if (result.code === 'INVALID_STATE') return config.httpCodes.BAD_REQUEST;
  if (result.code === 'INVALID_TRANSITION' || result.code === 'PLAYA_CLOSED') {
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