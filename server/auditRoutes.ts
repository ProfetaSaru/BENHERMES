import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import {
  AUDIT_EXPORT_MAX_ROWS,
  isAuditExportFormat,
  type AuditModule,
  type AuditOutcome,
  type AuditQueryFilters,
} from '../src/types/audit.ts';
import type { PublicUser } from './db.ts';
import {
  getAuditMeta,
  listAuditLogsForExport,
  queryAuditLogs,
  type AuditRequestContext,
} from './auditLog.ts';
import {
  buildAuditCsv,
  buildAuditExportFilename,
  buildAuditJson,
  buildAuditXlsx,
  type AuditExportContext,
} from './auditExport.ts';

export interface HandleAuditRoutesParams {
  req: IncomingMessage;
  res: ServerResponse;
  urlObj: URL;
  pathname: string;
  method: string;
  currentUser: PublicUser;
  appDb: { db: DatabaseSync };
  sendJson?: (res: ServerResponse, status: number, data: unknown) => void;
  auditCtx?: AuditRequestContext;
}

function applyAuditSecurityHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendSecureJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  applyAuditSecurityHeaders(res);
  res.end(JSON.stringify(data));
}

function parseFiltersFromSearchParams(params: URLSearchParams): AuditQueryFilters {
  const filters: AuditQueryFilters = {};

  const pageRaw = params.get('page');
  if (pageRaw !== null && pageRaw.trim() !== '') {
    const parsed = Number(pageRaw);
    if (Number.isFinite(parsed)) filters.page = parsed;
  }

  const pageSizeRaw = params.get('pageSize');
  if (pageSizeRaw !== null && pageSizeRaw.trim() !== '') {
    const parsed = Number(pageSizeRaw);
    if (Number.isFinite(parsed)) filters.pageSize = parsed;
  }

  const search = params.get('search')?.trim();
  if (search) filters.search = search;

  const moduleParam = params.get('module')?.trim();
  if (moduleParam) filters.module = moduleParam as AuditModule;

  const action = params.get('action')?.trim();
  if (action) filters.action = action;

  const outcome = params.get('outcome')?.trim();
  if (outcome) filters.outcome = outcome as AuditOutcome;

  const actor = params.get('actor')?.trim();
  if (actor) filters.actor = actor;

  const httpMethod = params.get('method')?.trim();
  if (httpMethod) filters.method = httpMethod;

  const ip = params.get('ip')?.trim();
  if (ip) filters.ip = ip;

  const from = params.get('from')?.trim();
  if (from) filters.from = from;

  const to = params.get('to')?.trim();
  if (to) filters.to = to;

  return filters;
}

function parseExportLimit(rawLimit: string | null): number {
  if (!rawLimit || !rawLimit.trim()) return AUDIT_EXPORT_MAX_ROWS;
  const parsed = Number(rawLimit.trim());
  if (!Number.isFinite(parsed)) return AUDIT_EXPORT_MAX_ROWS;
  return Math.min(AUDIT_EXPORT_MAX_ROWS, Math.max(1, Math.floor(parsed)));
}

/**
 * Rotas REST do Log Centralizado de Auditoria (`/api/audit*`):
 * - RBAC estrito: somente `admin` (`403` para outros perfis)
 * - Append-only estrito: métodos != `GET` retornam `405` + `Allow: GET`
 * - `GET /api/audit` (filtros + paginação + stats)
 * - `GET /api/audit/meta` (facetas)
 * - `GET /api/audit/export?format=csv|xlsx|json&...` (com auto-auditoria `audit.export`)
 */
export async function handleAuditRoutes(params: HandleAuditRoutesParams): Promise<boolean> {
  const { res, urlObj, pathname, method, currentUser, appDb, auditCtx } = params;

  if (pathname !== '/api/audit' && !pathname.startsWith('/api/audit/')) {
    return false;
  }

  // 1. RBAC estrito: apenas Admin
  if (!currentUser || !currentUser.active || currentUser.role !== 'admin') {
    sendSecureJson(res, 403, {
      erro: 'Apenas o Admin tem acesso ao Log Centralizado de Auditoria.',
    });
    return true;
  }

  // 2. Append-only: bloqueia qualquer mutação (POST/PUT/PATCH/DELETE)
  if (method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendSecureJson(res, 405, {
      erro: 'O Log Centralizado de Auditoria é somente leitura (append-only). Operações de criação, edição ou exclusão não são permitidas.',
    });
    return true;
  }

  try {
    // 3. GET /api/audit
    if (pathname === '/api/audit') {
      const filters = parseFiltersFromSearchParams(urlObj.searchParams);
      const result = queryAuditLogs(appDb.db, filters);
      sendSecureJson(res, 200, result);
      return true;
    }

    // 4. GET /api/audit/meta
    if (pathname === '/api/audit/meta') {
      const meta = getAuditMeta(appDb.db);
      sendSecureJson(res, 200, meta);
      return true;
    }

    // 5. GET /api/audit/export?format=csv|xlsx|json&...
    if (pathname === '/api/audit/export') {
      const rawFormat = (urlObj.searchParams.get('format') || '').trim().toLowerCase();
      if (!isAuditExportFormat(rawFormat)) {
        sendSecureJson(res, 400, {
          erro: 'Formato de exportação inválido. Utilize "csv", "xlsx" ou "json".',
        });
        return true;
      }

      const filters = parseFiltersFromSearchParams(urlObj.searchParams);
      const limit = parseExportLimit(urlObj.searchParams.get('limit'));
      const { items, totalMatching, truncated } = listAuditLogsForExport(
        appDb.db,
        filters,
        limit
      );

      const exportedAtDate = new Date();
      const exportContext: AuditExportContext = {
        exportedAt: exportedAtDate.toISOString(),
        exportedBy: {
          userId: currentUser.id,
          username: currentUser.username,
          displayName: currentUser.displayName,
          role: currentUser.role,
        },
        filters,
        totalMatching,
        truncated,
      };

      const filename = buildAuditExportFilename(rawFormat, exportedAtDate);
      let payloadBuffer: Buffer;
      let contentType: string;

      if (rawFormat === 'csv') {
        payloadBuffer = Buffer.from(buildAuditCsv(items), 'utf-8');
        contentType = 'text/csv; charset=utf-8';
      } else if (rawFormat === 'xlsx') {
        payloadBuffer = await buildAuditXlsx(items, exportContext);
        contentType =
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      } else {
        payloadBuffer = Buffer.from(buildAuditJson(items, exportContext), 'utf-8');
        contentType = 'application/json; charset=utf-8';
      }

      // Enriquecimento para auto-auditoria (audit.export)
      if (auditCtx) {
        auditCtx.setAction('audit.export', 'audit');
        auditCtx.setResource({
          type: 'audit_export',
          label: rawFormat.toUpperCase(),
        });
        auditCtx.setSummary(
          `Exportou ${items.length} registro(s) de auditoria em ${rawFormat.toUpperCase()}${
            truncated ? ' (truncado)' : ''
          }`
        );
        auditCtx.mergeMetadata({
          format: rawFormat,
          exportedCount: items.length,
          totalMatching,
          truncated,
          limit,
          filters,
        });
      }

      res.statusCode = 200;
      applyAuditSecurityHeaders(res);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(payloadBuffer.length));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
      );
      res.setHeader('X-Audit-Export-Count', String(items.length));
      res.setHeader('X-Audit-Export-Total', String(totalMatching));
      res.setHeader('X-Audit-Export-Truncated', truncated ? 'true' : 'false');
      res.end(payloadBuffer);
      return true;
    }

    sendSecureJson(res, 404, { erro: 'Rota de auditoria não encontrada.' });
    return true;
  } catch (err: any) {
    if (!res.headersSent) {
      sendSecureJson(res, 500, {
        erro: err?.message || 'Erro interno no Log Centralizado de Auditoria.',
      });
    } else {
      res.end();
    }
    return true;
  }
}
