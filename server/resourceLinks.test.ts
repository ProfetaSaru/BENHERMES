import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { describe, it, expect, beforeEach } from 'vitest';
import { AppDatabase, type PublicUser } from './db.ts';
import { createApiHandler } from './apiRouter.ts';
import { signAuthToken } from './auth.ts';
import { backfillTaskDemandSync } from './taskDemandSync.ts';
import {
  isFolderInLinkedSubtree,
  resolveSafeUploadFilePath,
  ResourceLinkError,
} from './resourceLinks.ts';

function callApi(
  handler: ReturnType<typeof createApiHandler>,
  options: {
    method: string;
    url: string;
    body?: any;
    token?: string;
    headers?: Record<string, string>;
  }
): Promise<{ status: number; data: any; rawBuffer: Buffer; headers: Record<string, string> }> {
  return new Promise((resolve) => {
    const req: any = {
      method: options.method,
      url: options.url,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.headers || {}),
      },
      socket: { remoteAddress: '127.0.0.1' },
      setTimeout() {
        return req;
      },
      body: options.body,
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

function createDiskSharedFile(
  appDb: AppDatabase,
  owner: PublicUser,
  params: {
    folderId?: string | null;
    name: string;
    mimeType: string;
    content: string | Buffer;
    storageFilename?: string;
  }
) {
  const buf = Buffer.isBuffer(params.content)
    ? params.content
    : Buffer.from(params.content, 'utf-8');
  const ext = path.extname(params.name) || '.bin';
  const storagePath = params.storageFilename || `rl_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`;
  fs.writeFileSync(path.join(appDb.uploadsDir, storagePath), buf);
  return appDb.createSharedFile(owner, {
    folderId: params.folderId ?? null,
    name: params.name,
    originalName: params.name,
    storagePath,
    mimeType: params.mimeType,
    sizeBytes: buf.length,
  });
}

describe('Vínculos de Recursos (/api/resource-links) — Canonicalização, Hidratação, Cascata e Segurança RBAC', () => {
  let appDb: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  let admin: PublicUser;
  let gerente: PublicUser;
  let supA: PublicUser;
  let supB: PublicUser;
  let opA1: PublicUser;
  let opA2: PublicUser;
  let opB1: PublicUser;

  let adminToken: string;
  let gerenteToken: string;
  let supAToken: string;
  let supBToken: string;
  let opA1Token: string;
  let opA2Token: string;
  let opB1Token: string;

  beforeEach(() => {
    appDb = new AppDatabase(':memory:');
    handler = createApiHandler(appDb, { enforceIp: false });

    admin = appDb.listUsers().find((u) => u.role === 'admin')!;
    gerente = appDb.createUser({
      username: 'gerente_rl',
      displayName: 'Gerente Links',
      password: '123',
      role: 'gerente',
    });
    supA = appDb.createUser({
      username: 'sup_a_rl',
      displayName: 'Supervisor A',
      password: '123',
      role: 'supervisor',
    });
    supB = appDb.createUser({
      username: 'sup_b_rl',
      displayName: 'Supervisor B',
      password: '123',
      role: 'supervisor',
    });
    opA1 = appDb.createUser({
      username: 'op_a1_rl',
      displayName: 'Operador A1',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });
    opA2 = appDb.createUser({
      username: 'op_a2_rl',
      displayName: 'Operador A2',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });
    opB1 = appDb.createUser({
      username: 'op_b1_rl',
      displayName: 'Operador B1',
      password: '123',
      role: 'operador',
      supervisorId: supB.id,
    });

    adminToken = signAuthToken({ id: admin.id, username: admin.username, role: 'admin' });
    gerenteToken = signAuthToken({ id: gerente.id, username: gerente.username, role: 'gerente' });
    supAToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });
    supBToken = signAuthToken({ id: supB.id, username: supB.username, role: 'supervisor' });
    opA1Token = signAuthToken({ id: opA1.id, username: opA1.username, role: 'operador' });
    opA2Token = signAuthToken({ id: opA2.id, username: opA2.username, role: 'operador' });
    opB1Token = signAuthToken({ id: opB1.id, username: opB1.username, role: 'operador' });
  });

  describe('Catálogo (/api/resource-links/catalog) e RBAC nativo', () => {
    it('restringe operador às próprias anotações, bloqueia type=file|folder (403) e oculta storagePath para todos', async () => {
      const noteAdmin = appDb.createNote(admin, {
        title: 'Nota Secreta Admin',
        content: 'Conteúdo restrito',
      });
      const noteSupA = appDb.createNote(supA, {
        title: 'Nota Sup A',
        content: 'Roteiro equipe A',
      });
      const noteSupB = appDb.createNote(supB, {
        title: 'Nota Sup B',
        content: 'Roteiro equipe B',
      });
      const noteOpA1 = appDb.createNote(opA1, {
        title: 'Minha Nota OpA1',
        content: 'Checklist pessoal',
      });
      appDb.createNote(opA2, {
        title: 'Nota OpA2',
        content: 'Outro operador',
      });

      const rootFolder = appDb.createSharedFolder(gerente, { name: 'Manuais' });
      const subFolder = appDb.createSharedFolder(gerente, {
        name: 'SubManual',
        parentId: rootFolder.id,
      });
      const file = createDiskSharedFile(appDb, gerente, {
        folderId: subFolder.id,
        name: 'guia.pdf',
        mimeType: 'application/pdf',
        content: '%PDF-1.4 mock',
      });

      // Sem auth -> 401
      const unauth = await callApi(handler, {
        method: 'GET',
        url: '/api/resource-links/catalog',
      });
      expect(unauth.status).toBe(401);

      // Operador pedindo type=file ou type=folder -> 403
      const opFile = await callApi(handler, {
        method: 'GET',
        url: '/api/resource-links/catalog?type=file',
        token: opA1Token,
      });
      expect(opFile.status).toBe(403);

      const opFolder = await callApi(handler, {
        method: 'GET',
        url: '/api/resource-links/catalog?type=folder',
        token: opA1Token,
      });
      expect(opFolder.status).toBe(403);

      // Operador pedindo type=all mesmo com folderId -> canAccessFiles=false, só próprias notas
      const opAll = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/catalog?type=all&folderId=${encodeURIComponent(subFolder.id)}`,
        token: opA1Token,
      });
      expect(opAll.status).toBe(200);
      expect(opAll.data.canAccessFiles).toBe(false);
      expect(opAll.data.notes.map((n: any) => n.id)).toEqual([noteOpA1.id]);
      expect(opAll.data.folders).toEqual([]);
      expect(opAll.data.files).toEqual([]);
      expect(opAll.data.currentFolder).toBeNull();
      expect(opAll.data.breadcrumbs).toEqual([]);

      // Supervisor A vê própria nota + notas de seus operadores (OpA1, OpA2), NÃO vê Admin nem SupB
      const supCat = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/catalog?folderId=${encodeURIComponent(subFolder.id)}`,
        token: supAToken,
      });
      expect(supCat.status).toBe(200);
      expect(supCat.data.canAccessFiles).toBe(true);
      const supNoteIds = supCat.data.notes.map((n: any) => n.id);
      expect(supNoteIds).toContain(noteSupA.id);
      expect(supNoteIds).toContain(noteOpA1.id);
      expect(supNoteIds).not.toContain(noteAdmin.id);
      expect(supNoteIds).not.toContain(noteSupB.id);
      expect(supCat.data.currentFolder.id).toBe(subFolder.id);
      expect(supCat.data.breadcrumbs.map((b: any) => b.name)).toEqual([
        'Início',
        'Manuais',
        'SubManual',
      ]);
      expect(supCat.data.files).toHaveLength(1);
      expect(supCat.data.files[0].id).toBe(file.id);
      expect(supCat.data.files[0].previewable).toBe(true);
      expect(supCat.data.files[0].previewType).toBe('pdf');
      expect(supCat.data.files[0].storagePath).toBeUndefined();
      expect(JSON.stringify(supCat.data)).not.toContain(file.storagePath);

      // Admin com busca textual
      const adminSearch = await callApi(handler, {
        method: 'GET',
        url: '/api/resource-links/catalog?search=guia',
        token: adminToken,
      });
      expect(adminSearch.status).toBe(200);
      expect(adminSearch.data.files.map((f: any) => f.id)).toEqual([file.id]);
      expect(JSON.stringify(adminSearch.data)).not.toContain(file.storagePath);

      // Tipo inválido -> 400
      const badType = await callApi(handler, {
        method: 'GET',
        url: '/api/resource-links/catalog?type=invalid',
        token: adminToken,
      });
      expect(badType.status).toBe(400);
    });
  });

  describe('CRUD, 409 duplicado, Canonicalização 1:1 Tarefa <-> Demanda e Hidratação em lote', () => {
    it('unifica vínculos entre Tarefa e Demanda 1:1, retorna 409 em duplicado e hidrata todas as rotas sem vazar storagePath', async () => {
      const noteGerente = appDb.createNote(gerente, {
        title: 'Procedimento Geral',
        content: 'Passo a passo detalhado',
        category: 'Operação',
      });
      const noteOpA1 = appDb.createNote(opA1, {
        title: 'Rascunho Operador',
        content: 'Minhas anotações da tarefa',
      });
      const folder = appDb.createSharedFolder(gerente, { name: 'Documentos' });
      const file = createDiskSharedFile(appDb, gerente, {
        folderId: folder.id,
        name: 'planilha.txt',
        mimeType: 'text/plain',
        content: 'coluna1,coluna2\n1,2',
      });

      // Criar demanda atribuída ao OpA1 (sincroniza automaticamente uma tarefa)
      const demand = appDb.gestao.createDemand(gerente, {
        title: 'Auditar fila prioritária',
        assignedUserId: opA1.id,
        inKanban: true,
      });
      expect(demand.taskId).toBeTruthy();
      const taskId = demand.taskId!;

      // 1. Gerente vincula arquivo na Demanda
      const linkFileRes = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demand.id,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      expect(linkFileRes.status).toBe(201);
      expect(linkFileRes.data.link.entityType).toBe('demand');
      expect(linkFileRes.data.link.entityId).toBe(demand.id);
      expect(linkFileRes.data.link.canRemove).toBe(true);
      expect(linkFileRes.data.link.canOpenInOriginTab).toBe(true);
      expect(linkFileRes.data.link.folderId).toBe(folder.id);

      // 2. Tentar vincular o MESMO arquivo via Tarefa espelhada -> 409 already_linked (mesmo dono canônico!)
      const dupOnTask = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'task',
          entityId: taskId,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      expect(dupOnTask.status).toBe(409);
      expect(dupOnTask.data.code).toBe('already_linked');
      expect(dupOnTask.data.erro).toBe('Este item já está vinculado.');
      expect(dupOnTask.data.link.id).toBe(linkFileRes.data.link.id);

      // 3. Gerente vincula nota e pasta via Tarefa -> grava canonicamente em ('demand', demand.id)
      const linkNoteRes = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'task',
          entityId: taskId,
          resourceType: 'note',
          resourceId: noteGerente.id,
        },
      });
      expect(linkNoteRes.status).toBe(201);
      expect(linkNoteRes.data.link.entityType).toBe('demand');
      expect(linkNoteRes.data.link.entityId).toBe(demand.id);

      const linkFolderRes = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demand.id,
          resourceType: 'folder',
          resourceId: folder.id,
        },
      });
      expect(linkFolderRes.status).toBe(201);

      // 4. Operador A1 vincula sua própria nota na Tarefa
      const opOwnNoteLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: opA1Token,
        body: {
          entityType: 'task',
          entityId: taskId,
          resourceType: 'note',
          resourceId: noteOpA1.id,
        },
      });
      expect(opOwnNoteLink.status).toBe(201);
      expect(opOwnNoteLink.data.link.entityType).toBe('demand');
      expect(opOwnNoteLink.data.link.entityId).toBe(demand.id);
      expect(opOwnNoteLink.data.link.canRemove).toBe(true);
      expect(opOwnNoteLink.data.link.canOpenInOriginTab).toBe(true);

      // 5. Hidratação em GET /api/tasks para Operador A1
      const opTasksRes = await callApi(handler, {
        method: 'GET',
        url: '/api/tasks',
        token: opA1Token,
      });
      expect(opTasksRes.status).toBe(200);
      expect(opTasksRes.data.tasks).toHaveLength(1);
      const opLinks = opTasksRes.data.tasks[0].resourceLinks;
      expect(opLinks).toHaveLength(4);
      expect(JSON.stringify(opLinks)).not.toContain(file.storagePath);

      const opFileSummary = opLinks.find((l: any) => l.resourceType === 'file');
      const opFolderSummary = opLinks.find((l: any) => l.resourceType === 'folder');
      const opMgrNoteSummary = opLinks.find((l: any) => l.resourceId === noteGerente.id);
      const opOwnNoteSummary = opLinks.find((l: any) => l.resourceId === noteOpA1.id);

      expect(opFileSummary.canRemove).toBe(false);
      expect(opFileSummary.canOpenInOriginTab).toBe(false);
      expect(opFileSummary.folderId).toBeNull();
      expect(opFolderSummary.canRemove).toBe(false);
      expect(opFolderSummary.canOpenInOriginTab).toBe(false);
      expect(opFolderSummary.folderId).toBeNull();
      expect(opMgrNoteSummary.canRemove).toBe(false);
      expect(opMgrNoteSummary.canOpenInOriginTab).toBe(false);
      expect(opOwnNoteSummary.canRemove).toBe(true);
      expect(opOwnNoteSummary.canOpenInOriginTab).toBe(true);

      // GET /api/tasks/:id também hidratado
      const taskByIdRes = await callApi(handler, {
        method: 'GET',
        url: `/api/tasks/${encodeURIComponent(taskId)}`,
        token: opA1Token,
      });
      expect(taskByIdRes.status).toBe(200);
      expect(taskByIdRes.data.task.resourceLinks).toHaveLength(4);

      // 6. Hidratação em Gestão: overview, demands, updateDemand, updateDemandKanban, pops, schedule
      const pop = appDb.gestao.createPop(gerente, { title: 'POP Atendimento' });
      const sched = appDb.gestao.createScheduleItem(gerente, {
        date: '2026-12-22',
        title: 'Reunião diária',
      });

      const popLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'pop',
          entityId: pop.id,
          resourceType: 'note',
          resourceId: noteGerente.id,
        },
      });
      expect(popLink.status).toBe(201);

      const schedLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'schedule_item',
          entityId: sched.id,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      expect(schedLink.status).toBe(201);

      const overviewRes = await callApi(handler, {
        method: 'GET',
        url: '/api/gestao/overview?month=2026-12',
        token: gerenteToken,
      });
      expect(overviewRes.status).toBe(200);
      expect(overviewRes.data.demands[0].resourceLinks).toHaveLength(4);
      expect(overviewRes.data.pops[0].resourceLinks).toHaveLength(1);
      expect(overviewRes.data.scheduleItems[0].resourceLinks).toHaveLength(1);

      // Mutações preservam hidratação
      const updDemand = appDb.gestao.updateDemand(demand.id, gerente, { priority: 'alta' });
      expect(updDemand.resourceLinks).toHaveLength(4);
      const updKanban = appDb.gestao.updateDemandKanban(demand.id, gerente, {
        kanbanColumn: 'in_progress',
      });
      expect(updKanban.resourceLinks).toHaveLength(4);
      const updPop = appDb.gestao.updatePop(pop.id, gerente, { version: '2.0' });
      expect(updPop.resourceLinks).toHaveLength(1);
      const updSched = appDb.gestao.updateScheduleItem(sched.id, gerente, {
        status: 'em_andamento',
      });
      expect(updSched.resourceLinks).toHaveLength(1);
      // Teste de validação de payload (400), rotas GET /api/resource-links e preview de anotação
      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: gerenteToken,
            body: { entityType: 'invalid', entityId: '1', resourceType: 'note', resourceId: '1' },
          })
        ).status
      ).toBe(400);

      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links?entityType=task&entityId=${encodeURIComponent(taskId)}`,
            token: opA1Token,
          })
        ).data.links
      ).toHaveLength(4);

      // Preview contextual de anotação do gerente pelo operador: lê conteúdo, canOpenInOriginTab=false
      const notePreviewMgr = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkNoteRes.data.link.id}/preview`,
        token: opA1Token,
      });
      expect(notePreviewMgr.status).toBe(200);
      expect(notePreviewMgr.data.canOpenInOriginTab).toBe(false);
      expect(notePreviewMgr.data.note.title).toBe('Procedimento Geral');
      expect(notePreviewMgr.data.note.content).toBe('Passo a passo detalhado');

      // Preview da própria anotação pelo operador: canOpenInOriginTab=true
      const notePreviewOwn = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${opOwnNoteLink.data.link.id}/preview`,
        token: opA1Token,
      });
      expect(notePreviewOwn.status).toBe(200);
      expect(notePreviewOwn.data.canOpenInOriginTab).toBe(true);
      expect(notePreviewOwn.data.note.content).toBe('Minhas anotações da tarefa');

      const updTask = appDb.updateAssignedTask(taskId, opA1, { status: 'completo' });
      expect(updTask.resourceLinks).toHaveLength(4);
    });

    it('preserva vínculos ao desatribuir/cancelar Demanda, revoga acesso do antigo operador e herda ao reatribuir', async () => {
      const file = createDiskSharedFile(appDb, gerente, {
        name: 'politica.txt',
        mimeType: 'text/plain',
        content: 'Conteúdo da política interna',
      });
      const demand = appDb.gestao.createDemand(gerente, {
        title: 'Demanda transferível',
        assignedUserId: opA1.id,
      });

      const created = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demand.id,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      const linkId = created.data.link.id;

      // OpA1 tem acesso inicialmente
      const previewBefore = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/preview`,
        token: opA1Token,
      });
      expect(previewBefore.status).toBe(200);

      // Desatribuir demanda remove tarefa espelhada, preserva vínculo e revoga OpA1
      const unassigned = appDb.gestao.updateDemand(demand.id, gerente, { assignedUserId: null });
      expect(unassigned.taskId).toBeNull();
      expect(unassigned.resourceLinks).toHaveLength(1);

      const previewAfterUnassign = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/preview`,
        token: opA1Token,
      });
      expect(previewAfterUnassign.status).toBe(403);

      const fileViewAfterUnassign = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/file/view`,
        token: opA1Token,
      });
      expect(fileViewAfterUnassign.status).toBe(403);

      // Reatribuir para OpA2 -> nova tarefa herda automaticamente o vínculo; OpA2 acessa, OpA1 continua 403
      const reassigned = appDb.gestao.updateDemand(demand.id, gerente, { assignedUserId: opA2.id });
      expect(reassigned.taskId).toBeTruthy();

      const opA2Tasks = appDb.getAssignedTasksForUser(opA2);
      expect(opA2Tasks).toHaveLength(1);
      expect(opA2Tasks[0].resourceLinks?.map((l) => l.id)).toEqual([linkId]);

      const previewOpA2 = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/preview`,
        token: opA2Token,
      });
      expect(previewOpA2.status).toBe(200);

      const previewOpA1StillDenied = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/preview`,
        token: opA1Token,
      });
      expect(previewOpA1StillDenied.status).toBe(403);

      // Cancelar demanda revoga acesso de OpA2, preservando vínculo na demanda; reabrir restaura
      const cancelled = appDb.gestao.updateDemand(demand.id, gerente, { status: 'cancelada' });
      expect(cancelled.resourceLinks).toHaveLength(1);

      const previewCancelled = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/preview`,
        token: opA2Token,
      });
      expect(previewCancelled.status).toBe(403);

      appDb.gestao.updateDemand(demand.id, gerente, { status: 'aberta' });
      const previewReopened = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${linkId}/preview`,
        token: opA2Token,
      });
      expect(previewReopened.status).toBe(200);
    });

    it('backfillTaskDemandSync migra vínculos de tarefa órfã (task -> demand) sem duplicar', async () => {
      const note = appDb.createNote(admin, { title: 'Nota Legada', content: 'Texto' });
      const now = new Date().toISOString();
      const legacyTaskId = 'legacy-task-orphan-1';

      appDb.db
        .prepare(
          `INSERT INTO assigned_tasks (
             id, title, description, duration_minutes, status,
             created_by_id, created_by_name, created_by_role,
             assignee_id, assignee_name, assignee_role,
             created_at, updated_at, completed_at, demand_id
           ) VALUES (?, 'Tarefa Órfã', '', 30, 'pendente', ?, ?, 'admin', ?, ?, 'operador', ?, ?, NULL, NULL)`
        )
        .run(
          legacyTaskId,
          admin.id,
          admin.displayName,
          opA1.id,
          opA1.displayName,
          now,
          now
        );

      // Criar vínculo na tarefa órfã (armazena entity_type='task')
      const created = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: adminToken,
        body: {
          entityType: 'task',
          entityId: legacyTaskId,
          resourceType: 'note',
          resourceId: note.id,
        },
      });
      expect(created.status).toBe(201);
      expect(created.data.link.entityType).toBe('task');
      expect(created.data.link.entityId).toBe(legacyTaskId);

      // Executar backfill -> cria demanda e migra resource_links para ('demand', demandId)
      backfillTaskDemandSync(appDb.db);

      const updatedTask = appDb.getAssignedTaskById(legacyTaskId, admin)!;
      expect(updatedTask.demandId).toBeTruthy();
      expect(updatedTask.resourceLinks).toHaveLength(1);
      expect(updatedTask.resourceLinks![0].entityType).toBe('demand');
      expect(updatedTask.resourceLinks![0].entityId).toBe(updatedTask.demandId);

      const remainingTaskLinks = appDb.db
        .prepare(`SELECT COUNT(*) AS total FROM resource_links WHERE entity_type = 'task' AND entity_id = ?`)
        .get(legacyTaskId) as { total: number };
      expect(remainingTaskLinks.total).toBe(0);
    });
  });

  describe('Limpeza em cascata (Entidades e Recursos, incluindo árvore de pastas)', () => {
    it('remove vínculos ao excluir demanda, tarefa, POP, cronograma, nota, arquivo e árvore de pastas aninhadas', async () => {
      const note = appDb.createNote(admin, { title: 'Nota Cascata', content: 'Conteúdo' });
      const rootFolder = appDb.createSharedFolder(admin, { name: 'RaizCascata' });
      const childFolder = appDb.createSharedFolder(admin, {
        name: 'FilhaCascata',
        parentId: rootFolder.id,
      });
      const grandChildFolder = appDb.createSharedFolder(admin, {
        name: 'NetaCascata',
        parentId: childFolder.id,
      });
      const rootFile = createDiskSharedFile(appDb, admin, {
        folderId: rootFolder.id,
        name: 'root.txt',
        mimeType: 'text/plain',
        content: 'root',
      });
      const nestedFile = createDiskSharedFile(appDb, admin, {
        folderId: grandChildFolder.id,
        name: 'nested.txt',
        mimeType: 'text/plain',
        content: 'nested',
      });
      const standaloneFile = createDiskSharedFile(appDb, admin, {
        name: 'standalone.txt',
        mimeType: 'text/plain',
        content: 'solo',
      });

      const d1 = appDb.gestao.createDemand(admin, { title: 'D1', assignedUserId: opA1.id });
      const d2 = appDb.gestao.createDemand(admin, { title: 'D2', assignedUserId: opA2.id });
      const d3 = appDb.gestao.createDemand(admin, { title: 'D3' });
      const pop = appDb.gestao.createPop(admin, { title: 'POP Cascata' });
      const sched = appDb.gestao.createScheduleItem(admin, {
        date: '2026-12-22',
        title: 'Cronograma Cascata',
      });

      const link = (entityType: string, entityId: string, resourceType: string, resourceId: string) =>
        callApi(handler, {
          method: 'POST',
          url: '/api/resource-links',
          token: adminToken,
          body: { entityType, entityId, resourceType, resourceId },
        });

      const countLinks = () =>
        (appDb.db.prepare(`SELECT COUNT(*) AS total FROM resource_links`).get() as { total: number }).total;

      // 1. Excluir Demanda limpa vínculos
      await link('demand', d1.id, 'note', note.id);
      expect(countLinks()).toBe(1);
      appDb.gestao.deleteDemand(d1.id, admin);
      expect(countLinks()).toBe(0);

      // 2. Excluir Tarefa limpa vínculos (da tarefa e demanda espelhada)
      await link('task', d2.taskId!, 'note', note.id);
      expect(countLinks()).toBe(1);
      appDb.deleteAssignedTask(d2.taskId!, admin);
      expect(countLinks()).toBe(0);

      // 3. Excluir POP limpa vínculos
      await link('pop', pop.id, 'note', note.id);
      expect(countLinks()).toBe(1);
      appDb.gestao.deletePop(pop.id, admin);
      expect(countLinks()).toBe(0);

      // 4. Excluir item de Cronograma limpa vínculos
      await link('schedule_item', sched.id, 'note', note.id);
      expect(countLinks()).toBe(1);
      appDb.gestao.deleteScheduleItem(sched.id, admin);
      expect(countLinks()).toBe(0);

      // 5. Excluir Nota e Arquivo isolado limpa vínculos
      await link('demand', d3.id, 'note', note.id);
      await link('demand', d3.id, 'file', standaloneFile.id);
      expect(countLinks()).toBe(2);
      appDb.deleteNote(note.id, admin);
      expect(countLinks()).toBe(1);
      appDb.deleteSharedFile(admin, standaloneFile.id);
      expect(countLinks()).toBe(0);

      // 6. Excluir Pasta raiz limpa vínculos da raiz, subpastas aninhadas e todos os arquivos descendentes!
      await link('demand', d3.id, 'folder', rootFolder.id);
      await link('demand', d3.id, 'folder', childFolder.id);
      await link('demand', d3.id, 'folder', grandChildFolder.id);
      await link('demand', d3.id, 'file', rootFile.id);
      await link('demand', d3.id, 'file', nestedFile.id);
      expect(countLinks()).toBe(5);

      appDb.deleteSharedFolder(admin, rootFolder.id);
      expect(countLinks()).toBe(0);

      // 7. Excluir usuário limpa links de seus recursos/entidades e preserva link criado por ele em entidade alheia com createdByUserId=null
      const tempUser = appDb.createUser({
        username: 'temp_del',
        displayName: 'Temp User',
        password: '123',
        role: 'gerente',
      });
      const tempToken = signAuthToken({ id: tempUser.id, username: tempUser.username, role: 'gerente' });
      const adminNote = appDb.createNote(admin, { title: 'Nota Admin Permanente', content: 'Fica' });
      const tempNote = appDb.createNote(tempUser, { title: 'Nota Temp', content: 'Vai sumir' });
      await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: tempToken,
        body: { entityType: 'demand', entityId: d3.id, resourceType: 'note', resourceId: adminNote.id },
      });
      await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: tempToken,
        body: { entityType: 'demand', entityId: d3.id, resourceType: 'note', resourceId: tempNote.id },
      });
      expect(countLinks()).toBe(2);

      appDb.deleteUser(tempUser.id);
      expect(countLinks()).toBe(1);
      const d3After = appDb.gestao.listDemands(admin).find((d) => d.id === d3.id)!;
      expect(d3After.resourceLinks).toHaveLength(1);
      expect(d3After.resourceLinks![0].createdByUserId).toBeNull();
      expect(d3After.resourceLinks![0].createdByName).toBe('Usuário removido');
    });
  });

  describe('Segurança RBAC, Anti-IDOR, Contenção de Subárvore, Revogação, Path Traversal e Headers CSP', () => {
    it('bloqueia operador ao tentar vincular arquivo, pasta, nota de terceiros, tarefa alheia, POP ou cronograma', async () => {
      const noteGerente = appDb.createNote(gerente, { title: 'Nota Gerente', content: 'Privada' });
      const noteOpA1 = appDb.createNote(opA1, { title: 'Nota OpA1', content: 'Minha' });
      const noteOpA2 = appDb.createNote(opA2, { title: 'Nota OpA2', content: 'Alheia' });
      const folder = appDb.createSharedFolder(gerente, { name: 'Restrita' });
      const file = createDiskSharedFile(appDb, gerente, {
        folderId: folder.id,
        name: 'doc.txt',
        mimeType: 'text/plain',
        content: 'segredo',
      });

      const dOpA1 = appDb.gestao.createDemand(gerente, {
        title: 'Tarefa OpA1',
        assignedUserId: opA1.id,
      });
      const dOpA2 = appDb.gestao.createDemand(gerente, {
        title: 'Tarefa OpA2',
        assignedUserId: opA2.id,
      });
      const dUnassigned = appDb.gestao.createDemand(gerente, { title: 'Demanda livre' });
      const pop = appDb.gestao.createPop(gerente, { title: 'POP Gerente' });
      const sched = appDb.gestao.createScheduleItem(gerente, {
        date: '2026-12-22',
        title: 'Agenda Gerente',
      });

      // Operador tenta vincular file/folder na própria tarefa -> 403
      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: opA1Token,
            body: {
              entityType: 'task',
              entityId: dOpA1.taskId!,
              resourceType: 'file',
              resourceId: file.id,
            },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: opA1Token,
            body: {
              entityType: 'task',
              entityId: dOpA1.taskId!,
              resourceType: 'folder',
              resourceId: folder.id,
            },
          })
        ).status
      ).toBe(403);

      // Operador tenta vincular nota do gerente ou de outro operador -> 403
      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: opA1Token,
            body: {
              entityType: 'task',
              entityId: dOpA1.taskId!,
              resourceType: 'note',
              resourceId: noteGerente.id,
            },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: opA1Token,
            body: {
              entityType: 'task',
              entityId: dOpA1.taskId!,
              resourceType: 'note',
              resourceId: noteOpA2.id,
            },
          })
        ).status
      ).toBe(403);

      // Operador tenta vincular própria nota em tarefa de outro operador, demanda sem responsável, POP ou cronograma -> 403
      for (const target of [
        { entityType: 'task', entityId: dOpA2.taskId! },
        { entityType: 'demand', entityId: dUnassigned.id },
        { entityType: 'pop', entityId: pop.id },
        { entityType: 'schedule_item', entityId: sched.id },
      ]) {
        const res = await callApi(handler, {
          method: 'POST',
          url: '/api/resource-links',
          token: opA1Token,
          body: {
            ...target,
            resourceType: 'note',
            resourceId: noteOpA1.id,
          },
        });
        expect(res.status).toBe(403);
      }

      // Operador só pode deletar o próprio vínculo; não pode deletar vínculo do gerente
      const mgrLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: dOpA1.id,
          resourceType: 'note',
          resourceId: noteGerente.id,
        },
      });
      const opLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: opA1Token,
        body: {
          entityType: 'task',
          entityId: dOpA1.taskId!,
          resourceType: 'note',
          resourceId: noteOpA1.id,
        },
      });
      expect(opLink.status).toBe(201);

      expect(
        (
          await callApi(handler, {
            method: 'DELETE',
            url: `/api/resource-links/${mgrLink.data.link.id}`,
            token: opA1Token,
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'DELETE',
            url: `/api/resource-links/${opLink.data.link.id}`,
            token: opA1Token,
          })
        ).status
      ).toBe(200);

      // Operador B1 não pode pré-visualizar vínculo da tarefa de OpA1 nem de POP/Cronograma -> 403
      const popLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'pop',
          entityId: pop.id,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${mgrLink.data.link.id}/preview`,
            token: opB1Token,
          })
        ).status
      ).toBe(403);
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${popLink.data.link.id}/preview`,
            token: opA1Token,
          })
        ).status
      ).toBe(403);
    });

    it('enforça RBAC de supervisor em notas, POPs compartilhados/arquivados e revogação após transferência de operador', async () => {
      const noteSupB = appDb.createNote(supB, { title: 'Nota SupB', content: 'Privada B' });
      const noteOpB1 = appDb.createNote(opB1, { title: 'Nota OpB1', content: 'Equipe B' });
      const file = createDiskSharedFile(appDb, gerente, {
        name: 'relatorio.txt',
        mimeType: 'text/plain',
        content: 'dados',
      });

      const demandOpA1 = appDb.gestao.createDemand(gerente, {
        title: 'Demanda Gerente p/ OpA1',
        assignedUserId: opA1.id,
      });

      // SupA não pode vincular nota de SupB nem de OpB1 -> 403
      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: supAToken,
            body: {
              entityType: 'demand',
              entityId: demandOpA1.id,
              resourceType: 'note',
              resourceId: noteSupB.id,
            },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'POST',
            url: '/api/resource-links',
            token: supAToken,
            body: {
              entityType: 'demand',
              entityId: demandOpA1.id,
              resourceType: 'note',
              resourceId: noteOpB1.id,
            },
          })
        ).status
      ).toBe(403);

      // Gerente vincula arquivo na demanda de OpA1
      const linkRes = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demandOpA1.id,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      const linkId = linkRes.data.link.id;

      // Antes da transferência: SupA vê (200), SupB bloqueado (403)
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${linkId}/preview`,
            token: supAToken,
          })
        ).status
      ).toBe(200);
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${linkId}/preview`,
            token: supBToken,
          })
        ).status
      ).toBe(403);

      // Transferir OpA1 de SupA para SupB -> SupA perde acesso imediatamente (403), SupB ganha (200)
      appDb.updateUser(opA1.id, { supervisorId: supB.id });
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${linkId}/preview`,
            token: supAToken,
          })
        ).status
      ).toBe(403);
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${linkId}/preview`,
            token: supBToken,
          })
        ).status
      ).toBe(200);

      // POP compartilhado: SupB pode visualizar, não pode adicionar/remover; se arquivado, perde acesso
      const popSupA = appDb.gestao.createPop(supA, {
        title: 'POP Compartilhado',
        isShared: true,
        status: 'ativo',
      });
      const popLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: supAToken,
        body: {
          entityType: 'pop',
          entityId: popSupA.id,
          resourceType: 'file',
          resourceId: file.id,
        },
      });
      expect(popLink.status).toBe(201);

      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${popLink.data.link.id}/preview`,
            token: supBToken,
          })
        ).status
      ).toBe(200);
      expect(
        (
          await callApi(handler, {
            method: 'DELETE',
            url: `/api/resource-links/${popLink.data.link.id}`,
            token: supBToken,
          })
        ).status
      ).toBe(403);

      appDb.gestao.updatePop(popSupA.id, supA, { status: 'arquivado' });
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${popLink.data.link.id}/preview`,
            token: supBToken,
          })
        ).status
      ).toBe(403);
    });

    it('garante contenção estrita de subárvore em pastas vinculadas, breadcrumbs relativos e bloqueio de fileId divergente', async () => {
      const secretRoot = appDb.createSharedFolder(gerente, { name: 'CofreSecreto' });
      const parentFolder = appDb.createSharedFolder(gerente, {
        name: 'PastaPaiConfidencial',
        parentId: secretRoot.id,
      });
      const linkedFolder = appDb.createSharedFolder(gerente, {
        name: 'PastaVinculada',
        parentId: parentFolder.id,
      });
      const childFolder = appDb.createSharedFolder(gerente, {
        name: 'SubPasta',
        parentId: linkedFolder.id,
      });
      const grandChildFolder = appDb.createSharedFolder(gerente, {
        name: 'NetaPasta',
        parentId: childFolder.id,
      });
      const siblingFolder = appDb.createSharedFolder(gerente, {
        name: 'PastaIrmaSecreta',
        parentId: parentFolder.id,
      });

      const parentSecretFile = createDiskSharedFile(appDb, gerente, {
        folderId: parentFolder.id,
        name: 'pai_secreto.txt',
        mimeType: 'text/plain',
        content: 'SEGREDO PAI',
      });
      const siblingSecretFile = createDiskSharedFile(appDb, gerente, {
        folderId: siblingFolder.id,
        name: 'irma_secreta.txt',
        mimeType: 'text/plain',
        content: 'SEGREDO IRMA',
      });
      const driveRootFile = createDiskSharedFile(appDb, gerente, {
        folderId: null,
        name: 'raiz_drive.txt',
        mimeType: 'text/plain',
        content: 'SEGREDO RAIZ',
      });
      const allowedRootFile = createDiskSharedFile(appDb, gerente, {
        folderId: linkedFolder.id,
        name: 'manual_ok.txt',
        mimeType: 'text/plain',
        content: 'CONTEUDO OK RAIZ',
      });
      const allowedDeepFile = createDiskSharedFile(appDb, gerente, {
        folderId: grandChildFolder.id,
        name: 'profundo_ok.txt',
        mimeType: 'text/plain',
        content: 'CONTEUDO OK PROFUNDO',
      });

      const demand = appDb.gestao.createDemand(gerente, {
        title: 'Executar manual',
        assignedUserId: opA1.id,
      });

      const folderLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demand.id,
          resourceType: 'folder',
          resourceId: linkedFolder.id,
        },
      });
      const folderLinkId = folderLink.data.link.id;

      // 1. Preview da raiz da pasta vinculada: breadcrumbs nunca vazam PastaPaiConfidencial / CofreSecreto
      const rootPrev = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${folderLinkId}/preview`,
        token: opA1Token,
      });
      expect(rootPrev.status).toBe(200);
      expect(rootPrev.data.canOpenInOriginTab).toBe(false);
      expect(rootPrev.data.folder.rootFolder.id).toBe(linkedFolder.id);
      expect(rootPrev.data.folder.breadcrumbs).toEqual([
        { id: linkedFolder.id, name: 'PastaVinculada' },
      ]);
      expect(JSON.stringify(rootPrev.data)).not.toContain('PastaPaiConfidencial');
      expect(JSON.stringify(rootPrev.data)).not.toContain('CofreSecreto');
      expect(rootPrev.data.folder.files[0].folderId).toBeNull();

      // 2. Navegação em subpasta profunda dentro da subárvore -> 200 com breadcrumbs relativos
      const deepPrev = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${folderLinkId}/preview?subFolderId=${grandChildFolder.id}`,
        token: opA1Token,
      });
      expect(deepPrev.status).toBe(200);
      expect(deepPrev.data.folder.breadcrumbs.map((b: any) => b.name)).toEqual([
        'PastaVinculada',
        'SubPasta',
        'NetaPasta',
      ]);
      expect(deepPrev.data.folder.files.map((f: any) => f.id)).toEqual([allowedDeepFile.id]);
      expect(deepPrev.data.folder.files[0].folderId).toBeNull();

      // Gerente vê folderId real no preview (pois canOpenInOriginTab = true)
      const deepPrevMgr = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${folderLinkId}/preview?subFolderId=${grandChildFolder.id}`,
        token: gerenteToken,
      });
      expect(deepPrevMgr.status).toBe(200);
      expect(deepPrevMgr.data.canOpenInOriginTab).toBe(true);
      expect(deepPrevMgr.data.folder.files[0].folderId).toBe(grandChildFolder.id);

      // 3. Escapes de subFolderId fora da subárvore -> 403
      for (const badSubId of [parentFolder.id, secretRoot.id, siblingFolder.id, 'nao-existe']) {
        const res = await callApi(handler, {
          method: 'GET',
          url: `/api/resource-links/${folderLinkId}/preview?subFolderId=${badSubId}`,
          token: opA1Token,
        });
        expect(res.status).toBe(403);
      }

      // 4. Streaming de arquivos na pasta vinculada: sem fileId -> 400; dentro da subárvore -> 200; fora -> 403
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${folderLinkId}/file/view`,
            token: opA1Token,
          })
        ).status
      ).toBe(400);

      const viewAllowedRoot = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${folderLinkId}/file/view?fileId=${allowedRootFile.id}`,
        token: opA1Token,
      });
      expect(viewAllowedRoot.status).toBe(200);
      expect(viewAllowedRoot.rawBuffer.toString('utf-8')).toBe('CONTEUDO OK RAIZ');

      const dlAllowedDeep = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${folderLinkId}/file/download?fileId=${allowedDeepFile.id}`,
        token: opA1Token,
      });
      expect(dlAllowedDeep.status).toBe(200);
      expect(dlAllowedDeep.rawBuffer.toString('utf-8')).toBe('CONTEUDO OK PROFUNDO');

      for (const forbiddenFileId of [
        parentSecretFile.id,
        siblingSecretFile.id,
        driveRootFile.id,
        'inexistente',
      ]) {
        const viewRes = await callApi(handler, {
          method: 'GET',
          url: `/api/resource-links/${folderLinkId}/file/view?fileId=${forbiddenFileId}`,
          token: opA1Token,
        });
        expect(viewRes.status).toBe(403);

        const dlRes = await callApi(handler, {
          method: 'GET',
          url: `/api/resource-links/${folderLinkId}/file/download?fileId=${forbiddenFileId}`,
          token: opA1Token,
        });
        expect(dlRes.status).toBe(403);
      }

      // 5. Link direto de arquivo: ?fileId diferente -> 403; link de nota em /file/view -> 400
      const fileLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demand.id,
          resourceType: 'file',
          resourceId: allowedRootFile.id,
        },
      });
      const fileLinkId = fileLink.data.link.id;

      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${fileLinkId}/file/view?fileId=${parentSecretFile.id}`,
            token: opA1Token,
          })
        ).status
      ).toBe(403);

      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${fileLinkId}/file/view?fileId=${allowedRootFile.id}`,
            token: opA1Token,
          })
        ).status
      ).toBe(200);

      const note = appDb.createNote(gerente, { title: 'Nota', content: 'Texto' });
      const noteLink = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: gerenteToken,
        body: {
          entityType: 'demand',
          entityId: demand.id,
          resourceType: 'note',
          resourceId: note.id,
        },
      });
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${noteLink.data.link.id}/file/view`,
            token: opA1Token,
          })
        ).status
      ).toBe(400);
      expect(
        (
          await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${noteLink.data.link.id}/file/download`,
            token: opA1Token,
          })
        ).status
      ).toBe(400);
    });

    it('protege contra ciclos em shared_folders sem loop infinito', () => {
      const fA = appDb.createSharedFolder(admin, { name: 'CicloA' });
      const fB = appDb.createSharedFolder(admin, { name: 'CicloB', parentId: fA.id });
      // Forçar ciclo no banco
      appDb.db.prepare(`UPDATE shared_folders SET parent_id = ? WHERE id = ?`).run(fB.id, fA.id);

      expect(isFolderInLinkedSubtree(appDb.db, fA.id, fB.id)).toBe(true);
      expect(isFolderInLinkedSubtree(appDb.db, fA.id, 'qualquer-outra')).toBe(false);
    });

    it('bloqueia path traversal, caractere nulo, separadores e escape por symlink (403)', async () => {
      // Testes unitários de resolveSafeUploadFilePath
      for (const malicious of [
        '../secret.txt',
        '..\\secret.txt',
        'sub/file.txt',
        'sub\\file.txt',
        'valid.txt\0.png',
        'C:secret.txt',
        'file.txt::$DATA',
        '..',
        '.',
        'a..b.txt',
        '',
      ]) {
        expect(() => resolveSafeUploadFilePath(appDb.uploadsDir, malicious)).toThrow(
          ResourceLinkError
        );
        try {
          resolveSafeUploadFilePath(appDb.uploadsDir, malicious);
        } catch (err: any) {
          expect(err.status).toBe(403);
        }
      }

      // Teste HTTP: adulteração de storage_path no DB para traversal -> 403
      const outsidePath = path.join(os.tmpdir(), `outside_secret_${Date.now()}.txt`);
      fs.writeFileSync(outsidePath, 'TOP SECRET OUTSIDE UPLOADS');
      try {
        const file = createDiskSharedFile(appDb, admin, {
          name: 'normal.txt',
          mimeType: 'text/plain',
          content: 'ok',
        });
        const demand = appDb.gestao.createDemand(admin, {
          title: 'Teste traversal',
          assignedUserId: opA1.id,
        });
        const link = await callApi(handler, {
          method: 'POST',
          url: '/api/resource-links',
          token: adminToken,
          body: {
            entityType: 'demand',
            entityId: demand.id,
            resourceType: 'file',
            resourceId: file.id,
          },
        });
        const linkId = link.data.link.id;

        appDb.db
          .prepare(`UPDATE shared_files SET storage_path = ? WHERE id = ?`)
          .run(`../${path.basename(outsidePath)}`, file.id);

        const resTraversal = await callApi(handler, {
          method: 'GET',
          url: `/api/resource-links/${linkId}/file/view`,
          token: opA1Token,
        });
        expect(resTraversal.status).toBe(403);

        // Teste de symlink apontando fora de uploadsDir (quando permitido pelo SO)
        const symlinkName = `escape_link_${Date.now()}.txt`;
        const symlinkPath = path.join(appDb.uploadsDir, symlinkName);
        let symlinkCreated = false;
        try {
          fs.symlinkSync(outsidePath, symlinkPath);
          symlinkCreated = true;
        } catch {
          // Windows sem Developer Mode pode recusar symlink sem privilégio elevado
        }

        if (symlinkCreated) {
          appDb.db
            .prepare(`UPDATE shared_files SET storage_path = ? WHERE id = ?`)
            .run(symlinkName, file.id);
          const resSymlink = await callApi(handler, {
            method: 'GET',
            url: `/api/resource-links/${linkId}/file/download`,
            token: opA1Token,
          });
          expect(resSymlink.status).toBe(403);
          fs.unlinkSync(symlinkPath);
        }
      } finally {
        if (fs.existsSync(outsidePath)) fs.unlinkSync(outsidePath);
      }
    });

    it('envia cabeçalhos de segurança obrigatórios e Content-Security-Policy: sandbox em tipos ativos no /file/view', async () => {
      const demand = appDb.gestao.createDemand(admin, {
        title: 'Teste headers segurança',
        assignedUserId: opA1.id,
      });

      const svgFile = createDiskSharedFile(appDb, admin, {
        name: 'Relatório "Q4"; gráfico.svg',
        mimeType: 'image/svg+xml',
        content: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      });
      const htmlFile = createDiskSharedFile(appDb, admin, {
        name: 'pagina.html',
        mimeType: 'text/html',
        content: '<html><body><script>alert(1)</script></body></html>',
      });
      const jsFile = createDiskSharedFile(appDb, admin, {
        name: 'script.js',
        mimeType: 'application/javascript',
        content: 'console.log(1);',
      });
      const txtFile = createDiskSharedFile(appDb, admin, {
        name: 'Relatório Final.txt',
        mimeType: 'text/plain',
        content: 'Texto seguro',
      });

      const createLink = async (fileId: string) => {
        const res = await callApi(handler, {
          method: 'POST',
          url: '/api/resource-links',
          token: adminToken,
          body: {
            entityType: 'demand',
            entityId: demand.id,
            resourceType: 'file',
            resourceId: fileId,
          },
        });
        return res.data.link.id as string;
      };

      const svgLinkId = await createLink(svgFile.id);
      const htmlLinkId = await createLink(htmlFile.id);
      const jsLinkId = await createLink(jsFile.id);
      const txtLinkId = await createLink(txtFile.id);

      // Tipos ativos em /view -> CSP sandbox obrigatório + headers de segurança + Content-Disposition seguro
      for (const activeLinkId of [svgLinkId, htmlLinkId, jsLinkId]) {
        const viewRes = await callApi(handler, {
          method: 'GET',
          url: `/api/resource-links/${activeLinkId}/file/view`,
          token: opA1Token,
        });
        expect(viewRes.status).toBe(200);
        expect(viewRes.headers['cache-control']).toBe(
          'no-store, no-cache, must-revalidate, private'
        );
        expect(viewRes.headers['x-content-type-options']).toBe('nosniff');
        expect(viewRes.headers['referrer-policy']).toBe('no-referrer');
        expect(viewRes.headers['content-security-policy']).toBe('sandbox');
        expect(viewRes.headers['content-disposition']).toMatch(/^inline; filename="/);
        expect(viewRes.headers['content-disposition']).toContain("filename*=UTF-8''");
      }

      // Verificar sanitização de Content-Disposition no SVG com aspas e ponto-e-vírgula
      const svgView = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${svgLinkId}/file/view`,
        token: opA1Token,
      });
      expect(svgView.headers['content-disposition']).toContain(
        'filename="Relatorio _Q4__ grafico.svg"'
      );
      expect(svgView.headers['content-disposition']).toContain(
        `filename*=UTF-8''${encodeURIComponent('Relatório "Q4"; gráfico.svg')}`
      );

      // Texto comum em /view -> sem sandbox, com nosniff/no-store/no-referrer
      const txtView = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${txtLinkId}/file/view`,
        token: opA1Token,
      });
      expect(txtView.status).toBe(200);
      expect(txtView.headers['x-content-type-options']).toBe('nosniff');
      expect(txtView.headers['referrer-policy']).toBe('no-referrer');
      expect(txtView.headers['cache-control']).toBe(
        'no-store, no-cache, must-revalidate, private'
      );
      expect(txtView.headers['content-security-policy']).toBeUndefined();

      // Download -> attachment + RFC 5987 + headers de segurança
      const txtDl = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${txtLinkId}/file/download`,
        token: opA1Token,
      });
      expect(txtDl.status).toBe(200);
      expect(txtDl.headers['content-disposition']).toContain('attachment; filename="Relatorio Final.txt"');
      expect(txtDl.headers['content-disposition']).toContain(
        `filename*=UTF-8''${encodeURIComponent('Relatório Final.txt')}`
      );
      expect(txtDl.headers['x-content-type-options']).toBe('nosniff');
    });

    it('impõe regras de Quarentena em vínculos internos (Admin-only link, bloqueio Operador, read-only Gerente/Supervisor e confirmQuarantine=1)', async () => {
      const { writeBufferToQuarantineFile } = await import('./quarantine.ts');

      // Pasta comum com subpasta de quarentena
      const parentCommon = appDb.createSharedFolder(gerente, { name: 'Raiz Operacional' });
      const normalDoc = createDiskSharedFile(appDb, gerente, {
        folderId: parentCommon.id,
        name: 'ok.txt',
        mimeType: 'text/plain',
        content: 'Documento comum',
      });
      const qFolder = appDb.createSharedFolder(admin, {
        name: 'Quarentena Interna',
        parentId: parentCommon.id,
        isQuarantine: true,
      });

      const ps1Bytes = Buffer.from('Write-Output "quarentena-link"\n', 'utf-8');
      const ps1Storage = `rl_q_${Date.now()}.quarantine`;
      const ps1Meta = writeBufferToQuarantineFile(
        path.join(appDb.quarantineDir, ps1Storage),
        ps1Bytes
      );
      const qPs1 = appDb.createSharedFile(admin, {
        folderId: qFolder.id,
        name: 'diagnostico.ps1',
        originalName: 'diagnostico.ps1',
        storagePath: ps1Storage,
        mimeType: 'application/octet-stream',
        sizeBytes: ps1Meta.size,
        isQuarantined: true,
        sha256: ps1Meta.sha256,
        originalExtension: '.ps1',
      });

      const exeBytes = Buffer.from([0x4d, 0x5a, 0x00, 0x02]);
      const exeStorage = `rl_q_bin_${Date.now()}.quarantine`;
      const exeMeta = writeBufferToQuarantineFile(
        path.join(appDb.quarantineDir, exeStorage),
        exeBytes
      );
      const qExe = appDb.createSharedFile(admin, {
        folderId: qFolder.id,
        name: 'agente.exe',
        originalName: 'agente.exe',
        storagePath: exeStorage,
        mimeType: 'application/octet-stream',
        sizeBytes: exeMeta.size,
        isQuarantined: true,
        sha256: exeMeta.sha256,
        originalExtension: '.exe',
      });

      // Demanda para Gerente vs Demanda atribuída a Operador A1
      const demandGerente = appDb.gestao.createDemand(admin, {
        title: 'Análise Técnica Gestão',
        assignedUserId: gerente.id,
      });
      const demandOp = appDb.gestao.createDemand(admin, {
        title: 'Tarefa do Operador',
        assignedUserId: opA1.id,
        inKanban: true,
      });

      // 1. Gerente e Supervisor NÃO podem vincular item de quarentena diretamente (403)
      for (const token of [gerenteToken, supAToken]) {
        const denied = await callApi(handler, {
          method: 'POST',
          url: '/api/resource-links',
          token,
          body: {
            entityType: 'demand',
            entityId: demandGerente.id,
            resourceType: 'file',
            resourceId: qPs1.id,
          },
        });
        expect(denied.status).toBe(403);
      }

      // 2. Admin NÃO pode vincular item de quarentena em demanda/tarefa atribuída a Operador (403)
      const deniedOpDemand = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: adminToken,
        body: {
          entityType: 'demand',
          entityId: demandOp.id,
          resourceType: 'file',
          resourceId: qPs1.id,
        },
      });
      expect(deniedOpDemand.status).toBe(403);

      // 3. Pasta comum vinculada à demanda do Operador OCULTA subpasta de quarentena e bloqueia stream/preview (403)
      const linkParentRes = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: adminToken,
        body: {
          entityType: 'demand',
          entityId: demandOp.id,
          resourceType: 'folder',
          resourceId: parentCommon.id,
        },
      });
      expect(linkParentRes.status).toBe(201);
      const parentLinkId = linkParentRes.data.link.id;

      const opPreviewParent = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${parentLinkId}/preview`,
        token: opA1Token,
      });
      expect(opPreviewParent.status).toBe(200);
      expect(opPreviewParent.data.folder.folders).toHaveLength(0);
      expect(opPreviewParent.data.folder.files.map((f: any) => f.id)).toEqual([normalDoc.id]);

      // Operador tentando abrir subFolderId=qFolder ou baixar/ver qPs1 -> 403
      const opProbeSub = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${parentLinkId}/preview?subFolderId=${qFolder.id}`,
        token: opA1Token,
      });
      expect(opProbeSub.status).toBe(403);

      const opProbeView = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${parentLinkId}/file/view?fileId=${qPs1.id}`,
        token: opA1Token,
      });
      expect(opProbeView.status).toBe(403);

      const opProbeDl = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${parentLinkId}/file/download?fileId=${qPs1.id}&confirmQuarantine=1`,
        token: opA1Token,
      });
      expect(opProbeDl.status).toBe(403);

      // 4. Admin vincula pasta de quarentena à demanda da gestão (Gerente) -> 201
      const linkQRes = await callApi(handler, {
        method: 'POST',
        url: '/api/resource-links',
        token: adminToken,
        body: {
          entityType: 'demand',
          entityId: demandGerente.id,
          resourceType: 'folder',
          resourceId: qFolder.id,
        },
      });
      expect(linkQRes.status).toBe(201);
      const qLinkId = linkQRes.data.link.id;

      // Gerente pode pré-visualizar e ler texto puro do .ps1, recebe 415 no .exe e 403 no download
      const gerPreview = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${qLinkId}/preview`,
        token: gerenteToken,
      });
      expect(gerPreview.status).toBe(200);
      const previewPs1 = gerPreview.data.folder.files.find((f: any) => f.id === qPs1.id);
      expect(previewPs1.isQuarantined).toBe(true);
      expect(previewPs1.canDownload).toBe(false);
      expect(previewPs1.previewType).toBe('text');

      const gerViewPs1 = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${qLinkId}/file/view?fileId=${qPs1.id}`,
        token: gerenteToken,
      });
      expect(gerViewPs1.status).toBe(200);
      expect(gerViewPs1.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(gerViewPs1.headers['x-content-type-options']).toBe('nosniff');
      expect(gerViewPs1.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
      expect(gerViewPs1.rawBuffer.equals(ps1Bytes)).toBe(true);

      const gerViewExe = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${qLinkId}/file/view?fileId=${qExe.id}`,
        token: gerenteToken,
      });
      expect(gerViewExe.status).toBe(415);

      const gerDlDenied = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${qLinkId}/file/download?fileId=${qPs1.id}&confirmQuarantine=1`,
        token: gerenteToken,
      });
      expect(gerDlDenied.status).toBe(403);

      // Admin precisa de ?confirmQuarantine=1 para baixar o arquivo vinculado em quarentena
      const adminDlNoConfirm = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${qLinkId}/file/download?fileId=${qPs1.id}`,
        token: adminToken,
      });
      expect(adminDlNoConfirm.status).toBe(400);

      const adminDlConfirm = await callApi(handler, {
        method: 'GET',
        url: `/api/resource-links/${qLinkId}/file/download?fileId=${qPs1.id}&confirmQuarantine=1`,
        token: adminToken,
      });
      expect(adminDlConfirm.status).toBe(200);
      expect(adminDlConfirm.headers['content-type']).toBe('application/octet-stream');
      expect(adminDlConfirm.headers['x-content-type-options']).toBe('nosniff');
      expect(adminDlConfirm.headers['content-disposition']).toContain('diagnostico.ps1');
      expect(adminDlConfirm.rawBuffer.equals(ps1Bytes)).toBe(true);
    });
  });
});
