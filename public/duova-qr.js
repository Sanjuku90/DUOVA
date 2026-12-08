// DUOVA local QR Code encoder (ISO/IEC 18004, Byte mode, ECC Level M, Versions 1-14)
// 100% client-side so secret room keys and transfer codes never leave the device.
(function (root) {
  'use strict';

  // [version, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCoords]
  var VERSIONS_M = [
    null,
    [1, 10, 1, 16, 0, 0, []],
    [2, 16, 1, 28, 0, 0, [6, 18]],
    [3, 26, 1, 44, 0, 0, [6, 22]],
    [4, 18, 2, 32, 0, 0, [6, 26]],
    [5, 24, 2, 43, 0, 0, [6, 30]],
    [6, 16, 4, 27, 0, 0, [6, 34]],
    [7, 18, 4, 31, 0, 0, [6, 22, 38]],
    [8, 22, 2, 38, 2, 39, [6, 24, 42]],
    [9, 22, 3, 36, 2, 37, [6, 26, 46]],
    [10, 26, 4, 43, 1, 44, [6, 28, 50]],
    [11, 30, 1, 50, 4, 51, [6, 30, 54]],
    [12, 22, 6, 36, 2, 37, [6, 32, 58]],
    [13, 22, 8, 37, 1, 38, [6, 34, 62]],
    [14, 24, 4, 40, 5, 41, [6, 26, 46, 66]]
  ];

  // GF(256) exp/log tables with primitive polynomial 0x11d
  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1).fill(0);
      var factor = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsCompute(data, ecCount) {
    var gen = rsGenerator(ecCount);
    var res = new Uint8Array(ecCount);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ res[0];
      for (var j = 0; j < ecCount - 1; j++) {
        res[j] = res[j + 1];
      }
      res[ecCount - 1] = 0;
      if (factor !== 0) {
        for (var k = 0; k < ecCount; k++) {
          res[k] ^= gfMul(gen[k + 1], factor);
        }
      }
    }
    return res;
  }

  function toUtf8Bytes(str) {
    var s = String(str == null ? '' : str);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(s);
    }
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var c2 = s.charCodeAt(++i);
        var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function pickVersion(byteLen) {
    for (var v = 1; v < VERSIONS_M.length; v++) {
      var info = VERSIONS_M[v];
      var dataCodewords = info[2] * info[3] + info[4] * info[5];
      var countBits = v <= 9 ? 8 : 16;
      var neededBits = 4 + countBits + byteLen * 8;
      if (neededBits <= dataCodewords * 8) return info;
    }
    return null;
  }

  function buildCodewords(bytes, info) {
    var ver = info[0];
    var ecPerBlock = info[1];
    var g1Blocks = info[2];
    var g1Data = info[3];
    var g2Blocks = info[4];
    var g2Data = info[5];
    var totalData = g1Blocks * g1Data + g2Blocks * g2Data;
    var countBits = ver <= 9 ? 8 : 16;

    var bits = [];
    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // Mode indicator: 0100 (Byte)
    pushBits(0x4, 4);
    pushBits(bytes.length, countBits);
    for (var i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }

    // Terminator (up to 4 zero bits)
    var maxBits = totalData * 8;
    var termLen = Math.min(4, maxBits - bits.length);
    for (var t = 0; t < termLen; t++) bits.push(0);

    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    var data = new Uint8Array(totalData);
    var idx = 0;
    for (var b = 0; b < bits.length; b += 8) {
      var val = 0;
      for (var k = 0; k < 8; k++) val = (val << 1) | bits[b + k];
      data[idx++] = val;
    }
    var padBytes = [0xec, 0x11];
    var p = 0;
    while (idx < totalData) {
      data[idx++] = padBytes[p++ & 1];
    }

    // Split into RS blocks
    var dataBlocks = [];
    var ecBlocks = [];
    var offset = 0;
    for (var b1 = 0; b1 < g1Blocks; b1++) {
      var slice1 = data.subarray(offset, offset + g1Data);
      dataBlocks.push(slice1);
      ecBlocks.push(rsCompute(slice1, ecPerBlock));
      offset += g1Data;
    }
    for (var b2 = 0; b2 < g2Blocks; b2++) {
      var slice2 = data.subarray(offset, offset + g2Data);
      dataBlocks.push(slice2);
      ecBlocks.push(rsCompute(slice2, ecPerBlock));
      offset += g2Data;
    }

    // Interleave data codewords, then EC codewords
    var totalBlocks = g1Blocks + g2Blocks;
    var maxDataLen = Math.max(g1Data, g2Data);
    var out = [];
    for (var c = 0; c < maxDataLen; c++) {
      for (var bi = 0; bi < totalBlocks; bi++) {
        if (c < dataBlocks[bi].length) out.push(dataBlocks[bi][c]);
      }
    }
    for (var e = 0; e < ecPerBlock; e++) {
      for (var bj = 0; bj < totalBlocks; bj++) {
        out.push(ecBlocks[bj][e]);
      }
    }
    return out;
  }

  function bchFormatInfo(mask) {
    // ECC level M = 0b00
    var data = (0 << 3) | (mask & 7);
    var rem = data << 10;
    for (var i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function bchVersionInfo(ver) {
    var rem = ver << 12;
    for (var i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    return (ver << 12) | rem;
  }

  function makeMatrix(size) {
    var m = new Array(size);
    for (var y = 0; y < size; y++) m[y] = new Int8Array(size); // 0=empty, 1=light, 2=dark
    return m;
  }

  function makeBoolMatrix(size) {
    var m = new Array(size);
    for (var y = 0; y < size; y++) m[y] = new Uint8Array(size);
    return m;
  }

  function placeFinder(mat, isFunc, x0, y0, size) {
    for (var dy = -1; dy <= 7; dy++) {
      for (var dx = -1; dx <= 7; dx++) {
        var x = x0 + dx;
        var y = y0 + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        var inOuter = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        var dark =
          inOuter &&
          (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        mat[y][x] = dark ? 1 : 0;
        isFunc[y][x] = 1;
      }
    }
  }

  function placeAlignment(mat, isFunc, cx, cy) {
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        var adx = Math.abs(dx);
        var ady = Math.abs(dy);
        var dark = Math.max(adx, ady) !== 1;
        mat[cy + dy][cx + dx] = dark ? 1 : 0;
        isFunc[cy + dy][cx + dx] = 1;
      }
    }
  }

  function placeFormat(mat, isFunc, size, mask) {
    var bits = bchFormatInfo(mask);
    for (var i = 0; i <= 5; i++) {
      mat[8][i] = (bits >>> (14 - i)) & 1;
      isFunc[8][i] = 1;
    }
    mat[8][7] = (bits >>> 8) & 1;
    mat[8][8] = (bits >>> 7) & 1;
    mat[7][8] = (bits >>> 6) & 1;
    isFunc[8][7] = isFunc[8][8] = isFunc[7][8] = 1;
    for (var j = 9; j < 15; j++) {
      mat[14 - j][8] = (bits >>> (14 - j)) & 1;
      isFunc[14 - j][8] = 1;
    }

    for (var k = 0; k < 8; k++) {
      mat[8][size - 1 - k] = (bits >>> k) & 1;
      isFunc[8][size - 1 - k] = 1;
    }
    for (var m = 8; m < 15; m++) {
      mat[size - 15 + m][8] = (bits >>> m) & 1;
      isFunc[size - 15 + m][8] = 1;
    }
    // Dark module
    mat[size - 8][8] = 1;
    isFunc[size - 8][8] = 1;
  }

  function placeVersion(mat, isFunc, size, ver) {
    if (ver < 7) return;
    var bits = bchVersionInfo(ver);
    for (var i = 0; i < 18; i++) {
      var bit = (bits >>> i) & 1;
      var a = Math.floor(i / 3);
      var b = size - 11 + (i % 3);
      mat[a][b] = bit;
      mat[b][a] = bit;
      isFunc[a][b] = 1;
      isFunc[b][a] = 1;
    }
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return ((r + c) & 1) === 0;
      case 1: return (r & 1) === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (((r >> 1) + Math.floor(c / 3)) & 1) === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return ((((r * c) % 2) + ((r * c) % 3)) & 1) === 0;
      case 7: return ((((r + c) % 2) + ((r * c) % 3)) & 1) === 0;
      default: return false;
    }
  }

  function penaltyScore(mat, size) {
    var score = 0;
    // Rule 1: 5+ adjacent same-color modules in row/col
    for (var y = 0; y < size; y++) {
      var runR = 1;
      var runC = 1;
      for (var x = 1; x < size; x++) {
        if (mat[y][x] === mat[y][x - 1]) runR++;
        else { if (runR >= 5) score += runR - 2; runR = 1; }
        if (mat[x][y] === mat[x - 1][y]) runC++;
        else { if (runC >= 5) score += runC - 2; runC = 1; }
      }
      if (runR >= 5) score += runR - 2;
      if (runC >= 5) score += runC - 2;
    }
    // Rule 2: 2x2 blocks
    for (var by = 0; by < size - 1; by++) {
      for (var bx = 0; bx < size - 1; bx++) {
        var v = mat[by][bx];
        if (v === mat[by][bx + 1] && v === mat[by + 1][bx] && v === mat[by + 1][bx + 1]) {
          score += 3;
        }
      }
    }
    // Rule 3: finder-like patterns 10111010000 or 00001011101
    for (var py = 0; py < size; py++) {
      for (var px = 0; px <= size - 11; px++) {
        if (
          mat[py][px] === 1 && mat[py][px + 1] === 0 && mat[py][px + 2] === 1 &&
          mat[py][px + 3] === 1 && mat[py][px + 4] === 1 && mat[py][px + 5] === 0 &&
          mat[py][px + 6] === 1 && mat[py][px + 7] === 0 && mat[py][px + 8] === 0 &&
          mat[py][px + 9] === 0 && mat[py][px + 10] === 0
        ) score += 40;
        if (
          mat[py][px] === 0 && mat[py][px + 1] === 0 && mat[py][px + 2] === 0 &&
          mat[py][px + 3] === 0 && mat[py][px + 4] === 1 && mat[py][px + 5] === 0 &&
          mat[py][px + 6] === 1 && mat[py][px + 7] === 1 && mat[py][px + 8] === 1 &&
          mat[py][px + 9] === 0 && mat[py][px + 10] === 1
        ) score += 40;
        if (
          mat[px][py] === 1 && mat[px + 1][py] === 0 && mat[px + 2][py] === 1 &&
          mat[px + 3][py] === 1 && mat[px + 4][py] === 1 && mat[px + 5][py] === 0 &&
          mat[px + 6][py] === 1 && mat[px + 7][py] === 0 && mat[px + 8][py] === 0 &&
          mat[px + 9][py] === 0 && mat[px + 10][py] === 0
        ) score += 40;
        if (
          mat[px][py] === 0 && mat[px + 1][py] === 0 && mat[px + 2][py] === 0 &&
          mat[px + 3][py] === 0 && mat[px + 4][py] === 1 && mat[px + 5][py] === 0 &&
          mat[px + 6][py] === 1 && mat[px + 7][py] === 1 && mat[px + 8][py] === 1 &&
          mat[px + 9][py] === 0 && mat[px + 10][py] === 1
        ) score += 40;
      }
    }
    // Rule 4: dark ratio balance
    var dark = 0;
    for (var dy = 0; dy < size; dy++) {
      for (var dx = 0; dx < size; dx++) {
        if (mat[dy][dx]) dark++;
      }
    }
    var total = size * size;
    var k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
    score += k * 10;
    return score;
  }

  function encode(text) {
    var bytes = toUtf8Bytes(text);
    var info = pickVersion(bytes.length);
    if (!info) return null;
    var ver = info[0];
    var size = ver * 4 + 17;
    var align = info[6];
    var codewords = buildCodewords(bytes, info);

    var base = makeMatrix(size);
    var isFunc = makeBoolMatrix(size);

    placeFinder(base, isFunc, 0, 0, size);
    placeFinder(base, isFunc, size - 7, 0, size);
    placeFinder(base, isFunc, 0, size - 7, size);

    // Timing patterns
    for (var i = 8; i < size - 8; i++) {
      base[6][i] = (i & 1) === 0 ? 1 : 0;
      base[i][6] = (i & 1) === 0 ? 1 : 0;
      isFunc[6][i] = 1;
      isFunc[i][6] = 1;
    }

    // Alignment patterns
    for (var ai = 0; ai < align.length; ai++) {
      for (var aj = 0; aj < align.length; aj++) {
        var cx = align[ai];
        var cy = align[aj];
        if (isFunc[cy][cx]) continue;
        placeAlignment(base, isFunc, cx, cy);
      }
    }

    // Reserve format & version areas
    placeFormat(base, isFunc, size, 0);
    placeVersion(base, isFunc, size, ver);

    // Place data bits in upward/downward zigzag
    var bitIdx = 0;
    var totalBits = codewords.length * 8;
    var up = true;
    for (var col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (var step = 0; step < size; step++) {
        var row = up ? size - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = col - dx;
          if (isFunc[row][c]) continue;
          var bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          base[row][c] = bit;
        }
      }
      up = !up;
    }

    // Pick lowest-penalty mask
    var bestMask = 0;
    var bestScore = Infinity;
    var bestMat = null;
    for (var mask = 0; mask < 8; mask++) {
      var cand = makeMatrix(size);
      for (var ry = 0; ry < size; ry++) {
        for (var rx = 0; rx < size; rx++) {
          var v = base[ry][rx];
          cand[ry][rx] = isFunc[ry][rx] ? v : (maskBit(mask, ry, rx) ? v ^ 1 : v);
        }
      }
      placeFormat(cand, isFunc, size, mask);
      var sc = penaltyScore(cand, size);
      if (sc < bestScore) {
        bestScore = sc;
        bestMask = mask;
        bestMat = cand;
      }
    }

    return {
      version: ver,
      size: size,
      mask: bestMask,
      modules: bestMat
    };
  }

  function isInsideFinder(x, y, size) {
    return (
      (x < 7 && y < 7) ||
      (x >= size - 7 && y < 7) ||
      (x < 7 && y >= size - 7)
    );
  }

  function finderSvg(x, y, fg, rounded) {
    if (!rounded) {
      return (
        '<path fill="' + fg + '" fill-rule="evenodd" d="' +
        'M' + x + ',' + y + 'h7v7h-7z' +
        'M' + (x + 1) + ',' + (y + 1) + 'h5v5h-5z"/>' +
        '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" fill="' + fg + '"/>'
      );
    }
    return (
      '<rect x="' + (x + 0.5) + '" y="' + (y + 0.5) + '" width="6" height="6" rx="1.55" ry="1.55"' +
      ' fill="none" stroke="' + fg + '" stroke-width="1"/>' +
      '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" rx="0.85" ry="0.85" fill="' + fg + '"/>'
    );
  }

  function toSvg(text, opts) {
    var qr = encode(text);
    if (!qr) return '';
    var o = opts && typeof opts === 'object' ? opts : {};
    var margin = typeof o.margin === 'number' ? o.margin : 3;
    var fg = String(o.fg || '#111318');
    var bg = String(o.bg || '#ffffff');
    var rounded = o.rounded !== false;
    var label = String(o.label || 'QR code DUOVA').replace(/["<>&]/g, '');
    var cls = o.className ? ' class="' + String(o.className).replace(/["<>&]/g, '') + '"' : '';
    var dim = qr.size + margin * 2;
    var body = '';

    if (rounded) {
      var rects = [];
      for (var y = 0; y < qr.size; y++) {
        var row = qr.modules[y];
        var x = 0;
        while (x < qr.size) {
          if (!row[x] || isInsideFinder(x, y, qr.size)) { x++; continue; }
          var start = x;
          while (x < qr.size && row[x] && !isInsideFinder(x, y, qr.size)) x++;
          var w = x - start;
          rects.push(
            '<rect x="' + (start + margin + 0.03).toFixed(2) +
            '" y="' + (y + margin + 0.03).toFixed(2) +
            '" width="' + (w - 0.06).toFixed(2) +
            '" height="0.94" rx="0.32" ry="0.32"/>'
          );
        }
      }
      body =
        '<g fill="' + fg + '">' + rects.join('') + '</g>' +
        finderSvg(margin, margin, fg, true) +
        finderSvg(margin + qr.size - 7, margin, fg, true) +
        finderSvg(margin, margin + qr.size - 7, fg, true);
    } else {
      var parts = [];
      for (var sy = 0; sy < qr.size; sy++) {
        var srow = qr.modules[sy];
        var sx = 0;
        while (sx < qr.size) {
          if (!srow[sx]) { sx++; continue; }
          var sstart = sx;
          while (sx < qr.size && srow[sx]) sx++;
          parts.push('M' + (sstart + margin) + ',' + (sy + margin) + 'h' + (sx - sstart) + 'v1h-' + (sx - sstart) + 'z');
        }
      }
      body = '<path fill="' + fg + '" d="' + parts.join('') + '"/>';
    }

    return (
      '<svg' + cls +
      ' xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '"' +
      (rounded ? '' : ' shape-rendering="crispEdges"') +
      ' role="img" aria-label="' + label + '">' +
      '<rect width="' + dim + '" height="' + dim + '" fill="' + bg + '"/>' +
      body +
      '</svg>'
    );
  }

  function canScanLive() {
    try {
      return Boolean(
        typeof window !== 'undefined' &&
        window.navigator &&
        window.navigator.mediaDevices &&
        typeof window.navigator.mediaDevices.getUserMedia === 'function' &&
        typeof window.BarcodeDetector === 'function'
      );
    } catch {
      return false;
    }
  }

  var api = {
    encode: encode,
    toSvg: toSvg,
    canScanLive: canScanLive
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DUOVA_QR = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
