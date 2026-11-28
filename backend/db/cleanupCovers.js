// پاکسازی فایل‌های کاورِ یتیم که هنگام حذف/جایگزینی پاک نشده‌اند (جدول cover_cleanup_queue).
// اجرا: npm run covers:cleanup  (دستی یا با Cron). فایلی که هنوز به یک اثر وصل است هرگز پاک نمی‌شود.
require('dotenv').config();
const pool = require('./pool');
const coverStorage = require('../utils/coverStorage');

async function run(db = pool) {
  const { rows } = await db.query('SELECT id, storage_path FROM cover_cleanup_queue ORDER BY id LIMIT 200');
  let removed = 0; let kept = 0;
  for (const r of rows) {
    const inUse = await db.query('SELECT 1 FROM items WHERE cover_image_path = $1 LIMIT 1', [r.storage_path]);
    if (inUse.rowCount > 0) { await db.query('DELETE FROM cover_cleanup_queue WHERE id = $1', [r.id]); continue; }
    if (await coverStorage.remove(r.storage_path)) {
      await db.query('DELETE FROM cover_cleanup_queue WHERE id = $1', [r.id]); removed += 1;
    } else {
      await db.query('UPDATE cover_cleanup_queue SET attempts = attempts + 1, last_attempt_at = now() WHERE id = $1', [r.id]); kept += 1;
    }
  }
  return { removed, kept, total: rows.length };
}

module.exports = { run };

if (require.main === module) {
  run().then((r) => console.log(`پاکسازی کاورها: ${r.removed} حذف، ${r.kept} برای تلاش بعدی، از ${r.total}`))
    .catch((err) => { console.error('پاکسازی کاورها ناموفق بود:', err.code || err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
