require("dotenv").config();

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";

// JWT secret is mandatory in production. In development we fall back to a
// clearly-marked insecure value so the app still boots, but we never let a
// production process run with a guessable signing key.
let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (isProduction) {
    console.error(
      "❌ JWT_SECRET is required in production. Set it in the environment and restart."
    );
    process.exit(1);
  }
  jwtSecret = "dev-insecure-secret-change-me";
  console.warn(
    "⚠️  JWT_SECRET not set — using an insecure development key. Do NOT use this in production."
  );
}

const serverConfig = {
  port: process.env.PORT || 3000,
  host: process.env.HOST || "localhost",
  nodeEnv,
  isProduction,
  timezone: process.env.TIMEZONE || "America/Lima",

  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.JWT_EXPIRES_IN || "12h",
  },

  cors: {
    origin: process.env.CORS_ORIGIN || "http://localhost:4200",
    // PATCH (plate edit) is always allowed, also when CORS_METHODS was set
    // before that endpoint existed.
    methods: [
      ...new Set([
        ...(process.env.CORS_METHODS || "GET,POST,PUT,DELETE,OPTIONS")
          .split(",")
          .map((method) => method.trim()),
        "PATCH",
      ]),
    ].join(","),
    allowedHeaders:
      process.env.CORS_HEADERS || "Content-Type,Authorization",
  },

  camera: {
    url: process.env.CAM_URL,
    user: process.env.CAM_USER,
    password: process.env.CAM_PASSWORD,
    timeout: parseInt(process.env.CAM_TIMEOUT) || 5000,
    // The camera also reads a car driving out, after the cashier has closed
    // its stay. An agent read within these minutes after the exit is not a new
    // entry. 0 turns the rule off.
    exitIgnoreMinutes: Math.max(
      0,
      Number(process.env.CAMERA_EXIT_IGNORE_MINUTES ?? 15) || 0
    ),
  },

  httpCodes: {
    OK: parseInt(process.env.HTTP_OK) || 200,
    CREATED: parseInt(process.env.HTTP_CREATED) || 201,
    BAD_REQUEST: parseInt(process.env.HTTP_BAD_REQUEST) || 400,
    UNAUTHORIZED: parseInt(process.env.HTTP_UNAUTHORIZED) || 401,
    FORBIDDEN: parseInt(process.env.HTTP_FORBIDDEN) || 403,
    NOT_FOUND: parseInt(process.env.HTTP_NOT_FOUND) || 404,
    CONFLICT: parseInt(process.env.HTTP_CONFLICT) || 409,
    INTERNAL_ERROR: parseInt(process.env.HTTP_INTERNAL_ERROR) || 500,
  },

  loginErrors: {
    WRONG_PASSWORD: parseInt(process.env.LOGIN_ERROR_WRONG_PASSWORD) || 1,
    USER_NOT_FOUND: parseInt(process.env.LOGIN_ERROR_USER_NOT_FOUND) || 2,
    DB_ERROR: parseInt(process.env.LOGIN_ERROR_DB_ERROR) || 3,
  },
};

module.exports = serverConfig;
