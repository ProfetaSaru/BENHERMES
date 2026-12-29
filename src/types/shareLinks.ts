export type ShareResourceType = 'note' | 'file' | 'folder';

export type ShareLinkMode = 'one_time' | 'password';

export type ShareExpirationPreset = '1h' | '24h' | '7d' | 'never';

export type ShareLinkStatus = 'active' | 'used' | 'expired' | 'revoked';

export type ShareErrorCode =
  | 'not_found'
  | 'revoked'
  | 'expired'
  | 'used'
  | 'resource_deleted'
  | 'password_required'
  | 'invalid_password'
  | 'rate_limited'
  | 'grant_required'
  | 'grant_invalid'
  | 'permission_denied'
  | 'slug_in_use'
  | 'quarantine_confirmation_required'
  | 'unsupported_preview_type'
  | 'preview_too_large'
  | 'binary_content_detected'
  | 'invalid_quarantine_envelope';

export interface SharePermissions {
  allowRead: boolean;
  allowCopy: boolean;
  allowDownload: boolean;
}

export interface CreateShareLinkInput {
  resourceType: ShareResourceType;
  resourceId: string;
  mode: ShareLinkMode;
  password?: string;
  customSlug?: string;
  permissions: SharePermissions;
  expiresIn: ShareExpirationPreset;
}

export interface ShareLinkSummary {
  id: string;
  resourceType: ShareResourceType;
  resourceId: string;
  tokenPrefix: string;
  customSlug: string | null;
  mode: ShareLinkMode;
  permissions: SharePermissions;
  status: ShareLinkStatus;
  createdByUserId: string | null;
  createdByName: string;
  createdAt: string;
  expiresAt: string | null;
  usedAt: string | null;
  usedByName: string | null;
  usedByIp: string | null;
  accessCount: number;
  lastAccessedAt: string | null;
  revokedAt: string | null;
}

export interface CreateShareLinkResponse {
  link: ShareLinkSummary;
  token: string;
  sharePath: string;
}

export interface ShareMetaResponse {
  mode: ShareLinkMode;
  resourceType: ShareResourceType;
  permissions: SharePermissions;
  expiresAt: string | null;
  createdAt: string;
}

export interface SharedNotePayload {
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

export interface SharedFilePayload {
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
  previewable: boolean;
  previewType: 'pdf' | 'image' | 'text' | null;
  isQuarantined?: boolean;
  sha256?: string | null;
  originalExtension?: string | null;
  canInspectText?: boolean;
}

export interface SharedFolderMeta {
  id: string;
  name: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
  updatedAt: string;
  isQuarantine?: boolean;
}

export interface SharedFolderBreadcrumb {
  id: string;
  name: string;
}

export interface SharedFolderItem {
  id: string;
  name: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
  updatedAt: string;
  subfolderCount: number;
  fileCount: number;
  isQuarantine?: boolean;
}

export interface SharedFolderPayload {
  rootFolder: SharedFolderMeta;
  currentFolder: SharedFolderMeta;
  breadcrumbs: SharedFolderBreadcrumb[];
  folders: SharedFolderItem[];
  files: SharedFilePayload[];
}

export interface ShareUnlockResponse {
  grantToken: string;
  grantExpiresAt: string;
  mode: ShareLinkMode;
  resourceType: ShareResourceType;
  permissions: SharePermissions;
  note?: SharedNotePayload;
  file?: SharedFilePayload;
  folder?: SharedFolderPayload;
}

export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export const SHARE_CUSTOM_SLUG_MIN_LENGTH = 3;
export const SHARE_CUSTOM_SLUG_MAX_LENGTH = 64;
export const SHARE_CUSTOM_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SHARE_RESERVED_SLUGS = new Set([
  'api',
  'admin',
  'login',
  'logout',
  'compartilhar',
  'share',
  'unlock',
  'download',
  'view',
  'assets',
  'static',
]);

export const SHARE_PASSWORD_MIN_LENGTH = 4;
export const SHARE_PASSWORD_MAX_LENGTH = 128;

export const SHARE_EXPIRATION_PRESETS: readonly ShareExpirationPreset[] = [
  '1h',
  '24h',
  '7d',
  'never',
] as const;

export const SHARE_EXPIRATION_MS: Record<Exclude<ShareExpirationPreset, 'never'>, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export const SHARE_EXPIRATION_LABELS: Record<ShareExpirationPreset, string> = {
  '1h': '1 hora',
  '24h': '24 horas',
  '7d': '7 dias',
  never: 'Sem expiração',
};

export const SHARE_MODE_LABELS: Record<ShareLinkMode, string> = {
  one_time: 'Uso único',
  password: 'Com senha',
};

export const SHARE_STATUS_LABELS: Record<ShareLinkStatus, string> = {
  active: 'Ativo',
  used: 'Utilizado',
  expired: 'Expirado',
  revoked: 'Revogado',
};

export function normalizeCustomShareSlug(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '-');
}

export function suggestCustomShareSlug(title: string): string {
  if (typeof title !== 'string') return '';
  const cleaned = title
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SHARE_CUSTOM_SLUG_MAX_LENGTH)
    .replace(/-+$/g, '');

  return isValidCustomShareSlug(cleaned) ? cleaned : '';
}

export function isValidCustomShareSlug(slug: string): boolean {
  return (
    typeof slug === 'string' &&
    slug.length >= SHARE_CUSTOM_SLUG_MIN_LENGTH &&
    slug.length <= SHARE_CUSTOM_SLUG_MAX_LENGTH &&
    SHARE_CUSTOM_SLUG_RE.test(slug) &&
    !SHARE_RESERVED_SLUGS.has(slug)
  );
}

export function isValidShareTokenFormat(token: string): boolean {
  if (typeof token !== 'string') return false;
  return SHARE_TOKEN_RE.test(token) || isValidCustomShareSlug(token.toLowerCase());
}

export function extractShareTokenFromPathname(pathname: string): string | null {
  const match = /^\/compartilhar\/([^/?#]+)\/?$/.exec(pathname || '');
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded || null;
  } catch {
    return match[1].trim() || null;
  }
}

export function resolveShareExpirationIso(
  preset: ShareExpirationPreset,
  nowMs: number = Date.now()
): string | null {
  if (preset === 'never') return null;
  const durationMs = SHARE_EXPIRATION_MS[preset];
  return new Date(nowMs + durationMs).toISOString();
}

export function computeShareLinkStatus(
  link: {
    revokedAt: string | null;
    usedAt: string | null;
    expiresAt: string | null;
    mode: ShareLinkMode;
  },
  nowMs: number = Date.now()
): ShareLinkStatus {
  if (link.revokedAt) return 'revoked';
  if (link.mode === 'one_time' && link.usedAt) return 'used';
  if (link.expiresAt) {
    const expMs = Date.parse(link.expiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return 'expired';
    }
  }
  return 'active';
}

export function getShareFilePreviewInfo(
  fileName: string,
  mimeType: string
): { previewable: boolean; previewType: 'pdf' | 'image' | null } {
  const lowerName = (fileName || '').toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.split('.').pop() || '' : '';
  const mimeEssence = (mimeType || '').split(';')[0].trim().toLowerCase();

  // Nunca classificar MIME ativo (HTML, SVG, XML, XHTML, JS) como PDF em <iframe>
  const isActiveMime =
    mimeEssence.includes('html') ||
    mimeEssence.includes('svg') ||
    mimeEssence.includes('xml') ||
    mimeEssence.includes('javascript') ||
    mimeEssence.includes('ecmascript');

  if (
    !isActiveMime &&
    (mimeEssence === 'application/pdf' ||
      (ext === 'pdf' && (!mimeEssence || mimeEssence === 'application/octet-stream')))
  ) {
    return { previewable: true, previewType: 'pdf' };
  }

  // Imagens (incluindo image/svg+xml) só são renderizadas em <img> (onde scripts não executam)
  if (
    mimeEssence.startsWith('image/') ||
    (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext) &&
      (!mimeEssence || mimeEssence === 'application/octet-stream'))
  ) {
    return { previewable: true, previewType: 'image' };
  }

  return { previewable: false, previewType: null };
}

export function validateCreateShareLinkInput(
  raw: unknown
): { valid: true; sanitized: CreateShareLinkInput } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Dados de criação do link inválidos.' };
  }

  const input = raw as Record<string, unknown>;

  const resourceType = input.resourceType;
  if (resourceType !== 'note' && resourceType !== 'file' && resourceType !== 'folder') {
    return { valid: false, error: 'Tipo de recurso inválido. Use "note", "file" ou "folder".' };
  }

  const resourceId = typeof input.resourceId === 'string' ? input.resourceId.trim() : '';
  if (!resourceId) {
    return { valid: false, error: 'O identificador do item é obrigatório.' };
  }

  const mode = input.mode;
  if (mode !== 'one_time' && mode !== 'password') {
    return { valid: false, error: 'Modo de link inválido. Use "one_time" ou "password".' };
  }

  const expiresIn = input.expiresIn;
  if (
    expiresIn !== '1h' &&
    expiresIn !== '24h' &&
    expiresIn !== '7d' &&
    expiresIn !== 'never'
  ) {
    return { valid: false, error: 'Prazo de validade inválido.' };
  }

  const rawPerms = input.permissions;
  if (!rawPerms || typeof rawPerms !== 'object' || Array.isArray(rawPerms)) {
    return { valid: false, error: 'As permissões do link são obrigatórias.' };
  }

  const permsObj = rawPerms as Record<string, unknown>;
  const allowRead = Boolean(permsObj.allowRead);
  const allowDownload = Boolean(permsObj.allowDownload);
  let allowCopy = Boolean(permsObj.allowCopy);

  if (resourceType === 'note') {
    if (!allowRead) {
      return {
        valid: false,
        error: 'Para notas compartilhadas, a permissão de leitura é obrigatória.',
      };
    }
  } else {
    allowCopy = false;
    if (!allowRead && !allowDownload) {
      return {
        valid: false,
        error:
          resourceType === 'folder'
            ? 'Para pastas compartilhadas, libere ao menos visualização ou download de arquivos.'
            : 'Para arquivos compartilhados, libere ao menos visualização ou download.',
      };
    }
  }

  let sanitizedPassword: string | undefined;
  if (mode === 'password') {
    if (typeof input.password !== 'string') {
      return { valid: false, error: 'Informe uma senha para o link protegido.' };
    }
    const pwd = input.password;
    if (pwd.trim().length === 0) {
      return { valid: false, error: 'A senha do link não pode ser composta apenas por espaços.' };
    }
    if (pwd.length < SHARE_PASSWORD_MIN_LENGTH) {
      return {
        valid: false,
        error: `A senha do link deve ter pelo menos ${SHARE_PASSWORD_MIN_LENGTH} caracteres.`,
      };
    }
    if (pwd.length > SHARE_PASSWORD_MAX_LENGTH) {
      return {
        valid: false,
        error: `A senha do link deve ter no máximo ${SHARE_PASSWORD_MAX_LENGTH} caracteres.`,
      };
    }
    sanitizedPassword = pwd;
  } else {
    if (typeof input.password === 'string' && input.password.trim().length > 0) {
      return {
        valid: false,
        error: 'Links de uso único não aceitam senha.',
      };
    }
  }

  let sanitizedCustomSlug: string | undefined;
  if (input.customSlug !== undefined && input.customSlug !== null) {
    if (typeof input.customSlug !== 'string') {
      return { valid: false, error: 'O endereço personalizado deve ser um texto válido.' };
    }
    if (input.customSlug.trim().length > 0) {
      const normalizedSlug = normalizeCustomShareSlug(input.customSlug);
      if (normalizedSlug.length < SHARE_CUSTOM_SLUG_MIN_LENGTH) {
        return {
          valid: false,
          error: `O endereço personalizado deve ter pelo menos ${SHARE_CUSTOM_SLUG_MIN_LENGTH} caracteres.`,
        };
      }
      if (normalizedSlug.length > SHARE_CUSTOM_SLUG_MAX_LENGTH) {
        return {
          valid: false,
          error: `O endereço personalizado deve ter no máximo ${SHARE_CUSTOM_SLUG_MAX_LENGTH} caracteres.`,
        };
      }
      if (!SHARE_CUSTOM_SLUG_RE.test(normalizedSlug)) {
        return {
          valid: false,
          error:
            'Use apenas letras, números e hífen (sem espaços duplos, símbolos ou hífen no início/fim).',
        };
      }
      if (SHARE_RESERVED_SLUGS.has(normalizedSlug)) {
        return {
          valid: false,
          error: 'Este endereço é reservado pelo sistema. Escolha outro nome.',
        };
      }
      sanitizedCustomSlug = normalizedSlug;
    }
  }

  return {
    valid: true,
    sanitized: {
      resourceType,
      resourceId,
      mode,
      password: sanitizedPassword,
      ...(sanitizedCustomSlug ? { customSlug: sanitizedCustomSlug } : {}),
      permissions: {
        allowRead,
        allowCopy,
        allowDownload,
      },
      expiresIn,
    },
  };
}
