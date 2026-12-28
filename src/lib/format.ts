import type { MediaCategory } from '../types.ts';

export function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exp);
  const formatted = exp === 0 ? Math.round(value).toString() : value.toFixed(value >= 100 ? 0 : 1);
  return `${formatted.replace('.', ',')} ${units[exp]}`;
}

export function formatDateShort(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  }).format(date);
}

export function formatDateLong(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDuration(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function getCategoryLabel(category: MediaCategory): string {
  switch (category) {
    case 'folder':
      return 'Carpeta';
    case 'image':
      return 'Imagen';
    case 'video':
      return 'Video';
    case 'audio':
      return 'Audio';
    case 'pdf':
      return 'PDF';
    case 'document':
      return 'Documento';
    case 'spreadsheet':
      return 'Hoja de cálculo';
    case 'presentation':
      return 'Presentación';
    case 'text':
      return 'Texto';
    case 'archive':
      return 'Archivo comprimido';
    default:
      return 'Archivo';
  }
}

export function buildThumbnailUrl(itemId: string, driveId?: string, size: 'medium' | 'large' = 'large'): string {
  const params = new URLSearchParams({ size });
  if (driveId) params.set('driveId', driveId);
  return `/api/onedrive/thumbnail/${encodeURIComponent(itemId)}?${params.toString()}`;
}

export function buildContentUrl(
  itemId: string,
  options?: { driveId?: string; download?: boolean },
): string {
  const params = new URLSearchParams();
  if (options?.driveId) params.set('driveId', options.driveId);
  if (options?.download) params.set('download', '1');
  const query = params.toString();
  return `/api/onedrive/content/${encodeURIComponent(itemId)}${query ? `?${query}` : ''}`;
}
