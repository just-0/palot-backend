const config = require('../config/server');
const { isValidPlate, INVALID_PLATE_MESSAGE } = require('../utils/plate');

const validateLogin = (req, res, next) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Username and password are required'
    });
  }

  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Username and password must be strings'
    });
  }

  next();
};

const validatePlayaId = (req, res, next) => {
  const idPlaya = req.query.idPlaya || req.query.id_playa;

  if (!idPlaya) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Playa ID is required'
    });
  }

  if (isNaN(parseInt(idPlaya))) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Playa ID must be a number'
    });
  }

  next();
};

const validateVehicleId = (req, res, next) => {
  const id = req.params.id_auto || req.params.id_moto;

  if (!id) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Vehicle ID is required'
    });
  }

  if (isNaN(parseInt(id))) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Vehicle ID must be a number'
    });
  }

  next();
};

// `horaEntrada` is still accepted in the body for backward compatibility but is
// ignored: the entry time is always stamped with the server clock.
const validateManualVehicle = (req, res, next) => {
  const { placa, id_playa, state } = req.body;

  if (!placa || !id_playa || state === undefined) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'All fields are required: placa, id_playa, state'
    });
  }

  if (typeof placa !== 'string') {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'Placa must be a string'
    });
  }

  // Any way of writing the plate is accepted ("v1s-209", "V1S 209"); it is
  // stored clean, dash kept as typed. Only the length of its key is checked.
  if (!isValidPlate(placa)) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      code: 'INVALID_PLATE',
      message: INVALID_PLATE_MESSAGE
    });
  }

  if (isNaN(parseInt(id_playa)) || isNaN(parseInt(state))) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'id_playa and state must be numbers'
    });
  }

  // A manual entry can only be created as "no ticket" (0) or "entry ticket
  // printed" (1). Paid (2) is reached only through the payment endpoints.
  if (![0, 1].includes(parseInt(state))) {
    return res.status(config.httpCodes.BAD_REQUEST).json({
      success: false,
      message: 'state must be 0 or 1'
    });
  }

  next();
};

module.exports = {
  validateLogin,
  validatePlayaId,
  validateVehicleId,
  validateManualVehicle
};