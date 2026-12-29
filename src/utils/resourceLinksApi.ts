import { apiRequest, getStoredAuthToken } from './apiClient';
import type {
  CreateResourceLinkInput,
  ResourceLinkEntityType,
  ResourceLinkPreviewResponse,
  ResourceLinksCatalogResponse,
  ResourceLinkSummary,
  ResourceLinkType,
} from '../types/resourceLinks';

export class ResourceLinkApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly existingLink?: ResourceLinkSummary;

  constructor(
    message: string,
    status: number,
    code?: string,
    existingLink?: ResourceLinkSummary
  ) {
    super(message);
    this.name = 'ResourceLinkApiError';
    this.status = status;
    this.code = code;
    this.existingLink = existingLink;
  }
}

async function parseErrorResponse(
  res: Response,
  fallbackMessage: string
): Promise<ResourceLinkApiError> {
  const data = await res.json().catch(() => ({}));
  const message =
    typeof data?.erro === 'string' && data.erro.trim()
      ? data.erro
      : typeof data?.message === 'string' && data.message.trim()
        ? data.message
        : fallbackMessage;
  const code = typeof data?.code === 'string' ? data.code : undefined;
  const existingLink =
    data?.link && typeof data.link === 'object'
      ? (data.link as ResourceLinkSummary)
      : undefined;
  return new ResourceLinkApiError(message, res.status, code, existingLink);
}

function extractFilenameFromContentDisposition(
  headerValue: string | null,
  fallback: string
): string {
  if (!headerValue) return fallback;

  const utf8Match = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\n]+)/i.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      if (decoded) return decoded;
    } catch {
      // Fallback to standard filename=
    }
  }

  const quotedMatch = /filename\s*=\s*"([^"]+)"/i.exec(headerValue);
  if (quotedMatch?.[1]?.trim()) {
    return quotedMatch[1].trim();
  }

  const plainMatch = /filename\s*=\s*([^;\n]+)/i.exec(headerValue);
  if (plainMatch?.[1]?.trim()) {
    return plainMatch[1].trim().replace(/^["']|["']$/g, '');
  }

  return fallback;
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = getStoredAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchResourceLinksCatalog(params?: {
  type?: 'all' | ResourceLinkType;
  search?: string;
  folderId?: string | null;
}): Promise<ResourceLinksCatalogResponse> {
  const qs = new URLSearchParams();
  if (params?.type) qs.set('type', params.type);
  if (params?.search && params.search.trim()) qs.set('search', params.search.trim());
  if (params?.folderId) qs.set('folderId', params.folderId);
  const query = qs.toString();
  return apiRequest<ResourceLinksCatalogResponse>(
    `/api/resource-links/catalog${query ? `?${query}` : ''}`
  );
}

export async function listResourceLinks(
  entityType: ResourceLinkEntityType,
  entityId: string
): Promise<ResourceLinkSummary[]> {
  const qs = new URLSearchParams({
    entityType,
    entityId,
  });
  const res = await apiRequest<{ links?: ResourceLinkSummary[] }>(
    `/api/resource-links?${qs.toString()}`
  );
  return Array.isArray(res.links) ? res.links : [];
}

export async function createResourceLink(
  input: CreateResourceLinkInput
): Promise<ResourceLinkSummary> {
  const res = await fetch('/api/resource-links', {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'same-origin',
    cache: 'no-store',
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, `Erro ao vincular referência (${res.status}).`);
  }

  const data = (await res.json()) as { link: ResourceLinkSummary };
  return data.link;
}

export async function deleteResourceLink(linkId: string): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/resource-links/${encodeURIComponent(linkId)}`,
    { method: 'DELETE' }
  );
}

export async function fetchResourceLinkPreview(
  linkId: string,
  subFolderId?: string | null
): Promise<ResourceLinkPreviewResponse> {
  const qs = new URLSearchParams();
  if (subFolderId) qs.set('subFolderId', subFolderId);
  const query = qs.toString();
  return apiRequest<ResourceLinkPreviewResponse>(
    `/api/resource-links/${encodeURIComponent(linkId)}/preview${query ? `?${query}` : ''}`
  );
}

export async function fetchResourceLinkFileBlob(
  linkId: string,
  action: 'view' | 'download',
  fileId?: string,
  options?: { confirmQuarantine?: boolean }
): Promise<{ blob: Blob; filename: string; contentType: string }> {
  const qs = new URLSearchParams();
  if (fileId) qs.set('fileId', fileId);
  if (options?.confirmQuarantine) qs.set('confirmQuarantine', '1');
  const query = qs.toString();
  const endpoint = `/api/resource-links/${encodeURIComponent(linkId)}/file/${action}${query ? `?${query}` : ''}`;

  const res = await fetch(endpoint, {
    method: 'GET',
    headers: buildAuthHeaders(),
    credentials: 'same-origin',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });

  if (!res.ok) {
    throw await parseErrorResponse(
      res,
      `Erro ao carregar arquivo vinculado (${res.status}).`
    );
  }

  const blob = await res.blob();
  const contentType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  const filename = extractFilenameFromContentDisposition(
    res.headers.get('Content-Disposition'),
    action === 'download' ? 'arquivo-vinculado' : 'visualizacao'
  );

  return { blob, filename, contentType };
}

export async function downloadResourceLinkFile(
  linkId: string,
  fallbackName: string,
  fileId?: string,
  options?: { confirmQuarantine?: boolean }
): Promise<void> {
  const { blob, filename } = await fetchResourceLinkFileBlob(linkId, 'download', fileId, options);
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename || fallbackName || 'arquivo';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }
}
