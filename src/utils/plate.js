// The one plate standard of the system.
//
// Several real formats coexist ("XXX-231", "XX-1234", motos "1234-XX") and
// the camera is a plain text reader, so nobody can tell where a dash belongs.
// Therefore:
//
//   - STORED = DISPLAYED: the clean plate. Upper case, no spaces, only A-Z,
//     0-9 and the dash, with the dash kept exactly where it was read or
//     typed. A dash is never inserted and never removed (repeated dashes
//     collapse into one; a leading or trailing dash is dropped).
//   - MATCHING uses the key: the clean plate without dashes. "V1S-209",
//     "V1S209" and "v1s 209" are the same vehicle. Every comparison (abono
//     lookup, overlap, "already inside", camera duplicates, search) uses the
//     key on both sides.
const cleanPlate = (value) =>
  String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");

const plateKey = (value) => cleanPlate(value).replace(/-/g, "");

// No national pattern is enforced: formats change and foreign plates exist.
// Only the length of the key is checked.
const PLATE_MIN_LENGTH = 5;
const PLATE_MAX_LENGTH = 8;

const isValidPlate = (value) => {
  const length = plateKey(value).length;
  return length >= PLATE_MIN_LENGTH && length <= PLATE_MAX_LENGTH;
};

const INVALID_PLATE_MESSAGE = `La placa debe tener entre ${PLATE_MIN_LENGTH} y ${PLATE_MAX_LENGTH} letras o números`;

// SQL expression for the key of a stored `placa` column. Stored plates are
// clean, so removing the dash is enough; UPPER and the space are there for
// rows written before the standard existed.
const plateKeySql = (column) =>
  `REPLACE(REPLACE(UPPER(${column}), '-', ''), ' ', '')`;

module.exports = {
  cleanPlate,
  plateKey,
  isValidPlate,
  INVALID_PLATE_MESSAGE,
  plateKeySql,
};
