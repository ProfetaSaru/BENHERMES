import type {
  AuditExportFormat,
  AuditExportResult,
  AuditListResponse,
  AuditMetaResponse,
  AuditQueryFilters,
} from '../types/audit';
import { apiRequest, getStoredAuthToken } from './apiClient';
import {
  buildAuditQueryParams,
  parseContentDispositionFilename,
} from './auditFormatters';

function parseHeaderInt(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

function parseHeaderBoolean(value: string | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

export async function fetchAuditLogs(
  filters: AuditQueryFilters = {}
): Promise<AuditListResponse> {
  const params = buildAuditQueryParams(filters);
  const query = params.toString();
  const path = query ? `/api/audit?${query}` : '/api/audit';
  return apiRequest<AuditListResponse>(path);
}

export async function fetchAuditMeta(): Promise<AuditMetaResponse> {
  return apiRequest<AuditMetaResponse>('/api/audit/meta');
}

export async function exportAuditLogs(
  filters: AuditQueryFilters,
  format: AuditExportFormat,
  limit?: number
): Promise<AuditExportResult> {
  const { page: _page, pageSize: _pageSize, ...exportFilters } = filters;
  const params = buildAuditQueryParams(exportFilters, { format, limit });
  const url = `/api/audit/export?${params.toString()}`;

  const token = getStoredAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  if (!response.ok) {
    const errorPayload = (await response.json().catch(() => null)) as
      | { erro?: string; error?: string; message?: string }
      | null;
    const message =
      errorPayload?.erro ||
      errorPayload?.error ||
      errorPayload?.message ||
      `Erro HTTP ${response.status} ao exportar auditoria.`;
    throw new Error(message);
  }

  const fallbackFilename = `auditoria-benhermes.${format}`;
  const filename = parseContentDispositionFilename(
    response.headers.get('Content-Disposition'),
    fallbackFilename
  );
  const exportedCount = parseHeaderInt(
    response.headers.get('X-Audit-Export-Count'),
    0
  );
  const totalMatching = parseHeaderInt(
    response.headers.get('X-Audit-Export-Total'),
    exportedCount
  );
  const truncated = parseHeaderBoolean(
    response.headers.get('X-Audit-Export-Truncated')
  );

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  let anchor: HTMLAnchorElement | null = null;

  try {
    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    if (anchor && anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    URL.revokeObjectURL(objectUrl);
  }

  return {
    format,
    filename,
    exportedCount,
    totalMatching,
    truncated,
  };
}
