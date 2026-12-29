import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { AppDatabase, MAX_SHARED_ITEM_NOTE_LENGTH } from './db';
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

    const chunks: Buffer[] = [];
    const resHeaders: Record<string, string> = {};
    const res: any = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });
    res.statusCode = 200;
    res.setHeader = (k: string, v: string) => {
      resHeaders[k.toLowerCase()] = v;
    };
    res.on('finish', () => {
      const rawBuffer = Buffer.concat(chunks);
      let parsed: any = null;
      if (rawBuffer.length > 0) {
        const text = rawBuffer.toString('utf-8');
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      resolve({
        status: res.statusCode,
        data: parsed,
        rawBuffer,
        headers: resHeaders,
      });
    });

    void handler(req, res);
  });
}

describe('Módulo de Compartilhamento de Arquivos: Pastas Dinâmicas, RBAC, Uploads e Cascata', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  let adminToken: string;
  let gerenteToken: string;
  let supervisorAToken: string;
  let supervisorBToken: string;
  let operadorToken: string;

  let supervisorAId: string;
  let supervisorBId: string;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false });

    // 1. Admin
    const admin = db.authenticateUser('admin', process.env.ADMIN_PASSWORD || 'admin123')!;
    adminToken = signAuthToken({ id: admin.id, username: admin.username, role: 'admin' });

    // 2. Gerente
    const gerente = db.createUser({
      username: 'gerente_lucas',
      displayName: 'Lucas Gerente',
      password: '123',
      role: 'gerente',
    });
    gerenteToken = signAuthToken({ id: gerente.id, username: gerente.username, role: 'gerente' });

    // 3. Supervisor A e B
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
    supervisorBId = supB.id;
    supervisorBToken = signAuthToken({ id: supB.id, username: supB.username, role: 'supervisor' });

    // 4. Operador
    const op = db.createUser({
      username: 'op_carlos',
      displayName: 'Carlos Operador',
      password: '123',
      role: 'operador',
      supervisorId: supervisorAId,
    });
    operadorToken = signAuthToken({ id: op.id, username: op.username, role: 'operador' });
  });

  it('restringe acesso a Operadores (403) e permite acesso para Admin, Gerente e Supervisores', async () => {
    // Operador tenta listar
    const resOp = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: operadorToken,
    });
    expect(resOp.status).toBe(403);
    expect(resOp.data?.erro).toContain('Acesso restrito');

    // Supervisor tenta listar
    const resSup = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: supervisorAToken,
    });
    expect(resSup.status).toBe(200);
    expect(resSup.data.folders).toHaveLength(1);
    expect(resSup.data.folders[0].name).toBe('Crachás');
    expect(resSup.data.folders[0].isSystem).toBe(true);
    expect(resSup.data.folders[0].systemKey).toBe('crachas');
    expect(resSup.data.folders[0].canEdit).toBe(false);
    expect(resSup.data.files).toEqual([]);

    // Gerente tenta listar
    const resGer = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: gerenteToken,
    });
    expect(resGer.status).toBe(200);

    // Admin tenta listar
    const resAdm = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: adminToken,
    });
    expect(resAdm.status).toBe(200);
  });

  it('permite criar pastas e subpastas e montar breadcrumbs corretamente', async () => {
    // 1. Criar pasta raiz "Procedimentos" pelo Supervisor A
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Procedimentos' },
    });
    expect(resPasta.status).toBe(201);
    const pastaId = resPasta.data.folder.id;
    expect(resPasta.data.folder.name).toBe('Procedimentos');

    // 2. Criar subpasta "Atendimento 2026" dentro de "Procedimentos"
    const resSub = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Atendimento 2026', parentId: pastaId },
    });
    expect(resSub.status).toBe(201);
    const subpastaId = resSub.data.folder.id;

    // 3. Listar conteúdo de "Procedimentos"
    const resList = await callApi(handler, {
      method: 'GET',
      url: `/api/files/items?folderId=${pastaId}`,
      token: supervisorBToken,
    });
    expect(resList.status).toBe(200);
    expect(resList.data.currentFolder?.id).toBe(pastaId);
    expect(resList.data.breadcrumbs).toHaveLength(2);
    expect(resList.data.breadcrumbs[0].name).toBe('Início');
    expect(resList.data.breadcrumbs[1].name).toBe('Procedimentos');
    expect(resList.data.folders).toHaveLength(1);
    expect(resList.data.folders[0].id).toBe(subpastaId);
  });

  it('impede que terceiros excluam ou renomeiem pastas alheias, mas autoriza o autor e o Admin', async () => {
    // 1. Supervisor A cria pasta "Manual de Conduta"
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Manual de Conduta' },
    });
    const folderId = resPasta.data.folder.id;

    // 2. Supervisor B tenta renomear -> 403
    const resRenB = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}`,
      token: supervisorBToken,
      body: { name: 'Nome Invasor' },
    });
    expect(resRenB.status).toBe(403);
    expect(resRenB.data?.erro).toContain('não tem permissão');

    // 3. Supervisor B tenta excluir -> 403
    const resDelB = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/folders/${folderId}`,
      token: supervisorBToken,
    });
    expect(resDelB.status).toBe(403);

    // 4. Supervisor A (autor) renomeia com sucesso -> 200
    const resRenA = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}`,
      token: supervisorAToken,
      body: { name: 'Manual de Conduta 2026' },
    });
    expect(resRenA.status).toBe(200);
    expect(resRenA.data.folder.name).toBe('Manual de Conduta 2026');

    // 5. Admin pode excluir a pasta criada por Supervisor A -> 200
    const resDelAdmin = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/folders/${folderId}`,
      token: adminToken,
    });
    expect(resDelAdmin.status).toBe(200);

    // 6. Verificar que a pasta não existe mais (mantendo apenas a pasta exclusiva Crachás)
    const resCheck = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: adminToken,
    });
    expect(resCheck.data.folders).toHaveLength(1);
    expect(resCheck.data.folders[0].systemKey).toBe('crachas');
  });

  it('bloqueia upload de extensões proibidas (.exe, .bat, etc.)', async () => {
    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('instalador_malicioso.exe'),
        'content-type': 'application/x-msdownload',
      },
    });
    expect(resUpload.status).toBe(400);
    expect(resUpload.data?.erro).toContain('não são permitidos');
  });

  it('permite upload de arquivos sem restrição de 50 MB via streaming contínuo', async () => {
    const chunk = Buffer.from('conteudo de arquivo valido em streaming');
    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('video_procedimento.mp4'),
        'content-type': 'video/mp4',
      },
      bodyBuffer: chunk,
    });

    expect(resUpload.status).toBe(201);
    expect(resUpload.data.file.name).toBe('video_procedimento.mp4');
    expect(resUpload.data.file.sizeBytes).toBe(chunk.length);

    // Confirma que o arquivo existe em disco
    const savedPath = path.join(db.uploadsDir, resUpload.data.file.storagePath);
    expect(fs.existsSync(savedPath)).toBe(true);
  });

  it('calcula estatísticas de exclusão e realiza exclusão em cascata removendo arquivos físicos do disco', async () => {
    // 1. Criar pasta pai
    const resPai = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Arquivos do Setor' },
    });
    const idPai = resPai.data.folder.id;

    // 2. Criar subpasta
    const resFilho = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Subpasta 1', parentId: idPai },
    });
    const idFilho = resFilho.data.folder.id;

    // 3. Criar arquivos na subpasta simulando gravação em disco
    const dummyPath = path.join(db.uploadsDir, 'teste_arquivo_1.txt');
    fs.writeFileSync(dummyPath, 'conteudo de teste para exclusao');
    expect(fs.existsSync(dummyPath)).toBe(true);

    const file = db.createSharedFile(
      { id: supervisorAId, username: 'sup_a', displayName: 'Marcos', role: 'supervisor' } as any,
      {
        folderId: idFilho,
        name: 'Relatorio.txt',
        originalName: 'Relatorio.txt',
        storagePath: 'teste_arquivo_1.txt',
        mimeType: 'text/plain',
        sizeBytes: 31,
      }
    );
    expect(file.id).toBeDefined();

    // 4. Checar estatísticas da pasta pai: 1 subpasta, 1 arquivo, 31 bytes
    const resStats = await callApi(handler, {
      method: 'GET',
      url: `/api/files/folders/${idPai}/stats`,
      token: supervisorAToken,
    });
    expect(resStats.status).toBe(200);
    expect(resStats.data.stats.folderCount).toBe(1);
    expect(resStats.data.stats.fileCount).toBe(1);
    expect(resStats.data.stats.totalBytes).toBe(31);

    // 5. Excluir pasta pai
    const resDel = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/folders/${idPai}`,
      token: supervisorAToken,
    });
    expect(resDel.status).toBe(200);

    // 6. Verificar que o arquivo físico em disco foi removido
    expect(fs.existsSync(dummyPath)).toBe(false);

    // 7. Verificar que as pastas e o arquivo no banco foram removidos
    const checkFile = db.getSharedFileById(file.id);
    expect(checkFile).toBeNull();
  });

  it('executa migração aditiva idempotente em banco SQLite legado sem colunas note', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-files-migration-'));
    const legacyDbPath = path.join(tempDir, 'legacy.db');
    let migratedDb: AppDatabase | null = null;

    try {
      const legacy = new DatabaseSync(legacyDbPath);
      try {
        legacy.exec(`
          CREATE TABLE users (
            id TEXT PRIMARY KEY,
            username TEXT UNIQUE NOT NULL COLLATE NOCASE,
            display_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL,
            supervisor_id TEXT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
          );
          CREATE TABLE drafts (
            user_id TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE shared_folders (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            parent_id TEXT NULL,
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE shared_files (
            id TEXT PRIMARY KEY,
            folder_id TEXT NULL,
            name TEXT NOT NULL,
            original_name TEXT NOT NULL,
            storage_path TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
        `);

        const now = new Date().toISOString();
        legacy
          .prepare(
            `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, 1, ?)`
          )
          .run('u-legacy', 'sup_legacy', 'Supervisor Legado', 'hash', 'supervisor', now);

        legacy
          .prepare(
            `INSERT INTO shared_folders (id, name, parent_id, user_id, created_at, updated_at)
             VALUES (?, ?, NULL, ?, ?, ?)`
          )
          .run('folder-legacy', 'Pasta Antiga', 'u-legacy', now, now);

        legacy
          .prepare(
            `INSERT INTO shared_files (id, folder_id, name, original_name, storage_path, mime_type, size_bytes, user_id, created_at, updated_at)
             VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run('file-legacy', 'Doc Antigo.pdf', 'Doc Antigo.pdf', 'doc.pdf', 'application/pdf', 100, 'u-legacy', now, now);
      } finally {
        legacy.close();
      }

      migratedDb = new AppDatabase(legacyDbPath);
      const folderCols = migratedDb.db.prepare(`PRAGMA table_info(shared_folders)`).all() as Array<{ name: string }>;
      const fileCols = migratedDb.db.prepare(`PRAGMA table_info(shared_files)`).all() as Array<{ name: string }>;
      expect(folderCols.some((c) => c.name === 'note')).toBe(true);
      expect(fileCols.some((c) => c.name === 'note')).toBe(true);

      const legacyUser = migratedDb.getUserById('u-legacy')!;
      const listed = migratedDb.listSharedItems(legacyUser);
      expect(listed.folders[0].note).toBeNull();
      expect(listed.files[0].note).toBeNull();

      const updatedFolder = migratedDb.updateSharedFolderNote(legacyUser, 'folder-legacy', '  Nota migrada  ');
      const updatedFile = migratedDb.updateSharedFileNote(legacyUser, 'file-legacy', 'Nota do arquivo migrado');
      expect(updatedFolder.note).toBe('Nota migrada');
      expect(updatedFile.note).toBe('Nota do arquivo migrado');
    } finally {
      try {
        migratedDb?.db?.close();
      } catch {}
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('permite criar pasta com nota opcional e retornar em GET /api/files/items', async () => {
    const resCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Manuais', note: '  Documentação oficial do turno  ' },
    });
    expect(resCreate.status).toBe(201);
    expect(resCreate.data.folder.note).toBe('Documentação oficial do turno');

    const resCreateEmpty = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Sem Nota', note: '   ' },
    });
    expect(resCreateEmpty.status).toBe(201);
    expect(resCreateEmpty.data.folder.note).toBeNull();

    const resInvalid = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Inválida', note: 'x'.repeat(MAX_SHARED_ITEM_NOTE_LENGTH + 1) },
    });
    expect(resInvalid.status).toBe(400);

    const resList = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items',
      token: supervisorBToken,
    });
    expect(resList.status).toBe(200);
    const manuais = resList.data.folders.find((f: any) => f.name === 'Manuais');
    const semNota = resList.data.folders.find((f: any) => f.name === 'Sem Nota');
    expect(manuais.note).toBe('Documentação oficial do turno');
    expect(semNota.note).toBeNull();
  });

  it('permite adicionar, editar e limpar notas em pastas e arquivos', async () => {
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Escalas' },
    });
    const folderId = resPasta.data.folder.id;

    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('escala.pdf'),
        'content-type': 'application/pdf',
      },
      bodyBuffer: Buffer.from('pdf-content'),
    });
    const fileId = resUpload.data.file.id;
    expect(resUpload.data.file.note).toBeNull();

    // Adicionar nota na pasta
    const resAddFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: '  Escala mensal atualizada  ' },
    });
    expect(resAddFolder.status).toBe(200);
    expect(resAddFolder.data.folder.note).toBe('Escala mensal atualizada');

    // Editar nota do arquivo
    const resAddFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: 'Versão preliminar' },
    });
    expect(resAddFile.status).toBe(200);
    expect(resAddFile.data.file.note).toBe('Versão preliminar');

    const resEditFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: 'Versão aprovada pela gerência' },
    });
    expect(resEditFile.status).toBe(200);
    expect(resEditFile.data.file.note).toBe('Versão aprovada pela gerência');

    // Limpar com "", "   " e null
    const resClearEmpty = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: '' },
    });
    expect(resClearEmpty.status).toBe(200);
    expect(resClearEmpty.data.folder.note).toBeNull();

    await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: 'Temporária' },
    });

    const resClearSpaces = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: '   ' },
    });
    expect(resClearSpaces.status).toBe(200);
    expect(resClearSpaces.data.folder.note).toBeNull();

    const resClearNull = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: null },
    });
    expect(resClearNull.status).toBe(200);
    expect(resClearNull.data.file.note).toBeNull();
  });

  it('preserva a nota ao renomear pasta ou arquivo', async () => {
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Pasta Original', note: 'Nota importante da pasta' },
    });
    const folderId = resPasta.data.folder.id;

    const resRenFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}`,
      token: supervisorAToken,
      body: { name: 'Pasta Renomeada' },
    });
    expect(resRenFolder.status).toBe(200);
    expect(resRenFolder.data.folder.name).toBe('Pasta Renomeada');
    expect(resRenFolder.data.folder.note).toBe('Nota importante da pasta');

    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('planilha.xlsx'),
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      bodyBuffer: Buffer.from('xlsx-content'),
    });
    const fileId = resUpload.data.file.id;

    await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: 'Nota importante do arquivo' },
    });

    const resRenFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}`,
      token: supervisorAToken,
      body: { name: 'planilha_v2.xlsx' },
    });
    expect(resRenFile.status).toBe(200);
    expect(resRenFile.data.file.name).toBe('planilha_v2.xlsx');
    expect(resRenFile.data.file.note).toBe('Nota importante do arquivo');
  });

  it('busca itens pelo conteúdo da nota de forma case-insensitive em pastas e arquivos', async () => {
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Operacional', note: 'Checklist de Auditoria Trimestral' },
    });
    const folderId = resPasta.data.folder.id;

    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('guia.txt'),
        'x-folder-id': folderId,
        'content-type': 'text/plain',
      },
      bodyBuffer: Buffer.from('conteudo'),
    });
    const fileId = resUpload.data.file.id;

    await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: 'Protocolo de AUDITORIA Interna' },
    });

    const resSearch = await callApi(handler, {
      method: 'GET',
      url: '/api/files/items?search=auditoria',
      token: supervisorBToken,
    });
    expect(resSearch.status).toBe(200);
    expect(resSearch.data.folders).toHaveLength(1);
    expect(resSearch.data.folders[0].id).toBe(folderId);
    expect(resSearch.data.files).toHaveLength(1);
    expect(resSearch.data.files[0].id).toBe(fileId);
  });

  it('aplica RBAC corretamente para edição de notas em pastas e arquivos', async () => {
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Pasta Sup A' },
    });
    const folderId = resPasta.data.folder.id;

    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('doc_sup_a.txt'),
        'content-type': 'text/plain',
      },
      bodyBuffer: Buffer.from('dados'),
    });
    const fileId = resUpload.data.file.id;

    // Outro supervisor -> 403
    const resSupBFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorBToken,
      body: { note: 'Invasão' },
    });
    expect(resSupBFolder.status).toBe(403);

    const resSupBFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorBToken,
      body: { note: 'Invasão' },
    });
    expect(resSupBFile.status).toBe(403);

    // Gerente não autor -> 403
    const resGerFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: gerenteToken,
      body: { note: 'Tentativa gerente' },
    });
    expect(resGerFolder.status).toBe(403);

    const resGerFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: gerenteToken,
      body: { note: 'Tentativa gerente' },
    });
    expect(resGerFile.status).toBe(403);

    // Operador -> 403 em todas as rotas /api/files/*
    const resOpFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: operadorToken,
      body: { note: 'Tentativa operador' },
    });
    expect(resOpFolder.status).toBe(403);

    const resOpFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: operadorToken,
      body: { note: 'Tentativa operador' },
    });
    expect(resOpFile.status).toBe(403);

    // Autor -> 200
    const resAuthorFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: 'Nota do autor' },
    });
    expect(resAuthorFolder.status).toBe(200);
    expect(resAuthorFolder.data.folder.note).toBe('Nota do autor');

    const resAuthorFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: 'Nota arquivo autor' },
    });
    expect(resAuthorFile.status).toBe(200);
    expect(resAuthorFile.data.file.note).toBe('Nota arquivo autor');

    // Admin -> 200
    const resAdminFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: adminToken,
      body: { note: 'Editado pelo admin' },
    });
    expect(resAdminFolder.status).toBe(200);
    expect(resAdminFolder.data.folder.note).toBe('Editado pelo admin');

    const resAdminFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: adminToken,
      body: { note: 'Arquivo editado pelo admin' },
    });
    expect(resAdminFile.status).toBe(200);
    expect(resAdminFile.data.file.note).toBe('Arquivo editado pelo admin');
  });

  it('valida tamanho/tipo da nota (400) e retorna 404 para IDs inexistentes', async () => {
    const resPasta = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorAToken,
      body: { name: 'Validação' },
    });
    const folderId = resPasta.data.folder.id;

    const resUpload = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorAToken,
      headers: {
        'x-file-name': encodeURIComponent('validacao.txt'),
        'content-type': 'text/plain',
      },
      bodyBuffer: Buffer.from('ok'),
    });
    const fileId = resUpload.data.file.id;

    // 500 caracteres exatos -> 200
    const maxNote = 'a'.repeat(500);
    const resMaxOk = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: `  ${maxNote}  ` },
    });
    expect(resMaxOk.status).toBe(200);
    expect(resMaxOk.data.folder.note).toHaveLength(500);

    // 501 caracteres -> 400
    const resTooLongFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: 'a'.repeat(501) },
    });
    expect(resTooLongFolder.status).toBe(400);
    expect(resTooLongFolder.data?.erro).toContain('500');

    const resTooLongFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: 'b'.repeat(501) },
    });
    expect(resTooLongFile.status).toBe(400);
    expect(resTooLongFile.data?.erro).toContain('500');

    // Tipo não-string -> 400
    const resNonStringFolder = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/folders/${folderId}/note`,
      token: supervisorAToken,
      body: { note: 12345 },
    });
    expect(resNonStringFolder.status).toBe(400);

    const resNonStringFile = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${fileId}/note`,
      token: supervisorAToken,
      body: { note: { texto: 'invalido' } },
    });
    expect(resNonStringFile.status).toBe(400);

    // IDs inexistentes -> 404
    const resNotFoundFolder = await callApi(handler, {
      method: 'PUT',
      url: '/api/files/folders/nao-existe/note',
      token: adminToken,
      body: { note: 'Teste' },
    });
    expect(resNotFoundFolder.status).toBe(404);

    const resNotFoundFile = await callApi(handler, {
      method: 'PUT',
      url: '/api/files/nao-existe/note',
      token: adminToken,
      body: { note: 'Teste' },
    });
    expect(resNotFoundFile.status).toBe(404);
  });

  describe('Pasta Exclusiva "Crachás" e Endpoint POST /api/crachas/save', () => {
    const VALID_PNG_BYTES = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;

    it('cria automaticamente a pasta "Crachás" na raiz e a ordena em primeiro lugar', async () => {
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: 'AAA Pasta' },
      });

      const resList = await callApi(handler, {
        method: 'GET',
        url: '/api/files/items',
        token: adminToken,
      });

      expect(resList.status).toBe(200);
      expect(resList.data.folders).toHaveLength(2);
      expect(resList.data.folders[0].name).toBe('Crachás');
      expect(resList.data.folders[0].isSystem).toBe(true);
      expect(resList.data.folders[0].systemKey).toBe('crachas');
      expect(resList.data.folders[0].canEdit).toBe(false);
      expect(resList.data.folders[1].name).toBe('AAA Pasta');
      expect(resList.data.folders[1].isSystem).toBe(false);
      expect(resList.data.folders[1].canEdit).toBe(true);
    });

    it('promove pasta raiz legada "crachas" para pasta de sistema sem duplicar', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-crachas-legacy-'));
      const legacyDbPath = path.join(tempDir, 'legacy.db');
      let migratedDb: AppDatabase | null = null;

      try {
        const legacy = new DatabaseSync(legacyDbPath);
        try {
          const now = new Date().toISOString();
          legacy.exec(`
            CREATE TABLE users (
              id TEXT PRIMARY KEY,
              username TEXT UNIQUE NOT NULL COLLATE NOCASE,
              display_name TEXT NOT NULL,
              password_hash TEXT NOT NULL,
              role TEXT NOT NULL,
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
              updated_at TEXT NOT NULL
            );
          `);
          legacy
            .prepare(
              `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
               VALUES ('u-adm', 'admin', 'Admin', 'hash', 'admin', NULL, 1, ?)`
            )
            .run(now);
          legacy
            .prepare(
              `INSERT INTO shared_folders (id, name, parent_id, user_id, created_at, updated_at)
               VALUES ('legacy-crachas', 'crachas', NULL, 'u-adm', ?, ?)`
            )
            .run(now, now);
        } finally {
          legacy.close();
        }

        migratedDb = new AppDatabase(legacyDbPath);
        const admin = migratedDb.getUserById('u-adm')!;
        const listed = migratedDb.listSharedItems(admin);
        expect(listed.folders).toHaveLength(1);
        expect(listed.folders[0].id).toBe('legacy-crachas');
        expect(listed.folders[0].name).toBe('Crachás');
        expect(listed.folders[0].isSystem).toBe(true);
        expect(listed.folders[0].systemKey).toBe('crachas');
        expect(listed.folders[0].canEdit).toBe(false);
      } finally {
        try {
          migratedDb?.db?.close();
        } catch {}
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it('bloqueia renomear, excluir, editar nota, criar subpasta, duplicar na raiz e upload manual na pasta "Crachás" mesmo para Admin', async () => {
      const resList = await callApi(handler, {
        method: 'GET',
        url: '/api/files/items',
        token: adminToken,
      });
      const crachasId = resList.data.folders[0].id;

      // Renomear -> 403
      const resRename = await callApi(handler, {
        method: 'PUT',
        url: `/api/files/folders/${crachasId}`,
        token: adminToken,
        body: { name: 'Outro Nome' },
      });
      expect(resRename.status).toBe(403);
      expect(resRename.data?.erro).toContain('protegida pelo sistema');

      // Excluir -> 403
      const resDelete = await callApi(handler, {
        method: 'DELETE',
        url: `/api/files/folders/${crachasId}`,
        token: adminToken,
      });
      expect(resDelete.status).toBe(403);
      expect(resDelete.data?.erro).toContain('protegida pelo sistema');

      // Editar nota -> 403
      const resNote = await callApi(handler, {
        method: 'PUT',
        url: `/api/files/folders/${crachasId}/note`,
        token: adminToken,
        body: { note: 'Tentativa de nota' },
      });
      expect(resNote.status).toBe(403);
      expect(resNote.data?.erro).toContain('protegida pelo sistema');

      // Criar subpasta dentro de Crachás -> 403
      const resSub = await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: adminToken,
        body: { name: 'Subpasta', parentId: crachasId },
      });
      expect(resSub.status).toBe(403);
      expect(resSub.data?.erro).toContain('não permite criar subpastas');

      // Criar pasta duplicada na raiz ("Crachás" / "crachas") -> 400
      const resDup1 = await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: adminToken,
        body: { name: 'Crachás' },
      });
      expect(resDup1.status).toBe(400);
      expect(resDup1.data?.erro).toContain('já existe na raiz');

      const resDup2 = await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: supervisorAToken,
        body: { name: '  crachas  ' },
      });
      expect(resDup2.status).toBe(400);

      // Upload manual via /api/files/upload para Crachás -> 403 (antes de gravar no disco)
      const beforeFiles = fs.readdirSync(db.uploadsDir);
      const resUpload = await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: adminToken,
        headers: {
          'x-file-name': encodeURIComponent('manual.png'),
          'x-folder-id': crachasId,
          'content-type': 'image/png',
        },
        bodyBuffer: VALID_PNG_BYTES,
      });
      expect(resUpload.status).toBe(403);
      expect(resUpload.data?.erro).toContain('aba Crachás');
      expect(fs.readdirSync(db.uploadsDir)).toEqual(beforeFiles);
    });

    it('restringe POST /api/crachas/save apenas para Admin e valida payload PNG e nome', async () => {
      // Operador, Supervisor e Gerente -> 403
      for (const token of [operadorToken, supervisorAToken, gerenteToken]) {
        const res = await callApi(handler, {
          method: 'POST',
          url: '/api/crachas/save',
          token,
          body: {
            name: 'Joao Teste',
            roleLabel: 'GERENTE',
            gender: 'masculino',
            imageBase64: VALID_PNG_DATA_URL,
          },
        });
        expect(res.status).toBe(403);
      }

      // Nome vazio / apenas caracteres inválidos -> 400
      const resEmptyName = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: '   <>:"/\\|?*   ',
          roleLabel: 'GERENTE',
          gender: 'feminino',
          imageBase64: VALID_PNG_DATA_URL,
        },
      });
      expect(resEmptyName.status).toBe(400);

      // Data URL não-PNG -> 400
      const resJpeg = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: 'Maria Clara',
          roleLabel: 'GERENTE',
          gender: 'feminino',
          imageBase64: `data:image/jpeg;base64,${Buffer.from('fake-jpeg').toString('base64')}`,
        },
      });
      expect(resJpeg.status).toBe(400);

      // Payload base64 que não tem assinatura PNG -> 400
      const resNotPng = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: 'Maria Clara',
          roleLabel: 'GERENTE',
          gender: 'feminino',
          imageBase64: Buffer.from('not-a-png-file-at-all').toString('base64'),
        },
      });
      expect(resNotPng.status).toBe(400);

      // Admin com PNG válido -> 201
      const resOk = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: 'Maria Clara',
          roleLabel: 'SUPERVISORA DIGITAL',
          gender: 'feminino',
          imageBase64: VALID_PNG_DATA_URL,
          note: '  Cargo: SUPERVISORA DIGITAL  ',
        },
      });
      expect(resOk.status).toBe(201);
      expect(resOk.data.folder.systemKey).toBe('crachas');
      expect(resOk.data.file.name).toBe('MARIA CLARA.png');
      expect(resOk.data.file.mimeType).toBe('image/png');
      expect(resOk.data.file.note).toBe('Cargo: SUPERVISORA DIGITAL');
      expect(fs.existsSync(path.join(db.uploadsDir, resOk.data.file.storagePath))).toBe(true);

      // Alias /api/badges/save com base64 cru -> 201
      const resAlias = await callApi(handler, {
        method: 'POST',
        url: '/api/badges/save',
        token: adminToken,
        body: {
          name: 'Carlos Eduardo',
          roleLabel: 'OPERADOR COMERCIAL',
          gender: 'masculino',
          imageBase64: VALID_PNG_BYTES.toString('base64'),
        },
      });
      expect(resAlias.status).toBe(201);
      expect(resAlias.data.file.name).toBe('CARLOS EDUARDO.png');
      expect(resAlias.data.file.note).toBeNull();
    });

    it('gera nomes em MAIÚSCULAS e preserva duplicados com sufixos (2), (3)', async () => {
      const res1 = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: '  Ana   Silva  ',
          imageBase64: VALID_PNG_DATA_URL,
        },
      });
      expect(res1.status).toBe(201);
      expect(res1.data.file.name).toBe('ANA SILVA.png');

      const res2 = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: 'Ana Silva',
          imageBase64: VALID_PNG_DATA_URL,
        },
      });
      expect(res2.status).toBe(201);
      expect(res2.data.file.name).toBe('ANA SILVA (2).png');

      const res3 = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: 'ana silva',
          imageBase64: VALID_PNG_DATA_URL,
        },
      });
      expect(res3.status).toBe(201);
      expect(res3.data.file.name).toBe('ANA SILVA (3).png');
    });

    it('permite leitura/visualização/download dos crachás por Supervisor, Gerente e Admin, e exclusão do arquivo pelo Admin', async () => {
      const resSave = await callApi(handler, {
        method: 'POST',
        url: '/api/crachas/save',
        token: adminToken,
        body: {
          name: 'Lucas Ferreira',
          imageBase64: VALID_PNG_DATA_URL,
        },
      });
      expect(resSave.status).toBe(201);
      const folderId = resSave.data.folder.id;
      const fileId = resSave.data.file.id;

      // Supervisor lista a pasta Crachás
      const resSupList = await callApi(handler, {
        method: 'GET',
        url: `/api/files/items?folderId=${folderId}`,
        token: supervisorAToken,
      });
      expect(resSupList.status).toBe(200);
      expect(resSupList.data.currentFolder.systemKey).toBe('crachas');
      expect(resSupList.data.files).toHaveLength(1);
      expect(resSupList.data.files[0].id).toBe(fileId);

      // Gerente visualiza (/view) e Supervisor baixa (/download) -> 200
      const resView = await callApi(handler, {
        method: 'GET',
        url: `/api/files/${fileId}/view`,
        token: gerenteToken,
      });
      expect(resView.status).toBe(200);
      expect(resView.headers['content-type']).toBe('image/png');
      expect(resView.rawBuffer.equals(VALID_PNG_BYTES)).toBe(true);

      const resDownload = await callApi(handler, {
        method: 'GET',
        url: `/api/files/${fileId}/download`,
        token: supervisorAToken,
      });
      expect(resDownload.status).toBe(200);
      expect(resDownload.headers['content-disposition']).toContain('attachment;');
      expect(resDownload.rawBuffer.equals(VALID_PNG_BYTES)).toBe(true);

      // Supervisor não pode excluir o crachá -> 403
      const resDelSup = await callApi(handler, {
        method: 'DELETE',
        url: `/api/files/${fileId}`,
        token: supervisorAToken,
      });
      expect(resDelSup.status).toBe(403);

      // Admin pode excluir o arquivo de crachá -> 200
      const savedPath = path.join(db.uploadsDir, resSave.data.file.storagePath);
      expect(fs.existsSync(savedPath)).toBe(true);

      const resDelAdmin = await callApi(handler, {
        method: 'DELETE',
        url: `/api/files/${fileId}`,
        token: adminToken,
      });
      expect(resDelAdmin.status).toBe(200);
      expect(fs.existsSync(savedPath)).toBe(false);
    });
  });

  describe('Integração de Quarentena em /api/files', () => {
    it('rejeita bypass por espaços/pontos no upload e renomeação para extensão perigosa fora da quarentena', async () => {
      const badUpload = await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: supervisorAToken,
        headers: {
          'x-file-name': encodeURIComponent('payload.bat '),
          'content-type': 'text/plain',
        },
        bodyBuffer: Buffer.from('echo x'),
      });
      expect(badUpload.status).toBe(400);

      const okUpload = await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: supervisorAToken,
        headers: {
          'x-file-name': encodeURIComponent('seguro.txt'),
          'content-type': 'text/plain',
        },
        bodyBuffer: Buffer.from('conteudo normal'),
      });
      expect(okUpload.status).toBe(201);

      const badRename = await callApi(handler, {
        method: 'PUT',
        url: `/api/files/${okUpload.data.file.id}`,
        token: supervisorAToken,
        body: { name: 'perigoso.ps1' },
      });
      expect(badRename.status).toBe(400);
    });
  });
});

