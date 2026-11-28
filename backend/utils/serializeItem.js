// تبدیل یک ردیف جدول items به شکلی که فرانت‌اند می‌گیرد.
// (قبلاً این تابع هم در items.js و هم در authors.js تکرار شده بود.)
const crypto = require('crypto');

// آدرس نسبی تصویر کاور (نه مسیر Storage). پارامتر v با تغییر کاور عوض می‌شود تا کش مرورگر درست باطل شود.
function coverUrlFor(row) {
  if (!row.cover_image_path) return null;
  const v = crypto.createHash('sha256').update(String(row.cover_image_path)).digest('hex').slice(0, 12);
  return `/media/covers/${row.id}?v=${v}`;
}

function serializeItem(row) {
  return {
    id: row.id,
    title: row.title,
    author: row.author_name,
    category: row.category,
    type: row.item_type,
    desc: row.description,
    coverBg: row.cover_gradient,
    rating: Number(row.rating),
    ratingCount: row.rating_count || 0,
    ownerId: row.owner_id,
    hasPdf: Boolean(row.pdf_filename),
    hasAudio: Boolean(row.audio_filename),
    price: Number(row.price) || 0,                                   // تومان؛ ۰ = رایگان
    printPrice: row.print_price == null ? null : Number(row.print_price), // تومان؛ null = نسخه‌ی چاپی ندارد
    hasCover: Boolean(row.cover_image_path),
    coverUrl: coverUrlFor(row),
    createdAt: row.created_at,
  };
}

module.exports = serializeItem;
