async function queryOn(connection, sql, params = []) {
  const result = await connection.queryObject(sql, params);
  return {
    rows: result.rows,
    rowCount: result.rowCount ?? result.rows.length,
  };
}

/** Adapt a deno-postgres Pool to the small interface used by createPgStore. */
export function createDenoDb(pool) {
  async function query(sql, params = []) {
    const connection = await pool.connect();
    try {
      return await queryOn(connection, sql, params);
    } finally {
      connection.release();
    }
  }

  async function transaction(callback) {
    const connection = await pool.connect();
    try {
      await queryOn(connection, "BEGIN");
      try {
        const result = await callback({
          query: (sql, params = []) => queryOn(connection, sql, params),
        });
        await queryOn(connection, "COMMIT");
        return result;
      } catch (error) {
        try { await queryOn(connection, "ROLLBACK"); } catch { /* Preserve the original error. */ }
        throw error;
      }
    } finally {
      connection.release();
    }
  }

  return { query, transaction };
}
