#!/usr/bin/env node
/**
 * Cleans every stored plate in Auto, Moto and Abono to the plate standard
 * (src/utils/plate.js): upper case, no spaces, only A-Z, 0-9 and the dash.
 * The dash is KEPT exactly where it is ("akq-812" -> "AKQ-812",
 * "V1S 209" -> "V1S209"); it is never added and never removed, because
 * several plate formats coexist and nobody can tell where it belongs.
 *
 * Matching already ignores case, spaces and dashes, so this is tidying for
 * rows written before the standard (what is stored is what is shown), plus
 * the rare plate that holds some other character (a dot, a slash), which
 * matching does not ignore.
 *
 *   node scripts/normalize-plates.js            apply
 *   node scripts/normalize-plates.js --dry-run  only report what would change
 *
 * Safe to run again: a plate that is already clean is left alone, so a
 * second run changes 0 rows. Each table is updated in its own transaction.
 * It uses the app's own database config (src/config/database.js).
 */
const path = require("path");

// The app's config reads .env from the working directory.
process.chdir(path.join(__dirname, ".."));

const db = require("../src/config/database");
const { cleanPlate } = require("../src/utils/plate");

const TABLES = [
  { table: "Auto", id: "id_auto" },
  { table: "Moto", id: "id_moto" },
  { table: "Abono", id: "id_abono" },
];

const EXAMPLES_SHOWN = 10;
const dryRun = process.argv.includes("--dry-run");

async function normalizeTable({ table, id }) {
  let rows;
  try {
    rows = await db.query(`SELECT ${id} AS id, placa FROM ${table}`);
  } catch (error) {
    if (error.code === "ER_NO_SUCH_TABLE") {
      console.log(`${table}: table not found, skipped`);
      return { changed: 0, skipped: 0 };
    }
    throw error;
  }

  const pending = [];
  const unusable = [];
  for (const row of rows) {
    const clean = cleanPlate(row.placa);
    if (clean === row.placa) continue;
    // A value with no letter or digit at all cannot be cleaned.
    if (!clean) unusable.push(row);
    else pending.push({ id: row.id, from: row.placa, to: clean });
  }

  if (!dryRun && pending.length > 0) {
    await db.transaction(async (run) => {
      for (const change of pending) {
        // `placa = ?` guards against a row edited since it was read.
        await run(
          `UPDATE ${table} SET placa = ? WHERE ${id} = ? AND placa = ?`,
          [change.to, change.id, change.from]
        );
      }
    });
  }

  const verb = dryRun ? "would change" : "changed";
  console.log(
    `${table}: ${rows.length} rows scanned, ${pending.length} ${verb}, ${unusable.length} left as is (no letters or digits)`
  );
  for (const change of pending.slice(0, EXAMPLES_SHOWN)) {
    console.log(`  ${id} ${change.id}: "${change.from}" -> "${change.to}"`);
  }
  if (pending.length > EXAMPLES_SHOWN) {
    console.log(`  ... and ${pending.length - EXAMPLES_SHOWN} more`);
  }
  for (const row of unusable.slice(0, EXAMPLES_SHOWN)) {
    console.log(`  ${id} ${row.id}: "${row.placa}" left as is`);
  }

  return { changed: pending.length, skipped: unusable.length };
}

async function main() {
  console.log(
    dryRun
      ? "Plate clean-up (dry run: nothing is written)"
      : "Plate clean-up"
  );

  let changed = 0;
  for (const target of TABLES) {
    const result = await normalizeTable(target);
    changed += result.changed;
  }

  console.log(
    `Done: ${changed} rows ${dryRun ? "would change" : "changed"} in total.`
  );
}

main()
  .then(() => db.close())
  .then(() => process.exit(0))
  .catch(async (error) => {
    console.error("Plate clean-up failed:", error.message);
    try {
      await db.close();
    } catch (_) {
      /* ignore */
    }
    process.exit(1);
  });
