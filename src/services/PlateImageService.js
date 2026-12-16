const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const { UPLOADS_ROOT, detectExtension } = require("./PlayaImageService");

// Plate photos sent by the camera agent. They live next to the playa photos
// and are served by the same read-only /uploads mount. An <img> tag cannot
// send a JWT, so the protection is the file name: 128 random bits, only ever
// handed out by authenticated endpoints and sockets.
const PUBLIC_PREFIX = "/uploads/plates/";
const PLATE_DIR = path.join(UPLOADS_ROOT, "plates");
const MAX_BYTES = 1024 * 1024;

// Read from the bytes; the Content-Type header is not trusted.
const isJpeg = (buffer) => detectExtension(buffer) === "jpg";

// Writes the photo and returns its public path.
async function save(autoId, buffer) {
  await fs.mkdir(PLATE_DIR, { recursive: true });
  const filename = `${autoId}-${crypto.randomBytes(16).toString("hex")}.jpg`;
  await fs.writeFile(path.join(PLATE_DIR, filename), buffer);
  return PUBLIC_PREFIX + filename;
}

// Deletes a photo this service has just produced.
async function remove(publicPath) {
  await fs.rm(path.join(PLATE_DIR, path.basename(publicPath)), { force: true });
}

module.exports = { PLATE_DIR, MAX_BYTES, isJpeg, save, remove };
