// Seed de demostración con datos realistas de Lima, Perú.
// Inserta playas, autos/motos (algunos adentro, otros pagados con ticket).
// Uso: node seed-demo.js   (requiere el .env con las credenciales de la DB)
require("dotenv").config();
const mysql = require("mysql2/promise");
const moment = require("moment-timezone");

const TZ = "America/Lima";
const fmt = (m) => m.format("YYYY-MM-DD HH:mm:ss");
const minsAgo = (n) => fmt(moment().tz(TZ).subtract(n, "minutes"));

// Tarifa igual que el servidor: (dif - tolerancia) por hora, ceil, mínimo 1h.
function fare(entradaMin, salidaMin, tarifa, tol) {
  let dif = (entradaMin - salidaMin) * 60 * 1000;
  const tolMs = tol * 60 * 1000;
  dif = dif > tolMs ? dif - tolMs : 0;
  const horas = Math.max(1, Math.ceil(dif / 3600000));
  return Math.round(horas * tarifa * 100) / 100;
}

async function main() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 3306,
    timezone: "-05:00",
  });

  // Limpiar demo previa (respeta al admin y usuarios).
  await db.execute("DELETE FROM Ticket");
  await db.execute("DELETE FROM Boleta");
  await db.execute("DELETE FROM Factura");
  await db.execute("DELETE FROM Cliente");
  await db.execute("DELETE FROM Auto");
  await db.execute("DELETE FROM Moto");
  await db.execute("DELETE FROM Trabaja");
  await db.execute("DELETE FROM Playa");

  const playas = [
    ["admin", "Playa San Isidro", "Av. Javier Prado Este 1234, San Isidro", 6.0, 3.0, 15, "abierto", 1],
    ["admin", "Playa Miraflores", "Av. José Larco 743, Miraflores", 8.0, 4.0, 10, "abierto", 0],
    ["admin", "Playa Surco", "Av. Caminos del Inca 2500, Santiago de Surco", 5.0, 2.5, 20, "cerrado", 0],
  ];

  const ids = [];
  for (const p of playas) {
    const [r] = await db.execute(
      `INSERT INTO Playa (nombre_admin, nombre, direccion, tarifaAuto, tarifaMoto, tolerancia, estado, facturacion, horaAbierto, usuarioAbrio)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[6] === "abierto" ? minsAgo(300) : null, p[6] === "abierto" ? "admin" : null]
    );
    ids.push(r.insertId);
  }

  // [playaIdx, placa, entradaHaceMin, estado(0 dentro/2 pagado), tarifa, tol]
  const autos = [
    [0, "B2W-345", 40, 0, 6.0, 15],
    [0, "AKQ-812", 175, 2, 6.0, 15],
    [0, "V1S-209", 20, 0, 6.0, 15],
    [1, "D4L-771", 95, 0, 8.0, 10],
    [1, "C7M-034", 240, 2, 8.0, 10],
    [1, "F9P-618", 12, 0, 8.0, 10],
  ];
  const motos = [
    [0, "1837-2A", 60, 0, 3.0, 15],
    [1, "9021-7B", 150, 2, 4.0, 10],
    [1, "5540-1C", 25, 0, 4.0, 10],
  ];

  for (const [pi, placa, mins, estado, tarifa, tol] of autos) {
    const entrada = minsAgo(mins);
    const salida = estado === 2 ? minsAgo(2) : null;
    const [r] = await db.execute(
      "INSERT INTO Auto (id_playa, placa, hora_entrada, hora_salida, state) VALUES (?, ?, ?, ?, ?)",
      [ids[pi], placa, entrada, salida, estado]
    );
    if (estado === 2) {
      await db.execute(
        "INSERT INTO Ticket (id_auto, total_pagar, fecha_emision) VALUES (?, ?, ?)",
        [r.insertId, fare(mins, 2, tarifa, tol), minsAgo(2)]
      );
    }
  }

  for (const [pi, placa, mins, estado, tarifa, tol] of motos) {
    const entrada = minsAgo(mins);
    const salida = estado === 2 ? minsAgo(2) : null;
    const [r] = await db.execute(
      "INSERT INTO Moto (id_playa, placa, hora_entrada, hora_salida, state) VALUES (?, ?, ?, ?, ?)",
      [ids[pi], placa, entrada, salida, estado]
    );
    if (estado === 2) {
      await db.execute(
        "INSERT INTO Ticket (id_moto, total_pagar, fecha_emision) VALUES (?, ?, ?)",
        [r.insertId, fare(mins, 2, tarifa, tol), minsAgo(2)]
      );
    }
  }

  const [[c]] = await db.query(
    "SELECT (SELECT COUNT(*) FROM Playa) p, (SELECT COUNT(*) FROM Auto) a, (SELECT COUNT(*) FROM Moto) m, (SELECT COUNT(*) FROM Ticket) t"
  );
  console.log(`✅ Seed listo (Lima ${moment().tz(TZ).format("HH:mm")}): ${c.p} playas, ${c.a} autos, ${c.m} motos, ${c.t} tickets`);
  await db.end();
}

main().catch((e) => {
  console.error("❌ Seed error:", e.message);
  process.exit(1);
});
