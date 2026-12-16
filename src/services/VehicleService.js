const Auto = require("../models/Auto");
const Moto = require("../models/Moto");
const Boleta = require("../models/Boleta");
const Ticket = require("../models/Ticket");
const Factura = require("../models/Factura");
const Cliente = require("../models/Cliente");
const Playa = require("../models/Playa");
const Abono = require("../models/Abono");
const db = require("../config/database");
const moment = require("moment-timezone");
const config = require("../config/server");
const {
  cleanPlate,
  plateKey,
  plateKeySql,
  isValidPlate,
  INVALID_PLATE_MESSAGE,
} = require("../utils/plate");

// What differs between closing the stay of an auto and of a moto.
const VEHICLE_KINDS = {
  auto: {
    label: "Auto",
    model: Auto,
    table: "Auto",
    idColumn: "id_auto",
    tarifa: "tarifaAuto",
    findTicket: (id) => Ticket.findByAuto(id),
    echoId: false,
    paidMessage: "Payment processed successfully",
    errorMessage: "Error processing payment",
  },
  moto: {
    label: "Moto",
    model: Moto,
    table: "Moto",
    idColumn: "id_moto",
    tarifa: "tarifaMoto",
    findTicket: (id) => Ticket.findByMoto(id),
    echoId: true,
    paidMessage: "Moto payment processed successfully",
    errorMessage: "Error processing moto payment",
  },
};

class VehicleService {
  // Cobro autoritativo del servidor. Réplica EXACTA de la fórmula del frontend
  // (playa.component.ts / jsTicketPDF.ts) para que el ticket impreso coincida
  // con el ticket guardado. Nunca se confía en un monto enviado por el cliente.
  static computeHours(horaEntrada, horaSalida, toleranciaMin) {
    const entrada = new Date(horaEntrada).getTime();
    const salida = new Date(horaSalida).getTime();
    let difMs = salida - entrada;
    const tolMs = (parseInt(toleranciaMin) || 0) * 60 * 1000;
    difMs = difMs > tolMs ? difMs - tolMs : 0;
    const horas = Math.ceil(difMs / (1000 * 60 * 60));
    return horas === 0 ? 1 : horas;
  }

  static computeFare(horaEntrada, horaSalida, tarifa, toleranciaMin) {
    const horas = this.computeHours(horaEntrada, horaSalida, toleranciaMin);
    const rate = parseFloat(tarifa) || 0;
    return Math.round(horas * rate * 100) / 100;
  }

  static getTodayDateRange() {
    const todayStart = moment()
      .tz(config.timezone)
      .startOf("day")
      .format(process.env.DATE_FORMAT || "YYYY-MM-DD HH:mm:ss");

    const todayEnd = moment()
      .tz(config.timezone)
      .endOf("day")
      .format(process.env.DATE_FORMAT || "YYYY-MM-DD HH:mm:ss");

    return { todayStart, todayEnd };
  }

  static async getAutos(idPlaya) {
    try {
      const { todayStart, todayEnd } = this.getTodayDateRange();
      const autos = await Auto.getByPlayaAndDate(idPlaya, todayStart, todayEnd);

      return {
        success: true,
        data: autos,
      };
    } catch (error) {
      console.error("Error getting autos:", error);
      return {
        success: false,
        message: "Error retrieving autos",
      };
    }
  }

  static async getMotos(idPlaya) {
    try {
      const { todayStart, todayEnd } = this.getTodayDateRange();
      const motos = await Moto.getByPlayaAndDate(idPlaya, todayStart, todayEnd);

      return {
        success: true,
        data: motos,
      };
    } catch (error) {
      console.error("Error getting motos:", error);
      return {
        success: false,
        message: "Error retrieving motos",
      };
    }
  }

  static async updateAutoState(id, state) {
    try {
      // The only transition allowed here is "entry ticket printed" (-> 1).
      // Paid (2) is set exclusively by the payment flow, together with its
      // Ticket row, so this endpoint can never mark a vehicle as paid.
      if (state !== 1) {
        return {
          success: false,
          code: "INVALID_STATE",
          message: "Only state 1 (entry ticket printed) can be set",
        };
      }

      const auto = await Auto.findById(id);
      if (!auto) {
        return {
          success: false,
          message: "Auto not found",
        };
      }

      const updated = await Auto.markTicketPrinted(id);
      if (!updated) {
        return {
          success: false,
          code: "INVALID_TRANSITION",
          message: "Auto is already paid; its state cannot be changed",
        };
      }

      return {
        success: true,
        message: "Auto state updated successfully",
      };
    } catch (error) {
      console.error("Error updating auto state:", error);
      return {
        success: false,
        message: "Error updating auto state",
      };
    }
  }

  static async updateMotoState(id, state) {
    try {
      // The only transition allowed here is "entry ticket printed" (-> 1).
      // Paid (2) is set exclusively by the payment flow, together with its
      // Ticket row, so this endpoint can never mark a vehicle as paid.
      if (state !== 1) {
        return {
          success: false,
          code: "INVALID_STATE",
          message: "Only state 1 (entry ticket printed) can be set",
        };
      }

      const moto = await Moto.findById(id);
      if (!moto) {
        return {
          success: false,
          message: "Moto not found",
        };
      }

      const updated = await Moto.markTicketPrinted(id);
      if (!updated) {
        return {
          success: false,
          code: "INVALID_TRANSITION",
          message: "Moto is already paid; its state cannot be changed",
        };
      }

      return {
        success: true,
        message: "Moto state updated successfully",
      };
    } catch (error) {
      console.error("Error updating moto state:", error);
      return {
        success: false,
        message: "Error updating moto state",
      };
    }
  }

  static processAutoPayment(data) {
    return this.closeStay(VEHICLE_KINDS.auto, data);
  }

  static processMotoPayment(data) {
    return this.closeStay(VEHICLE_KINDS.moto, data);
  }

  /**
   * How an abono (or none) relates to a stay that ends at `salida`:
   *   covered - valid at the moment of exit: nothing is charged.
   *   expired - it covered part of the stay but ended before the exit: only
   *             the time after `vigente_hasta` is charged.
   *   none    - no abono: the whole stay is charged.
   * `billableFrom` is where the charged time starts.
   */
  static resolveCoverage(abono, horaEntrada, salida) {
    const none = { kind: "none", abono: null, billableFrom: horaEntrada };
    if (!abono) return none;

    const exit = new Date(salida).getTime();
    const desde = new Date(abono.vigente_desde).getTime();
    const hasta = new Date(abono.vigente_hasta).getTime();

    if (desde <= exit && exit <= hasta) {
      return { kind: "covered", abono, billableFrom: null };
    }
    if (hasta < exit && hasta > new Date(horaEntrada).getTime()) {
      return { kind: "expired", abono, billableFrom: abono.vigente_hasta };
    }
    return none;
  }

  // The part of an abono the cashier screen shows next to an exit.
  static abonoSummary(abono) {
    if (!abono) return null;
    return {
      id_abono: abono.id_abono,
      tipo: abono.tipo,
      nombre: abono.nombre,
      vigente_hasta: abono.vigente_hasta,
    };
  }

  /**
   * Closes a stay: the one path behind "Cobrar" and "Registrar salida".
   * The server decides what happens; nothing the client sends (amount, exit
   * time, state) is used.
   *
   *   - Plate covered by an abono at exit: the stay is closed with id_abono
   *     set, NO Ticket row and amount 0.
   *   - Abono expired during the stay: a normal Ticket for the time after it
   *     expired.
   *   - No abono: a normal Ticket for the whole stay.
   *
   * Idempotent and race-safe: the guarded UPDATE (hora_salida IS NULL) takes
   * the row lock first, so of two simultaneous calls only one closes the
   * stay; the other re-reads and returns what the first one did.
   */
  static async closeStay(kind, data) {
    try {
      const vehicle = await kind.model.findById(data.id);
      if (!vehicle) {
        return { success: false, message: `${kind.label} not found` };
      }

      const vehicleId = vehicle[kind.idColumn];
      // The moto response has always carried its id; keep that.
      const extra = kind.echoId ? { [kind.idColumn]: vehicleId } : {};
      const playa = await Playa.getById(vehicle.id_playa);

      if (vehicle.descartado_en) {
        return {
          success: false,
          code: "VEHICLE_DISCARDED",
          message: "Vehículo descartado: no se puede cobrar",
        };
      }

      if (vehicle.hora_salida) {
        return this.alreadyClosedResult(kind, vehicle, playa, extra);
      }

      if (!playa) {
        return { success: false, message: "Playa not found" };
      }

      // Exit time is the server clock (Lima), truncated to the second so the
      // fare is computed from exactly the value that gets stored.
      const salida = moment().tz(config.timezone).startOf("second");
      const fechaSalida = salida.format("YYYY-MM-DD HH:mm:ss");
      const nextState = 2; // closed

      // One transaction: close the stay, decide on the abono, and issue the
      // Ticket when something is owed. All of it or none of it.
      const outcome = await db.transaction(async (run) => {
        const update = await run(
          `UPDATE ${kind.table} SET hora_salida = ?, state = ? WHERE ${kind.idColumn} = ? AND hora_salida IS NULL`,
          [fechaSalida, nextState, vehicleId]
        );
        if (update.affectedRows === 0) return null;

        // The plate as it is now, read under the row lock just taken: a plate
        // edit that committed since the read above must be the one that
        // decides whether an abono applies.
        const current = await run(
          `SELECT placa FROM ${kind.table} WHERE ${kind.idColumn} = ?`,
          [vehicleId]
        );

        // Locking read: an abono cancelled before this point is not seen;
        // one being cancelled right now waits until this stay is closed.
        const abono = await Abono.findForStay(
          {
            idPlaya: vehicle.id_playa,
            placa: current[0].placa,
            entrada: moment(vehicle.hora_entrada)
              .tz(config.timezone)
              .format("YYYY-MM-DD HH:mm:ss"),
            salida: fechaSalida,
          },
          run
        );
        const coverage = this.resolveCoverage(
          abono,
          vehicle.hora_entrada,
          salida.toDate()
        );

        if (coverage.kind === "covered") {
          await run(
            `UPDATE ${kind.table} SET id_abono = ? WHERE ${kind.idColumn} = ?`,
            [abono.id_abono, vehicleId]
          );
          return { coverage };
        }

        // Monto calculado en el servidor con la tarifa configurada.
        const horas = this.computeHours(
          coverage.billableFrom,
          salida.toDate(),
          playa.tolerancia
        );
        const monto = this.computeFare(
          coverage.billableFrom,
          salida.toDate(),
          playa[kind.tarifa],
          playa.tolerancia
        );
        const insert = await run(
          `INSERT INTO Ticket (id_auto, id_moto, id_cliente, total_pagar, fecha_emision) VALUES (?, ?, ?, ?, ?)`,
          [
            kind.idColumn === "id_auto" ? vehicleId : null,
            kind.idColumn === "id_moto" ? vehicleId : null,
            null,
            monto,
            fechaSalida,
          ]
        );
        return { coverage, horas, monto, documentId: insert.insertId };
      });

      // Lost the race: another request closed it first. Re-read and return
      // what that one did.
      if (outcome === null) return this.closeStay(kind, data);

      const { coverage } = outcome;

      if (coverage.kind === "covered") {
        return {
          success: true,
          data: {
            documentId: null,
            documentType: null,
            ticket_id: null,
            total_pagar: 0,
            horas_cobradas: 0,
            hora_salida: salida.toDate(),
            requiresInvoicing: false,
            abonado: true,
            abono: this.abonoSummary(coverage.abono),
            ...extra,
          },
          message: "Exit registered: covered by an abono, nothing charged",
        };
      }

      const expired = coverage.kind === "expired";
      return {
        success: true,
        data: {
          documentId: outcome.documentId,
          documentType: "ticket",
          ticket_id: outcome.documentId,
          total_pagar: outcome.monto,
          horas_cobradas: outcome.horas,
          hora_salida: salida.toDate(),
          requiresInvoicing: playa.facturacion || false,
          abonado: false,
          // The abono ended before the exit: only the time after it is charged.
          ...(expired
            ? {
                abono_vencido: true,
                cobrado_desde: coverage.billableFrom,
                abono: this.abonoSummary(coverage.abono),
              }
            : {}),
          ...extra,
        },
        message: kind.paidMessage,
      };
    } catch (error) {
      console.error(`Error processing ${kind.label} payment:`, error);
      return { success: false, message: kind.errorMessage };
    }
  }

  // Repeat call for a stay that is already closed (double click, retry, lost
  // race): report what was done then, and create nothing.
  static async alreadyClosedResult(kind, vehicle, playa, extra) {
    const vehicleId = vehicle[kind.idColumn];

    if (vehicle.id_abono) {
      const abono = await Abono.findById(vehicle.id_abono);
      return {
        success: true,
        alreadyProcessed: true,
        data: {
          documentId: null,
          documentType: null,
          ticket_id: null,
          total_pagar: 0,
          horas_cobradas: 0,
          hora_salida: vehicle.hora_salida,
          alreadyProcessed: true,
          abonado: true,
          abono: this.abonoSummary(abono),
          ...extra,
        },
        message: "Exit already registered",
      };
    }

    const existing = await kind.findTicket(vehicleId);

    // Neither the hours nor an expired abono are stored: both are re-derived
    // from the stored timestamps and the playa's current tolerancia.
    const format = (date) =>
      moment(date).tz(config.timezone).format("YYYY-MM-DD HH:mm:ss");
    const abono = await Abono.findForStay({
      idPlaya: vehicle.id_playa,
      placa: vehicle.placa,
      entrada: format(vehicle.hora_entrada),
      salida: format(vehicle.hora_salida),
    });
    const coverage = this.resolveCoverage(
      abono,
      vehicle.hora_entrada,
      vehicle.hora_salida
    );
    const expired = coverage.kind === "expired";
    const billableFrom = expired ? coverage.billableFrom : vehicle.hora_entrada;

    return {
      success: true,
      alreadyProcessed: true,
      data: {
        documentId: existing?.id_ticket || null,
        documentType: "ticket",
        ticket_id: existing?.id_ticket || null,
        total_pagar: existing ? parseFloat(existing.total_pagar) : null,
        horas_cobradas: playa
          ? this.computeHours(billableFrom, vehicle.hora_salida, playa.tolerancia)
          : null,
        hora_salida: vehicle.hora_salida,
        alreadyProcessed: true,
        abonado: false,
        ...(expired
          ? {
              abono_vencido: true,
              cobrado_desde: coverage.billableFrom,
              abono: this.abonoSummary(coverage.abono),
            }
          : {}),
        ...extra,
      },
      message: "Payment already processed",
    };
  }

  static discardAuto(data) {
    return this.discard(VEHICLE_KINDS.auto, data);
  }

  static discardMoto(data) {
    return this.discard(VEHICLE_KINDS.moto, data);
  }

  /**
   * Removes a wrong entry (a car the camera read driving out, a misread) from
   * the vehicles inside. The row stays, with who and when, so it cannot be
   * used to hide a charge. No Ticket and no amount.
   */
  static async discard(kind, { id, user }) {
    try {
      const when = moment().tz(config.timezone).format("YYYY-MM-DD HH:mm:ss");
      const by = String(user?.nombre || user?.id || "desconocido");

      const discarded = await kind.model.discard(id, by, when);
      const vehicle = await kind.model.findById(id);
      if (!vehicle) {
        return { success: false, message: `${kind.label} not found` };
      }
      if (!discarded) {
        return {
          success: false,
          code: "STAY_CLOSED",
          message: vehicle.descartado_en
            ? "El vehículo ya estaba descartado"
            : "El vehículo ya salió: no se puede descartar",
        };
      }
      return { success: true, data: vehicle };
    } catch (error) {
      console.error(`Error discarding ${kind.label}:`, error);
      return { success: false, message: "Error al descartar el vehículo" };
    }
  }

  static updateAutoPlate(data) {
    return this.updatePlate(VEHICLE_KINDS.auto, data);
  }

  static updateMotoPlate(data) {
    return this.updatePlate(VEHICLE_KINDS.moto, data);
  }

  /**
   * Corrects the plate of a vehicle that is still inside (the camera
   * misreads). Refused once the stay is closed, and when another vehicle
   * with the same plate key is inside the same playa.
   *
   * Because a plate edited to match a subscriber's would close the stay for
   * free, the edit leaves a trail on the row: `placa_original` keeps the
   * value before the FIRST edit and is never overwritten; who and when are
   * those of the last edit.
   *
   * One transaction: the vehicle row is locked first (so an exit in progress
   * and this edit cannot interleave), then the playa row, which serialises
   * the plate edits of one playa so two of them cannot both pass the
   * duplicate check.
   */
  static async updatePlate(kind, { id, placa, user }) {
    try {
      if (typeof placa !== "string" || !isValidPlate(placa)) {
        return {
          success: false,
          code: "INVALID_PLATE",
          message: INVALID_PLATE_MESSAGE,
        };
      }
      const clean = cleanPlate(placa);
      const key = plateKey(clean);
      const editedAt = moment()
        .tz(config.timezone)
        .format("YYYY-MM-DD HH:mm:ss");
      const editedBy = String(user?.nombre || user?.id || "desconocido");
      const byId = `SELECT * FROM ${kind.table} WHERE ${kind.idColumn} = ?`;

      const outcome = await db.transaction(async (run) => {
        const rows = await run(`${byId} FOR UPDATE`, [id]);
        if (rows.length === 0) return { code: "NOT_FOUND" };

        const vehicle = rows[0];
        if (vehicle.hora_salida) return { code: "STAY_CLOSED" };
        // Nothing to change: no write and no audit entry.
        if (vehicle.placa === clean) return { vehicle, changed: false };

        await run("SELECT id_playa FROM Playa WHERE id_playa = ? FOR UPDATE", [
          vehicle.id_playa,
        ]);

        // A plate is a plate: an auto and a moto inside with the same key
        // are a duplicate too.
        for (const other of Object.values(VEHICLE_KINDS)) {
          const sameTable = other.table === kind.table;
          const inside = await run(
            `SELECT placa FROM ${other.table}
             WHERE id_playa = ? AND hora_salida IS NULL
               AND ${plateKeySql("placa")} = ?
               ${sameTable ? `AND ${other.idColumn} <> ?` : ""}
             LIMIT 1`,
            sameTable ? [vehicle.id_playa, key, id] : [vehicle.id_playa, key]
          );
          if (inside.length > 0) {
            return { code: "PLATE_INSIDE", placa: inside[0].placa };
          }
        }

        await run(
          `UPDATE ${kind.table}
           SET placa = ?,
               placa_original = COALESCE(placa_original, ?),
               placa_editada_por = ?,
               placa_editada_en = ?
           WHERE ${kind.idColumn} = ?`,
          [clean, vehicle.placa, editedBy, editedAt, id]
        );
        const updated = await run(byId, [id]);
        return { vehicle: updated[0], changed: true };
      });

      if (outcome.code === "NOT_FOUND") {
        return { success: false, message: `${kind.label} not found` };
      }
      if (outcome.code === "STAY_CLOSED") {
        return {
          success: false,
          code: "STAY_CLOSED",
          message: "El vehículo ya salió: su placa ya no se puede editar",
        };
      }
      if (outcome.code === "PLATE_INSIDE") {
        return {
          success: false,
          code: "PLATE_INSIDE",
          message: `Ya hay un vehículo con la placa ${cleanPlate(
            outcome.placa
          )} dentro de la playa`,
        };
      }

      return {
        success: true,
        data: outcome.vehicle,
        changed: outcome.changed,
        message: outcome.changed ? "Placa actualizada" : "Placa sin cambios",
      };
    } catch (error) {
      console.error(`Error updating ${kind.label} plate:`, error);
      return { success: false, message: "Error al actualizar la placa" };
    }
  }

  // A manual entry is refused unless the playa is open, like the camera path
  // (CameraService.processVehicleDetection). Returns null when it may proceed.
  static async checkPlayaOpenForEntry(idPlaya) {
    const playa = await Playa.findById(idPlaya);
    if (!playa) {
      return {
        success: false,
        code: "PLAYA_NOT_FOUND",
        message: "Playa no encontrada",
      };
    }
    if (playa.estado !== "abierto") {
      return {
        success: false,
        code: "PLAYA_CLOSED",
        message: "La playa está cerrada. Ábrela para registrar vehículos.",
      };
    }
    return null;
  }

  static async createManualAuto(data) {
    try {
      const refusal = await this.checkPlayaOpenForEntry(data.id_playa);
      if (refusal) return refusal;

      // Entry time is stamped with the server clock, the same way the camera
      // path does it; a client-supplied horaEntrada is ignored.
      const newAuto = await Auto.create({
        ...data,
        horaEntrada: moment().tz(config.timezone).toDate(),
        state: parseInt(data.state),
      });

      return {
        success: true,
        data: newAuto,
        message: "Manual auto created successfully",
      };
    } catch (error) {
      console.error("Error creating manual auto:", error);
      return {
        success: false,
        message: "Error creating manual auto",
      };
    }
  }

  static async createManualMoto(data) {
    try {
      const refusal = await this.checkPlayaOpenForEntry(data.id_playa);
      if (refusal) return refusal;

      // Entry time is stamped with the server clock, the same way the camera
      // path does it; a client-supplied horaEntrada is ignored.
      const newMoto = await Moto.create({
        ...data,
        horaEntrada: moment().tz(config.timezone).toDate(),
        state: parseInt(data.state),
      });

      return {
        success: true,
        data: newMoto,
        message: "Manual moto created successfully",
      };
    } catch (error) {
      console.error("Error creating manual moto:", error);
      return {
        success: false,
        message: "Error creating manual moto",
      };
    }
  }

  static async getBoletas(idPlaya) {
    try {
      const { todayStart, todayEnd } = this.getTodayDateRange();
      const boletas = await Boleta.getByPlayaAndDate(
        idPlaya,
        todayStart,
        todayEnd
      );

      return {
        success: true,
        data: boletas,
      };
    } catch (error) {
      console.error("Error getting boletas:", error);
      return {
        success: false,
        message: "Error retrieving boletas",
      };
    }
  }

  static async getTickets(idPlaya) {
    try {
      const { todayStart, todayEnd } = this.getTodayDateRange();
      const tickets = await Ticket.getByPlayaAndDate(
        idPlaya,
        todayStart,
        todayEnd
      );

      return {
        success: true,
        data: tickets,
      };
    } catch (error) {
      console.error("Error getting tickets:", error);
      return {
        success: false,
        message: "Error retrieving tickets",
      };
    }
  }
}

module.exports = VehicleService;
