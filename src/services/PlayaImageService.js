const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");

// Playa photos live on local disk and are served read-only under /uploads.
const UPLOADS_ROOT = path.resolve(
  process.env.UPLOADS_DIR || path.join(__dirname, "..", "..", "uploads")
);
const PLAYA_DIR = path.join(UPLOADS_ROOT, "playas");
const PUBLIC_PREFIX = "/uploads/playas/";
const MAX_BYTES = 5 * 1024 * 1024;

// The file type is read from the bytes themselves; the Content-Type header is
// supplied by the client and is not trusted to pick the extension.
function detectExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "png";
  }
  if (
    buffer.toString("latin1", 0, 4) === "RIFF" &&
    buffer.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

// Writes the image and returns the public path to store on the playa.
async function save(playaId, buffer) {
  const extension = detectExtension(buffer);
  if (!extension) {
    const error = new Error("Unsupported image type");
    error.code = "UNSUPPORTED_IMAGE";
    throw error;
  }

  await fs.mkdir(PLAYA_DIR, { recursive: true });
  // Random suffix: a replaced photo gets a new URL, so no stale browser cache.
  const filename = `${playaId}-${crypto.randomBytes(8).toString("hex")}.${extension}`;
  await fs.writeFile(path.join(PLAYA_DIR, filename), buffer);
  return PUBLIC_PREFIX + filename;
}

// Deletes a stored photo. Only paths this service produced are touched.
async function remove(publicPath) {
  if (typeof publicPath !== "string" || !publicPath.startsWith(PUBLIC_PREFIX)) return;
  const filename = path.basename(publicPath);
  try {
    await fs.unlink(path.join(PLAYA_DIR, filename));
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Could not delete playa image:", error.message);
    }
  }
}

module.exports = { UPLOADS_ROOT, MAX_BYTES, detectExtension, save, remove };
