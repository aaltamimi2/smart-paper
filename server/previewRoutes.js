import crypto from 'node:crypto';

const TOKENS_COL = 'preview_tokens';
const PAPERS_COL = 'papers';
const ASSETS_COL = 'paper_assets';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,96}$/;

/**
 * Creates a Firestore-backed store adapter for server-owned preview tokens and
 * read-only paper/asset lookups via Firebase Admin SDK.
 */
export function createFirestorePreviewStore(adminDb) {
  return {
    async listTokensForOwner(ownerId) {
      const snap = await adminDb
        .collection(TOKENS_COL)
        .where('ownerId', '==', ownerId)
        .get();
      const items = [];
      snap.forEach((doc) => {
        const data = doc.data();
        if (data?.active !== false) {
          items.push({ token: doc.id, ...data });
        }
      });
      items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return items;
    },

    async getToken(token) {
      const snap = await adminDb.collection(TOKENS_COL).doc(token).get();
      if (!snap.exists) return null;
      const data = snap.data();
      if (!data || data.active === false) return null;
      return { token: snap.id, ...data };
    },

    async saveToken(record) {
      const { token, ...body } = record;
      await adminDb.collection(TOKENS_COL).doc(token).set(body);
    },

    async deleteToken(token) {
      await adminDb.collection(TOKENS_COL).doc(token).delete();
    },

    async listPapersForOwner(ownerId) {
      const snap = await adminDb
        .collection(PAPERS_COL)
        .where('ownerId', '==', ownerId)
        .get();
      const papers = [];
      snap.forEach((doc) => {
        papers.push({ ...doc.data(), id: doc.id });
      });
      papers.sort(
        (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
      );
      return papers;
    },

    async getPaper(paperId) {
      const snap = await adminDb.collection(PAPERS_COL).doc(paperId).get();
      if (!snap.exists) return null;
      return { ...snap.data(), id: snap.id };
    },

    async listAssetsForPaper(ownerId, paperId) {
      const snap = await adminDb
        .collection(ASSETS_COL)
        .where('ownerId', '==', ownerId)
        .where('paperId', '==', paperId)
        .get();
      const assets = {};
      snap.forEach((doc) => {
        const rec = doc.data();
        if (rec?.assetKey) {
          assets[rec.assetKey] = { ...rec, id: doc.id };
        }
      });
      return assets;
    },
  };
}

function getBaseOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:8080')
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function formatLinkResponse(req, record) {
  const origin = getBaseOrigin(req);
  const enc = encodeURIComponent(record.token);
  const url =
    record.scope === 'paper' && record.paperId
      ? `${origin}/?preview=${enc}#/paper/${encodeURIComponent(record.paperId)}`
      : `${origin}/?preview=${enc}#/`;
  const readUrl =
    record.scope === 'paper' && record.paperId
      ? `${origin}/?preview=${enc}#/paper/${encodeURIComponent(record.paperId)}/read`
      : url;
  const apiBase = `${origin}/preview-api/${enc}`;
  return {
    token: record.token,
    scope: record.scope,
    paperId: record.paperId || null,
    createdAt: record.createdAt,
    url,
    readUrl,
    apiBase,
    latestApiUrl: `${apiBase}/latest`,
    papersApiUrl: `${apiBase}/papers`,
  };
}

function sanitizePaperForPreview(paper) {
  // The owner's shelf, rating, dates and tags are personal, so a shared link leaves them out.
  const {
    ownerId: _omitOwner,
    shelf: _shelf,
    rating: _rating,
    startedOn: _startedOn,
    finishedOn: _finishedOn,
    tags: _tags,
    openedAt: _openedAt,
    ...rest
  } = paper;
  return { ...rest, ownerId: 'preview' };
}

function sanitizeAssetForPreview(asset) {
  const { ownerId: _omitOwner, ...rest } = asset;
  return { ...rest, ownerId: 'preview' };
}

function decodeDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], 'base64'),
  };
}

/**
 * Registers public read-only preview endpoints (`/preview-api/:token/...`).
 * Mounted BEFORE `/api` owner auth so headless browsers and coding agents can inspect
 * live uploads with a revocable 192-bit read-only token, without ever weakening `/api`.
 */
export function registerPublicPreviewRoutes(app, store, previewLimiter) {
  async function resolveToken(req, res, next) {
    const token = String(req.params.token || '').trim();
    if (!TOKEN_PATTERN.test(token)) {
      return res.status(404).json({ error: 'Preview link not found or revoked.' });
    }
    try {
      const record = await store.getToken(token);
      if (!record) {
        return res.status(404).json({ error: 'Preview link not found or revoked.' });
      }
      req.previewToken = record;
      return next();
    } catch (err) {
      console.error('Preview token lookup failed:', err);
      return res.status(500).json({ error: 'Could not verify preview link.' });
    }
  }

  // Strictly read-only: refuse non-GET methods on /preview-api
  app.use('/preview-api', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ error: 'Preview links are strictly read-only.' });
    }
    return next();
  });

  app.get('/preview-api/:token/papers', previewLimiter, resolveToken, async (req, res) => {
    try {
      const tok = req.previewToken;
      if (tok.scope === 'paper' && tok.paperId) {
        const paper = await store.getPaper(tok.paperId);
        if (!paper || paper.ownerId !== tok.ownerId) {
          return res.status(404).json({ error: 'Shared paper no longer exists.' });
        }
        return res.json({
          scope: 'paper',
          paperId: paper.id,
          papers: [sanitizePaperForPreview(paper)],
        });
      }
      const papers = await store.listPapersForOwner(tok.ownerId);
      return res.json({
        scope: 'library',
        paperId: null,
        papers: papers.map(sanitizePaperForPreview),
      });
    } catch (err) {
      console.error('Preview papers list failed:', err);
      return res.status(500).json({ error: 'Could not load preview papers.' });
    }
  });

  // Agent shortcut: inspect the single most recently uploaded/updated paper + its asset index
  app.get('/preview-api/:token/latest', previewLimiter, resolveToken, async (req, res) => {
    try {
      const tok = req.previewToken;
      let paper = null;
      if (tok.scope === 'paper' && tok.paperId) {
        const p = await store.getPaper(tok.paperId);
        if (p && p.ownerId === tok.ownerId) paper = p;
      } else {
        const papers = await store.listPapersForOwner(tok.ownerId);
        paper = papers[0] || null;
      }
      if (!paper) {
        return res.status(404).json({ error: 'No uploaded papers found yet.' });
      }
      const assets = await store.listAssetsForPaper(tok.ownerId, paper.id);
      const origin = getBaseOrigin(req);
      const enc = encodeURIComponent(tok.token);
      const assetUrls = {};
      for (const key of Object.keys(assets)) {
        assetUrls[key] = `${origin}/preview-api/${enc}/papers/${encodeURIComponent(
          paper.id
        )}/assets/${encodeURIComponent(key)}`;
      }
      return res.json({
        scope: tok.scope,
        liveUrl: `${origin}/?preview=${enc}#/paper/${encodeURIComponent(paper.id)}`,
        liveReadUrl: `${origin}/?preview=${enc}#/paper/${encodeURIComponent(paper.id)}/read`,
        paper: sanitizePaperForPreview(paper),
        assetKeys: Object.keys(assets),
        assetUrls,
      });
    } catch (err) {
      console.error('Preview latest failed:', err);
      return res.status(500).json({ error: 'Could not load latest paper.' });
    }
  });

  app.get('/preview-api/:token/papers/:paperId', previewLimiter, resolveToken, async (req, res) => {
    try {
      const tok = req.previewToken;
      const paperId = String(req.params.paperId || '');
      if (tok.scope === 'paper' && tok.paperId !== paperId) {
        return res.status(403).json({ error: 'This preview link is scoped to a different paper.' });
      }
      const paper = await store.getPaper(paperId);
      if (!paper || paper.ownerId !== tok.ownerId) {
        return res.status(404).json({ error: 'Paper not found.' });
      }
      return res.json({ paper: sanitizePaperForPreview(paper) });
    } catch (err) {
      console.error('Preview paper fetch failed:', err);
      return res.status(500).json({ error: 'Could not load paper.' });
    }
  });

  app.get(
    '/preview-api/:token/papers/:paperId/assets',
    previewLimiter,
    resolveToken,
    async (req, res) => {
      try {
        const tok = req.previewToken;
        const paperId = String(req.params.paperId || '');
        if (tok.scope === 'paper' && tok.paperId !== paperId) {
          return res
            .status(403)
            .json({ error: 'This preview link is scoped to a different paper.' });
        }
        const paper = await store.getPaper(paperId);
        if (!paper || paper.ownerId !== tok.ownerId) {
          return res.status(404).json({ error: 'Paper not found.' });
        }
        const rawAssets = await store.listAssetsForPaper(tok.ownerId, paperId);
        const assets = {};
        for (const [k, v] of Object.entries(rawAssets)) {
          assets[k] = sanitizeAssetForPreview(v);
        }
        return res.json({ assets });
      } catch (err) {
        console.error('Preview assets fetch failed:', err);
        return res.status(500).json({ error: 'Could not load paper assets.' });
      }
    }
  );

  // Raw image endpoint so CLI/vision agents can directly fetch a cropped figure or PDF page image
  app.get(
    '/preview-api/:token/papers/:paperId/assets/:assetKey',
    previewLimiter,
    resolveToken,
    async (req, res) => {
      try {
        const tok = req.previewToken;
        const paperId = String(req.params.paperId || '');
        const assetKey = String(req.params.assetKey || '');
        if (tok.scope === 'paper' && tok.paperId !== paperId) {
          return res
            .status(403)
            .json({ error: 'This preview link is scoped to a different paper.' });
        }
        const paper = await store.getPaper(paperId);
        if (!paper || paper.ownerId !== tok.ownerId) {
          return res.status(404).json({ error: 'Paper not found.' });
        }
        const rawAssets = await store.listAssetsForPaper(tok.ownerId, paperId);
        const asset = rawAssets[assetKey];
        if (!asset?.dataUrl) {
          return res.status(404).json({ error: 'Asset not found.' });
        }
        const decoded = decodeDataUrl(asset.dataUrl);
        if (!decoded) {
          return res.status(422).json({ error: 'Asset is not a decodable image.' });
        }
        res.setHeader('Content-Type', decoded.mimeType);
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.send(decoded.buffer);
      } catch (err) {
        console.error('Preview single asset fetch failed:', err);
        return res.status(500).json({ error: 'Could not load asset image.' });
      }
    }
  );
}

/**
 * Registers authenticated owner-only routes (`/api/preview-links`) to create, list,
 * rotate, and revoke read-only preview tokens. Mounted AFTER `app.use('/api', requireAuth)`.
 */
export function registerOwnerPreviewManagementRoutes(app, store, limiter) {
  app.get('/api/preview-links', limiter, async (req, res) => {
    try {
      const tokens = await store.listTokensForOwner(req.user.uid);
      return res.json({
        links: tokens.map((rec) => formatLinkResponse(req, rec)),
      });
    } catch (err) {
      console.error('List preview links failed:', err);
      return res.status(500).json({ error: 'Could not list preview links.' });
    }
  });

  app.post('/api/preview-links', limiter, async (req, res) => {
    try {
      const scope = req.body?.scope === 'paper' ? 'paper' : 'library';
      const paperId = scope === 'paper' ? String(req.body?.paperId || '').trim() : null;
      const rotate = Boolean(req.body?.rotate);

      if (scope === 'paper') {
        if (!paperId) {
          return res.status(400).json({ error: 'paperId is required for paper preview links.' });
        }
        const paper = await store.getPaper(paperId);
        if (!paper || paper.ownerId !== req.user.uid) {
          return res.status(404).json({ error: 'Paper not found in your library.' });
        }
      }

      const existing = await store.listTokensForOwner(req.user.uid);
      const matching = existing.filter(
        (t) => t.scope === scope && (scope === 'library' || t.paperId === paperId)
      );

      if (matching.length > 0 && !rotate) {
        return res.json({ link: formatLinkResponse(req, matching[0]) });
      }

      // Revoke old tokens of this same scope/paper when rotating
      if (rotate && matching.length > 0) {
        await Promise.all(matching.map((m) => store.deleteToken(m.token)));
      }

      const token = crypto.randomBytes(24).toString('base64url');
      const record = {
        token,
        scope,
        paperId,
        ownerId: req.user.uid,
        createdAt: Date.now(),
        active: true,
      };
      await store.saveToken(record);
      return res.status(201).json({ link: formatLinkResponse(req, record) });
    } catch (err) {
      console.error('Create preview link failed:', err);
      return res.status(500).json({ error: 'Could not create preview link.' });
    }
  });

  app.delete('/api/preview-links/:token', limiter, async (req, res) => {
    try {
      const token = String(req.params.token || '').trim();
      if (!TOKEN_PATTERN.test(token)) {
        return res.status(404).json({ error: 'Preview link not found.' });
      }
      const existing = await store.getToken(token);
      if (!existing || existing.ownerId !== req.user.uid) {
        return res.status(404).json({ error: 'Preview link not found.' });
      }
      await store.deleteToken(token);
      return res.json({ revoked: true });
    } catch (err) {
      console.error('Revoke preview link failed:', err);
      return res.status(500).json({ error: 'Could not revoke preview link.' });
    }
  });
}
