const mysql = require("mysql2");
require("dotenv").config();

class Database {
  constructor() {
    this.pool = mysql.createPool({
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      port: process.env.DB_PORT || 3306,
      connectionLimit: 10,
      queueLimit: 0,
      // Interpret/emit DATETIME values in Lima wall-clock so raw-SQL writes and
      // reads stay consistent regardless of the host OS timezone.
      timezone: process.env.DB_TIMEZONE || "-05:00",
      multipleStatements: false,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
    });

    // Without this listener, a dropped idle connection emits an 'error' event
    // with no handler, which crashes the process. Log and let the pool recover.
    this.pool.on("error", (err) => {
      console.error("❌ MySQL pool error:", err.code || err.message);
    });

    this.checkConnection();
  }

  checkConnection() {
    this.pool.getConnection((err, connection) => {
      if (err) {
        // Do not kill the process on a transient boot-time DB hiccup; log it and
        // keep serving — the pool retries on the next query.
        console.error("❌ No se pudo conectar a MySQL al iniciar:", err.message);
        return;
      }
      console.log("✅ Conectado a MySQL como ID " + connection.threadId);
      connection.release();
    });
  }

  // Prepared-statement path. Use for normal parameterized queries.
  query(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.pool.execute(sql, params, (error, results) => {
        if (error) {
          console.error("❌ Database query error:", error.message);
          reject(error);
        } else {
          resolve(results);
        }
      });
    });
  }

  // Non-prepared path. Required for queries that rely on array expansion
  // (bulk `VALUES ?`, `IN (?)`), which prepared statements do NOT support.
  queryRaw(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.pool.query(sql, params, (error, results) => {
        if (error) {
          console.error("❌ Database queryRaw error:", error.message);
          reject(error);
        } else {
          resolve(results);
        }
      });
    });
  }

  // Runs `work` inside a single transaction on one dedicated connection.
  // `work` receives a `run(sql, params)` helper bound to that connection.
  async transaction(work) {
    const connection = await this.pool.promise().getConnection();
    try {
      await connection.beginTransaction();
      const run = async (sql, params = []) => {
        const [rows] = await connection.execute(sql, params);
        return rows;
      };
      const result = await work(run);
      await connection.commit();
      return result;
    } catch (error) {
      try {
        await connection.rollback();
      } catch (_) {
        /* ignore rollback failure */
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  close() {
    return new Promise((resolve, reject) => {
      this.pool.end((err) => {
        if (err) {
          console.error("❌ Error closing database pool:", err.message);
          reject(err);
        } else {
          console.log("✅ Database pool closed successfully");
          resolve();
        }
      });
    });
  }
}

module.exports = new Database();
