// Moteur optique Liquid Glass (SDF + feDisplacementMap + dispersion + spéculaire directionnel)
// Adapté pour DOM natif sans dépendance à partir de l'algorithme @samasante/liquid-glass.

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
const hasUAData =
  typeof navigator !== 'undefined' &&
  /** @type {{ userAgentData?: unknown }} */ (navigator).userAgentData != null;

// Blink (Chrome / Edge / Android Chromium) supporte `backdrop-filter: url(#...)`.
// WebKit (iOS / Safari) et Gecko (Firefox) suppriment tout `backdrop-filter` si `url()` y figure :
// on les garde donc sur le rendu givré + spéculaire CSS haute fluidité.
export const SUPPORTS_BACKDROP_URL =
  typeof navigator !== 'undefined' &&
  (hasUAData ||
    (/\b(?:Chrome|Chromium|Edg)\//.test(ua) &&
      !/\b(?:CriOS|EdgiOS|FxiOS|OPiOS)\b/.test(ua) &&
      !/iPhone|iPad|iPod/.test(ua)));

const SVG_NS = 'http://www.w3.org/2000/svg';
const ERF_K = Math.sqrt(Math.PI);
const DISPERSION_SPREAD = 0.22;
const MAP_SIZE = 256;
const MAX_CACHE = 48;

const erf = (x) => Math.tanh(ERF_K * x);

const domeGradientMean = (radius, halfExtent) =>
  halfExtent > 0
    ? (radius - Math.sqrt(radius * radius - halfExtent * halfExtent)) / halfExtent
    : 0;

function computeDomeConstants(capDepth, halfW, halfH) {
  const cap = Math.max(0.01, Math.min(capDepth, Math.min(halfW, halfH) - 1));
  const Rx = (halfW * halfW + cap * cap) / (2 * cap);
  const Ry = (halfH * halfH + cap * cap) / (2 * cap);
  const meanX = domeGradientMean(Rx, halfW);
  const meanY = domeGradientMean(Ry, halfH);
  return {
    Rx,
    Ry,
    scaleX: meanX > 0 ? 0.5 / meanX : 1,
    scaleY: meanY > 0 ? 0.5 / meanY : 1,
  };
}

function domeGradient(distance, radius, scale) {
  const inside = Math.min(distance, radius * (1 - 1e-3));
  return (inside / Math.sqrt(radius * radius - inside * inside)) * scale;
}

const encodeAxis = (signed) => ((0.5 + signed) * 255 + 0.5) | 0;
const encodeSpec = (spec) => (127 * spec + 128 + 0.5) | 0;

function createLensMapGenerator(size = MAP_SIZE) {
  let canvas = null;
  let ctx = null;
  let image = null;
  let domeLut = null;
  let lutDome = -Infinity;
  let lutHalfW = -Infinity;
  let lutHalfH = -Infinity;
  let lutLen = 0;
  let lutDirty = true;
  let dome = null;

  return {
    generate(shape) {
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        ctx = canvas.getContext('2d');
        image = ctx.createImageData(size, size);
      }

      const {
        lensHalfWidth: halfW,
        lensHalfHeight: halfH,
        borderRadius,
        depth = 0.5,
        clipToShape = true,
        softEdge = true,
        sheenAngle = 45,
        glow = 0.08,
        glowSpread = 1,
        glowFalloff = 0.5,
        sheen = 0.34,
        sheenWidth = 3,
        sheenFalloff = 1.5,
        curvature = 0.25,
        splay = 0,
        bend = 0.5,
        bendWidth = 0.16,
      } = shape;

      const data = image.data;
      const half = size >> 1;
      const radius = Math.min(borderRadius, Math.min(halfW, halfH));
      const minHalf = Math.min(halfW, halfH);
      const depthPx = Math.min(depth * minHalf, minHalf - 1);
      const innerHalfW = Math.max(0, halfW - depthPx);
      const innerHalfH = Math.max(0, halfH - depthPx);
      const innerRadius = Math.max(0, Math.min(borderRadius, Math.min(innerHalfW, innerHalfH)));
      const falloff = depthPx > 0 ? Math.SQRT1_2 / depthPx : 1e6;
      const hasSpecular = glow > 0 || sheen > 0;
      const angle = (sheenAngle * Math.PI) / 180;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const edgeInv = sheenWidth > 0 ? 1 / sheenWidth : 0;
      const glowReachInv = 1 / Math.max(2, glowSpread * minHalf);
      const stepX = (2 * halfW) / size;
      const stepY = (2 * halfH) / size;
      const invW = 1 / halfW;
      const invH = 1 / halfH;
      const hasDome = curvature > 0;
      const domeCap = curvature * minHalf;
      const hasSplay = splay > 0;
      const hasEdgeRefract = bend > 0;
      const erInv = 1 / Math.max(2, bendWidth * minHalf);

      const cornerDistance = (ox, oy) =>
        ox > 0 || oy > 0 ? Math.sqrt(ox * ox + oy * oy) : 0;

      if (hasDome) {
        if (
          !dome ||
          Math.abs(domeCap - lutDome) > 0.5 ||
          Math.abs(halfW - lutHalfW) > 1 ||
          Math.abs(halfH - lutHalfH) > 1
        ) {
          dome = computeDomeConstants(domeCap, halfW, halfH);
          lutDome = domeCap;
          lutHalfW = halfW;
          lutHalfH = halfH;
          lutDirty = true;
        }
        if (lutLen !== half) {
          domeLut = new Float32Array(half);
          lutLen = half;
          lutDirty = true;
        }
        if (lutDirty) {
          const r2 = dome.Rx * dome.Rx;
          const rMax = dome.Rx * (1 - 1e-3);
          for (let col = 0; col < half; col += 1) {
            const px = -((col + 0.5) * stepX - halfW);
            const clamped = px < rMax ? px : rMax;
            domeLut[col] = (clamped / Math.sqrt(r2 - clamped * clamped)) * dome.scaleX;
          }
          lutDirty = false;
        }
      }

      const lut = hasDome ? domeLut : null;
      const splayHalf = 0.5 * minHalf;
      const splayInv = splayHalf > 0 ? 1 / splayHalf : 0;
      const sheenNorm = Math.SQRT1_2;

      for (let row = 0; row < half; row += 1) {
        const mirrorRow = size - 1 - row;
        const py = -((row + 0.5) * stepY - halfH);
        const edgeY = py - halfH + radius;
        const innerEdgeY = softEdge ? py - innerHalfH + innerRadius : 0;
        const dirYBase =
          hasDome && lut
            ? domeGradient(py, dome.Ry, dome.scaleY)
            : py * invH > 1
              ? 1
              : py * invH;
        const normY = py * invH > 1 ? 1 : py * invH;
        const splayY = hasSplay ? Math.max(0, 1 - (halfH - py) * splayInv) : 0;
        const rowBase = row * size;
        const mirrorRowBase = mirrorRow * size;

        for (let col = 0; col < half; col += 1) {
          const mirrorCol = size - 1 - col;
          const px = -((col + 0.5) * stepX - halfW);
          const edgeX = px - halfW + radius;
          const sdf =
            cornerDistance(edgeX > 0 ? edgeX : 0, edgeY > 0 ? edgeY : 0) +
            (edgeX > edgeY ? (edgeX > 0 ? 0 : edgeX) : edgeY > 0 ? 0 : edgeY) -
            radius;

          const i00 = (rowBase + col) * 4;
          const i01 = (rowBase + mirrorCol) * 4;
          const i10 = (mirrorRowBase + col) * 4;
          const i11 = (mirrorRowBase + mirrorCol) * 4;

          if (clipToShape && sdf >= 0) {
            for (const idx of [i00, i01, i10, i11]) {
              data[idx] = 128;
              data[idx + 1] = 128;
              data[idx + 2] = 128;
              data[idx + 3] = 255;
            }
            continue;
          }

          let dirX = lut ? lut[col] : px * invW > 1 ? 1 : px * invW;
          let dirY = dirYBase;

          if (hasSplay) {
            const yAtt = splayY * splay;
            const xAtt = Math.max(0, 1 - (halfW - px) * splayInv) * splay;
            if (yAtt > 0.001 || xAtt > 0.001) {
              const prevX = dirX;
              const prevY = dirY;
              dirX = prevX * (1 - yAtt);
              dirY = prevY * (1 - xAtt);
              const prevLen = Math.sqrt(prevX * prevX + prevY * prevY);
              const nextLen = Math.sqrt(dirX * dirX + dirY * dirY);
              if (nextLen > 0.001) {
                const restore = prevLen / nextLen;
                dirX *= restore;
                dirY *= restore;
              }
            }
          }

          let edgeOpacity = 1;
          if (softEdge) {
            const ix = px - innerHalfW + innerRadius;
            const innerSdf =
              cornerDistance(ix > 0 ? ix : 0, innerEdgeY > 0 ? innerEdgeY : 0) +
              (ix > innerEdgeY
                ? ix > 0
                  ? 0
                  : ix
                : innerEdgeY > 0
                  ? 0
                  : innerEdgeY) -
              innerRadius;
            edgeOpacity = 0.5 * (1 + erf(innerSdf * falloff));
          }

          let dx = 0.5 * dirX * edgeOpacity;
          let dy = 0.5 * dirY * edgeOpacity;

          if (hasEdgeRefract) {
            const s = sdf < 0 ? Math.max(0, 1 + sdf * erInv) : 0;
            if (s > 0) {
              const len = Math.sqrt(dirX * dirX + dirY * dirY);
              if (len > 1e-4) {
                const m = 6.75 * s * s * (1 - s);
                const a = (0.5 * bend * m * edgeOpacity) / len;
                dx += dirX * a;
                dy += dirY * a;
              }
            }
          }

          let specMain = 0;
          let specCross = 0;
          if (hasSpecular) {
            const normX = px * invW > 1 ? 1 : px * invW;
            const axisMain = Math.min(1, Math.abs(normX * cosA + normY * sinA) * sheenNorm);
            const axisCross = Math.min(1, Math.abs(normX * cosA - normY * sinA) * sheenNorm);

            if (sheen > 0) {
              const band = sdf < 0 ? Math.max(0, 1 + sdf * edgeInv) : 0;
              const b = sheen * Math.pow(band, sheenFalloff);
              specMain += b * (0.16 + 0.84 * Math.pow(axisMain, 1.6));
              specCross += b * (0.16 + 0.84 * Math.pow(axisCross, 1.6));
            }
            if (glow > 0) {
              const reach = sdf < 0 ? Math.min(1, -sdf * glowReachInv) : 1;
              const t = 1 - reach;
              const g = glow * Math.pow(t * t * (3 - 2 * t), glowFalloff) * edgeOpacity;
              specMain += g * (0.6 + 0.4 * axisMain);
              specCross += g * (0.6 + 0.4 * axisCross);
            }
            if (specMain > 1) specMain = 1;
            else if (specMain < -1) specMain = -1;
            if (specCross > 1) specCross = 1;
            else if (specCross < -1) specCross = -1;
          }

          const rPos = encodeAxis(dx);
          const rNeg = encodeAxis(-dx);
          const gPos = encodeAxis(dy);
          const gNeg = encodeAxis(-dy);
          const bMain = encodeSpec(specMain);
          const bCross = encodeSpec(specCross);

          data[i00] = rPos;
          data[i00 + 1] = gPos;
          data[i00 + 2] = bMain;
          data[i00 + 3] = 255;

          data[i01] = rNeg;
          data[i01 + 1] = gPos;
          data[i01 + 2] = bCross;
          data[i01 + 3] = 255;

          data[i10] = rPos;
          data[i10 + 1] = gNeg;
          data[i10 + 2] = bCross;
          data[i10 + 3] = 255;

          data[i11] = rNeg;
          data[i11 + 1] = gNeg;
          data[i11 + 2] = bMain;
          data[i11 + 3] = 255;
        }
      }

      ctx.putImageData(image, 0, 0);
      return canvas.toDataURL();
    },
  };
}

const OPTICS_PROFILES = {
  bar: {
    strength: 0.045,
    minDisp: 16,
    depth: 0.45,
    curvature: 0.14,
    bend: 0.68,
    bendWidth: 0.2,
    dispersion: 0.28,
    frost: 8,
    saturate: 1.8,
    sheen: 0.16,
    sheenWidth: 2.5,
    sheenFalloff: 1.6,
    glow: 0.02,
    glowSpread: 0.85,
    glowFalloff: 0.5,
    specular: 0.36,
    sheenAngle: 45,
  },
  pill: {
    strength: 0.1,
    minDisp: 14,
    depth: 0.52,
    curvature: 0.32,
    bend: 0.72,
    bendWidth: 0.22,
    dispersion: 0.34,
    frost: 7,
    saturate: 1.8,
    sheen: 0.18,
    sheenWidth: 2.6,
    sheenFalloff: 1.6,
    glow: 0.025,
    glowSpread: 0.9,
    glowFalloff: 0.5,
    specular: 0.4,
    sheenAngle: 45,
  },
  pop: {
    strength: 0.036,
    minDisp: 12,
    depth: 0.42,
    curvature: 0.12,
    bend: 0.55,
    bendWidth: 0.16,
    dispersion: 0.22,
    frost: 12,
    saturate: 1.8,
    sheen: 0.14,
    sheenWidth: 2.5,
    sheenFalloff: 1.6,
    glow: 0.02,
    glowSpread: 0.85,
    glowFalloff: 0.5,
    specular: 0.34,
    sheenAngle: 45,
  },
};

function createSvgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) node.setAttribute(k, String(v));
  }
  return node;
}

function buildFilterContents(filter, { w, h, mapUrl, dispScale, optics, isDark }) {
  filter.replaceChildren();
  const specGain = optics.specular * (isDark ? 0.78 : 0.95);

  filter.appendChild(
    createSvgEl('feFlood', {
      'flood-color': 'rgb(128,128,128)',
      'flood-opacity': '1',
      result: 'mapBg',
    })
  );
  filter.appendChild(
    createSvgEl('feImage', {
      href: mapUrl,
      x: 0,
      y: 0,
      width: w,
      height: h,
      preserveAspectRatio: 'none',
      result: 'rawMap',
    })
  );
  filter.appendChild(
    createSvgEl('feComposite', {
      in: 'rawMap',
      in2: 'mapBg',
      operator: 'over',
      result: 'map',
    })
  );

  if (optics.dispersion > 0) {
    filter.appendChild(
      createSvgEl('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'map',
        scale: dispScale * (1 + DISPERSION_SPREAD * optics.dispersion),
        xChannelSelector: 'R',
        yChannelSelector: 'G',
      })
    );
    filter.appendChild(
      createSvgEl('feColorMatrix', {
        type: 'matrix',
        values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
        result: 'refractR',
      })
    );
    filter.appendChild(
      createSvgEl('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'map',
        scale: dispScale * (1 + DISPERSION_SPREAD * 0.5 * optics.dispersion),
        xChannelSelector: 'R',
        yChannelSelector: 'G',
      })
    );
    filter.appendChild(
      createSvgEl('feColorMatrix', {
        type: 'matrix',
        values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
        result: 'refractG',
      })
    );
    filter.appendChild(
      createSvgEl('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'map',
        scale: dispScale,
        xChannelSelector: 'R',
        yChannelSelector: 'G',
      })
    );
    filter.appendChild(
      createSvgEl('feColorMatrix', {
        type: 'matrix',
        values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
        result: 'refractB',
      })
    );
    filter.appendChild(
      createSvgEl('feComposite', {
        in: 'refractR',
        in2: 'refractG',
        operator: 'arithmetic',
        k1: '0',
        k2: '1',
        k3: '1',
        k4: '0',
        result: 'refractRG',
      })
    );
    filter.appendChild(
      createSvgEl('feComposite', {
        in: 'refractRG',
        in2: 'refractB',
        operator: 'arithmetic',
        k1: '0',
        k2: '1',
        k3: '1',
        k4: '0',
        result: 'lensOut',
      })
    );
  } else {
    filter.appendChild(
      createSvgEl('feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'map',
        scale: dispScale,
        xChannelSelector: 'R',
        yChannelSelector: 'G',
        result: 'lensOut',
      })
    );
  }

  if (specGain > 0) {
    filter.appendChild(
      createSvgEl('feColorMatrix', {
        in: 'map',
        type: 'matrix',
        values: `0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 ${-128 / 255}`,
        result: 'sheenMask',
      })
    );
    filter.appendChild(
      createSvgEl('feComposite', {
        in: 'sheenMask',
        in2: 'lensOut',
        operator: 'arithmetic',
        k1: '0',
        k2: specGain,
        k3: '1',
        k4: '0',
      })
    );
  }
}

export function initLiquidGlass({
  rules,
  isActive = () => true,
  isDark = () => true,
} = {}) {
  if (!SUPPORTS_BACKDROP_URL || typeof document === 'undefined' || !Array.isArray(rules) || !rules.length) {
    return { sync() {}, dispose() {} };
  }

  const generator = createLensMapGenerator(MAP_SIZE);
  const mapCache = new Map();
  const entries = new Map();
  let uidCounter = 0;
  let rafId = 0;
  let disposed = false;

  const svgHost = createSvgEl('svg', {
    id: 'lg-svg-defs',
    width: 0,
    height: 0,
    'aria-hidden': 'true',
  });
  svgHost.style.cssText = 'position:fixed;inset:0;width:0;height:0;pointer-events:none;';
  const defs = createSvgEl('defs');
  svgHost.appendChild(defs);

  const ensureSvgHost = () => {
    if (!svgHost.isConnected && document.body) {
      document.body.appendChild(svgHost);
    }
  };

  const getMapUrl = (profileName, w, h, r) => {
    const optics = OPTICS_PROFILES[profileName] || OPTICS_PROFILES.pill;
    const qw = Math.max(8, Math.round(w / 2) * 2);
    const qh = Math.max(8, Math.round(h / 2) * 2);
    const qr = Math.max(0, Math.round(Math.min(r, Math.min(qw, qh) / 2)));
    const key = `${profileName}:${qw}x${qh}:${qr}`;
    const hit = mapCache.get(key);
    if (hit) {
      mapCache.delete(key);
      mapCache.set(key, hit);
      return hit;
    }
    const url = generator.generate({
      lensHalfWidth: qw / 2,
      lensHalfHeight: qh / 2,
      borderRadius: qr,
      ...optics,
    });
    mapCache.set(key, url);
    if (mapCache.size > MAX_CACHE) {
      const oldest = mapCache.keys().next().value;
      mapCache.delete(oldest);
    }
    return url;
  };

  const updateEntry = (el, state) => {
    if (!el.isConnected || !isActive()) {
      removeEntry(el);
      return;
    }
    const rect = el.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (w < 8 || h < 8) return;

    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const rawR = cs.borderTopLeftRadius || '0';
    const r = rawR.endsWith('%')
      ? ((parseFloat(rawR) || 0) / 100) * Math.min(w, h)
      : parseFloat(rawR) || 0;
    const dark = Boolean(isDark());
    const shapeKey = `${state.profile}:${w}x${h}:${Math.round(r)}:${dark ? 1 : 0}`;
    if (state.shapeKey === shapeKey) return;

    state.shapeKey = shapeKey;
    state.ver += 1;

    const optics = OPTICS_PROFILES[state.profile] || OPTICS_PROFILES.pill;
    const norm = Math.sqrt((w * w + h * h) / 2);
    const dispScale = Math.max(optics.minDisp || 0, optics.strength * norm);
    const margin = Math.ceil(dispScale * (optics.dispersion > 0 ? 1.25 : 1) * 0.5 + 32);
    const mapUrl = getMapUrl(state.profile, w, h, r);

    ensureSvgHost();
    const filter = state.filter;
    const fid = `lg-opt-${state.uid}-v${state.ver}`;
    filter.id = fid;
    filter.setAttribute('filterUnits', 'userSpaceOnUse');
    filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    filter.setAttribute('x', String(-margin));
    filter.setAttribute('y', String(-margin));
    filter.setAttribute('width', String(w + 2 * margin));
    filter.setAttribute('height', String(h + 2 * margin));

    buildFilterContents(filter, { w, h, mapUrl, dispScale, optics, isDark: dark });
    if (!filter.isConnected) defs.appendChild(filter);

    const val = `blur(${optics.frost}px) saturate(${optics.saturate}) url(#${fid})`;
    el.style.backdropFilter = val;
    el.style.setProperty('-webkit-backdrop-filter', val);
  };

  const removeEntry = (el) => {
    const state = entries.get(el);
    if (!state) return;
    ro.unobserve(el);
    state.filter.remove();
    el.style.removeProperty('backdrop-filter');
    el.style.removeProperty('-webkit-backdrop-filter');
    entries.delete(el);
  };

  const ro = new ResizeObserver((list) => {
    for (const entry of list) {
      const state = entries.get(entry.target);
      if (state) updateEntry(entry.target, state);
    }
  });

  const combinedSelector = rules.map((r) => r.selector).join(',');

  const sync = () => {
    if (disposed) return;
    if (!isActive()) {
      for (const el of [...entries.keys()]) removeEntry(el);
      return;
    }

    const candidates = new Map();
    const nodes = document.querySelectorAll(combinedSelector);
    for (const el of nodes) {
      if (!el.isConnected) continue;
      let profile = 'pill';
      for (const r of rules) {
        if (el.matches(r.selector)) {
          profile = r.profile;
          break;
        }
      }
      if (profile !== 'pop') {
        const parentGlass = el.parentElement?.closest(combinedSelector);
        if (parentGlass) continue;
      }
      candidates.set(el, profile);
    }

    for (const el of [...entries.keys()]) {
      if (!candidates.has(el)) removeEntry(el);
    }

    for (const [el, profile] of candidates) {
      let state = entries.get(el);
      if (!state) {
        uidCounter += 1;
        state = {
          uid: uidCounter,
          ver: 0,
          profile,
          shapeKey: '',
          filter: createSvgEl('filter'),
        };
        entries.set(el, state);
        ro.observe(el);
      } else if (state.profile !== profile) {
        state.profile = profile;
        state.shapeKey = '';
      }
      updateEntry(el, state);
    }
  };

  const scheduleSync = () => {
    if (disposed || rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      sync();
    });
  };

  const hasGlassInNode = (node) =>
    Boolean(
      node &&
        node.nodeType === 1 &&
        (node.matches(combinedSelector) || node.querySelector(combinedSelector))
    );

  const mo = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.target === svgHost || svgHost.contains(m.target)) continue;
      if (m.type === 'attributes') {
        if (m.target === document.documentElement) {
          scheduleSync();
          return;
        }
        if (m.target.hasAttribute?.('data-swiping')) continue;
        const entryState = entries.get(m.target);
        if (entryState) {
          if (m.attributeName === 'class' && !entryState.shapeKey) {
            scheduleSync();
            return;
          }
          continue;
        }
        if (
          m.target.matches?.(combinedSelector) ||
          (m.attributeName === 'class' && hasGlassInNode(m.target))
        ) {
          scheduleSync();
          return;
        }
        continue;
      }
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (hasGlassInNode(n)) {
            scheduleSync();
            return;
          }
        }
        for (const n of m.removedNodes) {
          if (hasGlassInNode(n)) {
            scheduleSync();
            return;
          }
        }
      }
    }
  });

  const start = () => {
    if (disposed) return;
    ensureSvgHost();
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-design', 'data-theme', 'data-studio'],
    });
    if (document.body) {
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
    }
    sync();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }

  return {
    sync: scheduleSync,
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      mo.disconnect();
      ro.disconnect();
      for (const el of [...entries.keys()]) removeEntry(el);
      svgHost.remove();
      mapCache.clear();
    },
  };
}
