import { createHash } from "node:crypto";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import jpeg from "jpeg-js";
import webpDecoder from "@lvcabral/libwebp";

const signature = Buffer.from("89504e470d0a1a0a", "hex");
function requireValid(ok) {
  if (!ok) throw new Error("Invalid avatar");
}
function dimensions(width, height) {
  requireValid(
    width > 0 &&
      height > 0 &&
      width <= 4096 &&
      height <= 4096 &&
      width * height <= 16_000_000,
  );
}

function paeth(a, b, c) {
  const p = a + b - c,
    left = Math.abs(p - a),
    up = Math.abs(p - b),
    diagonal = Math.abs(p - c);
  if (left <= up && left <= diagonal) return a;
  return up <= diagonal ? b : c;
}

// PNG predictors operate on bytes, before unpacking samples or palette indices.
function unfilter(row, previous, bpp, filter) {
  if (filter === 0) return;
  requireValid(filter <= 4);
  for (let i = 0; i < row.length; i++) {
    const left = i >= bpp ? row[i - bpp] : 0;
    const up = previous?.[i] ?? 0;
    const diagonal = previous && i >= bpp ? previous[i - bpp] : 0;
    switch (filter) {
      case 1:
        row[i] += left;
        break;
      case 2:
        row[i] += up;
        break;
      case 3:
        row[i] += (left + up) >>> 1;
        break;
      case 4:
        row[i] += paeth(left, up, diagonal);
        break;
    }
  }
}

function sample(row, index, depth) {
  if (depth === 8) return row[index];
  if (depth === 16) return row.readUInt16BE(index * 2);
  const bit = index * depth;
  return (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

function decodePNG(header, compressed, palette, transparency) {
  const width = header.readUInt32BE(0),
    height = header.readUInt32BE(4);
  const depth = header[8],
    type = header[9];
  const channels = [1, 0, 3, 1, 2, 0, 4][type];
  const bits = depth * channels,
    bpp = Math.ceil(bits / 8);
  const passes = header[12]
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];
  const layout = [];
  let size = 0;
  for (const [x, y, dx, dy] of passes) {
    if (width <= x || height <= y) continue;
    const stride = Math.ceil((Math.ceil((width - x) / dx) * bits) / 8);
    layout.push({ x, y, dx, dy, stride });
    size += (stride + 1) * Math.ceil((height - y) / dy);
  }
  const { buffer, engine } = inflateSync(compressed, {
    info: true,
    maxOutputLength: size,
  });
  requireValid(
    buffer.length === size && engine.bytesWritten === compressed.length,
  );

  // Keep 16-bit samples at full precision. Expand packed grayscale to 8 bits.
  const wide = depth === 16,
    bytes = wide ? 8 : 4;
  const data = Buffer.alloc(width * height * bytes);
  const max = (1 << depth) - 1;
  const key =
    transparency && type !== 3
      ? Array.from({ length: channels }, (_, i) =>
          transparency.readUInt16BE(i * 2),
        )
      : null;
  if (key) requireValid(key.every((value) => value <= max));
  let offset = 0;
  for (const { x, y, dx, dy, stride } of layout) {
    // Adam7 starts each pass with its own all-zero previous row.
    let previous;
    for (let py = y; py < height; py += dy) {
      const filter = buffer[offset++];
      const row = buffer.subarray(offset, offset + stride);
      offset += stride;
      unfilter(row, previous, bpp, filter);
      previous = row;
      for (let px = x, i = 0; px < width; px += dx, i += channels) {
        const dest = (py * width + px) * bytes;
        const first = sample(row, i, depth);
        if (type === 3) {
          requireValid(first < palette.length / 3);
          data[dest] = palette[first * 3];
          data[dest + 1] = palette[first * 3 + 1];
          data[dest + 2] = palette[first * 3 + 2];
          data[dest + 3] = transparency?.[first] ?? 255;
          continue;
        }
        const gray = type === 0 || type === 4;
        const r = depth < 8 ? (first * 255) / max : first;
        const g = gray ? r : sample(row, i + 1, depth);
        const b = gray ? r : sample(row, i + 2, depth);
        let a = wide ? 65535 : 255;
        if (type === 4 || type === 6) a = sample(row, i + channels - 1, depth);
        else if (
          key &&
          first === key[0] &&
          (gray || (g === key[1] && b === key[2]))
        )
          a = 0;
        if (wide) {
          data.writeUInt16BE(r, dest);
          data.writeUInt16BE(g, dest + 2);
          data.writeUInt16BE(b, dest + 4);
          data.writeUInt16BE(a, dest + 6);
        } else {
          data[dest] = r;
          data[dest + 1] = g;
          data[dest + 2] = b;
          data[dest + 3] = a;
        }
      }
    }
  }
  return { width, height, data, depth: wide ? 16 : 8 };
}

function png(file) {
  const data = [];
  let header,
    palette,
    transparent,
    ended = false;
  for (let offset = 8; offset + 12 <= file.length;) {
    const start = offset,
      length = file.readUInt32BE(offset);
    offset += 12 + length;
    requireValid(offset <= file.length);
    const type = file.toString("latin1", start + 4, start + 8);
    const body = file.subarray(start + 8, offset - 4);
    requireValid(
      /^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) &&
        crc32(file.subarray(start + 4, offset - 4)) ===
          file.readUInt32BE(offset - 4),
    );
    if (!header) {
      requireValid(type === "IHDR" && length === 13);
      dimensions(body.readUInt32BE(0), body.readUInt32BE(4));
      const depths = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      };
      requireValid(
        depths[body[9]]?.includes(body[8]) &&
          !body[10] &&
          !body[11] &&
          body[12] <= 1,
      );
      header = body;
    } else if (type === "IDAT") {
      requireValid(!ended && (header[9] !== 3 || palette));
      data.push(body);
    } else if (type === "IEND") {
      requireValid(length === 0 && offset === file.length && data.length);
      return decodePNG(header, Buffer.concat(data), palette, transparent);
    } else if (type === "PLTE") {
      requireValid(
        !data.length &&
          !palette &&
          !transparent &&
          [2, 3, 6].includes(header[9]) &&
          length > 0 &&
          length % 3 === 0 &&
          length <= 768,
      );
      palette = body;
      requireValid(header[9] !== 3 || palette.length / 3 <= 2 ** header[8]);
    } else if (type === "tRNS") {
      requireValid(
        !data.length &&
          !transparent &&
          length > 0 &&
          (header[9] === 3
            ? palette && length <= palette.length / 3
            : length === { 0: 2, 2: 6 }[header[9]]),
      );
      transparent = body;
    } else {
      // Discard ancillary metadata, never accept animation or unknown critical chunks.
      requireValid(
        /^[a-z]/.test(type) && !["acTL", "fcTL", "fdAT"].includes(type),
      );
      if (data.length) ended = true;
    }
  }
  throw new Error("Missing IEND");
}

function jpegTables(marker, body) {
  requireValid(body.length);
  let pos = 0;
  while (pos < body.length) {
    const kind = body[pos++];
    requireValid((kind & 0xec) === 0);
    if (marker === 0xdb) {
      pos += kind >> 4 ? 128 : 64;
    } else {
      requireValid(pos + 16 <= body.length);
      let codes = 0,
        available = 1;
      for (let i = 0; i < 16; i++) {
        const count = body[pos++];
        codes += count;
        available = available * 2 - count;
        requireValid(available > 0);
      }
      requireValid(codes > 0 && codes <= 256);
      pos += codes;
    }
  }
  requireValid(pos === body.length);
}

function jpegFrame(file) {
  let width,
    height,
    components,
    progressive,
    scans = 0,
    restart = 0;
  for (let pos = 2; pos < file.length;) {
    requireValid(file[pos++] === 255);
    while (file[pos] === 255) pos++;
    const marker = file[pos++];
    if (marker === 0xd9) {
      requireValid(scans > 0 && pos === file.length);
      // APP14 can determine the CMYK transform. Let the decoder read it,
      // then pass only pixels and dimensions to the PNG encoder.
      const decoded = jpeg.decode(file, {
        formatAsRGBA: true,
        tolerantDecoding: false,
        maxResolutionInMP: 16,
        maxMemoryUsageInMB: 256,
        useTArray: true,
      });
      requireValid(decoded.width === width && decoded.height === height);
      return { width, height, data: decoded.data };
    }
    const length = file.readUInt16BE(pos);
    requireValid(length >= 2 && pos + length <= file.length);
    const body = file.subarray(pos + 2, pos + length);
    pos += length;
    if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) continue;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      requireValid(
        !components &&
          body[0] === 8 &&
          [1, 3, 4].includes(body[5]) &&
          body.length === 6 + 3 * body[5],
      );
      width = body.readUInt16BE(3);
      height = body.readUInt16BE(1);
      dimensions(width, height);
      progressive = marker === 0xc2;
      components = new Set();
      let blocks = 0;
      for (let i = 6; i < body.length; i += 3) {
        const h = body[i + 1] >> 4,
          v = body[i + 1] & 15;
        requireValid(
          !components.has(body[i]) &&
            h >= 1 &&
            h <= 4 &&
            v >= 1 &&
            v <= 4 &&
            body[i + 2] <= 3,
        );
        components.add(body[i]);
        blocks += h * v;
      }
      requireValid(blocks <= 10);
    } else if (marker === 0xdd) {
      requireValid(body.length === 2);
      restart = body.readUInt16BE(0);
    } else if (marker === 0xda) {
      const count = body[0];
      requireValid(
        components &&
          count &&
          count <= components.size &&
          body.length === 4 + 2 * count &&
          ++scans <= 128,
      );
      const ids = new Set();
      for (let i = 1; i <= count * 2; i += 2) {
        requireValid(
          components.has(body[i]) &&
            !ids.has(body[i]) &&
            (body[i + 1] & 0xcc) === 0,
        );
        ids.add(body[i]);
      }
      const ss = body.at(-3),
        se = body.at(-2),
        approx = body.at(-1);
      requireValid(
        progressive
          ? (ss === 0 ? se === 0 : count === 1 && ss <= se && se <= 63) &&
              approx >> 4 <= 13 &&
              (approx & 15) <= 13
          : ss === 0 && se === 63 && approx === 0,
      );
      // Stuffed FF bytes and restart markers are part of the scan, not EOI.
      let entropy = 0,
        next = 0;
      while (pos < file.length) {
        if (file[pos] !== 255) {
          pos++;
          entropy++;
          continue;
        }
        if (file[pos + 1] === 0) {
          pos += 2;
          entropy++;
          continue;
        }
        if (file[pos + 1] >= 0xd0 && file[pos + 1] <= 0xd7) {
          requireValid(
            restart && entropy && file[pos + 1] === 0xd0 + (next++ % 8),
          );
          pos += 2;
          entropy = 0;
          continue;
        }
        break;
      }
      requireValid(entropy > 0);
    } else {
      requireValid(marker === 0xdb || marker === 0xc4);
      jpegTables(marker, body);
    }
  }
  throw new Error("Missing EOI");
}

function webp(file) {
  requireValid(
    file.readUInt32LE(4) === file.length - 8 &&
      file.toString("latin1", 8, 12) === "WEBP",
  );
  const type = file.toString("latin1", 12, 16),
    length = file.readUInt32LE(16);
  requireValid(
    file.length === 20 + length + (length % 2) &&
      (length % 2 === 0 || file.at(-1) === 0),
  );
  let width, height;
  if (type === "VP8 ") {
    const tag = file.readUIntLE(20, 3);
    requireValid(
      (tag & 0x19) === 0x10 &&
        length > 10 + (tag >>> 5) &&
        tag >>> 5 &&
        file.readUIntBE(23, 3) === 0x9d012a,
    );
    width = file.readUInt16LE(26) & 0x3fff;
    height = file.readUInt16LE(28) & 0x3fff;
  } else {
    requireValid(
      type === "VP8L" && length > 5 && file[20] === 0x2f && file[24] < 32,
    );
    const bits = file.readUInt32LE(21);
    width = 1 + (bits & 0x3fff);
    height = 1 + ((bits >>> 14) & 0x3fff);
  }
  dimensions(width, height);
  // Some tolerant decoders pad truncated bitstreams with zeroes. Require a
  // complete decode even if the input has plausible RIFF and chunk lengths.
  const w = [],
    h = [];
  const pixels = new webpDecoder.WebPDecoder().WebPDecodeRGBA(
    file,
    0,
    file.length,
    w,
    h,
  );
  requireValid(
    w[0] === width && h[0] === height && pixels?.length === width * height * 4,
  );
  return { width, height, data: Buffer.from(pixels) };
}

const maxSize = 524288;
function chunk(type, data = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

// No input chunk, marker, padding or compressed stream is copied to the output.
function encodePNG({ width, height, data, depth = 8 }, scale = 1) {
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const pixelBytes = depth === 16 ? 8 : 4;
  requireValid(data.length === width * height * pixelBytes);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = depth;
  header[9] = 6;
  const stride = 1 + w * pixelBytes;
  const rows = Buffer.alloc(stride * h); // Filter None on every row.
  for (let y = 0; y < h; y++) {
    const start = y * stride + 1;
    const srcY = Math.floor(((y + 0.5) * height) / h);
    if (scale === 1) {
      rows.set(
        data.subarray(y * width * pixelBytes, (y + 1) * width * pixelBytes),
        start,
      );
      continue;
    }
    // Center-sampled resize keeps alpha and RGB from the same source pixel.
    for (let x = 0; x < w; x++) {
      const srcX = Math.floor(((x + 0.5) * width) / w);
      const src = (srcY * width + srcX) * pixelBytes;
      rows.set(data.subarray(src, src + pixelBytes), start + x * pixelBytes);
    }
  }
  // 8 signature bytes + 3 chunk envelopes + 13 bytes of IHDR.
  const stream = deflateSync(rows, { maxOutputLength: maxSize - 57 });
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", stream),
    chunk("IEND"),
  ]);
}

function canonicalPNG(image) {
  try {
    return encodePNG(image);
  } catch (error) {
    const longest = Math.max(image.width, image.height);
    if (error.code !== "ERR_BUFFER_TOO_LARGE" || longest <= 256) throw error;
    // Even an incompressible 16-bit square needs room for row and zlib overhead.
    const limit = image.depth === 16 ? 255 : 256;
    return encodePNG(image, limit / longest);
  }
}

// Cache only hashes of PNGs generated here. Input JPEG/WebP digests and
// pre-upgrade database bytes must never bypass decoding.
const canonical = new Set();
export function validateAvatar(file, mime) {
  if (!Buffer.isBuffer(file) || file.length > maxSize) return null;
  try {
    let image;
    if (mime === "image/png" && file.subarray(0, 8).equals(signature)) {
      if (canonical.has(createHash("sha256").update(file).digest("hex")))
        return file;
      image = png(file);
    } else if (mime === "image/jpeg" && file.readUInt16BE(0) === 0xffd8)
      image = jpegFrame(file);
    else if (mime === "image/webp" && file.toString("latin1", 0, 4) === "RIFF")
      image = webp(file);
    else return null;
    const clean = canonicalPNG(image);
    requireValid(clean.length <= maxSize);
    if (canonical.size >= 512)
      canonical.delete(canonical.values().next().value);
    canonical.add(createHash("sha256").update(clean).digest("hex"));
    return clean;
  } catch {
    return null;
  }
}
