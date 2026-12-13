const { PrismaClient } = require("@prisma/client");

// Single shared PrismaClient for the whole process. Instantiating one client
// per module (or per request) opens a separate connection pool each time and
// exhausts MySQL's max_connections. Everything must require THIS instance.
const prisma = global.__palotPrisma || new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  // Avoid creating extra clients on hot-reload during development.
  global.__palotPrisma = prisma;
}

module.exports = prisma;
