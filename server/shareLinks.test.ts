import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable, Writable } from 'node:stream';
import { AppDatabase } from './db.ts';
import { createApiHandler } from './apiRouter.ts';
import { signAuthToken } from './auth.ts';
import { hashShareToken } from './shareGrant.ts';
import { ShareRateLimiter } from './shareRateLimit.ts';
import {
  getShareFilePreviewInfo,
  isValidCustomShareSlug,
  isValidShareTokenFormat,
  normalizeCustomShareSlug,
  SHARE_TOKEN_RE,
  suggestCustomShareSlug,
  validateCreateShareLinkInput,
} from '../src/types/shareLinks.ts';

interface ApiResponse {
  status: number;
  data: any;
  text: string;
  buffer: Buffer;
  headers: Record<string, string>;
}

function callApi(
  handler: ReturnType<typeof createApiHandler>,
  options: {
    method: string;
    url: string;
    body?: any;
    token?: string;
    ip?: string;
    remoteAddress?: string;
    headers?: Record<string, string>;
  }
): Promise<ApiResponse> {
  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string> = {};
    if (options.token) {
      reqHeaders.authorization = `Bearer ${options.token}`;
    }
    if (options.ip) {
      reqHeaders['x-forwarded-for'] = options.ip;
    }
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        reqHeaders[k.toLowerCase()] = v;
      }
    }

    const req: any = {
      method: options.method,
      url: options.url,
      headers: reqHeaders,
      socket: {
        remoteAddress: options.remoteAddress || options.ip || '127.0.0.1',
      },
      setTimeout() {
        return req;
      },
      body: options.body,
    };

    const resHeaders: Record<string, string> = {};
    const chunks: Buffer[] = [];
    let resolved = false;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      const buffer = Buffer.concat(chunks);
      const text = buffer.toString('utf-8');
      let data: any = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      resolve({
        status: res.statusCode,
        data,
        text,
        buffer,
        headers: resHeaders,
      });
    };

    const res: any = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });

    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k: string, v: string | number | string[]) => {
      resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
    };
    res.getHeader = (k: string) => resHeaders[k.toLowerCase()];

    const origEnd = res.end.bind(res);
    res.end = (payload?: any, encoding?: any, cb?: any) => {
      res.headersSent = true;
      if (payload !== undefined && payload !== null) {
        chunks.push(Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf-8'));
      }
      origEnd(undefined, encoding, cb);
      finish();
      return res;
    };

    res.on('finish', finish);

    Promise.resolve(handler(req, res)).catch(reject);
  });
}

function expectShareSecurityHeaders(headers: Record<string, string>) {
  expect(headers['cache-control']).toBe('no-store, no-cache, must-revalidate, private');
  expect(headers['pragma']).toBe('no-cache');
  expect(headers['expires']).toBe('0');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
  expect(headers['set-cookie']).toBeUndefined();
}

describe('Links de Compartilhamento (Notas e Arquivos): Segurança, Atomicidade, RBAC e Zero Persistência', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  let adminId: string;
  let adminToken: string;
  let gerenteToken: string;
  let supervisorAId: string;
  let supervisorAToken: string;
  let supervisorBToken: string;
  let operadorAId: string;
  let operadorAToken: string;
  let operadorBToken: string;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false });

    const admin = db.authenticateUser('admin', process.env.ADMIN_PASSWORD || 'admin123')!;
    adminId = admin.id;
    adminToken = signAuthToken({ id: admin.id, username: admin.username, role: 'admin' });

    const gerente = db.createUser({
      username: 'gerente_ana',
      displayName: 'Ana Gerente',
      password: '123',
      role: 'gerente',
    });
    gerenteToken = signAuthToken({ id: gerente.id, username: gerente.username, role: 'gerente' });

    const supA = db.createUser({
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      password: '123',
      role: 'supervisor',
    });
    supervisorAId = supA.id;
    supervisorAToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });

    const supB = db.createUser({
      username: 'sup_b',
      displayName: 'Julia Supervisor B',
      password: '123',
      role: 'supervisor',
    });
    supervisorBToken = signAuthToken({ id: supB.id, username: supB.username, role: 'supervisor' });

    const opA = db.createUser({
      username: 'op_a',
      displayName: 'Carlos Operador A',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });
    operadorAId = opA.id;
    operadorAToken = signAuthToken({ id: opA.id, username: opA.username, role: 'operador' });

    const opB = db.createUser({
      username: 'op_b',
      displayName: 'Beatriz Operador B',
      password: '123',
      role: 'operador',
      supervisorId: supB.id,
    });
    operadorBToken = signAuthToken({ id: opB.id, username: opB.username, role: 'operador' });
  });

  function createDiskFile(
    owner: { id: string; username: string; displayName: string; role: 'admin' | 'gerente' | 'supervisor' },
    opts?: {
      folderId?: string | null;
      name?: string;
      mimeType?: string;
      content?: string;
      storageName?: string;
    }
  ) {
    const content = opts?.content ?? 'Conteúdo binário/texto do arquivo compartilhado';
    const storageName = opts?.storageName ?? `file_${Math.random().toString(36).slice(2)}.txt`;
    const fullPath = path.join(db.uploadsDir, storageName);
    fs.writeFileSync(fullPath, content, 'utf-8');
    const file = db.createSharedFile(owner as any, {
      folderId: opts?.folderId ?? null,
      name: opts?.name ?? 'Relatorio.txt',
      originalName: opts?.name ?? 'Relatorio.txt',
      storagePath: storageName,
      mimeType: opts?.mimeType ?? 'text/plain; charset=utf-8',
      sizeBytes: Buffer.byteLength(content, 'utf-8'),
    });
    return { file, fullPath, content };
  }

  it('armazena apenas token_hash (SHA-256) e password_hash (scrypt) sem nunca expor hashes na listagem', async () => {
    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota Segura', content: 'Conteúdo secreto' },
    });
    const noteId = noteRes.data.note.id;

    const createRes = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'password',
        password: 'MinhaSenhaForte2026',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '24h',
      },
    });

    expect(createRes.status).toBe(201);
    const { token, sharePath, link } = createRes.data;
    expect(token).toMatch(SHARE_TOKEN_RE);
    expect(sharePath).toBe(`/compartilhar/${token}`);
    expect(link.tokenPrefix).toBe(token.slice(0, 6));
    expect(link.tokenHash).toBeUndefined();
    expect(link.passwordHash).toBeUndefined();

    // Confirma no SQLite que o token cru e a senha em texto puro não existem no banco
    const rawRow = db.db
      .prepare(`SELECT token_hash, token_prefix, password_hash FROM share_links WHERE id = ?`)
      .get(link.id) as { token_hash: string; token_prefix: string; password_hash: string };

    expect(rawRow.token_hash).toBe(hashShareToken(token));
    expect(rawRow.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(rawRow.token_hash).not.toBe(token);
    expect(rawRow.token_prefix).toBe(token.slice(0, 6));
    expect(rawRow.password_hash).toContain(':');
    expect(rawRow.password_hash).not.toContain('MinhaSenhaForte2026');

    // Listagem não expõe token cru nem hashes
    const listRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${noteId}`,
      token: supervisorAToken,
    });
    expect(listRes.status).toBe(200);
    expect(listRes.data.links).toHaveLength(1);
    const listed = listRes.data.links[0];
    expect(listed.token).toBeUndefined();
    expect(listed.tokenHash).toBeUndefined();
    expect(listed.token_hash).toBeUndefined();
    expect(listed.passwordHash).toBeUndefined();
    expect(listed.password_hash).toBeUndefined();
  });

  it('aplica RBAC A3 para notas e arquivos e restringe usedByIp somente ao admin', async () => {
    // 1. Nota criada por Operador A
    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: operadorAToken,
      body: { title: 'Nota do Operador', content: 'Texto da nota' },
    });
    const noteId = noteRes.data.note.id;

    // Operador A (autor) cria link na própria nota -> 201
    const opCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: operadorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: false },
        expiresIn: '1h',
      },
    });
    expect(opCreate.status).toBe(201);

    // Supervisor A (não-autor, mesmo sendo supervisor do operador), Gerente e Operador B recebem 403
    for (const otherToken of [supervisorAToken, gerenteToken, operadorBToken]) {
      const tryCreate = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token: otherToken,
        body: {
          resourceType: 'note',
          resourceId: noteId,
          mode: 'one_time',
          permissions: { allowRead: true, allowCopy: false, allowDownload: false },
          expiresIn: '1h',
        },
      });
      expect(tryCreate.status).toBe(403);

      const tryList = await callApi(handler, {
        method: 'GET',
        url: `/api/share-links?resourceType=note&resourceId=${noteId}`,
        token: otherToken,
      });
      expect(tryList.status).toBe(403);

      const tryRevoke = await callApi(handler, {
        method: 'DELETE',
        url: `/api/share-links/${opCreate.data.link.id}`,
        token: otherToken,
      });
      expect(tryRevoke.status).toBe(403);
    }

    // Admin cria link na nota do Operador A -> 201, e o próprio autor (Operador A) pode revogá-lo -> 200
    const adminCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: adminToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '1h',
      },
    });
    expect(adminCreate.status).toBe(201);

    const authorRevokeAdminLink = await callApi(handler, {
      method: 'DELETE',
      url: `/api/share-links/${adminCreate.data.link.id}`,
      token: operadorAToken,
    });
    expect(authorRevokeAdminLink.status).toBe(200);
    expect(authorRevokeAdminLink.data.link.status).toBe('revoked');

    // Desbloqueia o link do Operador A a partir de um IP específico para verificar visibilidade de usedByIp
    const unlockRes = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${opCreate.data.token}/unlock`,
      ip: '201.93.163.133',
    });
    expect(unlockRes.status).toBe(200);

    // Autor não-admin NÃO vê usedByIp (recebe null)
    const opList = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${noteId}`,
      token: operadorAToken,
    });
    const opLink = opList.data.links.find((l: any) => l.id === opCreate.data.link.id);
    expect(opLink.usedAt).toBeTruthy();
    expect(opLink.usedByIp).toBeNull();

    // Admin VÊ usedByIp
    const adminList = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${noteId}`,
      token: adminToken,
    });
    const adminLink = adminList.data.links.find((l: any) => l.id === opCreate.data.link.id);
    expect(adminLink.usedByIp).toBe('201.93.163.133');

    // 2. Arquivo criado por Supervisor A
    const { file } = createDiskFile({
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor',
    });

    // Operador recebe SEMPRE 403 em arquivos
    const opFileCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: operadorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    expect(opFileCreate.status).toBe(403);

    const opFileList = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=file&resourceId=${file.id}`,
      token: operadorAToken,
    });
    expect(opFileList.status).toBe(403);

    // Supervisor A (autor) cria -> 201; Supervisor B recebe 403; Admin consegue listar/revogar
    const supAFileCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '7d',
      },
    });
    expect(supAFileCreate.status).toBe(201);

    const supBFileCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorBToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '7d',
      },
    });
    expect(supBFileCreate.status).toBe(403);

    const opFileRevoke = await callApi(handler, {
      method: 'DELETE',
      url: `/api/share-links/${supAFileCreate.data.link.id}`,
      token: operadorAToken,
    });
    expect(opFileRevoke.status).toBe(403);

    const adminFileRevoke = await callApi(handler, {
      method: 'DELETE',
      url: `/api/share-links/${supAFileCreate.data.link.id}`,
      token: adminToken,
    });
    expect(adminFileRevoke.status).toBe(200);
  });

  it('valida regras A1 de permissões, senha (4–128 chars) e prazo na criação do link', async () => {
    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota Validação', content: 'Conteúdo' },
    });
    const noteId = noteRes.data.note.id;

    const { file } = createDiskFile({
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor',
    });

    // Nota sem allowRead -> 400
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/share-links',
          token: supervisorAToken,
          body: {
            resourceType: 'note',
            resourceId: noteId,
            mode: 'one_time',
            permissions: { allowRead: false, allowCopy: true, allowDownload: true },
            expiresIn: '1h',
          },
        })
      ).status
    ).toBe(400);

    // Arquivo sem allowRead e sem allowDownload -> 400
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/share-links',
          token: supervisorAToken,
          body: {
            resourceType: 'file',
            resourceId: file.id,
            mode: 'one_time',
            permissions: { allowRead: false, allowCopy: false, allowDownload: false },
            expiresIn: '1h',
          },
        })
      ).status
    ).toBe(400);

    // Arquivo com allowCopy: true é normalizado para allowCopy: false
    const fileWithCopy = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: 'never',
      },
    });
    expect(fileWithCopy.status).toBe(201);
    expect(fileWithCopy.data.link.permissions.allowCopy).toBe(false);

    // Senha inválida em password: < 4, só espaços, > 128 -> 400
    for (const badPwd of ['abc', '    ', 'a'.repeat(129)]) {
      const r = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token: supervisorAToken,
        body: {
          resourceType: 'note',
          resourceId: noteId,
          mode: 'password',
          password: badPwd,
          permissions: { allowRead: true, allowCopy: true, allowDownload: false },
          expiresIn: '24h',
        },
      });
      expect(r.status).toBe(400);
    }

    // Senha em one_time -> 400
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/share-links',
          token: supervisorAToken,
          body: {
            resourceType: 'note',
            resourceId: noteId,
            mode: 'one_time',
            password: 'senha123',
            permissions: { allowRead: true, allowCopy: true, allowDownload: false },
            expiresIn: '24h',
          },
        })
      ).status
    ).toBe(400);

    // Item inexistente -> 404
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/share-links',
          token: supervisorAToken,
          body: {
            resourceType: 'note',
            resourceId: 'id-inexistente',
            mode: 'one_time',
            permissions: { allowRead: true, allowCopy: true, allowDownload: false },
            expiresIn: '24h',
          },
        })
      ).status
    ).toBe(404);
  });

  it('one_time funciona SEM login, protege contra prefetch, captura usuário opcional, garante atomicidade em concorrência e invalida no reload/revogação', async () => {
    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Segredo Único', content: 'Texto confidencial de 1 acesso' },
    });
    const noteId = noteRes.data.note.id;

    // Link 1: acesso anônimo + concorrência
    const link1 = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const token1 = link1.data.token;

    // Anti-prefetch: múltiplos GET /api/share/:token sem login NÃO consomem e NÃO vazam metadados sensíveis
    for (let i = 0; i < 3; i++) {
      const meta = await callApi(handler, {
        method: 'GET',
        url: `/api/share/${token1}`,
        ip: '201.93.163.133',
      });
      expect(meta.status).toBe(200);
      expectShareSecurityHeaders(meta.headers);
      expect(meta.data.mode).toBe('one_time');
      expect(meta.data.resourceType).toBe('note');
      expect(meta.data.title).toBeUndefined();
      expect(meta.data.content).toBeUndefined();
      expect(meta.data.authorName).toBeUndefined();
      expect(JSON.stringify(meta.data)).not.toContain('Segredo Único');
      expect(JSON.stringify(meta.data)).not.toContain('Texto confidencial');
    }

    // Concorrência (Promise.all): exatamente 1x 200 e 1x 410 (code: 'used')
    const [r1, r2] = await Promise.all([
      callApi(handler, {
        method: 'POST',
        url: `/api/share/${token1}/unlock`,
        ip: '201.93.163.133',
      }),
      callApi(handler, {
        method: 'POST',
        url: `/api/share/${token1}/unlock`,
        ip: '201.93.163.133',
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 410]);
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 410 ? r1 : r2;

    expectShareSecurityHeaders(winner.headers);
    expectShareSecurityHeaders(loser.headers);
    expect(loser.data.code).toBe('used');
    expect(winner.data.grantToken).toBeTruthy();
    expect(winner.data.note.title).toBe('Segredo Único');

    // Simulação de reload após consumir one_time -> 410 used
    const metaAfter = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token1}`,
      ip: '201.93.163.133',
    });
    expect(metaAfter.status).toBe(410);
    expect(metaAfter.data.code).toBe('used');

    // Grant ativo continua funcionando em /view e /download no mesmo IP enquanto não revogado
    const viewOk = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token1}/view`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': winner.data.grantToken },
    });
    expect(viewOk.status).toBe(200);
    expect(viewOk.data.note.content).toBe('Texto confidencial de 1 acesso');

    // Revogação invalida o grant ativo imediatamente
    const revokeRes = await callApi(handler, {
      method: 'DELETE',
      url: `/api/share-links/${link1.data.link.id}`,
      token: supervisorAToken,
    });
    expect(revokeRes.status).toBe(200);

    const viewAfterRevoke = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token1}/view`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': winner.data.grantToken },
    });
    expect(viewAfterRevoke.status).toBe(410);
    expect(viewAfterRevoke.data.code).toBe('revoked');

    // Link 2: visitante já logado ao desbloquear one_time grava used_by_user_id opcionalmente
    const link2 = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '1h',
      },
    });
    const unlockLogged = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${link2.data.token}/unlock`,
      token: operadorAToken,
      ip: '201.93.159.169',
    });
    expect(unlockLogged.status).toBe(200);

    const adminList = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${noteId}`,
      token: adminToken,
    });
    const link2Summary = adminList.data.links.find((l: any) => l.id === link2.data.link.id);
    expect(link2Summary.usedByName).toBe('Carlos Operador A');
    expect(link2Summary.usedByIp).toBe('201.93.159.169');

    // Link 3 (arquivo físico removido): não queima o link (rollback) e retorna 410 resource_deleted
    const { file, fullPath } = createDiskFile({
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor',
    });
    const link3 = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    fs.unlinkSync(fullPath);

    const unlockMissingFile = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${link3.data.token}/unlock`,
    });
    expect(unlockMissingFile.status).toBe(410);
    expect(unlockMissingFile.data.code).toBe('resource_deleted');

    const storedLink3 = db.getShareLinkById(link3.data.link.id)!;
    expect(storedLink3.usedAt).toBeNull();
  });

  it('valida binding de clientIp (incl. ::ffff:127.0.0.1 == 127.0.0.1), rejeita ?grant= sem header e isola grants entre tokens', async () => {
    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota Grant', content: 'Conteúdo protegido por grant' },
    });
    const noteId = noteRes.data.note.id;

    const linkA = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'password',
        password: 'passwordA',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const linkB = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'password',
        password: 'passwordB',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '1h',
      },
    });

    // Unlock no IP A
    const unlockA = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${linkA.data.token}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'passwordA' },
    });
    expect(unlockA.status).toBe(200);
    const grantA = unlockA.data.grantToken;

    // IP diferente -> 401 grant_invalid
    const wrongIpView = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${linkA.data.token}/view`,
      ip: '201.93.159.169',
      headers: { 'x-share-grant': grantA },
    });
    expect(wrongIpView.status).toBe(401);
    expect(wrongIpView.data.code).toBe('grant_invalid');

    const wrongIpDownload = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${linkA.data.token}/download`,
      ip: '201.93.159.169',
      headers: { 'x-share-grant': grantA },
    });
    expect(wrongIpDownload.status).toBe(401);
    expect(wrongIpDownload.data.code).toBe('grant_invalid');

    // ?grant= na query string sem header x-share-grant -> 401 grant_required
    const queryGrantOnly = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${linkA.data.token}/view?grant=${encodeURIComponent(grantA)}`,
      ip: '201.93.163.133',
    });
    expect(queryGrantOnly.status).toBe(401);
    expect(queryGrantOnly.data.code).toBe('grant_required');

    // Grant do token A usado no token B -> 401 grant_invalid
    const crossToken = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${linkB.data.token}/view`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': grantA },
    });
    expect(crossToken.status).toBe(401);
    expect(crossToken.data.code).toBe('grant_invalid');

    // Equivalência canônica ::ffff:127.0.0.1 == 127.0.0.1 -> 200
    const unlockMapped = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${linkA.data.token}/unlock`,
      remoteAddress: '::ffff:127.0.0.1',
      body: { password: 'passwordA' },
    });
    expect(unlockMapped.status).toBe(200);

    const viewV4 = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${linkA.data.token}/view`,
      remoteAddress: '127.0.0.1',
      headers: { 'x-share-grant': unlockMapped.data.grantToken },
    });
    expect(viewV4.status).toBe(200);
    expect(viewV4.data.note.title).toBe('Nota Grant');
  });

  it('password garante zero persistência no reload, envia headers de segurança em todas as respostas e aplica rate limit (10 falhas -> 401, 11ª -> 429)', async () => {
    const rateLimiter = new ShareRateLimiter({ maxAttempts: 10, windowMs: 15 * 60 * 1000 });
    const customHandler = createApiHandler(db, { enforceIp: false, shareRateLimit: rateLimiter });

    const noteRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota Com Senha', content: 'Conteúdo reutilizável' },
    });
    const noteId = noteRes.data.note.id;

    const linkRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'password',
        password: 'Segredo2026',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '24h',
      },
    });
    const token = linkRes.data.token;

    // 1. Unlock inicial bem-sucedido (sem login)
    const unlock1 = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'Segredo2026' },
    });
    expect(unlock1.status).toBe(200);
    expectShareSecurityHeaders(unlock1.headers);

    // 2. Simulação de reload: sem grantToken em memória, GET meta não vaza conteúdo e /view exige grant (401)
    const reloadMeta = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${token}`,
      ip: '201.93.163.133',
    });
    expect(reloadMeta.status).toBe(200);
    expectShareSecurityHeaders(reloadMeta.headers);
    expect(reloadMeta.data.note).toBeUndefined();
    expect(reloadMeta.data.file).toBeUndefined();

    const reloadViewNoGrant = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${token}/view`,
      ip: '201.93.163.133',
    });
    expect(reloadViewNoGrant.status).toBe(401);
    expectShareSecurityHeaders(reloadViewNoGrant.headers);
    expect(reloadViewNoGrant.data.code).toBe('grant_required');

    // Novo unlock com senha após reload funciona e incrementa accessCount
    const unlock2 = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'Segredo2026' },
    });
    expect(unlock2.status).toBe(200);
    expect(db.getShareLinkById(linkRes.data.link.id)!.accessCount).toBe(2);

    // 3. Reset no acerto: 5 falhas + 1 acerto limpa contador -> próximas 10 falhas retornam 401
    for (let i = 0; i < 5; i++) {
      const fail = await callApi(customHandler, {
        method: 'POST',
        url: `/api/share/${token}/unlock`,
        ip: '201.93.163.133',
        body: { password: 'errada' },
      });
      expect(fail.status).toBe(401);
      expectShareSecurityHeaders(fail.headers);
      expect(fail.data.code).toBe('invalid_password');
    }

    const resetSuccess = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'Segredo2026' },
    });
    expect(resetSuccess.status).toBe(200);

    // 4. 10 falhas consecutivas -> 401; 11ª tentativa (mesmo com senha certa!) -> 429 + Retry-After
    for (let i = 0; i < 10; i++) {
      const fail = await callApi(customHandler, {
        method: 'POST',
        url: `/api/share/${token}/unlock`,
        ip: '201.93.163.133',
        body: { password: 'senha-errada' },
      });
      expect(fail.status).toBe(401);
    }

    const blocked11 = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'Segredo2026' },
    });
    expect(blocked11.status).toBe(429);
    expectShareSecurityHeaders(blocked11.headers);
    expect(blocked11.data.code).toBe('rate_limited');
    expect(Number(blocked11.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked11.data.retryAfterSeconds).toBeGreaterThan(0);

    // Outro IP no mesmo token NÃO é bloqueado
    const otherIpOk = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      ip: '201.93.159.169',
      body: { password: 'Segredo2026' },
    });
    expect(otherIpOk.status).toBe(200);
  });

  it('impõe allowRead e allowDownload (403), omite comentários em notas (JSON e .txt) e aplica CSP sandbox em SVG', async () => {
    // 1. Nota com comentários no banco
    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: operadorAToken,
      body: {
        title: 'Procedimento Interno',
        content: 'Passo 1: validar cadastro.',
        category: 'Operação',
      },
    });
    const noteId = noteRes.data.note.id;

    // Adiciona comentário interno que JAMAIS deve vazar no compartilhamento
    const commentRes = await callApi(handler, {
      method: 'POST',
      url: `/api/notes/${noteId}/comments`,
      token: supervisorAToken,
      body: { content: 'COMENTARIO_INTERNO_SECRETO_NAO_VAZAR' },
    });
    expect(commentRes.status).toBe(201);

    // Link de nota COM download permitido
    const noteDlLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: operadorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const unlockNote = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${noteDlLink.data.token}/unlock`,
    });
    expect(unlockNote.status).toBe(200);
    expect(unlockNote.data.note.comments).toBeUndefined();
    expect(JSON.stringify(unlockNote.data)).not.toContain('COMENTARIO_INTERNO_SECRETO_NAO_VAZAR');

    const noteTxt = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${noteDlLink.data.token}/download`,
      headers: { 'x-share-grant': unlockNote.data.grantToken },
    });
    expect(noteTxt.status).toBe(200);
    expectShareSecurityHeaders(noteTxt.headers);
    expect(noteTxt.headers['content-type']).toContain('text/plain');
    expect(noteTxt.headers['content-disposition']).toContain('attachment');
    expect(noteTxt.text).toContain('Procedimento Interno');
    expect(noteTxt.text).toContain('Passo 1: validar cadastro.');
    expect(noteTxt.text).not.toContain('COMENTARIO_INTERNO_SECRETO_NAO_VAZAR');

    // Link de nota SEM download -> 403
    const noteNoDlLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: operadorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: false },
        expiresIn: '1h',
      },
    });
    const unlockNoteNoDl = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${noteNoDlLink.data.token}/unlock`,
    });
    const blockedNoteDl = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${noteNoDlLink.data.token}/download`,
      headers: { 'x-share-grant': unlockNoteNoDl.data.grantToken },
    });
    expect(blockedNoteDl.status).toBe(403);
    expect(blockedNoteDl.data.code).toBe('permission_denied');

    // 2. Arquivo SVG: allowRead=true, allowDownload=false -> /view 200 com CSP sandbox, /download 403
    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg"><text>ok</text></svg>';
    const { file: svgFile } = createDiskFile(
      {
        id: supervisorAId,
        username: 'sup_a',
        displayName: 'Marcos Supervisor A',
        role: 'supervisor',
      },
      { name: 'logo.svg', mimeType: 'image/svg+xml', content: svgContent }
    );

    const fileReadOnlyLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: svgFile.id,
        mode: 'password',
        password: 'filepass',
        permissions: { allowRead: true, allowCopy: false, allowDownload: false },
        expiresIn: '1h',
      },
    });
    const unlockReadOnly = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${fileReadOnlyLink.data.token}/unlock`,
      body: { password: 'filepass' },
    });
    expect(unlockReadOnly.status).toBe(200);
    expect(unlockReadOnly.data.file.storagePath).toBeUndefined();
    expect(unlockReadOnly.data.file.previewable).toBe(true);
    expect(unlockReadOnly.data.file.previewType).toBe('image');

    const svgView = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${fileReadOnlyLink.data.token}/view`,
      headers: { 'x-share-grant': unlockReadOnly.data.grantToken },
    });
    expect(svgView.status).toBe(200);
    expectShareSecurityHeaders(svgView.headers);
    expect(svgView.headers['content-disposition']).toContain('inline');
    expect(svgView.headers['content-security-policy']).toBe('sandbox');
    expect(svgView.text).toBe(svgContent);

    const svgDownloadDenied = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${fileReadOnlyLink.data.token}/download`,
      headers: { 'x-share-grant': unlockReadOnly.data.grantToken },
    });
    expect(svgDownloadDenied.status).toBe(403);
    expect(svgDownloadDenied.data.code).toBe('permission_denied');

    // 3. Arquivo com allowRead=false, allowDownload=true -> /view 403, /download 200 attachment
    const fileDownloadOnlyLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: svgFile.id,
        mode: 'password',
        password: 'filepass2',
        permissions: { allowRead: false, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const unlockDlOnly = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${fileDownloadOnlyLink.data.token}/unlock`,
      body: { password: 'filepass2' },
    });
    const fileViewDenied = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${fileDownloadOnlyLink.data.token}/view`,
      headers: { 'x-share-grant': unlockDlOnly.data.grantToken },
    });
    expect(fileViewDenied.status).toBe(403);
    expect(fileViewDenied.data.code).toBe('permission_denied');

    const fileDownloadOk = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${fileDownloadOnlyLink.data.token}/download`,
      headers: { 'x-share-grant': unlockDlOnly.data.grantToken },
    });
    expect(fileDownloadOk.status).toBe(200);
    expectShareSecurityHeaders(fileDownloadOk.headers);
    expect(fileDownloadOk.headers['content-disposition']).toContain('attachment');
    expect(fileDownloadOk.text).toBe(svgContent);
  });

  it('respeita expiração (expires_at e TTL de grant), whitelist de IP (enforceIp: true) e cascata ao excluir nota, arquivo e pasta com subpasta', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const baseTime = new Date('2026-12-10T12:00:00.000Z');
    vi.setSystemTime(baseTime);

    try {
      const noteRes = await callApi(handler, {
        method: 'POST',
        url: '/api/notes',
        token: supervisorAToken,
        body: { title: 'Nota Expirável', content: 'Conteúdo' },
      });
      const noteId = noteRes.data.note.id;

      // Link com validade de 1h
      const expLink = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token: supervisorAToken,
        body: {
          resourceType: 'note',
          resourceId: noteId,
          mode: 'one_time',
          permissions: { allowRead: true, allowCopy: true, allowDownload: true },
          expiresIn: '1h',
        },
      });
      const expToken = expLink.data.token;

      // Unlock no instante t=0 -> grant válido por 5 min
      const unlocked = await callApi(handler, {
        method: 'POST',
        url: `/api/share/${expToken}/unlock`,
      });
      expect(unlocked.status).toBe(200);

      // Avança 6 minutos -> grant de one_time expira (401 grant_invalid)
      vi.setSystemTime(new Date(baseTime.getTime() + 6 * 60 * 1000));
      const expiredGrantView = await callApi(handler, {
        method: 'GET',
        url: `/api/share/${expToken}/view`,
        headers: { 'x-share-grant': unlocked.data.grantToken },
      });
      expect(expiredGrantView.status).toBe(401);
      expect(expiredGrantView.data.code).toBe('grant_invalid');

      // Novo link de 1h para testar expiração do próprio link
      vi.setSystemTime(baseTime);
      const pwdExpLink = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token: supervisorAToken,
        body: {
          resourceType: 'note',
          resourceId: noteId,
          mode: 'password',
          password: 'pass1234',
          permissions: { allowRead: true, allowCopy: true, allowDownload: true },
          expiresIn: '1h',
        },
      });

      // Avança 61 minutos -> 410 expired
      vi.setSystemTime(new Date(baseTime.getTime() + 61 * 60 * 1000));
      const expiredMeta = await callApi(handler, {
        method: 'GET',
        url: `/api/share/${pwdExpLink.data.token}`,
      });
      expect(expiredMeta.status).toBe(410);
      expect(expiredMeta.data.code).toBe('expired');

      const expiredUnlock = await callApi(handler, {
        method: 'POST',
        url: `/api/share/${pwdExpLink.data.token}/unlock`,
        body: { password: 'pass1234' },
      });
      expect(expiredUnlock.status).toBe(410);
      expect(expiredUnlock.data.code).toBe('expired');
    } finally {
      vi.useRealTimers();
    }

    // Whitelist de IP (enforceIp: true) bloqueia IP não autorizado com 403
    const ipProtectedHandler = createApiHandler(db, { enforceIp: true });
    const noteForIp = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota Rede Interna', content: 'Só na whitelist' },
    });
    const linkForIp = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteForIp.data.note.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '1h',
      },
    });

    const blockedIpRes = await callApi(ipProtectedHandler, {
      method: 'GET',
      url: `/api/share/${linkForIp.data.token}`,
      ip: '8.8.8.8',
    });
    expect(blockedIpRes.status).toBe(403);

    const allowedIpRes = await callApi(ipProtectedHandler, {
      method: 'GET',
      url: `/api/share/${linkForIp.data.token}`,
      ip: '201.93.163.133',
    });
    expect(allowedIpRes.status).toBe(200);

    // Cascata 1: excluir nota remove share_links e invalida token (404)
    const delNoteRes = await callApi(handler, {
      method: 'DELETE',
      url: `/api/notes/${noteForIp.data.note.id}`,
      token: supervisorAToken,
    });
    expect(delNoteRes.status).toBe(200);
    expect(db.getShareLinkById(linkForIp.data.link.id)).toBeNull();
    const afterNoteDel = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${linkForIp.data.token}`,
    });
    expect(afterNoteDel.status).toBe(404);

    // Cascata 2: excluir arquivo remove share_links e invalida token (404)
    const { file: soloFile } = createDiskFile({
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor',
    });
    const soloFileLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: soloFile.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const delFileRes = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/${soloFile.id}`,
      token: supervisorAToken,
    });
    expect(delFileRes.status).toBe(200);
    expect(db.getShareLinkById(soloFileLink.data.link.id)).toBeNull();
    expect(
      (
        await callApi(handler, {
          method: 'GET',
          url: `/api/share/${soloFileLink.data.token}`,
        })
      ).status
    ).toBe(404);

    // Cascata 3: excluir pasta pai contendo subpasta e arquivo remove share_links (404)
    const parentFolder = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Pasta Pai' },
    });
    const childFolder = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Subpasta', parentId: parentFolder.data.folder.id },
    });
    const { file: nestedFile } = createDiskFile(
      {
        id: supervisorAId,
        username: 'sup_a',
        displayName: 'Marcos Supervisor A',
        role: 'supervisor',
      },
      { folderId: childFolder.data.folder.id, name: 'Aninhado.txt' }
    );
    const nestedLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: nestedFile.id,
        mode: 'password',
        password: 'nested123',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });

    const delFolderRes = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/folders/${parentFolder.data.folder.id}`,
      token: supervisorAToken,
    });
    expect(delFolderRes.status).toBe(200);
    expect(db.getShareLinkById(nestedLink.data.link.id)).toBeNull();
    expect(
      (
        await callApi(handler, {
          method: 'GET',
          url: `/api/share/${nestedLink.data.token}`,
        })
      ).status
    ).toBe(404);

    // Cascata 4: excluir usuário limpa share_links de suas notas
    const opNote = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: operadorAToken,
      body: { title: 'Nota do Op A', content: 'Vai sumir com o usuário' },
    });
    const opNoteLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: operadorAToken,
      body: {
        resourceType: 'note',
        resourceId: opNote.data.note.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: 'never',
      },
    });
    expect(opNoteLink.status).toBe(201);
    expect(adminId).toBeTruthy();

    const delUserRes = await callApi(handler, {
      method: 'DELETE',
      url: `/api/users/${operadorAId}`,
      token: adminToken,
    });
    expect(delUserRes.status).toBe(200);
    expect(db.getShareLinkById(opNoteLink.data.link.id)).toBeNull();
  });

  it('previne Stored XSS na classificação de preview PDF, aplica CSP sandbox em XML e sanitiza Content-Disposition para ASCII estrito', async () => {
    // 1. MIME ativo renomeado para .pdf ou com parâmetro contendo "pdf" NUNCA vira previewType: 'pdf'
    expect(getShareFilePreviewInfo('poc.pdf', 'text/html')).toEqual({
      previewable: false,
      previewType: null,
    });
    expect(getShareFilePreviewInfo('poc.pdf', 'text/html; name=x.pdf')).toEqual({
      previewable: false,
      previewType: null,
    });
    expect(getShareFilePreviewInfo('poc.pdf', 'application/xhtml+xml')).toEqual({
      previewable: false,
      previewType: null,
    });
    expect(getShareFilePreviewInfo('poc.pdf', 'image/svg+xml')).toEqual({
      previewable: true,
      previewType: 'image',
    });
    expect(getShareFilePreviewInfo('relatorio.pdf', 'application/pdf')).toEqual({
      previewable: true,
      previewType: 'pdf',
    });
    expect(getShareFilePreviewInfo('relatorio.pdf', 'application/octet-stream')).toEqual({
      previewable: true,
      previewType: 'pdf',
    });

    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };

    // 2. Arquivo XML recebe CSP: sandbox em /view
    const { file: xmlFile } = createDiskFile(supOwner, {
      name: 'dados.xml',
      mimeType: 'application/xml',
      content: '<root><x>1</x></root>',
    });
    const xmlLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: xmlFile.id,
        mode: 'password',
        password: 'xmlpass',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const xmlUnlock = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${xmlLink.data.token}/unlock`,
      body: { password: 'xmlpass' },
    });
    expect(xmlUnlock.status).toBe(200);
    expect(xmlUnlock.data.file.previewable).toBe(false);

    const xmlView = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${xmlLink.data.token}/view`,
      headers: { 'x-share-grant': xmlUnlock.data.grantToken },
    });
    expect(xmlView.status).toBe(200);
    expect(xmlView.headers['content-security-policy']).toBe('sandbox');

    // 3. Nome de arquivo com caracteres fora de Latin-1 (–, —, “”, emoji) gera Content-Disposition ASCII seguro
    const unicodeName = 'Relatório – 2026 — “final” 🚀.pdf';
    const { file: unicodeFile } = createDiskFile(supOwner, {
      name: unicodeName,
      mimeType: 'application/pdf',
      content: '%PDF-1.4\n%EOF\n',
    });
    const unicodeLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: unicodeFile.id,
        mode: 'password',
        password: 'unicode123',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const unicodeUnlock = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${unicodeLink.data.token}/unlock`,
      body: { password: 'unicode123' },
    });
    expect(unicodeUnlock.status).toBe(200);

    const unicodeDownload = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${unicodeLink.data.token}/download`,
      headers: { 'x-share-grant': unicodeUnlock.data.grantToken },
    });
    expect(unicodeDownload.status).toBe(200);
    const cd = unicodeDownload.headers['content-disposition'];
    expect(cd).toBeDefined();
    // Toda a string do header deve estar estritamente no intervalo ASCII imprimível (evita ERR_INVALID_CHAR)
    expect(/^[\x20-\x7E]+$/.test(cd)).toBe(true);
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent(unicodeName)}`);
  });

  it('previne TOCTOU em POST /unlock (password) com requisições concorrentes em streaming e revogação em voo', async () => {
    const rateLimiter = new ShareRateLimiter({ maxAttempts: 10, windowMs: 15 * 60 * 1000 });
    const customHandler = createApiHandler(db, { enforceIp: false, shareRateLimit: rateLimiter });

    const noteRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota TOCTOU', content: 'Segredo confidencial' },
    });
    const linkRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteRes.data.note.id,
        mode: 'password',
        password: 'SenhaCorreta123',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '1h',
      },
    });
    const token = linkRes.data.token;

    // Helper que envia body assincronamente via stream (sem req.body pré-populado) para exercitar await readJsonBody
    const callStreamingUnlock = (payload: string, ip: string, delayMs = 0) =>
      new Promise<ApiResponse>((resolve) => {
        const stream = new Readable({ read() {} });
        const req: any = Object.assign(stream, {
          method: 'POST',
          url: `/api/share/${token}/unlock`,
          headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
          socket: { remoteAddress: ip },
          setTimeout() {
            return req;
          },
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
        res.on('finish', () => {
          const buf = Buffer.concat(chunks);
          const txt = buf.toString('utf-8');
          let parsed: any = null;
          try {
            parsed = txt ? JSON.parse(txt) : null;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode, data: parsed, text: txt, buffer: buf, headers: resHeaders });
        });

        void customHandler(req, res);
        setTimeout(() => {
          stream.push(payload);
          stream.push(null);
        }, delayMs);
      });

    // 1. 15 requisições concorrentes (14 erradas + 1 certa): revalidação pós-await bloqueia a partir da 11ª com 429
    const burst = [
      ...Array.from({ length: 14 }, (_, i) =>
        callStreamingUnlock(JSON.stringify({ password: `errada-${i}` }), '201.93.163.133', 5)
      ),
      callStreamingUnlock(JSON.stringify({ password: 'SenhaCorreta123' }), '201.93.163.133', 10),
    ];
    const results = await Promise.all(burst);
    const count401 = results.filter((r) => r.status === 401).length;
    const count429 = results.filter((r) => r.status === 429).length;
    const count200 = results.filter((r) => r.status === 200).length;
    expect(count401).toBe(10);
    expect(count429).toBe(5);
    expect(count200).toBe(0);

    // 2. Revogação enquanto o body do POST /unlock está em voo -> deve retornar 410 revoked (nunca 200)
    const inFlightPromise = callStreamingUnlock(
      JSON.stringify({ password: 'SenhaCorreta123' }),
      '201.93.159.169',
      25
    );
    // Revoga imediatamente após a requisição iniciar a leitura do body
    await new Promise((r) => setTimeout(r, 5));
    const revokeRes = await callApi(customHandler, {
      method: 'DELETE',
      url: `/api/share-links/${linkRes.data.link.id}`,
      token: supervisorAToken,
    });
    expect(revokeRes.status).toBe(200);

    const inFlightRes = await inFlightPromise;
    expect(inFlightRes.status).toBe(410);
    expect(inFlightRes.data.code).toBe('revoked');
    expect(inFlightRes.data.note).toBeUndefined();
  });

  // =========================================================================
  // SUÍTES DE PASTAS COMPARTILHADAS (S6)
  // =========================================================================

  it('migra banco legado (CHECK sem folder e shared_folders sem is_system/system_key) preservando links, índices, foreign_keys e idempotência', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-legacy-share-'));
    const tmpDbPath = path.join(tmpDir, 'legacy.db');
    let rawDb: DatabaseSync | null = null;
    let migratedDb: AppDatabase | null = null;
    let reopenedDb: AppDatabase | null = null;

    try {
      rawDb = new DatabaseSync(tmpDbPath);
      rawDb.exec(`
        PRAGMA foreign_keys = ON;

        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL COLLATE NOCASE,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'gerente', 'supervisor', 'operador')),
          supervisor_id TEXT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE shared_folders (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          parent_id TEXT NULL,
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (parent_id) REFERENCES shared_folders(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE share_links (
          id TEXT PRIMARY KEY,
          token_hash TEXT UNIQUE NOT NULL,
          token_prefix TEXT NOT NULL,
          resource_type TEXT NOT NULL CHECK (resource_type IN ('note', 'file')),
          resource_id TEXT NOT NULL,
          mode TEXT NOT NULL CHECK (mode IN ('one_time', 'password')),
          password_hash TEXT NULL,
          allow_read INTEGER NOT NULL DEFAULT 1,
          allow_copy INTEGER NOT NULL DEFAULT 1,
          allow_download INTEGER NOT NULL DEFAULT 1,
          created_by_user_id TEXT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NULL,
          used_at TEXT NULL,
          used_by_user_id TEXT NULL,
          used_by_ip TEXT NULL,
          access_count INTEGER NOT NULL DEFAULT 0,
          last_accessed_at TEXT NULL,
          revoked_at TEXT NULL,
          FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
          FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE INDEX idx_share_links_resource ON share_links(resource_type, resource_id, created_at DESC);
        CREATE INDEX idx_share_links_expires_at ON share_links(expires_at);
      `);

      const now = '2026-12-01T10:00:00.000Z';
      rawDb
        .prepare(
          `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
           VALUES ('u-admin', 'legacy_admin', 'Admin Legado', 'salt:hash', 'admin', NULL, 1, ?)`
        )
        .run(now);
      rawDb
        .prepare(
          `INSERT INTO shared_folders (id, name, parent_id, user_id, created_at, updated_at)
           VALUES ('f-legacy', 'Pasta Legada', NULL, 'u-admin', ?, ?)`
        )
        .run(now, now);
      rawDb
        .prepare(
          `INSERT INTO share_links (
             id, token_hash, token_prefix, resource_type, resource_id, mode, password_hash,
             allow_read, allow_copy, allow_download, created_by_user_id, created_at, expires_at,
             used_at, used_by_user_id, used_by_ip, access_count, last_accessed_at, revoked_at
           ) VALUES
             ('sl-note', 'hash_note_1', 'prefN1', 'note', 'note-1', 'one_time', NULL, 1, 1, 0, 'u-admin', ?, NULL, NULL, NULL, NULL, 0, NULL, NULL),
             ('sl-file', 'hash_file_1', 'prefF1', 'file', 'file-1', 'password', 's:h', 1, 0, 1, 'u-admin', ?, NULL, NULL, NULL, '127.0.0.1', 3, ?, NULL)`
        )
        .run(now, now, now);

      rawDb.close();
      rawDb = null;

      // Abre com AppDatabase -> executa migrações
      migratedDb = new AppDatabase(tmpDbPath);

      // 1. PRAGMA foreign_keys deve continuar ON (1)
      const fkRow = migratedDb.db.prepare(`PRAGMA foreign_keys`).get() as { foreign_keys: number };
      expect(fkRow.foreign_keys).toBe(1);

      // 2. Colunas is_system e system_key foram adicionadas em shared_folders
      const folderCols = migratedDb.db
        .prepare(`PRAGMA table_info(shared_folders)`)
        .all() as Array<{ name: string }>;
      expect(folderCols.map((c) => c.name)).toEqual(
        expect.arrayContaining(['is_system', 'system_key'])
      );

      // 3. Os 2 links legados foram preservados intactos
      const preserved = migratedDb.db
        .prepare(`SELECT id, resource_type, access_count, used_by_ip FROM share_links ORDER BY id ASC`)
        .all() as Array<{ id: string; resource_type: string; access_count: number; used_by_ip: string | null }>;
      expect(preserved).toEqual([
        { id: 'sl-file', resource_type: 'file', access_count: 3, used_by_ip: '127.0.0.1' },
        { id: 'sl-note', resource_type: 'note', access_count: 0, used_by_ip: null },
      ]);

      // 4. Índices de share_links foram recriados
      const indexes = migratedDb.db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'share_links'`)
        .all() as Array<{ name: string }>;
      expect(indexes.map((i) => i.name)).toEqual(
        expect.arrayContaining(['idx_share_links_resource', 'idx_share_links_expires_at'])
      );

      // 5. Permite criar link 'folder' via API -> 201
      const migratedHandler = createApiHandler(migratedDb, { enforceIp: false });
      const legacyAdminToken = signAuthToken({
        id: 'u-admin',
        username: 'legacy_admin',
        role: 'admin',
      });
      const createFolderLink = await callApi(migratedHandler, {
        method: 'POST',
        url: '/api/share-links',
        token: legacyAdminToken,
        body: {
          resourceType: 'folder',
          resourceId: 'f-legacy',
          mode: 'one_time',
          permissions: { allowRead: true, allowCopy: false, allowDownload: true },
          expiresIn: '24h',
        },
      });
      expect(createFolderLink.status).toBe(201);
      expect(createFolderLink.data.link.resourceType).toBe('folder');

      migratedDb.db.close();
      migratedDb = null;

      // 6. Idempotência ao reabrir o banco já migrado
      reopenedDb = new AppDatabase(tmpDbPath);
      const fkRowReopen = reopenedDb.db.prepare(`PRAGMA foreign_keys`).get() as {
        foreign_keys: number;
      };
      expect(fkRowReopen.foreign_keys).toBe(1);
      const countRow = reopenedDb.db
        .prepare(`SELECT COUNT(*) AS total FROM share_links`)
        .get() as { total: number };
      expect(countRow.total).toBe(3);

      reopenedDb.db.close();
      reopenedDb = null;
    } finally {
      try {
        rawDb?.close();
      } catch {}
      try {
        migratedDb?.db.close();
      } catch {}
      try {
        reopenedDb?.db.close();
      } catch {}
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('aplica RBAC A3 em pastas comuns, protege Crachás e subpastas exclusivamente para Admin (A2), expõe canShare em /api/files/items e valida regras A1', async () => {
    // 1. Pasta comum criada pelo Supervisor A
    const commonRes = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Pasta Comum Sup A' },
    });
    expect(commonRes.status).toBe(201);
    const commonFolderId = commonRes.data.folder.id;
    expect(commonRes.data.folder.isSystem).toBe(false);
    expect(commonRes.data.folder.systemKey).toBeNull();
    expect(commonRes.data.folder.canShare).toBe(true);

    // 2. Pasta protegida do sistema "Crachás" (is_system=1, system_key='crachas') + subpasta criada por Supervisor A
    const crachasId = db.ensureCrachasSystemFolder()!.id;
    const nowIso = new Date().toISOString();
    const subCrachasId = 'folder-sub-crachas-sup-a';
    db.db
      .prepare(
        `INSERT INTO shared_folders (id, name, parent_id, user_id, is_system, system_key, created_at, updated_at)
         VALUES (?, 'Crachás Equipe 2026', ?, ?, 0, NULL, ?, ?)`
      )
      .run(subCrachasId, crachasId, supervisorAId, nowIso, nowIso);

    // 3. Verifica canShare em GET /api/files/items (raiz, dentro de Crachás e busca)
    const rootAsSupA = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: supervisorAToken,
    });
    expect(rootAsSupA.status).toBe(200);
    const rootCommonSupA = rootAsSupA.data.folders.find((f: any) => f.id === commonFolderId);
    const rootCrachasSupA = rootAsSupA.data.folders.find((f: any) => f.id === crachasId);
    expect(rootCommonSupA.canShare).toBe(true);
    expect(rootCrachasSupA.isSystem).toBe(true);
    expect(rootCrachasSupA.systemKey).toBe('crachas');
    expect(rootCrachasSupA.canShare).toBe(false);

    const rootAsSupB = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: supervisorBToken,
    });
    expect(rootAsSupB.data.folders.find((f: any) => f.id === commonFolderId).canShare).toBe(false);
    expect(rootAsSupB.data.folders.find((f: any) => f.id === crachasId).canShare).toBe(false);

    const rootAsAdmin = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: adminToken,
    });
    expect(rootAsAdmin.data.folders.find((f: any) => f.id === commonFolderId).canShare).toBe(true);
    expect(rootAsAdmin.data.folders.find((f: any) => f.id === crachasId).canShare).toBe(true);

    // Dentro de Crachás: currentFolder e subpasta herdam proteção
    const insideCrachasSupA = await callApi(handler, {
      method: 'GET',
      url: `/api/files/items?folderId=${crachasId}`,
      token: supervisorAToken,
    });
    expect(insideCrachasSupA.data.currentFolder.canShare).toBe(false);
    expect(insideCrachasSupA.data.folders[0].id).toBe(subCrachasId);
    expect(insideCrachasSupA.data.folders[0].canShare).toBe(false);

    const insideCrachasAdmin = await callApi(handler, {
      method: 'GET',
      url: `/api/files/items?folderId=${crachasId}`,
      token: adminToken,
    });
    expect(insideCrachasAdmin.data.currentFolder.canShare).toBe(true);
    expect(insideCrachasAdmin.data.folders[0].canShare).toBe(true);

    // Busca textual também respeita sys_tree
    const searchSupA = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items?search=Equipe',
      token: supervisorAToken,
    });
    expect(searchSupA.data.folders.find((f: any) => f.id === subCrachasId).canShare).toBe(false);

    // 4. RBAC em pasta comum: autor (Sup A) e Admin conseguem; Sup B, Gerente e Operador -> 403
    const supACreateCommon = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: commonFolderId,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(supACreateCommon.status).toBe(201);
    // Regra A1: allowCopy em pasta é sempre forçado para false
    expect(supACreateCommon.data.link.permissions.allowCopy).toBe(false);

    for (const blockedToken of [supervisorBToken, gerenteToken, operadorAToken]) {
      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/share-links',
            token: blockedToken,
            body: {
              resourceType: 'folder',
              resourceId: commonFolderId,
              mode: 'one_time',
              permissions: { allowRead: true, allowCopy: false, allowDownload: true },
              expiresIn: '1h',
            },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/share-links?resourceType=folder&resourceId=${commonFolderId}`,
            token: blockedToken,
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'DELETE',
            url: `/api/share-links/${supACreateCommon.data.link.id}`,
            token: blockedToken,
          })
        ).status
      ).toBe(403);
    }

    // Listagem e revogação pelo autor e Admin funcionam
    const listCommonSupA = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=folder&resourceId=${commonFolderId}`,
      token: supervisorAToken,
    });
    expect(listCommonSupA.status).toBe(200);
    expect(listCommonSupA.data.links).toHaveLength(1);

    const adminRevokeCommon = await callApi(handler, {
      method: 'DELETE',
      url: `/api/share-links/${supACreateCommon.data.link.id}`,
      token: adminToken,
    });
    expect(adminRevokeCommon.status).toBe(200);

    // 5. Proteção A2 em Crachás e subpasta sob Crachás: exclusivamente Admin
    for (const protectedFolderId of [crachasId, subCrachasId]) {
      for (const nonAdminToken of [supervisorAToken, supervisorBToken, gerenteToken, operadorAToken]) {
        expect(
          (
            await callApi(handler, {
              method: 'POST',
              url: '/api/share-links',
              token: nonAdminToken,
              body: {
                resourceType: 'folder',
                resourceId: protectedFolderId,
                mode: 'one_time',
                permissions: { allowRead: true, allowCopy: false, allowDownload: true },
                expiresIn: '1h',
              },
            })
          ).status
        ).toBe(403);

        expect(
          (
            await callApi(handler, {
              method: 'GET',
              url: `/api/share-links?resourceType=folder&resourceId=${protectedFolderId}`,
              token: nonAdminToken,
            })
          ).status
        ).toBe(403);
      }

      const adminCreateProtected = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token: adminToken,
        body: {
          resourceType: 'folder',
          resourceId: protectedFolderId,
          mode: 'one_time',
          permissions: { allowRead: true, allowCopy: false, allowDownload: true },
          expiresIn: '1h',
        },
      });
      expect(adminCreateProtected.status).toBe(201);

      // Mesmo Supervisor A (autor da subpasta!) NÃO pode revogar link sob Crachás
      const supATryRevoke = await callApi(handler, {
        method: 'DELETE',
        url: `/api/share-links/${adminCreateProtected.data.link.id}`,
        token: supervisorAToken,
      });
      expect(supATryRevoke.status).toBe(403);

      const adminRevokeProtected = await callApi(handler, {
        method: 'DELETE',
        url: `/api/share-links/${adminCreateProtected.data.link.id}`,
        token: adminToken,
      });
      expect(adminRevokeProtected.status).toBe(200);
    }

    // 6. Validações A1 específicas de pasta
    // Sem allowRead e sem allowDownload -> 400
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/share-links',
          token: supervisorAToken,
          body: {
            resourceType: 'folder',
            resourceId: commonFolderId,
            mode: 'one_time',
            permissions: { allowRead: false, allowCopy: false, allowDownload: false },
            expiresIn: '1h',
          },
        })
      ).status
    ).toBe(400);

    // Pasta inexistente -> 404
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/share-links',
          token: supervisorAToken,
          body: {
            resourceType: 'folder',
            resourceId: 'pasta-inexistente-id',
            mode: 'one_time',
            permissions: { allowRead: true, allowCopy: false, allowDownload: false },
            expiresIn: '1h',
          },
        })
      ).status
    ).toBe(404);
  });

  it('navega em subpastas (Ancestral Secreto > R > Sub1 > Sub2) com breadcrumbs relativos sem vazar ancestral, Início ou storagePath', async () => {
    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };

    const ancestral = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Ancestral Secreto' },
      })
    ).data.folder;

    const rootR = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Pasta Compartilhada R', parentId: ancestral.id },
      })
    ).data.folder;

    const sub1 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Sub1', parentId: rootR.id },
      })
    ).data.folder;

    const sub2 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Sub2', parentId: sub1.id },
      })
    ).data.folder;

    const { file: fileR } = createDiskFile(supOwner, {
      folderId: rootR.id,
      name: 'doc_R.txt',
      storageName: 'segredo_disco_r.txt',
    });
    const { file: fileSub1 } = createDiskFile(supOwner, {
      folderId: sub1.id,
      name: 'doc_Sub1.txt',
      storageName: 'segredo_disco_sub1.txt',
    });
    const { file: fileSub2 } = createDiskFile(supOwner, {
      folderId: sub2.id,
      name: 'doc_Sub2.txt',
      storageName: 'segredo_disco_sub2.txt',
    });

    const linkRes = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: rootR.id,
        mode: 'password',
        password: 'folderpass2026',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(linkRes.status).toBe(201);
    const token = linkRes.data.token;

    // GET meta não vaza nome da pasta, ancestral ou arquivos
    const metaRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}`,
    });
    expect(metaRes.status).toBe(200);
    expectShareSecurityHeaders(metaRes.headers);
    expect(metaRes.data.resourceType).toBe('folder');
    const metaJson = JSON.stringify(metaRes.data);
    expect(metaJson).not.toContain('Ancestral Secreto');
    expect(metaJson).not.toContain('Pasta Compartilhada R');
    expect(metaJson).not.toContain('doc_R.txt');

    // Unlock retorna listagem da raiz R
    const unlockRes = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      body: { password: 'folderpass2026' },
    });
    expect(unlockRes.status).toBe(200);
    expectShareSecurityHeaders(unlockRes.headers);
    const grant = unlockRes.data.grantToken;

    const unlockedFolder = unlockRes.data.folder;
    expect(unlockedFolder.rootFolder.id).toBe(rootR.id);
    expect(unlockedFolder.currentFolder.id).toBe(rootR.id);
    expect(unlockedFolder.breadcrumbs).toEqual([{ id: rootR.id, name: 'Pasta Compartilhada R' }]);
    expect(unlockedFolder.folders).toHaveLength(1);
    expect(unlockedFolder.folders[0].id).toBe(sub1.id);
    expect(unlockedFolder.folders[0].subfolderCount).toBe(1);
    expect(unlockedFolder.folders[0].fileCount).toBe(1);
    expect(unlockedFolder.files).toHaveLength(1);
    expect(unlockedFolder.files[0].id).toBe(fileR.id);
    expect(unlockedFolder.files[0].storagePath).toBeUndefined();
    expect(unlockedFolder.rootFolder.parentId).toBeUndefined();
    expect(unlockedFolder.rootFolder.userId).toBeUndefined();
    expect(unlockedFolder.rootFolder.isSystem).toBeUndefined();
    expect(unlockedFolder.rootFolder.systemKey).toBeUndefined();

    const unlockJson = JSON.stringify(unlockRes.data);
    expect(unlockJson).not.toContain('Ancestral Secreto');
    expect(unlockJson).not.toContain('Início');
    expect(unlockJson).not.toContain('segredo_disco_r.txt');

    // Navega para Sub1
    const sub1Res = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/folder?folderId=${sub1.id}`,
      headers: { 'x-share-grant': grant },
    });
    expect(sub1Res.status).toBe(200);
    expectShareSecurityHeaders(sub1Res.headers);
    expect(sub1Res.data.folder.rootFolder.id).toBe(rootR.id);
    expect(sub1Res.data.folder.currentFolder.id).toBe(sub1.id);
    expect(sub1Res.data.folder.breadcrumbs).toEqual([
      { id: rootR.id, name: 'Pasta Compartilhada R' },
      { id: sub1.id, name: 'Sub1' },
    ]);
    expect(sub1Res.data.folder.folders[0].id).toBe(sub2.id);
    expect(sub1Res.data.folder.files[0].id).toBe(fileSub1.id);

    // Navega para Sub2
    const sub2Res = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/folder?folderId=${sub2.id}`,
      headers: { 'x-share-grant': grant },
    });
    expect(sub2Res.status).toBe(200);
    expectShareSecurityHeaders(sub2Res.headers);
    expect(sub2Res.data.folder.breadcrumbs).toEqual([
      { id: rootR.id, name: 'Pasta Compartilhada R' },
      { id: sub1.id, name: 'Sub1' },
      { id: sub2.id, name: 'Sub2' },
    ]);
    expect(sub2Res.data.folder.folders).toEqual([]);
    expect(sub2Res.data.folder.files).toHaveLength(1);
    expect(sub2Res.data.folder.files[0].id).toBe(fileSub2.id);
    const sub2Json = JSON.stringify(sub2Res.data);
    expect(sub2Json).not.toContain('Ancestral Secreto');
    expect(sub2Json).not.toContain('Início');
    expect(sub2Json).not.toContain('segredo_disco_sub2.txt');

    // GET /folder sem folderId volta para raiz R
    const backToRootRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/folder`,
      headers: { 'x-share-grant': grant },
    });
    expect(backToRootRes.status).toBe(200);
    expect(backToRootRes.data.folder.currentFolder.id).toBe(rootR.id);
  });

  it('impõe isolamento estrito Anti-IDOR em /folder, /view e /download (pai, irmã, raiz NULL, fileId ausente, ?grant=, IP diferente)', async () => {
    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };

    const pai = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Pai Fora' },
      })
    ).data.folder;

    const irma = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Irmã Fora', parentId: pai.id },
      })
    ).data.folder;

    const rootR = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Raiz R', parentId: pai.id },
      })
    ).data.folder;

    const sub1 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Sub1', parentId: rootR.id },
      })
    ).data.folder;

    const sub2 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Sub2', parentId: sub1.id },
      })
    ).data.folder;

    const { file: filePai } = createDiskFile(supOwner, {
      folderId: pai.id,
      name: 'segredo_pai.txt',
      content: 'SEGREDO_PAI',
    });
    const { file: fileIrma } = createDiskFile(supOwner, {
      folderId: irma.id,
      name: 'segredo_irma.txt',
      content: 'SEGREDO_IRMA',
    });
    const { file: fileDriveRoot } = createDiskFile(supOwner, {
      folderId: null,
      name: 'segredo_raiz.txt',
      content: 'SEGREDO_RAIZ_NULL',
    });
    const { file: fileSub2 } = createDiskFile(supOwner, {
      folderId: sub2.id,
      name: 'permitido_sub2.txt',
      content: 'CONTEUDO_PERMITIDO_SUB2',
    });

    const linkRes = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: rootR.id,
        mode: 'password',
        password: 'idorpass',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const token = linkRes.data.token;

    const unlockRes = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${token}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'idorpass' },
    });
    expect(unlockRes.status).toBe(200);
    const grant = unlockRes.data.grantToken;

    // 1. /folder?folderId= para pai, irmã e inexistente -> 404 not_found
    for (const forbiddenFolderId of [pai.id, irma.id, 'inexistente-xyz']) {
      const r = await callApi(handler, {
        method: 'GET',
        url: `/api/share/${token}/folder?folderId=${forbiddenFolderId}`,
        ip: '201.93.163.133',
        headers: { 'x-share-grant': grant },
      });
      expect(r.status).toBe(404);
      expect(r.data.code).toBe('not_found');
    }

    // 2. /view e /download para arquivo no pai, na irmã e na raiz (folder_id IS NULL) -> 404 not_found
    for (const forbiddenFileId of [filePai.id, fileIrma.id, fileDriveRoot.id, 'file-inexistente']) {
      for (const action of ['view', 'download']) {
        const r = await callApi(handler, {
          method: 'GET',
          url: `/api/share/${token}/${action}?fileId=${forbiddenFileId}`,
          ip: '201.93.163.133',
          headers: { 'x-share-grant': grant },
        });
        expect(r.status).toBe(404);
        expect(r.data.code).toBe('not_found');
      }
    }

    // 3. /view e /download sem fileId -> 400
    for (const action of ['view', 'download']) {
      const r = await callApi(handler, {
        method: 'GET',
        url: `/api/share/${token}/${action}`,
        ip: '201.93.163.133',
        headers: { 'x-share-grant': grant },
      });
      expect(r.status).toBe(400);
    }

    // 4. ?grant= na query sem header x-share-grant -> 401 grant_required
    const queryGrantRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/folder?grant=${encodeURIComponent(grant)}`,
      ip: '201.93.163.133',
    });
    expect(queryGrantRes.status).toBe(401);
    expect(queryGrantRes.data.code).toBe('grant_required');

    // 5. IP diferente -> 401 grant_invalid
    const wrongIpFolder = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/folder`,
      ip: '201.93.159.169',
      headers: { 'x-share-grant': grant },
    });
    expect(wrongIpFolder.status).toBe(401);
    expect(wrongIpFolder.data.code).toBe('grant_invalid');

    // 6. Arquivo em Sub2 (dentro da subárvore de R) -> 200 em /view e /download
    const okView = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/view?fileId=${fileSub2.id}`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': grant },
    });
    expect(okView.status).toBe(200);
    expect(okView.text).toBe('CONTEUDO_PERMITIDO_SUB2');

    const okDownload = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${token}/download?fileId=${fileSub2.id}`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': grant },
    });
    expect(okDownload.status).toBe(200);
    expect(okDownload.text).toBe('CONTEUDO_PERMITIDO_SUB2');
  });

  it('impõe permissões allowRead/allowDownload (403), hardening XSS (poc.pdf text/html, CSP sandbox em SVG/XML) e Content-Disposition ASCII em arquivos de pasta', async () => {
    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };

    const folder = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Pasta Hardening' },
      })
    ).data.folder;

    const { file: pocPdf } = createDiskFile(supOwner, {
      folderId: folder.id,
      name: 'poc.pdf',
      mimeType: 'text/html',
      content: '<script>alert(1)</script>',
    });
    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg"><text>svg</text></svg>';
    const { file: svgFile } = createDiskFile(supOwner, {
      folderId: folder.id,
      name: 'diagrama.svg',
      mimeType: 'image/svg+xml',
      content: svgContent,
    });
    const { file: xmlFile } = createDiskFile(supOwner, {
      folderId: folder.id,
      name: 'config.xml',
      mimeType: 'application/xml',
      content: '<cfg><ok>1</ok></cfg>',
    });
    const unicodeName = 'Relatório – 2026 — “final” 🚀.pdf';
    const { file: unicodeFile } = createDiskFile(supOwner, {
      folderId: folder.id,
      name: unicodeName,
      mimeType: 'application/pdf',
      content: '%PDF-1.4\n%EOF\n',
    });

    // 1. Link somente visualização (allowRead=true, allowDownload=false)
    const readOnlyLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: folder.id,
        mode: 'password',
        password: 'readonly123',
        permissions: { allowRead: true, allowCopy: false, allowDownload: false },
        expiresIn: '1h',
      },
    });
    const readOnlyUnlock = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${readOnlyLink.data.token}/unlock`,
      body: { password: 'readonly123' },
    });
    expect(readOnlyUnlock.status).toBe(200);
    const listedFiles = readOnlyUnlock.data.folder.files;
    expect(listedFiles.find((f: any) => f.id === pocPdf.id)).toMatchObject({
      previewable: false,
      previewType: null,
    });
    expect(listedFiles.find((f: any) => f.id === svgFile.id)).toMatchObject({
      previewable: true,
      previewType: 'image',
    });
    expect(listedFiles.find((f: any) => f.id === xmlFile.id)).toMatchObject({
      previewable: false,
      previewType: null,
    });
    expect(listedFiles.find((f: any) => f.id === unicodeFile.id)).toMatchObject({
      previewable: true,
      previewType: 'pdf',
    });

    // SVG e XML em /view recebem CSP: sandbox
    const svgView = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${readOnlyLink.data.token}/view?fileId=${svgFile.id}`,
      headers: { 'x-share-grant': readOnlyUnlock.data.grantToken },
    });
    expect(svgView.status).toBe(200);
    expectShareSecurityHeaders(svgView.headers);
    expect(svgView.headers['content-disposition']).toContain('inline');
    expect(svgView.headers['content-security-policy']).toBe('sandbox');

    const xmlView = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${readOnlyLink.data.token}/view?fileId=${xmlFile.id}`,
      headers: { 'x-share-grant': readOnlyUnlock.data.grantToken },
    });
    expect(xmlView.status).toBe(200);
    expect(xmlView.headers['content-security-policy']).toBe('sandbox');

    // Download bloqueado com 403 permission_denied
    const dlBlocked = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${readOnlyLink.data.token}/download?fileId=${svgFile.id}`,
      headers: { 'x-share-grant': readOnlyUnlock.data.grantToken },
    });
    expect(dlBlocked.status).toBe(403);
    expect(dlBlocked.data.code).toBe('permission_denied');

    // 2. Link somente download (allowRead=false, allowDownload=true)
    const dlOnlyLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: folder.id,
        mode: 'password',
        password: 'dlonly123',
        permissions: { allowRead: false, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const dlOnlyUnlock = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${dlOnlyLink.data.token}/unlock`,
      body: { password: 'dlonly123' },
    });
    expect(dlOnlyUnlock.status).toBe(200);

    // /folder continua acessível quando allowDownload=true
    const browseDlOnly = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${dlOnlyLink.data.token}/folder`,
      headers: { 'x-share-grant': dlOnlyUnlock.data.grantToken },
    });
    expect(browseDlOnly.status).toBe(200);

    // /view bloqueado com 403 permission_denied
    const viewBlocked = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${dlOnlyLink.data.token}/view?fileId=${unicodeFile.id}`,
      headers: { 'x-share-grant': dlOnlyUnlock.data.grantToken },
    });
    expect(viewBlocked.status).toBe(403);
    expect(viewBlocked.data.code).toBe('permission_denied');

    // /download retorna Content-Disposition ASCII estrito
    const dlUnicode = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${dlOnlyLink.data.token}/download?fileId=${unicodeFile.id}`,
      headers: { 'x-share-grant': dlOnlyUnlock.data.grantToken },
    });
    expect(dlUnicode.status).toBe(200);
    expectShareSecurityHeaders(dlUnicode.headers);
    const cd = dlUnicode.headers['content-disposition'];
    expect(cd).toContain('attachment');
    expect(/^[\x20-\x7E]+$/.test(cd)).toBe(true);
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent(unicodeName)}`);
  });

  it('suporta one_time concorrente, reload 410 used, revogação imediata e password sem login com zero persistência e rate limit 429 para pastas', async () => {
    const rateLimiter = new ShareRateLimiter({ maxAttempts: 10, windowMs: 15 * 60 * 1000 });
    const customHandler = createApiHandler(db, { enforceIp: false, shareRateLimit: rateLimiter });

    const folder = (
      await callApi(customHandler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Pasta Sessão Segura' },
      })
    ).data.folder;

    // 1. one_time concorrente (Promise.all -> 1x 200 + 1x 410 used)
    const oneTimeLink = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: folder.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    expect(oneTimeLink.status).toBe(201);
    const otToken = oneTimeLink.data.token;

    const [r1, r2] = await Promise.all([
      callApi(customHandler, {
        method: 'POST',
        url: `/api/share/${otToken}/unlock`,
        ip: '201.93.163.133',
      }),
      callApi(customHandler, {
        method: 'POST',
        url: `/api/share/${otToken}/unlock`,
        ip: '201.93.163.133',
      }),
    ]);
    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 410]);
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 410 ? r1 : r2;
    expect(loser.data.code).toBe('used');
    expect(winner.data.folder.rootFolder.id).toBe(folder.id);

    // Reload após uso -> 410 used
    const metaAfterUse = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${otToken}`,
      ip: '201.93.163.133',
    });
    expect(metaAfterUse.status).toBe(410);
    expect(metaAfterUse.data.code).toBe('used');

    // Grant ativo navega normalmente antes da revogação
    const browseOk = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${otToken}/folder`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': winner.data.grantToken },
    });
    expect(browseOk.status).toBe(200);

    // Revogação invalida o grant imediatamente
    const revokeRes = await callApi(customHandler, {
      method: 'DELETE',
      url: `/api/share-links/${oneTimeLink.data.link.id}`,
      token: supervisorAToken,
    });
    expect(revokeRes.status).toBe(200);

    const browseAfterRevoke = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${otToken}/folder`,
      ip: '201.93.163.133',
      headers: { 'x-share-grant': winner.data.grantToken },
    });
    expect(browseAfterRevoke.status).toBe(410);
    expect(browseAfterRevoke.data.code).toBe('revoked');

    // 2. password sem login, zero Set-Cookie, reload exige senha, rate limit 429
    const pwdLink = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: folder.id,
        mode: 'password',
        password: 'PastaSegura2026',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    const pwdToken = pwdLink.data.token;

    const unlockPwd = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${pwdToken}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'PastaSegura2026' },
    });
    expect(unlockPwd.status).toBe(200);
    expectShareSecurityHeaders(unlockPwd.headers);
    expect(unlockPwd.data.folder.rootFolder.id).toBe(folder.id);

    // Reload: sem grantToken em memória, GET meta não vaza pasta e /folder exige grant (401)
    const reloadMeta = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${pwdToken}`,
      ip: '201.93.163.133',
    });
    expect(reloadMeta.status).toBe(200);
    expectShareSecurityHeaders(reloadMeta.headers);
    expect(reloadMeta.data.folder).toBeUndefined();

    const reloadFolderNoGrant = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${pwdToken}/folder`,
      ip: '201.93.163.133',
    });
    expect(reloadFolderNoGrant.status).toBe(401);
    expect(reloadFolderNoGrant.data.code).toBe('grant_required');

    // 10 falhas -> 401; 11ª tentativa -> 429 rate_limited
    for (let i = 0; i < 10; i++) {
      const fail = await callApi(customHandler, {
        method: 'POST',
        url: `/api/share/${pwdToken}/unlock`,
        ip: '201.93.163.133',
        body: { password: 'senha-errada' },
      });
      expect(fail.status).toBe(401);
    }

    const blocked11 = await callApi(customHandler, {
      method: 'POST',
      url: `/api/share/${pwdToken}/unlock`,
      ip: '201.93.163.133',
      body: { password: 'PastaSegura2026' },
    });
    expect(blocked11.status).toBe(429);
    expectShareSecurityHeaders(blocked11.headers);
    expect(blocked11.data.code).toBe('rate_limited');
    expect(Number(blocked11.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('executa cascatas ao excluir pasta pai (subpasta + arquivo) e usuário dono, e retorna 410 resource_deleted quando a raiz some', async () => {
    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };

    // 1. Cascata ao excluir pasta pai contendo subpasta compartilhada ('folder') e arquivo compartilhado ('file')
    const pai = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Pai Cascata' },
      })
    ).data.folder;
    const sub = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Subpasta Compartilhada', parentId: pai.id },
      })
    ).data.folder;
    const { file: subFile } = createDiskFile(supOwner, {
      folderId: sub.id,
      name: 'anexo.txt',
    });

    const subFolderLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: sub.id,
        mode: 'password',
        password: 'subpass',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    const subFileLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: subFile.id,
        mode: 'password',
        password: 'filepass',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });

    const delPai = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/folders/${pai.id}`,
      token: supervisorAToken,
    });
    expect(delPai.status).toBe(200);
    expect(db.getShareLinkById(subFolderLink.data.link.id)).toBeNull();
    expect(db.getShareLinkById(subFileLink.data.link.id)).toBeNull();
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/share/${subFolderLink.data.token}` }))
        .status
    ).toBe(404);
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/share/${subFileLink.data.token}` }))
        .status
    ).toBe(404);

    // 2. Cascata ao excluir usuário dono de pasta compartilhada (e subpasta)
    const supBUser = db.authenticateUser('sup_b', '123')!;
    const supBFolder = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorBToken,
        body: { name: 'Pasta do Sup B' },
      })
    ).data.folder;
    const supBSub = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorBToken,
        body: { name: 'Subpasta do Sup B', parentId: supBFolder.id },
      })
    ).data.folder;
    const supBFolderLink = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorBToken,
      body: {
        resourceType: 'folder',
        resourceId: supBSub.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(supBFolderLink.status).toBe(201);

    const delSupB = await callApi(handler, {
      method: 'DELETE',
      url: `/api/users/${supBUser.id}`,
      token: adminToken,
    });
    expect(delSupB.status).toBe(200);
    expect(db.getShareLinkById(supBFolderLink.data.link.id)).toBeNull();

    // 3. Exclusão direta da raiz invalida /folder, /view, /download, GET meta e POST unlock com 410 resource_deleted
    const rootGone = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'Raiz Que Vai Sumir' },
      })
    ).data.folder;
    const { file: fileInGone } = createDiskFile(supOwner, {
      folderId: rootGone.id,
      name: 'dentro_raiz.txt',
    });

    const pwdLinkGone = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: rootGone.id,
        mode: 'password',
        password: 'gonepass',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    const otLinkGone = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: rootGone.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });

    // Emite grant ativo ANTES da raiz ser removida
    const unlockBeforeDelete = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${pwdLinkGone.data.token}/unlock`,
      body: { password: 'gonepass' },
    });
    expect(unlockBeforeDelete.status).toBe(200);
    const activeGrant = unlockBeforeDelete.data.grantToken;

    // Remove a raiz diretamente do banco (deixando o registro do share_link órfão)
    db.db.prepare(`DELETE FROM shared_folders WHERE id = ?`).run(rootGone.id);

    const folderGoneRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${pwdLinkGone.data.token}/folder`,
      headers: { 'x-share-grant': activeGrant },
    });
    expect(folderGoneRes.status).toBe(410);
    expect(folderGoneRes.data.code).toBe('resource_deleted');

    const viewGoneRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${pwdLinkGone.data.token}/view?fileId=${fileInGone.id}`,
      headers: { 'x-share-grant': activeGrant },
    });
    expect(viewGoneRes.status).toBe(410);
    expect(viewGoneRes.data.code).toBe('resource_deleted');

    const downloadGoneRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${pwdLinkGone.data.token}/download?fileId=${fileInGone.id}`,
      headers: { 'x-share-grant': activeGrant },
    });
    expect(downloadGoneRes.status).toBe(410);
    expect(downloadGoneRes.data.code).toBe('resource_deleted');

    const metaGoneRes = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${otLinkGone.data.token}`,
    });
    expect(metaGoneRes.status).toBe(410);
    expect(metaGoneRes.data.code).toBe('resource_deleted');

    // Unlock one_time com raiz ausente retorna 410 resource_deleted SEM queimar o link
    const unlockOtGoneRes = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${otLinkGone.data.token}/unlock`,
    });
    expect(unlockOtGoneRes.status).toBe(410);
    expect(unlockOtGoneRes.data.code).toBe('resource_deleted');
    expect(db.getShareLinkById(otLinkGone.data.link.id)!.usedAt).toBeNull();
  });

  it('cria links com customSlug para nota, arquivo e pasta nos modos one_time e password e valida formatos e normalização', async () => {
    // 1. Validação de helpers e entradas inválidas
    expect(normalizeCustomShareSlug('  Relatório Mensal 2026  ')).toBe('relatorio-mensal-2026');
    expect(suggestCustomShareSlug('Manual Operação (2026) — Versão Final!')).toBe(
      'manual-operacao-2026-versao-final'
    );
    expect(suggestCustomShareSlug('ab')).toBe('');
    expect(suggestCustomShareSlug('Admin')).toBe('');
    expect(isValidCustomShareSlug('manual-vendas')).toBe(true);
    expect(isValidCustomShareSlug('admin')).toBe(false);
    expect(isValidShareTokenFormat('Manual-Vendas')).toBe(true);
    expect(isValidShareTokenFormat('admin')).toBe(false);
    expect(isValidShareTokenFormat('foo/bar')).toBe(false);

    const invalidSlugs = [
      'ab', // < 3 chars
      'a'.repeat(65), // > 64 chars
      'foo/bar',
      'foo@bar',
      '-abc',
      'abc-',
      'a--b',
      'admin',
      'unlock',
      'compartilhar',
    ];

    for (const badSlug of invalidSlugs) {
      const check = validateCreateShareLinkInput({
        resourceType: 'note',
        resourceId: 'n-1',
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '24h',
        customSlug: badSlug,
      });
      expect(check.valid, `slug "${badSlug}" deveria ser inválido`).toBe(false);
    }

    const noteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/notes',
      token: supervisorAToken,
      body: { title: 'Nota Custom', content: 'Conteúdo da nota customizada' },
    });
    const noteId = noteRes.data.note.id;

    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };
    const { file } = createDiskFile(supOwner, {
      name: 'manual.txt',
      content: 'Conteúdo do manual customizado',
    });

    const folderRes = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Pasta Custom' },
    });
    const folderId = folderRes.data.folder.id;

    // 2. Normalização na API ('Relatório Mensal 2026' -> 'relatorio-mensal-2026') e ambos os modos
    const noteOneTime = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        customSlug: '  Relatório Mensal 2026  ',
        permissions: { allowRead: true, allowCopy: true, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(noteOneTime.status).toBe(201);
    expect(noteOneTime.data.token).toBe('relatorio-mensal-2026');
    expect(noteOneTime.data.sharePath).toBe('/compartilhar/relatorio-mensal-2026');
    expect(noteOneTime.data.link.customSlug).toBe('relatorio-mensal-2026');

    const filePassword = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'password',
        password: 'SenhaCustom1',
        customSlug: 'manual-arquivo-2026',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(filePassword.status).toBe(201);
    expect(filePassword.data.link.customSlug).toBe('manual-arquivo-2026');
    expect(filePassword.data.sharePath).toBe('/compartilhar/manual-arquivo-2026');

    const folderOneTime = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: folderId,
        mode: 'one_time',
        customSlug: 'pasta-equipe-2026',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(folderOneTime.status).toBe(201);
    expect(folderOneTime.data.link.customSlug).toBe('pasta-equipe-2026');

    const folderPassword = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: folderId,
        mode: 'password',
        password: 'PastaCustom2026',
        customSlug: 'pasta-protegida-2026',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '7d',
      },
    });
    expect(folderPassword.status).toBe(201);
    expect(folderPassword.data.link.customSlug).toBe('pasta-protegida-2026');

    // 3. Rejeição na API com 400 para slug inválido
    const badCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: noteId,
        mode: 'one_time',
        customSlug: 'admin',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '1h',
      },
    });
    expect(badCreate.status).toBe(400);
  });

  it('retorna 409 slug_in_use em conflito ativo (inclusive variando maiúsculas/minúsculas) e permite reutilização após revogação, consumo e expiração', async () => {
    const note1 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/notes',
        token: supervisorAToken,
        body: { title: 'Nota 1', content: 'Conteúdo 1' },
      })
    ).data.note;
    const note2 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/notes',
        token: supervisorAToken,
        body: { title: 'Nota 2', content: 'Conteúdo 2' },
      })
    ).data.note;

    // 1. Link ativo com slug 'aviso-importante'
    const first = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: note1.id,
        mode: 'password',
        password: 'Senha123',
        customSlug: 'aviso-importante',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '24h',
      },
    });
    expect(first.status).toBe(201);

    // Conflito ativo (incluindo variação de caixa) -> 409 slug_in_use
    const conflict = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: note2.id,
        mode: 'one_time',
        customSlug: 'Aviso-Importante',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '1h',
      },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.data.code).toBe('slug_in_use');

    // 2. Reutilização após revogação
    const revokeRes = await callApi(handler, {
      method: 'DELETE',
      url: `/api/share-links/${first.data.link.id}`,
      token: supervisorAToken,
    });
    expect(revokeRes.status).toBe(200);

    const second = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: note2.id,
        mode: 'one_time',
        customSlug: 'aviso-importante',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '24h',
      },
    });
    expect(second.status).toBe(201);
    expect(second.data.link.id).not.toBe(first.data.link.id);

    // Histórico da nota 1 preserva customSlug e status 'revoked'
    const listNote1 = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${note1.id}`,
      token: supervisorAToken,
    });
    expect(listNote1.status).toBe(200);
    expect(listNote1.data.links[0].customSlug).toBe('aviso-importante');
    expect(listNote1.data.links[0].status).toBe('revoked');

    // Lookup público resolve para o link ativo (second: one_time)
    const metaActive = await callApi(handler, {
      method: 'GET',
      url: '/api/share/aviso-importante',
    });
    expect(metaActive.status).toBe(200);
    expect(metaActive.data.mode).toBe('one_time');

    // 3. Reutilização após consumo one_time
    const unlockSecond = await callApi(handler, {
      method: 'POST',
      url: '/api/share/aviso-importante/unlock',
    });
    expect(unlockSecond.status).toBe(200);
    expect(unlockSecond.data.note.id).toBe(note2.id);

    const third = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: note1.id,
        mode: 'password',
        password: 'NovaSenha123',
        customSlug: 'aviso-importante',
        permissions: { allowRead: true, allowCopy: false, allowDownload: false },
        expiresIn: '1h',
      },
    });
    expect(third.status).toBe(201);

    // Histórico da nota 2 preserva customSlug e status 'used'
    const listNote2 = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${note2.id}`,
      token: supervisorAToken,
    });
    expect(listNote2.data.links[0].customSlug).toBe('aviso-importante');
    expect(listNote2.data.links[0].status).toBe('used');

    // 4. Reutilização após expiração natural
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    db.db.prepare(`UPDATE share_links SET expires_at = ? WHERE id = ?`).run(pastIso, third.data.link.id);

    const fourth = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'note',
        resourceId: note2.id,
        mode: 'password',
        password: 'QuartaSenha123',
        customSlug: 'aviso-importante',
        permissions: { allowRead: true, allowCopy: true, allowDownload: false },
        expiresIn: '24h',
      },
    });
    expect(fourth.status).toBe(201);

    const unlockFourth = await callApi(handler, {
      method: 'POST',
      url: '/api/share/aviso-importante/unlock',
      body: { password: 'QuartaSenha123' },
    });
    expect(unlockFourth.status).toBe(200);
    expect(unlockFourth.data.note.id).toBe(note2.id);

    // Nota 1 mostra os links históricos com customSlug preservado (expired e revoked)
    const listNote1After = await callApi(handler, {
      method: 'GET',
      url: `/api/share-links?resourceType=note&resourceId=${note1.id}`,
      token: supervisorAToken,
    });
    expect(listNote1After.data.links.map((l: any) => l.status)).toEqual(['expired', 'revoked']);
    expect(listNote1After.data.links.every((l: any) => l.customSlug === 'aviso-importante')).toBe(
      true
    );
  });

  it('lookup case-insensitive, rate limit compartilhado entre variações de caixa, grant one_time resiliente à reutilização e aleatório case-sensitive', async () => {
    const customLimiter = new ShareRateLimiter({ maxAttempts: 10, windowMs: 60_000 });
    const customHandler = createApiHandler(db, {
      enforceIp: false,
      shareRateLimit: customLimiter,
    });

    const supOwner = {
      id: supervisorAId,
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      role: 'supervisor' as const,
    };
    const { file } = createDiskFile(supOwner, {
      name: 'guia.txt',
      content: 'Conteúdo do guia de vendas',
    });

    // 1. Link password com slug 'manual-vendas'
    const pwdRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'password',
        password: 'Vendas2026',
        customSlug: 'manual-vendas',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(pwdRes.status).toBe(201);

    // Meta e unlock aceitam casing variado
    const metaUpper = await callApi(customHandler, {
      method: 'GET',
      url: '/api/share/Manual-Vendas',
      ip: '201.93.163.100',
    });
    expect(metaUpper.status).toBe(200);
    expect(metaUpper.data.mode).toBe('password');

    // 10 falhas espalhadas entre Manual-Vendas, MANUAL-VENDAS e manual-vendas compartilham o mesmo bucket
    const casings = ['Manual-Vendas', 'MANUAL-VENDAS', 'manual-vendas'];
    for (let i = 0; i < 10; i++) {
      const fail = await callApi(customHandler, {
        method: 'POST',
        url: `/api/share/${casings[i % casings.length]}/unlock`,
        ip: '201.93.163.100',
        body: { password: 'errada' },
      });
      expect(fail.status).toBe(401);
    }

    // 11ª tentativa (mesmo com senha correta e outro casing) -> 429 rate_limited
    const blocked = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share/manual-VENDAS/unlock',
      ip: '201.93.163.100',
      body: { password: 'Vendas2026' },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.data.code).toBe('rate_limited');

    // Outro IP consegue desbloquear usando casing misto e usar grant em /view e /download
    const unlockOk = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share/Manual-Vendas/unlock',
      ip: '201.93.163.101',
      body: { password: 'Vendas2026' },
    });
    expect(unlockOk.status).toBe(200);

    const viewMixed = await callApi(customHandler, {
      method: 'GET',
      url: '/api/share/MANUAL-VENDAS/view',
      ip: '201.93.163.101',
      headers: { 'x-share-grant': unlockOk.data.grantToken },
    });
    expect(viewMixed.status).toBe(200);
    expect(viewMixed.text).toBe('Conteúdo do guia de vendas');

    // 2. Grant one_time continua válido para /view e /download mesmo após outro link reutilizar o mesmo slug
    const oneTimeRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        customSlug: 'link-unico-reuso',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    expect(oneTimeRes.status).toBe(201);

    const otUnlock = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share/link-unico-reuso/unlock',
      ip: '201.93.163.102',
    });
    expect(otUnlock.status).toBe(200);
    const otGrant = otUnlock.data.grantToken;

    // Outro link reutiliza imediatamente 'link-unico-reuso'
    const reusedRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'password',
        password: 'Reuso2026',
        customSlug: 'link-unico-reuso',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    expect(reusedRes.status).toBe(201);

    // O grant do link one_time anterior continua válido para /view e /download!
    const otViewAfterReuse = await callApi(customHandler, {
      method: 'GET',
      url: '/api/share/link-unico-reuso/view',
      ip: '201.93.163.102',
      headers: { 'x-share-grant': otGrant },
    });
    expect(otViewAfterReuse.status).toBe(200);
    expect(otViewAfterReuse.text).toBe('Conteúdo do guia de vendas');

    const otDownloadAfterReuse = await callApi(customHandler, {
      method: 'GET',
      url: '/api/share/link-unico-reuso/download',
      ip: '201.93.163.102',
      headers: { 'x-share-grant': otGrant },
    });
    expect(otDownloadAfterReuse.status).toBe(200);
    expect(otDownloadAfterReuse.text).toBe('Conteúdo do guia de vendas');

    // 3. Links aleatórios permanecem case-sensitive e retornam customSlug: null
    const randomRes = await callApi(customHandler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'file',
        resourceId: file.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '1h',
      },
    });
    expect(randomRes.status).toBe(201);
    expect(randomRes.data.link.customSlug).toBeNull();
    const randomToken: string = randomRes.data.token;
    const flippedToken =
      randomToken === randomToken.toLowerCase()
        ? randomToken.toUpperCase()
        : randomToken.toLowerCase();
    expect(flippedToken).not.toBe(randomToken);

    const wrongCaseRandom = await callApi(customHandler, {
      method: 'GET',
      url: `/api/share/${flippedToken}`,
    });
    expect(wrongCaseRandom.status).toBe(404);
  });

  it('migra banco legado com token_hash UNIQUE (pré-customSlug) preservando links existentes e habilitando reuso de slug', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-slug-mig-'));
    const tmpDbPath = path.join(tmpDir, 'legacy_pre_slug.db');
    let rawDb: DatabaseSync | null = null;
    let migratedDb: AppDatabase | null = null;

    try {
      rawDb = new DatabaseSync(tmpDbPath);
      rawDb.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'gerente', 'supervisor', 'operador')),
          supervisor_id TEXT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE notes (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'Geral',
          color TEXT NOT NULL DEFAULT 'blue',
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE share_links (
          id TEXT PRIMARY KEY,
          token_hash TEXT UNIQUE NOT NULL,
          token_prefix TEXT NOT NULL,
          resource_type TEXT NOT NULL CHECK (resource_type IN ('note', 'file', 'folder')),
          resource_id TEXT NOT NULL,
          mode TEXT NOT NULL CHECK (mode IN ('one_time', 'password')),
          password_hash TEXT NULL,
          allow_read INTEGER NOT NULL DEFAULT 1,
          allow_copy INTEGER NOT NULL DEFAULT 1,
          allow_download INTEGER NOT NULL DEFAULT 1,
          created_by_user_id TEXT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NULL,
          used_at TEXT NULL,
          used_by_user_id TEXT NULL,
          used_by_ip TEXT NULL,
          access_count INTEGER NOT NULL DEFAULT 0,
          last_accessed_at TEXT NULL,
          revoked_at TEXT NULL,
          FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
          FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE INDEX idx_share_links_resource ON share_links(resource_type, resource_id, created_at DESC);
        CREATE INDEX idx_share_links_expires_at ON share_links(expires_at);
      `);

      const now = '2026-12-10T10:00:00.000Z';
      const legacyToken = 'LegacyRandomToken12345678901234567890AB';
      const legacyHash = hashShareToken(legacyToken);

      rawDb
        .prepare(
          `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
           VALUES ('u-admin', 'legacy_admin', 'Admin Legado', 'salt:hash', 'admin', NULL, 1, ?)`
        )
        .run(now);
      rawDb
        .prepare(
          `INSERT INTO notes (id, title, content, category, color, user_id, created_at, updated_at)
           VALUES ('note-legacy', 'Nota Legada', 'Conteúdo legado', 'Geral', 'blue', 'u-admin', ?, ?)`
        )
        .run(now, now);
      rawDb
        .prepare(
          `INSERT INTO share_links (
             id, token_hash, token_prefix, resource_type, resource_id, mode, password_hash,
             allow_read, allow_copy, allow_download, created_by_user_id, created_at, expires_at
           ) VALUES (
             'sl-legacy', ?, ?, 'note', 'note-legacy', 'one_time', NULL,
             1, 1, 0, 'u-admin', ?, NULL
           )`
        )
        .run(legacyHash, legacyToken.slice(0, 6), now);

      rawDb.close();
      rawDb = null;

      migratedDb = new AppDatabase(tmpDbPath);

      const cols = migratedDb.db
        .prepare(`PRAGMA table_info(share_links)`)
        .all() as Array<{ name: string }>;
      expect(cols.map((c) => c.name)).toEqual(
        expect.arrayContaining(['custom_slug', 'slug_active'])
      );

      const indexes = migratedDb.db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'share_links'`)
        .all() as Array<{ name: string }>;
      expect(indexes.map((i) => i.name)).toEqual(
        expect.arrayContaining([
          'idx_share_links_token_hash',
          'idx_share_links_random_token_hash',
          'idx_share_links_active_custom_slug',
        ])
      );

      const migratedHandler = createApiHandler(migratedDb, { enforceIp: false });
      const legacyAdminToken = signAuthToken({
        id: 'u-admin',
        username: 'legacy_admin',
        role: 'admin',
      });

      // Link legado continua funcionando normalmente
      const legacyMeta = await callApi(migratedHandler, {
        method: 'GET',
        url: `/api/share/${legacyToken}`,
      });
      expect(legacyMeta.status).toBe(200);

      const legacyUnlock = await callApi(migratedHandler, {
        method: 'POST',
        url: `/api/share/${legacyToken}/unlock`,
      });
      expect(legacyUnlock.status).toBe(200);
      expect(legacyUnlock.data.note.id).toBe('note-legacy');

      // Reuso de custom slug funciona após a migração (sem UNIQUE global em token_hash)
      const c1 = await callApi(migratedHandler, {
        method: 'POST',
        url: '/api/share-links',
        token: legacyAdminToken,
        body: {
          resourceType: 'note',
          resourceId: 'note-legacy',
          mode: 'one_time',
          customSlug: 'slug-migrado',
          permissions: { allowRead: true, allowCopy: true, allowDownload: false },
          expiresIn: '24h',
        },
      });
      expect(c1.status).toBe(201);

      const revokeC1 = await callApi(migratedHandler, {
        method: 'DELETE',
        url: `/api/share-links/${c1.data.link.id}`,
        token: legacyAdminToken,
      });
      expect(revokeC1.status).toBe(200);

      const c2 = await callApi(migratedHandler, {
        method: 'POST',
        url: '/api/share-links',
        token: legacyAdminToken,
        body: {
          resourceType: 'note',
          resourceId: 'note-legacy',
          mode: 'password',
          password: 'Migrado2026',
          customSlug: 'slug-migrado',
          permissions: { allowRead: true, allowCopy: false, allowDownload: false },
          expiresIn: '24h',
        },
      });
      expect(c2.status).toBe(201);

      const unlockC2 = await callApi(migratedHandler, {
        method: 'POST',
        url: '/api/share/slug-migrado/unlock',
        body: { password: 'Migrado2026' },
      });
      expect(unlockC2.status).toBe(200);
      expect(unlockC2.data.note.id).toBe('note-legacy');

      migratedDb.db.close();
      migratedDb = null;
    } finally {
      try {
        rawDb?.close();
      } catch {}
      try {
        migratedDb?.db.close();
      } catch {}
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('aplica regras de Quarentena nos links externos: somente Admin com senha, ocultação em pasta pai comum, view texto puro e download com confirmQuarantine=1', async () => {
    const admin = db.getUserById(adminId)!;
    const supA = db.getUserById(supervisorAId)!;

    // Cria pasta pai comum (autor Supervisor A) + arquivo normal + subpasta de quarentena (Admin) com .bat e .exe
    const normalParent = db.createSharedFolder(supA, { name: 'Documentos Comuns' });
    const normalFile = createDiskFile(supA as any, {
      folderId: normalParent.id,
      name: 'manual.txt',
      content: 'Manual operacional normal',
    });

    const quarantineSub = db.createSharedFolder(admin, {
      name: 'Scripts Isolados',
      parentId: normalParent.id,
      isQuarantine: true,
    });

    const batContent = Buffer.from('@echo off\r\necho externo\r\n', 'utf-8');
    const batStorage = `${Math.random().toString(36).slice(2)}.quarantine`;
    const { writeBufferToQuarantineFile } = await import('./quarantine.ts');
    const batWrite = writeBufferToQuarantineFile(
      path.join(db.quarantineDir, batStorage),
      batContent
    );
    const qBatFile = db.createSharedFile(admin, {
      folderId: quarantineSub.id,
      name: 'externo.bat',
      originalName: 'externo.bat',
      storagePath: batStorage,
      mimeType: 'application/octet-stream',
      sizeBytes: batWrite.size,
      isQuarantined: true,
      sha256: batWrite.sha256,
      originalExtension: '.bat',
    });

    const exeContent = Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]);
    const exeStorage = `${Math.random().toString(36).slice(2)}.quarantine`;
    const exeWrite = writeBufferToQuarantineFile(
      path.join(db.quarantineDir, exeStorage),
      exeContent
    );
    const qExeFile = db.createSharedFile(admin, {
      folderId: quarantineSub.id,
      name: 'bin.exe',
      originalName: 'bin.exe',
      storagePath: exeStorage,
      mimeType: 'application/octet-stream',
      sizeBytes: exeWrite.size,
      isQuarantined: true,
      sha256: exeWrite.sha256,
      originalExtension: '.exe',
    });

    // 1. Não-admin NÃO pode criar link para pasta ou arquivo de quarentena (403)
    for (const token of [gerenteToken, supervisorAToken]) {
      const deniedFolder = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token,
        body: {
          resourceType: 'folder',
          resourceId: quarantineSub.id,
          mode: 'password',
          password: 'SenhaForte1',
          permissions: { allowRead: true, allowCopy: false, allowDownload: false },
          expiresIn: '24h',
        },
      });
      expect(deniedFolder.status).toBe(403);

      const deniedFile = await callApi(handler, {
        method: 'POST',
        url: '/api/share-links',
        token,
        body: {
          resourceType: 'file',
          resourceId: qBatFile.id,
          mode: 'password',
          password: 'SenhaForte1',
          permissions: { allowRead: true, allowCopy: false, allowDownload: false },
          expiresIn: '24h',
        },
      });
      expect(deniedFile.status).toBe(403);
    }

    // 2. Admin tentando criar link one_time para quarentena -> 400
    const oneTimeDenied = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: adminToken,
      body: {
        resourceType: 'file',
        resourceId: qBatFile.id,
        mode: 'one_time',
        permissions: { allowRead: true, allowCopy: false, allowDownload: false },
        expiresIn: '24h',
      },
    });
    expect(oneTimeDenied.status).toBe(400);

    // 3. Compartilhamento de pasta pai comum OCULTA subpasta e arquivos de quarentena
    const normalShareRes = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: supervisorAToken,
      body: {
        resourceType: 'folder',
        resourceId: normalParent.id,
        mode: 'password',
        password: 'PastaComum1',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(normalShareRes.status).toBe(201);
    const normalUnlock = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${normalShareRes.data.token}/unlock`,
      body: { password: 'PastaComum1' },
    });
    expect(normalUnlock.status).toBe(200);
    expect(normalUnlock.data.folder.folders).toHaveLength(0);
    expect(normalUnlock.data.folder.files.map((f: any) => f.id)).toEqual([normalFile.file.id]);

    // Acesso direto por ?folderId=<quarantineSub> ou ?fileId=<qBatFile> no link da pasta comum -> 404
    const probeSub = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${normalShareRes.data.token}/folder?folderId=${quarantineSub.id}`,
      headers: { 'x-share-grant': normalUnlock.data.grantToken },
    });
    expect(probeSub.status).toBe(404);

    const probeFile = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${normalShareRes.data.token}/view?fileId=${qBatFile.id}`,
      headers: { 'x-share-grant': normalUnlock.data.grantToken },
    });
    expect(probeFile.status).toBe(404);

    // 4. Admin cria link com senha diretamente para a pasta de quarentena -> 201
    const qShareRes = await callApi(handler, {
      method: 'POST',
      url: '/api/share-links',
      token: adminToken,
      body: {
        resourceType: 'folder',
        resourceId: quarantineSub.id,
        mode: 'password',
        password: 'Quarentena2026',
        permissions: { allowRead: true, allowCopy: false, allowDownload: true },
        expiresIn: '24h',
      },
    });
    expect(qShareRes.status).toBe(201);

    const qUnlock = await callApi(handler, {
      method: 'POST',
      url: `/api/share/${qShareRes.data.token}/unlock`,
      body: { password: 'Quarentena2026' },
    });
    expect(qUnlock.status).toBe(200);
    expect(qUnlock.data.folder.rootFolder.isQuarantine).toBe(true);
    const unlockedBat = qUnlock.data.folder.files.find((f: any) => f.id === qBatFile.id);
    const unlockedExe = qUnlock.data.folder.files.find((f: any) => f.id === qExeFile.id);
    expect(unlockedBat.isQuarantined).toBe(true);
    expect(unlockedBat.previewType).toBe('text');
    expect(unlockedBat.sha256).toBe(batWrite.sha256);
    expect(unlockedExe.previewable).toBe(false);

    // /view do .bat -> text/plain + nosniff + CSP default-src 'none'; sandbox
    const qViewBat = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${qShareRes.data.token}/view?fileId=${qBatFile.id}`,
      headers: { 'x-share-grant': qUnlock.data.grantToken },
    });
    expect(qViewBat.status).toBe(200);
    expect(qViewBat.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(qViewBat.headers['x-content-type-options']).toBe('nosniff');
    expect(qViewBat.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(qViewBat.buffer.equals(batContent)).toBe(true);

    // /view do .exe -> 415
    const qViewExe = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${qShareRes.data.token}/view?fileId=${qExeFile.id}`,
      headers: { 'x-share-grant': qUnlock.data.grantToken },
    });
    expect(qViewExe.status).toBe(415);

    // /download sem confirmQuarantine=1 -> 400
    const qDlUnconfirmed = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${qShareRes.data.token}/download?fileId=${qBatFile.id}`,
      headers: { 'x-share-grant': qUnlock.data.grantToken },
    });
    expect(qDlUnconfirmed.status).toBe(400);
    expect(qDlUnconfirmed.data?.code).toBe('quarantine_confirmation_required');

    // /download com confirmQuarantine=1 -> 200 sem envelope, extensão .bat preservada, octet-stream
    const qDlConfirmed = await callApi(handler, {
      method: 'GET',
      url: `/api/share/${qShareRes.data.token}/download?fileId=${qBatFile.id}&confirmQuarantine=1`,
      headers: { 'x-share-grant': qUnlock.data.grantToken },
    });
    expect(qDlConfirmed.status).toBe(200);
    expect(qDlConfirmed.headers['content-type']).toBe('application/octet-stream');
    expect(qDlConfirmed.headers['x-content-type-options']).toBe('nosniff');
    expect(qDlConfirmed.headers['content-disposition']).toContain('attachment;');
    expect(qDlConfirmed.headers['content-disposition']).toContain('externo.bat');
    expect(qDlConfirmed.buffer.equals(batContent)).toBe(true);
  });
});
