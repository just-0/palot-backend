const CameraService = require("../services/CameraService");
const config = require("../config/server");
const xml2js = require("xml2js");
const { cleanPlate, plateKey } = require("../utils/plate");
const PlateImageService = require("../services/PlateImageService");

class CameraController {
  static async getPlatesFromCamera(req, res) {
    try {
      const idPlaya = req.query.id_playa;
      const result = await CameraService.getPlatesFromCamera(idPlaya);
      res.status(config.httpCodes.OK).json(result.data);
    } catch (error) {
      console.error("Camera controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Internal server error",
      });
    }
  }

  /**
   * Procesa notificaciones de cámaras Hikvision para detección de placas
   * Soporta dos formatos:
   * 1. Query params (detección real de placas): ?licensePlate=ABC123&eventType=vehicleDetection
   * 2. XML body (eventos de movimiento): <EventNotificationAlert><eventType>VMD</eventType>...
   *
   * Solo procesa eventos de detección de placas, ignora eventos de movimiento (VMD)
   * Crea automáticamente registros de Auto con estado 1 (NO TICKET)
   */
  static async receiveVehicleDetection(req, res) {
    try {
      // La playa se resuelve por cam_token en el middleware authenticateCamera,
      // no por IP de origen (que es spoofeable).
      const playa = req.cameraPlaya;
      // Sent by camera-agent/ only; the camera itself cannot add headers.
      const fromAgent = Boolean(req.headers["x-palot-agent"]);

      let eventType, plateNumber, channelID, dateTime, eventState;
      let dataSource = "unknown";

      // Detectar formato de datos: Query Params (detección real) vs XML (eventos varios)
      if (
        req.query &&
        Object.keys(req.query).length > 0 &&
        req.query.licensePlate
      ) {
        // Formato 1: Datos en Query Params - Detección real de placas
        eventType = req.query.eventType;
        plateNumber = req.query.licensePlate || req.query.plateNumber;
        channelID = req.query.channelID;
        dateTime = req.query.dateTime;
        eventState = "active";
        dataSource = "query";
      } else if (
        req.headers["content-type"]?.includes("application/xml") ||
        req.headers["content-type"]?.includes("text/xml")
      ) {
        // Formato 2: Datos en XML - Eventos varios (movimiento, etc.)
        if (!req.body || req.body.trim() === "") {
          return res.status(config.httpCodes.BAD_REQUEST).json({
            success: false,
            message: "Invalid notification: XML body is required",
          });
        }

        // Parsear XML
        const parser = new xml2js.Parser({
          explicitArray: false,
          ignoreAttrs: false,
          trim: true,
        });

        let parsedXML;
        try {
          parsedXML = await parser.parseStringPromise(req.body);
        } catch (xmlError) {
          return res.status(config.httpCodes.BAD_REQUEST).json({
            success: false,
            message: "Invalid XML format",
          });
        }

        // Extraer datos del XML
        const alarmEvent =
          parsedXML.AlarmEvent || parsedXML.EventNotificationAlert;
        if (!alarmEvent) {
          return res.status(config.httpCodes.BAD_REQUEST).json({
            success: false,
            message:
              "Invalid XML: AlarmEvent or EventNotificationAlert not found",
          });
        }

        eventType = alarmEvent.eventType;
        plateNumber =
          alarmEvent.plateNumber ||
          alarmEvent.licensePlate ||
          alarmEvent.plateNo;
        channelID = alarmEvent.channelID;
        dateTime = alarmEvent.dateTime;
        eventState = alarmEvent.eventState;
        dataSource = "xml";
      } else {
        // Formato no reconocido
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message:
            "Invalid format: expected query params with licensePlate or XML",
        });
      }

      // Filtrar solo eventos de detección de placas
      const validVehicleEvents = [
        "vehicleDetection",
        "ANPR", // Automatic Number Plate Recognition
        "plateRecognition",
        "licensePlateRecognition",
      ];

      if (!eventType || !validVehicleEvents.includes(eventType)) {
        // Ignorar eventos que no son de detección de placas (ej: VMD)
        const responseXML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus>
  <requestURL>${req.url}</requestURL>
  <statusCode>1</statusCode>
  <statusString>OK</statusString>
  <subStatusCode>Event ignored - not vehicle detection</subStatusCode>
</ResponseStatus>`;

        res.set("Content-Type", "application/xml");
        return res.status(config.httpCodes.OK).send(responseXML);
      }

      // Validar que tenga placa para eventos de detección
      if (!plateNumber || plateKey(plateNumber) === "") {
        const errorXML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus>
  <requestURL>${req.url}</requestURL>
  <statusCode>2</statusCode>
  <statusString>ERROR</statusString>
  <subStatusCode>plateNumber is required for vehicle detection events</subStatusCode>
</ResponseStatus>`;

        res.set("Content-Type", "application/xml");
        return res.status(config.httpCodes.BAD_REQUEST).send(errorXML);
      }

      // Para XML, validar que el evento esté activo
      if (dataSource === "xml" && eventState && eventState !== "active") {
        const errorXML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus>
  <requestURL>${req.url}</requestURL>
  <statusCode>2</statusCode>
  <statusString>ERROR</statusString>
  <subStatusCode>eventState must be active</subStatusCode>
</ResponseStatus>`;

        res.set("Content-Type", "application/xml");
        return res.status(config.httpCodes.BAD_REQUEST).send(errorXML);
      }

      // Procesar la detección de vehículo (playa ya autenticada por token)
      const result = await CameraService.processVehicleDetection({
        playa,
        // Clean plate: what the camera read, dash included (utils/plate.js).
        licensePlate: cleanPlate(plateNumber),
        eventType,
        channelID,
        dateTime,
        eventState,
        dataSource,
        fromAgent,
      });

      if (result.success) {
        // Emitir notificación WebSocket para actualización en tiempo real
        // (not for an agent read that belongs to a vehicle that already left).
        if (result.data && global.io && !(fromAgent && result.data.hora_salida)) {
          global.io
            .to(`playa-${result.data.id_playa}`)
            .emit("vehicle-detected", {
              type: "vehicle-entry",
              vehicle: result.data,
              timestamp: new Date().toISOString(),
            });
        }

        // The agent learns from headers which vehicle its read became, so the
        // XML body stays exactly what the camera expects.
        if (fromAgent) {
          const { duplicate, leaving, data } = result;
          res.set("X-Palot-Auto-Id", String(data.id_auto));
          res.set("X-Palot-Read", leaving ? "leaving" : duplicate ? "known" : "new");
          // A photo of the car driving out is not its entry photo.
          res.set("X-Palot-Photo", data.image || leaving ? "unneeded" : "needed");
        }

        // Respuesta exitosa en formato XML para la cámara
        const responseXML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus>
  <requestURL>${req.url}</requestURL>
  <statusCode>1</statusCode>
  <statusString>OK</statusString>
  <subStatusCode>ok</subStatusCode>
</ResponseStatus>`;

        res.set("Content-Type", "application/xml");
        return res.status(config.httpCodes.OK).send(responseXML);
      } else if (result.internalError) {
        // 500, like any other internal error below: 400 means "rejected".
        throw new Error(result.message);
      } else {
        // Respuesta de error en formato XML
        const errorXML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus>
  <requestURL>${req.url}</requestURL>
  <statusCode>2</statusCode>
  <statusString>ERROR</statusString>
  <subStatusCode>${result.message}</subStatusCode>
</ResponseStatus>`;

        res.set("Content-Type", "application/xml");
        return res.status(config.httpCodes.BAD_REQUEST).send(errorXML);
      }
    } catch (error) {
      console.error("Error procesando notificación de cámara:", error);

      // Respuesta de error crítico en formato XML
      const errorXML = `<?xml version="1.0" encoding="UTF-8"?>
<ResponseStatus>
  <requestURL>${req.url || "/camera/vehicle-detection"}</requestURL>
  <statusCode>3</statusCode>
  <statusString>INTERNAL_ERROR</statusString>
  <subStatusCode>Internal server error</subStatusCode>
</ResponseStatus>`;

      res.set("Content-Type", "application/xml");
      res.status(config.httpCodes.INTERNAL_ERROR).send(errorXML);
    }
  }

  /**
   * Plate photo uploaded by camera-agent/ for a vehicle of the token's playa.
   * The body is the JPEG itself. A vehicle of another playa answers 404, the
   * same as one that does not exist.
   */
  static async receiveVehiclePhoto(req, res) {
    const fail = (status, message) =>
      res.status(status).json({ success: false, message });

    try {
      const rawId = String(req.params.id_auto);
      if (!/^\d{1,10}$/.test(rawId)) {
        return fail(config.httpCodes.BAD_REQUEST, "Invalid vehicle id");
      }

      const photo = req.body;
      if (!Buffer.isBuffer(photo) || photo.length === 0) {
        return fail(config.httpCodes.BAD_REQUEST, "A JPEG body is required");
      }
      if (photo.length > PlateImageService.MAX_BYTES) {
        return fail(413, "The photo is larger than 1 MB");
      }
      if (!PlateImageService.isJpeg(photo)) {
        return fail(415, "The photo is not a JPEG");
      }

      const result = await CameraService.saveAgentPhoto(
        req.cameraPlaya,
        Number(rawId),
        photo
      );
      if (!result) {
        return fail(config.httpCodes.NOT_FOUND, "Vehicle not found");
      }
      res.status(config.httpCodes.OK).json({ success: true, image: result.image });
    } catch (error) {
      console.error("Plate photo upload error:", error);
      fail(config.httpCodes.INTERNAL_ERROR, "Internal server error");
    }
  }
}

module.exports = CameraController;
