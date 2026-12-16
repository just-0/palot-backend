const moment = require("moment-timezone");
const config = require("../config/server");
const Abono = require("../models/Abono");
const {
  cleanPlate,
  isValidPlate,
  INVALID_PLATE_MESSAGE,
} = require("../utils/plate");

const DATE_FORMAT = process.env.DATE_FORMAT || "YYYY-MM-DD HH:mm:ss";

// "mensual" runs between two calendar days. The short passes are a flat
// amount agreed with the cashier, valid from the moment they are sold until
// an hour the cashier sets (a night pass normally crosses midnight).
const TIPOS = ["mensual", "dia", "tarde", "noche"];
const SHORT_TIPOS = ["dia", "tarde", "noche"];
const VEHICULOS = ["auto", "moto"];

const TIPO_LABELS = {
  mensual: "mensual",
  dia: "por día",
  tarde: "por tarde",
  noche: "por noche",
};

const MAX_NOMBRE = 80;
const MAX_MONTO = 99999999.99;

const invalid = (message) => ({ success: false, code: "INVALID", message });

class AbonoService {
  static now() {
    return moment().tz(config.timezone).startOf("second");
  }

  /**
   * Default end of a short pass sold at `now`, or null when that hour has
   * already passed today and the cashier has to choose one.
   *   dia   -> today 23:59
   *   tarde -> today 19:00
   *   noche -> the next 09:00 (tomorrow's, unless it is sold after midnight)
   * Mirrored in the frontend form.
   */
  static defaultHasta(tipo, now) {
    const today = now.clone().startOf("day");
    let hasta = null;
    if (tipo === "dia") hasta = today.clone().hour(23).minute(59);
    if (tipo === "tarde") hasta = today.clone().hour(19);
    if (tipo === "noche") {
      hasta = today.clone().hour(9);
      if (!hasta.isAfter(now)) hasta.add(1, "day");
    }
    if (!hasta) return null;
    hasta = hasta.endOf("minute").startOf("second");
    return hasta.isAfter(now) ? hasta : null;
  }

  // "YYYY-MM-DD" as a calendar day of the playa's timezone.
  static parseDay(value) {
    if (typeof value !== "string") return null;
    const day = moment.tz(value.trim(), "YYYY-MM-DD", true, config.timezone);
    return day.isValid() ? day : null;
  }

  // A date-time. Without an offset it is wall-clock time of the playa's
  // timezone (what <input type="datetime-local"> sends); with "Z" or an
  // offset it is that exact instant.
  static parseDateTime(value) {
    if (typeof value !== "string") return null;
    const text = value.trim();
    const local = moment.tz(
      text,
      [
        "YYYY-MM-DDTHH:mm",
        "YYYY-MM-DDTHH:mm:ss",
        "YYYY-MM-DD HH:mm",
        "YYYY-MM-DD HH:mm:ss",
      ],
      true,
      config.timezone
    );
    if (local.isValid()) return local;

    if (/(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
      const instant = moment(text, moment.ISO_8601, true);
      if (instant.isValid()) return instant.tz(config.timezone);
    }
    return null;
  }

  /**
   * Validity window of a new abono, or { error } with a Spanish message.
   * Every window ends on second 59: "hasta 19:00" includes minute 19:00, and
   * a mensual ends with its last day.
   */
  static buildValidity(tipo, body, now) {
    let desde;
    let hasta;

    if (tipo === "mensual") {
      if (body.vigente_desde != null && body.vigente_desde !== "") {
        const day =
          this.parseDay(body.vigente_desde) ||
          this.parseDateTime(body.vigente_desde);
        if (!day) return { error: "La fecha de inicio no es válida" };
        desde = day.clone().startOf("day");
      } else {
        desde = now.clone().startOf("day");
      }

      if (body.vigente_hasta != null && body.vigente_hasta !== "") {
        const day =
          this.parseDay(body.vigente_hasta) ||
          this.parseDateTime(body.vigente_hasta);
        if (!day) return { error: "La fecha de fin no es válida" };
        hasta = day.clone().endOf("day").startOf("second");
      } else {
        hasta = desde.clone().add(1, "month").endOf("day").startOf("second");
      }
    } else {
      // Short passes always start when they are sold.
      desde = now.clone();

      if (body.vigente_hasta != null && body.vigente_hasta !== "") {
        const parsed = this.parseDateTime(body.vigente_hasta);
        if (!parsed) return { error: "La hora de fin no es válida" };
        hasta = parsed.clone().endOf("minute").startOf("second");
        // A short pass starts now, so an end that is not after now is a
        // past hour, not a reversed range.
        if (!hasta.isAfter(now)) {
          return { error: "Esa hora ya pasó: elige una hora futura" };
        }
      } else {
        hasta = this.defaultHasta(tipo, now);
        if (!hasta) {
          return { error: "Indica hasta qué hora es válido el abono" };
        }
      }
    }

    if (!hasta.isAfter(desde)) {
      return { error: "La vigencia debe terminar después de empezar" };
    }
    if (!hasta.isAfter(now)) {
      return {
        error: "La vigencia ya terminó: elige una fecha u hora futura",
      };
    }
    return { desde, hasta };
  }

  // Row as the API returns it. `vigente` is computed against the server clock.
  static toPublic(row, now = this.now()) {
    const desde = moment(row.vigente_desde);
    const hasta = moment(row.vigente_hasta);
    let estado = "vigente";
    if (now.isBefore(desde)) estado = "por_iniciar";
    else if (now.isAfter(hasta)) estado = "vencido";

    return {
      id_abono: row.id_abono,
      id_playa: row.id_playa,
      placa: row.placa,
      tipo: row.tipo,
      vehiculo: row.vehiculo,
      nombre: row.nombre,
      telefono: row.telefono,
      monto: parseFloat(row.monto),
      vigente_desde: row.vigente_desde,
      vigente_hasta: row.vigente_hasta,
      creado_por: row.creado_por,
      creado_en: row.creado_en,
      vigente: estado === "vigente",
      estado,
    };
  }

  static async list(idPlaya) {
    try {
      const now = this.now();
      const rows = await Abono.listByPlaya(idPlaya);
      return { success: true, data: rows.map((row) => this.toPublic(row, now)) };
    } catch (error) {
      console.error("Error getting abonos:", error);
      return { success: false, message: "Error al obtener los abonos" };
    }
  }

  static async create(idPlaya, body, user) {
    try {
      const input = body || {};

      if (typeof input.placa !== "string" || !isValidPlate(input.placa)) {
        return invalid(INVALID_PLATE_MESSAGE);
      }
      const placa = cleanPlate(input.placa);

      const tipo = String(input.tipo ?? "").toLowerCase();
      if (!TIPOS.includes(tipo)) {
        return invalid("El tipo de abono no es válido");
      }

      const vehiculo = String(input.vehiculo ?? "").toLowerCase();
      if (!VEHICULOS.includes(vehiculo)) {
        return invalid("Indica si el vehículo es auto o moto");
      }

      const nombre =
        typeof input.nombre === "string"
          ? input.nombre.trim().replace(/\s+/g, " ")
          : "";
      if (!nombre) return invalid("Ingresa el nombre del titular");
      if (nombre.length > MAX_NOMBRE) {
        return invalid(
          `El nombre del titular no puede pasar de ${MAX_NOMBRE} caracteres`
        );
      }

      let telefono = null;
      if (input.telefono != null && String(input.telefono).trim() !== "") {
        telefono = String(input.telefono).trim().replace(/\s+/g, " ");
        if (!/^\+?[0-9 ]+$/.test(telefono)) {
          return invalid(
            "El teléfono solo puede tener números, espacios y un + al inicio"
          );
        }
        const digits = telefono.replace(/\D/g, "").length;
        if (digits < 6 || digits > 15) {
          return invalid("El teléfono debe tener entre 6 y 15 dígitos");
        }
      }

      const rawMonto =
        typeof input.monto === "string" ? input.monto.trim() : input.monto;
      const monto =
        rawMonto === "" || rawMonto == null || typeof rawMonto === "boolean"
          ? NaN
          : Number(rawMonto);
      if (!Number.isFinite(monto) || monto < 0 || monto > MAX_MONTO) {
        return invalid("Ingresa un monto válido (0 o más)");
      }

      const now = this.now();
      const validity = this.buildValidity(tipo, input, now);
      if (validity.error) return invalid(validity.error);

      const result = await Abono.createIfNoOverlap({
        id_playa: idPlaya,
        placa,
        tipo,
        vehiculo,
        nombre,
        telefono,
        monto: (Math.round(monto * 100) / 100).toFixed(2),
        vigente_desde: validity.desde.format(DATE_FORMAT),
        vigente_hasta: validity.hasta.format(DATE_FORMAT),
        creado_por: String(user?.nombre || user?.id || "desconocido"),
        creado_en: now.format(DATE_FORMAT),
      });

      if (result.playaMissing) {
        return {
          success: false,
          code: "PLAYA_NOT_FOUND",
          message: "Playa no encontrada",
        };
      }

      if (result.conflict) {
        const other = result.conflict;
        const hasta = moment(other.vigente_hasta)
          .tz(config.timezone)
          .format("DD/MM/YYYY HH:mm");
        return {
          success: false,
          code: "ABONO_OVERLAP",
          message: `La placa ${placa} ya tiene un abono ${
            TIPO_LABELS[other.tipo] || other.tipo
          } que cubre esas fechas (válido hasta ${hasta}). Anúlalo o elige otras fechas.`,
          conflict: this.toPublic(other, now),
        };
      }

      const created = await Abono.findById(result.id);
      return {
        success: true,
        data: this.toPublic(created, now),
        message: "Abono registrado",
      };
    } catch (error) {
      console.error("Error creating abono:", error);
      return { success: false, message: "Error al registrar el abono" };
    }
  }

  // Soft cancel. Cancelling twice is not an error.
  static async cancel(idAbono) {
    try {
      const cancelled = await Abono.cancel(
        idAbono,
        this.now().format(DATE_FORMAT)
      );
      return {
        success: true,
        alreadyCancelled: !cancelled,
        message: cancelled ? "Abono anulado" : "El abono ya estaba anulado",
      };
    } catch (error) {
      console.error("Error cancelling abono:", error);
      return { success: false, message: "Error al anular el abono" };
    }
  }
}

AbonoService.TIPOS = TIPOS;
AbonoService.SHORT_TIPOS = SHORT_TIPOS;

module.exports = AbonoService;
