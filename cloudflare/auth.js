// Cryptographic Cloudflare Access JWT verifier for Workers/Pages Functions.
// Verifies Cf-Access-Jwt-Assertion (header) or CF_Authorization (cookie) against the team's
// RS256 JWKS endpoint, validates issuer, audience, expiry, and enforces ALLOWED_EMAILS.

const JWKS_TTL_MS = 10 * 60_000;
const jwksCache = new Map();

function base64UrlToBytes(input) {
  const normalized = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment(segment) {
  const bytes = base64UrlToBytes(segment);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function parseCsvSet(raw) {
  return new Set(
    String(raw || '')
      .split(/[,;]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function parseCsvList(raw) {
  return String(raw || '')
    .split(/[,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function extractAccessJwt(request) {
  const headerToken = request.headers.get('cf-access-jwt-assertion')?.trim();
  if (headerToken) return headerToken;
  const cookieHeader = request.headers.get('cookie') || '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (name === 'CF_Authorization') {
      const value = part.slice(idx + 1).trim();
      if (value) return decodeURIComponent(value);
    }
  }
  return '';
}

async function loadJwks(teamDomain, forceRefresh = false, fetchImpl = fetch) {
  const now = Date.now();
  const cached = jwksCache.get(teamDomain);
  if (!forceRefresh && cached && now - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }
  const resp = await fetchImpl(`https://${teamDomain}/cdn-cgi/access/certs`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`Could not fetch Cloudflare Access certs (${resp.status}).`);
  }
  const data = await resp.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  // Store only plain JSON JWK objects (never Promises/CryptoKeys) to stay safe across Worker requests.
  jwksCache.set(teamDomain, { keys, fetchedAt: now });
  return keys;
}

export function clearJwksCache() {
  jwksCache.clear();
}

async function verifyRs256Signature(tokenParts, jwk) {
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const signingInput = new TextEncoder().encode(`${tokenParts[0]}.${tokenParts[1]}`);
  const signature = base64UrlToBytes(tokenParts[2]);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signingInput);
}

/**
 * Verifies the incoming Cloudflare Access request and checks ALLOWED_EMAILS.
 * Returns either `{ ok: true, user }` or `{ ok: false, status, error, code? }`.
 */
export async function verifyAccessRequest(request, env, options = {}) {
  const allowedEmails = parseCsvSet(env?.ALLOWED_EMAILS);
  if (allowedEmails.size === 0) {
    return {
      ok: false,
      status: 503,
      code: 'OWNER_NOT_CONFIGURED',
      error: 'This Smart Paper server has no owner account configured. Set ALLOWED_EMAILS on the server.',
    };
  }

  const teamDomain = String(env?.CF_ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!teamDomain) {
    return {
      ok: false,
      status: 503,
      code: 'ACCESS_NOT_CONFIGURED',
      error: 'Cloudflare Access team domain is not configured.',
    };
  }

  const jwt = extractAccessJwt(request);
  if (!jwt) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Please sign in through Cloudflare Access.',
    };
  }

  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  let header;
  let payload;
  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
  } catch {
    return { ok: false, status: 401, error: 'Malformed authentication token.' };
  }

  if (header?.alg !== 'RS256') {
    return { ok: false, status: 401, error: 'Unsupported token signing algorithm.' };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, status: 401, error: 'Session expired. Please sign in again.' };
  }
  if (typeof payload?.nbf === 'number' && payload.nbf > nowSec + 60) {
    return { ok: false, status: 401, error: 'Authentication token is not active yet.' };
  }

  const expectedIss = `https://${teamDomain}`;
  if (payload?.iss !== expectedIss) {
    return { ok: false, status: 401, error: 'Authentication token issuer mismatch.' };
  }

  const expectedAuds = parseCsvList(env?.CF_ACCESS_AUD);
  if (expectedAuds.length > 0) {
    const tokenAuds = Array.isArray(payload?.aud)
      ? payload.aud.map(String)
      : payload?.aud
        ? [String(payload.aud)]
        : [];
    const audMatches = tokenAuds.some((aud) => expectedAuds.includes(aud));
    if (!audMatches) {
      return { ok: false, status: 401, error: 'Authentication token audience mismatch.' };
    }
  }

  const fetchImpl = options.fetchImpl || fetch;
  let keys;
  try {
    keys = await loadJwks(teamDomain, false, fetchImpl);
  } catch (err) {
    console.error('Failed to load Cloudflare Access JWKS:', err);
    return { ok: false, status: 503, error: 'Could not verify Cloudflare Access certificates.' };
  }

  let candidates = header.kid ? keys.filter((k) => k.kid === header.kid) : keys;
  if (candidates.length === 0) {
    try {
      keys = await loadJwks(teamDomain, true, fetchImpl);
      candidates = header.kid ? keys.filter((k) => k.kid === header.kid) : keys;
    } catch {
      return { ok: false, status: 401, error: 'Signing key not found.' };
    }
  }

  let verified = false;
  for (const jwk of candidates) {
    try {
      if (await verifyRs256Signature(parts, jwk)) {
        verified = true;
        break;
      }
    } catch {
      // try next key
    }
  }
  if (!verified) {
    return { ok: false, status: 401, error: 'Session signature invalid. Please sign in again.' };
  }

  const email = String(payload?.email || '').trim().toLowerCase();
  if (!email || !allowedEmails.has(email)) {
    return {
      ok: false,
      status: 403,
      code: 'OWNER_ONLY',
      error: 'This private Smart Paper instance is restricted to the owner account.',
    };
  }

  return {
    ok: true,
    user: {
      uid: email,
      email,
      displayName: email.split('@')[0],
      photoURL: null,
    },
  };
}
