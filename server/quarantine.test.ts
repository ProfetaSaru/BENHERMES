import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach } from 'vitest';
import { AppDatabase } from './db.ts';
import { createApiHandler } from './apiRouter.ts';
import { signAuthToken } from './auth.ts';
import { queryAuditLogs } from './auditLog.ts';
import {
  BLOCKED_FILE_EXTENSIONS,
  canInspectQuarantinedFile,
  isBlockedFileExtension,
  MAX_QUARANTINE_TEXT_PREVIEW_BYTES,
  normalizeFilenameExtension,
  openQuarantinedFileReadStream,
  QUARANTINE_ENVELOPE_HEADER,
  QUARANTINE_VIEW_CSP,
  QuarantineError,
  readQuarantinedTextPreview,
  resolveSafeQuarantineFilePath,
  streamUploadToQuarantineFile,
  validateQuarantineEnvelope,
  writeBufferToQuarantineFile,
} from './quarantine.ts';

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
      socket: { remoteAddress: '127.0.0.1' },
      setTimeout() {
        return req;
      },
      body: options.body,
      on(evt: string, fn: Function) {
        listeners[evt] = listeners[evt] || [];
        listeners[evt].push(fn);
        if (evt === 'data' && options.bodyBuffer !== undefined) {
          queueMicrotask(() => {
            if (options.bodyBuffer!.length > 0) {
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

    const chunks: Buffer[] = [];
    const resHeaders: Record<string, string> = {};
    const res: any = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });
    res.statusCode = 200;
    res.setHeader = (k: string, v: string | number | string[]) => {
      resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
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

describe('Quarentena: Envelope em Disco, Normalização e Contenção (server/quarantine.ts)', () => {
  it('define QUARANTINE_ENVELOPE_HEADER com exatamente 25 bytes e magic signature esperada', () => {
    expect(QUARANTINE_ENVELOPE_HEADER.length).toBe(25);
    expect(QUARANTINE_ENVELOPE_HEADER.toString('ascii')).toBe('BENHERMES_QUARANTINE_V1\0\n');
  });

  it('normaliza extensões contra bypasses de espaços, pontos finais, caracteres de controle e ADS', () => {
    expect(normalizeFilenameExtension('evil.bat')).toBe('.bat');
    expect(normalizeFilenameExtension('evil.BAT ')).toBe('.bat');
    expect(normalizeFilenameExtension('script.ps1.')).toBe('.ps1');
    expect(normalizeFilenameExtension('script.ps1. .  ')).toBe('.ps1');
    expect(normalizeFilenameExtension('run.cmd\x00\r\n')).toBe('.cmd');
    expect(normalizeFilenameExtension('payload.bat::$DATA')).toBe('.bat');
    expect(normalizeFilenameExtension('payload.bat.::$DATA')).toBe('.bat');
    expect(normalizeFilenameExtension('payload.bat.:$DATA')).toBe('.bat');
    expect(normalizeFilenameExtension('payload.ps1..::$DATA')).toBe('.ps1');
    expect(normalizeFilenameExtension('payload.exe .::$DATA')).toBe('.exe');
    expect(normalizeFilenameExtension('payload.ps1:stream.txt')).toBe('.ps1');
    expect(normalizeFilenameExtension('payload.exe:Zone.Identifier')).toBe('.exe');
    expect(normalizeFilenameExtension('payload.bat::$DATA.txt')).toBe('.bat');
    expect(normalizeFilenameExtension('evil.bat\\')).toBe('.bat');
    expect(normalizeFilenameExtension('evil.ps1\\\\')).toBe('.ps1');
    expect(normalizeFilenameExtension('evil.bat\u200B')).toBe('.bat');
    expect(normalizeFilenameExtension('relatorio 12:30.pdf')).toBe('.pdf');
    expect(normalizeFilenameExtension('sem_extensao')).toBe('');

    expect(isBlockedFileExtension('payload.bat.::$DATA')).toBe(true);
    expect(isBlockedFileExtension('payload.bat.:$DATA')).toBe(true);
    expect(isBlockedFileExtension('payload.ps1:stream.txt')).toBe(true);
    expect(isBlockedFileExtension('payload.exe:Zone.Identifier')).toBe(true);
    expect(isBlockedFileExtension('payload.bat::$DATA.txt')).toBe(true);
    expect(isBlockedFileExtension('evil.bat\\')).toBe(true);
    expect(isBlockedFileExtension('notes.txt 12:30.bat')).toBe(true);
    expect(isBlockedFileExtension('relatorio 12:30.pdf')).toBe(false);

    for (const ext of [
      '.exe',
      '.bat',
      '.cmd',
      '.sh',
      '.vbs',
      '.vbe',
      '.msi',
      '.ps1',
      '.psm1',
      '.psd1',
      '.ps1xml',
      '.scr',
      '.com',
      '.pif',
      '.reg',
      '.dll',
      '.jar',
      '.hta',
      '.cpl',
      '.jse',
      '.wsf',
      '.wsh',
      '.msc',
      '.lnk',
    ]) {
      expect(BLOCKED_FILE_EXTENSIONS.has(ext)).toBe(true);
      expect(isBlockedFileExtension(`arquivo${ext}`)).toBe(true);
      expect(isBlockedFileExtension(`arquivo${ext.toUpperCase()} . `)).toBe(true);
    }

    expect(isBlockedFileExtension('documento.pdf')).toBe(false);
    expect(isBlockedFileExtension('planilha.xlsx')).toBe(false);
    expect(isBlockedFileExtension('notas.txt')).toBe(false);
  });

  it('grava envelope em streaming O(1) com SHA-256 exato e limpa arquivo vazio ou com erro', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-q-unit-'));
    try {
      const payload = Buffer.from('@echo off\r\necho Ola Quarentena\r\n', 'utf-8');
      const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
      const targetPath = path.join(tmpDir, 'item-1.quarantine');

      const reqStream = Readable.from([payload.subarray(0, 10), payload.subarray(10)]) as any;
      const result = await streamUploadToQuarantineFile(reqStream, targetPath);

      expect(result.size).toBe(payload.length);
      expect(result.sha256).toBe(expectedHash);

      const diskBytes = fs.readFileSync(targetPath);
      expect(diskBytes.length).toBe(QUARANTINE_ENVELOPE_HEADER.length + payload.length);
      expect(
        Buffer.compare(
          diskBytes.subarray(0, QUARANTINE_ENVELOPE_HEADER.length),
          QUARANTINE_ENVELOPE_HEADER
        )
      ).toBe(0);
      expect(diskBytes.subarray(QUARANTINE_ENVELOPE_HEADER.length).equals(payload)).toBe(true);

      // Valida envelope + leitura sem envelope
      expect(validateQuarantineEnvelope(targetPath).payloadSize).toBe(payload.length);
      const readStream = openQuarantinedFileReadStream(targetPath);
      const streamedChunks: Buffer[] = [];
      for await (const chunk of readStream) {
        streamedChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(streamedChunks).equals(payload)).toBe(true);

      // Upload de 0 bytes remove o arquivo temporário
      const emptyPath = path.join(tmpDir, 'empty.quarantine');
      const emptyResult = await streamUploadToQuarantineFile(Readable.from([]) as any, emptyPath);
      expect(emptyResult.size).toBe(0);
      expect(fs.existsSync(emptyPath)).toBe(false);

      // Overflow de maxBytes rejeita e limpa arquivo parcial
      const overPath = path.join(tmpDir, 'over.quarantine');
      await expect(
        streamUploadToQuarantineFile(Readable.from([Buffer.alloc(100, 0x41)]) as any, overPath, 32)
      ).rejects.toThrow(/limite/i);
      expect(fs.existsSync(overPath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('valida contenção via realpathSync e recusa envelopes corrompidos ou binários em inspeção de texto', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-q-safe-'));
    try {
      const validFile = path.join(tmpDir, 'ok.quarantine');
      writeBufferToQuarantineFile(validFile, Buffer.from('Write-Host "safe"', 'utf-8'));

      expect(resolveSafeQuarantineFilePath(tmpDir, 'ok.quarantine')).toBe(fs.realpathSync(validFile));
      expect(() => resolveSafeQuarantineFilePath(tmpDir, '../outside.quarantine')).toThrow(
        QuarantineError
      );
      expect(() => resolveSafeQuarantineFilePath(tmpDir, 'sub/ok.quarantine')).toThrow(
        QuarantineError
      );

      // Envelope corrompido
      const badHeaderFile = path.join(tmpDir, 'corrupt.quarantine');
      fs.writeFileSync(badHeaderFile, Buffer.from('MZ\x90\x00not-a-quarantine-envelope-at-all'));
      expect(() => validateQuarantineEnvelope(badHeaderFile)).toThrow(/integridade|cabeçalho/i);
      expect(() => openQuarantinedFileReadStream(badHeaderFile)).toThrow(QuarantineError);

      // Inspeção segura: script permitido
      expect(canInspectQuarantinedFile('deploy.ps1', 120)).toBe(true);
      expect(canInspectQuarantinedFile('app.exe', 120)).toBe(false);
      expect(canInspectQuarantinedFile('grande.bat', MAX_QUARANTINE_TEXT_PREVIEW_BYTES + 1)).toBe(
        false
      );
      expect(readQuarantinedTextPreview(validFile, 'deploy.ps1', 17)).toBe('Write-Host "safe"');

      // Binário disfarçado de .bat com byte NUL -> rejeitado 415
      const disguisedBin = path.join(tmpDir, 'disguised.quarantine');
      writeBufferToQuarantineFile(disguisedBin, Buffer.from([0x4d, 0x5a, 0x00, 0x90, 0x03]));
      try {
        readQuarantinedTextPreview(disguisedBin, 'falso.bat', 5);
        expect.unreachable('Deveria lançar 415');
      } catch (err: any) {
        expect(err).toBeInstanceOf(QuarantineError);
        expect(err.status).toBe(415);
        expect(err.code).toBe('binary_content_detected');
      }

      // Extensão binária .exe -> rejeitado 415
      try {
        readQuarantinedTextPreview(validFile, 'binario.exe', 17);
        expect.unreachable('Deveria lançar 415');
      } catch (err: any) {
        expect(err).toBeInstanceOf(QuarantineError);
        expect(err.status).toBe(415);
        expect(err.code).toBe('unsupported_preview_type');
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Pastas de Quarentena — Fluxo Completo API, RBAC, Cascata, Migração e Auditoria', () => {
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
      username: 'gerente_q',
      displayName: 'Gerente Quarentena',
      password: '123',
      role: 'gerente',
    });
    gerenteToken = signAuthToken({ id: gerente.id, username: gerente.username, role: 'gerente' });

    const sup = db.createUser({
      username: 'sup_q',
      displayName: 'Supervisor Quarentena',
      password: '123',
      role: 'supervisor',
    });
    supervisorToken = signAuthToken({ id: sup.id, username: sup.username, role: 'supervisor' });

    const op = db.createUser({
      username: 'op_q',
      displayName: 'Operador Quarentena',
      password: '123',
      role: 'operador',
      supervisorId: sup.id,
    });
    operadorToken = signAuthToken({ id: op.id, username: op.username, role: 'operador' });
  });

  it('impõe RBAC estrito na criação, herança irrevogável de subpastas, edição, renomeação e exclusão', async () => {
    // Gerente, Supervisor e Operador NÃO podem criar pasta de quarentena (403)
    for (const token of [gerenteToken, supervisorToken, operadorToken]) {
      const denied = await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token,
        body: { name: 'Scripts Perigosos', isQuarantine: true },
      });
      expect(denied.status).toBe(403);
    }

    // Admin cria pasta de quarentena
    const qFolderRes = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: adminToken,
      body: { name: 'Quarentena TI', isQuarantine: true },
    });
    expect(qFolderRes.status).toBe(201);
    expect(qFolderRes.data.folder.isQuarantine).toBe(true);
    expect(qFolderRes.data.folder.canEdit).toBe(true);
    expect(qFolderRes.data.folder.canShare).toBe(true);
    const qFolderId = qFolderRes.data.folder.id;

    // Subpasta criada dentro de quarentena herda isQuarantine=true mesmo se caller enviar isQuarantine: false
    const subRes = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: adminToken,
      body: { name: 'Subpasta Herdada', parentId: qFolderId, isQuarantine: false },
    });
    expect(subRes.status).toBe(201);
    expect(subRes.data.folder.isQuarantine).toBe(true);
    const subId = subRes.data.folder.id;

    // Gerente e Supervisor não podem criar subpasta dentro de quarentena, nem renomear, editar nota ou excluir
    for (const token of [gerenteToken, supervisorToken]) {
      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/files/folders',
            token,
            body: { name: 'Invasora', parentId: qFolderId },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'PUT',
            url: `/api/files/folders/${qFolderId}`,
            token,
            body: { name: 'Novo Nome' },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'PUT',
            url: `/api/files/folders/${qFolderId}/note`,
            token,
            body: { note: 'Nota nao autorizada' },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'DELETE',
            url: `/api/files/folders/${subId}`,
            token,
          })
        ).status
      ).toBe(403);
    }

    // Listagem para Gerente mostra pasta de quarentena com canEdit=false, canShare=false
    const listGer = await callApi(handler, {
      method: 'GET',
      url: `/api/files/items?folderId=${qFolderId}`,
      token: gerenteToken,
    });
    expect(listGer.status).toBe(200);
    expect(listGer.data.currentFolder.isQuarantine).toBe(true);
    expect(listGer.data.currentFolder.canEdit).toBe(false);
    expect(listGer.data.currentFolder.canShare).toBe(false);
    expect(listGer.data.folders[0].isQuarantine).toBe(true);
    expect(listGer.data.folders[0].canEdit).toBe(false);

    // Supervisor cria pasta comum; Admin cria subpasta de quarentena dentro dela; Supervisor NÃO pode excluir a pasta pai comum (403)
    const commonParent = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: supervisorToken,
      body: { name: 'Pasta Comum Pai' },
    });
    expect(commonParent.status).toBe(201);
    const qChild = await callApi(handler, {
      method: 'POST',
      url: '/api/files/folders',
      token: adminToken,
      body: { name: 'Quarentena Filha', parentId: commonParent.data.folder.id, isQuarantine: true },
    });
    expect(qChild.status).toBe(201);

    const supDelCommonParent = await callApi(handler, {
      method: 'DELETE',
      url: `/api/files/folders/${commonParent.data.folder.id}`,
      token: supervisorToken,
    });
    expect(supDelCommonParent.status).toBe(403);
  });

  it('isola uploads perigosos (.bat, .ps1, .exe) em quarantineDir com envelope, inspeção segura e download controlado', async () => {
    const qFolder = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: adminToken,
        body: { name: 'Isolamento', isQuarantine: true },
      })
    ).data.folder;

    const batBytes = Buffer.from('@echo off\r\necho Script de teste\r\n', 'utf-8');
    const batHash = crypto.createHash('sha256').update(batBytes).digest('hex');

    // Gerente e Supervisor bloqueados de enviar para quarentena (403)
    for (const token of [gerenteToken, supervisorToken]) {
      const deniedUpload = await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token,
        headers: {
          'x-file-name': encodeURIComponent('script.bat'),
          'x-folder-id': qFolder.id,
          'content-type': 'application/x-bat',
        },
        bodyBuffer: batBytes,
      });
      expect(deniedUpload.status).toBe(403);
    }

    // Admin envia .bat para quarentena -> 201
    const batUp = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: adminToken,
      headers: {
        'x-file-name': encodeURIComponent('limpeza.bat'),
        'x-folder-id': qFolder.id,
        'content-type': 'application/x-bat',
      },
      bodyBuffer: batBytes,
    });
    expect(batUp.status).toBe(201);
    const batFile = batUp.data.file;
    expect(batFile.isQuarantined).toBe(true);
    expect(batFile.sha256).toBe(batHash);
    expect(batFile.originalExtension).toBe('.bat');
    expect(batFile.mimeType).toBe('application/octet-stream');
    expect(batFile.canInspectText).toBe(true);
    expect(batFile.canDownload).toBe(true);
    expect(batFile.storagePath.endsWith('.quarantine')).toBe(true);

    // Arquivo salvo fisicamente em quarantineDir (NÃO em uploadsDir) com magic envelope de 25 bytes
    const qDiskPath = path.join(db.quarantineDir, batFile.storagePath);
    expect(fs.existsSync(qDiskPath)).toBe(true);
    expect(fs.existsSync(path.join(db.uploadsDir, batFile.storagePath))).toBe(false);
    const rawOnDisk = fs.readFileSync(qDiskPath);
    expect(
      Buffer.compare(rawOnDisk.subarray(0, QUARANTINE_ENVELOPE_HEADER.length), QUARANTINE_ENVELOPE_HEADER)
    ).toBe(0);
    expect(rawOnDisk.subarray(QUARANTINE_ENVELOPE_HEADER.length).equals(batBytes)).toBe(true);

    // Admin envia binário .exe (com assinatura MZ) -> armazenado com envelope quebrando assinatura PE no disco
    const exeBytes = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const exeHash = crypto.createHash('sha256').update(exeBytes).digest('hex');
    const exeUp = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: adminToken,
      headers: {
        'x-file-name': encodeURIComponent('ferramenta.exe'),
        'x-folder-id': qFolder.id,
        'content-type': 'application/x-msdownload',
      },
      bodyBuffer: exeBytes,
    });
    expect(exeUp.status).toBe(201);
    const exeFile = exeUp.data.file;
    expect(exeFile.isQuarantined).toBe(true);
    expect(exeFile.sha256).toBe(exeHash);
    expect(exeFile.canInspectText).toBe(false);
    const exeDisk = fs.readFileSync(path.join(db.quarantineDir, exeFile.storagePath));
    // Primeiros 2 bytes em disco NÃO são "MZ"
    expect(exeDisk.subarray(0, 2).toString('ascii')).toBe('BE');

    // Inspeção (/view) do .bat liberada para Gerente, Supervisor e Admin como text/plain + nosniff + CSP sandbox
    for (const token of [gerenteToken, supervisorToken, adminToken]) {
      const viewBat = await callApi(handler, {
        method: 'GET',
        url: `/api/files/${batFile.id}/view`,
        token,
      });
      expect(viewBat.status).toBe(200);
      expect(viewBat.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(viewBat.headers['x-content-type-options']).toBe('nosniff');
      expect(viewBat.headers['content-security-policy']).toBe(QUARANTINE_VIEW_CSP);
      expect(viewBat.headers['cache-control']).toBe('no-store');
      expect(viewBat.rawBuffer.equals(batBytes)).toBe(true);
    }

    // Inspeção (/view) do binário .exe -> 415
    const viewExe = await callApi(handler, {
      method: 'GET',
      url: `/api/files/${exeFile.id}/view`,
      token: adminToken,
    });
    expect(viewExe.status).toBe(415);

    // Download (/download): Gerente e Supervisor bloqueados (403) mesmo com confirmQuarantine=1
    for (const token of [gerenteToken, supervisorToken]) {
      const deniedDl = await callApi(handler, {
        method: 'GET',
        url: `/api/files/${batFile.id}/download?confirmQuarantine=1`,
        token,
      });
      expect(deniedDl.status).toBe(403);
    }

    // Admin sem ?confirmQuarantine=1 -> 400
    const unconfirmedDl = await callApi(handler, {
      method: 'GET',
      url: `/api/files/${batFile.id}/download`,
      token: adminToken,
    });
    expect(unconfirmedDl.status).toBe(400);
    expect(unconfirmedDl.data?.code).toBe('quarantine_confirmation_required');

    // Admin com ?confirmQuarantine=1 -> 200, payload sem envelope, extensão .bat preservada, octet-stream + nosniff
    const confirmedDl = await callApi(handler, {
      method: 'GET',
      url: `/api/files/${batFile.id}/download?confirmQuarantine=1`,
      token: adminToken,
    });
    expect(confirmedDl.status).toBe(200);
    expect(confirmedDl.headers['content-type']).toBe('application/octet-stream');
    expect(confirmedDl.headers['x-content-type-options']).toBe('nosniff');
    expect(confirmedDl.headers['cache-control']).toBe('no-store');
    expect(confirmedDl.headers['content-disposition']).toContain('attachment;');
    expect(confirmedDl.headers['content-disposition']).toContain('limpeza.bat');
    expect(confirmedDl.rawBuffer.equals(batBytes)).toBe(true);

    // Admin baixa binário .exe com ?confirmQuarantine=1 -> bytes MZ originais intactos
    const exeDl = await callApi(handler, {
      method: 'GET',
      url: `/api/files/${exeFile.id}/download?confirmQuarantine=1`,
      token: adminToken,
    });
    expect(exeDl.status).toBe(200);
    expect(exeDl.headers['content-disposition']).toContain('ferramenta.exe');
    expect(exeDl.rawBuffer.equals(exeBytes)).toBe(true);

    // Auditoria registrou metadados de quarentena (sha256, isQuarantined, originalExtension)
    const auditLogs = queryAuditLogs(db.db, { module: 'files', pageSize: 50 });
    const uploadAudit = auditLogs.items.find(
      (i) => i.action === 'files.upload' && i.resourceId === batFile.id
    );
    expect(uploadAudit).toBeDefined();
    expect(uploadAudit?.summary).toContain('quarentena');
    expect(uploadAudit?.metadata.isQuarantined).toBe(true);
    expect(uploadAudit?.metadata.sha256).toBe(batHash);
    expect(uploadAudit?.metadata.originalExtension).toBe('.bat');

    const dlAudit = auditLogs.items.find(
      (i) => i.action === 'files.download' && i.resourceId === batFile.id && i.outcome === 'success'
    );
    expect(dlAudit).toBeDefined();
    expect(dlAudit?.metadata.confirmQuarantine).toBe(true);
    expect(dlAudit?.metadata.sha256).toBe(batHash);
  });

  it('bloqueia bypass de extensão fora da quarentena (espaços/pontos e renomeação .txt -> .bat) e limpa arquivos físicos em cascata (arquivo, pasta e usuário)', async () => {
    // 1. Upload com espaço ou ponto final fora da quarentena -> 400
    for (const trickyName of ['evil.bat ', 'script.ps1.', 'run.vbs.. ', 'atalho.lnk']) {
      const res = await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: adminToken,
        headers: {
          'x-file-name': encodeURIComponent(trickyName),
          'content-type': 'text/plain',
        },
        bodyBuffer: Buffer.from('echo oops'),
      });
      expect(res.status).toBe(400);
    }

    // 2. Upload de .txt comum + tentativa de renomear para .bat ou .ps1 -> 400
    const txtUp = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorToken,
      headers: {
        'x-file-name': encodeURIComponent('normal.txt'),
        'content-type': 'text/plain',
      },
      bodyBuffer: Buffer.from('texto comum'),
    });
    expect(txtUp.status).toBe(201);
    const txtId = txtUp.data.file.id;

    const badRename = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${txtId}`,
      token: supervisorToken,
      body: { name: 'disfarcado.bat' },
    });
    expect(badRename.status).toBe(400);

    const badRenameSpace = await callApi(handler, {
      method: 'PUT',
      url: `/api/files/${txtId}`,
      token: supervisorToken,
      body: { name: 'disfarcado.ps1 ' },
    });
    expect(badRenameSpace.status).toBe(400);

    // 3. Normal /view adiciona X-Content-Type-Options: nosniff e CSP sandbox em SVG
    const svgUp = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorToken,
      headers: {
        'x-file-name': encodeURIComponent('icone.svg'),
        'content-type': 'image/svg+xml',
      },
      bodyBuffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    });
    expect(svgUp.status).toBe(201);
    const svgView = await callApi(handler, {
      method: 'GET',
      url: `/api/files/${svgUp.data.file.id}/view`,
      token: supervisorToken,
    });
    expect(svgView.status).toBe(200);
    expect(svgView.headers['x-content-type-options']).toBe('nosniff');
    expect(svgView.headers['content-security-policy']).toBe('sandbox');

    // 4. Exclusão de arquivo e exclusão em cascata de pasta removem arquivos físicos de quarantineDir
    const qFolder = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: adminToken,
        body: { name: 'Limpeza Cascata', isQuarantine: true },
      })
    ).data.folder;

    const f1 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: adminToken,
        headers: { 'x-file-name': encodeURIComponent('um.bat'), 'x-folder-id': qFolder.id },
        bodyBuffer: Buffer.from('echo 1'),
      })
    ).data.file;
    const f2 = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: adminToken,
        headers: { 'x-file-name': encodeURIComponent('dois.ps1'), 'x-folder-id': qFolder.id },
        bodyBuffer: Buffer.from('Write-Host 2'),
      })
    ).data.file;

    const p1 = path.join(db.quarantineDir, f1.storagePath);
    const p2 = path.join(db.quarantineDir, f2.storagePath);
    expect(fs.existsSync(p1)).toBe(true);
    expect(fs.existsSync(p2)).toBe(true);

    // Excluir arquivo individual f1
    expect(
      (await callApi(handler, { method: 'DELETE', url: `/api/files/${f1.id}`, token: adminToken }))
        .status
    ).toBe(200);
    expect(fs.existsSync(p1)).toBe(false);
    expect(fs.existsSync(p2)).toBe(true);

    // Excluir pasta em cascata remove f2 de quarantineDir
    expect(
      (
        await callApi(handler, {
          method: 'DELETE',
          url: `/api/files/folders/${qFolder.id}`,
          token: adminToken,
        })
      ).status
    ).toBe(200);
    expect(fs.existsSync(p2)).toBe(false);

    // 5. deleteUser também remove arquivos físicos em quarantineDir e uploadsDir
    const tempAdmin = db.createUser({
      username: 'admin_temp_q',
      displayName: 'Admin Temp',
      password: '123',
      role: 'admin',
    });
    const tempAdminToken = signAuthToken({
      id: tempAdmin.id,
      username: tempAdmin.username,
      role: 'admin',
    });
    const tempQFolder = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/folders',
        token: tempAdminToken,
        body: { name: 'Pasta Temp Admin', isQuarantine: true },
      })
    ).data.folder;
    const tempQFile = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: tempAdminToken,
        headers: { 'x-file-name': encodeURIComponent('temp.bat'), 'x-folder-id': tempQFolder.id },
        bodyBuffer: Buffer.from('echo temp'),
      })
    ).data.file;
    const tempQPath = path.join(db.quarantineDir, tempQFile.storagePath);
    expect(fs.existsSync(tempQPath)).toBe(true);

    db.deleteUser(tempAdmin.id);
    expect(fs.existsSync(tempQPath)).toBe(false);
  });

  it('executa migração aditiva idempotente em banco SQLite legado sem colunas de quarentena', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-q-migration-'));
    const legacyDbPath = path.join(tmpDir, 'legacy-quarantine.db');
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
          CREATE TABLE shared_folders (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            parent_id TEXT NULL,
            note TEXT NULL,
            user_id TEXT NOT NULL,
            is_system INTEGER NOT NULL DEFAULT 0,
            system_key TEXT NULL,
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
            note TEXT NULL,
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
          VALUES ('u-1', 'admin', 'Admin', 'salt:hash', 'admin', 1, '2026-01-01T00:00:00.000Z');
          INSERT INTO shared_folders (id, name, parent_id, note, user_id, is_system, system_key, created_at, updated_at)
          VALUES ('f-legacy', 'Pasta Antiga', NULL, NULL, 'u-1', 0, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
          INSERT INTO shared_files (id, folder_id, name, original_name, storage_path, mime_type, size_bytes, note, user_id, created_at, updated_at)
          VALUES ('file-legacy', 'f-legacy', 'doc.pdf', 'doc.pdf', 'doc.pdf', 'application/pdf', 100, NULL, 'u-1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        `);
      } finally {
        legacy.close();
      }

      // Primeira abertura aplica migração
      migratedDb = new AppDatabase(legacyDbPath);
      const adminUser = migratedDb.getUserById('u-1')!;
      const listed = migratedDb.listSharedItems(adminUser, 'f-legacy');
      expect(listed.currentFolder?.isQuarantine).toBe(false);
      expect(listed.files).toHaveLength(1);
      expect(listed.files[0].isQuarantined).toBe(false);
      expect(listed.files[0].sha256).toBeNull();
      migratedDb.db.close();
      migratedDb = null;

      // Segunda abertura confirma idempotência
      migratedDb = new AppDatabase(legacyDbPath);
      const folderCols = migratedDb.db
        .prepare(`PRAGMA table_info(shared_folders)`)
        .all() as Array<{ name: string }>;
      const fileCols = migratedDb.db
        .prepare(`PRAGMA table_info(shared_files)`)
        .all() as Array<{ name: string }>;
      expect(folderCols.map((c) => c.name)).toContain('is_quarantine');
      expect(fileCols.map((c) => c.name)).toEqual(
        expect.arrayContaining(['is_quarantined', 'sha256', 'original_extension'])
      );
      migratedDb.db.close();
      migratedDb = null;
    } finally {
      try {
        migratedDb?.db.close();
      } catch {}
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  });

  it('bloqueia bypasses de ADS com ponto, barra invertida final e nomes híbridos no upload e na renomeação fora da quarentena', async () => {
    const blockedNames = [
      'payload.bat.::$DATA',
      'payload.bat.:$DATA',
      'payload.ps1..::$DATA',
      'payload.exe .::$DATA',
      'payload.ps1:stream.txt',
      'payload.exe:Zone.Identifier',
      'payload.bat::$DATA.txt',
      'evil.bat\\',
      'evil.ps1\\\\',
      'notes.txt 12:30.bat',
    ];

    // 1. Upload fora de quarentena deve retornar 400 para todos os payloads de bypass
    for (const badName of blockedNames) {
      const up = await callApi(handler, {
        method: 'POST',
        url: '/api/files/upload',
        token: supervisorToken,
        headers: {
          'x-file-name': encodeURIComponent(badName),
          'content-type': 'application/octet-stream',
        },
        bodyBuffer: Buffer.from('echo bypass', 'utf-8'),
      });
      expect(up.status, `upload should reject ${badName}`).toBe(400);
    }

    // 2. Upload de nome legítimo com dois-pontos no horário permanece permitido
    const okUp = await callApi(handler, {
      method: 'POST',
      url: '/api/files/upload',
      token: supervisorToken,
      headers: {
        'x-file-name': encodeURIComponent('relatorio 12:30.pdf'),
        'content-type': 'application/pdf',
      },
      bodyBuffer: Buffer.from('%PDF-1.4\n', 'utf-8'),
    });
    expect(okUp.status).toBe(201);
    const fileId = okUp.data.file.id;

    // 3. Renomeação fora de quarentena para qualquer bypass também deve retornar 400
    for (const badName of blockedNames) {
      const ren = await callApi(handler, {
        method: 'PUT',
        url: `/api/files/${fileId}`,
        token: supervisorToken,
        body: { name: badName },
      });
      expect(ren.status, `rename should reject ${badName}`).toBe(400);
    }
  });
});
