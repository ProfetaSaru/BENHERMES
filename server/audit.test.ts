import crypto from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AppDatabase, type PublicUser } from './db.ts';
import { createApiHandler } from './apiRouter.ts';
import { criarCofre } from './senhas/cripto.ts';
import {
  AUDIT_MODULES,
  AUDIT_EXPORT_MAX_ROWS,
  type AuditListResponse,
  type AuditMetaResponse,
} from '../src/types/audit.ts';
import {
  classifyAuditRequest,
  sanitizeAuditPath,
} from './auditCatalog.ts';
import {
  AUDIT_METADATA_MAX_ARRAY_ITEMS,
  AUDIT_METADATA_MAX_JSON_BYTES,
  AUDIT_METADATA_MAX_KEYS,
  AUDIT_METADATA_MAX_STRING_LENGTH,
  AutosaveDeduplicator,
  attachAuditHook,
  createAuditRequestContext,
  ensureAuditSchema,
  getAuditMeta,
  listAuditLogsForExport,
  queryAuditLogs,
  recordDirectAuditEvent,
  sanitizeAuditMetadata,
  sanitizeSenhasRequestMetadata,
  serializeAuditMetadata,
} from './auditLog.ts';
import {
  buildAuditCsv,
  buildAuditJson,
  buildAuditXlsx,
  sanitizeSpreadsheetCell,
} from './auditExport.ts';
import { handleAuditRoutes } from './auditRoutes.ts';

function createMockReq(options: {
  method?: string;
  url?: string;
  ip?: string;
  userAgent?: string;
  headers?: Record<string, string>;
}): any {
  return {
    method: options.method ?? 'GET',
    url: options.url ?? '/api/audit',
    headers: {
      ...(options.userAgent ? { 'user-agent': options.userAgent } : {}),
      ...(options.ip ? { 'x-forwarded-for': options.ip } : {}),
      ...(options.headers ?? {}),
    },
    socket: {
      remoteAddress: options.ip ?? '127.0.0.1',
    },
  };
}

async function invokeAuditRoute(params: {
  appDb: AppDatabase;
  method: string;
  url: string;
  currentUser: PublicUser;
  ip?: string;
  withAuditHook?: boolean;
}): Promise<{
  handled: boolean;
  status: number;
  headers: Record<string, string>;
  rawBuffer: Buffer;
  data: any;
}> {
  const urlObj = new URL(params.url, 'http://localhost');
  const req = createMockReq({
    method: params.method,
    url: params.url,
    ip: params.ip ?? '127.0.0.1',
    userAgent: 'Vitest-Audit/1.0',
  });

  const chunks: Buffer[] = [];
  const resHeaders: Record<string, string> = {};
  const res: any = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 200;
  res.headersSent = false;
  res.setHeader = (k: string, v: string) => {
    resHeaders[k.toLowerCase()] = v;
  };

  let auditCtx: ReturnType<typeof createAuditRequestContext> | undefined;
  if (params.withAuditHook) {
    auditCtx = createAuditRequestContext(req, urlObj, params.method);
    auditCtx.setActor(params.currentUser);
    attachAuditHook(params.appDb.db, req, res, auditCtx);
  }

  const finishPromise = new Promise<void>((resolve) => {
    res.once('finish', resolve);
  });

  const handled = await handleAuditRoutes({
    req,
    res,
    urlObj,
    pathname: urlObj.pathname,
    method: params.method.toUpperCase(),
    currentUser: params.currentUser,
    appDb: params.appDb,
    auditCtx,
  });

  if (handled) {
    await finishPromise;
  }

  const rawBuffer = Buffer.concat(chunks);
  let data: any = null;
  if (rawBuffer.length > 0) {
    const text = rawBuffer.toString('utf-8');
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  return {
    handled,
    status: res.statusCode,
    headers: resHeaders,
    rawBuffer,
    data,
  };
}

describe('Log Centralizado de Auditoria — Backend Core (S6)', () => {
  let appDb: AppDatabase;
  let admin: PublicUser;
  let gerente: PublicUser;
  let supervisor: PublicUser;
  let operador: PublicUser;

  beforeEach(() => {
    appDb = new AppDatabase(':memory:');
    ensureAuditSchema(appDb.db);

    admin = appDb.listUsers().find((u) => u.role === 'admin')!;
    gerente = appDb.createUser({
      username: 'gerente_audit',
      displayName: 'Gerente Auditoria',
      password: '123',
      role: 'gerente',
    });
    supervisor = appDb.createUser({
      username: 'sup_audit',
      displayName: 'Supervisor Auditoria',
      password: '123',
      role: 'supervisor',
    });
    operador = appDb.createUser({
      username: 'op_audit',
      displayName: 'Operador Auditoria',
      password: '123',
      role: 'operador',
      supervisorId: supervisor.id,
    });
  });

  // ==========================================
  // 1. Schema, Triggers Append-Only e Snapshot Imutável
  // ==========================================
  describe('Schema SQLite, Triggers Append-Only e Snapshot do Ator', () => {
    it('cria tabela, 7 índices e 2 triggers idempotentemente', () => {
      // Segunda chamada deve ser idempotente
      expect(() => ensureAuditSchema(appDb.db)).not.toThrow();

      const indexes = appDb.db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'audit_logs'`)
        .all() as Array<{ name: string }>;
      const indexNames = new Set(indexes.map((i) => i.name));
      expect(indexNames.has('idx_audit_logs_created_id')).toBe(true);
      expect(indexNames.has('idx_audit_logs_module_created')).toBe(true);
      expect(indexNames.has('idx_audit_logs_outcome_created')).toBe(true);
      expect(indexNames.has('idx_audit_logs_actor_user_id')).toBe(true);
      expect(indexNames.has('idx_audit_logs_actor_username')).toBe(true);
      expect(indexNames.has('idx_audit_logs_action')).toBe(true);
      expect(indexNames.has('idx_audit_logs_client_ip')).toBe(true);

      const triggers = appDb.db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_logs'`)
        .all() as Array<{ name: string }>;
      const triggerNames = new Set(triggers.map((t) => t.name));
      expect(triggerNames.has('trg_audit_logs_no_update')).toBe(true);
      expect(triggerNames.has('trg_audit_logs_no_delete')).toBe(true);
    });

    it('rejeita UPDATE e DELETE diretos na tabela audit_logs via triggers ABORT', () => {
      const inserted = recordDirectAuditEvent(appDb.db, {
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorDisplayName: admin.displayName,
        actorRole: admin.role,
        method: 'POST',
        path: '/api/users',
        module: 'users',
        action: 'users.create',
        statusCode: 201,
        summary: 'Criou usuário de teste',
      });
      expect(inserted).not.toBeNull();

      expect(() => {
        appDb.db.prepare(`UPDATE audit_logs SET summary = 'adulterado' WHERE id = ?`).run(inserted!.id);
      }).toThrow(/imutável|UPDATE/i);

      expect(() => {
        appDb.db.prepare(`DELETE FROM audit_logs WHERE id = ?`).run(inserted!.id);
      }).toThrow(/imutável|DELETE/i);

      // Registro permanece intacto
      const list = queryAuditLogs(appDb.db);
      expect(list.total).toBe(1);
      expect(list.items[0].summary).toBe('Criou usuário de teste');
    });

    it('preserva o snapshot do ator mesmo após exclusão da conta em users (sem ON DELETE CASCADE)', () => {
      const tempUser = appDb.createUser({
        username: 'ex_colaborador',
        displayName: 'Ex Colaborador',
        password: '123',
        role: 'supervisor',
      });

      recordDirectAuditEvent(appDb.db, {
        actorUserId: tempUser.id,
        actorUsername: tempUser.username,
        actorDisplayName: tempUser.displayName,
        actorRole: tempUser.role,
        method: 'POST',
        path: '/api/notes',
        module: 'notes',
        action: 'notes.create',
        statusCode: 201,
        summary: 'Criou anotação antes de ser removido',
      });

      // Exclui o usuário da tabela users (PRAGMA foreign_keys = ON está ativo)
      appDb.deleteUser(tempUser.id);
      expect(appDb.getUserById(tempUser.id)).toBeNull();

      // Snapshot permanece íntegro no log e nos metadados
      const logs = queryAuditLogs(appDb.db, { actor: tempUser.id });
      expect(logs.total).toBe(1);
      expect(logs.items[0].actorUserId).toBe(tempUser.id);
      expect(logs.items[0].actorUsername).toBe('ex_colaborador');
      expect(logs.items[0].actorDisplayName).toBe('Ex Colaborador');
      expect(logs.items[0].actorRole).toBe('supervisor');

      const meta = getAuditMeta(appDb.db);
      expect(meta.actors.some((a) => a.userId === tempUser.id && a.displayName === 'Ex Colaborador')).toBe(true);
    });
  });

  // ==========================================
  // 2. Sanitização S6 (Zero Vazamento de Segredos e Limites)
  // ==========================================
  describe('Sanitização S6 de Paths e Metadados', () => {
    it('remove querystring (?token=...) e mascara /api/share/<token> em sanitizeAuditPath', () => {
      expect(sanitizeAuditPath('/api/files/f1/download?token=eyJhbGciOiJIUzI1NiJ9.abc.def')).toBe(
        '/api/files/f1/download'
      );
      expect(sanitizeAuditPath('/api/share/SecretTokenXYZ987654321/unlock?foo=bar#frag')).toBe(
        '/api/share/[REDACTED]/unlock'
      );
      expect(sanitizeAuditPath('/api/share/SecretTokenXYZ987654321')).toBe(
        '/api/share/[REDACTED]'
      );
      expect(sanitizeAuditPath('//api//share//TokenDuplicado/download')).toBe(
        '/api/share/[REDACTED]/download'
      );
      // Não mascara /api/share-links/:id (UUID de gestão)
      expect(sanitizeAuditPath('/api/share-links/link-uuid-42')).toBe('/api/share-links/link-uuid-42');
    });

    it('redige chaves sensíveis recursivamente, omite payloads grandes e redige padrões em strings', () => {
      const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiIxMjMifQ.signaturePart123456';
      const fakeShareGrant = 'eyJ2IjoxLCJsaW5rSWQiOiJsaW5rLTEifQ.hmacSignatureValue1234567890';
      const fakeSha256 = 'sha256=' + 'a'.repeat(64);
      const fakeDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk';

      const sanitized = sanitizeAuditMetadata({
        username: 'admin',
        password: 'SuperSecretPassword!',
        currentPassword: 'old',
        newPassword: 'new',
        senha: 'Minh@Senha123',
        senha_cifrada: 'aes-gcm-cipher',
        token: 'tok-123',
        grantToken: 'grant-123',
        secret: 'my-secret',
        tokenHash: 'hash-123',
        signature: 'sig-123',
        cookie: 'benhermes_token=abc',
        cofre: 'vault-key',
        'x-argus-token': 'argus-secret',
        'x-share-grant': fakeShareGrant,
        imageBase64: 'A'.repeat(5000),
        csvContent: 'col1;col2\n1;2',
        mapa: { dias: { '2026-01-01': [] } },
        reportText: 'texto longo do relatorio',
        content: 'conteudo da anotacao',
        dados: { bruto: true },
        historico: [{ id: '1' }],
        fieldValues: { a: '1' },
        tasksByTemplate: { t: [] },
        fieldsByTemplate: { t: {} },
        nested: {
          api_key: 'sk-12345',
          safeField: 'ok',
        },
        inlineJwt: `Token recebido: ${fakeJwt}`,
        inlineBearer: 'Header: Bearer mySuperSecretBearerToken999',
        inlineSha: `Assinatura ${fakeSha256}`,
        inlineDataUri: fakeDataUri,
        inlineShareUrl: 'Link: /api/share/rawShareTokenAbcdef123456789/download?token=abc',
      });

      const serialized = JSON.stringify(sanitized);

      // Nenhum segredo ou payload bruto pode sobreviver
      expect(serialized).not.toContain('SuperSecretPassword!');
      expect(serialized).not.toContain('Minh@Senha123');
      expect(serialized).not.toContain('aes-gcm-cipher');
      expect(serialized).not.toContain('tok-123');
      expect(serialized).not.toContain('grant-123');
      expect(serialized).not.toContain('my-secret');
      expect(serialized).not.toContain('hash-123');
      expect(serialized).not.toContain('sig-123');
      expect(serialized).not.toContain('benhermes_token=abc');
      expect(serialized).not.toContain('vault-key');
      expect(serialized).not.toContain('argus-secret');
      expect(serialized).not.toContain('sk-12345');
      expect(serialized).not.toContain(fakeJwt);
      expect(serialized).not.toContain(fakeShareGrant);
      expect(serialized).not.toContain('mySuperSecretBearerToken999');
      expect(serialized).not.toContain(fakeSha256);
      expect(serialized).not.toContain('iVBORw0KGgo');
      expect(serialized).not.toContain('rawShareTokenAbcdef123456789');
      expect(serialized).not.toContain('texto longo do relatorio');
      expect(serialized).not.toContain('col1;col2');
      expect(serialized).not.toContain('conteudo da anotacao');

      // Verifica substituições esperadas em objeto menor (sem estourar limite de 20 chaves)
      const focused = sanitizeAuditMetadata({
        password: '123',
        imageBase64: 'xyz',
        inlineJwt: fakeJwt,
        inlineBearer: 'Bearer secretTokenValue99',
        inlineSha: fakeSha256,
        inlineDataUri: fakeDataUri,
        inlineShare: '/api/share/mySecretShareToken999/unlock',
        nested: { apiKey: 'k', ok: true },
      });
      expect(focused.password).toBe('[REDACTED]');
      expect(focused.imageBase64).toBe('[OMITTED:3 chars]');
      expect(focused.inlineJwt).toBe('[REDACTED:jwt]');
      expect(focused.inlineBearer).toBe('[REDACTED:bearer]');
      expect(focused.inlineSha).toBe('[REDACTED:sha256]');
      expect(focused.inlineDataUri).toBe('[REDACTED:data-uri]');
      expect(focused.inlineShare).toBe('/api/share/[REDACTED]/unlock');
      expect((focused.nested as any).apiKey).toBe('[REDACTED]');
      expect((focused.nested as any).ok).toBe(true);
    });

    it('impõe limites estruturais (depth 3, 20 chaves, 15 itens, 240 chars, 4096 bytes) e trata referências circulares', () => {
      // Profundidade
      const deep = { l1: { l2: { l3: { l4: 'nao-deve-aparecer' }, ok: 'sim' } } };
      const sanitizedDeep = sanitizeAuditMetadata(deep) as any;
      expect(sanitizedDeep.l1.l2.ok).toBe('sim');
      expect(sanitizedDeep.l1.l2.l3).toBe('[TRUNCATED:depth]');

      // Máximo de chaves por objeto
      const manyKeys: Record<string, number> = {};
      for (let i = 0; i < 35; i++) manyKeys[`k${i}`] = i;
      const sanitizedKeys = sanitizeAuditMetadata(manyKeys);
      expect(Object.keys(sanitizedKeys).length).toBeLessThanOrEqual(AUDIT_METADATA_MAX_KEYS);

      // Máximo de itens por array
      const manyItems = { arr: Array.from({ length: 30 }, (_, i) => i) };
      const sanitizedArr = sanitizeAuditMetadata(manyItems) as any;
      expect(sanitizedArr.arr.length).toBeLessThanOrEqual(AUDIT_METADATA_MAX_ARRAY_ITEMS);

      // Máximo de caracteres por string
      const longStr = { msg: 'x'.repeat(500) };
      const sanitizedStr = sanitizeAuditMetadata(longStr) as any;
      expect(sanitizedStr.msg.length).toBeLessThanOrEqual(AUDIT_METADATA_MAX_STRING_LENGTH);

      // Máximo de bytes no JSON final (4096 bytes)
      const hugeObj: Record<string, unknown> = {};
      for (let i = 0; i < 20; i++) {
        hugeObj[`field_${i}`] = Array.from({ length: 15 }, () => 'a'.repeat(230));
      }
      const serialized = serializeAuditMetadata(hugeObj);
      expect(Buffer.byteLength(serialized, 'utf-8')).toBeLessThanOrEqual(AUDIT_METADATA_MAX_JSON_BYTES);

      // Referência circular
      const circular: any = { name: 'loop' };
      circular.self = circular;
      const sanitizedCircular = sanitizeAuditMetadata(circular) as any;
      expect(sanitizedCircular.name).toBe('loop');
      expect(sanitizedCircular.self).toBe('[CIRCULAR]');
    });

    it('aplica allowlist estrita em sanitizeSenhasRequestMetadata sem vazar senhas', () => {
      const meta = sanitizeSenhasRequestMetadata({
        nome: 'Maria Silva',
        login: 'MARIA.SILVA@35459',
        sistema: 'vanguard',
        status: 'alterada',
        senha: 'SENHA_SUPER_SECRETA_NAO_VAZAR',
        senhas: { vanguard: 'abc', bencot: 'def' },
        equipes: [{ codigo: '1', nome: 'A' }, { codigo: '2', nome: 'B' }],
        campoArbitrario: 'ignorar',
      });
      expect(meta).toEqual({
        nome: 'Maria Silva',
        login: 'MARIA.SILVA@35459',
        sistema: 'vanguard',
        status: 'alterada',
        quantidadeEquipes: 2,
      });
      expect(JSON.stringify(meta)).not.toContain('SENHA_SUPER_SECRETA');
    });
  });

  // ==========================================
  // 3. Catálogo de Rotas, Ruído, Fallback e AutosaveDeduplicator
  // ==========================================
  describe('Catálogo de Classificação (22 módulos), Ruído, Fallback e Autosave', () => {
    it('exclui ruídos em 2xx e /api/auth/me em 401, mas registra 401/403/429 relevantes', () => {
      // Ruído excluído
      expect(classifyAuditRequest({ method: 'GET', path: '/api/health', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/auth/me', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/auth/me', statusCode: 401 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/notes/unread-count', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/tasks/pending-count', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/integracoes/bencalls/status', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/drafts', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'PUT', path: '/api/drafts', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/users', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/audit', statusCode: 200 }).shouldRecord).toBe(false);
      expect(classifyAuditRequest({ method: 'GET', path: '/api/audit/meta', statusCode: 200 }).shouldRecord).toBe(false);

      // Segurança sempre gravada
      const ipBlocked = classifyAuditRequest({
        method: 'GET',
        path: '/api/health',
        statusCode: 403,
        ipBlocked: true,
      });
      expect(ipBlocked.shouldRecord).toBe(true);
      expect(ipBlocked.module).toBe('security');
      expect(ipBlocked.action).toBe('security.ip_blocked');
      expect(ipBlocked.outcome).toBe('denied');

      const auditDenied = classifyAuditRequest({ method: 'GET', path: '/api/audit', statusCode: 403 });
      expect(auditDenied.shouldRecord).toBe(true);
      expect(auditDenied.module).toBe('audit');
      expect(auditDenied.action).toBe('audit.access_denied');
      expect(auditDenied.outcome).toBe('denied');

      const rateLimited = classifyAuditRequest({
        method: 'POST',
        path: '/api/share/secretToken/unlock',
        statusCode: 429,
      });
      expect(rateLimited.shouldRecord).toBe(true);
      expect(rateLimited.module).toBe('security');
      expect(rateLimited.action).toBe('security.rate_limited');
      expect(rateLimited.outcome).toBe('denied');

      const draftsDenied = classifyAuditRequest({ method: 'PUT', path: '/api/drafts', statusCode: 401 });
      expect(draftsDenied.shouldRecord).toBe(true);
      expect(draftsDenied.outcome).toBe('denied');

      const pollingDenied = classifyAuditRequest({
        method: 'GET',
        path: '/api/integracoes/bencalls/status',
        statusCode: 403,
      });
      expect(pollingDenied.shouldRecord).toBe(true);
      expect(pollingDenied.outcome).toBe('denied');
    });

    it('cobre todos os 22 módulos e downloads/views/senhas/exportação obrigatórios', () => {
      const sampleCases: Array<{
        input: Parameters<typeof classifyAuditRequest>[0];
        expectedModule: string;
        expectedAction: string;
        expectedRecord: boolean;
      }> = [
        { input: { method: 'POST', path: '/api/auth/login', statusCode: 200 }, expectedModule: 'auth', expectedAction: 'auth.login', expectedRecord: true },
        { input: { method: 'POST', path: '/api/auth/login', statusCode: 401 }, expectedModule: 'auth', expectedAction: 'auth.login_failed', expectedRecord: true },
        { input: { method: 'POST', path: '/api/users', statusCode: 201 }, expectedModule: 'users', expectedAction: 'users.create', expectedRecord: true },
        { input: { method: 'POST', path: '/api/reports/autosave', statusCode: 200, autosaveExisted: false }, expectedModule: 'reports', expectedAction: 'reports.autosave_create', expectedRecord: true },
        { input: { method: 'POST', path: '/api/reports/autosave', statusCode: 200, autosaveExisted: true }, expectedModule: 'reports', expectedAction: 'reports.autosave_update', expectedRecord: true },
        { input: { method: 'POST', path: '/api/notes', statusCode: 201 }, expectedModule: 'notes', expectedAction: 'notes.create', expectedRecord: true },
        { input: { method: 'GET', path: '/api/files/f1/download', statusCode: 200 }, expectedModule: 'files', expectedAction: 'files.download', expectedRecord: true },
        { input: { method: 'GET', path: '/api/files/f1/view', statusCode: 200 }, expectedModule: 'files', expectedAction: 'files.view', expectedRecord: true },
        { input: { method: 'PATCH', path: '/api/tasks/t1', statusCode: 200 }, expectedModule: 'tasks', expectedAction: 'tasks.update', expectedRecord: true },
        { input: { method: 'PUT', path: '/api/gestao/demands/d1/kanban', statusCode: 200 }, expectedModule: 'gestao', expectedAction: 'gestao.demand_kanban_move', expectedRecord: true },
        { input: { method: 'GET', path: '/api/resource-links/rl1/file/download', statusCode: 200 }, expectedModule: 'resource_links', expectedAction: 'resource_links.file_download', expectedRecord: true },
        { input: { method: 'GET', path: '/api/share/token123/download', statusCode: 200 }, expectedModule: 'share', expectedAction: 'share.download', expectedRecord: true },
        { input: { method: 'GET', path: '/api/share/token123/folder', statusCode: 200 }, expectedModule: 'share', expectedAction: 'share.folder_view', expectedRecord: true },
        { input: { method: 'GET', path: '/api/bases/b1/download', statusCode: 200 }, expectedModule: 'bases', expectedAction: 'bases.download', expectedRecord: true },
        { input: { method: 'POST', path: '/api/crachas/save', statusCode: 201 }, expectedModule: 'crachas', expectedAction: 'crachas.save', expectedRecord: true },
        { input: { method: 'PUT', path: '/api/escala', statusCode: 200 }, expectedModule: 'escala', expectedAction: 'escala.update', expectedRecord: true },
        { input: { method: 'POST', path: '/api/ranking/comentarios', statusCode: 200 }, expectedModule: 'ranking', expectedAction: 'ranking.comments_generate', expectedRecord: true },
        { input: { method: 'POST', path: '/api/argus', statusCode: 200 }, expectedModule: 'discadora', expectedAction: 'discadora.argus_query', expectedRecord: true },
        { input: { method: 'PUT', path: '/api/whatsapp', statusCode: 200 }, expectedModule: 'whatsapp', expectedAction: 'whatsapp.map_update', expectedRecord: true },
        { input: { method: 'PUT', path: '/api/feriados', statusCode: 200 }, expectedModule: 'feriados', expectedAction: 'feriados.update', expectedRecord: true },
        { input: { method: 'PUT', path: '/api/novo-colaborador/sistemas', statusCode: 200 }, expectedModule: 'novo_colaborador', expectedAction: 'novo_colaborador.catalog_update', expectedRecord: true },
        { input: { method: 'GET', path: '/api/senhas/funcionarios', statusCode: 200 }, expectedModule: 'senhas', expectedAction: 'senhas.view_list', expectedRecord: true },
        { input: { method: 'POST', path: '/api/integracoes/bencalls/eventos', statusCode: 200 }, expectedModule: 'integracoes', expectedAction: 'integracoes.bencalls_webhook', expectedRecord: true },
        { input: { method: 'GET', path: '/api/audit/export', statusCode: 200 }, expectedModule: 'audit', expectedAction: 'audit.export', expectedRecord: true },
        { input: { method: 'GET', path: '/api/health', statusCode: 403, ipBlocked: true }, expectedModule: 'security', expectedAction: 'security.ip_blocked', expectedRecord: true },
        { input: { method: 'DELETE', path: '/api/rota-futura/abc', statusCode: 200 }, expectedModule: 'sistema', expectedAction: 'sistema.delete', expectedRecord: true },
      ];

      const coveredModules = new Set<string>();
      for (const tc of sampleCases) {
        const res = classifyAuditRequest(tc.input);
        expect(res.shouldRecord).toBe(tc.expectedRecord);
        expect(res.module).toBe(tc.expectedModule);
        expect(res.action).toBe(tc.expectedAction);
        coveredModules.add(res.module);
      }

      // Garante que todos os 22 módulos definidos no contrato são produzidos pelo catálogo
      for (const mod of AUDIT_MODULES) {
        expect(coveredModules.has(mod)).toBe(true);
      }
    });

    it('aplica fallback genérico para rotas futuras não catalogadas', () => {
      const mutation = classifyAuditRequest({
        method: 'DELETE',
        path: '/api/modulo-novo/item-99',
        statusCode: 200,
      });
      expect(mutation.shouldRecord).toBe(true);
      expect(mutation.module).toBe('sistema');
      expect(mutation.action).toBe('sistema.delete');
      expect(mutation.resourceId).toBe('item-99');

      const deniedGet = classifyAuditRequest({
        method: 'GET',
        path: '/api/modulo-novo/secreto',
        statusCode: 403,
      });
      expect(deniedGet.shouldRecord).toBe(true);
      expect(deniedGet.module).toBe('security');
      expect(deniedGet.action).toBe('security.forbidden');
      expect(deniedGet.outcome).toBe('denied');

      const normalGet = classifyAuditRequest({
        method: 'GET',
        path: '/api/modulo-novo/lista',
        statusCode: 200,
      });
      expect(normalGet.shouldRecord).toBe(false);
    });

    it('deduplica autosaves na janela de 5 minutos e respeita cap de chaves', () => {
      const dedup = new AutosaveDeduplicator({ windowMs: 300_000, maxKeys: 5 });
      const t0 = 1_700_000_000_000;

      // 1ª gravação permitida
      expect(dedup.shouldSkip('u1', 'r1', t0)).toBe(false);
      // Dentro de 5 min -> skip
      expect(dedup.shouldSkip('u1', 'r1', t0 + 60_000)).toBe(true);
      expect(dedup.shouldSkip('u1', 'r1', t0 + 299_999)).toBe(true);
      // Outro relatório -> permitido
      expect(dedup.shouldSkip('u1', 'r2', t0 + 10_000)).toBe(false);
      // Após 5 min -> permitido novamente
      expect(dedup.shouldSkip('u1', 'r1', t0 + 300_000)).toBe(false);

      // Respeita cap de maxKeys
      for (let i = 0; i < 20; i++) {
        dedup.shouldSkip('u-bulk', `r-${i}`, t0 + 300_000 + i);
      }
      expect(dedup.size).toBeLessThanOrEqual(5);
    });
  });

  // ==========================================
  // 4. attachAuditHook (Mock Simples, Writable/stream.pipe, Autosave e Fail-Safe)
  // ==========================================
  describe('attachAuditHook (mocks simples, streaming Writable, deduplicação e fail-safe)', () => {
    it('grava síncronamente ANTES da resolução em mock simples sem .on/.once e captura writeHead', () => {
      const req = createMockReq({
        method: 'POST',
        url: '/api/users?ignored=1',
        ip: '::ffff:201.93.163.133',
        userAgent: 'Mozilla/5.0 Test',
      });
      const urlObj = new URL(req.url, 'http://localhost');
      const ctx = createAuditRequestContext(req, urlObj, 'POST');
      ctx.setActor(admin);
      ctx.setResource({ type: 'user', id: 'u-99', label: 'Maria' });
      ctx.mergeMetadata({ role: 'operador', password: 'secret-password-never-stored' });

      let countInsideEndCallback = 0;
      const simpleRes: any = {
        statusCode: 200,
        writeHead(code: number) {
          this.statusCode = code;
        },
        end() {
          // O INSERT síncrono deve ter acontecido ANTES da execução do origEnd!
          countInsideEndCallback = queryAuditLogs(appDb.db).total;
        },
      };

      attachAuditHook(appDb.db, req, simpleRes, ctx);
      simpleRes.writeHead(201);
      simpleRes.end(JSON.stringify({ ok: true }));

      expect(countInsideEndCallback).toBe(1);
      const result = queryAuditLogs(appDb.db);
      expect(result.total).toBe(1);
      const entry = result.items[0];
      expect(entry.statusCode).toBe(201);
      expect(entry.clientIp).toBe('201.93.163.133');
      expect(entry.path).toBe('/api/users');
      expect(entry.action).toBe('users.create');
      expect(entry.resourceId).toBe('u-99');
      expect(entry.resourceLabel).toBe('Maria');
      expect(entry.metadata.password).toBe('[REDACTED]');
    });

    it('grava exatamente 1 registro ao fazer stream.pipe(res) em Writable sem duplicar no finish/close', async () => {
      const req = createMockReq({
        method: 'GET',
        url: '/api/files/file-abc/download?token=eyJabc.def.ghi',
        ip: '127.0.0.1',
      });
      const urlObj = new URL(req.url, 'http://localhost');
      const ctx = createAuditRequestContext(req, urlObj, 'GET');
      ctx.setActor(supervisor);
      ctx.setResource({ type: 'file', id: 'file-abc', label: 'contrato.pdf' });

      const chunks: Buffer[] = [];
      const res: any = new Writable({
        write(chunk, _enc, cb) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          cb();
        },
      });
      res.statusCode = 200;

      attachAuditHook(appDb.db, req, res, ctx);

      await new Promise<void>((resolve) => {
        res.on('finish', resolve);
        Readable.from([Buffer.from('conteudo-binario-do-arquivo')]).pipe(res);
      });
      // Simula emissão adicional de 'close' após 'finish'
      res.emit('close');

      expect(Buffer.concat(chunks).toString('utf-8')).toBe('conteudo-binario-do-arquivo');
      const logs = queryAuditLogs(appDb.db);
      expect(logs.total).toBe(1);
      expect(logs.items[0].action).toBe('files.download');
      expect(logs.items[0].path).toBe('/api/files/file-abc/download');
      expect(logs.items[0].resourceLabel).toBe('contrato.pdf');
    });

    it('deduplica reports.autosave_update 2xx dentro de 5 min mas sempre grava criação e erros', () => {
      const dedup = new AutosaveDeduplicator({ windowMs: 300_000, maxKeys: 100 });
      let fakeNow = 1_750_000_000_000;

      const fireAutosave = (existed: boolean, statusCode: number) => {
        const req = createMockReq({ method: 'POST', url: '/api/reports/autosave' });
        const ctx = createAuditRequestContext(req, '/api/reports/autosave', 'POST', fakeNow);
        ctx.setActor(operador);
        ctx.markAutosaveExisted(existed);
        ctx.setResource({ type: 'report', id: 'rep-1' });
        const res: any = { statusCode, end() {} };
        attachAuditHook(appDb.db, req, res, ctx, {
          autosaveDeduplicator: dedup,
          now: () => fakeNow,
        });
        res.end();
      };

      // 1. Criação -> sempre gravada
      fireAutosave(false, 200);
      // 2. 1º update -> gravado
      fakeNow += 5_000;
      fireAutosave(true, 200);
      // 3. 2º update dentro de 5 min -> deduplicado (ignorado)
      fakeNow += 30_000;
      fireAutosave(true, 200);
      // 4. Update com erro 500 dentro da janela -> gravado!
      fakeNow += 10_000;
      fireAutosave(true, 500);
      // 5. Update após 5 min -> gravado!
      fakeNow += 300_000;
      fireAutosave(true, 200);

      const logs = queryAuditLogs(appDb.db);
      expect(logs.total).toBe(4);
      expect(logs.items.map((i) => `${i.action}:${i.statusCode}`).reverse()).toEqual([
        'reports.autosave_create:200',
        'reports.autosave_update:200',
        'reports.autosave_update:500',
        'reports.autosave_update:200',
      ]);
    });

    it('é fail-safe: erro de SQLite durante gravação não derruba a resposta HTTP', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const brokenDb = {
        prepare() {
          throw new Error('SQLITE_BUSY simulado');
        },
      } as any;

      const req = createMockReq({ method: 'POST', url: '/api/notes' });
      const ctx = createAuditRequestContext(req, '/api/notes', 'POST');
      ctx.setActor(admin);

      let endDelivered = false;
      const res: any = {
        statusCode: 201,
        end(payload: string) {
          endDelivered = payload === '{"ok":true}';
        },
      };

      attachAuditHook(brokenDb, req, res, ctx);
      expect(() => res.end('{"ok":true}')).not.toThrow();
      expect(endDelivered).toBe(true);
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('grava via fallback res.once(close) caso o stream aborte sem chamar res.end', () => {
      const req = createMockReq({ method: 'GET', url: '/api/bases/base-1/download' });
      const ctx = createAuditRequestContext(req, '/api/bases/base-1/download', 'GET');
      ctx.setActor(admin);

      const res: any = new Writable({
        write(_chunk, _enc, cb) {
          cb();
        },
      });
      res.statusCode = 200;

      attachAuditHook(appDb.db, req, res, ctx);
      // Simula abort mid-stream emitindo 'close' sem chamar res.end()
      res.emit('close');
      // Segunda emissão não duplica
      res.emit('finish');

      const logs = queryAuditLogs(appDb.db);
      expect(logs.total).toBe(1);
      expect(logs.items[0].action).toBe('bases.download');
      expect(logs.items[0].resourceId).toBe('base-1');
    });
  });

  // ==========================================
  // 5. Query com LIKE Escaping (%, _, \), Datas e Paginação
  // ==========================================
  describe('queryAuditLogs, LIKE escaping, filtros de data e stats', () => {
    it('trata %, _ e \\ literalmente em search/ip, filtra datas YYYY-MM-DD/ISO e ordena DESC', () => {
      const now = new Date('2026-06-15T15:00:00.000Z').getTime();

      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-10T10:00:00.000Z',
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorDisplayName: admin.displayName,
        actorRole: 'admin',
        clientIp: '10.0.0.1',
        method: 'POST',
        path: '/api/notes',
        module: 'notes',
        action: 'notes.create',
        resourceLabel: 'Meta 100%_venda\\RJ',
        statusCode: 201,
        summary: 'Criou nota Meta 100%_venda\\RJ',
      });

      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-15T12:00:00.000Z',
        actorUserId: supervisor.id,
        actorUsername: supervisor.username,
        actorDisplayName: supervisor.displayName,
        actorRole: 'supervisor',
        clientIp: '10.0.0.2',
        method: 'POST',
        path: '/api/notes',
        module: 'notes',
        action: 'notes.create',
        resourceLabel: 'Meta 1000X_venda',
        statusCode: 201,
        summary: 'Criou nota Meta 1000X_venda',
      });

      // Mesmo timestamp exato para validar desempate por id DESC
      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-15T12:00:00.000Z',
        actorRole: 'anonymous',
        clientIp: '189.10.20.30',
        method: 'GET',
        path: '/api/audit',
        module: 'audit',
        action: 'audit.access_denied',
        statusCode: 403,
        outcome: 'denied',
        summary: 'Acesso negado ao log',
      });

      // Busca literal com %, _ e \ (NÃO deve casar com '1000X_venda')
      const literalSearch = queryAuditLogs(appDb.db, { search: '100%_venda\\RJ' }, now);
      expect(literalSearch.total).toBe(1);
      expect(literalSearch.items[0].resourceLabel).toBe('Meta 100%_venda\\RJ');

      // Busca apenas '%' não deve retornar todos os registros
      const percentSearch = queryAuditLogs(appDb.db, { search: '%' }, now);
      expect(percentSearch.total).toBe(1);

      // Filtro de data YYYY-MM-DD (expande 00:00:00.000Z .. 23:59:59.999Z)
      const byDate = queryAuditLogs(
        appDb.db,
        { from: '2026-06-15', to: '2026-06-15' },
        now
      );
      expect(byDate.total).toBe(2);
      // Ordem determinística: created_at DESC, id DESC
      expect(byDate.items[0].id).toBeGreaterThan(byDate.items[1].id);
      expect(byDate.stats.successCount).toBe(1);
      expect(byDate.stats.deniedCount).toBe(1);
      expect(byDate.stats.uniqueActors).toBe(2);
      expect(byDate.stats.last24hCount).toBe(2);

      // Filtro ator anônimo
      const anonOnly = queryAuditLogs(appDb.db, { actor: 'anonymous' }, now);
      expect(anonOnly.total).toBe(1);
      expect(anonOnly.items[0].clientIp).toBe('189.10.20.30');

      // Paginação
      const page1 = queryAuditLogs(appDb.db, { page: 1, pageSize: 2 }, now);
      expect(page1.items.length).toBe(2);
      expect(page1.totalPages).toBe(2);
      const page2 = queryAuditLogs(appDb.db, { page: 2, pageSize: 2 }, now);
      expect(page2.items.length).toBe(1);

      // Filtros combinados + ISO com offset de fuso horário + actor system
      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-15T14:30:00.000Z',
        actorDisplayName: 'Integração BenCalls',
        actorRole: 'system',
        clientIp: '172.16.0.10',
        method: 'POST',
        path: '/api/integracoes/bencalls/eventos',
        module: 'integracoes',
        action: 'integracoes.bencalls_webhook',
        statusCode: 200,
        summary: 'Evento BenCalls',
      });

      const combined = queryAuditLogs(
        appDb.db,
        {
          module: 'integracoes',
          outcome: 'success',
          method: 'post',
          actor: 'system',
          ip: '172.16',
          from: '2026-06-15T11:00:00-03:00', // 14:00:00Z
          to: '2026-06-15T12:00:00-03:00',   // 15:00:00Z
        },
        now
      );
      expect(combined.total).toBe(1);
      expect(combined.items[0].action).toBe('integracoes.bencalls_webhook');
    });
  });

  // ==========================================
  // 6. handleAuditRoutes (RBAC 403, 405 Append-Only, Filtros, Meta e Export CSV/XLSX/JSON)
  // ==========================================
  describe('handleAuditRoutes — RBAC, Append-Only 405, Filtros, Meta e Exports Seguros', () => {
    beforeEach(() => {
      // Seed com payloads perigosos de formula injection
      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-20T10:00:00.000Z',
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorDisplayName: '=CMD|\' /C calc\'!A0',
        actorRole: 'admin',
        clientIp: '201.93.163.133',
        method: 'POST',
        path: '/api/notes',
        module: 'notes',
        action: 'notes.create',
        resourceType: 'note',
        resourceId: 'n-1',
        resourceLabel: '+1+1',
        statusCode: 201,
        summary: ' =HYPERLINK("http://evil","click")',
        metadata: { payload: '@SUM(1,1)', note: '-2+3', tab: '\t=1+1' },
      });

      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-20T11:00:00.000Z',
        actorUserId: operador.id,
        actorUsername: operador.username,
        actorDisplayName: operador.displayName,
        actorRole: 'operador',
        clientIp: '127.0.0.1',
        method: 'GET',
        path: '/api/escala',
        module: 'escala',
        action: 'escala.access_denied',
        statusCode: 403,
        outcome: 'denied',
        summary: 'Acesso negado à escala',
      });

      recordDirectAuditEvent(appDb.db, {
        createdAt: '2026-06-20T12:00:00.000Z',
        actorUserId: supervisor.id,
        actorUsername: supervisor.username,
        actorDisplayName: supervisor.displayName,
        actorRole: 'supervisor',
        clientIp: '127.0.0.1',
        method: 'DELETE',
        path: '/api/files/f-err',
        module: 'files',
        action: 'files.delete',
        statusCode: 500,
        outcome: 'error',
        summary: 'Falha ao excluir arquivo',
      });
    });

    it('bloqueia não-admins com 403 em GET, meta, export e mutações (e grava tentativa no log)', async () => {
      for (const nonAdmin of [gerente, supervisor, operador]) {
        const resGet = await invokeAuditRoute({
          appDb,
          method: 'GET',
          url: '/api/audit',
          currentUser: nonAdmin,
          withAuditHook: true,
        });
        expect(resGet.status).toBe(403);

        const resExport = await invokeAuditRoute({
          appDb,
          method: 'GET',
          url: '/api/audit/export?format=csv',
          currentUser: nonAdmin,
          withAuditHook: true,
        });
        expect(resExport.status).toBe(403);

        const resDelete = await invokeAuditRoute({
          appDb,
          method: 'DELETE',
          url: '/api/audit/1',
          currentUser: nonAdmin,
          withAuditHook: true,
        });
        expect(resDelete.status).toBe(403);
      }

      // Tentativas negadas devem ter sido gravadas como audit.access_denied
      const deniedLogs = queryAuditLogs(appDb.db, { module: 'audit', outcome: 'denied' });
      expect(deniedLogs.total).toBe(9);
      expect(deniedLogs.items.every((item) => item.action === 'audit.access_denied')).toBe(true);
    });

    it('retorna 405 com Allow: GET para POST/PUT/PATCH/DELETE do admin (append-only) e audita a tentativa', async () => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await invokeAuditRoute({
          appDb,
          method,
          url: method === 'DELETE' ? '/api/audit/1' : '/api/audit',
          currentUser: admin,
          withAuditHook: true,
        });
        expect(res.status).toBe(405);
        expect(res.headers['allow']).toBe('GET');
        expect(String(res.data?.erro)).toMatch(/append-only|somente leitura/i);
      }

      const blockedLogs = queryAuditLogs(appDb.db, { action: 'audit.mutation_blocked' });
      expect(blockedLogs.total).toBe(4);
      expect(blockedLogs.items.every((i) => i.outcome === 'denied' && i.statusCode === 405)).toBe(true);
    });

    it('atende GET /api/audit e GET /api/audit/meta para admin sem gerar ruído', async () => {
      const beforeCount = queryAuditLogs(appDb.db).total;

      const listRes = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit?module=notes&page=1&pageSize=10',
        currentUser: admin,
        withAuditHook: true,
      });
      expect(listRes.status).toBe(200);
      const listBody = listRes.data as AuditListResponse;
      expect(listBody.total).toBe(1);
      expect(listBody.items[0].module).toBe('notes');

      const metaRes = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit/meta',
        currentUser: admin,
        withAuditHook: true,
      });
      expect(metaRes.status).toBe(200);
      const metaBody = metaRes.data as AuditMetaResponse;
      expect(metaBody.totalEvents).toBe(beforeCount);
      expect(metaBody.modules.length).toBeGreaterThanOrEqual(3);
      expect(metaBody.actors.length).toBeGreaterThanOrEqual(3);

      // GET /api/audit e /api/audit/meta 200 NÃO geram novos registros (anti-loop)
      expect(queryAuditLogs(appDb.db).total).toBe(beforeCount);
    });

    it('retorna 400 para formato inválido em GET /api/audit/export', async () => {
      const res = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit/export?format=pdf',
        currentUser: admin,
      });
      expect(res.status).toBe(400);
      expect(String(res.data?.erro)).toMatch(/Formato de exportação inválido/i);
    });

    it('exporta CSV com BOM UTF-8, separador ;, CRLF, anti-formula-injection, truncamento e auto-auditoria', async () => {
      const res = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit/export?format=csv&limit=2',
        currentUser: admin,
        withAuditHook: true,
      });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['cache-control']).toBe('no-store, no-cache, must-revalidate, private');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="auditoria-benhermes-\d{8}-\d{6}\.csv"; filename\*=UTF-8''auditoria-benhermes-\d{8}-\d{6}\.csv$/
      );
      expect(res.headers['x-audit-export-count']).toBe('2');
      expect(res.headers['x-audit-export-total']).toBe('3');
      expect(res.headers['x-audit-export-truncated']).toBe('true');

      const csvText = res.rawBuffer.toString('utf-8');
      expect(csvText.startsWith('\uFEFF')).toBe(true);
      expect(csvText).toContain('\r\n');
      expect(csvText).toContain(';');

      // Auto-auditoria audit.export gravada com metadados
      const exportAudit = queryAuditLogs(appDb.db, { action: 'audit.export' });
      expect(exportAudit.total).toBe(1);
      expect(exportAudit.items[0].metadata.format).toBe('csv');
      expect(exportAudit.items[0].metadata.exportedCount).toBe(2);
      expect(exportAudit.items[0].metadata.totalMatching).toBe(3);
      expect(exportAudit.items[0].metadata.truncated).toBe(true);

      // Testa exportação completa em CSV contendo a linha com formula injection
      const fullCsv = buildAuditCsv(listAuditLogsForExport(appDb.db, { module: 'notes' }, AUDIT_EXPORT_MAX_ROWS).items);
      expect(fullCsv).toContain("'=CMD|' /C calc'!A0");
      expect(fullCsv).toContain("'+1+1");
      expect(fullCsv).toContain("\"'=HYPERLINK(\"\"http://evil\"\",\"\"click\"\")\"");

      // Testa também entrada com espaço/tab/CR inicial direto no buildAuditCsv
      const directCsv = buildAuditCsv([
        {
          id: 99,
          createdAt: '2026-06-20T10:00:00.000Z',
          actorUserId: null,
          actorUsername: null,
          actorDisplayName: ' =HYPERLINK("http://evil","click")',
          actorRole: 'anonymous',
          clientIp: '127.0.0.1',
          userAgent: '\t=1+1',
          method: 'POST',
          path: '/api/notes',
          module: 'notes',
          action: 'notes.create',
          resourceType: 'note',
          resourceId: '-2+3',
          resourceLabel: '@SUM(1,1)',
          statusCode: 201,
          outcome: 'success',
          summary: '\r=2+2',
          metadata: {},
          durationMs: 5,
        },
      ]);
      expect(directCsv).toContain("\"' =HYPERLINK(\"\"http://evil\"\",\"\"click\"\")\"");
      expect(directCsv).toContain("'\t=1+1");
      expect(directCsv).toContain("'-2+3");
      expect(directCsv).toContain("'@SUM(1,1)");
      expect(directCsv).toContain("\"'\r=2+2\"");
    });

    it('exporta XLSX válido via exceljs com abas Auditoria e Resumo e reparse validando anti-formula-injection', async () => {
      const res = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit/export?format=xlsx&search=%3DCMD',
        currentUser: admin,
        withAuditHook: true,
      });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      expect(res.headers['x-audit-export-count']).toBe('1');
      expect(res.headers['x-audit-export-total']).toBe('1');
      expect(res.headers['x-audit-export-truncated']).toBe('false');

      // Reparseia o XLSX binário com exceljs para validar integridade e proteção contra formula injection
      const mod = await import('exceljs');
      const ExcelJS = (mod as any).default?.Workbook ? (mod as any).default : mod;
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(res.rawBuffer);

      const auditSheet = workbook.getWorksheet('Auditoria');
      const summarySheet = workbook.getWorksheet('Resumo');
      expect(auditSheet).toBeDefined();
      expect(summarySheet).toBeDefined();

      // Cabeçalho na linha 1, dados na linha 2
      expect(auditSheet.rowCount).toBe(2);
      const dataRow = auditSheet.getRow(2);
      // Coluna 3 = Usuário, Coluna 14 = Rótulo do Recurso, Coluna 15 = Resumo
      expect(dataRow.getCell(3).value).toBe("'=CMD|' /C calc'!A0");
      expect(dataRow.getCell(14).value).toBe("'+1+1");
      expect(dataRow.getCell(15).value).toBe("'=HYPERLINK(\"http://evil\",\"click\")");

      // Aba Resumo também neutraliza o filtro de busca contendo "=CMD"
      const summaryValues: unknown[] = [];
      summarySheet.eachRow((row: any) => {
        summaryValues.push(row.getCell(2).value);
      });
      expect(summaryValues).toContain("'=CMD");

      // Reparseia XLSX direto com payloads de espaço/tab/sinais iniciais
      const directXlsxBuf = await buildAuditXlsx(
        [
          {
            id: 77,
            createdAt: '2026-06-20T10:00:00.000Z',
            actorUserId: null,
            actorUsername: null,
            actorDisplayName: ' =HYPERLINK("http://evil","click")',
            actorRole: 'anonymous',
            clientIp: '127.0.0.1',
            userAgent: '\t=1+1',
            method: 'POST',
            path: '/api/notes',
            module: 'notes',
            action: 'notes.create',
            resourceType: 'note',
            resourceId: '-2+3',
            resourceLabel: '@SUM(1,1)',
            statusCode: 201,
            outcome: 'success',
            summary: '+999',
            metadata: {},
            durationMs: 12,
          },
        ],
        {
          exportedBy: { displayName: '=Admin' },
          filters: { search: '+inject' },
          totalMatching: 1,
          truncated: false,
        }
      );
      const wb2 = new ExcelJS.Workbook();
      await wb2.xlsx.load(directXlsxBuf);
      const row2 = wb2.getWorksheet('Auditoria').getRow(2);
      expect(row2.getCell(3).value).toBe("' =HYPERLINK(\"http://evil\",\"click\")");
      expect(row2.getCell(13).value).toBe("'-2+3");
      expect(row2.getCell(14).value).toBe("'@SUM(1,1)");
      expect(row2.getCell(15).value).toBe("'+999");
      expect(row2.getCell(17).value).toBe("'\t=1+1");

      const sum2Values: unknown[] = [];
      wb2.getWorksheet('Resumo').eachRow((row: any) => {
        sum2Values.push(row.getCell(2).value);
      });
      expect(sum2Values).toContain("'=Admin");
      expect(sum2Values).toContain("'+inject");
    });

    it('retorna handled=false fora de /api/audit* e 404 para sub-rota desconhecida', async () => {
      const ignored = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/users',
        currentUser: admin,
      });
      expect(ignored.handled).toBe(false);

      const notFound = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit/inexistente',
        currentUser: admin,
      });
      expect(notFound.handled).toBe(true);
      expect(notFound.status).toBe(404);
    });

    it('exporta JSON estruturado com envelope completo e sanitização de células isolada', async () => {
      const res = await invokeAuditRoute({
        appDb,
        method: 'GET',
        url: '/api/audit/export?format=json',
        currentUser: admin,
        withAuditHook: true,
      });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.headers['x-audit-export-count']).toBe('3');
      expect(res.headers['x-audit-export-truncated']).toBe('false');

      expect(res.data.exportedBy.username).toBe(admin.username);
      expect(res.data.totalMatching).toBe(3);
      expect(res.data.exportedCount).toBe(3);
      expect(res.data.truncated).toBe(false);
      expect(Array.isArray(res.data.items)).toBe(true);
      expect(res.data.items.length).toBe(3);

      // Cobertura direta de sanitizeSpreadsheetCell e buildAuditJson/buildAuditXlsx vazio
      expect(sanitizeSpreadsheetCell('=1+1')).toBe("'=1+1");
      expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
      expect(sanitizeSpreadsheetCell('-2+3')).toBe("'-2+3");
      expect(sanitizeSpreadsheetCell('@SUM(1,1)')).toBe("'@SUM(1,1)");
      expect(sanitizeSpreadsheetCell('\t=1+1')).toBe("'\t=1+1");
      expect(sanitizeSpreadsheetCell('\r=1+1')).toBe("'\r=1+1");
      expect(sanitizeSpreadsheetCell('   =HYPERLINK("x")')).toBe("'   =HYPERLINK(\"x\")");
      expect(sanitizeSpreadsheetCell('Texto normal')).toBe('Texto normal');

      const emptyXlsx = await buildAuditXlsx([], {
        exportedBy: { displayName: 'Admin' },
        filters: {},
        totalMatching: 0,
        truncated: false,
      });
      expect(emptyXlsx.length).toBeGreaterThan(0);

      const emptyJson = JSON.parse(
        buildAuditJson([], {
          exportedBy: { displayName: 'Admin' },
          filters: {},
          totalMatching: 0,
          truncated: false,
        })
      );
      expect(emptyJson.items).toEqual([]);
      expect(emptyJson.exportedCount).toBe(0);
    });
  });

  // ==========================================
  // 8. Integração E2E via createApiHandler
  // ==========================================
  describe('Integração E2E via createApiHandler', () => {
    let appDb: AppDatabase;
    let handler: ReturnType<typeof createApiHandler>;
    let adminToken: string;

    async function callApi(params: {
      method: string;
      url: string;
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
      remoteAddress?: string;
      customHandler?: ReturnType<typeof createApiHandler>;
    }): Promise<{ status: number; headers: Record<string, string>; data: any; rawText: string }> {
      const targetHandler = params.customHandler ?? handler;
      const reqHeaders: Record<string, string> = {
        'user-agent': 'VitestAuditE2E/1.0',
        ...(params.headers ?? {}),
      };
      if (params.token) {
        reqHeaders.authorization = `Bearer ${params.token}`;
      }
      const req: any = {
        method: params.method,
        url: params.url,
        headers: reqHeaders,
        body: params.body,
        socket: { remoteAddress: params.remoteAddress ?? '127.0.0.1' },
        setTimeout: () => {},
      };

      const resHeaders: Record<string, string> = {};
      const chunks: Buffer[] = [];
      let resolveEnd!: () => void;
      const endPromise = new Promise<void>((r) => {
        resolveEnd = r;
      });
      const res: any = {
        statusCode: 200,
        setHeader(k: string, v: string | number | string[]) {
          resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join('; ') : String(v);
        },
        getHeader(k: string) {
          return resHeaders[k.toLowerCase()];
        },
        write(chunk: any) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf-8'));
          return true;
        },
        end(chunk?: any) {
          if (chunk !== undefined) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf-8'));
          }
          resolveEnd();
        },
      };

      await targetHandler(req, res);
      await endPromise;

      const rawText = Buffer.concat(chunks).toString('utf-8');
      let data: any = rawText;
      try {
        data = JSON.parse(rawText);
      } catch {
        // payload não-JSON (ex.: CSV)
      }
      return { status: res.statusCode, headers: resHeaders, data, rawText };
    }

    beforeEach(async () => {
      appDb = new AppDatabase(':memory:');
      const testCofre = criarCofre(crypto.randomBytes(32).toString('hex'));
      handler = createApiHandler(appDb, { enforceIp: false, senhasCofre: testCofre });
      const loginRes = await callApi({
        method: 'POST',
        url: '/api/auth/login',
        body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
      });
      expect(loginRes.status).toBe(200);
      adminToken = loginRes.data.token;
    });

    it('registra login, login falho, troca de senha e logout sem vazar senhas ou tokens JWT', async () => {
      const secretPass = 'SenhaSuperSecreta#2026!';
      const badLogin = await callApi({
        method: 'POST',
        url: '/api/auth/login',
        body: { username: 'invasor', password: secretPass },
      });
      expect(badLogin.status).toBe(401);

      const op = appDb.createUser({
        username: 'e2e_op',
        displayName: 'Operador E2E',
        password: 'OldPassword#1',
        role: 'operador',
      });
      const opLogin = await callApi({
        method: 'POST',
        url: '/api/auth/login',
        body: { username: 'e2e_op', password: 'OldPassword#1' },
      });
      expect(opLogin.status).toBe(200);
      const opToken = opLogin.data.token as string;

      const pwdChange = await callApi({
        method: 'PUT',
        url: '/api/auth/password',
        token: opToken,
        body: { currentPassword: 'OldPassword#1', newPassword: 'NewPassword#2' },
      });
      expect(pwdChange.status).toBe(200);

      const logout = await callApi({
        method: 'POST',
        url: '/api/auth/logout',
        token: opToken,
      });
      expect(logout.status).toBe(200);

      const all = queryAuditLogs(appDb.db, { pageSize: 100 });
      const serialized = JSON.stringify(all.items);
      expect(serialized).not.toContain(secretPass);
      expect(serialized).not.toContain('OldPassword#1');
      expect(serialized).not.toContain('NewPassword#2');
      expect(serialized).not.toContain(opToken);
      expect(serialized).not.toContain(adminToken);

      expect(all.items.some((i) => i.action === 'auth.login_failed' && i.actorUsername === 'invasor' && i.outcome === 'denied')).toBe(true);
      expect(all.items.some((i) => i.action === 'auth.password_change' && i.actorUserId === op.id && i.outcome === 'success')).toBe(true);
      expect(all.items.some((i) => i.action === 'auth.logout' && i.actorUserId === op.id && i.outcome === 'success')).toBe(true);
    });

    it('suprime ruído (health, auth/me 200 e 401, drafts, polling, GET /api/audit) e deduplica autosave', async () => {
      const before = queryAuditLogs(appDb.db).total;

      expect((await callApi({ method: 'GET', url: '/api/health' })).status).toBe(200);
      expect((await callApi({ method: 'GET', url: '/api/auth/me' })).status).toBe(401);
      expect((await callApi({ method: 'GET', url: '/api/auth/me', token: adminToken })).status).toBe(200);
      expect((await callApi({ method: 'PUT', url: '/api/drafts', token: adminToken, body: { activeTemplateId: 'atividades-padrao' } })).status).toBe(200);
      expect((await callApi({ method: 'GET', url: '/api/notes/unread-count', token: adminToken })).status).toBe(200);
      expect((await callApi({ method: 'GET', url: '/api/tasks/pending-count', token: adminToken })).status).toBe(200);
      expect((await callApi({ method: 'GET', url: '/api/audit', token: adminToken })).status).toBe(200);
      expect((await callApi({ method: 'GET', url: '/api/audit/meta', token: adminToken })).status).toBe(200);

      expect(queryAuditLogs(appDb.db).total).toBe(before);

      // Autosave: criação gravada; 2º autosave imediato deduplicado
      const createSave = await callApi({
        method: 'POST',
        url: '/api/reports/autosave',
        token: adminToken,
        body: { title: 'Relatório Diário E2E', templateId: 'atividades-padrao', tasks: [] },
      });
      expect(createSave.status).toBe(200);
      const reportId = createSave.data.report.id as string;

      const afterCreate = queryAuditLogs(appDb.db, { module: 'reports' });
      expect(afterCreate.total).toBe(1);
      expect(afterCreate.items[0].action).toBe('reports.autosave_create');
      expect(afterCreate.items[0].resourceId).toBe(reportId);

      // 1ª atualização após criação grava (ou deduplica se dentro da janela após 1º update)
      await callApi({
        method: 'POST',
        url: '/api/reports/autosave',
        token: adminToken,
        body: { id: reportId, title: 'Relatório Diário E2E v2', templateId: 'atividades-padrao', tasks: [] },
      });
      const countAfterFirstUpdate = queryAuditLogs(appDb.db, { module: 'reports' }).total;

      // 2ª atualização imediata DEVE ser deduplicada
      await callApi({
        method: 'POST',
        url: '/api/reports/autosave',
        token: adminToken,
        body: { id: reportId, title: 'Relatório Diário E2E v3', templateId: 'atividades-padrao', tasks: [] },
      });
      expect(queryAuditLogs(appDb.db, { module: 'reports' }).total).toBe(countAfterFirstUpdate);
    });

    it('redige token de /api/share/:token/unlock, preserva snapshot após exclusão de usuário e não vaza senhas em /api/senhas/*', async () => {
      // Cria usuário via API e depois o exclui -> logs dele permanecem intactos
      const createdUserRes = await callApi({
        method: 'POST',
        url: '/api/users',
        token: adminToken,
        body: { username: 'temp_audit', displayName: 'Temp Audit', password: 'TempUser#99', role: 'operador' },
      });
      expect(createdUserRes.status).toBe(201);
      const tempUser = createdUserRes.data.user as PublicUser;

      const tempLogin = await callApi({
        method: 'POST',
        url: '/api/auth/login',
        body: { username: 'temp_audit', password: 'TempUser#99' },
      });
      const tempToken = tempLogin.data.token as string;

      // Operador tenta acessar /api/audit -> 403 auditado
      const deniedAudit = await callApi({ method: 'GET', url: '/api/audit', token: tempToken });
      expect(deniedAudit.status).toBe(403);

      // Admin exclui o usuário temporário
      const delUser = await callApi({ method: 'DELETE', url: `/api/users/${tempUser.id}`, token: adminToken });
      expect(delUser.status).toBe(200);

      // Logs do ex-usuário continuam preservados no banco
      const exUserLogs = queryAuditLogs(appDb.db, { actor: tempUser.id });
      expect(exUserLogs.total).toBeGreaterThanOrEqual(2);
      expect(exUserLogs.items.every((l) => l.actorUsername === 'temp_audit')).toBe(true);

      // Share link com senha: token da URL e senha jamais aparecem no log
      const noteRes = await callApi({
        method: 'POST',
        url: '/api/notes',
        token: adminToken,
        body: { title: 'Nota Secreta', content: 'Conteudo privado' },
      });
      expect(noteRes.status).toBe(201);
      const shareCreate = await callApi({
        method: 'POST',
        url: '/api/share-links',
        token: adminToken,
        body: {
          resourceType: 'note',
          resourceId: noteRes.data.note.id,
          mode: 'password',
          password: 'SharePassword#777',
          permissions: {
            allowRead: true,
            allowCopy: true,
            allowDownload: false,
          },
          expiresIn: '24h',
        },
      });
      expect(shareCreate.status).toBe(201);
      const rawShareToken = String(shareCreate.data.token);
      const unlockRes = await callApi({
        method: 'POST',
        url: `/api/share/${rawShareToken}/unlock`,
        body: { password: 'SharePassword#777' },
      });
      expect(unlockRes.status).toBe(200);

      // Módulo /api/senhas/*: gera senhas reais e garante zero vazamento em audit_logs
      const cadastroSenhas = await callApi({
        method: 'POST',
        url: '/api/senhas/funcionarios',
        token: adminToken,
        body: { nome: 'Maria Oliveira', login: 'MARIA.OLIVEIRA@35459' },
      });
      expect(cadastroSenhas.status).toBe(201);
      const senhasGeradas = [
        cadastroSenhas.data.ficha.sistemas.vanguard.senha,
        cadastroSenhas.data.ficha.sistemas.bencot.senha,
        cadastroSenhas.data.ficha.sistemas.benhub.senha,
      ].filter(Boolean) as string[];
      expect(senhasGeradas.length).toBe(3);

      const listSenhas = await callApi({ method: 'GET', url: '/api/senhas/funcionarios', token: adminToken });
      expect(listSenhas.status).toBe(200);

      // Verifica integridade S6 em todos os registros gravados
      const allLogs = queryAuditLogs(appDb.db, { pageSize: 100 });
      const dump = JSON.stringify(allLogs.items);
      expect(dump).not.toContain('TempUser#99');
      expect(dump).not.toContain('SharePassword#777');
      expect(dump).not.toContain(rawShareToken);
      for (const s of senhasGeradas) {
        expect(dump).not.toContain(s);
      }

      const shareUnlockLog = allLogs.items.find((i) => i.action === 'share.unlock');
      expect(shareUnlockLog).toBeDefined();
      expect(shareUnlockLog?.path).toBe('/api/share/[REDACTED]/unlock');

      expect(allLogs.items.some((i) => i.module === 'senhas' && i.action === 'senhas.employee_create')).toBe(true);
      expect(allLogs.items.some((i) => i.module === 'senhas' && i.action === 'senhas.view_list')).toBe(true);
    });

    it('registra 401 sem sessão em /api/audit, 405 em mutação, export auto-auditado e IP bloqueado (security.ip_blocked)', async () => {
      const unauth = await callApi({ method: 'GET', url: '/api/audit' });
      expect(unauth.status).toBe(401);

      const mutBlocked = await callApi({ method: 'DELETE', url: '/api/audit/1', token: adminToken });
      expect(mutBlocked.status).toBe(405);

      const exportRes = await callApi({
        method: 'GET',
        url: '/api/audit/export?format=csv',
        token: adminToken,
      });
      expect(exportRes.status).toBe(200);
      expect(exportRes.rawText.startsWith('\uFEFF')).toBe(true);

      // Bloqueio por IP whitelist
      const ipEnforcedHandler = createApiHandler(appDb, { enforceIp: true });
      const blockedIpRes = await callApi({
        method: 'GET',
        url: '/api/health',
        remoteAddress: '198.51.100.77',
        customHandler: ipEnforcedHandler,
      });
      expect(blockedIpRes.status).toBe(403);

      const all = queryAuditLogs(appDb.db, { pageSize: 100 });
      expect(all.items.some((i) => i.module === 'audit' && i.statusCode === 401 && i.outcome === 'denied')).toBe(true);
      expect(all.items.some((i) => i.action === 'audit.mutation_blocked' && i.statusCode === 405)).toBe(true);
      expect(all.items.some((i) => i.action === 'audit.export' && i.metadata.format === 'csv')).toBe(true);
      expect(all.items.some((i) => i.module === 'security' && i.action === 'security.ip_blocked' && i.clientIp === '198.51.100.77')).toBe(true);
    });
  });
});
