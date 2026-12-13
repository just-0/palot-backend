const cron = require("node-cron");
const prisma = require("../config/prisma");

class CronService {
  static init() {
    console.log("🕐 CronService: cierre automático de playas a las 00:00 (America/Lima)");

    cron.schedule(
      "0 0 * * *",
      async () => {
        console.log("🌙 Ejecutando cierre automático de playas...");
        try {
          // Cerrar registrando quién/cuándo. NO se nulean horaAbierto ni los
          // usuarios: eso destruía el rastro de auditoría del día.
          const result = await prisma.playa.updateMany({
            where: { estado: "abierto" },
            data: {
              estado: "cerrado",
              horaCerrado: new Date(),
              usuarioCerro: "sistema",
            },
          });

          console.log(`✅ Cierre automático completado. ${result.count} playa(s) cerrada(s).`);

          if (global.io) {
            global.io.emit("playas-closed-automatically", {
              message: "Todas las playas han sido cerradas automáticamente",
              count: result.count,
              timestamp: new Date().toISOString(),
            });
          }
        } catch (error) {
          console.error("❌ Error al cerrar playas automáticamente:", error);
        }
      },
      { timezone: "America/Lima" }
    );

    console.log("✅ CronService inicializado correctamente");
  }
}

module.exports = CronService;