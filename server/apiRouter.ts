import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Plugin } from 'vite';
import {
  AppDatabase,
  ShareOperationError,
  TaskError,
  validateWhatsappPermissions,
  type PublicUser,
  type StoredShareLinkRow,
} from './db.ts';
import { handleGestaoRoutes } from './gestaoRoutes.ts';
import { handleResourceLinksRoutes } from './resourceLinksRoutes.ts';
import { buildDashboardSummary } from './dashboardService.ts';
import {
  isValidTaskStatus,
  type TaskStatus,
  type UpdateAssignedTaskInput,
} from '../src/types/assignedTask.ts';
import {
  clearAuthCookie,
  extractTokenFromRequest,
  setAuthCookie,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
  type UserRole,
  OPERATOR_ALLOWED_TEMPLATE_IDS,
  formatOperatorReportTitle,
} from './auth.ts';
import {
  computeShareGrantExpiryMs,
  generateGrantNonce,
  getCanonicalClientIp,
  getDisplayClientIp,
  hashShareToken,
  signShareGrant,
  verifyShareGrant,
  type ShareGrantPayload,
} from './shareGrant.ts';
import {
  makeShareRateLimitKey,
  ShareRateLimiter,
  type ShareRateLimitOptions,
} from './shareRateLimit.ts';
import {
  computeShareLinkStatus,
  isValidShareTokenFormat,
  SHARE_PASSWORD_MAX_LENGTH,
  validateCreateShareLinkInput,
  type SharedFilePayload,
  type SharedFolderPayload,
  type ShareMetaResponse,
  type SharePermissions,
  type ShareUnlockResponse,
} from '../src/types/shareLinks.ts';
import type {
  CreateGeneratedBaseMetadata,
  RenameGeneratedBaseInput,
} from '../src/types/bases.ts';
import { atenderArgus } from './argusProxy.ts';
import { enforceIpWhitelist, extractClientIp, getAllowedIpsFromEnv, isIpAllowed } from './ipFilter.ts';
import { criarIntegracaoBenCalls } from './integracaoBenCalls.ts';
import {
  attachAuditHook,
  AutosaveDeduplicator,
  createAuditRequestContext,
  sanitizeSenhasRequestMetadata,
} from './auditLog.ts';
import {
  buildQuarantineAuditMetadata,
  buildQuarantineAuditSummary,
} from './auditCatalog.ts';
import {
  isBlockedFileExtension,
  normalizeFilenameExtension,
  openQuarantinedFileReadStream,
  QUARANTINE_VIEW_CSP,
  QuarantineError,
  readQuarantinedTextPreview,
  resolveSafeQuarantineFilePath,
  streamUploadToQuarantineFile,
  validateQuarantineEnvelope,
} from './quarantine.ts';
import { handleAuditRoutes } from './auditRoutes.ts';
import { validarConfig } from './ranking/config.ts';
import { chavesDoAmbiente, gerarComentarios, limparEntrada, provedoresDoAmbiente, type Provedor } from './ranking/ia.ts';
import type { ConfigRanking } from './ranking/tipos.ts';
import { criarCofre, type Cofre } from './senhas/cripto.ts';
import { ErroSenhas, SenhasServico } from './senhas/servico.ts';
import {
  NOVO_COLABORADOR_CATALOG_STATE_KEY,
  getDefaultNovoColaboradorCatalog,
  sanitizeNovoColaboradorCatalog,
  validateNovoColaboradorCatalogPayload,
} from '../src/utils/novoColaboradorItems.ts';

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB (para mapas/relatórios grandes)
// O mapa do WhatsApp guarda 12 meses de histórico: com ~50 eventos por dia passa de 5 MB
const MAX_WHATSAPP_BODY_BYTES = 30 * 1024 * 1024;
const MAX_BASE_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB para bases CSV consolidadas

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

function isActiveInlineContent(displayName: string, mime: string): boolean {
  const lowerMime = (mime || '').toLowerCase();
  const lowerName = (displayName || '').toLowerCase();
  return (
    lowerMime.includes('svg') ||
    lowerMime.includes('html') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('javascript') ||
    lowerMime.includes('ecmascript') ||
    lowerName.endsWith('.svg') ||
    lowerName.endsWith('.html') ||
    lowerName.endsWith('.htm') ||
    lowerName.endsWith('.xml') ||
    lowerName.endsWith('.xhtml') ||
    lowerName.endsWith('.js') ||
    lowerName.endsWith('.mjs') ||
    lowerName.endsWith('.cjs')
  );
}

function streamUploadToFile(
  req: IncomingMessage,
  targetFilePath: string,
  maxBytes?: number
): Promise<{ size: number }> {
  return new Promise((resolve, reject) => {
    let bytesWritten = 0;
    const writeStream = fs.createWriteStream(targetFilePath);

    req.on('data', (chunk: Buffer) => {
      bytesWritten += chunk.length;
      if (maxBytes !== undefined && bytesWritten > maxBytes) {
        req.destroy();
        writeStream.destroy();
        try {
          if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
        } catch {}
        reject(new Error('Tamanho do arquivo excede o limite permitido.'));
        return;
      }
      writeStream.write(chunk);
    });

    req.on('end', () => {
      writeStream.end(() => {
        resolve({ size: bytesWritten });
      });
    });

    req.on('error', (err) => {
      writeStream.destroy();
      try {
        if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
      } catch {}
      reject(err);
    });

    writeStream.on('error', (err) => {
      try {
        if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
      } catch {}
      reject(err);
    });
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function getErrorStatus(err: unknown, fallback: number): number {
  if (err instanceof ShareOperationError) return err.status;
  if (err instanceof TaskError) return err.statusCode;
  if (err && typeof err === 'object') {
    if (typeof (err as any).status === 'number') return (err as any).status;
    if (typeof (err as any).statusCode === 'number') return (err as any).statusCode;
  }
  return fallback;
}

function applyShareSecurityHeaders(res: ServerResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
}

function sendShareJson(
  res: ServerResponse,
  status: number,
  data: unknown,
  extraHeaders?: Record<string, string>
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  applyShareSecurityHeaders(res);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(data));
}

function buildSharedNoteTxtFilename(title: string): string {
  const slug =
    (title || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'anotacao';
  return `${slug}.txt`;
}

function validateShareGrantRequest(
  req: IncomingMessage,
  res: ServerResponse,
  appDb: AppDatabase,
  rawToken: string
): { link: StoredShareLinkRow; grant: ShareGrantPayload } | null {
  if (!isValidShareTokenFormat(rawToken)) {
    sendShareJson(res, 404, {
      erro: 'Link de compartilhamento não encontrado.',
      code: 'not_found',
    });
    return null;
  }

  // Exige EXCLUSIVAMENTE o header x-share-grant (ignora ?grant= na query string)
  const rawGrantHeader = req.headers['x-share-grant'];
  const grantToken =
    typeof rawGrantHeader === 'string'
      ? rawGrantHeader.trim()
      : Array.isArray(rawGrantHeader)
      ? (rawGrantHeader[0] || '').trim()
      : '';

  if (!grantToken) {
    sendShareJson(res, 401, {
      erro: 'Autorização de acesso ausente. Desbloqueie o link novamente.',
      code: 'grant_required',
    });
    return null;
  }

  const grant = verifyShareGrant(grantToken);
  if (!grant) {
    sendShareJson(res, 401, {
      erro: 'Autorização de acesso inválida ou expirada. Desbloqueie o link novamente.',
      code: 'grant_invalid',
    });
    return null;
  }

  const link = appDb.getShareLinkById(grant.linkId);
  if (!link) {
    sendShareJson(res, 404, {
      erro: 'Link de compartilhamento não encontrado.',
      code: 'not_found',
    });
    return null;
  }

  const matchesToken =
    link.customSlug !== null
      ? rawToken.toLowerCase() === link.customSlug &&
        hashShareToken(link.customSlug) === link.tokenHash
      : hashShareToken(rawToken) === link.tokenHash;

  const canonicalIp = getCanonicalClientIp(req);
  if (
    !matchesToken ||
    grant.tokenHashPrefix !== link.tokenHash.slice(0, 16) ||
    grant.clientIp !== canonicalIp
  ) {
    sendShareJson(res, 401, {
      erro: 'Autorização de acesso inválida para este dispositivo ou link.',
      code: 'grant_invalid',
    });
    return null;
  }

  if (link.revokedAt) {
    sendShareJson(res, 410, {
      erro: 'Este link de compartilhamento foi revogado.',
      code: 'revoked',
    });
    return null;
  }

  if (link.expiresAt) {
    const expMs = Date.parse(link.expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      sendShareJson(res, 410, {
        erro: 'Este link de compartilhamento expirou.',
        code: 'expired',
      });
      return null;
    }
  }

  if (link.mode === 'one_time' && !link.usedAt) {
    sendShareJson(res, 401, {
      erro: 'Autorização inválida para link ainda não desbloqueado.',
      code: 'grant_invalid',
    });
    return null;
  }

  if (link.resourceType !== grant.resourceType || link.resourceId !== grant.resourceId) {
    sendShareJson(res, 401, {
      erro: 'Autorização de acesso inconsistente.',
      code: 'grant_invalid',
    });
    return null;
  }

  return { link, grant };
}

function streamSharedFileResponse(
  req: IncomingMessage,
  res: ServerResponse,
  payload: SharedFilePayload,
  filePath: string,
  action: 'view' | 'download',
  options?: { confirmQuarantine?: boolean }
): void {
  req.setTimeout?.(0);
  const displayName = payload.name || payload.originalName || 'arquivo';

  if (payload.isQuarantined) {
    if (action === 'view') {
      try {
        const text = readQuarantinedTextPreview(filePath, displayName, payload.sizeBytes);
        const textBuf = Buffer.from(text, 'utf-8');
        res.statusCode = 200;
        applyShareSecurityHeaders(res);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Length', String(textBuf.length));
        res.setHeader('Content-Security-Policy', QUARANTINE_VIEW_CSP);
        res.setHeader('Content-Disposition', buildSafeContentDisposition('view', displayName));
        res.end(textBuf);
      } catch (err: any) {
        if (err instanceof QuarantineError) {
          sendShareJson(res, err.status, {
            erro: err.message,
            ...(err.code ? { code: err.code } : {}),
          });
        } else {
          sendShareJson(res, 500, { erro: 'Erro ao inspecionar arquivo em quarentena.' });
        }
      }
      return;
    }

    if (!options?.confirmQuarantine) {
      sendShareJson(res, 400, {
        erro: 'Confirmação de risco obrigatória para baixar arquivo em quarentena (?confirmQuarantine=1).',
        code: 'quarantine_confirmation_required',
      });
      return;
    }

    try {
      const { payloadSize } = validateQuarantineEnvelope(filePath);
      const stream = openQuarantinedFileReadStream(filePath);
      res.statusCode = 200;
      applyShareSecurityHeaders(res);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(payloadSize));
      res.setHeader('Content-Disposition', buildSafeContentDisposition('download', displayName));
      stream.on('error', () => {
        if (!res.headersSent) {
          sendShareJson(res, 500, { erro: 'Erro ao ler o arquivo em quarentena.' });
        } else {
          res.end();
        }
      });
      stream.pipe(res);
    } catch (err: any) {
      if (err instanceof QuarantineError) {
        sendShareJson(res, err.status, {
          erro: err.message,
          ...(err.code ? { code: err.code } : {}),
        });
      } else {
        sendShareJson(res, 500, { erro: 'Erro ao ler o arquivo em quarentena.' });
      }
    }
    return;
  }

  const mime = payload.mimeType || 'application/octet-stream';
  const statSize = fs.statSync(filePath).size;

  res.statusCode = 200;
  applyShareSecurityHeaders(res);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', String(statSize));
  res.setHeader('Content-Disposition', buildSafeContentDisposition(action, displayName));

  if (action === 'view' && isActiveInlineContent(displayName, mime)) {
    res.setHeader('Content-Security-Policy', 'sandbox');
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      sendShareJson(res, 500, { erro: 'Erro ao ler o arquivo compartilhado.' });
    } else {
      res.end();
    }
  });
  stream.pipe(res);
}

function readJsonBody(req: IncomingMessage & { body?: unknown }, limite = MAX_BODY_BYTES): Promise<any> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        let parsed = req.body ? JSON.parse(req.body) : {};
        if (typeof parsed === 'string') {
          try {
            parsed = JSON.parse(parsed);
          } catch {
            // mantém como string se não for JSON válido
          }
        }
        return Promise.resolve(parsed);
      } catch {
        return Promise.resolve({});
      }
    }
    return Promise.resolve(req.body || {});
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > limite) {
        reject(new Error('Payload excede o limite permitido.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim();
        let parsed = raw ? JSON.parse(raw) : {};
        if (typeof parsed === 'string') {
          try {
            parsed = JSON.parse(parsed);
          } catch {
            // mantém como string se não for JSON válido
          }
        }
        resolve(parsed);
      } catch {
        reject(new Error('JSON inválido no corpo da requisição.'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthenticatedUser(req: IncomingMessage, appDb: AppDatabase, urlObj?: URL): PublicUser | null {
  let token = extractTokenFromRequest(req);
  if (!token && urlObj) {
    token = urlObj.searchParams.get('token') || null;
  }
  if (!token) return null;
  const payload = verifyAuthToken(token);
  if (!payload) return null;
  const user = appDb.getUserById(payload.userId);
  if (!user || !user.active) return null;
  return user;
}

export function createApiHandler(
  appDb: AppDatabase,
  options?: {
    enforceIp?: boolean;
    integracao?: ReturnType<typeof criarIntegracaoBenCalls>;
    /** Testes trocam as IAs reais por provedores falsos */
    rankingIa?: { provedores?: (ia: ConfigRanking['ia']) => Provedor[] };
    /** Testes passam um cofre com chave própria; null = gerador de senhas desligado */
    senhasCofre?: Cofre | null;
    /** Rate limiter configurável para links de compartilhamento com senha */
    shareRateLimit?: ShareRateLimiter | ShareRateLimitOptions;
  }
) {
  const shouldEnforceIp = options?.enforceIp ?? true;
  // Integração com o BenCalls (server/integracaoBenCalls.ts): desligada sem BENCALLS_SEGREDO
  const integracao = options?.integracao ?? criarIntegracaoBenCalls(appDb);
  // Gerador de senhas (server/senhas): desligado sem SENHAS_CHAVE
  const senhas = new SenhasServico(appDb.db, options?.senhasCofre !== undefined ? options.senhasCofre : criarCofre());
  const provedoresDoRanking = options?.rankingIa?.provedores ?? ((ia: ConfigRanking['ia']) => provedoresDoAmbiente(ia));
  const shareRateLimiter =
    options?.shareRateLimit instanceof ShareRateLimiter
      ? options.shareRateLimit
      : new ShareRateLimiter(options?.shareRateLimit);
  const autosaveDeduplicator = new AutosaveDeduplicator();

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    if (!pathname.startsWith('/api')) {
      return false;
    }

    const method = (req.method || 'GET').toUpperCase();
    const auditCtx = createAuditRequestContext(req, urlObj, method);
    attachAuditHook(appDb.db, req, res, auditCtx, { autosaveDeduplicator });

    if (shouldEnforceIp) {
      if (!isIpAllowed(extractClientIp(req), getAllowedIpsFromEnv())) {
        auditCtx.markIpBlocked(true);
        enforceIpWhitelist(req, res);
        return true;
      }
    }

    try {
      // 1. Healthcheck
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, timestamp: new Date().toISOString() });
        return true;
      }

      // 1.1 Integração: o BenCalls avisa os chamados de WhatsApp (autenticado pela assinatura, sem login)
      if (pathname === '/api/integracoes/bencalls/eventos' && method === 'POST') {
        auditCtx.setActor({ displayName: 'Integração BenCalls', role: 'system' });
        await integracao.receber(req, res);
        return true;
      }

      // 2. Auth: Login
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');

        if (!username || !password) {
          auditCtx.setActor({ username: username || null, role: 'anonymous' });
          sendJson(res, 400, { erro: 'Informe o usuário e a senha.' });
          return true;
        }

        const user = appDb.authenticateUser(username, password);
        if (!user) {
          auditCtx.setActor({ username, role: 'anonymous' });
          sendJson(res, 401, { erro: 'Usuário ou senha inválidos (ou conta desativada).' });
          return true;
        }

        auditCtx.setActor(user);
        const token = signAuthToken({ id: user.id, username: user.username, role: user.role });
        setAuthCookie(res, token);
        sendJson(res, 200, { user, token });
        return true;
      }

      // 3. Auth: Logout
      if (pathname === '/api/auth/logout' && method === 'POST') {
        let logoutUser: PublicUser | null = null;
        try {
          logoutUser = getAuthenticatedUser(req, appDb, urlObj);
        } catch {
          logoutUser = null;
        }
        if (logoutUser) {
          auditCtx.setActor(logoutUser);
        } else {
          auditCtx.setActor({ role: 'anonymous' });
        }
        clearAuthCookie(res);
        sendJson(res, 200, { ok: true });
        return true;
      }

      // 4. Auth: Me
      if (pathname === '/api/auth/me' && method === 'GET') {
        const user = getAuthenticatedUser(req, appDb, urlObj);
        if (!user) {
          sendJson(res, 401, { erro: 'Não autenticado.' });
          return true;
        }
        sendJson(res, 200, { user });
        return true;
      }

      // 4.05 Rotas públicas de compartilhamento (/api/share/*) — protegidas pela whitelist de IP, SEM login obrigatório
      if (pathname.startsWith('/api/share/')) {
        try {
          const shareSessionUser = getAuthenticatedUser(req, appDb);
          if (shareSessionUser) {
            auditCtx.setActor(shareSessionUser);
          } else {
            auditCtx.setActor({ role: 'anonymous' });
          }
        } catch {
          auditCtx.setActor({ role: 'anonymous' });
        }
        const shareRest = pathname.slice('/api/share/'.length);
        const shareParts = shareRest.split('/').filter(Boolean);
        let rawToken = '';
        try {
          rawToken = decodeURIComponent(shareParts[0] || '');
        } catch {
          rawToken = shareParts[0] || '';
        }

        // GET /api/share/:token — Somente leitura (anti-prefetch), sem vazar conteúdo/título/autor
        if (shareParts.length === 1 && method === 'GET') {
          if (!isValidShareTokenFormat(rawToken)) {
            sendShareJson(res, 404, {
              erro: 'Link de compartilhamento não encontrado.',
              code: 'not_found',
            });
            return true;
          }

          const link = appDb.resolveShareLinkByToken(rawToken);
          if (!link) {
            sendShareJson(res, 404, {
              erro: 'Link de compartilhamento não encontrado.',
              code: 'not_found',
            });
            return true;
          }

          const status = computeShareLinkStatus({
            revokedAt: link.revokedAt,
            usedAt: link.usedAt,
            expiresAt: link.expiresAt,
            mode: link.mode,
          });
          if (status === 'revoked') {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento foi revogado.',
              code: 'revoked',
            });
            return true;
          }
          if (status === 'used') {
            sendShareJson(res, 410, {
              erro: 'Este link de uso único já foi utilizado.',
              code: 'used',
            });
            return true;
          }
          if (status === 'expired') {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento expirou.',
              code: 'expired',
            });
            return true;
          }

          if (link.resourceType === 'note') {
            if (!appDb.getSharedNotePayload(link.resourceId)) {
              sendShareJson(res, 410, {
                erro: 'A anotação compartilhada não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }
          } else if (link.resourceType === 'folder') {
            if (!appDb.getSharedFolderMetaForShare(link.resourceId)) {
              sendShareJson(res, 410, {
                erro: 'A pasta compartilhada não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }
          } else {
            const fileInfo = appDb.getSharedFileForShare(link.resourceId);
            if (!fileInfo || !appDb.resolveSharedFileDiskPath(fileInfo.storagePath, fileInfo.isQuarantined)) {
              sendShareJson(res, 410, {
                erro: 'O arquivo compartilhado não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }
          }

          const meta: ShareMetaResponse = {
            mode: link.mode,
            resourceType: link.resourceType,
            permissions: {
              allowRead: link.allowRead,
              allowCopy: link.allowCopy,
              allowDownload: link.allowDownload,
            },
            expiresAt: link.expiresAt,
            createdAt: link.createdAt,
          };
          sendShareJson(res, 200, meta);
          return true;
        }

        // POST /api/share/:token/unlock
        if (shareParts.length === 2 && shareParts[1] === 'unlock' && method === 'POST') {
          if (!isValidShareTokenFormat(rawToken)) {
            sendShareJson(res, 404, {
              erro: 'Link de compartilhamento não encontrado.',
              code: 'not_found',
            });
            return true;
          }

          const link = appDb.resolveShareLinkByToken(rawToken);
          if (!link) {
            sendShareJson(res, 404, {
              erro: 'Link de compartilhamento não encontrado.',
              code: 'not_found',
            });
            return true;
          }

          const canonicalTokenHash = link.tokenHash;
          auditCtx.setResource({ type: link.resourceType, id: link.resourceId });
          auditCtx.mergeMetadata({ linkId: link.id, mode: link.mode });

          const canonicalIp = getCanonicalClientIp(req);
          const displayIp = getDisplayClientIp(req);

          if (link.mode === 'one_time') {
            // Lookup opcional de sessão sem urlObj e sem falhar caso ausente/inválido
            let optionalUser: PublicUser | null = null;
            try {
              optionalUser = getAuthenticatedUser(req, appDb);
            } catch {
              optionalUser = null;
            }

            try {
              const consumed = appDb.consumeOneTimeShareLink(canonicalTokenHash, {
                userId: optionalUser?.id ?? null,
                clientIp: displayIp,
              });
              const nowMs = Date.now();
              const expMs = computeShareGrantExpiryMs('one_time', consumed.link.expiresAt, nowMs);
              const permissions: SharePermissions = {
                allowRead: consumed.link.allowRead,
                allowCopy: consumed.link.allowCopy,
                allowDownload: consumed.link.allowDownload,
              };
              const grantToken = signShareGrant({
                v: 1,
                linkId: consumed.link.id,
                tokenHashPrefix: canonicalTokenHash.slice(0, 16),
                mode: 'one_time',
                resourceType: consumed.link.resourceType,
                resourceId: consumed.link.resourceId,
                permissions,
                clientIp: canonicalIp,
                nonce: generateGrantNonce(),
                iat: nowMs,
                exp: expMs,
              });

              const response: ShareUnlockResponse = {
                grantToken,
                grantExpiresAt: new Date(expMs).toISOString(),
                mode: 'one_time',
                resourceType: consumed.link.resourceType,
                permissions,
                ...(consumed.note ? { note: consumed.note } : {}),
                ...(consumed.file ? { file: consumed.file } : {}),
                ...(consumed.folder ? { folder: consumed.folder } : {}),
              };
              sendShareJson(res, 200, response);
            } catch (err: any) {
              if (err instanceof ShareOperationError) {
                sendShareJson(res, err.status, {
                  erro: err.message,
                  ...(err.code ? { code: err.code } : {}),
                });
              } else {
                sendShareJson(res, 500, { erro: err.message || 'Erro ao desbloquear link.' });
              }
            }
            return true;
          }

          // Modo 'password'
          const status = computeShareLinkStatus({
            revokedAt: link.revokedAt,
            usedAt: link.usedAt,
            expiresAt: link.expiresAt,
            mode: link.mode,
          });
          if (status === 'revoked') {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento foi revogado.',
              code: 'revoked',
            });
            return true;
          }
          if (status === 'expired') {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento expirou.',
              code: 'expired',
            });
            return true;
          }

          // Rate limit verificado ANTES do scryptSync
          const rateKey = makeShareRateLimitKey(canonicalIp, canonicalTokenHash);
          const rateCheck = shareRateLimiter.check(rateKey);
          if (!rateCheck.allowed) {
            sendShareJson(
              res,
              429,
              {
                erro: `Muitas tentativas incorretas. Tente novamente em ${rateCheck.retryAfterSeconds} segundos.`,
                code: 'rate_limited',
                retryAfterSeconds: rateCheck.retryAfterSeconds,
              },
              { 'Retry-After': String(rateCheck.retryAfterSeconds) }
            );
            return true;
          }

          let body: any = {};
          if ((req as any).body !== undefined || typeof req.on === 'function') {
            try {
              body = await readJsonBody(req, 16 * 1024);
            } catch {
              sendShareJson(res, 400, {
                erro: 'Corpo da requisição inválido.',
                code: 'password_required',
              });
              return true;
            }
          }

          // Revalidação pós-await (sem TOCTOU): checa rate limit e estado atual do link no SQLite
          const postReadRateCheck = shareRateLimiter.check(rateKey);
          if (!postReadRateCheck.allowed) {
            sendShareJson(
              res,
              429,
              {
                erro: `Muitas tentativas incorretas. Tente novamente em ${postReadRateCheck.retryAfterSeconds} segundos.`,
                code: 'rate_limited',
                retryAfterSeconds: postReadRateCheck.retryAfterSeconds,
              },
              { 'Retry-After': String(postReadRateCheck.retryAfterSeconds) }
            );
            return true;
          }

          const freshLink = appDb.getShareLinkById(link.id);
          if (!freshLink) {
            sendShareJson(res, 404, {
              erro: 'Link de compartilhamento não encontrado.',
              code: 'not_found',
            });
            return true;
          }
          const freshStatus = computeShareLinkStatus({
            revokedAt: freshLink.revokedAt,
            usedAt: freshLink.usedAt,
            expiresAt: freshLink.expiresAt,
            mode: freshLink.mode,
          });
          if (freshStatus === 'revoked') {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento foi revogado.',
              code: 'revoked',
            });
            return true;
          }
          if (freshStatus === 'expired') {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento expirou.',
              code: 'expired',
            });
            return true;
          }

          const password = typeof body?.password === 'string' ? body.password : '';
          if (!password || password.trim().length === 0) {
            sendShareJson(res, 400, {
              erro: 'Informe a senha para desbloquear este link.',
              code: 'password_required',
            });
            return true;
          }

          if (
            password.length > SHARE_PASSWORD_MAX_LENGTH ||
            !freshLink.passwordHash ||
            !verifyPassword(password, freshLink.passwordHash)
          ) {
            shareRateLimiter.recordFailure(rateKey);
            sendShareJson(res, 401, {
              erro: 'Senha incorreta. Tente novamente.',
              code: 'invalid_password',
            });
            return true;
          }

          // Senha válida: limpa contador de falhas desta chave
          shareRateLimiter.reset(rateKey);

          let notePayload = undefined;
          let filePayload = undefined;
          let folderPayload: SharedFolderPayload | undefined = undefined;
          if (freshLink.resourceType === 'note') {
            const loaded = appDb.getSharedNotePayload(freshLink.resourceId);
            if (!loaded) {
              sendShareJson(res, 410, {
                erro: 'A anotação compartilhada não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }
            notePayload = loaded;
          } else if (freshLink.resourceType === 'folder') {
            try {
              folderPayload = appDb.getSharedFolderListingForShare(freshLink.resourceId);
            } catch (err: any) {
              if (err instanceof ShareOperationError) {
                sendShareJson(res, err.status, {
                  erro: err.message,
                  ...(err.code ? { code: err.code } : {}),
                });
                return true;
              }
              throw err;
            }
          } else {
            const loaded = appDb.getSharedFileForShare(freshLink.resourceId);
            if (!loaded || !appDb.resolveSharedFileDiskPath(loaded.storagePath, loaded.isQuarantined)) {
              sendShareJson(res, 410, {
                erro: 'O arquivo compartilhado não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }
            filePayload = loaded.payload;
          }

          const nowMs = Date.now();
          const recorded = appDb.recordPasswordShareAccess(freshLink.id, { clientIp: displayIp }, nowMs);
          if (!recorded) {
            sendShareJson(res, 410, {
              erro: 'Este link de compartilhamento não está mais ativo.',
              code: 'revoked',
            });
            return true;
          }

          const expMs = computeShareGrantExpiryMs('password', freshLink.expiresAt, nowMs);
          const permissions: SharePermissions = {
            allowRead: freshLink.allowRead,
            allowCopy: freshLink.allowCopy,
            allowDownload: freshLink.allowDownload,
          };
          const grantToken = signShareGrant({
            v: 1,
            linkId: freshLink.id,
            tokenHashPrefix: canonicalTokenHash.slice(0, 16),
            mode: 'password',
            resourceType: freshLink.resourceType,
            resourceId: freshLink.resourceId,
            permissions,
            clientIp: canonicalIp,
            nonce: generateGrantNonce(),
            iat: nowMs,
            exp: expMs,
          });

          const response: ShareUnlockResponse = {
            grantToken,
            grantExpiresAt: new Date(expMs).toISOString(),
            mode: 'password',
            resourceType: freshLink.resourceType,
            permissions,
            ...(notePayload ? { note: notePayload } : {}),
            ...(filePayload ? { file: filePayload } : {}),
            ...(folderPayload ? { folder: folderPayload } : {}),
          };
          sendShareJson(res, 200, response);
          return true;
        }

        // GET /api/share/:token/folder?folderId=...
        if (shareParts.length === 2 && shareParts[1] === 'folder' && method === 'GET') {
          const validated = validateShareGrantRequest(req, res, appDb, rawToken);
          if (!validated) return true;
          const { link } = validated;

          if (link.resourceType !== 'folder') {
            sendShareJson(res, 400, {
              erro: 'Este link não corresponde a uma pasta compartilhada.',
            });
            return true;
          }

          if (!link.allowRead && !link.allowDownload) {
            sendShareJson(res, 403, {
              erro: 'Este link não permite acesso aos itens desta pasta.',
              code: 'permission_denied',
            });
            return true;
          }

          const targetFolderId = (urlObj.searchParams.get('folderId') || '').trim() || null;
          try {
            const folder = appDb.getSharedFolderListingForShare(link.resourceId, targetFolderId);
            sendShareJson(res, 200, { folder });
          } catch (err: any) {
            if (err instanceof ShareOperationError) {
              sendShareJson(res, err.status, {
                erro: err.message,
                ...(err.code ? { code: err.code } : {}),
              });
            } else {
              sendShareJson(res, 500, {
                erro: err.message || 'Erro ao carregar pasta compartilhada.',
              });
            }
          }
          return true;
        }

        // GET /api/share/:token/view e GET /api/share/:token/download
        if (
          shareParts.length === 2 &&
          (shareParts[1] === 'view' || shareParts[1] === 'download') &&
          method === 'GET'
        ) {
          const action = shareParts[1] as 'view' | 'download';

          const validated = validateShareGrantRequest(req, res, appDb, rawToken);
          if (!validated) return true;
          const { link } = validated;

          if (action === 'view' && !link.allowRead) {
            sendShareJson(res, 403, {
              erro: 'Este link não permite visualização do conteúdo.',
              code: 'permission_denied',
            });
            return true;
          }

          if (action === 'download' && !link.allowDownload) {
            sendShareJson(res, 403, {
              erro: 'Este link não permite download deste conteúdo.',
              code: 'permission_denied',
            });
            return true;
          }

          if (link.resourceType === 'note') {
            const note = appDb.getSharedNotePayload(link.resourceId);
            if (!note) {
              sendShareJson(res, 410, {
                erro: 'A anotação compartilhada não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }

            if (action === 'view') {
              sendShareJson(res, 200, { note });
              return true;
            }

            // Download .txt UTF-8 (sem comentários)
            const txtLines = [
              `Título: ${note.title}`,
              `Categoria: ${note.category}`,
              `Autor: ${note.authorName}`,
              `Criado em: ${note.createdAt}`,
              `Atualizado em: ${note.updatedAt}`,
              '',
              '----------------------------------------',
              '',
              note.content,
              '',
            ];
            const txtBuffer = Buffer.from(txtLines.join('\n'), 'utf-8');
            const filename = buildSharedNoteTxtFilename(note.title);

            res.statusCode = 200;
            applyShareSecurityHeaders(res);
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('Content-Length', String(txtBuffer.length));
            res.setHeader(
              'Content-Disposition',
              `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
            );
            res.end(txtBuffer);
            return true;
          }

          const confirmQuarantine = urlObj.searchParams.get('confirmQuarantine') === '1';

          if (link.resourceType === 'folder') {
            const fileId = (urlObj.searchParams.get('fileId') || '').trim();
            if (!fileId) {
              sendShareJson(res, 400, {
                erro: 'Informe o identificador do arquivo (fileId) para acessar itens desta pasta.',
              });
              return true;
            }

            if (!appDb.getSharedFolderMetaForShare(link.resourceId)) {
              sendShareJson(res, 410, {
                erro: 'A pasta compartilhada não está mais disponível.',
                code: 'resource_deleted',
              });
              return true;
            }

            const fileInfo = appDb.getSharedFileInFolderSubtreeForShare(link.resourceId, fileId);
            if (!fileInfo) {
              sendShareJson(res, 404, {
                erro: 'Arquivo não encontrado neste compartilhamento.',
                code: 'not_found',
              });
              return true;
            }

            const filePath = appDb.resolveSharedFileDiskPath(
              fileInfo.storagePath,
              fileInfo.isQuarantined
            );
            if (!filePath) {
              sendShareJson(res, 410, {
                erro: 'Arquivo físico não encontrado no servidor.',
                code: 'resource_deleted',
              });
              return true;
            }

            if (fileInfo.isQuarantined) {
              auditCtx.setResource({
                type: 'file',
                id: fileInfo.payload.id,
                label: fileInfo.payload.name || fileInfo.payload.originalName,
              });
              auditCtx.mergeMetadata(
                buildQuarantineAuditMetadata({
                  isQuarantined: true,
                  sha256: fileInfo.payload.sha256,
                  originalExtension: fileInfo.payload.originalExtension,
                  ...(action === 'download' ? { confirmQuarantine } : {}),
                  extra: { linkId: link.id, folderId: link.resourceId },
                })
              );
              auditCtx.setSummary(
                buildQuarantineAuditSummary(
                  action === 'download' ? 'share_download' : 'share_view',
                  fileInfo.payload.name || fileInfo.payload.originalName
                )
              );
            }

            streamSharedFileResponse(req, res, fileInfo.payload, filePath, action, {
              confirmQuarantine,
            });
            return true;
          }

          // Recurso tipo 'file'
          const fileInfo = appDb.getSharedFileForShare(link.resourceId);
          if (!fileInfo) {
            sendShareJson(res, 410, {
              erro: 'O arquivo compartilhado não está mais disponível.',
              code: 'resource_deleted',
            });
            return true;
          }

          const filePath = appDb.resolveSharedFileDiskPath(
            fileInfo.storagePath,
            fileInfo.isQuarantined
          );
          if (!filePath) {
            sendShareJson(res, 410, {
              erro: 'Arquivo físico não encontrado no servidor.',
              code: 'resource_deleted',
            });
            return true;
          }

          if (fileInfo.isQuarantined) {
            auditCtx.setResource({
              type: 'file',
              id: fileInfo.payload.id,
              label: fileInfo.payload.name || fileInfo.payload.originalName,
            });
            auditCtx.mergeMetadata(
              buildQuarantineAuditMetadata({
                isQuarantined: true,
                sha256: fileInfo.payload.sha256,
                originalExtension: fileInfo.payload.originalExtension,
                ...(action === 'download' ? { confirmQuarantine } : {}),
                extra: { linkId: link.id },
              })
            );
            auditCtx.setSummary(
              buildQuarantineAuditSummary(
                action === 'download' ? 'share_download' : 'share_view',
                fileInfo.payload.name || fileInfo.payload.originalName
              )
            );
          }

          streamSharedFileResponse(req, res, fileInfo.payload, filePath, action, {
            confirmQuarantine,
          });
          return true;
        }

        sendShareJson(res, 404, {
          erro: 'Rota de compartilhamento não encontrada.',
          code: 'not_found',
        });
        return true;
      }

      // Todas as demais rotas de /api exigem autenticação
      const currentUser = getAuthenticatedUser(req, appDb, urlObj);
      if (!currentUser) {
        sendJson(res, 401, { erro: 'Sessão expirada ou não autenticada. Faça login novamente.' });
        return true;
      }
      auditCtx.setActor(currentUser);

      // 4.08 Resumo do Dashboard Inicial (/api/dashboard/summary)
      if (pathname === '/api/dashboard/summary' && method === 'GET') {
        const summary = buildDashboardSummary(appDb, currentUser, integracao);
        sendJson(res, 200, { summary });
        return true;
      }

      // 4.1 Auth: Alteração da Própria Senha
      if (pathname === '/api/auth/password' && method === 'PUT') {
        const body = await readJsonBody(req);
        const currentPassword = String(body.currentPassword || '');
        const newPassword = String(body.newPassword || '');

        if (!currentPassword || !newPassword) {
          sendJson(res, 400, { erro: 'Informe a senha atual e a nova senha.' });
          return true;
        }

        try {
          appDb.changeUserPassword(currentUser.id, currentPassword, newPassword);
          sendJson(res, 200, { ok: true, mensagem: 'Senha alterada com sucesso.' });
        } catch (err: any) {
          sendJson(res, 400, { erro: err.message || 'Erro ao alterar senha.' });
        }
        return true;
      }

      // 5. Proxy do Argus (restrito a Admin)
      if (pathname === '/api/argus') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin tem acesso à Produtividade da Discadora / API Argus.' });
          return true;
        }
        await atenderArgus(req, res);
        return true;
      }

      // 6. Gestão de Usuários (/api/users)
      if (pathname === '/api/users' && method === 'GET') {
        const allUsers = appDb.listUsers();
        if (currentUser.role === 'admin' || currentUser.role === 'gerente') {
          sendJson(res, 200, { users: allUsers });
          return true;
        }
        if (currentUser.role === 'supervisor') {
          const visible = allUsers.filter(
            (u) => u.id === currentUser.id || u.supervisorId === currentUser.id
          );
          sendJson(res, 200, { users: visible });
          return true;
        }
        sendJson(res, 200, { users: [currentUser] });
        return true;
      }

      if (pathname === '/api/users' && method === 'POST') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode criar contas de usuários.' });
          return true;
        }
        const body = await readJsonBody(req);
        const role = String(body.role || 'operador') as UserRole;
        if (!['admin', 'gerente', 'supervisor', 'operador'].includes(role)) {
          sendJson(res, 400, { erro: 'Tipo de login inválido.' });
          return true;
        }
        try {
          const created = appDb.createUser({
            username: String(body.username || ''),
            displayName: String(body.displayName || ''),
            password: String(body.password || ''),
            role,
            supervisorId: body.supervisorId || null,
          });
          auditCtx.setResource({
            type: 'user',
            id: created.id,
            label: `${created.displayName} (@${created.username})`,
          });
          auditCtx.mergeMetadata({ role: created.role, supervisorId: created.supervisorId });
          sendJson(res, 201, { user: created });
        } catch (err: any) {
          sendJson(res, 400, { erro: err.message || 'Erro ao criar usuário.' });
        }
        return true;
      }

      if (pathname.startsWith('/api/users/')) {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode alterar ou remover contas.' });
          return true;
        }
        const targetUserId = decodeURIComponent(pathname.slice('/api/users/'.length));

        if (method === 'PUT') {
          const body = await readJsonBody(req);
          if (targetUserId === currentUser.id && body.active === false) {
            sendJson(res, 400, { erro: 'Você não pode desativar sua própria conta de Admin.' });
            return true;
          }
          try {
            const updated = appDb.updateUser(targetUserId, {
              displayName: body.displayName,
              role: body.role,
              supervisorId: body.supervisorId,
              active: body.active,
              password: body.password,
            });
            auditCtx.setResource({
              type: 'user',
              id: updated.id,
              label: `${updated.displayName} (@${updated.username})`,
            });
            auditCtx.mergeMetadata({
              role: updated.role,
              active: updated.active,
              passwordChanged: Boolean(body.password),
            });
            sendJson(res, 200, { user: updated });
          } catch (err: any) {
            sendJson(res, 400, { erro: err.message || 'Erro ao atualizar conta.' });
          }
          return true;
        }

        if (method === 'DELETE') {
          if (targetUserId === currentUser.id) {
            sendJson(res, 400, { erro: 'Você não pode excluir sua própria conta logada.' });
            return true;
          }
          const targetUser = appDb.getUserById(targetUserId);
          appDb.deleteUser(targetUserId);
          auditCtx.setResource({
            type: 'user',
            id: targetUserId,
            label: targetUser ? `${targetUser.displayName} (@${targetUser.username})` : targetUserId,
          });
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      // 7. Relatórios (/api/reports e /api/reports/autosave)
      if (pathname === '/api/reports' && method === 'GET') {
        const reports = appDb.listReportsForUser(currentUser);
        sendJson(res, 200, { reports });
        return true;
      }

      if ((pathname === '/api/reports' || pathname === '/api/reports/autosave') && method === 'POST') {
        const body = await readJsonBody(req);

        let finalTemplateId = String(body.templateId || 'atividades-padrao');
        let finalTemplateTitle = String(body.templateTitle || 'Relatório de Atividades');
        let finalTemplateCategory = String(body.templateCategory || 'geral');
        let finalTitle = String(body.title || 'Relatório sem título');

        const displayDate = String(body.displayDate || new Date().toISOString().slice(0, 10));
        const displayTime = String(body.displayTime || '00:00');

        if (currentUser.role === 'operador') {
          // Força template permitido: atividades-padrao ou produtividade-atendimento
          if (!OPERATOR_ALLOWED_TEMPLATE_IDS.includes(finalTemplateId as any)) {
            finalTemplateId = 'atividades-padrao';
            finalTemplateTitle = 'Relatório de Atividades Padrão';
            finalTemplateCategory = 'atividades';
          }
          // Força título no formato: Primeiro e Último Nome - Data - Hora
          finalTitle = formatOperatorReportTitle(currentUser, displayDate, displayTime);
        }

        const existedBefore = Boolean(body.id && appDb.getReportById(String(body.id)));
        auditCtx.markAutosaveExisted(existedBefore);

        const saved = appDb.upsertReport(currentUser, {
          id: body.id ? String(body.id) : undefined,
          title: finalTitle,
          displayDate,
          displayTime,
          templateId: finalTemplateId,
          templateTitle: finalTemplateTitle,
          templateCategory: finalTemplateCategory,
          isExpandable: Boolean(body.isExpandable ?? true),
          fieldValues: body.fieldValues && typeof body.fieldValues === 'object' ? body.fieldValues : {},
          tasks: Array.isArray(body.tasks) ? body.tasks : [],
          reportText: String(body.reportText || ''),
          taskCount: Number(body.taskCount ?? (Array.isArray(body.tasks) ? body.tasks.length : 0)),
          periodSummary: String(body.periodSummary || 'Sem tarefas'),
          note: body.note ? String(body.note) : undefined,
        });
        auditCtx.setResource({ type: 'report', id: saved.id, label: saved.title });
        auditCtx.mergeMetadata({ templateId: saved.templateId, taskCount: saved.taskCount });
        sendJson(res, 200, { report: saved });
        return true;
      }

      if (pathname === '/api/reports' && method === 'DELETE') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode limpar o histórico de relatórios.' });
          return true;
        }
        appDb.clearAllReports();
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (pathname.startsWith('/api/reports/')) {
        const reportId = decodeURIComponent(pathname.slice('/api/reports/'.length));

        if (method === 'PUT') {
          if (currentUser.role === 'operador') {
            sendJson(res, 403, { erro: 'Operadores não podem alterar o título padronizado de relatórios.' });
            return true;
          }
          const body = await readJsonBody(req);
          try {
            const updated = appDb.renameReport(reportId, String(body.title || ''), currentUser);
            auditCtx.setResource({ type: 'report', id: updated.id, label: updated.title });
            sendJson(res, 200, { report: updated });
          } catch (err: any) {
            sendJson(res, 403, { erro: err.message || 'Erro ao renomear relatório.' });
          }
          return true;
        }

        if (method === 'DELETE') {
          if (currentUser.role !== 'admin') {
            sendJson(res, 403, { erro: 'Apenas o Admin pode excluir relatórios do histórico.' });
            return true;
          }
          const existingReport = appDb.getReportById(reportId);
          appDb.deleteReport(reportId);
          auditCtx.setResource({ type: 'report', id: reportId, label: existingReport?.title ?? null });
          sendJson(res, 200, { ok: true });
          return true;
        }
      }

      // 8. Rascunhos do Gerador (/api/drafts)
      if (pathname === '/api/drafts' && method === 'GET') {
        const drafts = appDb.getUserDrafts(currentUser.id);
        sendJson(res, 200, { drafts });
        return true;
      }

      if (pathname === '/api/drafts' && method === 'PUT') {
        const body = await readJsonBody(req);
        const drafts = appDb.saveUserDrafts(currentUser.id, body);
        sendJson(res, 200, { drafts });
        return true;
      }

      // 9. Mapa do Controle de WhatsApps (/api/whatsapp)
      if (pathname === '/api/whatsapp' && method === 'GET') {
        if (currentUser.role === 'operador') {
          sendJson(res, 403, { erro: 'Operadores não têm acesso à aba Controle de WhatsApps.' });
          return true;
        }
        const mapa = appDb.getAppState<any | null>('whatsapp_mapa', null);
        sendJson(res, 200, { mapa });
        return true;
      }

      if (pathname === '/api/whatsapp' && method === 'PUT') {
        if (currentUser.role === 'operador') {
          sendJson(res, 403, { erro: 'Operadores não têm acesso à aba Controle de WhatsApps.' });
          return true;
        }
        const body = await readJsonBody(req, MAX_WHATSAPP_BODY_BYTES);
        if (!body || !body.mapa) {
          sendJson(res, 400, { erro: 'Mapa inválido.' });
          return true;
        }
        const oldMap = appDb.getAppState<any | null>('whatsapp_mapa', null);
        const check = validateWhatsappPermissions(oldMap, body.mapa, currentUser);
        if (!check.ok) {
          sendJson(res, 403, { erro: check.error });
          return true;
        }
        appDb.setAppState('whatsapp_mapa', body.mapa);
        // O que mudou vai para o BenCalls (ex.: baia liberada na manutenção fecha o chamado lá)
        integracao.mapaSalvo(oldMap, body.mapa);
        sendJson(res, 200, { mapa: body.mapa });
        return true;
      }

      // 9.1 Integração com o BenCalls: chamados de WhatsApp abertos lá
      if (pathname === '/api/integracoes/bencalls/chamados' && method === 'GET') {
        if (currentUser.role === 'operador') {
          sendJson(res, 403, { erro: 'Operadores não têm acesso à aba Controle de WhatsApps.' });
          return true;
        }
        sendJson(res, 200, { ativa: integracao.entradaAtiva, chamados: integracao.listarChamados(currentUser) });
        return true;
      }

      const dispensar = /^\/api\/integracoes\/bencalls\/chamados\/([A-Za-z0-9_-]{1,40})\/dispensar$/.exec(pathname);
      if (dispensar && method === 'POST') {
        if (currentUser.role === 'operador') {
          sendJson(res, 403, { erro: 'Operadores não têm acesso à aba Controle de WhatsApps.' });
          return true;
        }
        const visivel = integracao.listarChamados(currentUser).some((c) => c.id === dispensar[1]);
        if (!visivel || !integracao.dispensarChamado(dispensar[1])) {
          sendJson(res, 404, { erro: 'Chamado não encontrado.' });
          return true;
        }
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (pathname === '/api/integracoes/bencalls/status' && method === 'GET') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin vê o status da integração.' });
          return true;
        }
        sendJson(res, 200, {
          saidaAtiva: integracao.saidaAtiva,
          entradaAtiva: integracao.entradaAtiva,
          pendentes: integracao.pendentes(),
          ...integracao.status(),
        });
        return true;
      }

      // 10. Feriados Locais (/api/feriados)
      if (pathname === '/api/feriados' && method === 'GET') {
        const feriados = appDb.getAppState<any[]>('feriados_locais', []);
        sendJson(res, 200, { feriados });
        return true;
      }

      if (pathname === '/api/feriados' && method === 'PUT') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode alterar os feriados locais.' });
          return true;
        }
        const body = await readJsonBody(req);
        const feriados = Array.isArray(body.feriados) ? body.feriados : [];
        appDb.setAppState('feriados_locais', feriados);
        sendJson(res, 200, { feriados });
        return true;
      }

      // 11. Escala de Bases (/api/escala)
      if (pathname === '/api/escala' && method === 'GET') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin tem acesso à Escala de Bases.' });
          return true;
        }
        const dados = appDb.getAppState<any | null>('escala_bases', null);
        sendJson(res, 200, { dados });
        return true;
      }

      if (pathname === '/api/escala' && method === 'PUT') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode alterar a Escala de Bases.' });
          return true;
        }
        const body = await readJsonBody(req);
        appDb.setAppState('escala_bases', body.dados ?? null);
        sendJson(res, 200, { dados: body.dados ?? null });
        return true;
      }

      // 11a. Gerador de senhas dos sistemas (/api/senhas/*): só o Admin. Nenhuma resposta de erro leva senha.
      if (pathname.startsWith('/api/senhas/')) {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin tem acesso ao gerador de senhas.' });
          return true;
        }
        const quem = { id: currentUser.id, displayName: currentUser.displayName };
        try {
          if (pathname === '/api/senhas/estado' && method === 'GET') {
            sendJson(res, 200, { ligado: senhas.ligado });
            return true;
          }
          if (pathname === '/api/senhas/equipes' && method === 'GET') {
            sendJson(res, 200, { equipes: senhas.equipes() });
            return true;
          }
          if (pathname === '/api/senhas/equipes' && method === 'PUT') {
            const body = await readJsonBody(req);
            const equipes = senhas.salvarEquipes(body?.equipes, quem);
            auditCtx.mergeMetadata({ quantidadeEquipes: equipes.length });
            sendJson(res, 200, { equipes });
            return true;
          }
          if (pathname === '/api/senhas/funcionarios' && method === 'GET') {
            const q = urlObj.searchParams;
            const status = q.get('status');
            const filtros = {
              equipe: q.get('equipe') || undefined,
              status: status === 'pendente' || status === 'alterada' ? status : undefined,
              de: /^\d{4}-\d{2}-\d{2}$/.test(q.get('de') ?? '') ? q.get('de')! : undefined,
              ate: /^\d{4}-\d{2}-\d{2}$/.test(q.get('ate') ?? '') ? q.get('ate')! : undefined,
            } as const;
            const fichas = senhas.listar(filtros, quem);
            auditCtx.mergeMetadata({ equipe: filtros.equipe ?? null, status: filtros.status ?? null, totalFichas: fichas.length });
            sendJson(res, 200, { fichas, progresso: senhas.progresso() });
            return true;
          }
          if (pathname === '/api/senhas/progresso' && method === 'GET') {
            sendJson(res, 200, { progresso: senhas.progresso() });
            return true;
          }
          if (pathname === '/api/senhas/funcionarios' && method === 'POST') {
            const body = await readJsonBody(req);
            auditCtx.mergeMetadata(sanitizeSenhasRequestMetadata(body));
            const ficha = senhas.cadastrar(body ?? {}, quem);
            auditCtx.setResource({ type: 'senhas_funcionario', id: ficha.id, label: ficha.nome });
            sendJson(res, 201, { ficha });
            return true;
          }
          const acao = pathname.match(/^\/api\/senhas\/funcionarios\/([^/]+)\/([^/]+)\/(gerar|status)$/);
          if (acao && method === 'POST') {
            const [, id, sistema, tipo] = acao;
            auditCtx.setResource({ type: 'senhas_funcionario', id });
            if (tipo === 'gerar') {
              auditCtx.mergeMetadata({ sistema });
              sendJson(res, 200, { ficha: senhas.gerarOutra(id, sistema, quem) });
            } else {
              const body = await readJsonBody(req);
              auditCtx.mergeMetadata(sanitizeSenhasRequestMetadata({ sistema, status: body?.status }));
              sendJson(res, 200, { ficha: senhas.marcar(id, sistema, body?.status, quem) });
            }
            return true;
          }
          if (pathname === '/api/senhas/modelo/gerou' && method === 'POST') {
            const body = (await readJsonBody(req)) ?? {};
            auditCtx.mergeMetadata(sanitizeSenhasRequestMetadata(body));
            senhas.registrarGeracaoNoModelo(body, quem);
            sendJson(res, 200, { ok: true });
            return true;
          }
          if (pathname === '/api/senhas/copias' && method === 'POST') {
            const body = (await readJsonBody(req)) ?? {};
            auditCtx.mergeMetadata(sanitizeSenhasRequestMetadata(body));
            senhas.registrarCopia(body, quem);
            sendJson(res, 200, { ok: true });
            return true;
          }
          if (pathname === '/api/senhas/encerrar-lote' && method === 'POST') {
            const encerrado = senhas.encerrarLote(quem);
            auditCtx.mergeMetadata({ encerrados: encerrado.encerrados });
            sendJson(res, 200, encerrado);
            return true;
          }
          if (pathname === '/api/senhas/auditoria' && method === 'GET') {
            sendJson(res, 200, { registros: senhas.auditoria() });
            return true;
          }
          sendJson(res, 404, { erro: 'Rota do gerador de senhas não encontrada.' });
        } catch (e) {
          if (e instanceof ErroSenhas) sendJson(res, e.status, { erro: e.message });
          else sendJson(res, 500, { erro: 'Erro interno no gerador de senhas.' });
        }
        return true;
      }

      // 11b. Ranking de contratos pagos (/api/ranking/*): só o Admin
      if (pathname.startsWith('/api/ranking/')) {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin tem acesso ao Ranking de contratos pagos.' });
          return true;
        }
        if (pathname === '/api/ranking/ia' && method === 'GET') {
          sendJson(res, 200, chavesDoAmbiente());
          return true;
        }
        if (pathname === '/api/ranking/config' && method === 'GET') {
          sendJson(res, 200, { config: appDb.getAppState<ConfigRanking | null>('ranking_config', null) });
          return true;
        }
        if (pathname === '/api/ranking/config' && method === 'PUT') {
          const body = await readJsonBody(req);
          const r = validarConfig(body?.config);
          if ('erro' in r) {
            sendJson(res, 400, { erro: r.erro });
            return true;
          }
          appDb.setAppState('ranking_config', r.config);
          sendJson(res, 200, { config: r.config });
          return true;
        }
        if (pathname === '/api/ranking/historico' && method === 'GET') {
          sendJson(res, 200, { historico: appDb.getAppState<any[]>('ranking_historico', []) });
          return true;
        }
        if (pathname === '/api/ranking/historico' && method === 'PUT') {
          const body = await readJsonBody(req);
          const lista = body?.historico;
          if (!Array.isArray(lista) || !lista.every((h: any) => h && typeof h === 'object' && typeof h.id === 'string' && typeof h.geradoEm === 'string')) {
            sendJson(res, 400, { erro: 'O histórico precisa ser uma lista de relatórios.' });
            return true;
          }
          const historico = [...lista].sort((a: any, b: any) => b.geradoEm.localeCompare(a.geradoEm)).slice(0, 120);
          appDb.setAppState('ranking_historico', historico);
          sendJson(res, 200, { historico });
          return true;
        }
        if (pathname === '/api/ranking/comentarios' && method === 'POST') {
          const entrada = limparEntrada(await readJsonBody(req));
          if (!entrada) {
            sendJson(res, 400, { erro: 'Pedido de comentários inválido.' });
            return true;
          }
          const ia = appDb.getAppState<ConfigRanking | null>('ranking_config', null)?.ia ?? { usar_chatgpt: true, usar_claude: true };
          sendJson(res, 200, await gerarComentarios(entrada, provedoresDoRanking(ia)));
          return true;
        }
        sendJson(res, 404, { erro: 'Rota do ranking não encontrada.' });
        return true;
      }

      // 12. Relatório da URA (/api/relatorio-ura)
      if (pathname === '/api/relatorio-ura' && method === 'GET') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin tem acesso à Produtividade da Discadora.' });
          return true;
        }
        const dados = appDb.getAppState<any | null>('relatorio_ura', null);
        const argus = appDb.getAppState<any | null>('argus_config', null);
        sendJson(res, 200, { dados, argus });
        return true;
      }

      if (pathname === '/api/relatorio-ura' && method === 'PUT') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode alterar a Produtividade da Discadora.' });
          return true;
        }
        const body = await readJsonBody(req);
        if (body.dados !== undefined) {
          appDb.setAppState('relatorio_ura', body.dados);
        }
        if (body.argus !== undefined) {
          appDb.setAppState('argus_config', body.argus);
        }
        sendJson(res, 200, { ok: true });
        return true;
      }

      // 12a. Catálogo global de sistemas do relatório Novo Colaborador (/api/novo-colaborador/sistemas)
      if (pathname === '/api/novo-colaborador/sistemas' && (method === 'GET' || method === 'PUT')) {
        if (currentUser.role === 'operador') {
          sendJson(res, 403, {
            erro: 'Operadores não têm acesso ao catálogo de sistemas do Novo Colaborador.',
          });
          return true;
        }

        if (method === 'GET') {
          const stored = appDb.getAppState<unknown>(NOVO_COLABORADOR_CATALOG_STATE_KEY, null);
          const sistemas = Array.isArray(stored)
            ? sanitizeNovoColaboradorCatalog(stored)
            : getDefaultNovoColaboradorCatalog();
          sendJson(res, 200, { sistemas });
          return true;
        }

        const body = await readJsonBody(req);
        const validation = validateNovoColaboradorCatalogPayload(body);
        if (!validation.valid) {
          sendJson(res, 400, { erro: validation.error });
          return true;
        }

        appDb.setAppState(NOVO_COLABORADOR_CATALOG_STATE_KEY, validation.sistemas);
        sendJson(res, 200, { sistemas: validation.sistemas });
        return true;
      }

      // 13. Anotações (/api/notes)
      if (pathname === '/api/notes' && method === 'GET') {
        const filterUserId = urlObj.searchParams.get('userId') || undefined;
        const notes = appDb.listNotesForUser(currentUser, filterUserId);
        sendJson(res, 200, { notes });
        return true;
      }

      if (pathname === '/api/notes/unread-count' && method === 'GET') {
        const unreadCount = appDb.getUnreadNotesCountForUser(currentUser);
        sendJson(res, 200, { unreadCount });
        return true;
      }

      if (pathname === '/api/notes' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const note = appDb.createNote(currentUser, {
            title: String(body.title || ''),
            content: String(body.content || ''),
            category: body.category ? String(body.category) : undefined,
            color: body.color ? String(body.color) : undefined,
          });
          sendJson(res, 201, { note });
        } catch (err: any) {
          sendJson(res, 400, { erro: err.message || 'Erro ao criar anotação.' });
        }
        return true;
      }

      if (pathname.startsWith('/api/notes/')) {
        const rest = pathname.slice('/api/notes/'.length);

        // Sub-rota: /api/notes/:id/comments
        if (rest.endsWith('/comments')) {
          const noteId = decodeURIComponent(rest.slice(0, -'/comments'.length));

          if (method === 'GET') {
            try {
              const comments = appDb.listNoteComments(noteId, currentUser);
              sendJson(res, 200, { comments });
            } catch (err: any) {
              sendJson(res, 403, { erro: err.message || 'Erro ao listar comentários.' });
            }
            return true;
          }

          if (method === 'POST') {
            const body = await readJsonBody(req);
            try {
              const textContent =
                typeof body === 'object' && body !== null && 'content' in body
                  ? (body as any).content
                  : typeof body === 'string'
                  ? body
                  : '';
              const comment = appDb.addNoteComment(noteId, currentUser, String(textContent || ''));
              sendJson(res, 201, { comment });
            } catch (err: any) {
              sendJson(res, 400, { erro: err.message || 'Erro ao adicionar comentário.' });
            }
            return true;
          }
        }

        // Sub-rota: /api/notes/:id/read
        if (rest.endsWith('/read') && method === 'POST') {
          const noteId = decodeURIComponent(rest.slice(0, -'/read'.length));
          appDb.markNoteAsRead(noteId, currentUser);
          sendJson(res, 200, { ok: true });
          return true;
        }

        // Operações em /api/notes/:id
        const noteId = decodeURIComponent(rest);

        if (method === 'GET') {
          const note = appDb.getNoteById(noteId, currentUser);
          if (!note) {
            sendJson(res, 404, { erro: 'Anotação não encontrada ou acesso não autorizado.' });
            return true;
          }
          const comments = appDb.listNoteComments(noteId, currentUser);
          sendJson(res, 200, { note, comments });
          return true;
        }

        if (method === 'PUT') {
          const body = await readJsonBody(req);
          try {
            const updated = appDb.updateNote(noteId, currentUser, {
              title: body.title !== undefined ? String(body.title) : undefined,
              content: body.content !== undefined ? String(body.content) : undefined,
              category: body.category !== undefined ? String(body.category) : undefined,
              color: body.color !== undefined ? String(body.color) : undefined,
            });
            sendJson(res, 200, { note: updated });
          } catch (err: any) {
            sendJson(res, 403, { erro: err.message || 'Erro ao atualizar anotação.' });
          }
          return true;
        }

        if (method === 'DELETE') {
          try {
            appDb.deleteNote(noteId, currentUser);
            sendJson(res, 200, { ok: true });
          } catch (err: any) {
            sendJson(res, 403, { erro: err.message || 'Erro ao excluir anotação.' });
          }
          return true;
        }
      }

      // 14. Compartilhamento de Arquivos (/api/files)
      if (pathname.startsWith('/api/files')) {
        // RBAC: restrito a Admin, Gerente e Supervisor
        if (currentUser.role === 'operador') {
          sendJson(res, 403, { erro: 'Acesso restrito à equipe de gestão.' });
          return true;
        }

        // Listar itens e breadcrumbs: GET /api/files/items?folderId=...&search=...
        if (pathname === '/api/files/items' && method === 'GET') {
          const folderId = urlObj.searchParams.get('folderId') || undefined;
          const search = urlObj.searchParams.get('search') || undefined;
          const result = appDb.listSharedItems(currentUser, folderId, search);
          sendJson(res, 200, result);
          return true;
        }

        // Criar pasta: POST /api/files/folders
        if (pathname === '/api/files/folders' && method === 'POST') {
          const body = await readJsonBody(req);
          const requestedQuarantine = Boolean(body.isQuarantine);
          const parentId = body.parentId ? String(body.parentId) : undefined;
          const willBeQuarantine =
            requestedQuarantine || Boolean(parentId && appDb.isQuarantineFolder(parentId));
          if (willBeQuarantine) {
            auditCtx.mergeMetadata(buildQuarantineAuditMetadata({ isQuarantine: true }));
          }
          try {
            const folder = appDb.createSharedFolder(currentUser, {
              name: String(body.name || ''),
              parentId,
              note: body.note,
              isQuarantine: requestedQuarantine,
            });
            auditCtx.setResource({ type: 'folder', id: folder.id, label: folder.name });
            auditCtx.mergeMetadata(
              buildQuarantineAuditMetadata({
                isQuarantine: folder.isQuarantine,
                extra: { parentId: folder.parentId },
              })
            );
            if (folder.isQuarantine) {
              auditCtx.setSummary(buildQuarantineAuditSummary('folder_create', folder.name));
            }
            sendJson(res, 201, { folder });
          } catch (err: any) {
            sendJson(res, getErrorStatus(err, 400), { erro: err.message || 'Erro ao criar pasta.' });
          }
          return true;
        }

        // Sub-rotas de pastas: /api/files/folders/:id, /api/files/folders/:id/stats, /api/files/folders/:id/note
        if (pathname.startsWith('/api/files/folders/')) {
          const rest = pathname.slice('/api/files/folders/'.length);

          // GET /api/files/folders/:id/stats
          if (rest.endsWith('/stats') && method === 'GET') {
            const folderId = decodeURIComponent(rest.slice(0, -'/stats'.length));
            try {
              const stats = appDb.getFolderStats(folderId);
              sendJson(res, 200, { stats });
            } catch (err: any) {
              sendJson(res, 400, { erro: err.message || 'Erro ao obter estatísticas da pasta.' });
            }
            return true;
          }

          // Atualizar nota da pasta: PUT /api/files/folders/:id/note
          if (rest.endsWith('/note') && method === 'PUT') {
            const folderId = decodeURIComponent(rest.slice(0, -'/note'.length));
            let body: any;
            try {
              body = await readJsonBody(req);
            } catch (err: any) {
              sendJson(res, 400, { erro: err.message || 'JSON inválido.' });
              return true;
            }
            try {
              const updated = appDb.updateSharedFolderNote(currentUser, folderId, body?.note ?? null);
              if (updated.isQuarantine) {
                auditCtx.setResource({ type: 'folder', id: updated.id, label: updated.name });
                auditCtx.mergeMetadata(buildQuarantineAuditMetadata({ isQuarantine: true }));
                auditCtx.setSummary(buildQuarantineAuditSummary('folder_note', updated.name));
              }
              sendJson(res, 200, { folder: updated });
            } catch (err: any) {
              sendJson(res, getErrorStatus(err, 400), {
                erro: err.message || 'Erro ao atualizar nota da pasta.',
              });
            }
            return true;
          }

          const folderId = decodeURIComponent(rest);

          // Renomear pasta: PUT /api/files/folders/:id
          if (method === 'PUT') {
            const body = await readJsonBody(req);
            try {
              const updated = appDb.renameSharedFolder(currentUser, folderId, String(body.name || ''));
              if (updated.isQuarantine) {
                auditCtx.setResource({ type: 'folder', id: updated.id, label: updated.name });
                auditCtx.mergeMetadata(buildQuarantineAuditMetadata({ isQuarantine: true }));
                auditCtx.setSummary(buildQuarantineAuditSummary('folder_rename', updated.name));
              }
              sendJson(res, 200, { folder: updated });
            } catch (err: any) {
              sendJson(res, getErrorStatus(err, 403), { erro: err.message || 'Erro ao renomear pasta.' });
            }
            return true;
          }

          // Excluir pasta: DELETE /api/files/folders/:id
          if (method === 'DELETE') {
            const isQuarantineBefore = appDb.isQuarantineFolder(folderId);
            if (isQuarantineBefore) {
              auditCtx.mergeMetadata(buildQuarantineAuditMetadata({ isQuarantine: true }));
              auditCtx.setSummary(buildQuarantineAuditSummary('folder_delete', folderId));
            }
            try {
              appDb.deleteSharedFolder(currentUser, folderId);
              sendJson(res, 200, { ok: true });
            } catch (err: any) {
              sendJson(res, getErrorStatus(err, 403), { erro: err.message || 'Erro ao excluir pasta.' });
            }
            return true;
          }
        }

        // Upload de arquivo: POST /api/files/upload
        if (pathname === '/api/files/upload' && method === 'POST') {
          req.setTimeout(0);
          const rawHeaderName = req.headers['x-file-name'];
          let originalName = 'arquivo';
          if (typeof rawHeaderName === 'string') {
            try {
              originalName = decodeURIComponent(rawHeaderName);
            } catch {
              originalName = rawHeaderName;
            }
          } else {
            const queryName = urlObj.searchParams.get('name');
            if (queryName) originalName = queryName;
          }

          const rawFolderId = req.headers['x-folder-id'] || urlObj.searchParams.get('folderId');
          const folderId = typeof rawFolderId === 'string' && rawFolderId.trim() ? rawFolderId.trim() : null;

          if (folderId && appDb.isProtectedSystemFolder(folderId)) {
            sendJson(res, 403, {
              erro: 'A pasta "Crachás" é exclusiva. Gere e salve novos crachás através da aba Crachás.',
            });
            return true;
          }

          const inQuarantine = Boolean(folderId && appDb.isQuarantineFolder(folderId));
          const normalizedExt = normalizeFilenameExtension(originalName);

          if (inQuarantine) {
            auditCtx.mergeMetadata(
              buildQuarantineAuditMetadata({
                isQuarantined: true,
                originalExtension: normalizedExt || null,
                extra: { folderId },
              })
            );
            if (currentUser.role !== 'admin') {
              sendJson(res, 403, {
                erro: 'Apenas o Administrador pode enviar arquivos para pastas de quarentena.',
              });
              return true;
            }

            const fileUuid = crypto.randomUUID();
            const storageFilename = `${fileUuid}.quarantine`;
            const targetFilePath = path.join(appDb.quarantineDir, storageFilename);

            try {
              const { size, sha256 } = await streamUploadToQuarantineFile(req, targetFilePath);
              if (size === 0) {
                sendJson(res, 400, { erro: 'O arquivo enviado está vazio.' });
                return true;
              }

              const file = appDb.createSharedFile(currentUser, {
                folderId,
                name: originalName,
                originalName,
                storagePath: storageFilename,
                mimeType: 'application/octet-stream',
                sizeBytes: size,
                isQuarantined: true,
                sha256,
                originalExtension: normalizedExt || null,
              });
              auditCtx.setResource({ type: 'file', id: file.id, label: file.name });
              auditCtx.mergeMetadata(
                buildQuarantineAuditMetadata({
                  isQuarantined: true,
                  sha256: file.sha256,
                  originalExtension: file.originalExtension,
                  extra: { folderId: file.folderId, sizeBytes: file.sizeBytes },
                })
              );
              auditCtx.setSummary(buildQuarantineAuditSummary('file_upload', file.name));
              sendJson(res, 201, { file });
            } catch (err: any) {
              try {
                if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
              } catch {}
              sendJson(res, getErrorStatus(err, 400), {
                erro: err.message || 'Erro durante o envio do arquivo para quarentena.',
              });
            }
            return true;
          }

          if (isBlockedFileExtension(originalName)) {
            sendJson(res, 400, {
              erro: `Arquivos com extensão "${normalizedExt || originalName}" não são permitidos fora de pastas de quarentena por motivos de segurança.`,
            });
            return true;
          }

          const fileUuid = crypto.randomUUID();
          const safeStorageExt = /^\.[a-z0-9]{1,16}$/.test(normalizedExt) ? normalizedExt : '';
          const storageFilename = `${fileUuid}${safeStorageExt}`;
          const targetFilePath = path.join(appDb.uploadsDir, storageFilename);

          try {
            const { size } = await streamUploadToFile(req, targetFilePath);
            if (size === 0) {
              try {
                if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
              } catch {}
              sendJson(res, 400, { erro: 'O arquivo enviado está vazio.' });
              return true;
            }

            const contentTypeHeader = (req.headers['content-type'] as string) || 'application/octet-stream';
            const file = appDb.createSharedFile(currentUser, {
              folderId,
              name: originalName,
              originalName,
              storagePath: storageFilename,
              mimeType: contentTypeHeader,
              sizeBytes: size,
              isQuarantined: false,
              originalExtension: normalizedExt || null,
            });
            auditCtx.setResource({ type: 'file', id: file.id, label: file.name });
            auditCtx.mergeMetadata({ folderId: file.folderId, sizeBytes: file.sizeBytes, mimeType: file.mimeType });
            sendJson(res, 201, { file });
          } catch (err: any) {
            try {
              if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
            } catch {}
            sendJson(res, getErrorStatus(err, 400), {
              erro: err.message || 'Erro durante o envio do arquivo.',
            });
          }
          return true;
        }

        // Operações em arquivos: /api/files/:id, /api/files/:id/download, /api/files/:id/view
        const rest = pathname.slice('/api/files/'.length);

        if (rest.endsWith('/download') && method === 'GET') {
          req.setTimeout(0);
          const fileId = decodeURIComponent(rest.slice(0, -'/download'.length));
          const file = appDb.getSharedFileById(fileId, currentUser);
          if (!file) {
            sendJson(res, 404, { erro: 'Arquivo não encontrado.' });
            return true;
          }

          const displayName = file.name || file.originalName;
          auditCtx.setResource({ type: 'file', id: file.id, label: displayName });

          if (file.isQuarantined) {
            const confirmQuarantine = urlObj.searchParams.get('confirmQuarantine') === '1';
            auditCtx.mergeMetadata(
              buildQuarantineAuditMetadata({
                isQuarantined: true,
                sha256: file.sha256,
                originalExtension: file.originalExtension,
                confirmQuarantine,
                extra: { sizeBytes: file.sizeBytes },
              })
            );
            auditCtx.setSummary(buildQuarantineAuditSummary('file_download', displayName));

            if (currentUser.role !== 'admin') {
              sendJson(res, 403, {
                erro: 'Apenas o Administrador pode baixar arquivos em quarentena.',
              });
              return true;
            }

            if (!confirmQuarantine) {
              sendJson(res, 400, {
                erro: 'Confirmação de risco obrigatória para baixar arquivo em quarentena (?confirmQuarantine=1).',
                code: 'quarantine_confirmation_required',
              });
              return true;
            }

            try {
              const filePath = resolveSafeQuarantineFilePath(appDb.quarantineDir, file.storagePath);
              const { payloadSize } = validateQuarantineEnvelope(filePath);
              const stream = openQuarantinedFileReadStream(filePath);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/octet-stream');
              res.setHeader('Content-Length', String(payloadSize));
              res.setHeader('X-Content-Type-Options', 'nosniff');
              res.setHeader('Cache-Control', 'no-store');
              res.setHeader('Content-Disposition', buildSafeContentDisposition('download', displayName));
              stream.on('error', () => {
                if (!res.headersSent) {
                  sendJson(res, 500, { erro: 'Erro ao ler o arquivo em quarentena.' });
                } else {
                  res.end();
                }
              });
              stream.pipe(res);
            } catch (err: any) {
              if (err instanceof QuarantineError) {
                sendJson(res, err.status, {
                  erro: err.message,
                  ...(err.code ? { code: err.code } : {}),
                });
              } else {
                sendJson(res, 500, { erro: err.message || 'Erro ao ler arquivo em quarentena.' });
              }
            }
            return true;
          }

          const filePath = path.join(appDb.uploadsDir, path.basename(file.storagePath));
          if (!fs.existsSync(filePath)) {
            sendJson(res, 404, { erro: 'Arquivo físico não encontrado no servidor.' });
            return true;
          }

          auditCtx.mergeMetadata({ sizeBytes: file.sizeBytes, mimeType: file.mimeType });
          res.statusCode = 200;
          res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
          res.setHeader('Content-Length', String(file.sizeBytes));
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Content-Disposition', buildSafeContentDisposition('download', displayName));
          const stream = fs.createReadStream(filePath);
          stream.pipe(res);
          return true;
        }

        if (rest.endsWith('/view') && method === 'GET') {
          req.setTimeout(0);
          const fileId = decodeURIComponent(rest.slice(0, -'/view'.length));
          const file = appDb.getSharedFileById(fileId, currentUser);
          if (!file) {
            sendJson(res, 404, { erro: 'Arquivo não encontrado.' });
            return true;
          }

          const displayName = file.name || file.originalName;
          auditCtx.setResource({ type: 'file', id: file.id, label: displayName });

          if (file.isQuarantined) {
            auditCtx.mergeMetadata(
              buildQuarantineAuditMetadata({
                isQuarantined: true,
                sha256: file.sha256,
                originalExtension: file.originalExtension,
                extra: { sizeBytes: file.sizeBytes },
              })
            );
            auditCtx.setSummary(buildQuarantineAuditSummary('file_view', displayName));

            try {
              const filePath = resolveSafeQuarantineFilePath(appDb.quarantineDir, file.storagePath);
              const text = readQuarantinedTextPreview(filePath, displayName, file.sizeBytes);
              const textBuf = Buffer.from(text, 'utf-8');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.setHeader('Content-Length', String(textBuf.length));
              res.setHeader('X-Content-Type-Options', 'nosniff');
              res.setHeader('Content-Security-Policy', QUARANTINE_VIEW_CSP);
              res.setHeader('Cache-Control', 'no-store');
              res.setHeader('Content-Disposition', buildSafeContentDisposition('view', displayName));
              res.end(textBuf);
            } catch (err: any) {
              if (err instanceof QuarantineError) {
                sendJson(res, err.status, {
                  erro: err.message,
                  ...(err.code ? { code: err.code } : {}),
                });
              } else {
                sendJson(res, 500, {
                  erro: err.message || 'Erro ao inspecionar arquivo em quarentena.',
                });
              }
            }
            return true;
          }

          const filePath = path.join(appDb.uploadsDir, path.basename(file.storagePath));
          if (!fs.existsSync(filePath)) {
            sendJson(res, 404, { erro: 'Arquivo físico não encontrado no servidor.' });
            return true;
          }

          const mime = file.mimeType || 'application/octet-stream';
          auditCtx.mergeMetadata({ sizeBytes: file.sizeBytes, mimeType: mime });
          res.statusCode = 200;
          res.setHeader('Content-Type', mime);
          res.setHeader('Content-Length', String(file.sizeBytes));
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (isActiveInlineContent(displayName, mime)) {
            res.setHeader('Content-Security-Policy', 'sandbox');
          }
          res.setHeader('Content-Disposition', buildSafeContentDisposition('view', displayName));
          const stream = fs.createReadStream(filePath);
          stream.pipe(res);
          return true;
        }

        // Atualizar nota do arquivo: PUT /api/files/:id/note
        if (rest.endsWith('/note') && method === 'PUT') {
          const fileId = decodeURIComponent(rest.slice(0, -'/note'.length));
          let body: any;
          try {
            body = await readJsonBody(req);
          } catch (err: any) {
            sendJson(res, 400, { erro: err.message || 'JSON inválido.' });
            return true;
          }
          try {
            const updated = appDb.updateSharedFileNote(currentUser, fileId, body?.note ?? null);
            if (updated.isQuarantined) {
              auditCtx.setResource({ type: 'file', id: updated.id, label: updated.name });
              auditCtx.mergeMetadata(
                buildQuarantineAuditMetadata({
                  isQuarantined: true,
                  sha256: updated.sha256,
                  originalExtension: updated.originalExtension,
                })
              );
              auditCtx.setSummary(buildQuarantineAuditSummary('file_note', updated.name));
            }
            sendJson(res, 200, { file: updated });
          } catch (err: any) {
            sendJson(res, getErrorStatus(err, 400), {
              erro: err.message || 'Erro ao atualizar nota do arquivo.',
            });
          }
          return true;
        }

        const fileId = decodeURIComponent(rest);

        // Renomear arquivo: PUT /api/files/:id
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          try {
            const updated = appDb.renameSharedFile(currentUser, fileId, String(body.name || ''));
            if (updated.isQuarantined) {
              auditCtx.setResource({ type: 'file', id: updated.id, label: updated.name });
              auditCtx.mergeMetadata(
                buildQuarantineAuditMetadata({
                  isQuarantined: true,
                  sha256: updated.sha256,
                  originalExtension: updated.originalExtension,
                })
              );
              auditCtx.setSummary(buildQuarantineAuditSummary('file_rename', updated.name));
            }
            sendJson(res, 200, { file: updated });
          } catch (err: any) {
            sendJson(res, getErrorStatus(err, 403), { erro: err.message || 'Erro ao renomear arquivo.' });
          }
          return true;
        }

        // Excluir arquivo: DELETE /api/files/:id
        if (method === 'DELETE') {
          const existingBefore = appDb.getSharedFileById(fileId, currentUser);
          if (existingBefore?.isQuarantined) {
            auditCtx.setResource({ type: 'file', id: existingBefore.id, label: existingBefore.name });
            auditCtx.mergeMetadata(
              buildQuarantineAuditMetadata({
                isQuarantined: true,
                sha256: existingBefore.sha256,
                originalExtension: existingBefore.originalExtension,
              })
            );
            auditCtx.setSummary(buildQuarantineAuditSummary('file_delete', existingBefore.name));
          }
          try {
            appDb.deleteSharedFile(currentUser, fileId);
            sendJson(res, 200, { ok: true });
          } catch (err: any) {
            sendJson(res, getErrorStatus(err, 403), { erro: err.message || 'Erro ao excluir arquivo.' });
          }
          return true;
        }
      }

      // 15. Tarefas Atribuíveis (/api/tasks)
      if (pathname === '/api/tasks' && method === 'GET') {
        const rawStatus = urlObj.searchParams.get('status')?.trim() || undefined;
        let statusFilter: TaskStatus | undefined;
        if (rawStatus) {
          if (!isValidTaskStatus(rawStatus)) {
            sendJson(res, 400, { erro: 'Estado de filtro inválido.' });
            return true;
          }
          statusFilter = rawStatus;
        }

        const rawScope = urlObj.searchParams.get('scope')?.trim() || undefined;
        let scopeFilter: 'mine' | 'created' | 'all' | undefined;
        if (rawScope) {
          if (rawScope !== 'mine' && rawScope !== 'created' && rawScope !== 'all') {
            sendJson(res, 400, { erro: 'Escopo de filtro inválido.' });
            return true;
          }
          scopeFilter = rawScope;
        }

        const assigneeId = urlObj.searchParams.get('assigneeId')?.trim() || undefined;
        const tasks = appDb.getAssignedTasksForUser(currentUser, {
          status: statusFilter,
          assigneeId,
          scope: scopeFilter,
        });
        sendJson(res, 200, { tasks });
        return true;
      }

      if (pathname === '/api/tasks/pending-count' && method === 'GET') {
        const pendingCount = appDb.getPendingAssignedTasksCountForUser(currentUser);
        sendJson(res, 200, { pendingCount });
        return true;
      }

      if (pathname === '/api/tasks' && method === 'POST') {
        sendJson(res, 403, { erro: 'A criação de tarefas deve ser feita exclusivamente pela aba de Gestão.' });
        return true;
      }

      if (pathname.startsWith('/api/tasks/')) {
        const rest = pathname.slice('/api/tasks/'.length);
        if (rest && !rest.includes('/')) {
          const taskId = decodeURIComponent(rest);

          if (method === 'GET') {
            const task = appDb.getAssignedTaskById(taskId, currentUser);
            if (!task) {
              sendJson(res, 404, { erro: 'Tarefa não encontrada.' });
              return true;
            }
            sendJson(res, 200, { task });
            return true;
          }

          if (method === 'PATCH' || method === 'PUT') {
            const body = await readJsonBody(req);
            try {
              const updates: UpdateAssignedTaskInput = {};
              if (body && typeof body === 'object' && !Array.isArray(body)) {
                if ('title' in body) updates.title = body.title;
                if ('description' in body) updates.description = body.description;
                if ('durationMinutes' in body) updates.durationMinutes = body.durationMinutes;
                if ('assigneeId' in body) updates.assigneeId = body.assigneeId;
                if ('status' in body) updates.status = body.status;
                if ('kanbanColumn' in body) updates.kanbanColumn = body.kanbanColumn;
              }
              const task = appDb.updateAssignedTask(taskId, currentUser, updates);
              sendJson(res, 200, { task });
            } catch (err: any) {
              sendJson(res, getErrorStatus(err, 400), {
                erro: err.message || 'Erro ao atualizar tarefa.',
              });
            }
            return true;
          }

          if (method === 'DELETE') {
            try {
              appDb.deleteAssignedTask(taskId, currentUser);
              sendJson(res, 200, { ok: true });
            } catch (err: any) {
              sendJson(res, getErrorStatus(err, 400), {
                erro: err.message || 'Erro ao excluir tarefa.',
              });
            }
            return true;
          }
        }
      }

      // 16. Bases Consolidadas (/api/bases) — Somente Admin
      if (pathname === '/api/bases' || pathname.startsWith('/api/bases/')) {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Acesso restrito ao Administrador.' });
          return true;
        }

        if (pathname === '/api/bases' && method === 'GET') {
          sendJson(res, 200, {
            bases: appDb.listGeneratedBases(),
            recentBaseNames: appDb.getUserRecentBaseNames(currentUser.id),
          });
          return true;
        }

        if (pathname === '/api/bases/recent-names' && method === 'PUT') {
          const body = await readJsonBody(req);
          const recentBaseNames = appDb.recordUserRecentBaseName(
            currentUser.id,
            String(body?.baseName || '')
          );
          sendJson(res, 200, { recentBaseNames });
          return true;
        }

        if (pathname === '/api/bases' && method === 'POST') {
          req.setTimeout(0);
          const contentType = String(req.headers['content-type'] || '').toLowerCase();
          const isJsonRequest =
            contentType.includes('application/json') ||
            (req as IncomingMessage & { body?: unknown }).body !== undefined;

          const fileUuid = crypto.randomUUID();
          const storageFilename = `base_${fileUuid}.csv`;
          const targetFilePath = path.join(appDb.uploadsDir, storageFilename);

          if (isJsonRequest) {
            try {
              const body = await readJsonBody(req, MAX_BASE_UPLOAD_BYTES);
              const csvContent = typeof body?.csvContent === 'string' ? body.csvContent : '';
              const buffer = Buffer.from(csvContent, 'utf-8');
              if (buffer.length === 0) {
                sendJson(res, 400, { erro: 'O arquivo CSV enviado está vazio.' });
                return true;
              }

              fs.writeFileSync(targetFilePath, buffer);
              const created = appDb.createGeneratedBase(currentUser, {
                id: fileUuid,
                storagePath: storageFilename,
                sizeBytes: buffer.length,
                baseName: String(body?.baseName || ''),
                ...(typeof body?.includeDate === 'boolean'
                  ? { includeDate: body.includeDate }
                  : {}),
                ...(typeof body?.includeTime === 'boolean'
                  ? { includeTime: body.includeTime }
                  : {}),
                ...(body?.includeTimestamp !== undefined
                  ? { includeTimestamp: Boolean(body.includeTimestamp) }
                  : {}),
                timestampSuffix: body?.timestampSuffix ?? null,
                rowCount: Number(body?.rowCount || 0),
                sourceFileNames: Array.isArray(body?.sourceFileNames)
                  ? body.sourceFileNames.map((item: unknown) => String(item))
                  : [],
              });
              sendJson(res, 201, created);
            } catch (err: any) {
              try {
                if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
              } catch {}
              sendJson(res, 400, { erro: err.message || 'Erro ao salvar a base CSV.' });
            }
            return true;
          }

          const rawMetaHeader = req.headers['x-base-meta'];
          const rawMeta = Array.isArray(rawMetaHeader) ? rawMetaHeader[0] : rawMetaHeader;
          let meta: Partial<CreateGeneratedBaseMetadata> = {};
          if (typeof rawMeta === 'string' && rawMeta.trim()) {
            try {
              let decoded = rawMeta.trim();
              try {
                decoded = decodeURIComponent(decoded);
              } catch {
                // mantém string original caso não esteja URI-encoded
              }
              const parsed = JSON.parse(decoded);
              if (parsed && typeof parsed === 'object') {
                meta = parsed;
              }
            } catch {
              sendJson(res, 400, { erro: 'Cabeçalho x-base-meta inválido.' });
              return true;
            }
          }

          try {
            const { size } = await streamUploadToFile(req, targetFilePath, MAX_BASE_UPLOAD_BYTES);
            if (size === 0) {
              try {
                if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
              } catch {}
              sendJson(res, 400, { erro: 'O arquivo CSV enviado está vazio.' });
              return true;
            }

            const created = appDb.createGeneratedBase(currentUser, {
              id: fileUuid,
              storagePath: storageFilename,
              sizeBytes: size,
              baseName: String(meta.baseName || ''),
              ...(typeof meta.includeDate === 'boolean' ? { includeDate: meta.includeDate } : {}),
              ...(typeof meta.includeTime === 'boolean' ? { includeTime: meta.includeTime } : {}),
              ...(meta.includeTimestamp !== undefined
                ? { includeTimestamp: Boolean(meta.includeTimestamp) }
                : {}),
              timestampSuffix: meta.timestampSuffix ?? null,
              rowCount: Number(meta.rowCount || 0),
              sourceFileNames: Array.isArray(meta.sourceFileNames)
                ? meta.sourceFileNames.map((item) => String(item))
                : [],
            });
            sendJson(res, 201, created);
          } catch (err: any) {
            try {
              if (fs.existsSync(targetFilePath)) fs.unlinkSync(targetFilePath);
            } catch {}
            sendJson(res, 400, { erro: err.message || 'Erro durante o envio da base CSV.' });
          }
          return true;
        }

        if (pathname.startsWith('/api/bases/')) {
          const rest = pathname.slice('/api/bases/'.length);

          if (rest.endsWith('/download') && method === 'GET') {
            req.setTimeout(0);
            const baseId = decodeURIComponent(rest.slice(0, -'/download'.length)).trim();
            if (!baseId) {
              sendJson(res, 404, { erro: 'Base não encontrada.' });
              return true;
            }

            const base = appDb.getGeneratedBaseById(baseId);
            if (!base) {
              sendJson(res, 404, { erro: 'Base não encontrada.' });
              return true;
            }

            const filePath = path.join(appDb.uploadsDir, path.basename(base.storagePath));
            if (!fs.existsSync(filePath)) {
              sendJson(res, 404, { erro: 'Arquivo físico da base não encontrado no servidor.' });
              return true;
            }

            const stat = fs.statSync(filePath);
            const asciiSafe =
              (base.name || 'base.csv')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^\x20-\x7E]|["\\;]/g, '_')
                .trim() || 'base.csv';
            const encodedName = encodeURIComponent(base.name || 'base.csv');

            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Length', String(stat.size));
            res.setHeader(
              'Content-Disposition',
              `attachment; filename="${asciiSafe}"; filename*=UTF-8''${encodedName}`
            );
            res.setHeader('Cache-Control', 'no-store');

            const stream = fs.createReadStream(filePath);
            stream.on('error', () => {
              if (!res.headersSent) {
                sendJson(res, 500, { erro: 'Erro ao ler o arquivo da base.' });
              } else {
                res.end();
              }
            });
            stream.pipe(res);
            return true;
          }

          if (!rest.includes('/')) {
            const baseId = decodeURIComponent(rest).trim();
            if (baseId && method === 'PUT') {
              const body = await readJsonBody(req);
              const input: RenameGeneratedBaseInput = {
                baseName: String(body?.baseName ?? ''),
                ...(typeof body?.includeDate === 'boolean'
                  ? { includeDate: body.includeDate }
                  : {}),
                ...(typeof body?.includeTime === 'boolean'
                  ? { includeTime: body.includeTime }
                  : {}),
                ...(body?.includeTimestamp !== undefined
                  ? { includeTimestamp: Boolean(body.includeTimestamp) }
                  : {}),
                timestampSuffix: body?.timestampSuffix ?? null,
              };
              const updated = appDb.renameGeneratedBase(currentUser, baseId, input);
              if (!updated) {
                sendJson(res, 404, { erro: 'Base não encontrada.' });
                return true;
              }
              sendJson(res, 200, updated);
              return true;
            }

            if (baseId && method === 'DELETE') {
              const deleted = appDb.deleteGeneratedBase(baseId);
              if (!deleted) {
                sendJson(res, 404, { erro: 'Base não encontrada.' });
                return true;
              }
              sendJson(res, 200, { ok: true });
              return true;
            }
          }
        }
      }

      // 17. Gestão de Links de Compartilhamento (/api/share-links) — RBAC A3
      if (pathname === '/api/share-links' && method === 'POST') {
        const body = await readJsonBody(req);
        const validation = validateCreateShareLinkInput(body);
        if (!validation.valid) {
          sendJson(res, 400, { erro: validation.error });
          return true;
        }
        try {
          const created = appDb.createShareLink(currentUser, validation.sanitized);
          const isQuarantineShare =
            (validation.sanitized.resourceType === 'folder' &&
              appDb.isQuarantineFolder(validation.sanitized.resourceId)) ||
            (validation.sanitized.resourceType === 'file' &&
              appDb.isSharedFileQuarantined(validation.sanitized.resourceId));
          const sharedFileMeta =
            isQuarantineShare && validation.sanitized.resourceType === 'file'
              ? appDb.getSharedFileById(validation.sanitized.resourceId, currentUser)
              : null;

          auditCtx.setResource({
            type: 'share_link',
            id: created.link.id,
            label: `${validation.sanitized.resourceType}:${validation.sanitized.resourceId}`,
          });
          auditCtx.mergeMetadata({
            mode: validation.sanitized.mode,
            resourceType: validation.sanitized.resourceType,
            resourceId: validation.sanitized.resourceId,
            isCustomSlug: Boolean(created.link.customSlug),
            ...(isQuarantineShare
              ? buildQuarantineAuditMetadata({
                  isQuarantine: true,
                  sha256: sharedFileMeta?.sha256,
                  originalExtension: sharedFileMeta?.originalExtension,
                })
              : {}),
          });
          if (isQuarantineShare) {
            auditCtx.setSummary(
              buildQuarantineAuditSummary(
                'share_link_create',
                sharedFileMeta?.name || validation.sanitized.resourceId
              )
            );
          }
          sendJson(res, 201, created);
        } catch (err: any) {
          if (err instanceof ShareOperationError) {
            sendJson(res, err.status, {
              erro: err.message,
              ...(err.code ? { code: err.code } : {}),
            });
          } else {
            sendJson(res, 400, { erro: err.message || 'Erro ao criar link de compartilhamento.' });
          }
        }
        return true;
      }

      if (pathname === '/api/share-links' && method === 'GET') {
        const resourceType = urlObj.searchParams.get('resourceType');
        const resourceId = (urlObj.searchParams.get('resourceId') || '').trim();
        if (
          (resourceType !== 'note' && resourceType !== 'file' && resourceType !== 'folder') ||
          !resourceId
        ) {
          sendJson(res, 400, {
            erro: 'Informe resourceType ("note", "file" ou "folder") e resourceId válidos.',
          });
          return true;
        }
        try {
          const links = appDb.listShareLinksForResource(currentUser, resourceType, resourceId);
          sendJson(res, 200, { links });
        } catch (err: any) {
          if (err instanceof ShareOperationError) {
            sendJson(res, err.status, {
              erro: err.message,
              ...(err.code ? { code: err.code } : {}),
            });
          } else {
            sendJson(res, 400, { erro: err.message || 'Erro ao listar links de compartilhamento.' });
          }
        }
        return true;
      }

      if (pathname.startsWith('/api/share-links/') && method === 'DELETE') {
        const linkId = decodeURIComponent(pathname.slice('/api/share-links/'.length)).trim();
        if (!linkId) {
          sendJson(res, 400, { erro: 'Identificador do link inválido.' });
          return true;
        }
        try {
          const link = appDb.revokeShareLink(currentUser, linkId);
          auditCtx.setResource({
            type: 'share_link',
            id: link.id,
            label: `${link.resourceType}:${link.resourceId}`,
          });
          sendJson(res, 200, { ok: true, link });
        } catch (err: any) {
          if (err instanceof ShareOperationError) {
            sendJson(res, err.status, {
              erro: err.message,
              ...(err.code ? { code: err.code } : {}),
            });
          } else {
            sendJson(res, 400, { erro: err.message || 'Erro ao revogar link de compartilhamento.' });
          }
        }
        return true;
      }

      // 18. Crachás (/api/crachas/save e alias /api/badges/save)
      if ((pathname === '/api/crachas/save' || pathname === '/api/badges/save') && method === 'POST') {
        if (currentUser.role !== 'admin') {
          sendJson(res, 403, { erro: 'Apenas o Admin pode gerar e salvar crachás.' });
          return true;
        }

        let body: any;
        try {
          body = await readJsonBody(req, 15 * 1024 * 1024);
        } catch (err: any) {
          sendJson(res, 400, { erro: err.message || 'Payload inválido.' });
          return true;
        }

        const rawImage = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
        if (!rawImage) {
          sendJson(res, 400, { erro: 'A imagem do crachá em base64 é obrigatória.' });
          return true;
        }

        let base64Payload = rawImage;
        if (/^data:/i.test(rawImage)) {
          const pngPrefixMatch = rawImage.match(/^data:image\/png;base64,(.+)$/i);
          if (!pngPrefixMatch) {
            sendJson(res, 400, {
              erro: 'Formato de imagem inválido. O crachá deve ser um arquivo PNG válido.',
            });
            return true;
          }
          base64Payload = pngPrefixMatch[1];
        }

        const pngBuffer = Buffer.from(base64Payload.replace(/\s+/g, ''), 'base64');

        try {
          const result = appDb.saveCrachaBadgeFile(currentUser, {
            name: String(body?.name || ''),
            roleLabel: body?.roleLabel !== undefined ? String(body.roleLabel) : undefined,
            gender: body?.gender !== undefined ? String(body.gender) : undefined,
            pngBuffer,
            note: body?.note,
          });
          auditCtx.setResource({
            type: 'cracha',
            id: result.file?.id ?? null,
            label: String(body?.name || '').trim() || null,
          });
          sendJson(res, 201, result);
        } catch (err: any) {
          sendJson(res, getErrorStatus(err, 400), { erro: err.message || 'Erro ao salvar crachá.' });
        }
        return true;
      }

      if (pathname === '/api/audit' || pathname.startsWith('/api/audit/')) {
        return handleAuditRoutes({
          req,
          res,
          urlObj,
          pathname,
          method,
          currentUser,
          appDb,
          sendJson,
          auditCtx,
        });
      }

      if (pathname === '/api/resource-links' || pathname.startsWith('/api/resource-links/')) {
        return handleResourceLinksRoutes({
          req,
          res,
          urlObj,
          pathname,
          method,
          currentUser,
          appDb,
          readJsonBody,
          sendJson,
          auditCtx,
        });
      }

      if (pathname === '/api/gestao' || pathname.startsWith('/api/gestao/')) {
        return handleGestaoRoutes({
          req,
          res,
          urlObj,
          pathname,
          method,
          currentUser,
          gestaoDb: appDb.gestao,
          readJsonBody,
          sendJson,
        });
      }

      sendJson(res, 404, { erro: `Rota de API não encontrada: ${method} ${pathname}` });
      return true;
    } catch (err: any) {
      if (pathname.startsWith('/api/share/')) {
        sendShareJson(res, 500, { erro: err.message || 'Erro interno no servidor.' });
      } else {
        sendJson(res, 500, { erro: err.message || 'Erro interno no servidor.' });
      }
      return true;
    }
  };
}

/**
 * Plugin do Vite para atender todas as rotas /api durante npm run dev / npm run preview.
 */
export function benhermesApiPlugin(customDb?: AppDatabase): Plugin {
  let handler: ReturnType<typeof createApiHandler> | null = null;
  const getHandler = () => {
    if (!handler) {
      const db = customDb || new AppDatabase();
      handler = createApiHandler(db, { enforceIp: process.env.ENFORCE_IP !== 'false' });
    }
    return handler;
  };

  return {
    name: 'benhermes-api-plugin',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await getHandler()(req, res);
        if (!handled) next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await getHandler()(req, res);
        if (!handled) next();
      });
    },
  };
}
