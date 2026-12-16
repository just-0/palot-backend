const config = require("../config/server");
const prisma = require("../config/prisma");
const PlayaImageService = require("../services/PlayaImageService");

class PlayaController {
  static async getAllPlayas(req, res) {
    try {
      let playas = [];

      if (req.user.type === "admin") {
        // ADMIN ve TODAS las playas del sistema (sin filtro

        playas = await prisma.playa.findMany({
          // SIN WHERE - Admin ve todas las playas
          select: {
            id_playa: true,
            nombre: true,
            direccion: true,
            image: true,
            tarifaAuto: true,
            tarifaMoto: true,
            tolerancia: true,
            estado: true,
            facturacion: true,
            horaAbierto: true,
            horaCerrado: true,
            usuarioAbrio: true,
            usuarioCerro: true,
            cam_url: true,
            cam_user: true,
            cam_token: true, // el admin lo necesita para configurar la cámara
            // cam_password nunca se devuelve al cliente.
            Auto: {
              where: { descartado_en: null },
              select: { id_auto: true, state: true },
            },
            Moto: {
              where: { descartado_en: null },
              select: { id_moto: true, state: true },
            },
          },
        });
      } else if (req.user.type === "empleado") {
        // Empleado ve solo las playas asignadas
        const trabajaRecords = await prisma.trabaja.findMany({
          where: { id_empleado: parseInt(req.user.id) },
          include: {
            Playa: {
              select: {
                id_playa: true,
                nombre: true,
                direccion: true,
                image: true,
                tarifaAuto: true,
                tarifaMoto: true,
                tolerancia: true,
                estado: true,
                facturacion: true,
                horaAbierto: true,
                horaCerrado: true,
                usuarioAbrio: true,
                usuarioCerro: true,
                cam_url: true,
                cam_user: true,
                // cam_password nunca se devuelve al cliente.
                Auto: {
                  where: { descartado_en: null },
                  select: { id_auto: true, state: true },
                },
                Moto: {
                  where: { descartado_en: null },
                  select: { id_moto: true, state: true },
                },
              },
            },
          },
        });
        playas = trabajaRecords.map((t) => t.Playa);
      }

      res.status(config.httpCodes.OK).json(playas);
    } catch (error) {
      console.error("Get playas controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Internal server error",
      });
    }
  }

  // Crear nueva playa (solo para admin)
  static async createPlaya(req, res) {
    try {
      const {
        nombre_admin,
        nombre,
        direccion,
        tarifaAuto,
        tarifaMoto,
        tolerancia,
        facturacion,
        cam_url,
        cam_user,
        cam_password,
        cam_token,
      } = req.body;

      // Validar datos requeridos
      if (
        !nombre_admin ||
        !nombre ||
        tolerancia === undefined ||
        tolerancia === null
      ) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message:
            "Nombre del admin, nombre de la playa y tolerancia son requeridos",
        });
      }

      // Validar que tolerancia sea un número entero positivo
      const toleranciaInt = parseInt(tolerancia);
      if (isNaN(toleranciaInt) || toleranciaInt < 0) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "La tolerancia debe ser un número entero mayor o igual a 0",
        });
      }

      // Verificar que el admin existe
      const adminExists = await prisma.admin.findUnique({
        where: { nombre: nombre_admin },
      });

      if (!adminExists) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "El administrador especificado no existe",
        });
      }

      // Token de cámara: se autogenera si hay cámara configurada y no se envió
      // uno. La cámara lo usa para autenticar sus eventos ANPR.
      const crypto = require("crypto");
      const camToken =
        cam_token || (cam_url ? crypto.randomBytes(24).toString("hex") : null);

      // Crear la playa
      const newPlaya = await prisma.playa.create({
        data: {
          nombre_admin,
          nombre,
          direccion: direccion || null,
          tarifaAuto: tarifaAuto ? parseFloat(tarifaAuto) : null,
          tarifaMoto: tarifaMoto ? parseFloat(tarifaMoto) : null,
          tolerancia: toleranciaInt,
          facturacion: facturacion || false,
          cam_url: cam_url || null,
          cam_user: cam_user || null,
          cam_password: cam_password || null,
          cam_token: camToken,
        },
      });

      res.status(config.httpCodes.CREATED).json({
        success: true,
        message: "Playa creada exitosamente",
        data: newPlaya,
      });
    } catch (error) {
      console.error("Create playa controller error:", error);

      // Manejar errores específicos de Prisma
      if (error.code === "P2002") {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "Ya existe una playa con ese nombre",
        });
      }

      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error interno del servidor",
      });
    }
  }

  // Actualizar playa
  static async updatePlaya(req, res) {
    try {
      const { id } = req.params;
      const {
        nombre,
        direccion,
        tarifaAuto,
        tarifaMoto,
        tolerancia,
        facturacion,
        cam_url,
        cam_user,
        cam_password,
        cam_token,
      } = req.body;

      // Validar tolerancia si se proporciona
      let toleranciaInt = undefined;
      if (tolerancia !== undefined && tolerancia !== null) {
        toleranciaInt = parseInt(tolerancia);
        if (isNaN(toleranciaInt) || toleranciaInt < 0) {
          return res.status(config.httpCodes.BAD_REQUEST).json({
            success: false,
            message:
              "La tolerancia debe ser un número entero mayor o igual a 0",
          });
        }
      }

      const updatedPlaya = await prisma.playa.update({
        where: { id_playa: parseInt(id) },
        data: {
          nombre: nombre || undefined,
          direccion: direccion !== undefined ? direccion : undefined,
          tarifaAuto: tarifaAuto ? parseFloat(tarifaAuto) : undefined,
          tarifaMoto: tarifaMoto ? parseFloat(tarifaMoto) : undefined,
          tolerancia: toleranciaInt,
          facturacion: facturacion !== undefined ? facturacion : undefined,
          cam_url: cam_url !== undefined ? cam_url : undefined,
          cam_user: cam_user !== undefined ? cam_user : undefined,
          // Password/token: string vacío = "no cambiar" (no pisar lo guardado).
          cam_password: cam_password ? cam_password : undefined,
          cam_token: cam_token ? cam_token : undefined,
        },
      });

      res.status(config.httpCodes.OK).json({
        success: true,
        message: "Playa actualizada exitosamente",
        data: updatedPlaya,
      });
    } catch (error) {
      console.error("Update playa controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al actualizar la playa",
      });
    }
  }

  // Eliminar playa
  static async deletePlaya(req, res) {
    try {
      const { id } = req.params;
      const playaId = parseInt(id);

      // Transacción: borrar toda la contabilidad ligada a la playa antes de la
      // playa misma. Se incluyen Ticket y Factura (antes quedaban huérfanos con
      // id_auto/id_moto = NULL y desaparecían de todos los reportes).
      const existing = await prisma.playa.findUnique({
        where: { id_playa: playaId },
        select: { image: true },
      });

      await prisma.$transaction(async (tx) => {
        const autos = await tx.auto.findMany({
          where: { id_playa: playaId },
          select: { id_auto: true },
        });
        const motos = await tx.moto.findMany({
          where: { id_playa: playaId },
          select: { id_moto: true },
        });
        const autoIds = autos.map((a) => a.id_auto);
        const motoIds = motos.map((m) => m.id_moto);

        const docFilter = {
          OR: [
            autoIds.length ? { id_auto: { in: autoIds } } : undefined,
            motoIds.length ? { id_moto: { in: motoIds } } : undefined,
          ].filter(Boolean),
        };

        if (docFilter.OR.length) {
          await tx.ticket.deleteMany({ where: docFilter });
          await tx.factura.deleteMany({ where: docFilter });
          await tx.boleta.deleteMany({ where: docFilter });
        }

        // Clientes ligados a los autos de la playa
        if (autoIds.length) {
          await tx.cliente.deleteMany({ where: { id_auto: { in: autoIds } } });
        }

        await tx.auto.deleteMany({ where: { id_playa: playaId } });
        await tx.moto.deleteMany({ where: { id_playa: playaId } });
        // After the vehicles: Auto/Moto.id_abono points at these rows.
        await tx.abono.deleteMany({ where: { id_playa: playaId } });
        await tx.trabaja.deleteMany({ where: { id_playa: playaId } });
        await tx.playa.delete({ where: { id_playa: playaId } });
      });

      // The photo goes only after the playa row is really gone.
      await PlayaImageService.remove(existing?.image);

      res.status(config.httpCodes.OK).json({
        success: true,
        message: "Playa eliminada exitosamente",
      });
    } catch (error) {
      console.error("Delete playa controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al eliminar la playa",
      });
    }
  }

  // Obtener todas las playas para gestión de usuarios (sin autenticación)
  static async getAllPlayasForUserManagement(req, res) {
    try {
      const playas = await prisma.playa.findMany({
        select: {
          id_playa: true,
          nombre: true,
        },
      });

      res.status(config.httpCodes.OK).json(playas);
    } catch (error) {
      console.error("Get all playas for user management error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al obtener las playas",
      });
    }
  }

  // Abrir playa
  static async abrirPlaya(req, res) {
    try {
      const { id } = req.params;
      const { usuarioAbrio } = req.body;

      // Verificar que la playa existe
      const playa = await prisma.playa.findUnique({
        where: { id_playa: parseInt(id) },
      });

      if (!playa) {
        return res.status(config.httpCodes.NOT_FOUND).json({
          success: false,
          message: "Playa no encontrada",
        });
      }

      // Verificar que la playa no esté ya abierta
      if (playa.estado === "abierto") {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "La playa ya está abierta",
        });
      }

      // Determinar si es primera apertura o reapertura
      const isReapertura = playa.horaAbierto && playa.horaCerrado;

      // horaAbierto is always stamped: an old one left on the row would make
      // the midnight close take the playa for one open since an earlier day.
      let updateData = {
        estado: "abierto",
        usuarioAbrio: usuarioAbrio,
        horaAbierto: new Date(),
      };

      // Si es reapertura, limpiar datos de cierre
      if (isReapertura) {
        updateData.horaCerrado = null;
        updateData.usuarioCerro = null;
      }

      // Abrir la playa
      const playaAbierta = await prisma.playa.update({
        where: { id_playa: parseInt(id) },
        data: updateData,
      });

      const message = isReapertura
        ? "Playa reabierta exitosamente"
        : "Playa abierta exitosamente";

      res.status(config.httpCodes.OK).json({
        success: true,
        message: message,
        data: playaAbierta,
      });
    } catch (error) {
      console.error("Abrir playa controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al abrir la playa",
      });
    }
  }

  // Cerrar playa
  static async cerrarPlaya(req, res) {
    try {
      const { id } = req.params;
      const { usuarioCerro } = req.body;

      // Verificar que la playa existe
      const playa = await prisma.playa.findUnique({
        where: { id_playa: parseInt(id) },
      });

      if (!playa) {
        return res.status(config.httpCodes.NOT_FOUND).json({
          success: false,
          message: "Playa no encontrada",
        });
      }

      // Verificar que la playa esté abierta
      if (playa.estado === "cerrado") {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "La playa ya está cerrada",
        });
      }

      // Cerrar la playa
      const playaCerrada = await prisma.playa.update({
        where: { id_playa: parseInt(id) },
        data: {
          estado: "cerrado",
          horaCerrado: new Date(),
          usuarioCerro: usuarioCerro,
        },
      });

      // Other cashier screens of this playa go back to the main screen.
      if (global.io) {
        global.io
          .to(`playa-${playaCerrada.id_playa}`)
          .emit("playa-closed", { id_playa: playaCerrada.id_playa });
      }

      res.status(config.httpCodes.OK).json({
        success: true,
        message: "Playa cerrada exitosamente",
        data: playaCerrada,
      });
    } catch (error) {
      console.error("Cerrar playa controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al cerrar la playa",
      });
    }
  }

  // Regenerar el token de cámara de una playa (admin).
  static async regenerateCamToken(req, res) {
    try {
      const { id } = req.params;
      const crypto = require("crypto");
      const cam_token = crypto.randomBytes(24).toString("hex");

      await prisma.playa.update({
        where: { id_playa: parseInt(id) },
        data: { cam_token },
      });

      res.status(config.httpCodes.OK).json({
        success: true,
        message: "Token de cámara regenerado",
        cam_token,
      });
    } catch (error) {
      console.error("Regenerate cam token error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al regenerar el token de cámara",
      });
    }
  }

  // Replaces the playa's photo. The body is the image itself (JPG, PNG or WebP).
  static async uploadImage(req, res) {
    try {
      const playaId = parseInt(req.params.id);
      const buffer = req.body;

      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "Envía una imagen JPG, PNG o WebP",
        });
      }
      if (buffer.length > PlayaImageService.MAX_BYTES) {
        return res.status(413).json({
          success: false,
          message: "La imagen supera los 5 MB",
        });
      }
      if (!PlayaImageService.detectExtension(buffer)) {
        return res.status(config.httpCodes.BAD_REQUEST).json({
          success: false,
          message: "El archivo no es una imagen JPG, PNG o WebP",
        });
      }

      const playa = await prisma.playa.findUnique({
        where: { id_playa: playaId },
        select: { image: true },
      });
      if (!playa) {
        return res.status(config.httpCodes.NOT_FOUND).json({
          success: false,
          message: "Playa no encontrada",
        });
      }

      const image = await PlayaImageService.save(playaId, buffer);
      await prisma.playa.update({
        where: { id_playa: playaId },
        data: { image },
      });
      await PlayaImageService.remove(playa.image);

      res.status(config.httpCodes.OK).json({ success: true, image });
    } catch (error) {
      console.error("Upload playa image error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al guardar la imagen",
      });
    }
  }

  static async deleteImage(req, res) {
    try {
      const playaId = parseInt(req.params.id);
      const playa = await prisma.playa.findUnique({
        where: { id_playa: playaId },
        select: { image: true },
      });
      if (!playa) {
        return res.status(config.httpCodes.NOT_FOUND).json({
          success: false,
          message: "Playa no encontrada",
        });
      }

      await prisma.playa.update({
        where: { id_playa: playaId },
        data: { image: null },
      });
      await PlayaImageService.remove(playa.image);

      res.status(config.httpCodes.OK).json({ success: true, image: null });
    } catch (error) {
      console.error("Delete playa image error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al quitar la imagen",
      });
    }
  }

  // Obtener playa específica
  static async getPlayaById(req, res) {
    try {
      const { id } = req.params;

      const playa = await prisma.playa.findUnique({
        where: { id_playa: parseInt(id) },
        include: {
          Auto: {
            include: {
              Cliente: true,
              Boleta: true,
            },
          },
          Moto: true,
          Admin: {
            select: { nombre: true },
          },
          Trabaja: {
            include: {
              Empleado: {
                select: { id_empleado: true, nombre: true },
              },
            },
          },
        },
      });

      if (!playa) {
        return res.status(config.httpCodes.NOT_FOUND).json({
          success: false,
          message: "Playa no encontrada",
        });
      }

      res.status(config.httpCodes.OK).json({
        success: true,
        data: playa,
      });
    } catch (error) {
      console.error("Get playa by ID controller error:", error);
      res.status(config.httpCodes.INTERNAL_ERROR).json({
        success: false,
        message: "Error al obtener la playa",
      });
    }
  }
}

module.exports = PlayaController;
