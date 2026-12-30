import net from 'net';

const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GEO_FAIL_TTL_MS = 5 * 60 * 1000;
const GEO_CACHE_MAX = 4000;
const GEO_TIMEOUT_MS = 550;

const geoCache = new Map();
const geoInflight = new Map();

const KNOWN_VPN_RE = /\b(mullvad|nordvpn|nord\s?security|expressvpn|surfshark|proton\s?vpn|proton\s?ag|cyberghost|private\s+internet\s+access|windscribe|ipvanish|hotspot\s+shield|tunnelbear|vyprvpn|purevpn|astrill|ivpn|hide\.me|torguard|airvpn|perfect\s+privacy|cactusvpn|zenmate|hola\s+vpn|opera\s+vpn|warp\s+plus|cloudflare\s+warp|psiphon|lantern|privado|adguard\s+vpn|mozilla\s+vpn|m247|datacamp|tzulo|packethub|cdn77|ipxo|worldstream|serverius|tzulo|proxy|socks5?|anonymizer|vpn)\b/i;

const KNOWN_TOR_RE = /\b(tor\s+exit|tor\s+relay|torproject|the\s+onion\s+router|exit\s+node)\b/i;

const KNOWN_HOSTING_RE = /\b(digitalocean|hetzner|ovh|ovhcloud|amazon\s+technologies|aws|amazon\.com|google\s+cloud|google\s+llc|microsoft\s+azure|microsoft\s+corporation|oracle\s+cloud|vultr|choopa|constant\s+company|linode|akamai\s+connected|scaleway|online\s+s\.a\.s|leaseweb|contabo|ionos|1&1|upcloud|kamatera|rackspace|softlayer|alibaba\s+cloud|tencent\s+cloud|choopa|frantech|buyvm|hostinger|kimsufi|soyoustart|reliablesite|psychz|quadranet|colocrossing|nforce)\b/i;

const REGION_DISPLAY = (() => {
  try {
    return new Intl.DisplayNames(['fr'], { type: 'region' });
  } catch {
    return null;
  }
})();

export function getCountryName(code) {
  const cc = String(code || '').trim().toUpperCase();
  if (!cc) return 'Inconnu';
  if (cc === 'T1') return 'Réseau Tor (T1)';
  if (!/^[A-Z]{2}$/.test(cc)) return cc;
  try {
    return REGION_DISPLAY?.of(cc) || cc;
  } catch {
    return cc;
  }
}

export function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return 'unknown';
  if (ip.includes(',')) ip = ip.split(',')[0].trim();
  if (ip.startsWith('[') && ip.includes(']')) {
    ip = ip.slice(1, ip.indexOf(']'));
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.replace(/:\d+$/, '');
  }
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx > 0) ip = ip.slice(0, zoneIdx);
  return ip || 'unknown';
}

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const oct = Number(p);
    if (oct < 0 || oct > 255) return null;
    n = (n << 8) | oct;
  }
  return n >>> 0;
}

function expandIpv6ToBigInt(ip) {
  let s = ip.toLowerCase();
  if (s.includes('.')) {
    const lastColon = s.lastIndexOf(':');
    const v4Int = ipv4ToInt(s.slice(lastColon + 1));
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    s = `${s.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const full = [...left, ...Array(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  let out = 0n;
  for (const h of full) {
    if (!/^[0-9a-f]{1,4}$/i.test(h)) return null;
    out = (out << 16n) | BigInt(parseInt(h, 16));
  }
  return out;
}

export function isValidIpOrCidr(target) {
  const raw = String(target || '').trim();
  if (!raw) return false;
  if (!raw.includes('/')) {
    return net.isIP(normalizeIp(raw)) !== 0;
  }
  const [ipRaw, prefixRaw] = raw.split('/');
  const ip = normalizeIp(ipRaw);
  const ver = net.isIP(ip);
  if (!ver) return false;
  if (!/^\d{1,3}$/.test(prefixRaw)) return false;
  const prefix = Number(prefixRaw);
  if (ver === 4) return prefix >= 0 && prefix <= 32;
  return prefix >= 0 && prefix <= 128;
}

export function ipMatchesRule(rawIp, rawRule) {
  const ip = normalizeIp(rawIp);
  const rule = String(rawRule || '').trim();
  if (!ip || ip === 'unknown' || !rule) return false;

  if (!rule.includes('/')) {
    const target = normalizeIp(rule);
    if (ip === target) return true;
    const v1 = net.isIP(ip);
    const v2 = net.isIP(target);
    if (v1 === 6 && v2 === 6) {
      const b1 = expandIpv6ToBigInt(ip);
      const b2 = expandIpv6ToBigInt(target);
      return b1 !== null && b1 === b2;
    }
    return false;
  }

  const [baseRaw, prefixRaw] = rule.split('/');
  const base = normalizeIp(baseRaw);
  const prefix = Number(prefixRaw);
  const vIp = net.isIP(ip);
  const vBase = net.isIP(base);
  if (!vIp || vIp !== vBase || !Number.isInteger(prefix)) return false;

  if (vIp === 4) {
    if (prefix < 0 || prefix > 32) return false;
    const a = ipv4ToInt(ip);
    const b = ipv4ToInt(base);
    if (a === null || b === null) return false;
    if (prefix === 0) return true;
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return (a & mask) === (b & mask);
  }

  if (prefix < 0 || prefix > 128) return false;
  const a6 = expandIpv6ToBigInt(ip);
  const b6 = expandIpv6ToBigInt(base);
  if (a6 === null || b6 === null) return false;
  if (prefix === 0) return true;
  const shift = BigInt(128 - prefix);
  return (a6 >> shift) === (b6 >> shift);
}

export function isPrivateIp(rawIp) {
  const ip = normalizeIp(rawIp);
  if (!ip || ip === 'unknown') return true;
  const ver = net.isIP(ip);
  if (ver === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const a = (n >>> 24) & 0xff;
    const b = (n >>> 16) & 0xff;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ver === 6) {
    const v6 = expandIpv6ToBigInt(ip);
    if (v6 === null) return true;
    if (v6 === 0n || v6 === 1n) return true; // :: and ::1
    const firstWord = Number((v6 >> 112n) & 0xffffn);
    if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    return false;
  }
  return true;
}

export function extractEdgeCountry(req) {
  const headerNames = [
    'cf-ipcountry',
    'x-appengine-country',
    'cloudfront-viewer-country',
    'x-vercel-ip-country',
    'x-country-code',
  ];
  for (const h of headerNames) {
    const val = String(req.get(h) || '').trim().toUpperCase();
    if (!val || val === 'XX' || val === 'ZZ' || val === 'UNKNOWN') continue;
    if (val === 'T1') return { countryCode: 'T1', isTor: true };
    if (/^[A-Z]{2}$/.test(val)) return { countryCode: val, isTor: false };
  }
  return { countryCode: '', isTor: false };
}

export function inspectProxyHeaders(req) {
  const signals = [];
  const via = String(req.get('via') || '').trim();
  const proxyConn = String(req.get('proxy-connection') || '').trim();
  const xProxyId = String(req.get('x-proxy-id') || '').trim();
  const xTor = String(req.get('x-tor-exit') || req.get('x-tor') || '').trim();
  const xAnon = String(req.get('x-anonymizer') || req.get('x-vpn') || '').trim();
  const xff = String(req.get('x-forwarded-for') || '').trim();

  if (xTor) signals.push('Header Tor détecté');
  if (xAnon) signals.push('Header VPN/Anonymizer détecté');
  if (proxyConn || xProxyId) signals.push('Header Proxy HTTP explicite');
  if (via && /\b(tor|privoxy|squid|polipo|tinyproxy|3proxy)\b/i.test(via)) {
    signals.push(`Proxy Via (${via.slice(0, 40)})`);
  }

  if (xff) {
    const hops = xff.split(',').map((s) => normalizeIp(s)).filter((s) => s && s !== 'unknown');
    if (hops.length >= 4) {
      signals.push(`Chaîne proxy multi-sauts (${hops.length})`);
    }
    const firstHop = hops[0];
    if (firstHop && hops.length >= 2 && isPrivateIp(firstHop) && hops.some((h) => !isPrivateIp(h))) {
      signals.push('En-tête X-Forwarded-For falsifié');
    }
  }

  return {
    suspicious: signals.length > 0,
    isTorHeader: Boolean(xTor),
    isProxyHeader: Boolean(proxyConn || xProxyId || (via && /\b(privoxy|squid|polipo|tinyproxy|3proxy)\b/i.test(via))),
    signals,
  };
}

export function classifyNetworkMetadata(meta) {
  const isp = String(meta?.isp || '');
  const org = String(meta?.org || '');
  const as = String(meta?.as || '');
  const combined = `${isp} ${org} ${as}`.trim();

  const isTor = Boolean(meta?.isTor || meta?.countryCode === 'T1' || KNOWN_TOR_RE.test(combined));
  const isVpn = Boolean(meta?.isVpn || KNOWN_VPN_RE.test(combined));
  const isProxy = Boolean(meta?.isProxy || meta?.proxy);
  const isHosting = Boolean(meta?.isHosting || meta?.hosting || KNOWN_HOSTING_RE.test(combined));

  const reasons = [];
  if (isTor) reasons.push('Nœud de sortie Tor');
  if (isVpn) reasons.push(`Fournisseur VPN (${(org || isp || 'VPN').slice(0, 40)})`);
  if (isProxy) reasons.push('Proxy anonyme détecté');
  if (isHosting && !isVpn && !isTor) reasons.push(`Datacenter / Hébergeur (${(org || isp || 'Cloud').slice(0, 40)})`);

  return {
    isTor,
    isVpn,
    isProxy,
    isHosting,
    vpnReason: reasons.join(' · '),
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = GEO_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'DUOVA-Security/1.0' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupExternalGeo(ip) {
  // Primary: ip-api.com includes proxy + hosting flags alongside ISP/ASN/country
  const ipApi = await fetchJsonWithTimeout(
    `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,timezone,isp,org,as,proxy,hosting`
  );
  if (ipApi && ipApi.status === 'success' && ipApi.countryCode) {
    return {
      ip,
      countryCode: String(ipApi.countryCode || '').toUpperCase(),
      countryName: String(ipApi.country || '') || getCountryName(ipApi.countryCode),
      region: String(ipApi.regionName || ''),
      city: String(ipApi.city || ''),
      timezone: String(ipApi.timezone || ''),
      isp: String(ipApi.isp || ''),
      org: String(ipApi.org || ''),
      as: String(ipApi.as || ''),
      proxy: Boolean(ipApi.proxy),
      hosting: Boolean(ipApi.hosting),
      source: 'ip-api',
    };
  }

  // Fallback HTTPS: ipwho.is
  const ipWho = await fetchJsonWithTimeout(`https://ipwho.is/${encodeURIComponent(ip)}`);
  if (ipWho && ipWho.success !== false && ipWho.country_code) {
    return {
      ip,
      countryCode: String(ipWho.country_code || '').toUpperCase(),
      countryName: String(ipWho.country || '') || getCountryName(ipWho.country_code),
      region: String(ipWho.region || ''),
      city: String(ipWho.city || ''),
      timezone: String(ipWho.timezone?.id || ''),
      isp: String(ipWho.connection?.isp || ''),
      org: String(ipWho.connection?.org || ''),
      as: ipWho.connection?.asn ? `AS${ipWho.connection.asn}` : '',
      proxy: false,
      hosting: false,
      source: 'ipwho',
    };
  }

  return null;
}

export async function resolveGeoContext(req, clientIp, opts = {}) {
  const allowTest = process.env.DUOVA_ALLOW_TEST_GEO === '1';
  const effectiveIp = normalizeIp((allowTest && req.get('x-test-ip')) || clientIp);
  const edge = extractEdgeCountry(req);
  const headerSignals = inspectProxyHeaders(req);

  if (allowTest && (req.get('x-test-country') || req.get('x-test-vpn') || req.get('x-test-proxy') || req.get('x-test-tor') || req.get('x-test-hosting') || req.get('x-test-isp'))) {
    const cc = String(req.get('x-test-country') || edge.countryCode || '').trim().toUpperCase();
    const isp = String(req.get('x-test-isp') || '');
    const classified = classifyNetworkMetadata({
      countryCode: cc,
      isp,
      org: isp,
      isTor: req.get('x-test-tor') === '1' || edge.isTor || headerSignals.isTorHeader,
      isVpn: req.get('x-test-vpn') === '1',
      isProxy: req.get('x-test-proxy') === '1' || headerSignals.isProxyHeader,
      isHosting: req.get('x-test-hosting') === '1',
    });
    return {
      ip: effectiveIp,
      isPrivate: isPrivateIp(effectiveIp),
      countryCode: cc,
      countryName: getCountryName(cc),
      city: String(req.get('x-test-city') || ''),
      timezone: String(req.get('x-test-tz') || ''),
      isp,
      org: isp,
      as: '',
      ...classified,
      headerSignals,
      source: 'test-override',
    };
  }

  if (isPrivateIp(effectiveIp)) {
    return {
      ip: effectiveIp,
      isPrivate: true,
      countryCode: edge.countryCode || 'LOCAL',
      countryName: edge.countryCode ? getCountryName(edge.countryCode) : 'Réseau local',
      city: '',
      timezone: '',
      isp: 'Réseau local',
      org: '',
      as: '',
      isTor: edge.isTor || headerSignals.isTorHeader,
      isVpn: false,
      isProxy: headerSignals.isProxyHeader,
      isHosting: false,
      vpnReason: '',
      headerSignals,
      source: 'local',
    };
  }

  const now = Date.now();
  let cached = geoCache.get(effectiveIp);
  const cachedTtl = cached?.fail ? GEO_FAIL_TTL_MS : GEO_CACHE_TTL_MS;
  if (cached && now - cached.ts < cachedTtl) {
    const cachedData = cached.data || {
      ip: effectiveIp,
      countryCode: '',
      countryName: '',
      region: '',
      city: '',
      timezone: '',
      isp: '',
      org: '',
      as: '',
      proxy: false,
      hosting: false,
      source: 'fallback-cache',
    };
    const countryCode = edge.countryCode || cachedData.countryCode || '';
    const classified = classifyNetworkMetadata({
      ...cachedData,
      countryCode,
      isTor: edge.isTor || headerSignals.isTorHeader,
      isProxy: cachedData.proxy || headerSignals.isProxyHeader,
    });
    return {
      ...cachedData,
      ip: effectiveIp,
      isPrivate: false,
      countryCode,
      countryName: cachedData.countryName || getCountryName(countryCode),
      ...classified,
      headerSignals,
    };
  }

  let promise = geoInflight.get(effectiveIp);
  if (!promise) {
    promise = lookupExternalGeo(effectiveIp).then((fetched) => {
      if (geoCache.size >= GEO_CACHE_MAX) {
        const oldestKey = geoCache.keys().next().value;
        if (oldestKey) geoCache.delete(oldestKey);
      }
      geoCache.set(effectiveIp, fetched ? { ts: Date.now(), fail: false, data: fetched } : { ts: Date.now(), fail: true, data: null });
      return fetched;
    }).finally(() => {
      geoInflight.delete(effectiveIp);
    });
    geoInflight.set(effectiveIp, promise);
  }

  if (opts?.skipNetwork) {
    const base = {
      ip: effectiveIp,
      countryCode: edge.countryCode || '',
      countryName: edge.countryCode ? getCountryName(edge.countryCode) : 'Inconnu',
      region: '',
      city: '',
      timezone: '',
      isp: '',
      org: '',
      as: '',
      proxy: false,
      hosting: false,
      source: 'pending',
    };
    const countryCode = edge.countryCode || '';
    const classified = classifyNetworkMetadata({
      ...base,
      countryCode,
      isTor: edge.isTor || headerSignals.isTorHeader,
      isProxy: headerSignals.isProxyHeader,
    });
    return {
      ...base,
      isPrivate: false,
      countryCode,
      countryName: base.countryName,
      ...classified,
      headerSignals,
    };
  }

  const fetched = await promise;

  const base = fetched || {
    ip: effectiveIp,
    countryCode: edge.countryCode || '',
    countryName: edge.countryCode ? getCountryName(edge.countryCode) : 'Inconnu',
    region: '',
    city: '',
    timezone: '',
    isp: '',
    org: '',
    as: '',
    proxy: false,
    hosting: false,
    source: 'fallback',
  };

  const countryCode = edge.countryCode || base.countryCode || '';
  const classified = classifyNetworkMetadata({
    ...base,
    countryCode,
    isTor: edge.isTor || headerSignals.isTorHeader,
    isProxy: base.proxy || headerSignals.isProxyHeader,
  });

  return {
    ...base,
    ip: effectiveIp,
    isPrivate: false,
    countryCode,
    countryName: base.countryName || getCountryName(countryCode),
    ...classified,
    headerSignals,
  };
}
