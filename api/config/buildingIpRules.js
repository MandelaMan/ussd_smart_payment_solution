/**
 * Static IP rules: POP defines ip_setup; building holds assigned prefixes
 * (subset of the POP pool). Legacy name-based rules remain as fallback.
 */
const LEGACY_BUILDING_IP_RULES = {
  Enaki: {
    ipSetup: "STATIC",
    prefixes: [
      "10.10.10.",
      "10.11.10.",
      "10.11.11.",
      "10.12.10.",
      "41.79.10.",
    ],
  },
  Colosseum: {
    ipSetup: "STATIC",
    prefixes: ["172.168.1."],
  },
  Azalea: {
    ipSetup: "PPOE",
    prefixes: [],
  },
  Skynest: {
    ipSetup: "STATIC",
    prefixes: ["192.168.88.", "192.168.89."],
  },
};

function parsePrefixes(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function getBuildingIpRules(building) {
  if (!building) return null;

  const ipSetup = building.ip_setup || building.ipSetup;
  const prefixes = parsePrefixes(building.ip_prefixes ?? building.ipPrefixes);

  if (ipSetup) {
    return { ipSetup, prefixes };
  }

  if (building.name && LEGACY_BUILDING_IP_RULES[building.name]) {
    return LEGACY_BUILDING_IP_RULES[building.name];
  }

  return null;
}

function isValidLastOctet(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 254;
}

function buildIpAddress(prefix, lastOctet) {
  if (!prefix || !isValidLastOctet(lastOctet)) return null;
  const trimmed = String(prefix).trim();
  const withDot = trimmed.endsWith(".") ? trimmed : `${trimmed}.`;
  return `${withDot}${Number(lastOctet)}`;
}

function validateIpForBuilding(building, ipAddress) {
  const rules = getBuildingIpRules(building);
  if (!rules) {
    return { ok: true, ip: ipAddress || null };
  }

  if (rules.ipSetup === "PPOE") {
    if (ipAddress) {
      return {
        ok: false,
        error: `${building.name} uses PPOE — no static IP should be assigned`,
      };
    }
    return { ok: true, ip: null };
  }

  const ip = String(ipAddress || "").trim();
  if (!ip) {
    return {
      ok: false,
      error: `IP address is required for ${building.name}`,
    };
  }

  if (!rules.prefixes.length) {
    return {
      ok: false,
      error: `${building.name} has no IP prefixes configured`,
    };
  }

  const matched = rules.prefixes.some((prefix) => {
    if (!ip.startsWith(prefix)) return false;
    const lastOctet = ip.slice(prefix.length);
    return isValidLastOctet(lastOctet) && String(Number(lastOctet)) === lastOctet;
  });

  if (!matched) {
    const allowed = rules.prefixes.map((p) => `${p}x`).join(" or ");
    return {
      ok: false,
      error: `Invalid IP for ${building.name}. Use ${allowed} (x = 1–254)`,
    };
  }

  return { ok: true, ip };
}

function normalizeIpPrefix(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  const withDot = trimmed.endsWith(".") ? trimmed : `${trimmed}.`;
  const octets = withDot.slice(0, -1).split(".");
  if (octets.length !== 3) {
    throw new Error(
      `Invalid IP prefix "${raw}". Use three octets, e.g. 10.12.10 or 10.12.10.`
    );
  }

  for (const octet of octets) {
    const n = Number(octet);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      throw new Error(`Invalid octet in prefix "${raw}"`);
    }
  }

  return withDot;
}

function normalizeIpPrefixes(prefixes) {
  if (!Array.isArray(prefixes)) return [];
  const out = [];
  for (const p of prefixes) {
    const normalized = normalizeIpPrefix(p);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}

/**
 * Addresses that must never be offered as a customer static IP.
 * 0.0.0.0 is the TISP release placeholder. 10.2.2.2 is the shared PPOE
 * placeholder sent to TISP for every PPOE client.
 */
const RESERVED_STATIC_IPS = ["0.0.0.0", "10.2.2.2"];

function parseIpv4Loose(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw.includes("/") || /\s/.test(raw)) return null;
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const octets = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

function ipv4Key(octets) {
  return octets[0] * 16777216 + octets[1] * 65536 + octets[2] * 256 + octets[3];
}

function tryParsePrefix(prefix) {
  try {
    const text = normalizeIpPrefix(prefix);
    if (!text) return null;
    const octets = text
      .slice(0, -1)
      .split(".")
      .map((part) => Number(part));
    if (octets.length !== 3 || octets.some((n) => !Number.isInteger(n))) return null;
    return { text, octets };
  } catch {
    return null;
  }
}

/** True for a /24 that can contain assignable unicast hosts. */
function isAssignableNetworkPrefix(octets) {
  const a = octets[0];
  const b = octets[1];
  if (a === 0 || a === 127) return false;
  if (a === 169 && b === 254) return false;
  if (a >= 224) return false;
  return true;
}

function isReservedStaticIp(octets) {
  return RESERVED_STATIC_IPS.includes(octets.join("."));
}

/** First host of each /24 is left for the gateway. No customer holds a .1. */
function isGatewayHost(host) {
  return host === 1;
}

const MIN_IP_SUGGESTIONS = 5;
const MAX_IP_SUGGESTIONS = 20;

function clampSuggestionLimit(limit) {
  const n = Number(limit);
  if (!Number.isInteger(n)) return MAX_IP_SUGGESTIONS;
  return Math.min(Math.max(n, MIN_IP_SUGGESTIONS), MAX_IP_SUGGESTIONS);
}

/**
 * Live occupancy of one address.
 * holders: [{ ip, status }] for rows that may be the same host.
 * status is available, taken, releasable, reserved, or invalid.
 */
function inspectIpAssignment(ipAddress, holders) {
  const octets = parseIpv4Loose(ipAddress);
  if (!octets) {
    return { ip: String(ipAddress || "").trim(), status: "invalid" };
  }
  const ip = octets.join(".");
  if (
    octets[3] === 0 ||
    octets[3] === 255 ||
    isGatewayHost(octets[3]) ||
    isReservedStaticIp(octets)
  ) {
    return { ip, status: "reserved" };
  }

  let releasable = false;
  for (const holder of holders || []) {
    const held = parseIpv4Loose(holder && holder.ip != null ? holder.ip : holder);
    if (!held || ipv4Key(held) !== ipv4Key(octets)) continue;
    const status = String((holder && holder.status) || "")
      .trim()
      .toLowerCase();
    if (status !== "cancelled") return { ip, status: "taken" };
    releasable = true;
  }
  if (releasable) return { ip, status: "releasable" };
  return { ip, status: "available" };
}

/**
 * Next static hosts on a building's /24 prefixes.
 *
 * Each prefix is a.b.c. (a /24). .0 is the network address, .1 is the gateway,
 * and .255 is the broadcast, so suggestions use hosts 2–254. Occupied addresses are matched
 * numerically, so "010.010.010.005" blocks 10.10.10.5. Uniqueness is global:
 * an address in use on any customer blocks it here.
 *
 * Unused hosts are offered first. An address held only by a cancelled customer
 * is reusable (signup already releases it) but only after every prefix has no
 * unused host left.
 */
function suggestNextIpAddresses({
  prefixes,
  occupiedIps,
  releasableIps,
  preferredPrefix,
  limit,
} = {}) {
  const usablePrefixes = [];
  const seenPrefixes = new Set();
  for (const prefix of prefixes || []) {
    const parsed = tryParsePrefix(prefix);
    if (!parsed || seenPrefixes.has(parsed.text)) continue;
    if (!isAssignableNetworkPrefix(parsed.octets)) continue;
    seenPrefixes.add(parsed.text);
    usablePrefixes.push(parsed);
  }

  const blocked = new Set();
  const reusable = new Set();
  const addBlocked = (ip) => {
    const octets = parseIpv4Loose(ip);
    if (!octets) return;
    const key = ipv4Key(octets);
    blocked.add(key);
    reusable.delete(key);
  };
  const addReusable = (ip) => {
    const octets = parseIpv4Loose(ip);
    if (!octets) return;
    const key = ipv4Key(octets);
    if (blocked.has(key) || isReservedStaticIp(octets)) return;
    reusable.add(key);
  };

  for (const ip of occupiedIps || []) addBlocked(ip);
  for (const ip of RESERVED_STATIC_IPS) addBlocked(ip);
  for (const ip of releasableIps || []) addReusable(ip);

  let preferred = null;
  if (preferredPrefix) {
    const requested = tryParsePrefix(preferredPrefix);
    if (requested) {
      preferred = usablePrefixes.find((prefix) => prefix.text === requested.text) || null;
    }
  }
  if (!preferred) preferred = usablePrefixes[0] || null;

  const order = [];
  if (preferred) order.push(preferred);
  for (const prefix of usablePrefixes) {
    if (!preferred || prefix.text !== preferred.text) order.push(prefix);
  }

  const hostsOf = (prefix, mode) => {
    const hosts = [];
    for (let host = 1; host <= 254; host += 1) {
      const octets = [prefix.octets[0], prefix.octets[1], prefix.octets[2], host];
      if (isGatewayHost(host) || isReservedStaticIp(octets)) continue;
      const key = ipv4Key(octets);
      if (blocked.has(key)) continue;
      const canReuse = reusable.has(key);
      if (mode === "free" && canReuse) continue;
      if (mode === "releasable" && !canReuse) continue;
      hosts.push(host);
    }
    return hosts;
  };

  const collect = (mode) => {
    const out = [];
    const cap = clampSuggestionLimit(limit);
    for (const prefix of order) {
      const hosts = hostsOf(prefix, mode);
      for (const host of hosts) {
        if (out.length >= cap) return out;
        out.push({
          ip: `${prefix.octets[0]}.${prefix.octets[1]}.${prefix.octets[2]}.${host}`,
          prefix: prefix.text,
          lastOctet: host,
          reusedFromCancelled: mode === "releasable",
        });
      }
      if (out.length >= cap) return out;
      if (out.length >= MIN_IP_SUGGESTIONS) return out;
    }
    return out;
  };

  let suggestions = collect("free");
  if (!suggestions.length) suggestions = collect("releasable");
  const holdersForCheck = [
    ...(occupiedIps || []).map((ip) => ({ ip, status: "active" })),
    ...(releasableIps || []).map((ip) => ({ ip, status: "cancelled" })),
  ];
  suggestions = suggestions
    .filter((item) => {
      const verdict = inspectIpAssignment(item.ip, holdersForCheck);
      if (item.reusedFromCancelled) return verdict.status === "releasable";
      return verdict.status === "available";
    })
    .slice(0, clampSuggestionLimit(limit));

  const preferredFree = preferred ? hostsOf(preferred, "free") : [];
  const unavailableLastOctets = [];
  const releasableLastOctets = [];
  const reservedLastOctets = [];
  if (preferred) {
    for (let host = 1; host <= 254; host += 1) {
      const octets = [preferred.octets[0], preferred.octets[1], preferred.octets[2], host];
      if (isGatewayHost(host) || isReservedStaticIp(octets)) {
        reservedLastOctets.push(host);
        continue;
      }
      const key = ipv4Key(octets);
      if (blocked.has(key)) {
        unavailableLastOctets.push(host);
        continue;
      }
      if (reusable.has(key)) releasableLastOctets.push(host);
    }
  }

  const preferredExhausted = Boolean(preferred) && preferredFree.length === 0;
  const buildingExhausted = usablePrefixes.length > 0 && suggestions.length === 0;

  let message = null;
  if (!usablePrefixes.length) {
    message = "This building has no IP range set up.";
  } else if (buildingExhausted) {
    message = "Every address on this building is already taken.";
  } else if (suggestions[0].reusedFromCancelled) {
    message = `No new addresses are left. ${suggestions[0].ip} belonged to a cancelled customer and can be used again.`;
  } else if (preferred && suggestions[0].prefix !== preferred.text) {
    message = `This range is full. The next free address is ${suggestions[0].ip}.`;
  } else if (preferred) {
    message = `The next free address is ${suggestions[0].ip}.`;
  }

  return {
    suggestions,
    preferredPrefix: preferred ? preferred.text : null,
    preferredFreeCount: preferredFree.length,
    preferredExhausted,
    buildingExhausted,
    unavailableLastOctets,
    releasableLastOctets,
    reservedLastOctets,
    message,
  };
}

module.exports = {
  LEGACY_BUILDING_IP_RULES,
  RESERVED_STATIC_IPS,
  getBuildingIpRules,
  isValidLastOctet,
  buildIpAddress,
  validateIpForBuilding,
  normalizeIpPrefix,
  normalizeIpPrefixes,
  suggestNextIpAddresses,
  inspectIpAssignment,
  MIN_IP_SUGGESTIONS,
  MAX_IP_SUGGESTIONS,
};
