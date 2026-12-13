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
      const updated = await Auto.updateState(id, state);

      if (!updated) {
        return {
          success: false,
          message: "Auto not found",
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
      const updated = await Moto.updateState(id, state);

      if (!updated) {
        return {
          success: false,
          message: "Moto not found",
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
            total_pagar: existing ? parseFloat(existing.total_pagar) : null,
          },
          message: "Payment already processed",
        };
      }

      const playa = await Playa.getById(auto.id_playa);
      if (!playa) {
        return { success: false, message: "Playa not found" };
      }

      const fechaSalida = moment(data.horaSalida || undefined)
        .tz(config.timezone)
        .format("YYYY-MM-DD HH:mm:ss");

      // Monto calculado en el servidor con la tarifa configurada.
      const monto = this.computeFare(
        auto.hora_entrada,
        data.horaSalida || new Date(),
        playa.tarifaAuto,
        playa.tolerancia
      );
      const nextState = Number.isInteger(parseInt(data.state))
        ? parseInt(data.state)
        : 2;

      // Ticket + salida en una sola transacción: o ambos o ninguno.
      const documentId = await db.transaction(async (run) => {
        const insert = await run(
          "INSERT INTO Ticket (id_auto, id_moto, id_cliente, total_pagar, fecha_emision) VALUES (?, ?, ?, ?, ?)",
          [auto.id_auto, null, null, monto, fechaSalida]
        );
        await run(
          "UPDATE Auto SET hora_salida = ?, state = ? WHERE id_auto = ?",
          [fechaSalida, nextState, auto.id_auto]
        );
        return insert.insertId;
      });

      return {
        success: true,
        data: {
          documentId,
          documentType: "ticket",
          total_pagar: monto,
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

      if (moto.hora_salida) {
        const existing = await Ticket.findByMoto(moto.id_moto);
        return {
          success: true,
          alreadyProcessed: true,
          data: {
            documentId: existing?.id_ticket || null,
            documentType: "ticket",
            total_pagar: existing ? parseFloat(existing.total_pagar) : null,
            id_moto: moto.id_moto,
          },
          message: "Payment already processed",
        };
      }

      const playa = await Playa.getById(moto.id_playa);
      if (!playa) {
        return { success: false, message: "Playa not found" };
      }

      const fechaSalida = moment(data.horaSalida || undefined)
        .tz(config.timezone)
        .format("YYYY-MM-DD HH:mm:ss");

      const monto = this.computeFare(
        moto.hora_entrada,
        data.horaSalida || new Date(),
        playa.tarifaMoto,
        playa.tolerancia
      );
      const nextState = Number.isInteger(parseInt(data.state))
        ? parseInt(data.state)
        : 2;

      const documentId = await db.transaction(async (run) => {
        const insert = await run(
          "INSERT INTO Ticket (id_auto, id_moto, id_cliente, total_pagar, fecha_emision) VALUES (?, ?, ?, ?, ?)",
          [null, moto.id_moto, null, monto, fechaSalida]
        );
        await run(
          "UPDATE Moto SET hora_salida = ?, state = ? WHERE id_moto = ?",
          [fechaSalida, nextState, moto.id_moto]
        );
        return insert.insertId;
      });

      return {
        success: true,
        data: {
          documentId,
          documentType: "ticket",
          total_pagar: monto,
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

  static async createManualAuto(data) {
    try {
      const newAuto = await Auto.create(data);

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
      const newMoto = await Moto.create(data);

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
