const axios = require("axios");
const Auto = require("../models/Auto");
const Playa = require("../models/Playa");
const utils = require("../utils/xmlParser");
const config = require("../config/server");
const moment = require("moment-timezone");

class CameraService {
  static async getPlayaById(idPlaya) {
    return Playa.findById(idPlaya);
  }

  static async getPlatesFromCamera(idPlaya) {
    try {
      // Obtener datos de la playa incluyendo configuración de cámara
      const playa = await Playa.findById(idPlaya);
      if (!playa) {
        return {
          success: false,
          data: [],
          message: "Playa not found",
        };
      }

      // Verificar si la playa tiene configuración de cámara
      if (!playa.cam_url || !playa.cam_user || !playa.cam_password) {
        return {
          success: false,
          data: [],
          message: "Camera not configured for this playa",
        };
      }

      const response = await axios({
        method: "GET",
        url: playa.cam_url,
        timeout: config.camera.timeout || 5000,
        headers: {
          "Content-Type": "text/plain",
          Authorization:
            "Basic " +
            Buffer.from(playa.cam_user + ":" + playa.cam_password).toString(
              "base64"
            ),
        },
        data: '<?xml version="1.0" encoding="UTF-8"?>\r\n<Root></Root>\r\n',
      });

      try {
        const parsedPlates = await utils.parseXML(response.data);
        const newPlates = await this.filterNewPlates(parsedPlates);
        await Auto.insertBulk(newPlates, idPlaya);

        return {
          success: true,
          data: newPlates,
          message: "Plates retrieved successfully",
        };
      } catch (parseError) {
        return {
          success: false,
          data: [],
          message: "Error parsing camera data",
        };
      }
    } catch (error) {
      return {
        success: false,
        data: [],
        message: "Camera not available",
      };
    }
  }

  static async filterNewPlates(plates) {
    try {
      if (!plates || plates.length === 0) return [];

      const plateNumbers = plates.map((plate) => plate.plateNumber);
      const existingPlates = await Auto.findExistingPlates(plateNumbers);

      const newPlates = plates.filter(
        (plate) =>
          !existingPlates.has(
            `${plate.plateNumber}-${Auto.convertCaptureTimeToDate(
              plate.captureTime
            )}`
          )
      );

      return newPlates;
    } catch (error) {
      return [];
    }
  }

  /**
   * Procesa una detección de vehículo desde cámara Hikvision
   * Identifica la playa por IP, valida que esté abierta y crea el registro del auto
   * @param {Object} detectionData - Datos de la detección (licensePlate, sourceIP, dateTime, etc.)
   * @returns {Object} - Resultado con success, data y message
   */
  static async processVehicleDetection(detectionData) {
    try {
      const { playa, licensePlate, dateTime } = detectionData;

      if (!playa) {
        return { success: false, message: "Playa no autenticada" };
      }

      if (playa.estado !== "abierto") {
        return {
          success: false,
          message: `Playa ${playa.nombre} está cerrada`,
        };
      }

      const placa = licensePlate.toUpperCase();

      // Dedup: la Hikvision re-dispara varios eventos por el mismo vehículo
      // (y al avanzar). Si ya hay un auto de esta placa dentro (sin salida),
      // devolver ese en vez de crear otra fila cobrable.
      const active = await Auto.findActiveByPlate(placa, playa.id_playa);
      if (active) {
        return {
          success: true,
          data: active,
          duplicate: true,
          message: "Vehículo ya registrado (evento duplicado ignorado)",
        };
      }

      const horaEntrada = dateTime
        ? this.parseCameraDateTimeToDate(dateTime)
        : moment().tz(config.timezone).toDate();

      // Registrar SIN esperar la imagen: la cámara debe recibir respuesta rápida.
      const newAuto = await Auto.create({
        id_playa: playa.id_playa,
        placa,
        horaEntrada,
        image: null,
        state: 0, // Estado inicial: NO TICKET
      });

      // La foto de la placa se baja en segundo plano (best-effort) para no
      // bloquear la respuesta ANPR si la cámara está lenta o inalcanzable.
      this.attachPlateImage(newAuto, playa, dateTime, licensePlate);

      return {
        success: true,
        data: newAuto,
        message: "Vehículo registrado exitosamente",
      };
    } catch (error) {
      return {
        success: false,
        message: `Error interno: ${error.message}`,
      };
    }
  }

  // Baja la imagen de la placa desde la cámara y, si la obtiene, actualiza el
  // registro y avisa por WebSocket. Nunca lanza: la imagen es opcional.
  static async attachPlateImage(auto, playa, dateTime, licensePlate) {
    try {
      const imageUrl = await this.generatePlateImageUrl(
        playa,
        dateTime,
        licensePlate
      );
      if (!imageUrl) return;

      await Auto.updateImage(auto.id_auto, imageUrl);

      if (global.io) {
        global.io.to(`playa-${playa.id_playa}`).emit("vehicle-image-updated", {
          id_auto: auto.id_auto,
          image: imageUrl,
          id_playa: playa.id_playa,
        });
      }
    } catch (_) {
      // best-effort: sin imagen no pasa nada
    }
  }

  /**
   * Genera la URL de la imagen consultando el endpoint de la cámara de la playa
   * Obtiene el picName real desde /ISAPI/Traffic/channels/1/vehicleDetect/plates
   * @param {string} sourceIP - IP de la cámara
   * @param {string} dateTime - Timestamp del evento (formato de cámara: 20250725T140730-500)
   * @param {string} licensePlate - Placa detectada para validación
   * @returns {string} - URL completa de la imagen
   */
  static async generatePlateImageUrl(playa, dateTime, licensePlate) {
    try {
      if (!playa || !playa.cam_url || !playa.cam_user || !playa.cam_password) {
        return null;
      }
      const apiBaseUrl = process.env.API_BASE_URL || "http://localhost:3000";

      // Construir XML de solicitud - usar tiempo desde hace 2 horas para asegurar que incluya la detección
      const baseTime = moment()
        .subtract(2, "hours")
        .format("YYYY-MM-DD[T]HH:mm:ss-05:00");
      const requestXML = `<AfterTime version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema">
<picTime>${baseTime}</picTime>
</AfterTime>`;

      // Construir URL del endpoint de la cámara usando cam_url de la playa
      let cameraBaseUrl = playa.cam_url;
      // Asegurar que no termine en /
      if (cameraBaseUrl.endsWith("/")) {
        cameraBaseUrl = cameraBaseUrl.slice(0, -1);
      }
      const cameraUrl = `${cameraBaseUrl}/ISAPI/Traffic/channels/1/vehicleDetect/plates`;

      const authHeader =
        "Basic " +
        Buffer.from(playa.cam_user + ":" + playa.cam_password).toString(
          "base64"
        );

      const response = await axios({
        method: "POST",
        url: cameraUrl,
        timeout: 8000,
        headers: {
          "Content-Type": "application/xml",
          Authorization: authHeader,
        },
        data: requestXML,
      });

      // Parsear respuesta XML
      const xml2js = require("xml2js");
      const parser = new xml2js.Parser({
        explicitArray: false,
        ignoreAttrs: false,
        trim: true,
      });

      const parsedXML = await parser.parseStringPromise(response.data);
      const plates = parsedXML.Plates?.Plate;

      if (!plates) {
        return null;
      }

      // Convertir a array si es un solo elemento
      const plateArray = Array.isArray(plates) ? plates : [plates];


      // Buscar la placa específica que coincida con la detectada
      let targetPlate = null;

      if (licensePlate) {
        targetPlate = plateArray.find(
          (plate) =>
            plate.plateNumber &&
            plate.plateNumber.toUpperCase() === licensePlate.toUpperCase()
        );
      }

      // Si no se encuentra por placa exacta, usar el último elemento (más reciente)
      if (!targetPlate && plateArray.length > 0) {
        targetPlate = plateArray[plateArray.length - 1];
      }

      if (targetPlate && targetPlate.picName) {
        // El proxy resuelve host y credenciales por id_playa (sin exponer IP).
        return `${apiBaseUrl}/api/camera/image/${targetPlate.picName}.jpg?id_playa=${playa.id_playa}`;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  /**
   * Parsea el formato de fecha/hora específico de la cámara y lo convierte a Date
   * Entrada: 20250724T175932-500
   * Salida: Date object
   * @param {string} cameraDateTime - Formato de cámara
   * @returns {Date} - Objeto Date
   */
  static parseCameraDateTimeToDate(cameraDateTime) {
    try {
      if (!cameraDateTime || typeof cameraDateTime !== "string") {
        return moment().tz(config.timezone).toDate();
      }

      // Formato de entrada: 20250724T175932-500  (últimos dígitos = offset UTC)
      const match = cameraDateTime.match(/^(\d{8})T(\d{6})([+-]\d{2,4})?/);

      if (match) {
        const datePart = match[1]; // 20250724
        const timePart = match[2]; // 175932
        const rawOffset = match[3]; // -500 / -0500 / undefined

        const year = datePart.substring(0, 4);
        const month = datePart.substring(4, 6);
        const day = datePart.substring(6, 8);
        const hour = timePart.substring(0, 2);
        const minute = timePart.substring(2, 4);
        const second = timePart.substring(4, 6);

        // Normalizar el offset (-500 → -05:00) y respetarlo para no perder
        // hasta 5 horas si el servidor no está en zona Lima.
        let offset = config.timezone;
        if (rawOffset) {
          const sign = rawOffset[0];
          const digits = rawOffset.slice(1).padStart(4, "0");
          offset = `${sign}${digits.slice(0, 2)}:${digits.slice(2)}`;
        }

        const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
        const date = rawOffset
          ? moment.parseZone(`${iso}${offset}`)
          : moment.tz(iso, config.timezone);

        if (date.isValid()) {
          return date.toDate();
        }
      }

      // Fallback: intentar parsear como fecha normal
      const date = moment(
        cameraDateTime,
        ["YYYYMMDD[T]HHmmss", "YYYY-MM-DD[T]HH:mm:ss", moment.ISO_8601],
        true
      );
      if (date.isValid()) {
        return date.toDate();
      } else {
        // Último fallback: usar fecha actual del sistema
        return moment().tz(config.timezone).toDate();
      }
    } catch (error) {
      return moment().tz(config.timezone).toDate();
    }
  }
}

module.exports = CameraService;
