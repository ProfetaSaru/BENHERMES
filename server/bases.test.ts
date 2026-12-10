import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AppDatabase } from './db';
import { createApiHandler } from './apiRouter';
import { signAuthToken } from './auth';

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
): Promise<{ status: number; data: any; rawBuffer: Buffer; headers: Record<string, string> }> {
  return new Promise((resolve) => {
    const customHeaders = options.headers || {};
    const listeners: Record<string, Function[]> = {};

    const req: any = {
      method: options.method,
      url: options.url,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...customHeaders,
      },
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
        if (evt === 'data' && options.bodyBuffer) {
          queueMicrotask(() => {
            fn(options.bodyBuffer);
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
    const resListeners: Record<string, Function[]> = {};

    const res: any = {
      statusCode: 200,
      setHeader(k: string, v: string) {
        resHeaders[k.toLowerCase()] = v;
      },
      on(evt: string, fn: Function) {
        resListeners[evt] = resListeners[evt] || [];
        resListeners[evt].push(fn);
        return res;
      },
      once(evt: string, fn: Function) {
        return res.on(evt, fn);
      },
      emit(evt: string, ...args: any[]) {
        for (const fn of resListeners[evt] || []) {
          fn(...args);
        }
        return true;
      },
      write(chunk: Buffer | string) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return true;
      },
      end(payload?: any) {
        if (payload !== undefined && payload !== null) {
          chunks.push(Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload)));
        }
        const rawBuffer = Buffer.concat(chunks);
        let parsed: any = null;
        if (rawBuffer.length > 0) {
          const text = rawBuffer.toString('utf8');
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = text;
          }
        }
        resolve({
          status: this.statusCode,
          data: parsed,
          rawBuffer,
          headers: resHeaders,
        });
      },
    };

    void handler(req, res);
  });
}

describe('API /api/bases: RBAC estrito (Admin-only), Persistência, Múltiplas Gerações e Download Byte-Exato', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  let adminToken: string;
  let gerenteToken: string;
  let supervisorToken: string;
  let operadorToken: string;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false });

    const admin = db.authenticateUser('admin', process.env.ADMIN_PASSWORD || 'admin123')!;
    adminToken = signAuthToken({ id: admin.id, username: admin.username, role: 'admin' });

    const gerente = db.createUser({
      username: 'gerente_teste',
      displayName: 'Gerente Teste',
      password: '123',
      role: 'gerente',
    });
    gerenteToken = signAuthToken({ id: gerente.id, username: gerente.username, role: 'gerente' });

    const sup = db.createUser({
      username: 'sup_teste',
      displayName: 'Supervisor Teste',
      password: '123',
      role: 'supervisor',
    });
    supervisorToken = signAuthToken({ id: sup.id, username: sup.username, role: 'supervisor' });

    const op = db.createUser({
      username: 'op_teste',
      displayName: 'Operador Teste',
      password: '123',
      role: 'operador',
      supervisorId: sup.id,
    });
    operadorToken = signAuthToken({ id: op.id, username: op.username, role: 'operador' });
  });

  it('restringe /api/bases exclusivamente para Admin (401 sem sessão e 403 para gerente, supervisor e operador)', async () => {
    const resUnauth = await callApi(handler, { method: 'GET', url: '/api/bases' });
    expect(resUnauth.status).toBe(401);

    for (const token of [operadorToken, supervisorToken, gerenteToken]) {
      const resList = await callApi(handler, { method: 'GET', url: '/api/bases', token });
      expect(resList.status).toBe(403);

      const resCreate = await callApi(handler, {
        method: 'POST',
        url: '/api/bases',
        token,
        body: {
          name: 'BASE-DIGITAL_20261127.csv',
          dateStamp: '20261127',
          rowCount: 1,
          sourceFiles: ['lote.csv'],
          content: 'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n',
        },
      });
      expect(resCreate.status).toBe(403);

      const resDown = await callApi(handler, {
        method: 'GET',
        url: '/api/bases/id-qualquer/download',
        token,
      });
      expect(resDown.status).toBe(403);

      const resDel = await callApi(handler, {
        method: 'DELETE',
        url: '/api/bases/id-qualquer',
        token,
      });
      expect(resDel.status).toBe(403);
    }

    const resAdmin = await callApi(handler, { method: 'GET', url: '/api/bases', token: adminToken });
    expect(resAdmin.status).toBe(200);
    expect(resAdmin.data.bases).toEqual([]);
  });

  it('suporta upload binário via stream e payload JSON, preserva bytes exatos no download e permite múltiplas bases no mesmo dia', async () => {
    const csvContent1 =
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n' +
      '16392065822;1497351542;ELZA MONTE PORFIRIO;;;;;\r\n';
    const csvBuffer1 = Buffer.from(csvContent1, 'utf8');

    // 1. Upload binário via stream (como faz o frontend)
    const resStream = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'x-base-meta': encodeURIComponent(
          JSON.stringify({
            name: 'BASE-DIGITAL_20261127.csv',
            dateStamp: '20261127',
            rowCount: 1,
            sourceFiles: ['lote_a.csv'],
          })
        ),
      },
      bodyBuffer: csvBuffer1,
    });

    expect(resStream.status).toBe(201);
    expect(resStream.data.base.name).toBe('BASE-DIGITAL_20261127.csv');
    expect(resStream.data.base.rowCount).toBe(1);
    expect(resStream.data.base.sizeBytes).toBe(csvBuffer1.length);
    expect(resStream.data.base.sourceFiles).toEqual(['lote_a.csv']);
    expect(resStream.data.base.authorName).toBe('Administrador');

    const base1Id = resStream.data.base.id;
    const diskPath1 = path.join(db.uploadsDir, `base_${base1Id}.csv`);
    expect(fs.existsSync(diskPath1)).toBe(true);

    // 2. Segunda geração no MESMO dia via JSON (não sobrescreve a primeira)
    const csvContent2 =
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n' +
      '39698874453;1539448565;CARLOS JOSE DO NASCIMENTO;;;;;\r\n' +
      '85541630100;1631319717;LINDALVA MORAIS DE CASTRO;;;;;\r\n';

    const resJson = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      body: {
        name: 'BASE-DIGITAL_20261127.csv',
        dateStamp: '20261127',
        rowCount: 2,
        sourceFiles: ['lote_b.csv', 'lote_c.csv'],
        content: csvContent2,
      },
    });

    expect(resJson.status).toBe(201);
    const base2Id = resJson.data.base.id;
    expect(base2Id).not.toBe(base1Id);

    // 3. Listagem mostra ambas em ordem mais recente primeiro
    const resList = await callApi(handler, {
      method: 'GET',
      url: '/api/bases',
      token: adminToken,
    });
    expect(resList.status).toBe(200);
    expect(resList.data.bases).toHaveLength(2);
    expect(resList.data.bases[0].id).toBe(base2Id);
    expect(resList.data.bases[1].id).toBe(base1Id);

    // 4. Download byte-exato da base 1 (sem BOM, CRLF intacto)
    const resDown = await callApi(handler, {
      method: 'GET',
      url: `/api/bases/${base1Id}/download`,
      token: adminToken,
    });
    expect(resDown.status).toBe(200);
    expect(resDown.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(resDown.headers['content-disposition']).toBe(
      'attachment; filename="BASE-DIGITAL_20261127.csv"'
    );
    expect(resDown.rawBuffer[0]).toBe(0x43); // 'C', sem BOM
    expect(resDown.rawBuffer.equals(csvBuffer1)).toBe(true);
  });

  it('exclui registro no SQLite e arquivo físico no disco via DELETE /api/bases/:id', async () => {
    const csvContent =
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n' +
      '16392065822;1497351542;ELZA MONTE PORFIRIO;;;;;\r\n';

    const resCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/bases',
      token: adminToken,
      body: {
        name: 'BASE-DIGITAL_20261127.csv',
        dateStamp: '20261127',
        rowCount: 1,
        sourceFiles: ['lote.csv'],
        content: csvContent,
      },
    });
    const baseId = resCreate.data.base.id;
    const diskPath = path.join(db.uploadsDir, `base_${baseId}.csv`);
    expect(fs.existsSync(diskPath)).toBe(true);

    const resDelete = await callApi(handler, {
      method: 'DELETE',
      url: `/api/bases/${baseId}`,
      token: adminToken,
    });
    expect(resDelete.status).toBe(200);
    expect(resDelete.data.ok).toBe(true);
    expect(fs.existsSync(diskPath)).toBe(false);
    expect(db.getGeneratedBaseById(baseId)).toBeNull();

    const resDeleteMissing = await callApi(handler, {
      method: 'DELETE',
      url: `/api/bases/${baseId}`,
      token: adminToken,
    });
    expect(resDeleteMissing.status).toBe(404);
  });
});
