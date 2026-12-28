import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import cookieParser from 'cookie-parser';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import {
  MICROSOFT_SCOPES,
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createPkcePair,
  deleteDeviceFlow,
  deleteSession,
  getDeviceFlow,
  getMicrosoftAuthorizeUrl,
  getMicrosoftClientId,
  getMicrosoftClientSecret,
  getMicrosoftDeviceCodeUrl,
  getMicrosoftTokenUrl,
  getRedirectUri,
  isAllowedRequestOrigin,
  refreshSessionIfNeeded,
  renderOAuthCallbackHtml,
  saveDeviceFlow,
  saveSession,
  updateSessionUser,
} from './server/oauthHelpers.ts';
import {
  type DriveItemDTO,
  type RawGraphDriveItem,
  fetchDriveQuota,
  fetchUserProfile,
  getItemResourcePath,
  graphFetchJson,
  isSafeMicrosoftHttpsUrl,
  isValidGraphItemId,
  mapDriveItem,
  sortDriveItems,
} from './server/graphHelpers.ts';

const app = express();
// Trust Nginx reverse proxy TLS termination so Secure cookies work reliably.
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const ITEM_SELECT =
  'id,name,size,lastModifiedDateTime,createdDateTime,folder,file,image,video,audio,parentReference,webUrl,shared,remoteItem';

function sanitizeDownloadFilename(name: string): string {
  return name.replace(/[\r\n"\\]/g, '_').slice(0, 140) || 'archivo';
}

// ---------------------------------------------------------------------------
// 1. Public Auth Configuration & Session Status
// ---------------------------------------------------------------------------
app.get('/api/auth/config', (_req, res) => {
  const clientId = getMicrosoftClientId();
  res.json({
    configured: Boolean(clientId),
    hasClientSecret: Boolean(getMicrosoftClientSecret()),
    redirectUri: getRedirectUri('/auth/callback'),
    scopes: MICROSOFT_SCOPES,
  });
});

app.get('/api/auth/status', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = await refreshSessionIfNeeded(sid);
  if (!session) {
    res.json({ connected: false });
    return;
  }

  let user = session.user;
  if (!user && sid) {
    const profile = await fetchUserProfile(session.accessToken);
    if (profile) {
      user = profile;
      updateSessionUser(sid, profile);
    }
  }

  res.json({
    connected: true,
    user: user || null,
  });
});

// ---------------------------------------------------------------------------
// 2. Microsoft OAuth 2.0 Authorization Code + PKCE (Popup flow)
// ---------------------------------------------------------------------------
app.get('/api/auth/url', (_req, res) => {
  const clientId = getMicrosoftClientId();
  if (!clientId) {
    res.status(500).json({
      error: 'Falta configurar MICROSOFT_CLIENT_ID en Ajustes > Secretos.',
    });
    return;
  }

  const { codeVerifier, codeChallenge } = createPkcePair();
  const { state, nonce } = createOAuthState(codeVerifier);

  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: getRedirectUri('/auth/callback'),
    response_mode: 'query',
    scope: MICROSOFT_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  res.json({ url: `${getMicrosoftAuthorizeUrl()}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const errorDesc =
    typeof req.query['error_description'] === 'string' ? req.query['error_description'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, errorDesc || error || 'Autenticación cancelada'));
    return;
  }

  const consumed = consumeOAuthState(state, stateNonce);
  if (!consumed) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Estado de seguridad inválido o expirado.'));
    return;
  }

  const clientId = getMicrosoftClientId();
  if (!clientId) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'MICROSOFT_CLIENT_ID no está configurado.'));
    return;
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: getRedirectUri('/auth/callback'),
      code_verifier: consumed.codeVerifier,
      scope: MICROSOFT_SCOPES,
    });
    const clientSecret = getMicrosoftClientSecret();
    if (clientSecret) {
      body.set('client_secret', clientSecret);
    }

    const tokenResp = await fetch(getMicrosoftTokenUrl(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'No se pudo obtener el token');
    }

    const profile = await fetchUserProfile(tokenData.access_token);
    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSession(sessionId, {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresInSec: tokenData.expires_in,
      user: profile || undefined,
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Microsoft OAuth callback error:', err);
    // Avoid 502/503/504 so Nginx does not replace response with warmup page
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'No se pudo completar el intercambio de credenciales.'));
  }
});

// ---------------------------------------------------------------------------
// 3. Microsoft OAuth 2.0 Device Code Flow (Ideal for Android TV + QR code)
// ---------------------------------------------------------------------------
app.post('/api/auth/device/start', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Origen no autorizado.' });
    return;
  }

  const clientId = getMicrosoftClientId();
  if (!clientId) {
    res.status(500).json({
      error: 'Falta configurar MICROSOFT_CLIENT_ID en Ajustes > Secretos.',
    });
    return;
  }

  try {
    const resp = await fetch(getMicrosoftDeviceCodeUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        client_id: clientId,
        scope: MICROSOFT_SCOPES,
      }),
    });

    const data = (await resp.json()) as {
      user_code?: string;
      device_code?: string;
      verification_uri?: string;
      expires_in?: number;
      interval?: number;
      error?: string;
      error_description?: string;
    };

    if (!resp.ok || !data.device_code || !data.user_code || !data.verification_uri) {
      const rawError = data.error_description || data.error || '';
      const friendlyError = rawError.includes('AADSTS90002')
        ? 'Microsoft no encontró el inquilino configurado en MICROSOFT_TENANT_ID. Cambia MICROSOFT_TENANT_ID a "common" (o déjalo vacío) en Settings > Secrets.'
        : rawError ||
          'No se pudo iniciar el inicio de sesión por código. Verifica que los flujos de cliente público estén habilitados en Microsoft Entra ID.';
      res.status(400).json({ error: friendlyError });
      return;
    }

    const verificationUri = data.verification_uri.startsWith('https://')
      ? data.verification_uri
      : 'https://microsoft.com/devicelogin';

    const qrDataUrl = await QRCode.toDataURL(verificationUri, {
      width: 320,
      margin: 2,
      color: {
        dark: '#060A12',
        light: '#F8FAFC',
      },
    });

    const deviceFlowId = saveDeviceFlow(
      data.device_code,
      data.expires_in ?? 900,
      data.interval ?? 5,
    );

    res.json({
      deviceFlowId,
      userCode: data.user_code,
      verificationUri,
      expiresIn: data.expires_in ?? 900,
      interval: Math.max(data.interval ?? 5, 3),
      qrDataUrl,
    });
  } catch (err) {
    console.error('Device code start error:', err);
    res.status(500).json({ error: 'Error de conexión con Microsoft.' });
  }
});

app.post('/api/auth/device/poll', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Origen no autorizado.' });
    return;
  }

  const flowId = typeof req.body?.deviceFlowId === 'string' ? req.body.deviceFlowId : undefined;
  const flow = getDeviceFlow(flowId);
  if (!flow) {
    res.json({ status: 'expired' });
    return;
  }

  // Enforce gentle server-side pacing
  const now = Date.now();
  if (now - flow.lastPolledAt < flow.intervalMs - 500) {
    res.json({ status: 'pending' });
    return;
  }
  flow.lastPolledAt = now;

  const clientId = getMicrosoftClientId();
  if (!clientId) {
    deleteDeviceFlow(flowId);
    res.status(500).json({ error: 'MICROSOFT_CLIENT_ID no está configurado.' });
    return;
  }

  try {
    const resp = await fetch(getMicrosoftTokenUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId,
        device_code: flow.deviceCode,
      }),
    });

    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
    };

    if (resp.ok && data.access_token) {
      deleteDeviceFlow(flowId);
      const profile = await fetchUserProfile(data.access_token);
      const sessionId = crypto.randomBytes(32).toString('hex');
      saveSession(sessionId, {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresInSec: data.expires_in,
        user: profile || undefined,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.json({ status: 'authorized', user: profile || null });
      return;
    }

    if (data.error === 'authorization_pending') {
      res.json({ status: 'pending' });
      return;
    }
    if (data.error === 'slow_down') {
      flow.intervalMs += 2000;
      res.json({ status: 'slow_down', interval: Math.ceil(flow.intervalMs / 1000) });
      return;
    }
    if (data.error === 'authorization_declined') {
      deleteDeviceFlow(flowId);
      res.json({ status: 'declined' });
      return;
    }
    if (data.error === 'expired_token') {
      deleteDeviceFlow(flowId);
      res.json({ status: 'expired' });
      return;
    }

    deleteDeviceFlow(flowId);
    res.json({ status: 'error', error: data.error || 'Error al verificar autorización.' });
  } catch (err) {
    console.error('Device code poll error:', err);
    res.status(500).json({ status: 'pending' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Origen no autorizado.' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSession(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 4. Authenticated OneDrive Graph API Proxy Routes
// ---------------------------------------------------------------------------
async function requireSession(
  req: express.Request,
  res: express.Response,
): Promise<{ accessToken: string; sessionId: string } | null> {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = await refreshSessionIfNeeded(sid);
  if (!session || !sid) {
    res.status(401).json({ error: 'Sesión expirada. Inicia sesión nuevamente.' });
    return null;
  }
  return { accessToken: session.accessToken, sessionId: sid };
}

function normalizeItemsResponse(rawList: RawGraphDriveItem[] | undefined): DriveItemDTO[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map(mapDriveItem).filter((item): item is DriveItemDTO => item !== null);
}

app.get('/api/onedrive/summary', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  try {
    const [profile, quota, recentResp] = await Promise.all([
      fetchUserProfile(auth.accessToken),
      fetchDriveQuota(auth.accessToken),
      graphFetchJson<{ value?: RawGraphDriveItem[] }>(
        auth.accessToken,
        '/me/drive/recent?$top=16',
      ),
    ]);

    if (profile) {
      updateSessionUser(auth.sessionId, profile);
    }

    const recent = normalizeItemsResponse(recentResp.data?.value);
    res.json({ user: profile, quota, recent });
  } catch (err) {
    console.error('OneDrive summary error:', err);
    res.status(500).json({ error: 'No se pudo cargar el resumen de OneDrive.' });
  }
});

app.get('/api/onedrive/items', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  const folderId = typeof req.query['folderId'] === 'string' ? req.query['folderId'].trim() : '';
  const driveId = typeof req.query['driveId'] === 'string' ? req.query['driveId'].trim() : '';
  const sortBy = typeof req.query['sort'] === 'string' ? req.query['sort'] : 'name';
  const dir = typeof req.query['dir'] === 'string' ? req.query['dir'] : 'asc';

  if (folderId && !isValidGraphItemId(folderId)) {
    res.status(400).json({ error: 'Identificador de carpeta inválido.' });
    return;
  }

  try {
    const childrenPath = folderId
      ? `${getItemResourcePath(folderId, driveId || undefined)}/children?$top=200&$expand=thumbnails($select=medium,large)&$select=${ITEM_SELECT}`
      : `/me/drive/root/children?$top=200&$expand=thumbnails($select=medium,large)&$select=${ITEM_SELECT}`;

    const resp = await graphFetchJson<{ value?: RawGraphDriveItem[] }>(
      auth.accessToken,
      childrenPath,
    );

    if (!resp.ok) {
      res.status(resp.status === 401 ? 401 : 400).json({
        error: resp.error || 'No se pudieron leer los archivos de esta carpeta.',
      });
      return;
    }

    const items = sortDriveItems(normalizeItemsResponse(resp.data?.value), sortBy, dir);
    res.json({ items });
  } catch (err) {
    console.error('OneDrive items error:', err);
    res.status(500).json({ error: 'Error al consultar OneDrive.' });
  }
});

app.get('/api/onedrive/recent', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  try {
    const resp = await graphFetchJson<{ value?: RawGraphDriveItem[] }>(
      auth.accessToken,
      '/me/drive/recent?$top=40',
    );
    res.json({ items: normalizeItemsResponse(resp.data?.value) });
  } catch (err) {
    console.error('OneDrive recent error:', err);
    res.status(500).json({ error: 'No se pudieron cargar los archivos recientes.' });
  }
});

async function searchByCategories(
  accessToken: string,
  extensions: string[],
  categories: string[],
): Promise<DriveItemDTO[]> {
  // Fetch a mix of search results and recent items so both personal and work drives return rich lists
  const queries = extensions.slice(0, 4).map((ext) =>
    graphFetchJson<{ value?: RawGraphDriveItem[] }>(
      accessToken,
      `/me/drive/root/search(q='.${encodeURIComponent(ext)}')?$top=50&$select=${ITEM_SELECT}`,
    ),
  );

  const [recentResp, ...searchResps] = await Promise.all([
    graphFetchJson<{ value?: RawGraphDriveItem[] }>(accessToken, '/me/drive/recent?$top=50'),
    ...queries,
  ]);

  const seen = new Set<string>();
  const results: DriveItemDTO[] = [];

  for (const r of [recentResp, ...searchResps]) {
    if (!r.ok || !r.data?.value) continue;
    for (const item of normalizeItemsResponse(r.data.value)) {
      if (item.isFolder) continue;
      if (!categories.includes(item.category)) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      results.push(item);
    }
  }

  return sortDriveItems(results, 'date', 'desc');
}

app.get('/api/onedrive/photos', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  try {
    const specialResp = await graphFetchJson<{ value?: RawGraphDriveItem[] }>(
      auth.accessToken,
      `/me/drive/special/photos/children?$top=120&$expand=thumbnails($select=medium,large)&$select=${ITEM_SELECT}`,
    );

    let items: DriveItemDTO[] = [];
    if (specialResp.ok && specialResp.data?.value) {
      items = normalizeItemsResponse(specialResp.data.value).filter(
        (item) => !item.isFolder && item.category === 'image',
      );
    }

    if (items.length === 0) {
      items = await searchByCategories(auth.accessToken, ['jpg', 'jpeg', 'png', 'webp'], ['image']);
    } else {
      items = sortDriveItems(items, 'date', 'desc');
    }

    res.json({ items });
  } catch (err) {
    console.error('OneDrive photos error:', err);
    res.status(500).json({ error: 'No se pudieron cargar las fotos.' });
  }
});

app.get('/api/onedrive/videos', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  try {
    const items = await searchByCategories(
      auth.accessToken,
      ['mp4', 'mkv', 'mov', 'webm'],
      ['video'],
    );
    res.json({ items });
  } catch (err) {
    console.error('OneDrive videos error:', err);
    res.status(500).json({ error: 'No se pudieron cargar los videos.' });
  }
});

app.get('/api/onedrive/documents', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  try {
    const items = await searchByCategories(
      auth.accessToken,
      ['pdf', 'docx', 'xlsx', 'pptx'],
      ['pdf', 'document', 'spreadsheet', 'presentation', 'text'],
    );
    res.json({ items });
  } catch (err) {
    console.error('OneDrive documents error:', err);
    res.status(500).json({ error: 'No se pudieron cargar los documentos.' });
  }
});

app.get('/api/onedrive/shared', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  try {
    const resp = await graphFetchJson<{ value?: RawGraphDriveItem[] }>(
      auth.accessToken,
      '/me/drive/sharedWithMe?$top=100',
    );
    if (!resp.ok) {
      res.status(400).json({ error: resp.error || 'No se pudieron cargar los elementos compartidos.' });
      return;
    }
    res.json({ items: sortDriveItems(normalizeItemsResponse(resp.data?.value), 'date', 'desc') });
  } catch (err) {
    console.error('OneDrive shared error:', err);
    res.status(500).json({ error: 'Error al consultar elementos compartidos.' });
  }
});

app.get('/api/onedrive/search', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  const q = typeof req.query['q'] === 'string' ? req.query['q'].trim().slice(0, 100) : '';
  if (!q) {
    res.json({ items: [] });
    return;
  }

  try {
    const escaped = q.replace(/'/g, "''");
    const resp = await graphFetchJson<{ value?: RawGraphDriveItem[] }>(
      auth.accessToken,
      `/me/drive/root/search(q='${encodeURIComponent(escaped)}')?$top=80&$select=${ITEM_SELECT}`,
    );
    if (!resp.ok) {
      res.status(400).json({ error: resp.error || 'No se pudo completar la búsqueda.' });
      return;
    }
    res.json({ items: sortDriveItems(normalizeItemsResponse(resp.data?.value), 'name', 'asc') });
  } catch (err) {
    console.error('OneDrive search error:', err);
    res.status(500).json({ error: 'Error al buscar en OneDrive.' });
  }
});

// Proxies thumbnail images safely using Microsoft domain allowlist
app.get('/api/onedrive/thumbnail/:itemId', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  const itemId = req.params['itemId'] || '';
  const driveId = typeof req.query['driveId'] === 'string' ? req.query['driveId'] : undefined;
  const size = req.query['size'] === 'medium' ? 'medium' : 'large';

  if (!isValidGraphItemId(itemId)) {
    res.status(400).end();
    return;
  }

  try {
    const thumbMeta = await graphFetchJson<{ url?: string }>(
      auth.accessToken,
      `${getItemResourcePath(itemId, driveId)}/thumbnails/0/${size}`,
    );

    if (!thumbMeta.ok || !isSafeMicrosoftHttpsUrl(thumbMeta.data?.url)) {
      res.status(404).end();
      return;
    }

    const imgResp = await fetch(thumbMeta.data!.url!);
    if (!imgResp.ok || !imgResp.body) {
      res.status(404).end();
      return;
    }

    const contentType = imgResp.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
      res.status(404).end();
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    Readable.fromWeb(imgResp.body as unknown as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
  } catch {
    res.status(404).end();
  }
});

// Streams real file bytes with Range support for smooth TV video/audio seeking
app.get('/api/onedrive/content/:itemId', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  const itemId = req.params['itemId'] || '';
  const driveId = typeof req.query['driveId'] === 'string' ? req.query['driveId'] : undefined;
  const download = req.query['download'] === '1';

  if (!isValidGraphItemId(itemId)) {
    res.status(400).json({ error: 'Identificador inválido.' });
    return;
  }

  try {
    const metaResp = await graphFetchJson<RawGraphDriveItem>(
      auth.accessToken,
      `${getItemResourcePath(itemId, driveId)}?$select=id,name,size,file,@microsoft.graph.downloadUrl`,
    );

    if (!metaResp.ok || !metaResp.data) {
      res.status(metaResp.status === 404 ? 404 : 400).json({ error: 'Archivo no encontrado.' });
      return;
    }

    const downloadUrl = metaResp.data['@microsoft.graph.downloadUrl'];
    const fileName = sanitizeDownloadFilename(metaResp.data.name || 'archivo');
    const fallbackMime = metaResp.data.file?.mimeType || 'application/octet-stream';

    if (!isSafeMicrosoftHttpsUrl(downloadUrl)) {
      res.status(400).json({ error: 'URL de descarga no disponible.' });
      return;
    }

    const headers: Record<string, string> = {};
    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && /^bytes=\d*-\d*$/.test(rangeHeader)) {
      headers['Range'] = rangeHeader;
    }

    const fileResp = await fetch(downloadUrl!, { headers });
    if (!fileResp.ok && fileResp.status !== 206) {
      res.status(fileResp.status).end();
      return;
    }

    const upstreamType = fileResp.headers.get('content-type') || fallbackMime;
    const isSafeInline =
      upstreamType.startsWith('image/') ||
      upstreamType.startsWith('video/') ||
      upstreamType.startsWith('audio/') ||
      upstreamType === 'application/pdf';

    res.status(fileResp.status);
    res.setHeader('Content-Type', isSafeInline ? upstreamType : 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${download || !isSafeInline ? 'attachment' : 'inline'}; filename="${fileName}"`,
    );

    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const val = fileResp.headers.get(h);
      if (val) res.setHeader(h, val);
    }

    if (!fileResp.body) {
      res.end();
      return;
    }

    Readable.fromWeb(fileResp.body as unknown as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
  } catch (err) {
    console.error('OneDrive content proxy error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'No se pudo reproducir el archivo.' });
    }
  }
});

// Reads small UTF-8 text/code/markdown files safely for TV reader view
app.get('/api/onedrive/text/:itemId', async (req, res) => {
  const auth = await requireSession(req, res);
  if (!auth) return;

  const itemId = req.params['itemId'] || '';
  const driveId = typeof req.query['driveId'] === 'string' ? req.query['driveId'] : undefined;

  if (!isValidGraphItemId(itemId)) {
    res.status(400).json({ error: 'Identificador inválido.' });
    return;
  }

  try {
    const metaResp = await graphFetchJson<RawGraphDriveItem>(
      auth.accessToken,
      `${getItemResourcePath(itemId, driveId)}?$select=id,name,size,file,@microsoft.graph.downloadUrl`,
    );
    const downloadUrl = metaResp.data?.['@microsoft.graph.downloadUrl'];
    if (!metaResp.ok || !isSafeMicrosoftHttpsUrl(downloadUrl)) {
      res.status(404).json({ error: 'No se pudo acceder al archivo.' });
      return;
    }

    const maxBytes = 1024 * 1024;
    const size = metaResp.data?.size ?? 0;
    const fileResp = await fetch(downloadUrl!, {
      headers: size > maxBytes ? { Range: `bytes=0-${maxBytes - 1}` } : {},
    });

    if (!fileResp.ok && fileResp.status !== 206) {
      res.status(400).json({ error: 'No se pudo leer el contenido.' });
      return;
    }

    const buffer = Buffer.from(await fileResp.arrayBuffer());
    const sliced = buffer.subarray(0, maxBytes);
    res.json({
      content: sliced.toString('utf8'),
      truncated: size > maxBytes || buffer.length > maxBytes,
      mimeType: metaResp.data?.file?.mimeType || 'text/plain',
    });
  } catch (err) {
    console.error('OneDrive text preview error:', err);
    res.status(500).json({ error: 'No se pudo cargar la vista previa de texto.' });
  }
});

// Requests Microsoft Graph preview URL for Office documents
app.post('/api/onedrive/preview-url/:itemId', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Origen no autorizado.' });
    return;
  }

  const auth = await requireSession(req, res);
  if (!auth) return;

  const itemId = req.params['itemId'] || '';
  const driveId = typeof req.body?.driveId === 'string' ? req.body.driveId : undefined;

  if (!isValidGraphItemId(itemId)) {
    res.status(400).json({ error: 'Identificador inválido.' });
    return;
  }

  try {
    const resp = await graphFetchJson<{ getUrl?: string }>(
      auth.accessToken,
      `${getItemResourcePath(itemId, driveId)}/preview`,
      { method: 'POST', body: {} },
    );

    if (!resp.ok || !isSafeMicrosoftHttpsUrl(resp.data?.getUrl)) {
      res.status(400).json({ error: 'Vista previa embebida no disponible para este archivo.' });
      return;
    }

    res.json({ previewUrl: resp.data!.getUrl! });
  } catch (err) {
    console.error('OneDrive preview URL error:', err);
    res.status(500).json({ error: 'No se pudo generar la vista previa.' });
  }
});

// ---------------------------------------------------------------------------
// 5. Vite Middleware (dev) or Static Dist Serving (production)
// ---------------------------------------------------------------------------
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`NubeTV server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
