const pool = require('./pool');

// اجرای چند کوئری در یک تراکنش. fn(client) باید از client.query استفاده کند.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* اتصال قبلاً قطع شده */ }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { withTransaction };
