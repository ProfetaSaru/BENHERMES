import type { UserRole } from './auth';

export type ResourceLinkEntityType = 'task' | 'demand' | 'pop' | 'schedule_item';

export type ResourceLinkType = 'note' | 'file' | 'folder';

export type ResourceFilePreviewType = 'image' | 'pdf' | 'text' | 'audio' | 'video' | null;

export const RESOURCE_LINK_ENTITY_TYPES: readonly ResourceLinkEntityType[] = [
  'task',
  'demand',
  'pop',
  'schedule_item',
] as const;

export const RESOURCE_LINK_TYPES: readonly ResourceLinkType[] = [
  'note',
  'file',
  'folder',
] as const;

export const RESOURCE_LINK_TYPE_LABELS: Record<ResourceLinkType, string> = {
  note: 'Anotação',
  file: 'Arquivo',
  folder: 'Pasta',
};

export interface ResourceLinkSummary {
  id: string;
  entityType: ResourceLinkEntityType;
  entityId: string;
  resourceType: ResourceLinkType;
  resourceId: string;
  title: string;
  subtitle?: string | null;
  category?: string | null;
  color?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  folderId?: string | null;
  previewable?: boolean;
  previewType?: ResourceFilePreviewType;
  createdByUserId: string | null;
  createdByName: string;
  createdAt: string;
  canRemove: boolean;
  canOpenInOriginTab: boolean;
  isQuarantine?: boolean;
  isQuarantined?: boolean;
  canDownload?: boolean;
}

export interface PendingResourceLinkDraft {
  resourceType: ResourceLinkType;
  resourceId: string;
  title: string;
  subtitle?: string | null;
  category?: string | null;
  color?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  folderId?: string | null;
}

export interface OpenResourceOriginTarget {
  resourceType: ResourceLinkType;
  resourceId: string;
  folderId?: string | null;
}

export type OnOpenResourceOrigin = (target: OpenResourceOriginTarget) => void;

export interface CreateResourceLinkInput {
  entityType: ResourceLinkEntityType;
  entityId: string;
  resourceType: ResourceLinkType;
  resourceId: string;
}

export interface CatalogNoteItem {
  id: string;
  title: string;
  category: string;
  color: string;
  authorName: string;
  updatedAt: string;
}

export interface CatalogFolderItem {
  id: string;
  name: string;
  parentId: string | null;
  authorName: string;
  updatedAt: string;
  note?: string | null;
  isQuarantine?: boolean;
}

export interface CatalogFileItem {
  id: string;
  folderId: string | null;
  name: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  authorName: string;
  updatedAt: string;
  note?: string | null;
  previewable: boolean;
  previewType: ResourceFilePreviewType;
  isQuarantined?: boolean;
  sha256?: string | null;
  originalExtension?: string | null;
}

export interface ResourceLinksCatalogResponse {
  canAccessFiles: boolean;
  notes: CatalogNoteItem[];
  currentFolder: CatalogFolderItem | null;
  breadcrumbs: Array<{ id: string | null; name: string }>;
  folders: CatalogFolderItem[];
  files: CatalogFileItem[];
}

export interface ResourceLinkNotePreview {
  id: string;
  title: string;
  content: string;
  category: string;
  color: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResourceLinkFilePreview {
  id: string;
  name: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  authorName: string;
  authorRole: string;
  createdAt: string;
  updatedAt: string;
  note: string | null;
  folderId: string | null;
  previewable: boolean;
  previewType: ResourceFilePreviewType;
  isQuarantined?: boolean;
  sha256?: string | null;
  originalExtension?: string | null;
  canDownload?: boolean;
}

export interface ResourceLinkFolderMeta {
  id: string;
  name: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
  updatedAt: string;
  note?: string | null;
  isQuarantine?: boolean;
}

export interface ResourceLinkFolderChild extends ResourceLinkFolderMeta {
  subfolderCount: number;
  fileCount: number;
}

export interface ResourceLinkFolderPreview {
  rootFolder: ResourceLinkFolderMeta;
  currentFolder: ResourceLinkFolderMeta;
  breadcrumbs: Array<{ id: string; name: string }>;
  folders: ResourceLinkFolderChild[];
  files: ResourceLinkFilePreview[];
}

export interface ResourceLinkPreviewResponse {
  link: ResourceLinkSummary;
  canOpenInOriginTab: boolean;
  note?: ResourceLinkNotePreview;
  file?: ResourceLinkFilePreview;
  folder?: ResourceLinkFolderPreview;
}

export function isValidResourceLinkEntityType(value: unknown): value is ResourceLinkEntityType {
  return (
    typeof value === 'string' &&
    (RESOURCE_LINK_ENTITY_TYPES as readonly string[]).includes(value)
  );
}

export function isValidResourceLinkType(value: unknown): value is ResourceLinkType {
  return (
    typeof value === 'string' &&
    (RESOURCE_LINK_TYPES as readonly string[]).includes(value)
  );
}

export function buildResourceLinkKey(
  resourceType: ResourceLinkType,
  resourceId: string
): string {
  return `${resourceType}:${resourceId}`;
}

export function validateCreateResourceLinkInput(
  raw: unknown
): { valid: true; sanitized: CreateResourceLinkInput } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Dados do vínculo inválidos.' };
  }

  const candidate = raw as Record<string, unknown>;
  if (!isValidResourceLinkEntityType(candidate.entityType)) {
    return { valid: false, error: 'Tipo de entidade inválido para vinculação.' };
  }

  if (typeof candidate.entityId !== 'string' || !candidate.entityId.trim()) {
    return { valid: false, error: 'Identificador da entidade é obrigatório.' };
  }

  if (!isValidResourceLinkType(candidate.resourceType)) {
    return { valid: false, error: 'Tipo de referência inválido. Use Anotação, Arquivo ou Pasta.' };
  }

  if (typeof candidate.resourceId !== 'string' || !candidate.resourceId.trim()) {
    return { valid: false, error: 'Identificador da referência é obrigatório.' };
  }

  return {
    valid: true,
    sanitized: {
      entityType: candidate.entityType,
      entityId: candidate.entityId.trim(),
      resourceType: candidate.resourceType,
      resourceId: candidate.resourceId.trim(),
    },
  };
}

export function canRoleLinkResourceType(
  role: UserRole,
  resourceType: ResourceLinkType
): boolean {
  if (role === 'operador') {
    return resourceType === 'note';
  }
  return role === 'admin' || role === 'gerente' || role === 'supervisor';
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg']);
const TEXT_EXTENSIONS = new Set(['txt', 'csv', 'json', 'md', 'markdown', 'log', 'ini', 'yaml', 'yml', 'tsv']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'webm']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'ogv', 'm4v']);
const ACTIVE_HTML_EXTENSIONS = new Set(['html', 'htm', 'xhtml', 'xml', 'js', 'mjs', 'cjs']);

export function getResourceFilePreviewInfo(
  fileName: string,
  mimeType: string
): { previewable: boolean; previewType: ResourceFilePreviewType } {
  const safeName = (fileName || '').toLowerCase().trim();
  const ext = safeName.includes('.') ? safeName.split('.').pop() || '' : '';
  const mime = (mimeType || '').toLowerCase().split(';')[0].trim();

  // Never preview active HTML/XML/JS documents inline as PDF or iframe
  if (
    ACTIVE_HTML_EXTENSIONS.has(ext) ||
    mime === 'text/html' ||
    mime === 'application/xhtml+xml' ||
    mime === 'application/xml' ||
    mime === 'text/xml' ||
    mime === 'application/javascript' ||
    mime === 'text/javascript'
  ) {
    return { previewable: false, previewType: null };
  }

  if (ext === 'pdf' || mime === 'application/pdf') {
    return { previewable: true, previewType: 'pdf' };
  }

  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    return { previewable: true, previewType: 'image' };
  }

  if (
    TEXT_EXTENSIONS.has(ext) ||
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'text/markdown' ||
    mime === 'application/json'
  ) {
    return { previewable: true, previewType: 'text' };
  }

  if (mime.startsWith('audio/') || (AUDIO_EXTENSIONS.has(ext) && !mime.startsWith('video/'))) {
    return { previewable: true, previewType: 'audio' };
  }

  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) {
    return { previewable: true, previewType: 'video' };
  }

  return { previewable: false, previewType: null };
}
