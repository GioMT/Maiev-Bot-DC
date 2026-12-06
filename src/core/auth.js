import crypto from 'node:crypto';
import path from 'node:path';
import { ROOT_DIR } from './storage/config-store.js';

const COOKIE_NAME = 'maiev_session';
const SHORT_TTL_MS = 12 * 60 * 60 * 1000;      // 12 hours
const REMEMBER_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const RATE_WINDOW_MS = 15 * 60 * 1000;         // 15 minutes
const MAX_FAILED_ATTEMPTS = 5;

const failedAttemptsByIp = new Map();

function getAuthCredentials() {
  const username = String(process.env.WEBUI_USERNAME || 'admin').trim() || 'admin';
  const password = String(process.env.WEBUI_PASSWORD || '');
  const enabled = password.length > 0;
  return { enabled, username, password };
}

function getSessionSecret() {
  const explicit = String(process.env.WEBUI_SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const seed = `${process.env.WEBUI_PASSWORD || ''}:${process.env.DISCORD_TOKEN || 'maiev-local'}:maiev-session-v1`;
  return crypto.createHash('sha256').update(seed).digest('hex');
}

function safeEqualString(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signSessionToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8'));
    if (!payload || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return null;
    }
    const { username } = getAuthCredentials();
    if (!safeEqualString(payload.u || '', username)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip) {
  const now = Date.now();
  const rec = failedAttemptsByIp.get(ip);
  if (!rec) return { blocked: false };
  if (now - rec.windowStart > RATE_WINDOW_MS) {
    failedAttemptsByIp.delete(ip);
    return { blocked: false };
  }
  if (rec.count >= MAX_FAILED_ATTEMPTS) {
    const retryAfterSec = Math.ceil((RATE_WINDOW_MS - (now - rec.windowStart)) / 1000);
    return { blocked: true, retryAfterSec };
  }
  return { blocked: false };
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const rec = failedAttemptsByIp.get(ip);
  if (!rec || now - rec.windowStart > RATE_WINDOW_MS) {
    failedAttemptsByIp.set(ip, { count: 1, windowStart: now });
  } else {
    rec.count += 1;
  }
}

function clearFailedAttempts(ip) {
  failedAttemptsByIp.delete(ip);
}

function isHttpsRequest(req) {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function buildCookieHeader(value, { maxAgeSec, secure } = {}) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (typeof maxAgeSec === 'number') {
    parts.push(`Max-Age=${maxAgeSec}`);
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function isPublicAssetPath(reqPath) {
  if (reqPath === '/login' || reqPath === '/login.html') return true;
  if (reqPath === '/style.css' || reqPath === '/lucide.min.js' || reqPath === '/favicon.ico') return true;
  if (reqPath.startsWith('/emojis/') || reqPath.startsWith('/uploads/')) return true;
  return false;
}

export function mountWebAuth(app) {
  const { enabled } = getAuthCredentials();
  if (enabled) {
    console.log('🔒 [WebAuth] Login protection ENABLED (using WEBUI_USERNAME / WEBUI_PASSWORD).');
  } else {
    console.warn('⚠️ [WebAuth] WEBUI_PASSWORD is not set — WebUI login page is inactive until you add WEBUI_USERNAME & WEBUI_PASSWORD in .env / bot-hosting.net.');
  }

  // Dedicated login page route
  app.get('/login', (req, res) => {
    const creds = getAuthCredentials();
    if (!creds.enabled) {
      return res.redirect('/');
    }
    const cookies = parseCookies(req.headers.cookie);
    if (verifySessionToken(cookies[COOKIE_NAME])) {
      return res.redirect('/');
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(ROOT_DIR, 'public', 'login.html'));
  });

  // Auth status endpoint (safe public check)
  app.get('/api/auth/me', (req, res) => {
    const creds = getAuthCredentials();
    if (!creds.enabled) {
      return res.json({ authEnabled: false, authenticated: true, username: null });
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = verifySessionToken(cookies[COOKIE_NAME]);
    return res.json({
      authEnabled: true,
      authenticated: Boolean(session),
      username: session ? session.u : null
    });
  });

  // Login endpoint
  app.post('/api/auth/login', (req, res) => {
    const creds = getAuthCredentials();
    if (!creds.enabled) {
      return res.json({ success: true, authEnabled: false });
    }

    const ip = getClientIp(req);
    const rate = checkRateLimit(ip);
    if (rate.blocked) {
      const mins = Math.max(1, Math.ceil(rate.retryAfterSec / 60));
      return res.status(429).json({
        error: `Too many failed login attempts. Try again in ${mins} minute(s).`
      });
    }

    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const remember = Boolean(req.body?.remember);

    const userOk = safeEqualString(username.toLowerCase(), creds.username.toLowerCase());
    const passOk = safeEqualString(password, creds.password);

    if (!userOk || !passOk) {
      recordFailedAttempt(ip);
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    clearFailedAttempts(ip);
    const ttlMs = remember ? REMEMBER_TTL_MS : SHORT_TTL_MS;
    const token = signSessionToken({
      u: creds.username,
      iat: Date.now(),
      exp: Date.now() + ttlMs
    });

    res.setHeader(
      'Set-Cookie',
      buildCookieHeader(token, {
        maxAgeSec: Math.floor(ttlMs / 1000),
        secure: isHttpsRequest(req)
      })
    );

    return res.json({ success: true, username: creds.username });
  });

  // Logout endpoint
  app.post('/api/auth/logout', (req, res) => {
    res.setHeader(
      'Set-Cookie',
      buildCookieHeader('', {
        maxAgeSec: 0,
        secure: isHttpsRequest(req)
      })
    );
    return res.json({ success: true });
  });

  // Global Gatekeeper Middleware for all protected pages, JS modules, SSE, and API routes
  app.use((req, res, next) => {
    const creds = getAuthCredentials();
    if (!creds.enabled) return next();

    if (isPublicAssetPath(req.path)) return next();
    if (req.path.startsWith('/api/auth/')) return next();

    const cookies = parseCookies(req.headers.cookie);
    const session = verifySessionToken(cookies[COOKIE_NAME]);
    if (session) {
      req.authUser = session.u;
      return next();
    }

    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }

    return res.redirect('/login');
  });
}
