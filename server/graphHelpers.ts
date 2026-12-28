import type { MicrosoftUserProfile } from './oauthHelpers.ts';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

const ALLOWED_DOWNLOAD_HOST_SUFFIXES = [
  '.sharepoint.com',
  '.onedrive.com',
  '.1drv.com',
  '.1drv.ms',
  '.live.com',
  '.livefilestore.com',
  '.microsoft.com',
  '.office.net',
  '.windows.net',
  '.msecnd.net',
  '.svc.ms',
  '.files.1drv.com',
];

export type MediaCategory =
  | 'folder'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'text'
  | 'archive'
  | 'other';

export interface DriveItemDTO {
  id: string;
  name: string;
  size: number;
  lastModifiedDateTime: string;
  createdDateTime?: string;
  isFolder: boolean;
  childCount?: number;
  mimeType?: string;
  extension: string;
  category: MediaCategory;
  parentId?: string;
  parentPath?: string;
  webUrl?: string;
  hasThumbnail: boolean;
  width?: number;
  height?: number;
  durationMs?: number;
  isShared?: boolean;
  driveId?: string;
}

export interface DriveQuotaDTO {
  total: number;
  used: number;
  remaining: number;
  state: string;
  driveType: string;
}

interface RawGraphDriveItem {
  id?: string;
  name?: string;
  size?: number;
  lastModifiedDateTime?: string;
  createdDateTime?: string;
  folder?: { childCount?: number };
  file?: { mimeType?: string };
  image?: { width?: number; height?: number };
  video?: { width?: number; height?: number; duration?: number };
  audio?: { duration?: number };
  parentReference?: { id?: string; path?: string; driveId?: string };
  webUrl?: string;
  thumbnails?: Array<{ large?: { url?: string }; medium?: { url?: string }; small?: { url?: string } }>;
  shared?: unknown;
  remoteItem?: {
    id?: string;
    name?: string;
    size?: number;
    folder?: { childCount?: number };
    file?: { mimeType?: string };
    parentReference?: { driveId?: string; id?: string; path?: string };
    webUrl?: string;
  };
  '@microsoft.graph.downloadUrl'?: string;
}

export function isValidGraphItemId(itemId: string): boolean {
  return /^[a-zA-Z0-9!_.\-]{1,160}$/.test(itemId);
}

export function isSafeMicrosoftHttpsUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_DOWNLOAD_HOST_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function getExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function classifyCategory(isFolder: boolean, name: string, mimeType?: string): MediaCategory {
  if (isFolder) return 'folder';
  const ext = getExtension(name);
  const mime = (mimeType || '').toLowerCase();

  if (
    mime.startsWith('image/') ||
    ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif', 'tiff'].includes(ext)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('video/') ||
    ['mp4', 'mkv', 'webm', 'mov', 'm4v', 'avi', 'wmv', 'ogv', '3gp'].includes(ext)
  ) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'wma', 'opus'].includes(ext)) {
    return 'audio';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext) || mime.includes('wordprocessingml')) {
    return 'document';
  }
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext) || mime.includes('spreadsheetml')) {
    return 'spreadsheet';
  }
  if (['ppt', 'pptx', 'odp'].includes(ext) || mime.includes('presentationml')) {
    return 'presentation';
  }
  if (
    mime.startsWith('text/') ||
    [
      'txt',
      'md',
      'markdown',
      'json',
      'xml',
      'yaml',
      'yml',
      'log',
      'ini',
      'js',
      'ts',
      'tsx',
      'jsx',
      'py',
      'java',
      'cs',
      'html',
      'css',
      'sql',
      'sh',
    ].includes(ext)
  ) {
    return 'text';
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
    return 'archive';
  }
  return 'other';
}

export function mapDriveItem(raw: RawGraphDriveItem): DriveItemDTO | null {
  const source = raw.remoteItem ? { ...raw, ...raw.remoteItem, id: raw.remoteItem.id || raw.id } : raw;
  const id = source.id;
  const name = source.name || 'Sin nombre';
  if (!id) return null;

  const isFolder = Boolean(source.folder);
  const mimeType = source.file?.mimeType;
  const category = classifyCategory(isFolder, name, mimeType);
  const hasThumbnail = Boolean(
    raw.thumbnails?.[0]?.large?.url ||
      raw.thumbnails?.[0]?.medium?.url ||
      raw.thumbnails?.[0]?.small?.url ||
      (!isFolder && (category === 'image' || category === 'video' || category === 'pdf')),
  );

  const safeWebUrl = source.webUrl && source.webUrl.startsWith('https://') ? source.webUrl : undefined;

  return {
    id,
    name,
    size: typeof source.size === 'number' ? source.size : 0,
    lastModifiedDateTime: raw.lastModifiedDateTime || new Date().toISOString(),
    createdDateTime: raw.createdDateTime,
    isFolder,
    childCount: source.folder?.childCount,
    mimeType,
    extension: isFolder ? '' : getExtension(name),
    category,
    parentId: source.parentReference?.id,
    parentPath: source.parentReference?.path?.replace(/^\/drive\/root:?/, '') || '/',
    webUrl: safeWebUrl,
    hasThumbnail,
    width: raw.image?.width ?? raw.video?.width,
    height: raw.image?.height ?? raw.video?.height,
    durationMs: raw.video?.duration ?? raw.audio?.duration,
    isShared: Boolean(raw.shared || raw.remoteItem),
    driveId: source.parentReference?.driveId,
  };
}

export function getItemResourcePath(itemId: string, driveId?: string): string {
  if (driveId && isValidGraphItemId(driveId)) {
    return `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}`;
  }
  return `/me/drive/items/${encodeURIComponent(itemId)}`;
}

export async function graphFetchJson<T>(
  accessToken: string,
  graphPath: string,
  options?: { method?: string; body?: unknown },
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const url = `${GRAPH_BASE}${graphPath.startsWith('/') ? graphPath : `/${graphPath}`}`;
  const resp = await fetch(url, {
    method: options?.method || 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  });

  if (!resp.ok) {
    let errText = `Graph API error (${resp.status})`;
    try {
      const errJson = (await resp.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) errText = errJson.error.message;
    } catch {
      // Ignore parse error
    }
    return { ok: false, status: resp.status, data: null, error: errText };
  }

  if (resp.status === 204) {
    return { ok: true, status: 204, data: null };
  }

  const data = (await resp.json()) as T;
  return { ok: true, status: resp.status, data };
}

export async function fetchUserProfile(accessToken: string): Promise<MicrosoftUserProfile | null> {
  const resp = await graphFetchJson<{
    id?: string;
    displayName?: string;
    mail?: string;
    userPrincipalName?: string;
  }>(accessToken, '/me?$select=id,displayName,mail,userPrincipalName');

  if (!resp.ok || !resp.data?.id) return null;
  return {
    id: resp.data.id,
    displayName: resp.data.displayName || resp.data.userPrincipalName || 'Usuario de OneDrive',
    email: resp.data.mail || resp.data.userPrincipalName || '',
  };
}

export async function fetchDriveQuota(accessToken: string): Promise<DriveQuotaDTO | null> {
  const resp = await graphFetchJson<{
    driveType?: string;
    quota?: { total?: number; used?: number; remaining?: number; state?: string };
  }>(accessToken, '/me/drive?$select=driveType,quota');

  if (!resp.ok || !resp.data?.quota) return null;
  return {
    total: resp.data.quota.total ?? 0,
    used: resp.data.quota.used ?? 0,
    remaining: resp.data.quota.remaining ?? 0,
    state: resp.data.quota.state ?? 'normal',
    driveType: resp.data.driveType ?? 'personal',
  };
}

export function sortDriveItems(
  items: DriveItemDTO[],
  sortBy: string | undefined,
  dir: string | undefined,
): DriveItemDTO[] {
  const direction = dir === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    // Always keep folders first on TV browser
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    switch (sortBy) {
      case 'date':
        return (
          (new Date(a.lastModifiedDateTime).getTime() - new Date(b.lastModifiedDateTime).getTime()) *
          direction
        );
      case 'size':
        return (a.size - b.size) * direction;
      case 'name':
      default:
        return a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' }) * direction;
    }
  });
}

export type { RawGraphDriveItem };
