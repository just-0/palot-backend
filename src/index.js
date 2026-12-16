const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const path = require("path");
const { URL } = require("url");
const { createServer } = require("http");
const { Server } = require("socket.io");
require("dotenv").config();

// Import configurations and middleware
const config = require("./config/server");
const database = require("./config/database");
const errorHandler = require("./middleware/errorHandler");
const CronService = require("./services/CronService");

// Import routes
const routes = require("./routes");

// Controllers / middleware used by legacy top-level routes
const AuthController = require("./controllers/AuthController");
const PlayaController = require("./controllers/PlayaController");
const VehicleController = require("./controllers/VehicleController");
const AbonoController = require("./controllers/AbonoController");
const CameraController = require("./controllers/CameraController");
const UserController = require("./controllers/UserController");
const {
  validateLogin,
  validatePlayaId,
  validateManualVehicle,
} = require("./middleware/validation");
const { loginLimiter } = require("./middleware/rateLimit");
const {
  authenticateUser,
  requireAdmin,
  checkPlayaAccess,
  checkAutoPlayaAccess,
  checkMotoPlayaAccess,
  checkAbonoPlayaAccess,
} = require("./middleware/auth");
const { authenticateCamera } = require("./middleware/cameraAuth");
const { imageBody } = require("./middleware/imageUpload");
const CameraService = require("./services/CameraService");
const PlayaImageService = require("./services/PlayaImageService");
const { PLATE_DIR } = require("./services/PlateImageService");

// Create Express app and HTTP server
const app = express();
app.disable("x-powered-by");
const httpServer = createServer(app);

// Configure Socket.IO with CORS
const io = new Server(httpServer, {
  cors: {
    origin: config.cors.origin.split(","),
    methods: config.cors.methods.split(","),
    credentials: true,
  },
  transports: ["websocket", "polling"],
});

global.io = io;

// Socket.IO: authenticate the connection with the same JWT the REST API uses,
// and only let a client join rooms for playas it can actually access.
const AuthService = require("./services/AuthService");
const prisma = require("./config/prisma");

io.use((socket, next) => {
  try {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers.authorization || "").replace("Bearer ", "");
    if (!token) return next(new Error("Authentication required"));
    socket.user = AuthService.verifyToken(token);
    next();
  } catch (err) {
    next(new Error("Invalid or expired token"));
  }
});

async function canAccessPlaya(user, playaId) {
  const id = parseInt(playaId);
  if (isNaN(id)) return false;
  if (user.type === "admin") {
    const playa = await prisma.playa.findFirst({
      where: { id_playa: id, nombre_admin: user.sub },
    });
    return !!playa;
  }
  const trabaja = await prisma.trabaja.findFirst({
    where: { id_empleado: parseInt(user.sub), id_playa: id },
  });
  return !!trabaja;
}

io.on("connection", (socket) => {
  socket.on("join-playa", async (playaId) => {
    try {
      if (await canAccessPlaya(socket.user, playaId)) {
        socket.join(`playa-${playaId}`);
        socket.emit("joined-playa", { playaId });
      } else {
        socket.emit("error", { message: "Access denied to this playa" });
      }
    } catch (_) {
      socket.emit("error", { message: "Could not join playa room" });
    }
  });

  socket.on("leave-playa", (playaId) => {
    socket.leave(`playa-${playaId}`);
  });
});

// Security headers
app.use(helmet({ crossOriginResourcePolicy: false }));

// CORS
app.use(
  cors({
    origin: config.cors.origin.split(","),
    methods: config.cors.methods.split(","),
    allowedHeaders: ["Content-Type", "Authorization", "x-camera-token"],
    credentials: true,
    optionsSuccessStatus: 200,
  })
);

// Body parsers
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.text({ type: "application/xml" }));
app.use(express.text({ type: "text/xml" }));
app.use(express.text({ type: "text/plain" }));
app.use(express.raw({ type: "image/jpeg", limit: "10mb" }));
app.use(express.raw({ type: "image/png", limit: "10mb" }));
app.use(express.raw({ type: "application/octet-stream", limit: "10mb" }));

// Uploaded playa and plate photos: read-only. File names are random and never
// reused, so browsers may cache them for good. Plate photos show a person's
// car: only the browser may keep them, not a shared cache or CDN.
app.use(
  "/uploads",
  express.static(PlayaImageService.UPLOADS_ROOT, {
    index: false,
    dotfiles: "ignore",
    maxAge: "30d",
    immutable: true,
    setHeaders: (res, filePath) => {
      if (filePath.startsWith(PLATE_DIR + path.sep)) {
        res.set("Cache-Control", "private, max-age=2592000, immutable");
      }
    },
  })
);

// API Routes (new endpoints)
app.use("/api", routes);

// ---- Legacy top-level routes (kept for the current frontend), now authenticated ----
app.post("/login", loginLimiter, validateLogin, AuthController.login);
app.get("/showPlayas", authenticateUser, PlayaController.getAllPlayas);
app.get(
  "/allPlayas",
  authenticateUser,
  requireAdmin,
  PlayaController.getAllPlayasForUserManagement
);

// Users (admin only)
app.get("/users", authenticateUser, requireAdmin, UserController.getAllUsers);
app.post("/users", authenticateUser, requireAdmin, UserController.createUser);
app.put("/users/:id/:tipo", authenticateUser, requireAdmin, UserController.updateUser);
app.delete("/users/:id/:tipo", authenticateUser, requireAdmin, UserController.deleteUser);
app.get("/users/:id/:tipo/playas", authenticateUser, requireAdmin, UserController.getUserPlayas);

// Playas
app.get("/playas", authenticateUser, PlayaController.getAllPlayas);
app.post("/playas", authenticateUser, requireAdmin, PlayaController.createPlaya);
app.put("/playas/:id", authenticateUser, requireAdmin, PlayaController.updatePlaya);
app.delete("/playas/:id", authenticateUser, requireAdmin, PlayaController.deletePlaya);
app.post("/playas/:id/regenerate-cam-token", authenticateUser, requireAdmin, PlayaController.regenerateCamToken);
app.put("/playas/:id/image", authenticateUser, requireAdmin, imageBody, PlayaController.uploadImage);
app.delete("/playas/:id/image", authenticateUser, requireAdmin, PlayaController.deleteImage);
app.post("/playas/:id/abrir", authenticateUser, checkPlayaAccess, PlayaController.abrirPlaya);
app.post("/playas/:id/cerrar", authenticateUser, checkPlayaAccess, PlayaController.cerrarPlaya);

// Abonos (subscriber passes): admins and assigned employees alike, since the
// cashier is the one who sells them.
app.get("/playas/:id/abonos", authenticateUser, checkPlayaAccess, AbonoController.list);
app.post("/playas/:id/abonos", authenticateUser, checkPlayaAccess, AbonoController.create);
app.delete("/abonos/:id_abono", authenticateUser, checkAbonoPlayaAccess, AbonoController.cancel);

// Vehicles (authenticated; playa-scoped reads verify access)
app.get("/getPlacas", authenticateUser, validatePlayaId, checkPlayaAccess, VehicleController.getAutos);
app.get("/getPlacasMotos", authenticateUser, validatePlayaId, checkPlayaAccess, VehicleController.getMotos);
// Routes that take a vehicle id resolve the playa from the vehicle row itself.
app.put("/updateStateAuto/:id_auto", authenticateUser, checkAutoPlayaAccess, VehicleController.updateAutoState);
app.put("/updateStateMoto/:id_moto", authenticateUser, checkMotoPlayaAccess, VehicleController.updateMotoState);
// Plate correction of a vehicle still inside (the camera misreads).
app.patch("/autos/:id_auto/placa", authenticateUser, checkAutoPlayaAccess, VehicleController.updateAutoPlate);
app.patch("/motos/:id_moto/placa", authenticateUser, checkMotoPlayaAccess, VehicleController.updateMotoPlate);
// Wrong entry of a vehicle still inside: closed with no charge, kept on record.
app.post("/autos/:id_auto/descartar", authenticateUser, checkAutoPlayaAccess, VehicleController.discardAuto);
app.post("/motos/:id_moto/descartar", authenticateUser, checkMotoPlayaAccess, VehicleController.discardMoto);
app.put("/carroPagoTicketVenta", authenticateUser, checkAutoPlayaAccess, VehicleController.processAutoPayment);
app.put("/motoPagoTicketVenta", authenticateUser, checkMotoPlayaAccess, VehicleController.processMotoPayment);
app.put("/createManualCar", authenticateUser, validateManualVehicle, checkPlayaAccess, VehicleController.createManualAuto);
app.put("/createManualBike", authenticateUser, validateManualVehicle, checkPlayaAccess, VehicleController.createManualMoto);
app.get("/getBoletas", authenticateUser, validatePlayaId, checkPlayaAccess, VehicleController.getBoletas);
app.get(
  "/api/ISAPI/Traffic/channels/1/vehicleDetect/plates",
  authenticateUser,
  validatePlayaId,
  checkPlayaAccess,
  CameraController.getPlatesFromCamera
);

// Camera push (authenticated by per-playa cam_token, not JWT)
app.post("/camera/vehicle-detection", authenticateCamera, CameraController.receiveVehicleDetection);
app.post("/vehicle-detection", authenticateCamera, CameraController.receiveVehicleDetection);

// Image proxy. The camera host and credentials come from the playa row in the
// DB (looked up by id_playa) — never from client input — so there is no SSRF
// and no way to redirect the stored credentials to an attacker host. The
// filename is reduced to a basename to block path traversal.
app.get("/api/camera/image/:filename", async (req, res) => {
  try {
    const playaId = parseInt(req.query.id_playa);
    const filename = path.basename(String(req.params.filename || ""));

    if (!playaId || isNaN(playaId) || !filename) {
      return res.status(400).json({ error: "id_playa and filename are required" });
    }

    const playa = await CameraService.getPlayaById(playaId);
    if (!playa || !playa.cam_url || !playa.cam_user || !playa.cam_password) {
      return res.status(404).json({ error: "Camera not configured" });
    }

    // Host is derived from the playa's configured cam_url only.
    let host;
    try {
      host = new URL(playa.cam_url).hostname;
    } catch (_) {
      return res.status(400).json({ error: "Invalid camera URL configured" });
    }

    const imageUrl = `http://${host}/doc/ui/images/plate/${filename}`;
    const authHeader =
      "Basic " +
      Buffer.from(`${playa.cam_user}:${playa.cam_password}`).toString("base64");

    const axios = require("axios");
    const response = await axios({
      method: "GET",
      url: imageUrl,
      timeout: 5000,
      headers: { Authorization: authHeader },
      responseType: "stream",
    });

    res.set("Content-Type", response.headers["content-type"] || "image/jpeg");
    res.set("Cache-Control", "public, max-age=3600");

    // A camera disconnect mid-transfer emits a stream error; without this
    // listener it becomes an uncaughtException.
    response.data.on("error", () => {
      if (!res.headersSent) res.status(502).end();
      else res.destroy();
    });
    response.data.pipe(res);
  } catch (error) {
    res.status(502).json({ error: "Error loading camera image" });
  }
});

// Root endpoint
app.get("/", (req, res) => {
  res.json({
    message: "Palot Backend API",
    version: "2.0.0",
    status: "running",
    environment: config.nodeEnv,
  });
});

// Error handling + 404
app.use(errorHandler);
app.use("*", (req, res) => {
  res.status(config.httpCodes.NOT_FOUND).json({
    success: false,
    message: "Endpoint not found",
  });
});

// Start server
const server = httpServer.listen(config.port, config.host, () => {
  CronService.init();
});

// Graceful shutdown
let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received ${signal}. Starting graceful shutdown...`);

  server.close(async () => {
    try {
      if (global.io) global.io.close();
      await database.close();
    } catch (error) {
      console.error("Error during shutdown:", error.message);
    } finally {
      process.exit(0);
    }
  });

  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// Log unexpected errors but keep serving — a single stray rejection must not
// take the whole parking lot offline. Run under a supervisor (pm2/systemd) so
// a truly fatal crash is restarted.
process.on("uncaughtException", (error) => {
  console.error("❌ Uncaught exception:", error);
});
process.on("unhandledRejection", (reason) => {
  console.error("❌ Unhandled rejection:", reason);
});
