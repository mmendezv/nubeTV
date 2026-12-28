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

export interface DriveItem {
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

export interface DriveQuota {
  total: number;
  used: number;
  remaining: number;
  state: string;
  driveType: string;
}

export interface UserProfile {
  id: string;
  displayName: string;
  email: string;
}

export interface AuthConfig {
  configured: boolean;
  hasClientSecret: boolean;
  redirectUri: string;
  scopes: string;
}

export interface DeviceCodeStartResponse {
  deviceFlowId: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
  qrDataUrl: string;
}

export type TvSection =
  | 'home'
  | 'files'
  | 'photos'
  | 'videos'
  | 'documents'
  | 'shared'
  | 'search'
  | 'settings';

export type ViewMode = 'grid' | 'list';
export type SortField = 'name' | 'date' | 'size';
export type SortDir = 'asc' | 'desc';

export interface Breadcrumb {
  id: string | null;
  driveId?: string;
  name: string;
}
