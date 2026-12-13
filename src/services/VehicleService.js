const Auto = require("../models/Auto");
const Moto = require("../models/Moto");
const Boleta = require("../models/Boleta");
const Ticket = require("../models/Ticket");
const Factura = require("../models/Factura");
const Cliente = require("../models/Cliente");
const Playa = require("../models/Playa");
const db = require("../config/database");
const moment = require("moment-timezone");
const config = require("../config/server");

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

  static async processAutoPayment(data) {
    try {
      const auto = await Auto.findById(data.id);
      if (!auto) {
        return { success: false, message: "Auto not found" };
      }

      const playa = await Playa.getById(auto.id_playa);

      // Idempotencia: si el auto ya tiene salida, ya se cobró. Devolver el
      // ticket existente en vez de crear uno duplicado (doble clic / reintento).
      if (auto.hora_salida) {
        const existing = await Ticket.findByAuto(auto.id_auto);
        return {
          success: true,
          alreadyProcessed: true,
          data: {
            documentId: existing?.id_ticket || null,
            documentType: "ticket",
            ticket_id: existing?.id_ticket || null,
            total_pagar: existing ? parseFloat(existing.total_pagar) : null,
            // Not stored: re-derived from the stored timestamps and the
            // playa's current tolerancia.
            horas_cobradas: playa
              ? this.computeHours(
                  auto.hora_entrada,
                  auto.hora_salida,
                  playa.tolerancia
                )
              : null,
            hora_salida: auto.hora_salida,
            alreadyProcessed: true,
          },
          message: "Payment already processed",
        };
      }

      if (!playa) {
        return { success: false, message: "Playa not found" };
      }

      // Exit time is the server clock (Lima), truncated to the second so the
      // fare is computed from exactly the value that gets stored. Any
      // horaSalida / Monto / state sent by the client is ignored.
      const salida = moment().tz(config.timezone).startOf("second");
      const fechaSalida = salida.format("YYYY-MM-DD HH:mm:ss");

      // Monto calculado en el servidor con la tarifa configurada.
      const horas = this.computeHours(
        auto.hora_entrada,
        salida.toDate(),
        playa.tolerancia
      );
      const monto = this.computeFare(
        auto.hora_entrada,
        salida.toDate(),
        playa.tarifaAuto,
        playa.tolerancia
      );
      const nextState = 2; // paid

      // Ticket + salida en una sola transacción: o ambos o ninguno.
      // The guarded UPDATE runs first and takes the row lock, so of two
      // simultaneous payments only one closes the stay and issues a ticket.
      const documentId = await db.transaction(async (run) => {
        const update = await run(
          "UPDATE Auto SET hora_salida = ?, state = ? WHERE id_auto = ? AND hora_salida IS NULL",
          [fechaSalida, nextState, auto.id_auto]
        );
        if (update.affectedRows === 0) return null;
        const insert = await run(
          "INSERT INTO Ticket (id_auto, id_moto, id_cliente, total_pagar, fecha_emision) VALUES (?, ?, ?, ?, ?)",
          [auto.id_auto, null, null, monto, fechaSalida]
        );
        return insert.insertId;
      });

      // Lost the race: another request paid first. Re-read and return its ticket.
      if (documentId === null) return this.processAutoPayment(data);

      return {
        success: true,
        data: {
          documentId,
          documentType: "ticket",
          ticket_id: documentId,
          total_pagar: monto,
          horas_cobradas: horas,
          hora_salida: salida.toDate(),
          requiresInvoicing: playa.facturacion || false,
        },
        message: "Payment processed successfully",
      };
    } catch (error) {
      console.error("Error processing auto payment:", error);
      return { success: false, message: "Error processing payment" };
    }
  }

  static async processMotoPayment(data) {
    try {
      const moto = await Moto.findById(data.id);
      if (!moto) {
        return { success: false, message: "Moto not found" };
      }

      const playa = await Playa.getById(moto.id_playa);

      if (moto.hora_salida) {
        const existing = await Ticket.findByMoto(moto.id_moto);
        return {
          success: true,
          alreadyProcessed: true,
          data: {
            documentId: existing?.id_ticket || null,
            documentType: "ticket",
            ticket_id: existing?.id_ticket || null,
            total_pagar: existing ? parseFloat(existing.total_pagar) : null,
            // Not stored: re-derived from the stored timestamps and the
            // playa's current tolerancia.
            horas_cobradas: playa
              ? this.computeHours(
                  moto.hora_entrada,
                  moto.hora_salida,
                  playa.tolerancia
                )
              : null,
            hora_salida: moto.hora_salida,
            alreadyProcessed: true,
            id_moto: moto.id_moto,
          },
          message: "Payment already processed",
        };
      }

      if (!playa) {
        return { success: false, message: "Playa not found" };
      }

      // Server clock only; client horaSalida / Monto / state are ignored.
      const salida = moment().tz(config.timezone).startOf("second");
      const fechaSalida = salida.format("YYYY-MM-DD HH:mm:ss");

      const horas = this.computeHours(
        moto.hora_entrada,
        salida.toDate(),
        playa.tolerancia
      );
      const monto = this.computeFare(
        moto.hora_entrada,
        salida.toDate(),
        playa.tarifaMoto,
        playa.tolerancia
      );
      const nextState = 2; // paid

      const documentId = await db.transaction(async (run) => {
        const update = await run(
          "UPDATE Moto SET hora_salida = ?, state = ? WHERE id_moto = ? AND hora_salida IS NULL",
          [fechaSalida, nextState, moto.id_moto]
        );
        if (update.affectedRows === 0) return null;
        const insert = await run(
          "INSERT INTO Ticket (id_auto, id_moto, id_cliente, total_pagar, fecha_emision) VALUES (?, ?, ?, ?, ?)",
          [null, moto.id_moto, null, monto, fechaSalida]
        );
        return insert.insertId;
      });

      // Lost the race: another request paid first. Re-read and return its ticket.
      if (documentId === null) return this.processMotoPayment(data);

      return {
        success: true,
        data: {
          documentId,
          documentType: "ticket",
          ticket_id: documentId,
          total_pagar: monto,
          horas_cobradas: horas,
          hora_salida: salida.toDate(),
          requiresInvoicing: playa.facturacion || false,
          id_moto: moto.id_moto,
        },
        message: "Moto payment processed successfully",
      };
    } catch (error) {
      console.error("Error processing moto payment:", error);
      return { success: false, message: "Error processing moto payment" };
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
