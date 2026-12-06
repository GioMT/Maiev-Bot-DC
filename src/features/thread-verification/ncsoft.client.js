/**
 * Official NCSoft AION 2 API Client
 * - Style Shop preset detail (aion2-shop.plaync.com) for 1-time code ownership proof
 * - Character Profile (aion2.plaync.com/api/character/info) for live CP, Server, Faction, Class & Legion
 * - Surge-safe concurrency queue (max 2 in-flight, 400ms spacing, 10s timeout, 60s cache)
 */

const ALLOWED_STYLESHOP_HOSTS = new Set(['aion2.plaync.com']);
const HEX_24_RE = /^[a-f0-9]{24}$/i;
const REGION_RE = /^[a-z]{2,4}$/i;
const REQUEST_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 60 * 1000;
const MAX_CONCURRENT = 2;
const QUEUE_SPACING_MS = 400;

export const CLASS_SHORT_CODES = {
  gladiator: 'GLD',
  templar: 'TMP',
  assassin: 'ASN',
  ranger: 'RNG',
  sorcerer: 'SRC',
  spiritmaster: 'SM',
  cleric: 'CLR',
  chanter: 'CHN',
  elementalist: 'ELM',
  bard: 'BRD',
  painter: 'PNT',
  gunner: 'GNR',
  aethertech: 'AT',
  executor: 'EXE'
};

// Lightweight in-memory TTL cache + concurrency-limited queue
const responseCache = new Map();
const taskQueue = [];
let activeCount = 0;
let lastDispatchAt = 0;

function getCached(key) {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value, ttlMs = CACHE_TTL_MS) {
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (responseCache.size > 500) {
    const firstKey = responseCache.keys().next().value;
    responseCache.delete(firstKey);
  }
}

export function getNcsoftQueueLength() {
  return taskQueue.length;
}

function enqueueRequest(fn) {
  return new Promise((resolve, reject) => {
    taskQueue.push({ fn, resolve, reject });
    drainQueue();
  });
}

function drainQueue() {
  if (activeCount >= MAX_CONCURRENT || taskQueue.length === 0) return;

  const waitMs = Math.max(0, QUEUE_SPACING_MS - (Date.now() - lastDispatchAt));
  if (waitMs > 0) {
    setTimeout(drainQueue, waitMs);
    return;
  }

  const job = taskQueue.shift();
  if (!job) return;
  activeCount++;
  lastDispatchAt = Date.now();

  Promise.resolve()
    .then(() => job.fn())
    .then(job.resolve, job.reject)
    .finally(() => {
      activeCount--;
      if (taskQueue.length > 0) {
        setTimeout(drainQueue, QUEUE_SPACING_MS);
      }
    });
}

async function fetchJsonWithRetry(url, headers = {}, retries = 1) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MaievBot/2.0)',
          'Accept': 'application/json',
          ...headers
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });

      if (res.status === 429 && attempt < retries) {
        await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }

      if (!res.ok) {
        const err = new Error(`NCSoft returned HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }

      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries && (err.name === 'TimeoutError' || err.status === 429 || err.status >= 500)) {
        await new Promise(r => setTimeout(r, 900 * (attempt + 1)));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

/**
 * Strictly parses an official AION 2 Style Shop URL from user text.
 * Rejects spoofed domains, shorteners, and tampered IDs.
 * Example: https://aion2.plaync.com/en-us/styleshop/all?viewType=detail&view=6ae6280d49d41d00dc12536f&viewRegion=as
 */
export function parseStyleShopUrl(rawText) {
  const text = String(rawText || '');
  const urlMatches = text.match(/https?:\/\/[^\s<>()]+/gi) || [];
  if (urlMatches.length === 0) {
    return { foundUrl: false, valid: false, error: null };
  }

  let sawOfficialHost = false;
  for (const rawUrl of urlMatches) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }

    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_STYLESHOP_HOSTS.has(host)) continue;
    sawOfficialHost = true;

    const viewId = (parsed.searchParams.get('view') || parsed.searchParams.get('articleId') || '').trim();
    const viewRegion = (parsed.searchParams.get('viewRegion') || parsed.searchParams.get('regionCode') || '').trim().toLowerCase();

    if (!HEX_24_RE.test(viewId)) {
      return {
        foundUrl: true,
        valid: false,
        error: 'The Style Shop link is missing a valid preset ID (`view=...`). Open your uploaded style on `aion2.plaync.com/en-us/styleshop/mine`, click on your registered style so its detail popup opens, then copy the full URL.'
      };
    }

    return {
      foundUrl: true,
      valid: true,
      url: rawUrl,
      viewId,
      viewRegion: REGION_RE.test(viewRegion) ? viewRegion : ''
    };
  }

  return {
    foundUrl: true,
    valid: false,
    error: sawOfficialHost
      ? 'Invalid AION 2 Style Shop link format. Please click on your registered style first before copying the link.'
      : 'Only official `https://aion2.plaync.com/...` Style Shop links are accepted.'
  };
}

/**
 * Fetches an AION 2 Style Shop preset directly from NCSoft's official API.
 */
export async function fetchStyleShopPreset(viewId, regionCode = 'as', { bypassCache = false } = {}) {
  const cleanId = String(viewId || '').trim();
  const cleanRegion = String(regionCode || 'as').trim().toLowerCase();
  if (!HEX_24_RE.test(cleanId)) {
    throw new Error('Invalid Style Shop preset ID.');
  }

  const cacheKey = `styleshop:${cleanRegion}:${cleanId}`;
  if (!bypassCache) {
    const hit = getCached(cacheKey);
    if (hit) return hit;
  }

  const url = `https://aion2-shop.plaync.com/styleshop/board/aion2_global/article/${cleanId}?regionCode=${encodeURIComponent(cleanRegion)}&locale=en-us`;

  const data = await enqueueRequest(() =>
    fetchJsonWithRetry(url, {
      Origin: 'https://aion2.plaync.com',
      Referer: 'https://aion2.plaync.com/'
    })
  );

  const article = data?.article;
  const meta = article?.contentMeta;
  const gameUser = meta?.writer?.gameUser;

  if (!article || !meta || !gameUser) {
    throw new Error('Could not read character info from that Style Shop post. Make sure the post is published and **Customization Info** was enabled in Snapshot Mode.');
  }

  const rawCharId = String(gameUser.gameCharacterId || '').trim();
  let decodedCharId = rawCharId;
  try {
    decodedCharId = decodeURIComponent(rawCharId);
  } catch (_) {}

  const result = {
    viewId: cleanId,
    region: String(article.region_code || cleanRegion).toLowerCase(),
    title: String(article.title || meta.title || '').trim(),
    summary: String(meta.summary || '').trim(),
    characterId: decodedCharId,
    serverId: String(gameUser.gameServerId || '').trim(),
    characterName: String(gameUser.gameCharacterName || '').trim(),
    postedAt: meta.timestamps?.postedAt || null
  };

  setCached(cacheKey, result, 30 * 1000);
  return result;
}

/**
 * Fetches live Character Info (IGN, Server, Faction, Class, Level, Combat Power, Legion)
 * directly from NCSoft's official AION 2 API.
 */
export async function fetchCharacterProfile(serverId, characterId, regionCode = 'as', { bypassCache = false } = {}) {
  const cleanServerId = String(serverId || '').trim();
  const cleanCharId = String(characterId || '').trim();
  const cleanRegion = String(regionCode || 'as').trim().toLowerCase();

  if (!cleanServerId || !cleanCharId) {
    throw new Error('Missing NCSoft serverId or characterId.');
  }

  const cacheKey = `char:${cleanRegion}:${cleanServerId}:${cleanCharId}`;
  if (!bypassCache) {
    const hit = getCached(cacheKey);
    if (hit) return hit;
  }

  const url = `https://aion2.plaync.com/api/character/info?region=${encodeURIComponent(cleanRegion)}&lang=en-US&characterId=${encodeURIComponent(cleanCharId)}&serverId=${encodeURIComponent(cleanServerId)}`;

  const data = await enqueueRequest(() =>
    fetchJsonWithRetry(url, {
      Referer: 'https://aion2.plaync.com/en-us/characters/index'
    })
  );

  const p = data?.profile;
  if (!p || !p.characterName) {
    const err = new Error('NCSoft returned an empty character profile. The character may be set to Private.');
    err.code = 'PROFILE_PRIVATE_OR_MISSING';
    throw err;
  }

  const result = {
    characterId: String(p.characterId || cleanCharId),
    serverId: String(p.serverId || cleanServerId),
    region: cleanRegion,
    characterName: String(p.characterName || '').trim(),
    serverName: String(p.serverName || '').trim(),
    raceId: Number(p.raceId || 0),
    raceName: String(p.raceName || '').trim(),
    className: String(p.className || '').trim(),
    level: Number(p.characterLevel || 0),
    combatPower: Number(p.combatPower || 0),
    // NCSoft's API field for Legion is named "regionName" (Korean romanization of 레기온)
    legionName: String(p.regionName || '').trim(),
    profileImage: String(p.profileImage || '').trim(),
    titleName: String(p.titleName || '').trim()
  };

  setCached(cacheKey, result);
  return result;
}

/**
 * Optional best-effort character lookup by IGN + Server for Commander /override-verify
 * when a member hasn't submitted a Style Shop link yet.
 */
export async function searchCharacterByIgn(ign, { serverId = '', serverName = 'Fregion', regionCode = 'as' } = {}) {
  const cleanIgn = String(ign || '').trim();
  if (!cleanIgn) return null;

  const candidates = [
    `https://api-search.plaync.com/aion2global/search/v1/character?keyword=${encodeURIComponent(cleanIgn)}&region=${encodeURIComponent(regionCode)}&page=1&size=20`,
    `https://aion2.plaync.com/api/character/search?region=${encodeURIComponent(regionCode)}&lang=en-US&keyword=${encodeURIComponent(cleanIgn)}&page=1&size=20`
  ];

  for (const url of candidates) {
    try {
      const data = await enqueueRequest(() =>
        fetchJsonWithRetry(url, { Referer: 'https://aion2.plaync.com/en-us/characters/index' }, 0)
      );
      const list = data?.list || data?.items || data?.contents || data?.data?.list || [];
      if (!Array.isArray(list) || list.length === 0) continue;

      const match = list.find(item => {
        const name = String(item.characterName || item.name || '').replace(/<[^>]+>/g, '').trim().toLowerCase();
        if (name !== cleanIgn.toLowerCase()) return false;
        if (serverId && String(item.serverId || '') === String(serverId)) return true;
        if (serverName && String(item.serverName || '').toLowerCase() === serverName.toLowerCase()) return true;
        return !serverId && !serverName;
      });

      if (match?.characterId && match?.serverId) {
        let charId = String(match.characterId);
        try { charId = decodeURIComponent(charId); } catch (_) {}
        return await fetchCharacterProfile(match.serverId, charId, regionCode);
      }
    } catch (_) {
      // Try next candidate silently
    }
  }
  return null;
}

/**
 * Formats Combat Power into rounded kilo notation (e.g. 199486 -> "200k")
 * or 1-decimal kilo notation (e.g. 199486 -> "199.5k").
 */
export function formatCombatPowerKilo(cp, decimals = 0) {
  const n = Math.max(0, Number(cp) || 0);
  if (n < 1000) return String(n);
  const k = n / 1000;
  if (decimals <= 0) return `${Math.round(k)}k`;
  return `${k.toFixed(decimals).replace(/\.0$/, '')}k`;
}

export function getClassShortCode(className) {
  const key = String(className || '').trim().toLowerCase();
  return CLASS_SHORT_CODES[key] || String(className || '').slice(0, 3).toUpperCase();
}

/**
 * Formats a Discord server nickname using WebUI templates with smart 32-char truncation.
 * Supported placeholders:
 *   {ign}, {user}, {legion}, {cp}, {cp_k}, {cp_k1}, {class}, {class_short}, {level}
 */
export function formatMemberNickname(profile, {
  withLegionTemplate = '{ign} [{legion}]',
  noLegionTemplate = '{ign}'
} = {}) {
  const ign = String(profile?.characterName || profile?.ign || '').trim();
  const legion = String(profile?.legionName || profile?.legion || '').trim();
  const cpNum = Number(profile?.combatPower || 0);
  const className = String(profile?.className || '').trim();
  const level = Number(profile?.level || 0);

  const hasLegion = legion.length > 0;
  const tpl = (hasLegion ? withLegionTemplate : noLegionTemplate) || (hasLegion ? '{ign} [{legion}]' : '{ign}');

  const applyVars = (legionVal) => tpl
    .replace(/\{ign\}/gi, ign)
    .replace(/\{user\}/gi, ign)
    .replace(/\{legion\}/gi, legionVal)
    .replace(/\{cp_k1\}/gi, formatCombatPowerKilo(cpNum, 1))
    .replace(/\{cp_k\}/gi, formatCombatPowerKilo(cpNum, 0))
    .replace(/\{cp\}/gi, cpNum.toLocaleString('en-US'))
    .replace(/\{class_short\}/gi, getClassShortCode(className))
    .replace(/\{class\}/gi, className)
    .replace(/\{level\}/gi, level > 0 ? String(level) : '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  let formatted = applyVars(legion);
  if (formatted.length <= 32) return formatted;

  // Smart truncation: shrink {legion} first so {ign} and {cp_k} stay intact
  if (hasLegion && /\{legion\}/i.test(tpl)) {
    const withoutLegionLen = applyVars('').length;
    const maxLegionChars = 32 - withoutLegionLen;
    if (maxLegionChars >= 3) {
      const trimmedLegion = `${legion.slice(0, maxLegionChars - 1)}…`;
      formatted = applyVars(trimmedLegion);
      if (formatted.length <= 32) return formatted;
    }
  }

  return formatted.slice(0, 32).trim();
}
