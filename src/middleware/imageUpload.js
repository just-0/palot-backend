const express = require("express");
const config = require("../config/server");
const { MAX_BYTES } = require("../services/PlayaImageService");

const rawImage = express.raw({
  type: ["image/jpeg", "image/png", "image/webp"],
  limit: MAX_BYTES,
});

// Reads an image sent as the raw request body into req.body (a Buffer) and
// turns parser failures into a message the admin can act on.
const imageBody = (req, res, next) => {
  rawImage(req, res, (error) => {
    if (error) {
      const tooLarge = error.type === "entity.too.large";
      return res.status(tooLarge ? 413 : config.httpCodes.BAD_REQUEST).json({
        success: false,
        message: tooLarge
          ? "La imagen supera los 5 MB"
          : "No se pudo leer la imagen",
      });
    }
    next();
  });
};

module.exports = { imageBody };
