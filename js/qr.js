// Sonora — generador ligero de códigos QR en SVG (sin dependencias externas).
// Soporta modo Byte con corrección de errores L (versiones 1 a 4, hasta 78 bytes UTF-8).

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j += 1) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

// Versiones 1..4 con ECC-L (1 bloque RS cada una).
const VERSIONS = [
  { version: 1, size: 21, dataBytes: 19, ecBytes: 7, align: [] },
  { version: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
];

function encodeCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | bits[i + b];
    data[byteIdx++] = val;
  }
  const pad = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < spec.dataBytes) {
    data[byteIdx++] = pad[padIdx++ & 1];
  }
  const ec = rsRemainder(data, spec.ecBytes);
  const out = new Uint8Array(spec.dataBytes + spec.ecBytes);
  out.set(data, 0);
  out.set(ec, spec.dataBytes);
  return out;
}

function buildMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  const spec = VERSIONS.find((v) => bytes.length + 2 <= v.dataBytes);
  if (!spec) return null;

  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0=vacío, 1=claro, 2=oscuro
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, dark, isFunc = true) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r][c] = dark ? 2 : 1;
    if (isFunc) reserved[r][c] = 1;
  };

  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setModule(rr, cc, inOuter && (border || center), true);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns
  if (spec.align.length) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (reserved[r][c]) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setModule(r + dr, c + dc, dark, true);
          }
        }
      }
    }
  }

  // Reserve format info areas + dark module
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    reserved[8][i] = 1;
    reserved[i][8] = 1;
  }
  setModule(size - 8, 8, true, true);

  // Place data bits (mask 0: (r + c) % 2 === 0)
  const codewords = encodeCodewords(bytes, spec);
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (reserved[row][c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        const masked = bit ^ ((row + c) % 2 === 0 ? 1 : 0);
        grid[row][c] = masked ? 2 : 1;
      }
    }
    upward = !upward;
  }

  // Format bits for ECC-L (01) + Mask 0 (000) => precomputed BCH+XOR = 0x77c4 (111011111000100)
  const fmt = 0x77c4;
  const fmtBit = (i) => ((fmt >>> i) & 1) === 1;
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const coords2 = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i += 1) {
    const dark = fmtBit(14 - i);
    const [r1, c1] = coords1[i];
    const [r2, c2] = coords2[i];
    grid[r1][c1] = dark ? 2 : 1;
    grid[r2][c2] = dark ? 2 : 1;
  }

  return { size, grid };
}

export function renderQrSvg(text, { margin = 2, fg = "#0a0b0e", bg = "#ffffff" } = {}) {
  const built = buildMatrix(text);
  if (!built) return "";
  const { size, grid } = built;
  const total = size + margin * 2;
  let path = "";
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (grid[r][c] === 2) {
        path += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Código QR de la sala"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
}
