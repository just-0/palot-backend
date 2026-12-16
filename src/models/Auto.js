const db = require("../config/database");
const moment = require("moment-timezone");
const config = require("../config/server");
const { cleanPlate, plateKey, plateKeySql } = require("../utils/plate");

class Auto {
  static async getByPlayaAndDate(idPlaya, startDate, endDate) {
    try {
      const query = `
        SELECT 
          Auto.*,
          COALESCE(Boleta.total_pagar, Ticket.total_pagar, Factura.total_pagar) AS total_pagar,
          Ticket.id_ticket AS ticket_id,
          CASE 
            WHEN Boleta.id_boleta IS NOT NULL THEN 'Boleta'
            WHEN Ticket.id_ticket IS NOT NULL THEN 'Ticket'
            WHEN Factura.id_factura IS NOT NULL THEN 'Factura'
            ELSE NULL
          END AS tipo_documento
        FROM Auto
        LEFT JOIN Boleta ON Auto.id_auto = Boleta.id_auto
        LEFT JOIN Ticket ON Auto.id_auto = Ticket.id_auto
        LEFT JOIN Factura ON Auto.id_auto = Factura.id_auto
        WHERE Auto.id_playa = ?
          AND (
            Auto.hora_entrada BETWEEN ? AND ?
            OR Auto.hora_salida IS NULL
            OR Auto.hora_salida BETWEEN ? AND ?
          )
        ORDER BY Auto.hora_entrada DESC
      `;
      // Today's list: entered today, still inside, or left today (whatever
      // day it entered, so a stay closed today does not vanish on reload).
      const results = await db.query(query, [
        idPlaya,
        startDate,
        endDate,
        startDate,
        endDate,
      ]);
      return results;
    } catch (error) {
      throw new Error(`Error getting autos: ${error.message}`);
    }
  }

  static async updateState(id, state) {
    try {
      const query = "UPDATE Auto SET state = ? WHERE id_auto = ?";
      const result = await db.query(query, [state, id]);
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error updating auto state: ${error.message}`);
    }
  }

  // Entry ticket printed: 0 (or unset) -> 1. Idempotent for a row already at
  // 1 (reprint). Never touches a paid row. Returns true when the row matched.
  static async markTicketPrinted(id) {
    try {
      const query =
        "UPDATE Auto SET state = 1 WHERE id_auto = ? AND COALESCE(state, 0) IN (0, 1)";
      const result = await db.query(query, [id]);
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error updating auto state: ${error.message}`);
    }
  }

  static async updateExitTime(id, exitTime, state) {
    try {
      const query =
        "UPDATE Auto SET hora_salida = ?, state = ? WHERE id_auto = ?";
      const result = await db.query(query, [exitTime, state, id]);
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error updating auto exit time: ${error.message}`);
    }
  }

  // Closes the stay of a wrong entry with no charge. The guard on hora_salida
  // is the same one the payment uses, so only one of the two can win.
  // Returns false when the stay was already closed.
  static async discard(id, user, when) {
    try {
      const query = `
        UPDATE Auto
        SET hora_salida = ?, state = 2, descartado_por = ?, descartado_en = ?
        WHERE id_auto = ? AND hora_salida IS NULL
      `;
      const result = await db.query(query, [when, user, when, id]);
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error discarding auto: ${error.message}`);
    }
  }

  static async findById(id) {
    try {
      const query = "SELECT * FROM Auto WHERE id_auto = ?";
      const results = await db.query(query, [id]);
      return results.length > 0 ? results[0] : null;
    } catch (error) {
      throw new Error(`Error finding auto: ${error.message}`);
    }
  }

  static async updateImage(id, image) {
    try {
      const query = "UPDATE Auto SET image = ? WHERE id_auto = ?";
      const result = await db.query(query, [image, id]);
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error updating auto image: ${error.message}`);
    }
  }

  // Sets the image only while the row has none. Returns false when another
  // photo got there first.
  static async setImageIfMissing(id, image) {
    try {
      const query =
        "UPDATE Auto SET image = ? WHERE id_auto = ? AND image IS NULL";
      const result = await db.query(query, [image, id]);
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error updating auto image: ${error.message}`);
    }
  }

  // An entry time as it is stored in hora_entrada (Lima wall-clock, seconds).
  static formatEntryTime(date) {
    return moment(date)
      .tz(config.timezone)
      .format(process.env.DATE_FORMAT || "YYYY-MM-DD HH:mm:ss");
  }

  // `run` is a transaction's query helper when the insert must be atomic with
  // an earlier check.
  static async create(data, run = (sql, params) => db.query(sql, params)) {
    try {
      const fechaEntrada = this.formatEntryTime(data.horaEntrada);

      const query =
        "INSERT INTO Auto (id_playa, placa, hora_entrada, image, state) VALUES (?, ?, ?, ?, ?)";
      const result = await run(query, [
        data.id_playa,
        cleanPlate(data.placa),
        fechaEntrada,
        data.image || null,
        data.state,
      ]);

      // Obtener el registro creado
      const selectQuery = "SELECT * FROM Auto WHERE id_auto = ?";
      const newAuto = await run(selectQuery, [result.insertId]);
      return newAuto[0];
    } catch (error) {
      throw new Error(`Error creating auto: ${error.message}`);
    }
  }

  static async insertBulk(plates, idPlaya) {
    try {
      if (!plates || plates.length === 0) return;

      const values = plates.map((plate) => [
        idPlaya,
        cleanPlate(plate.plateNumber),
        this.convertCaptureTimeToDate(plate.captureTime),
        plate.picName,
      ]);

      // Bulk `VALUES ?` needs array expansion → non-prepared queryRaw.
      const query =
        "INSERT INTO Auto (id_playa, placa, hora_entrada, image) VALUES ?";
      await db.queryRaw(query, [values]);
    } catch (error) {
      throw new Error(`Error inserting bulk autos: ${error.message}`);
    }
  }

  // Camera pull dedup: the detections already stored, as "<key>-<entry time>".
  // Compared by plate key, so the same read with or without its dash counts
  // as the same detection.
  static async findExistingPlates(plateNumbers) {
    try {
      if (!plateNumbers || plateNumbers.length === 0) return new Set();
      // `IN (?)` with an array needs expansion → non-prepared queryRaw.
      const query = `SELECT placa, hora_entrada FROM Auto WHERE ${plateKeySql(
        "placa"
      )} IN (?)`;
      const results = await db.queryRaw(query, [plateNumbers.map(plateKey)]);
      return new Set(
        results.map((row) => `${plateKey(row.placa)}-${row.hora_entrada}`)
      );
    } catch (error) {
      throw new Error(`Error finding existing plates: ${error.message}`);
    }
  }

  static convertCaptureTimeToDate(captureTime) {
    if (!captureTime || typeof captureTime !== "string") {
      return new Date();
    }
    const year = captureTime.substring(0, 4);
    const month = captureTime.substring(4, 6);
    const day = captureTime.substring(6, 8);
    const hour = captureTime.substring(9, 11);
    const minute = captureTime.substring(11, 13);
    const second = captureTime.substring(13, 15);

    const formattedDate = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
    return new Date(formattedDate);
  }

  /**
   * The stay a camera-agent read already belongs to, if any. The agent may
   * deliver late or deliver twice, so "is this plate inside?" is not enough:
   *
   *   - still inside: same rule as findActiveByPlate;
   *   - already left, after the capture: the read is part of that stay, and an
   *     open row for it would charge the same visit twice;
   *   - left up to `exitIgnoreMinutes` before the capture: it is the car
   *     driving out;
   *   - same capture time and same plate as first read: this very read, whose
   *     plate a cashier has corrected since.
   *
   * A discarded row was a wrong entry, not a car that drove out: it only takes
   * reads captured before it was discarded. A later one is a real entry.
   */
  static async findStayForRead(run, { idPlaya, placa, horaEntrada }) {
    const captured = this.formatEntryTime(horaEntrada);
    const leftSince = this.formatEntryTime(
      moment(horaEntrada).subtract(config.camera.exitIgnoreMinutes, "minutes")
    );
    const key = plateKey(placa);
    const rows = await run(
      `SELECT * FROM Auto
       WHERE id_playa = ?
         AND (
           (${plateKeySql("placa")} = ? AND (
             hora_salida IS NULL
             OR hora_salida >= IF(descartado_en IS NULL, ?, ?)
           ))
           OR (${plateKeySql("placa_original")} = ? AND hora_entrada = ?)
         )
       ORDER BY (hora_salida IS NULL) DESC, id_auto DESC
       LIMIT 1`,
      [idPlaya, key, leftSince, captured, key, captured]
    );
    return rows[0] || null;
  }

  // The discarded row a read of the camera itself (no agent) belongs to: the
  // camera may deliver the same event again after the cashier discarded it.
  static async findDiscardedForRead({ idPlaya, placa, horaEntrada }) {
    const key = plateKey(placa);
    const rows = await db.query(
      `SELECT * FROM Auto
       WHERE id_playa = ? AND descartado_en >= ?
         AND (${plateKeySql("placa")} = ? OR ${plateKeySql("placa_original")} = ?)
       ORDER BY id_auto DESC
       LIMIT 1`,
      [idPlaya, this.formatEntryTime(horaEntrada), key, key]
    );
    return rows[0] || null;
  }

  static async findActiveByPlate(placa, idPlaya) {
    try {
      // Compared by plate key on both sides: "V1S-209" already inside is the
      // same vehicle as a new read "V1S209".
      const query = `SELECT * FROM Auto WHERE id_playa = ? AND hora_salida IS NULL AND ${plateKeySql(
        "placa"
      )} = ? LIMIT 1`;
      const results = await db.query(query, [idPlaya, plateKey(placa)]);
      return results.length > 0 ? results[0] : null;
    } catch (error) {
      throw new Error(`Error finding active auto by plate: ${error.message}`);
    }
  }
}

module.exports = Auto;
