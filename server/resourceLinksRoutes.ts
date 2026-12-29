import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppDatabase, PublicUser } from './db.ts';
import type { AuditRequestContext } from './auditLog.ts';
import {
  buildQuarantineAuditMetadata,
  buildQuarantineAuditSummary,
} from './auditCatalog.ts';
import {
  openQuarantinedFileReadStream,
  QUARANTINE_VIEW_CSP,
  QuarantineError,
  readQuarantinedTextPreview,
  validateQuarantineEnvelope,
} from './quarantine.ts';
import {
  createResourceLink,
  deleteResourceLinkById,
  getResourceLinkPreview,
  getResourceLinksCatalog,
  listResourceLinksForEntity,
  resolveResourceLinkFileForStream,
  ResourceLinkError,
  type ResolvedStreamFile,
} from './resourceLinks.ts';

function safeDecodeId(rawId: string): string {
  try {
    const decoded = decodeURIComponent(rawId).trim();
    if (!decoded) {
      throw new ResourceLinkError(400, 'Identificador inválido.');
    }
    return decoded;
  } catch (err) {
    if (err instanceof ResourceLinkError) throw err;
    throw new ResourceLinkError(400, 'Identificador inválido.');
  }
}

async function readObjectBody(
  req: IncomingMessage,
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<any>
): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch (err: any) {
    throw new ResourceLinkError(400, err?.message || 'JSON inválido no corpo da requisição.');
  }
  if (body === undefined || body === null) {
    return {};
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new ResourceLinkError(400, 'Corpo da requisição deve ser um objeto JSON.');
  }
  return body as Record<string, unknown>;
}

function applyContextualSecurityHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendSecureJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  applyContextualSecurityHeaders(res);
  res.end(JSON.stringify(data));
}

function isActiveInlineContent(fileName: string, mimeType: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  const lowerName = (fileName || '').toLowerCase();
  return (
    lowerMime.includes('svg') ||
    lowerMime.includes('html') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('javascript') ||
    lowerMime.includes('ecmascript') ||
    /\.(svg|html|htm|xml|xhtml|js|mjs|cjs)$/i.test(lowerName)
  );
}

function buildSafeContentDisposition(
  action: 'view' | 'download',
  rawFilename: string
): string {
  const displayName = (rawFilename || 'arquivo').replace(/[\r\n\0]/g, '_');
  const safeAsciiName =
    displayName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]|["\\;]/g, '_')
      .trim() || 'arquivo';
  const safeEncodedName = encodeURIComponent(displayName);
  const dispositionType = action === 'view' ? 'inline' : 'attachment';
  return `${dispositionType}; filename="${safeAsciiName}"; filename*=UTF-8''${safeEncodedName}`;
}

function streamResourceLinkFileResponse(
  req: IncomingMessage,
  res: ServerResponse,
  file: ResolvedStreamFile,
  action: 'view' | 'download'
): void {
  req.setTimeout?.(0);
  const displayName = file.name || file.originalName || 'arquivo';

  if (file.isQuarantined) {
    if (action === 'view') {
      try {
        const text = readQuarantinedTextPreview(file.diskPath, displayName, file.sizeBytes);
        const textBuf = Buffer.from(text, 'utf-8');
        res.statusCode = 200;
        applyContextualSecurityHeaders(res);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Length', String(textBuf.length));
        res.setHeader('Content-Security-Policy', QUARANTINE_VIEW_CSP);
        res.setHeader('Content-Disposition', buildSafeContentDisposition('view', displayName));
        res.end(textBuf);
      } catch (err: any) {
        if (err instanceof QuarantineError) {
          sendSecureJson(res, err.status, {
            erro: err.message,
            ...(err.code ? { code: err.code } : {}),
          });
        } else {
          sendSecureJson(res, 500, { erro: 'Erro ao inspecionar arquivo em quarentena.' });
        }
      }
      return;
    }

    try {
      const { payloadSize } = validateQuarantineEnvelope(file.diskPath);
      const stream = openQuarantinedFileReadStream(file.diskPath);
      res.statusCode = 200;
      applyContextualSecurityHeaders(res);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(payloadSize));
      res.setHeader('Content-Disposition', buildSafeContentDisposition('download', displayName));
      stream.on('error', () => {
        if (!res.headersSent) {
          sendSecureJson(res, 500, { erro: 'Erro ao ler o arquivo em quarentena.' });
        } else {
          res.end();
        }
      });
      stream.pipe(res);
    } catch (err: any) {
      if (err instanceof QuarantineError) {
        sendSecureJson(res, err.status, {
          erro: err.message,
          ...(err.code ? { code: err.code } : {}),
        });
      } else {
        sendSecureJson(res, 500, { erro: 'Erro ao ler o arquivo em quarentena.' });
      }
    }
    return;
  }

  const mime = file.mimeType || 'application/octet-stream';
  const statSize = fs.statSync(file.diskPath).size;

  res.statusCode = 200;
  applyContextualSecurityHeaders(res);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', String(statSize));
  res.setHeader('Content-Disposition', buildSafeContentDisposition(action, displayName));

  if (action === 'view' && isActiveInlineContent(displayName, mime)) {
    res.setHeader('Content-Security-Policy', 'sandbox');
  }

  const stream = fs.createReadStream(file.diskPath);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendSecureJson(res, 500, { erro: 'Erro ao ler o arquivo vinculado.' });
    } else {
      res.end();
    }
  });
  stream.pipe(res);
}

export async function handleResourceLinksRoutes(params: {
  req: IncomingMessage;
  res: ServerResponse;
  urlObj: URL;
  pathname: string;
  method: string;
  currentUser: PublicUser;
  appDb: AppDatabase;
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<any>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  auditCtx?: AuditRequestContext;
}): Promise<boolean> {
  const { req, res, urlObj, pathname, method, currentUser, appDb, readJsonBody, auditCtx } =
    params;

  if (pathname !== '/api/resource-links' && !pathname.startsWith('/api/resource-links/')) {
    return false;
  }

  try {
    // 1. GET /api/resource-links/catalog?type=all|note|file|folder&search=...&folderId=...
    if (pathname === '/api/resource-links/catalog' && method === 'GET') {
      const type = urlObj.searchParams.get('type');
      const search = urlObj.searchParams.get('search');
      const folderId = urlObj.searchParams.get('folderId');
      const catalog = getResourceLinksCatalog(appDb, currentUser, { type, search, folderId });
      sendSecureJson(res, 200, catalog);
      return true;
    }

    // 2. GET /api/resource-links?entityType=...&entityId=...
    if (pathname === '/api/resource-links' && method === 'GET') {
      const entityType = urlObj.searchParams.get('entityType');
      const entityId = urlObj.searchParams.get('entityId');
      const links = listResourceLinksForEntity(appDb.db, currentUser, entityType, entityId);
      sendSecureJson(res, 200, { links });
      return true;
    }

    // 3. POST /api/resource-links
    if (pathname === '/api/resource-links' && method === 'POST') {
      const body = await readObjectBody(req, readJsonBody);
      const link = createResourceLink(appDb.db, currentUser, body);
      if (auditCtx && (link.isQuarantine || link.isQuarantined)) {
        auditCtx.setResource({ type: 'resource_link', id: link.id, label: link.title });
        auditCtx.mergeMetadata(
          buildQuarantineAuditMetadata({
            isQuarantine: Boolean(link.isQuarantine),
            isQuarantined: Boolean(link.isQuarantined),
            extra: { resourceType: link.resourceType, resourceId: link.resourceId },
          })
        );
        auditCtx.setSummary(buildQuarantineAuditSummary('resource_link_create', link.title));
      }
      sendSecureJson(res, 201, { link });
      return true;
    }

    // 4. GET /api/resource-links/:linkId/preview?subFolderId=...
    const previewMatch = pathname.match(/^\/api\/resource-links\/([^/]+)\/preview$/);
    if (previewMatch && method === 'GET') {
      const linkId = safeDecodeId(previewMatch[1]);
      const subFolderId = urlObj.searchParams.get('subFolderId');
      const preview = getResourceLinkPreview(appDb.db, currentUser, linkId, subFolderId);
      sendSecureJson(res, 200, preview);
      return true;
    }

    // 5. GET /api/resource-links/:linkId/file/view | /download?fileId=...&confirmQuarantine=1
    const fileStreamMatch = pathname.match(/^\/api\/resource-links\/([^/]+)\/file\/(view|download)$/);
    if (fileStreamMatch && method === 'GET') {
      const linkId = safeDecodeId(fileStreamMatch[1]);
      const action = fileStreamMatch[2] as 'view' | 'download';
      const fileId = urlObj.searchParams.get('fileId');
      const confirmQuarantine = urlObj.searchParams.get('confirmQuarantine') === '1';
      const resolvedFile = resolveResourceLinkFileForStream(appDb, currentUser, linkId, fileId, {
        action,
        confirmQuarantine,
      });
      if (auditCtx && resolvedFile.isQuarantined) {
        auditCtx.setResource({
          type: 'file',
          id: resolvedFile.id,
          label: resolvedFile.name || resolvedFile.originalName,
        });
        auditCtx.mergeMetadata(
          buildQuarantineAuditMetadata({
            isQuarantined: true,
            sha256: resolvedFile.sha256,
            originalExtension: resolvedFile.originalExtension,
            ...(action === 'download' ? { confirmQuarantine } : {}),
            extra: { linkId, sizeBytes: resolvedFile.sizeBytes },
          })
        );
        auditCtx.setSummary(
          buildQuarantineAuditSummary(
            action === 'download' ? 'resource_link_download' : 'resource_link_view',
            resolvedFile.name || resolvedFile.originalName
          )
        );
      }
      streamResourceLinkFileResponse(req, res, resolvedFile, action);
      return true;
    }

    // 6. DELETE /api/resource-links/:linkId
    const itemMatch = pathname.match(/^\/api\/resource-links\/([^/]+)$/);
    if (itemMatch && method === 'DELETE') {
      const linkId = safeDecodeId(itemMatch[1]);
      deleteResourceLinkById(appDb.db, currentUser, linkId);
      sendSecureJson(res, 200, { ok: true });
      return true;
    }

    sendSecureJson(res, 404, { erro: 'Rota de vínculos não encontrada.' });
    return true;
  } catch (err: any) {
    if (err instanceof ResourceLinkError) {
      sendSecureJson(res, err.status, {
        erro: err.message,
        ...(err.code ? { code: err.code } : {}),
        ...(err.extra || {}),
      });
      return true;
    }
    sendSecureJson(res, 500, { erro: err?.message || 'Erro interno nos vínculos de recursos.' });
    return true;
  }
}
