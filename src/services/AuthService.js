const config = require("../config/server");
const prisma = require("../config/prisma");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

class AuthService {
  static signToken(user) {
    return jwt.sign(
      { sub: String(user.id), type: user.tipo, nombre: user.nombre },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn }
    );
  }

  static verifyToken(token) {
    return jwt.verify(token, config.jwt.secret);
  }

  static async login(username, password) {
    try {
      if (!username || !password) {
        return {
          success: false,
          code: config.loginErrors.DB_ERROR,
          message: "Username and password are required",
        };
      }

      // Primero buscar en admins
      let user = await prisma.admin.findUnique({
        where: { nombre: username },
        include: {
          Playa: { select: { id_playa: true, nombre: true } },
        },
      });

      let userType = "admin";
      let userPlayas = [];

      // Si no es admin, buscar en empleados
      if (!user) {
        user = await prisma.empleado.findFirst({
          where: { nombre: username },
          include: {
            Trabaja: {
              include: {
                Playa: { select: { id_playa: true, nombre: true } },
              },
            },
          },
        });
        userType = "empleado";
      }

      if (!user) {
        return {
          success: false,
          code: config.loginErrors.USER_NOT_FOUND,
          message: "User not found",
        };
      }

      // Solo bcrypt. Sin fallback en texto plano: una contraseña sin hash válido
      // es una cuenta que debe re-crearse, no una que se acepta a ciegas.
      const passwordValid = await bcrypt.compare(password, user.hashed);
      if (!passwordValid) {
        return {
          success: false,
          code: config.loginErrors.WRONG_PASSWORD,
          message: "Invalid password",
        };
      }

      if (userType === "admin") {
        userPlayas = user.Playa || [];
      } else {
        userPlayas = user.Trabaja ? user.Trabaja.map((t) => t.Playa) : [];
      }

      const publicUser = {
        id: userType === "admin" ? user.nombre : user.id_empleado,
        nombre: user.nombre,
        tipo: userType,
        playas: userPlayas,
        numDias: userType === "empleado" ? user.numDias : null,
      };

      return {
        success: true,
        message: "Login successful",
        token: this.signToken(publicUser),
        user: publicUser,
      };
    } catch (error) {
      console.error("Login error:", error);
      return {
        success: false,
        code: config.loginErrors.DB_ERROR,
        message: "Database error",
      };
    }
  }
}

module.exports = AuthService;
