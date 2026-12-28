import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const DEVICE_FLOW_TTL_MS = 15 * 60 * 1000;
const MAX_DEVICE_FLOWS = 500;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

export const MICROSOFT_SCOPES = 'openid profile email offline_access User.Read Files.Read Files.Read.All';

export interface MicrosoftUserProfile {
  id: string;
  displayName: string;
  email: string;
}

export interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface PendingDeviceFlowEntry {
  deviceCode: string;
  intervalMs: number;
  lastPolledAt: number;
  expiresAt: number;
}

export interface SessionEntry {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt: number;
  sessionExpiresAt: number;
  user?: MicrosoftUserProfile;
}

const globalStore = globalThis as typeof globalThis & {
  __msOAuthPendingStates?: Map<string, PendingStateEntry>;
  __msOAuthDeviceFlows?: Map<string, PendingDeviceFlowEntry>;
  __msOAuthSessions?: Map<string, SessionEntry>;
};

const pendingStates = (globalStore.__msOAuthPendingStates ??= new Map());
const pendingDeviceFlows = (globalStore.__msOAuthDeviceFlows ??= new Map());
const sessions = (globalStore.__msOAuthSessions ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getTenantId(): string {
  const raw = (process.env['MICROSOFT_TENANT_ID'] || '').trim();
  const clientId = getMicrosoftClientId();
  if (!raw || raw === clientId) return 'common';
  return /^[a-zA-Z0-9.-]{1,128}$/.test(raw) ? raw : 'common';
}

export function getMicrosoftClientId(): string {
  return (process.env['MICROSOFT_CLIENT_ID'] || '').trim();
}

export function getMicrosoftClientSecret(): string {
  return (process.env['MICROSOFT_CLIENT_SECRET'] || '').trim();
}

export function getMicrosoftAuthorizeUrl(): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(getTenantId())}/oauth2/v2.0/authorize`;
}

export function getMicrosoftTokenUrl(): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(getTenantId())}/oauth2/v2.0/token`;
}

export function getMicrosoftDeviceCodeUrl(): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(getTenantId())}/oauth2/v2.0/devicecode`;
}

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(crypto.randomBytes(48));
  const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier, 'ascii').digest());
  return { codeVerifier, codeChallenge };
}

function pruneMap<T extends { expiresAt: number }>(map: Map<string, T>, maxEntries: number): void {
  const now = Date.now();
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) map.delete(key);
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    map.delete(oldestKey);
  }
}

export function createOAuthState(codeVerifier: string): { state: string; nonce: string } {
  pruneMap(pendingStates, MAX_PENDING_STATES);
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: Date.now() + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { codeVerifier: string } | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;

  return { codeVerifier: entry.codeVerifier };
}

export function saveDeviceFlow(deviceCode: string, expiresInSec: number, intervalSec: number): string {
  pruneMap(pendingDeviceFlows, MAX_DEVICE_FLOWS);
  const flowId = crypto.randomBytes(24).toString('hex');
  const ttlMs = Math.min(Math.max(expiresInSec, 60) * 1000, DEVICE_FLOW_TTL_MS);
  pendingDeviceFlows.set(flowId, {
    deviceCode,
    intervalMs: Math.max(intervalSec, 3) * 1000,
    lastPolledAt: 0,
    expiresAt: Date.now() + ttlMs,
  });
  return flowId;
}

export function getDeviceFlow(flowId: string | undefined): PendingDeviceFlowEntry | null {
  if (!flowId || !/^[a-f0-9]{48}$/.test(flowId)) return null;
  const entry = pendingDeviceFlows.get(flowId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    pendingDeviceFlows.delete(flowId);
    return null;
  }
  return entry;
}

export function deleteDeviceFlow(flowId: string | undefined): void {
  if (flowId) pendingDeviceFlows.delete(flowId);
}

export function saveSession(
  sessionId: string,
  tokens: {
    accessToken: string;
    refreshToken?: string;
    expiresInSec?: number;
    user?: MicrosoftUserProfile;
  },
): SessionEntry {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.sessionExpiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const expiresInMs = Math.max(tokens.expiresInSec ?? 3600, 60) * 1000;
  const entry: SessionEntry = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    tokenExpiresAt: now + expiresInMs,
    sessionExpiresAt: now + SESSION_TTL_MS,
    user: tokens.user,
  };
  sessions.set(sessionId, entry);
  return entry;
}

export function getSession(sessionId: string | undefined): SessionEntry | null {
  if (!sessionId || !/^[a-f0-9]{64}$/.test(sessionId)) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.sessionExpiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function updateSessionUser(sessionId: string, user: MicrosoftUserProfile): void {
  const entry = sessions.get(sessionId);
  if (entry) entry.user = user;
}

export function deleteSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export async function refreshSessionIfNeeded(sessionId: string | undefined): Promise<SessionEntry | null> {
  const session = getSession(sessionId);
  if (!session) return null;

  // Refresh 2 minutes before expiry if we have a refresh token
  if (session.tokenExpiresAt - Date.now() > 120_000) {
    return session;
  }

  if (!session.refreshToken) {
    return session.tokenExpiresAt > Date.now() ? session : null;
  }

  const clientId = getMicrosoftClientId();
  if (!clientId) return null;

  try {
    const params = new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
      scope: MICROSOFT_SCOPES,
    });
    const clientSecret = getMicrosoftClientSecret();
    if (clientSecret) {
      params.set('client_secret', clientSecret);
    }

    const resp = await fetch(getMicrosoftTokenUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: params,
    });

    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };

    if (!resp.ok || !data.access_token) {
      if (session.tokenExpiresAt > Date.now()) return session;
      deleteSession(sessionId);
      return null;
    }

    session.accessToken = data.access_token;
    if (data.refresh_token) {
      session.refreshToken = data.refresh_token;
    }
    session.tokenExpiresAt = Date.now() + Math.max(data.expires_in ?? 3600, 60) * 1000;
    return session;
  } catch (err) {
    console.error('Microsoft token refresh failed:', err);
    return session.tokenExpiresAt > Date.now() ? session : null;
  }
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'No se pudo completar el inicio de sesión.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = success ? 'Sesión iniciada' : 'Error de autenticación';
  const statusText = success
    ? 'Tu cuenta de OneDrive se conectó correctamente. Esta ventana se cerrará automáticamente.'
    : 'No se pudo conectar tu cuenta. Puedes cerrar esta ventana e intentarlo de nuevo.';

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${titleText} — NubeTV</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: #060a12;
        color: #f1f5f9;
        font-family: system-ui, -apple-system, sans-serif;
        text-align: center;
        padding: 24px;
      }
      .card {
        max-width: 420px;
        border: 1px solid rgba(148, 163, 184, 0.16);
        background: #0f172a;
        border-radius: 16px;
        padding: 28px;
      }
      h1 { font-size: 20px; margin: 0 0 10px; }
      p { font-size: 14px; color: #94a3b8; line-height: 1.5; margin: 0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${titleText}</h1>
      <p>${statusText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}
