const db = require("../config/database");
const { plateKey, plateKeySql } = require("../utils/plate");

// Plates are matched by key (no dash) on both sides: an abono sold for
// "V1S209" covers the vehicle stored as "V1S-209" and the reverse.
const PLACA_KEY = plateKeySql("placa");

// Abono rows are written with raw SQL, like Auto and Moto, so their DATETIME
// columns hold Lima wall-clock time and compare directly with hora_entrada /
// hora_salida. Dates are passed in as already formatted strings, and `placa`
// as a clean plate (utils/plate.js), stored the way it was typed.
class Abono {
  static async listByPlaya(idPlaya) {
    try {
      const query = `
        SELECT * FROM Abono
        WHERE id_playa = ? AND anulado_en IS NULL
        ORDER BY creado_en DESC, id_abono DESC
      `;
      return await db.query(query, [idPlaya]);
    } catch (error) {
      throw new Error(`Error getting abonos: ${error.message}`);
    }
  }

  static async findById(id) {
    try {
      const results = await db.query("SELECT * FROM Abono WHERE id_abono = ?", [
        id,
      ]);
      return results.length > 0 ? results[0] : null;
    } catch (error) {
      throw new Error(`Error finding abono: ${error.message}`);
    }
  }

  /**
   * Inserts the abono unless a non-cancelled one for the same plate overlaps
   * its validity. Check and insert run in one transaction that first locks
   * the playa row, so two simultaneous requests for the same plate cannot
   * both pass the check.
   *
   * Returns { id } on success, { conflict: <existing row> } on overlap, or
   * { playaMissing: true } when the playa does not exist.
   */
  static async createIfNoOverlap(data) {
    return db.transaction(async (run) => {
      const playa = await run(
        "SELECT id_playa FROM Playa WHERE id_playa = ? FOR UPDATE",
        [data.id_playa]
      );
      if (playa.length === 0) return { playaMissing: true };

      const overlapping = await run(
        `SELECT * FROM Abono
         WHERE id_playa = ? AND ${PLACA_KEY} = ? AND anulado_en IS NULL
           AND vigente_desde <= ? AND vigente_hasta >= ?
         ORDER BY vigente_hasta DESC
         LIMIT 1
         FOR UPDATE`,
        [
          data.id_playa,
          plateKey(data.placa),
          data.vigente_hasta,
          data.vigente_desde,
        ]
      );
      if (overlapping.length > 0) return { conflict: overlapping[0] };

      const insert = await run(
        `INSERT INTO Abono
           (id_playa, placa, tipo, vehiculo, nombre, telefono, monto,
            vigente_desde, vigente_hasta, creado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          data.id_playa,
          data.placa,
          data.tipo,
          data.vehiculo,
          data.nombre,
          data.telefono,
          data.monto,
          data.vigente_desde,
          data.vigente_hasta,
          data.creado_por,
          data.creado_en,
        ]
      );
      return { id: insert.insertId };
    });
  }

  // Soft cancel. Returns false when the abono was already cancelled.
  static async cancel(id, when) {
    try {
      const result = await db.query(
        "UPDATE Abono SET anulado_en = ? WHERE id_abono = ? AND anulado_en IS NULL",
        [when, id]
      );
      return result.affectedRows > 0;
    } catch (error) {
      throw new Error(`Error cancelling abono: ${error.message}`);
    }
  }

  /**
   * The abono that matters for one stay of a plate: among those whose
   * validity touches the stay (started by the exit, ended after the entry),
   * the one that ends last. The caller decides whether it still covers the
   * exit or had expired by then.
   *
   * `run` is a transaction's query helper when the decision must be atomic
   * with closing the stay: the read then locks the row, so a cancellation
   * either committed before it (and is seen) or waits for the stay to close.
   * Without `run` it is a plain read, used to re-derive a past decision;
   * there an abono cancelled after the exit still counts.
   */
  static async findForStay({ idPlaya, placa, entrada, salida }, run) {
    const locking = typeof run === "function";
    const notCancelled = locking
      ? "anulado_en IS NULL"
      : "(anulado_en IS NULL OR anulado_en > ?)";
    const query = `
      SELECT * FROM Abono
      WHERE id_playa = ? AND ${PLACA_KEY} = ? AND ${notCancelled}
        AND vigente_desde <= ? AND vigente_hasta > ?
      ORDER BY vigente_hasta DESC
      LIMIT 1
      ${locking ? "LOCK IN SHARE MODE" : ""}
    `;
    const key = plateKey(placa);
    const params = locking
      ? [idPlaya, key, salida, entrada]
      : [idPlaya, key, salida, salida, entrada];
    const rows = locking
      ? await run(query, params)
      : await db.query(query, params);
    return rows.length > 0 ? rows[0] : null;
  }
}

module.exports = Abono;
