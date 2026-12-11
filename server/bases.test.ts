import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { AppDatabase } from './db';
import { createApiHandler } from './apiRouter';
import { signAuthToken } from './auth';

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
    bodyBuffer?: Buffer;
    token?: string;
    headers?: Record<string, string>;
  }
): Promise<ApiResponse> {
  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string> = {};
    if (options.token) {
      reqHeaders.authorization = `Bearer ${options.token}`;
    }
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        reqHeaders[k.toLowerCase()] = v;
      }
    }

    const listeners: Record<string, Function[]> = {};
    const req: any = {
      method: options.method,
      url: options.url,
      headers: reqHeaders,
      socket: {
        remoteAddress: '127.0.0.1',
      },
      setTimeout() {
        return req;
      },
      body: options.body,
      on(evt: string, fn: Function) {
        listeners[evt] = listeners[evt] || [];
        listeners[evt].push(fn);
        if (evt === 'data' && options.bodyBuffer !== undefined) {
          queueMicrotask(() => {
            if (options.bodyBuffer && options.bodyBuffer.length > 0) {
              fn(options.bodyBuffer);
            }
            for (const endFn of listeners['end'] || []) {
              endFn();
            }
          });
        }
        return req;
      },
      destroy() {
        return req;
      },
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

describe('Módulo de Bases Consolidadas (/api/bases): RBAC, Streaming CSV, Renomeação, Exclusão e MRU', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  let adminToken: string;
  let secondAdminToken: string;
  let gerenteToken: string;
  let supervisorToken: string;
  let operadorToken: string;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false });

    const admin = db.authenticateUser('admin', process.env.ADMIN_PASSWORD || 'admin123')!;
    adminToken = signAuthToken({ id: admin.id, username: admin.username, role: 'admin' });

    const secondAdmin = db.createUser({
      username: 'admin_dois',
      displayName: 'Segundo Admin',
      password: '123',
      role: 'admin',
    });
    secondAdminToken = signAuthToken({
      id: secondAdmin.id,
      username: secondAdmin.username,
      role: 'admin',
    });

    const gerente = db.createUser({
      username: 'gerente_ana',
      displayName: 'Ana Gerente',
      password: '123',
      role: 'gerente',
    });
    gerenteToken = signAuthToken({ id: gerente.id, username: gerente.username, role: 'gerente' });

    const supervisor = db.createUser({
      username: 'sup_marcos',
      displayName: 'Marcos Supervisor',
      password: '123',
      role: 'supervisor',
    });
    supervisorToken = signAuthToken({
      id: supervisor.id,
      username: supervisor.username,
      role: 'supervisor',
    });

    const operador = db.createUser({
      username: 'op_julia',
      displayName: 'Julia Operadora',
      password: '123',
      role: 'operador',
      supervisorId: supervisor.id,
    });
    operadorToken = signAuthToken({
      id: operador.id,
      username: operador.username,
      role: 'operador',
    });
  });

  afterEach(() => {
    try {
      fs.rmSync(db.uploadsDir, { recursive: true, force: true });
    } catch {
      // ignora limpeza em tmp
    }
  });

  it('exige autenticação (401) e restringe todas as rotas /api/bases exclusivamente ao Admin (403)', async () => {
    // Sem token -> 401
    const unauthList = await callApi(handler, {
      method: 'GET',
      url: '/api/bases',
    });
    expect(unauthList.status).toBe(401);

    const unauthPost = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      bodyBuffer: Buffer.from('CPF;BENEFICIO;NOME\r\n'),
    });
    expect(unauthPost.status).toBe(401);

    // Gerente, Supervisor e Operador -> 403 em todas as rotas
    for (const token of [gerenteToken, supervisorToken, operadorToken]) {
      const resGet = await callApi(handler, { method: 'GET', url: '/api/bases', token });
      expect(resGet.status).toBe(403);
      expect(resGet.data?.erro).toContain('Administrador');

      const resPost = await callApi(handler, {
        method: 'POST',
        url: '/api/bases',
        token,
        bodyBuffer: Buffer.from('CPF;BENEFICIO;NOME\r\n'),
      });
      expect(resPost.status).toBe(403);

      const resRecent = await callApi(handler, {
        method: 'PUT',
        url: '/api/bases/recent-names',
        token,
        body: { baseName: 'INSS' },
      });
      expect(resRecent.status).toBe(403);

      const resPut = await callApi(handler, {
        method: 'PUT',
        url: '/api/bases/fake-id',
        token,
        body: { baseName: 'INSS', includeTimestamp: false },
      });
      expect(resPut.status).toBe(403);

      const resDel = await callApi(handler, {
        method: 'DELETE',
        url: '/api/bases/fake-id',
        token,
      });
      expect(resDel.status).toBe(403);

      const resDl = await callApi(handler, {
        method: 'GET',
        url: '/api/bases/fake-id/download',
        token,
      });
      expect(resDl.status).toBe(403);
    }
  });

  it('realiza upload streaming binário, lista metadados e devolve bytes idênticos no download (sem BOM e com CRLF)', async () => {
    const rawCsvText =
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n' +
      '12345678901;9988776655;Maria da Silva;;;;;\r\n' +
      '00998877665;1122334455;João Souza;;;;;\r\n';
    const rawCsvBuffer = Buffer.from(rawCsvText, 'utf-8');

    // Confirma ausência de BOM UTF-8 (EF BB BF) no buffer de entrada
    expect(rawCsvBuffer[0]).not.toBe(0xef);

    const meta = {
      baseName: '../../BASE-INSS',
      includeTimestamp: true,
      timestampSuffix: '_20260410-14-30',
      rowCount: 2,
      sourceFileNames: ['lote_1.csv', 'lote_2.csv'],
    };

    const resCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'x-base-meta': encodeURIComponent(JSON.stringify(meta)),
      },
      bodyBuffer: rawCsvBuffer,
    });

    expect(resCreate.status).toBe(201);
    const created = resCreate.data.base;
    expect(created.id).toBeTruthy();
    expect(created.name).toBe('-..-BASE-INSS_20260410-14-30.csv');
    expect(created.baseName).toBe('-..-BASE-INSS');
    expect(created.includeDate).toBe(true);
    expect(created.includeTime).toBe(true);
    expect(created.includeTimestamp).toBe(true);
    expect(created.timestampSuffix).toBe('_20260410-14-30');
    expect(created.sizeBytes).toBe(rawCsvBuffer.length);
    expect(created.rowCount).toBe(2);
    expect(created.sourceFilesCount).toBe(2);
    expect(created.sourceFileNames).toEqual(['lote_1.csv', 'lote_2.csv']);
    expect(created.storagePath).toMatch(/^base_[0-9a-f-]+\.csv$/i);
    expect(resCreate.data.recentBaseNames).toEqual(['-..-BASE-INSS']);

    // Arquivo físico salvo exatamente dentro de db.uploadsDir
    const diskPath = path.join(db.uploadsDir, created.storagePath);
    expect(fs.existsSync(diskPath)).toBe(true);
    expect(fs.readFileSync(diskPath).equals(rawCsvBuffer)).toBe(true);

    // GET /api/bases lista a base gerada
    const resList = await callApi(handler, {
      method: 'GET',
      url: '/api/bases',
      token: adminToken,
    });
    expect(resList.status).toBe(200);
    expect(resList.data.bases).toHaveLength(1);
    expect(resList.data.bases[0].id).toBe(created.id);
    expect(resList.data.bases[0].authorName).toBeTruthy();
    expect(resList.data.recentBaseNames).toEqual(['-..-BASE-INSS']);

    // GET /api/bases/:id/download devolve exatamente os mesmos bytes (sem BOM, preservando CRLF)
    const resDl = await callApi(handler, {
      method: 'GET',
      url: `/api/bases/${created.id}/download`,
      token: adminToken,
    });
    expect(resDl.status).toBe(200);
    expect(resDl.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(resDl.headers['content-length']).toBe(String(rawCsvBuffer.length));
    expect(resDl.headers['cache-control']).toBe('no-store');
    expect(resDl.headers['content-disposition']).toContain('attachment;');
    expect(resDl.headers['content-disposition']).toContain('_20260410-14-30.csv');
    expect(resDl.buffer.equals(rawCsvBuffer)).toBe(true);
    expect(resDl.buffer[0]).not.toBe(0xef);
    expect(resDl.text).toContain('\r\n');
  });

  it('rejeita upload vazio (400) sem deixar arquivo órfão e aceita fallback JSON', async () => {
    const resEmpty = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: {
        'content-type': 'text/csv',
        'x-base-meta': encodeURIComponent(JSON.stringify({ baseName: 'VAZIA', includeTimestamp: false, rowCount: 0, sourceFileNames: [] })),
      },
      bodyBuffer: Buffer.alloc(0),
    });
    expect(resEmpty.status).toBe(400);
    expect(fs.readdirSync(db.uploadsDir)).toEqual([]);

    const csvPayload = 'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n111;222;Teste;;;;;\r\n';
    const resJson = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: { 'content-type': 'application/json' },
      body: {
        csvContent: csvPayload,
        baseName: 'BASE-JSON',
        includeTimestamp: false,
        rowCount: 1,
        sourceFileNames: ['origem.csv'],
      },
    });
    expect(resJson.status).toBe(201);
    expect(resJson.data.base.name).toBe('BASE-JSON.csv');

    const resDl = await callApi(handler, {
      method: 'GET',
      url: `/api/bases/${resJson.data.base.id}/download`,
      token: adminToken,
    });
    expect(resDl.status).toBe(200);
    expect(resDl.buffer.equals(Buffer.from(csvPayload, 'utf-8'))).toBe(true);
  });

  it('permite renomear base e alternar sufixo de data/hora ON/OFF sem duplicar sufixo nem extensão', async () => {
    const csvBuffer = Buffer.from(
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n123;456;Ana;;;;;\r\n',
      'utf-8'
    );

    const resCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: {
        'content-type': 'text/csv',
        'x-base-meta': encodeURIComponent(
          JSON.stringify({
            baseName: 'CAMPANHA-A',
            includeTimestamp: true,
            timestampSuffix: '_20260410-09-15',
            rowCount: 1,
            sourceFileNames: ['a.csv'],
          })
        ),
      },
      bodyBuffer: csvBuffer,
    });
    expect(resCreate.status).toBe(201);
    const baseId = resCreate.data.base.id;

    // 1. Renomear mantendo timestamp ON (preserva sufixo existente e remove .csv/sufixo repetido no input)
    const resRen1 = await callApi(handler, {
      method: 'PUT',
      url: `/api/bases/${baseId}`,
      token: adminToken,
      body: {
        baseName: 'CAMPANHA-B_20260101-00-00.csv',
        includeTimestamp: true,
      },
    });
    expect(resRen1.status).toBe(200);
    expect(resRen1.data.base.baseName).toBe('CAMPANHA-B');
    expect(resRen1.data.base.includeDate).toBe(true);
    expect(resRen1.data.base.includeTime).toBe(true);
    expect(resRen1.data.base.includeTimestamp).toBe(true);
    expect(resRen1.data.base.timestampSuffix).toBe('_20260410-09-15');
    expect(resRen1.data.base.name).toBe('CAMPANHA-B_20260410-09-15.csv');
    expect(resRen1.data.recentBaseNames[0]).toBe('CAMPANHA-B');

    // 1b. Alternar para Somente Data (preserva a parte de data original _20260410)
    const resRenDateOnly = await callApi(handler, {
      method: 'PUT',
      url: `/api/bases/${baseId}`,
      token: adminToken,
      body: {
        baseName: 'CAMPANHA-B_20260410-09-15.csv',
        includeDate: true,
        includeTime: false,
      },
    });
    expect(resRenDateOnly.status).toBe(200);
    expect(resRenDateOnly.data.base.includeDate).toBe(true);
    expect(resRenDateOnly.data.base.includeTime).toBe(false);
    expect(resRenDateOnly.data.base.includeTimestamp).toBe(true);
    expect(resRenDateOnly.data.base.timestampSuffix).toBe('_20260410');
    expect(resRenDateOnly.data.base.name).toBe('CAMPANHA-B_20260410.csv');

    // 1c. Alternar para Somente Hora (preserva a parte de hora ao informar sufixo ou gera hora)
    const resRenTimeOnly = await callApi(handler, {
      method: 'PUT',
      url: `/api/bases/${baseId}`,
      token: adminToken,
      body: {
        baseName: 'CAMPANHA-B_20260410.csv',
        includeDate: false,
        includeTime: true,
        timestampSuffix: '_20260410-09-15',
      },
    });
    expect(resRenTimeOnly.status).toBe(200);
    expect(resRenTimeOnly.data.base.includeDate).toBe(false);
    expect(resRenTimeOnly.data.base.includeTime).toBe(true);
    expect(resRenTimeOnly.data.base.includeTimestamp).toBe(true);
    expect(resRenTimeOnly.data.base.timestampSuffix).toBe('_09-15');
    expect(resRenTimeOnly.data.base.name).toBe('CAMPANHA-B_09-15.csv');

    // 2. Alternar data e hora para OFF
    const resRenOff = await callApi(handler, {
      method: 'PUT',
      url: `/api/bases/${baseId}`,
      token: adminToken,
      body: {
        baseName: 'CAMPANHA-B_09-15.csv',
        includeDate: false,
        includeTime: false,
      },
    });
    expect(resRenOff.status).toBe(200);
    expect(resRenOff.data.base.includeDate).toBe(false);
    expect(resRenOff.data.base.includeTime).toBe(false);
    expect(resRenOff.data.base.includeTimestamp).toBe(false);
    expect(resRenOff.data.base.timestampSuffix).toBeNull();
    expect(resRenOff.data.base.name).toBe('CAMPANHA-B.csv');

    // 3. Alternar timestamp de volta para ON sem timestampSuffix explícito -> gera sufixo fresco
    const resRenOn = await callApi(handler, {
      method: 'PUT',
      url: `/api/bases/${baseId}`,
      token: adminToken,
      body: {
        baseName: 'CAMPANHA-C',
        includeTimestamp: true,
      },
    });
    expect(resRenOn.status).toBe(200);
    expect(resRenOn.data.base.includeDate).toBe(true);
    expect(resRenOn.data.base.includeTime).toBe(true);
    expect(resRenOn.data.base.includeTimestamp).toBe(true);
    expect(resRenOn.data.base.timestampSuffix).toMatch(/^_\d{8}-\d{2}-\d{2}$/);
    expect(resRenOn.data.base.name).toBe(
      `CAMPANHA-C${resRenOn.data.base.timestampSuffix}.csv`
    );

    // 4. ID inexistente -> 404
    const resMissing = await callApi(handler, {
      method: 'PUT',
      url: '/api/bases/nao-existe',
      token: adminToken,
      body: { baseName: 'X', includeTimestamp: false },
    });
    expect(resMissing.status).toBe(404);
  });

  it('suporta criação com apenas Data ou apenas Hora via x-base-meta e JSON, e migra tabela legada de forma idempotente', async () => {
    const csvBuffer = Buffer.from('CPF;BENEFICIO;NOME\r\n1;2;Ana\r\n', 'utf-8');

    // Criação somente com Data via x-base-meta
    const resDateOnly = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: {
        'content-type': 'text/csv',
        'x-base-meta': encodeURIComponent(
          JSON.stringify({
            baseName: 'SO-DATA',
            includeDate: true,
            includeTime: false,
            timestampSuffix: '_20261210',
            rowCount: 1,
            sourceFileNames: ['a.csv'],
          })
        ),
      },
      bodyBuffer: csvBuffer,
    });
    expect(resDateOnly.status).toBe(201);
    expect(resDateOnly.data.base.includeDate).toBe(true);
    expect(resDateOnly.data.base.includeTime).toBe(false);
    expect(resDateOnly.data.base.includeTimestamp).toBe(true);
    expect(resDateOnly.data.base.timestampSuffix).toBe('_20261210');
    expect(resDateOnly.data.base.name).toBe('SO-DATA_20261210.csv');

    // Criação somente com Hora via JSON
    const resTimeOnly = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: { 'content-type': 'application/json' },
      body: {
        csvContent: 'CPF;BENEFICIO;NOME\r\n1;2;Ana\r\n',
        baseName: 'SO-HORA',
        includeDate: false,
        includeTime: true,
        timestampSuffix: '_16-39',
        rowCount: 1,
        sourceFileNames: ['b.csv'],
      },
    });
    expect(resTimeOnly.status).toBe(201);
    expect(resTimeOnly.data.base.includeDate).toBe(false);
    expect(resTimeOnly.data.base.includeTime).toBe(true);
    expect(resTimeOnly.data.base.includeTimestamp).toBe(true);
    expect(resTimeOnly.data.base.timestampSuffix).toBe('_16-39');
    expect(resTimeOnly.data.base.name).toBe('SO-HORA_16-39.csv');

    // Migração idempotente de banco legado sem include_date / include_time
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bases-mig-'));
    const legacyDbPath = path.join(tmpDir, 'legacy.sqlite');
    let migratedDb1: AppDatabase | null = null;
    let migratedDb2: AppDatabase | null = null;
    try {
      const rawDb = new DatabaseSync(legacyDbPath);
      rawDb.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          supervisor_id TEXT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );
        CREATE TABLE generated_bases (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          base_name TEXT NOT NULL,
          include_timestamp INTEGER NOT NULL DEFAULT 0,
          timestamp_suffix TEXT NULL,
          storage_path TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          row_count INTEGER NOT NULL DEFAULT 0,
          source_files_count INTEGER NOT NULL DEFAULT 1,
          source_file_names_json TEXT NOT NULL DEFAULT '[]',
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
        VALUES ('u1', 'legacy_admin', 'Legacy Admin', 'hash', 'admin', 1, '2026-01-01T00:00:00.000Z');
        INSERT INTO generated_bases (
          id, name, base_name, include_timestamp, timestamp_suffix, storage_path,
          size_bytes, row_count, source_files_count, source_file_names_json, user_id, created_at, updated_at
        ) VALUES
          ('b-on', 'LEGADA_20260101-10-00.csv', 'LEGADA', 1, '_20260101-10-00', 'b1.csv', 10, 1, 1, '["a.csv"]', 'u1', '2026-01-01T10:00:00.000Z', '2026-01-01T10:00:00.000Z'),
          ('b-off', 'SEM-TS.csv', 'SEM-TS', 0, NULL, 'b2.csv', 10, 1, 1, '["b.csv"]', 'u1', '2026-01-01T09:00:00.000Z', '2026-01-01T09:00:00.000Z');
      `);
      rawDb.close();

      // Primeira abertura executa migração e faz backfill de include_date/include_time
      migratedDb1 = new AppDatabase(legacyDbPath);
      const onBase1 = migratedDb1.getGeneratedBaseById('b-on')!;
      const offBase1 = migratedDb1.getGeneratedBaseById('b-off')!;
      expect(onBase1.includeDate).toBe(true);
      expect(onBase1.includeTime).toBe(true);
      expect(onBase1.includeTimestamp).toBe(true);
      expect(offBase1.includeDate).toBe(false);
      expect(offBase1.includeTime).toBe(false);
      expect(offBase1.includeTimestamp).toBe(false);
      migratedDb1.db.close();
      migratedDb1 = null;

      // Segunda abertura deve ser idempotente sem falhar
      migratedDb2 = new AppDatabase(legacyDbPath);
      const onBase2 = migratedDb2.getGeneratedBaseById('b-on')!;
      expect(onBase2.includeDate).toBe(true);
      expect(onBase2.includeTime).toBe(true);
      migratedDb2.db.close();
      migratedDb2 = null;
    } finally {
      try {
        migratedDb1?.db.close();
      } catch {}
      try {
        migratedDb2?.db.close();
      } catch {}
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exclui registro no SQLite e remove arquivo físico do disco, retornando 404 em download posterior', async () => {
    const csvBuffer = Buffer.from('CPF;BENEFICIO;NOME\r\n1;2;3\r\n', 'utf-8');
    const resCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: {
        'content-type': 'text/csv',
        'x-base-meta': encodeURIComponent(
          JSON.stringify({
            baseName: 'BASE-EXCLUIR',
            includeTimestamp: false,
            rowCount: 1,
            sourceFileNames: ['arq.csv'],
          })
        ),
      },
      bodyBuffer: csvBuffer,
    });
    const baseId = resCreate.data.base.id;
    const diskPath = path.join(db.uploadsDir, resCreate.data.base.storagePath);
    expect(fs.existsSync(diskPath)).toBe(true);

    const resDel = await callApi(handler, {
      method: 'DELETE',
      url: `/api/bases/${baseId}`,
      token: adminToken,
    });
    expect(resDel.status).toBe(200);
    expect(resDel.data.ok).toBe(true);
    expect(fs.existsSync(diskPath)).toBe(false);
    expect(db.getGeneratedBaseById(baseId)).toBeNull();

    const resDlAfter = await callApi(handler, {
      method: 'GET',
      url: `/api/bases/${baseId}/download`,
      token: adminToken,
    });
    expect(resDlAfter.status).toBe(404);

    const resDelAgain = await callApi(handler, {
      method: 'DELETE',
      url: `/api/bases/${baseId}`,
      token: adminToken,
    });
    expect(resDelAgain.status).toBe(404);
  });

  it('mantém MRU dos últimos 5 nomes por usuário, move reutilização case-insensitive ao topo e isola entre usuários', async () => {
    const nomes = ['BASE-1', 'BASE-2', 'BASE-3', 'BASE-4', 'BASE-5', 'BASE-6'];
    let lastRecent: string[] = [];

    for (const nome of nomes) {
      const res = await callApi(handler, {
        method: 'PUT',
        url: '/api/bases/recent-names',
        token: adminToken,
        body: { baseName: nome },
      });
      expect(res.status).toBe(200);
      lastRecent = res.data.recentBaseNames;
    }

    // Inserir 6 nomes mantém apenas os 5 mais recentes (BASE-1 foi descartado)
    expect(lastRecent).toEqual(['BASE-6', 'BASE-5', 'BASE-4', 'BASE-3', 'BASE-2']);

    // Reutilizar nome antigo com caixa diferente ('base-3') move para o índice 0 sem duplicar
    const resReuse = await callApi(handler, {
      method: 'PUT',
      url: '/api/bases/recent-names',
      token: adminToken,
      body: { baseName: 'base-3' },
    });
    expect(resReuse.status).toBe(200);
    expect(resReuse.data.recentBaseNames).toEqual([
      'base-3',
      'BASE-6',
      'BASE-5',
      'BASE-4',
      'BASE-2',
    ]);

    // Segundo Admin possui lista MRU independente
    const resSecondList = await callApi(handler, {
      method: 'GET',
      url: '/api/bases',
      token: secondAdminToken,
    });
    expect(resSecondList.status).toBe(200);
    expect(resSecondList.data.recentBaseNames).toEqual([]);

    const resSecondPut = await callApi(handler, {
      method: 'PUT',
      url: '/api/bases/recent-names',
      token: secondAdminToken,
      body: { baseName: 'MINHA-BASE-ADMIN2' },
    });
    expect(resSecondPut.status).toBe(200);
    expect(resSecondPut.data.recentBaseNames).toEqual(['MINHA-BASE-ADMIN2']);

    // Lista do primeiro Admin permanece intacta
    const resFirstList = await callApi(handler, {
      method: 'GET',
      url: '/api/bases',
      token: adminToken,
    });
    expect(resFirstList.data.recentBaseNames).toEqual([
      'base-3',
      'BASE-6',
      'BASE-5',
      'BASE-4',
      'BASE-2',
    ]);
  });

  it('migra tabela legada generated_bases com date_stamp NOT NULL e source_files_json preservando registros e permitindo novos POST/PUT', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bases-legacy-v1-'));
    const legacyDbPath = path.join(tmpDir, 'legacy-v1.sqlite');
    let migratedDb1: AppDatabase | null = null;
    let migratedDb2: AppDatabase | null = null;

    try {
      const rawDb = new DatabaseSync(legacyDbPath);
      rawDb.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL,
          supervisor_id TEXT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );
        CREATE TABLE generated_bases (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          date_stamp TEXT NOT NULL,
          storage_path TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          row_count INTEGER NOT NULL DEFAULT 0,
          source_files_json TEXT NOT NULL DEFAULT '[]',
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          include_date INTEGER NOT NULL DEFAULT 0,
          include_time INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
        VALUES ('u-leg', 'admin_legado', 'Admin Legado', 'hash', 'admin', 1, '2026-11-01T00:00:00.000Z');
        INSERT INTO generated_bases (
          id, name, date_stamp, storage_path, size_bytes, row_count, source_files_json, user_id, created_at, include_date, include_time
        ) VALUES (
          'leg-1', 'BASE-DIGITAL_20261127.csv', '20261127', 'base_leg-1.csv', 23308, 426,
          '["esteira (1).csv","esteira (2).csv"]', 'u-leg', '2026-11-27T19:51:37.090Z', 0, 0
        );
      `);
      rawDb.close();

      migratedDb1 = new AppDatabase(legacyDbPath);
      const cols = (
        migratedDb1.db.prepare(`PRAGMA table_info(generated_bases)`).all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(cols).toContain('base_name');
      expect(cols).toContain('include_date');
      expect(cols).toContain('include_time');
      expect(cols).toContain('include_timestamp');
      expect(cols).toContain('timestamp_suffix');
      expect(cols).toContain('source_files_count');
      expect(cols).toContain('source_file_names_json');
      expect(cols).toContain('updated_at');
      expect(cols).not.toContain('date_stamp');
      expect(cols).not.toContain('source_files_json');

      const preserved = migratedDb1.getGeneratedBaseById('leg-1')!;
      expect(preserved).toBeTruthy();
      expect(preserved.name).toBe('BASE-DIGITAL_20261127.csv');
      expect(preserved.baseName).toBe('BASE-DIGITAL');
      expect(preserved.includeDate).toBe(true);
      expect(preserved.includeTime).toBe(false);
      expect(preserved.includeTimestamp).toBe(true);
      expect(preserved.timestampSuffix).toBe('_20261127');
      expect(preserved.sourceFilesCount).toBe(2);
      expect(preserved.sourceFileNames).toEqual(['esteira (1).csv', 'esteira (2).csv']);
      expect(preserved.rowCount).toBe(426);

      // Operações via API (POST / PUT / GET) devem funcionar sem erro de date_stamp ou base_name
      const migratedHandler = createApiHandler(migratedDb1);
      const legAdmin = migratedDb1.getUserById('u-leg')!;
      const legToken = signAuthToken(legAdmin);

      const resPost = await callApi(migratedHandler, {
        method: 'POST',
        url: '/api/bases',
        token: legToken,
        body: {
          csvContent: 'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n1;2;3;;;;;\r\n',
          baseName: 'NOVA-POS-MIG',
          includeDate: true,
          includeTime: true,
          timestampSuffix: '_20261210-17-05',
          rowCount: 1,
          sourceFileNames: ['esteira (3).csv'],
        },
      });
      expect(resPost.status).toBe(201);
      expect(resPost.data.base.name).toBe('NOVA-POS-MIG_20261210-17-05.csv');

      const resPut = await callApi(migratedHandler, {
        method: 'PUT',
        url: '/api/bases/leg-1',
        token: legToken,
        body: {
          baseName: 'BASE-RENOMEADA',
          includeDate: true,
          includeTime: false,
        },
      });
      expect(resPut.status).toBe(200);
      expect(resPut.data.base.name).toBe('BASE-RENOMEADA_20261127.csv');

      const resGet = await callApi(migratedHandler, {
        method: 'GET',
        url: '/api/bases',
        token: legToken,
      });
      expect(resGet.status).toBe(200);
      expect(resGet.data.bases.length).toBe(2);

      migratedDb1.db.close();
      migratedDb1 = null;

      // Segunda abertura é idempotente
      migratedDb2 = new AppDatabase(legacyDbPath);
      expect(migratedDb2.listGeneratedBases().length).toBe(2);
      migratedDb2.db.close();
      migratedDb2 = null;
    } finally {
      try {
        migratedDb1?.db.close();
      } catch {}
      try {
        migratedDb2?.db.close();
      } catch {}
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
