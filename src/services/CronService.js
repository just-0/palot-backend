const cron = require("node-cron");
const moment = require("moment-timezone");
const prisma = require("../config/prisma");
const config = require("../config/server");

class CronService {
  static init() {
    console.log("🕐 CronService: cierre automático de playas a las 00:00 (America/Lima)");

    // Now, for a midnight missed while the server was down, and then every
    // minute. At 00:00 that is the daily close; at any other time it finds
    // nothing, unless midnight was missed (database down, computer asleep).
    this.closePastDays();
    cron.schedule("* * * * *", () => this.closePastDays());
  }

  /**
   * Closes the playas still open from an earlier Lima day. Their vehicles are
   * not touched: they stay inside. horaCerrado is the midnight that ended the
   * day the playa was opened, however late this runs. horaAbierto/horaCerrado
   * are written by Prisma: true UTC instants, not Lima wall-clock.
   */
  static async closePastDays(now = new Date()) {
    try {
      const today = moment(now).tz(config.timezone).startOf("day");
      const open = await prisma.playa.findMany({
        where: {
          estado: "abierto",
          OR: [{ horaAbierto: { lt: today.toDate() } }, { horaAbierto: null }],
        },
        select: { id_playa: true, nombre: true, horaAbierto: true },
      });

      for (const { id_playa, nombre, horaAbierto } of open) {
        const midnight = horaAbierto
          ? moment(horaAbierto).tz(config.timezone).add(1, "day").startOf("day")
          : today;
        // Only if it is still the same opening: it may have been closed, or
        // closed and opened again, since the query above.
        const { count } = await prisma.playa.updateMany({
          where: { id_playa, estado: "abierto", horaAbierto },
          data: {
            estado: "cerrado",
            horaCerrado: midnight.toDate(),
            usuarioCerro: "sistema",
          },
        });
        if (count === 0) continue;

        console.log(`🌙 Cierre automático: ${nombre} (${id_playa})`);
        if (global.io) {
          global.io.to(`playa-${id_playa}`).emit("playa-closed", { id_playa });
        }
      }
    } catch (error) {
      console.error("❌ Error al cerrar playas automáticamente:", error);
    }
  }
}

module.exports = CronService;
