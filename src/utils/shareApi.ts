import { apiRequest } from './apiClient';
import type {
  CreateShareLinkInput,
  CreateShareLinkResponse,
  ShareErrorCode,
  SharedFolderPayload,
  ShareLinkSummary,
  ShareMetaResponse,
  ShareResourceType,
  ShareUnlockResponse,
} from '../types/shareLinks';

export class ShareApiError extends Error {
  status: number;
  code?: ShareErrorCode;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    code?: ShareErrorCode,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'ShareApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function parseShareError(res: Response, fallbackMessage: string): Promise<ShareApiError> {
  const data = await res.json().catch(() => ({}));
  const message =
    typeof data?.erro === 'string' && data.erro.trim()
      ? data.erro
      : typeof data?.message === 'string' && data.message.trim()
        ? data.message
        : fallbackMessage;

  const code = typeof data?.code === 'string' ? (data.code as ShareErrorCode) : undefined;

  let retryAfterSeconds: number | undefined;
  if (typeof data?.retryAfterSeconds === 'number' && Number.isFinite(data.retryAfterSeconds)) {
    retryAfterSeconds = Math.max(1, Math.ceil(data.retryAfterSeconds));
  } else {
    const headerVal = res.headers.get('Retry-After');
    if (headerVal) {
      const parsed = Number(headerVal);
      if (Number.isFinite(parsed) && parsed > 0) {
        retryAfterSeconds = Math.ceil(parsed);
      }
    }
  }

  return new ShareApiError(message, res.status, code, retryAfterSeconds);
}

function extractFilenameFromContentDisposition(
  headerValue: string | null,
  fallback: string
): string {
  if (!headerValue) return fallback;

  // Prefer RFC 5987 filename*=UTF-8''...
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

export async function createShareLink(
  input: CreateShareLinkInput
): Promise<CreateShareLinkResponse> {
  return apiRequest<CreateShareLinkResponse>('/api/share-links', {
    method: 'POST',
    body: input,
  });
}

export async function listShareLinks(
  resourceType: ShareResourceType,
  resourceId: string
): Promise<ShareLinkSummary[]> {
  const params = new URLSearchParams({
    resourceType,
    resourceId,
  });
  const res = await apiRequest<{ links?: ShareLinkSummary[] }>(
    `/api/share-links?${params.toString()}`
  );
  return Array.isArray(res.links) ? res.links : [];
}

export async function revokeShareLink(linkId: string): Promise<ShareLinkSummary> {
  const res = await apiRequest<{ link: ShareLinkSummary }>(
    `/api/share-links/${encodeURIComponent(linkId)}`,
    {
      method: 'DELETE',
    }
  );
  return res.link;
}

export async function fetchShareMeta(token: string): Promise<ShareMetaResponse> {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}`, {
    method: 'GET',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });

  if (!res.ok) {
    throw await parseShareError(res, `Erro ao verificar link (${res.status}).`);
  }

  return (await res.json()) as ShareMetaResponse;
}

export async function unlockShareLink(
  token: string,
  password?: string
): Promise<ShareUnlockResponse> {
  const body = password !== undefined ? { password } : {};

  const res = await fetch(`/api/share/${encodeURIComponent(token)}/unlock`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    credentials: 'same-origin',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw await parseShareError(res, `Não foi possível desbloquear o link (${res.status}).`);
  }

  return (await res.json()) as ShareUnlockResponse;
}

export async function fetchShareBlob(
  token: string,
  grantToken: string,
  action: 'view' | 'download',
  fileId?: string,
  options?: { confirmQuarantine?: boolean }
): Promise<{ blob: Blob; filename: string; contentType: string }> {
  const qs = new URLSearchParams();
  if (fileId) qs.set('fileId', fileId);
  if (options?.confirmQuarantine) qs.set('confirmQuarantine', '1');
  const query = qs.toString();
  const endpoint = `/api/share/${encodeURIComponent(token)}/${action}${query ? `?${query}` : ''}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: {
      'x-share-grant': grantToken,
    },
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });

  if (!res.ok) {
    throw await parseShareError(res, `Erro ao carregar arquivo compartilhado (${res.status}).`);
  }

  const blob = await res.blob();
  const contentType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  const filename = extractFilenameFromContentDisposition(
    res.headers.get('Content-Disposition'),
    action === 'download' ? 'arquivo-compartilhado' : 'visualizacao'
  );

  return { blob, filename, contentType };
}

export async function fetchSharedFolder(
  token: string,
  grantToken: string,
  folderId?: string | null
): Promise<SharedFolderPayload> {
  const query = folderId ? `?folderId=${encodeURIComponent(folderId)}` : '';
  const endpoint = `/api/share/${encodeURIComponent(token)}/folder${query}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: {
      'x-share-grant': grantToken,
    },
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });

  if (!res.ok) {
    throw await parseShareError(res, `Erro ao carregar pasta compartilhada (${res.status}).`);
  }

  const data = (await res.json()) as { folder: SharedFolderPayload };
  return data.folder;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for non-HTTPS intranet contexts or blocked clipboard permissions
    }
  }

  if (typeof document === 'undefined') return false;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';

  const activeEl = document.activeElement as HTMLElement | null;
  document.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
    if (activeEl && typeof activeEl.focus === 'function') {
      activeEl.focus();
    }
  }
}
