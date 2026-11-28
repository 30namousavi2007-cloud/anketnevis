// تصویرهای آزمایشی ساختگی و کوچک (ساخته‌شده با کد؛ بدون فایل باینری در مخزن).
// PNG واقعی و قابل‌رمزگشایی است (zlib). JPEG و WebP «ساختاری» هستند (هدر و بخش‌های درست، داده‌ی پیکسل ساختگی)،
// پس مناسب تست اعتبارسنجی ساختاری‌اند ولی نه رمزگشایی. اعتبارسنج روی خروجی انکودرهای واقعی هم جداگانه آزمایش شده (گزارش تست).
const zlib = require('zlib');

function crc32(buf) {
  let c; let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function makePng(w = 120, h = 160) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x7f);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function makeJpeg(w = 120, h = 160) {
  const sof = Buffer.alloc(17); sof.writeUInt16BE(17, 0); sof[2] = 8; sof.writeUInt16BE(h, 3); sof.writeUInt16BE(w, 5); sof[7] = 3;
  [[1, 0x22, 0], [2, 0x11, 1], [3, 0x11, 1]].forEach(([id, hv, tq], i) => { sof[8 + i * 3] = id; sof[9 + i * 3] = hv; sof[10 + i * 3] = tq; });
  const sos = Buffer.from([0x00, 0x0c, 0x03, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]), Buffer.from([0xff, 0xc0]), sof, Buffer.from([0xff, 0xda]), sos, Buffer.alloc(64, 0x11), Buffer.from([0xff, 0xd9])]);
}

function makeWebp(w = 120, h = 160) {
  const body = Buffer.alloc(10); body[3] = 0x9d; body[4] = 0x01; body[5] = 0x2a; body.writeUInt16LE(w, 6); body.writeUInt16LE(h, 8);
  const payload = Buffer.concat([body, Buffer.alloc(30, 1)]);
  const c = Buffer.alloc(8); c.write('VP8 ', 0, 'latin1'); c.writeUInt32LE(payload.length, 4);
  const inner = Buffer.concat([Buffer.from('WEBP', 'latin1'), c, payload]);
  const head = Buffer.alloc(8); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(inner.length, 4);
  return Buffer.concat([head, inner]);
}

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><script>alert(1)</script></svg>');

module.exports = { makePng, makeJpeg, makeWebp, SVG };
