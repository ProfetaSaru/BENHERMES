import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach } from 'vitest';
import { AppDatabase, type PublicUser } from './db.ts';
import { GestaoDb } from './gestaoDb.ts';
import { createApiHandler } from './apiRouter.ts';
import { signAuthToken } from './auth.ts';
import {
  backfillTaskDemandSync,
  clampTaskDescription,
  clampTaskTitle,
  mapDemandStatusToTaskStatus,
  mapTaskStatusToDemand,
  runInTransaction,
} from './taskDemandSync.ts';
import {
  DEFAULT_SYNCED_TASK_DURATION_MINUTES,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from '../src/types/assignedTask.ts';

function callApi(
  handler: ReturnType<typeof createApiHandler>,
  options: {
    method: string;
    url: string;
    body?: any;
    token?: string;
  }
): Promise<{ status: number; data: any }> {
  return new Promise((resolve) => {
    const req: any = {
      method: options.method,
      url: options.url,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      socket: { remoteAddress: '127.0.0.1' },
      body: options.body,
    };

    const res: any = {
      statusCode: 200,
      setHeader() {},
      end(payload?: string) {
        resolve({
          status: this.statusCode,
          data: payload ? JSON.parse(payload) : null,
        });
      },
    };

    void handler(req, res);
  });
}

describe('Sincronização Bidirecional Tarefas <-> Gestão (taskDemandSync)', () => {
  describe('Helpers puros de mapeamento e clamping', () => {
    it('clampTaskTitle apara espaços, limita a 120 caracteres e usa fallback "Demanda"', () => {
      expect(clampTaskTitle('  Revisar fila  ')).toBe('Revisar fila');
      expect(clampTaskTitle('   ')).toBe('Demanda');
      expect(clampTaskTitle('')).toBe('Demanda');
      const longTitle = 'A'.repeat(160);
      const clamped = clampTaskTitle(longTitle);
      expect(clamped.length).toBe(TASK_TITLE_MAX_LENGTH);
      expect(clamped).toBe('A'.repeat(TASK_TITLE_MAX_LENGTH));
    });

    it('clampTaskDescription apara espaços e limita a 2000 caracteres', () => {
      expect(clampTaskDescription('  Descrição normal  ')).toBe('Descrição normal');
      const longDesc = 'B'.repeat(2500);
      const clamped = clampTaskDescription(longDesc);
      expect(clamped.length).toBe(TASK_DESCRIPTION_MAX_LENGTH);
      expect(clamped).toBe('B'.repeat(TASK_DESCRIPTION_MAX_LENGTH));
    });

    it('mapTaskStatusToDemand mapeia todos os estados preservando backlog quando aplicável', () => {
      expect(mapTaskStatusToDemand('pendente')).toEqual({ status: 'aberta', kanbanColumn: 'todo' });
      expect(mapTaskStatusToDemand('pendente', 'backlog')).toEqual({
        status: 'aberta',
        kanbanColumn: 'backlog',
      });
      expect(mapTaskStatusToDemand('pendente', 'in_progress')).toEqual({
        status: 'aberta',
        kanbanColumn: 'todo',
      });
      expect(mapTaskStatusToDemand('em_execucao', 'backlog')).toEqual({
        status: 'em_andamento',
        kanbanColumn: 'in_progress',
      });
      expect(mapTaskStatusToDemand('completo', 'in_progress')).toEqual({
        status: 'concluida',
        kanbanColumn: 'done',
      });
    });

    it('mapDemandStatusToTaskStatus mapeia corretamente todos os estados de demanda', () => {
      expect(mapDemandStatusToTaskStatus('aberta')).toBe('pendente');
      expect(mapDemandStatusToTaskStatus('bloqueada')).toBe('pendente');
      expect(mapDemandStatusToTaskStatus('em_andamento')).toBe('em_execucao');
      expect(mapDemandStatusToTaskStatus('em_revisao')).toBe('em_execucao');
      expect(mapDemandStatusToTaskStatus('concluida')).toBe('completo');
    });
  });

  describe('Integração bidirecional em AppDatabase + GestaoDb + HTTP API', () => {
    let appDb: AppDatabase;
    let handler: ReturnType<typeof createApiHandler>;
    let admin: PublicUser;
    let gerente: PublicUser;
    let supA: PublicUser;
    let opA1: PublicUser;
    let opA2: PublicUser;

    beforeEach(() => {
      appDb = new AppDatabase(':memory:');
      handler = createApiHandler(appDb, { enforceIp: false });
      admin = appDb.listUsers().find((u) => u.role === 'admin')!;
      gerente = appDb.createUser({
        username: 'gerente_sync',
        displayName: 'Gerente Sync',
        password: '123',
        role: 'gerente',
      });
      supA = appDb.createUser({
        username: 'sup_sync',
        displayName: 'Supervisor Sync',
        password: '123',
        role: 'supervisor',
      });
      opA1 = appDb.createUser({
        username: 'op_sync1',
        displayName: 'Operador Sync 1',
        password: '123',
        role: 'operador',
        supervisorId: supA.id,
      });
      opA2 = appDb.createUser({
        username: 'op_sync2',
        displayName: 'Operador Sync 2',
        password: '123',
        role: 'operador',
        supervisorId: supA.id,
      });
    });

    it('Tarefa -> Demanda: cria, atualiza, transiciona e exclui preservando cronograma', () => {
      const task = appDb.createAssignedTask(supA, {
        title: 'Auditar planilhas do turno',
        description: 'Conferir divergências',
        durationMinutes: 45,
        assigneeId: opA1.id,
      });

      expect(task.demandId).toBeTruthy();

      const demands = appDb.gestao.listDemands(supA);
      expect(demands).toHaveLength(1);
      const demand = demands[0];
      expect(demand.id).toBe(task.demandId);
      expect(demand.taskId).toBe(task.id);
      expect(demand.title).toBe('Auditar planilhas do turno');
      expect(demand.description).toBe('Conferir divergências');
      expect(demand.status).toBe('aberta');
      expect(demand.kanbanColumn).toBe('todo');
      expect(demand.inKanban).toBe(false);
      expect(demand.difficulty).toBe('medio');
      expect(demand.priority).toBe('medio');
      expect(demand.startDate).toBeNull();
      expect(demand.dueDate).toBeNull();
      expect(demand.ownerUserId).toBe(supA.id);
      expect(demand.assignedUserId).toBe(opA1.id);

      // Vincular item de cronograma para validar ON DELETE SET NULL
      const sched = appDb.gestao.createScheduleItem(supA, {
        userId: opA1.id,
        date: '2026-12-15',
        title: 'Executar auditoria',
        demandId: demand.id,
      });
      expect(sched.demandId).toBe(demand.id);

      // Atualizar apenas durationMinutes não deve alterar updated_at da demanda
      appDb.db
        .prepare(`UPDATE gestao_demands SET updated_at = ? WHERE id = ?`)
        .run('2025-01-01T00:00:00.000Z', demand.id);
      appDb.updateAssignedTask(task.id, supA, { durationMinutes: 90 });
      const demandAfterDurationOnly = appDb.gestao.listDemands(supA)[0];
      expect(demandAfterDurationOnly.updatedAt).toBe('2025-01-01T00:00:00.000Z');

      // Editar título, descrição e responsável em Tarefas reflete em Gestão
      appDb.updateAssignedTask(task.id, supA, {
        title: 'Auditar planilhas atualizadas',
        description: 'Nova descrição detalhada',
        assigneeId: opA2.id,
      });
      const demandAfterEdit = appDb.gestao.listDemands(supA)[0];
      expect(demandAfterEdit.title).toBe('Auditar planilhas atualizadas');
      expect(demandAfterEdit.description).toBe('Nova descrição detalhada');
      expect(demandAfterEdit.assignedUserId).toBe(opA2.id);

      // Operador avança pendente -> em_execucao -> completo
      appDb.updateAssignedTask(task.id, opA2, { status: 'em_execucao' });
      const demandInProgress = appDb.gestao.listDemands(supA)[0];
      expect(demandInProgress.status).toBe('em_andamento');
      expect(demandInProgress.kanbanColumn).toBe('in_progress');
      expect(demandInProgress.completedAt).toBeNull();

      const completedTask = appDb.updateAssignedTask(task.id, opA2, { status: 'completo' });
      const demandDone = appDb.gestao.listDemands(supA)[0];
      expect(demandDone.status).toBe('concluida');
      expect(demandDone.kanbanColumn).toBe('done');
      expect(demandDone.completedAt).toBe(completedTask.completedAt);

      // Excluir tarefa remove a demanda vinculada e mantém cronograma com demandId = null
      appDb.deleteAssignedTask(task.id, supA);
      expect(appDb.gestao.listDemands(admin)).toHaveLength(0);
      const schedAfter = appDb.gestao.listScheduleItems(supA, { date: '2026-12-15' });
      expect(schedAfter).toHaveLength(1);
      expect(schedAfter[0].demandId).toBeNull();
    });

    it('Demanda -> Tarefa: cria, atualiza, move Kanban, cancela/remove responsável e recria, e exclui sem órfãos', () => {
      // Demanda sem responsável NÃO cria tarefa
      const unassigned = appDb.gestao.createDemand(admin, {
        title: 'Demanda sem responsável',
      });
      expect(unassigned.taskId).toBeNull();
      expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(0);

      // Atribuir responsável posteriormente cria tarefa com durationMinutes = 30
      const assigned = appDb.gestao.updateDemand(unassigned.id, admin, {
        assignedUserId: opA1.id,
        description: 'Descrição inicial',
        inKanban: true,
      });
      expect(assigned.taskId).toBeTruthy();

      const syncedTask = appDb.getAssignedTaskById(assigned.taskId!)!;
      expect(syncedTask.demandId).toBe(assigned.id);
      expect(syncedTask.durationMinutes).toBe(DEFAULT_SYNCED_TASK_DURATION_MINUTES);
      expect(syncedTask.status).toBe('pendente');
      expect(syncedTask.assigneeId).toBe(opA1.id);
      expect(syncedTask.createdById).toBe(admin.id);

      // Personalizar duração em Tarefas (75 min) e editar demanda -> preserva duração e criador
      appDb.updateAssignedTask(syncedTask.id, admin, { durationMinutes: 75 });
      const originalCreatedAt = appDb.getAssignedTaskById(syncedTask.id)!.createdAt;

      appDb.gestao.updateDemand(assigned.id, admin, {
        title: 'Demanda renomeada',
        description: 'Descrição atualizada',
        assignedUserId: opA2.id,
      });
      const updatedTask = appDb.getAssignedTaskById(syncedTask.id)!;
      expect(updatedTask.title).toBe('Demanda renomeada');
      expect(updatedTask.description).toBe('Descrição atualizada');
      expect(updatedTask.assigneeId).toBe(opA2.id);
      expect(updatedTask.durationMinutes).toBe(75);
      expect(updatedTask.createdById).toBe(admin.id);
      expect(updatedTask.createdAt).toBe(originalCreatedAt);

      // Mover no Kanban: in_progress -> review -> done -> backlog
      appDb.gestao.updateDemandKanban(assigned.id, admin, { kanbanColumn: 'in_progress' });
      expect(appDb.getAssignedTaskById(syncedTask.id)!.status).toBe('em_execucao');

      appDb.gestao.updateDemandKanban(assigned.id, admin, { kanbanColumn: 'review' });
      expect(appDb.getAssignedTaskById(syncedTask.id)!.status).toBe('em_execucao');

      const doneDemand = appDb.gestao.updateDemandKanban(assigned.id, admin, {
        kanbanColumn: 'done',
      });
      const doneTask = appDb.getAssignedTaskById(syncedTask.id)!;
      expect(doneTask.status).toBe('completo');
      expect(doneTask.completedAt).toBe(doneDemand.completedAt);

      appDb.gestao.updateDemandKanban(assigned.id, admin, { kanbanColumn: 'backlog' });
      const reopenedTask = appDb.getAssignedTaskById(syncedTask.id)!;
      expect(reopenedTask.status).toBe('pendente');
      expect(reopenedTask.completedAt).toBeNull();

      // Cancelar demanda remove tarefa espelhada
      const cancelled = appDb.gestao.updateDemand(assigned.id, admin, { status: 'cancelada' });
      expect(cancelled.taskId).toBeNull();
      expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(0);

      // Reabrir demanda cancelada com responsável recria tarefa espelhada
      const reopened = appDb.gestao.updateDemand(assigned.id, admin, { status: 'aberta' });
      expect(reopened.taskId).toBeTruthy();
      expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(1);
      expect(appDb.getAssignedTaskById(reopened.taskId!)!.durationMinutes).toBe(30);

      // Remover responsável (null) remove tarefa espelhada
      const cleared = appDb.gestao.updateDemand(assigned.id, admin, { assignedUserId: null });
      expect(cleared.taskId).toBeNull();
      expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(0);

      // Reatribuir e excluir demanda remove ambos (sem tarefa órfã que recrie demanda zumbi)
      const reassigned = appDb.gestao.updateDemand(assigned.id, admin, {
        assignedUserId: opA1.id,
      });
      expect(reassigned.taskId).toBeTruthy();

      appDb.gestao.deleteDemand(assigned.id, admin);
      expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(0);
      expect(appDb.gestao.listDemands(admin)).toHaveLength(0);

      // Rodar backfill novamente não cria nenhuma demanda zumbi
      backfillTaskDemandSync(appDb.db);
      expect(appDb.gestao.listDemands(admin)).toHaveLength(0);
      expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(0);
    });

    it('preserva em_revisao, bloqueada e backlog quando o status da tarefa não mudou', () => {
      // 1. Demanda em em_revisao (tarefa: em_execucao)
      const dReview = appDb.gestao.createDemand(admin, {
        title: 'Revisar contrato',
        status: 'em_revisao',
        inKanban: true,
        assignedUserId: opA1.id,
      });
      expect(dReview.kanbanColumn).toBe('review');
      expect(appDb.getAssignedTaskById(dReview.taskId!)!.status).toBe('em_execucao');

      appDb.updateAssignedTask(dReview.taskId!, admin, {
        title: 'Revisar contrato v2',
        status: 'em_execucao', // mesmo status da tarefa
      });
      const afterReviewEdit = appDb.gestao.listDemands(admin).find((d) => d.id === dReview.id)!;
      expect(afterReviewEdit.title).toBe('Revisar contrato v2');
      expect(afterReviewEdit.status).toBe('em_revisao');
      expect(afterReviewEdit.kanbanColumn).toBe('review');

      // 2. Demanda bloqueada (tarefa: pendente)
      const dBlocked = appDb.gestao.createDemand(admin, {
        title: 'Aguardando acesso',
        status: 'bloqueada',
        assignedUserId: opA1.id,
      });
      expect(appDb.getAssignedTaskById(dBlocked.taskId!)!.status).toBe('pendente');

      appDb.updateAssignedTask(dBlocked.taskId!, admin, {
        description: 'Cobrar TI novamente',
      });
      const afterBlockedEdit = appDb.gestao.listDemands(admin).find((d) => d.id === dBlocked.id)!;
      expect(afterBlockedEdit.status).toBe('bloqueada');
      expect(afterBlockedEdit.description).toBe('Cobrar TI novamente');

      // 3. Demanda aberta na coluna backlog (tarefa: pendente)
      const dBacklog = appDb.gestao.createDemand(admin, {
        title: 'Ideia futura',
        inKanban: true,
        kanbanColumn: 'backlog',
        assignedUserId: opA1.id,
      });
      expect(dBacklog.status).toBe('aberta');
      expect(dBacklog.kanbanColumn).toBe('backlog');

      appDb.updateAssignedTask(dBacklog.taskId!, admin, {
        title: 'Ideia futura refinada',
      });
      const afterBacklogEdit = appDb.gestao.listDemands(admin).find((d) => d.id === dBacklog.id)!;
      expect(afterBacklogEdit.title).toBe('Ideia futura refinada');
      expect(afterBacklogEdit.status).toBe('aberta');
      expect(afterBacklogEdit.kanbanColumn).toBe('backlog');
    });

    it('não altera assigned_tasks.updated_at em edições apenas de ordem/checklist/metadados no Kanban', () => {
      const demand = appDb.gestao.createDemand(admin, {
        title: 'Card do Kanban',
        inKanban: true,
        assignedUserId: opA1.id,
      });
      const taskId = demand.taskId!;
      const frozenTimestamp = '2025-05-10T12:00:00.000Z';
      appDb.db
        .prepare(`UPDATE assigned_tasks SET updated_at = ? WHERE id = ?`)
        .run(frozenTimestamp, taskId);

      // Editar ordem e checklist no Kanban
      appDb.gestao.updateDemandKanban(demand.id, admin, {
        kanbanOrder: 5,
        checklist: [
          { id: 'c1', text: 'Etapa 1', done: false },
          { id: 'c2', text: 'Etapa 2', done: true },
        ],
      });
      expect(appDb.getAssignedTaskById(taskId)!.updatedAt).toBe(frozenTimestamp);

      // Editar prioridade, dificuldade, tags e prazo na demanda
      appDb.gestao.updateDemand(demand.id, admin, {
        priority: 'alta',
        difficulty: 'critica',
        tags: ['urgente'],
        dueDate: '2026-12-30',
      });
      expect(appDb.getAssignedTaskById(taskId)!.updatedAt).toBe(frozenTimestamp);

      // Agora mudar status para em_andamento -> DEVE atualizar updated_at
      appDb.gestao.updateDemandKanban(demand.id, admin, { kanbanColumn: 'in_progress' });
      const updated = appDb.getAssignedTaskById(taskId)!;
      expect(updated.status).toBe('em_execucao');
      expect(updated.updatedAt).not.toBe(frozenTimestamp);
    });

    it('aplica clamping sem truncar título >120 chars da demanda em atualizações de status ou duração', () => {
      const longTitle = 'T'.repeat(155);
      const longDesc = 'D'.repeat(2300);

      const demand = appDb.gestao.createDemand(supA, {
        title: longTitle,
        description: longDesc,
        assignedUserId: opA1.id,
      });

      const task = appDb.getAssignedTaskById(demand.taskId!)!;
      expect(task.title).toBe('T'.repeat(TASK_TITLE_MAX_LENGTH));
      expect(task.description).toBe('D'.repeat(TASK_DESCRIPTION_MAX_LENGTH));

      // Operador altera apenas status -> título e descrição completos da demanda ficam intactos
      appDb.updateAssignedTask(task.id, opA1, { status: 'em_execucao' });
      appDb.updateAssignedTask(task.id, opA1, { status: 'completo' });

      let refreshedDemand = appDb.gestao.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(refreshedDemand.title).toBe(longTitle);
      expect(refreshedDemand.description).toBe(longDesc);
      expect(refreshedDemand.status).toBe('concluida');
      expect(refreshedDemand.kanbanColumn).toBe('done');

      // Supervisor altera duração mantendo o mesmo título clamped -> demanda continua intacta
      appDb.updateAssignedTask(task.id, supA, {
        title: task.title,
        description: task.description,
        durationMinutes: 60,
      });
      refreshedDemand = appDb.gestao.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(refreshedDemand.title).toBe(longTitle);
      expect(refreshedDemand.description).toBe(longDesc);

      // Supervisor edita explicitamente para um novo título -> demanda atualiza
      appDb.updateAssignedTask(task.id, supA, { title: 'Título curto definitivo' });
      refreshedDemand = appDb.gestao.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(refreshedDemand.title).toBe('Título curto definitivo');
    });

    it('permite auto-atribuição de gerente e supervisor na Gestão e sincroniza corretamente com Tarefas', () => {
      const dGer = appDb.gestao.createDemand(gerente, {
        title: 'Revisar metas mensais',
        assignedUserId: gerente.id,
      });
      expect(dGer.taskId).toBeTruthy();

      const gerTasks = appDb.getAssignedTasksForUser(gerente, { scope: 'mine' });
      expect(gerTasks.map((t) => t.id)).toContain(dGer.taskId);

      // Gerente pode executar e concluir a própria tarefa sincronizada
      appDb.updateAssignedTask(dGer.taskId!, gerente, { status: 'completo' });
      expect(appDb.gestao.listDemands(gerente).find((d) => d.id === dGer.id)!.status).toBe(
        'concluida'
      );

      // Supervisor auto-atribuindo na Gestão
      const dSup = appDb.gestao.createDemand(supA, {
        title: 'Conferir escala da equipe',
        assignedUserId: supA.id,
      });
      expect(dSup.taskId).toBeTruthy();
      expect(appDb.getAssignedTasksForUser(supA, { scope: 'mine' }).map((t) => t.id)).toContain(
        dSup.taskId
      );
      appDb.updateAssignedTask(dSup.taskId!, supA, { durationMinutes: 50, status: 'em_execucao' });
      expect(appDb.gestao.listDemands(supA).find((d) => d.id === dSup.id)!.status).toBe(
        'em_andamento'
      );
    });

    it('operador recebe 403 em /api/gestao/* mas conclui tarefa sincronizada via /api/tasks atualizando a demanda', async () => {
      const supToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });
      const opToken = signAuthToken({ id: opA1.id, username: opA1.username, role: 'operador' });

      // Supervisor cria demanda na Gestão atribuída ao operador
      const createDemandRes = await callApi(handler, {
        method: 'POST',
        url: '/api/gestao/demands',
        token: supToken,
        body: {
          title: 'Tratar chamados críticos',
          description: 'Prioridade máxima',
          inKanban: true,
          assignedUserId: opA1.id,
        },
      });
      expect(createDemandRes.status).toBe(201);
      const demand = createDemandRes.data.demand;
      expect(demand.taskId).toBeTruthy();

      // Operador é bloqueado com 403 em todas as rotas de /api/gestao/*
      for (const req of [
        { method: 'GET', url: '/api/gestao/overview' },
        { method: 'GET', url: '/api/gestao/demands' },
        { method: 'PUT', url: `/api/gestao/demands/${demand.id}/kanban`, body: { kanbanColumn: 'done' } },
        { method: 'GET', url: '/api/gestao/rota-desconhecida' },
      ]) {
        const blocked = await callApi(handler, { ...req, token: opToken });
        expect(blocked.status).toBe(403);
      }

      // Operador vê a tarefa em /api/tasks e avança pendente -> em_execucao -> completo
      const tasksRes = await callApi(handler, {
        method: 'GET',
        url: '/api/tasks',
        token: opToken,
      });
      expect(tasksRes.status).toBe(200);
      expect(tasksRes.data.tasks).toHaveLength(1);
      expect(tasksRes.data.tasks[0].id).toBe(demand.taskId);

      const startRes = await callApi(handler, {
        method: 'PATCH',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
        body: { status: 'em_execucao' },
      });
      expect(startRes.status).toBe(200);

      const completeRes = await callApi(handler, {
        method: 'PATCH',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
        body: { status: 'completo' },
      });
      expect(completeRes.status).toBe(200);

      // Supervisor verifica demanda concluída na Gestão
      const listDemandsRes = await callApi(handler, {
        method: 'GET',
        url: '/api/gestao/demands',
        token: supToken,
      });
      expect(listDemandsRes.status).toBe(200);
      expect(listDemandsRes.data.demands[0].status).toBe('concluida');
      expect(listDemandsRes.data.demands[0].kanbanColumn).toBe('done');
      expect(listDemandsRes.data.demands[0].completedAt).toBe(completeRes.data.task.completedAt);
    });

    it('garante atomicidade transacional (rollback completo em caso de erro no meio da sincronização)', () => {
      // 1. Reentrância e rollback de runInTransaction
      expect(() =>
        runInTransaction(appDb.db, () => {
          appDb.gestao.createDemand(admin, { title: 'Demanda externa' });
          runInTransaction(appDb.db, () => {
            appDb.gestao.createDemand(admin, { title: 'Demanda interna' });
            throw new Error('Falha simulada interna');
          });
        })
      ).toThrow('Falha simulada interna');
      expect(appDb.gestao.listDemands(admin)).toHaveLength(0);

      // 2. Falha ao inserir em assigned_tasks durante createDemand faz rollback da demanda
      appDb.db.exec(`
        CREATE TRIGGER trg_fail_task_insert
        BEFORE INSERT ON assigned_tasks
        BEGIN
          SELECT RAISE(ABORT, 'simulated_task_insert_failure');
        END;
      `);

      try {
        expect(() =>
          appDb.gestao.createDemand(admin, {
            title: 'Não deve persistir parcialmente',
            assignedUserId: opA1.id,
          })
        ).toThrow(/simulated_task_insert_failure/);

        // Nenhuma demanda órfã foi gravada
        expect(appDb.gestao.listDemands(admin)).toHaveLength(0);
        expect(appDb.getAssignedTasksForUser(admin)).toHaveLength(0);
      } finally {
        appDb.db.exec(`DROP TRIGGER IF EXISTS trg_fail_task_insert;`);
      }

      // 3. Falha ao atualizar gestao_demands durante updateAssignedTask faz rollback da tarefa
      const task = appDb.createAssignedTask(supA, {
        title: 'Tarefa atômica',
        durationMinutes: 30,
        assigneeId: opA1.id,
      });

      appDb.db.exec(`
        CREATE TRIGGER trg_fail_demand_update
        BEFORE UPDATE ON gestao_demands
        BEGIN
          SELECT RAISE(ABORT, 'simulated_demand_update_failure');
        END;
      `);

      try {
        expect(() =>
          appDb.updateAssignedTask(task.id, supA, { title: 'Novo título que deve falhar' })
        ).toThrow(/simulated_demand_update_failure/);

        // A tarefa manteve o título original (rollback completo)
        expect(appDb.getAssignedTaskById(task.id)!.title).toBe('Tarefa atômica');
        expect(appDb.gestao.listDemands(supA)[0].title).toBe('Tarefa atômica');
      } finally {
        appDb.db.exec(`DROP TRIGGER IF EXISTS trg_fail_demand_update;`);
      }
    });

    it('sincroniza status de tarefa com quadro Kanban customizado usando mapped_status das colunas', async () => {
      const supToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });
      const opToken = signAuthToken({ id: opA1.id, username: opA1.username, role: 'operador' });

      // Quadro 1: possui duas colunas em_andamento ('triagem_ativa' e 'desenvolvimento') e uma 'concluida'
      const customBoard = appDb.gestao.createKanbanBoard(supA, {
        title: 'Fluxo Engenharia',
        columns: [
          { title: 'Entrada', mappedStatus: 'aberta', color: 'slate' },
          { title: 'Triagem Ativa', mappedStatus: 'em_andamento', color: 'blue' },
          { title: 'Desenvolvimento', mappedStatus: 'em_andamento', color: 'amber' },
          { title: 'Entregue', mappedStatus: 'concluida', color: 'emerald' },
        ],
      });
      const [colEntrada, colTriagem, colDev, colEntregue] = customBoard.columns;

      const demand = appDb.gestao.createDemand(supA, {
        title: 'Demanda em quadro customizado',
        inKanban: true,
        kanbanBoardId: customBoard.id,
        kanbanColumn: colEntrada.id,
        assignedUserId: opA1.id,
      });
      expect(demand.status).toBe('aberta');
      expect(demand.taskId).toBeTruthy();

      // Operador inicia tarefa -> move para primeira coluna compatível com em_andamento ('Triagem Ativa')
      const startRes = await callApi(handler, {
        method: 'PATCH',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
        body: { status: 'em_execucao' },
      });
      expect(startRes.status).toBe(200);
      let currentDemand = appDb.gestao.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(currentDemand.status).toBe('em_andamento');
      expect(currentDemand.kanbanColumn).toBe(colTriagem.id);

      // Move card para a segunda coluna com mapped_status='em_andamento' ('Desenvolvimento')
      appDb.gestao.updateDemandKanban(demand.id, supA, { kanbanColumn: colDev.id });
      // Atualizar status da tarefa mantendo em_execucao -> preserva a coluna atual 'Desenvolvimento'
      appDb.updateAssignedTask(demand.taskId!, supA, { status: 'em_execucao' });
      currentDemand = appDb.gestao.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(currentDemand.kanbanColumn).toBe(colDev.id);

      // Operador conclui tarefa -> move para 'Entregue' (mappedStatus: 'concluida')
      const completeRes = await callApi(handler, {
        method: 'PATCH',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
        body: { status: 'completo' },
      });
      expect(completeRes.status).toBe(200);
      currentDemand = appDb.gestao.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(currentDemand.status).toBe('concluida');
      expect(currentDemand.kanbanColumn).toBe(colEntregue.id);

      // Quadro 2: sem nenhuma coluna com mapped_status='concluida' -> mantém coluna atual para nunca perder o card
      const boardWithoutDone = appDb.gestao.createKanbanBoard(supA, {
        title: 'Fluxo Sem Concluído',
        columns: [
          { title: 'Backlog Custom', mappedStatus: 'aberta' },
          { title: 'Execução Custom', mappedStatus: 'em_andamento' },
        ],
      });
      const dNoDone = appDb.gestao.createDemand(supA, {
        title: 'Card sem coluna concluida',
        inKanban: true,
        kanbanBoardId: boardWithoutDone.id,
        kanbanColumn: boardWithoutDone.columns[1].id,
        assignedUserId: opA1.id,
      });

      const finishNoDone = await callApi(handler, {
        method: 'PATCH',
        url: `/api/tasks/${dNoDone.taskId}`,
        token: supToken,
        body: { status: 'completo' },
      });
      expect(finishNoDone.status).toBe(200);
      const refreshedNoDone = appDb.gestao.listDemands(supA).find((d) => d.id === dNoDone.id)!;
      expect(refreshedNoDone.status).toBe('concluida');
      expect(refreshedNoDone.kanbanColumn).toBe(boardWithoutDone.columns[1].id);
      expect(refreshedNoDone.completedAt).toBeTruthy();
    });

    it('sincroniza envio e troca de quadro Kanban via /api/gestao/demands/:id/kanban com /api/tasks', async () => {
      const supToken = signAuthToken({ id: supA.id, username: supA.username, role: supA.role });
      const opToken = signAuthToken({ id: opA1.id, username: opA1.username, role: opA1.role });

      // Cria dois quadros customizados
      const board1Res = await callApi(handler, {
        method: 'POST',
        url: '/api/gestao/kanban/boards',
        token: supToken,
        body: {
          title: 'Quadro Nível 1',
          isShared: true,
          columns: [
            { title: 'Entrada N1', mappedStatus: 'aberta' },
            { title: 'Execução N1', mappedStatus: 'em_andamento' },
            { title: 'Fim N1', mappedStatus: 'concluida' },
          ],
        },
      });
      expect(board1Res.status).toBe(201);
      const board1 = board1Res.data.board;

      const board2Res = await callApi(handler, {
        method: 'POST',
        url: '/api/gestao/kanban/boards',
        token: supToken,
        body: {
          title: 'Quadro Escalonado',
          isShared: true,
          columns: [
            { title: 'Recebido', mappedStatus: 'aberta' },
            { title: 'Tratativa Especial', mappedStatus: 'em_andamento' },
            { title: 'Finalizado', mappedStatus: 'concluida' },
          ],
        },
      });
      expect(board2Res.status).toBe(201);
      const board2 = board2Res.data.board;

      // Cria demanda inicialmente fora do Kanban
      const createRes = await callApi(handler, {
        method: 'POST',
        url: '/api/gestao/demands',
        token: supToken,
        body: {
          title: 'Caso complexo de cliente',
          assignedUserId: opA1.id,
          inKanban: false,
        },
      });
      expect(createRes.status).toBe(201);
      const demand = createRes.data.demand;

      // Tarefa inicialmente sem metadados Kanban
      const taskInitialRes = await callApi(handler, {
        method: 'GET',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
      });
      expect(taskInitialRes.status).toBe(200);
      expect(taskInitialRes.data.task.kanban).toBeNull();

      // Envia demanda para Quadro Nível 1 na coluna Execução N1
      const sendRes = await callApi(handler, {
        method: 'PUT',
        url: `/api/gestao/demands/${demand.id}/kanban`,
        token: supToken,
        body: {
          inKanban: true,
          kanbanBoardId: board1.id,
          kanbanColumn: board1.columns[1].id,
        },
      });
      expect(sendRes.status).toBe(200);
      expect(sendRes.data.demand.inKanban).toBe(true);
      expect(sendRes.data.demand.kanbanBoardId).toBe(board1.id);
      expect(sendRes.data.demand.kanbanColumn).toBe(board1.columns[1].id);
      expect(sendRes.data.demand.status).toBe('em_andamento');

      const taskInBoard1 = await callApi(handler, {
        method: 'GET',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
      });
      expect(taskInBoard1.data.task.status).toBe('em_execucao');
      expect(taskInBoard1.data.task.kanban).toMatchObject({
        boardId: board1.id,
        boardTitle: 'Quadro Nível 1',
        columnId: board1.columns[1].id,
        columnTitle: 'Execução N1',
      });

      // Troca de quadro para Quadro Escalonado na coluna Tratativa Especial
      const moveBoardRes = await callApi(handler, {
        method: 'PUT',
        url: `/api/gestao/demands/${demand.id}/kanban`,
        token: supToken,
        body: {
          inKanban: true,
          kanbanBoardId: board2.id,
          kanbanColumn: board2.columns[1].id,
        },
      });
      expect(moveBoardRes.status).toBe(200);
      expect(moveBoardRes.data.demand.kanbanBoardId).toBe(board2.id);
      expect(moveBoardRes.data.demand.kanbanColumn).toBe(board2.columns[1].id);

      const taskInBoard2 = await callApi(handler, {
        method: 'GET',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
      });
      expect(taskInBoard2.data.task.kanban).toMatchObject({
        boardId: board2.id,
        boardTitle: 'Quadro Escalonado',
        columnId: board2.columns[1].id,
        columnTitle: 'Tratativa Especial',
      });
      expect(taskInBoard2.data.task.kanban.columns.map((c: any) => c.title)).toEqual([
        'Recebido',
        'Tratativa Especial',
        'Finalizado',
      ]);

      // Operador conclui pela coluna Finalizado do Quadro Escalonado -> demanda atualizada
      const opCompleteRes = await callApi(handler, {
        method: 'PATCH',
        url: `/api/tasks/${demand.taskId}`,
        token: opToken,
        body: { kanbanColumn: board2.columns[2].id },
      });
      expect(opCompleteRes.status).toBe(200);
      expect(opCompleteRes.data.task.status).toBe('completo');
      expect(opCompleteRes.data.task.kanban.columnTitle).toBe('Finalizado');

      const demandsFinalRes = await callApi(handler, {
        method: 'GET',
        url: '/api/gestao/demands',
        token: supToken,
      });
      const finalDemand = demandsFinalRes.data.demands.find((d: any) => d.id === demand.id);
      expect(finalDemand.status).toBe('concluida');
      expect(finalDemand.kanbanBoardId).toBe(board2.id);
      expect(finalDemand.kanbanColumn).toBe(board2.columns[2].id);
      expect(finalDemand.completedAt).toBe(opCompleteRes.data.task.completedAt);
    });
  });

  describe('Migração de Banco Legado em Disco e Idempotência do Backfill', () => {
    it('atualiza schema legado sem demand_id, executa backfill bidirecional preservando histórico e é 100% idempotente', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'benhermes-sync-legacy-'));
      const dbPath = path.join(tmpDir, 'legacy.db');

      try {
        // 1. Criar banco legado SEM coluna demand_id em assigned_tasks
        const rawDb = new DatabaseSync(dbPath);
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

          CREATE TABLE assigned_tasks (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
            status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_execucao', 'completo')),
            created_by_id TEXT NOT NULL,
            created_by_name TEXT NOT NULL,
            created_by_role TEXT NOT NULL,
            assignee_id TEXT NOT NULL,
            assignee_name TEXT NOT NULL,
            assignee_role TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            completed_at TEXT NULL,
            FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE CASCADE
          );

          CREATE TABLE gestao_pops (
            id TEXT PRIMARY KEY,
            code TEXT NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Geral',
            area TEXT NOT NULL DEFAULT 'Operações',
            objective TEXT NOT NULL DEFAULT '',
            owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            version TEXT NOT NULL DEFAULT '1.0',
            status TEXT NOT NULL CHECK (status IN ('rascunho', 'ativo', 'revisao', 'arquivado')) DEFAULT 'ativo',
            is_shared INTEGER NOT NULL DEFAULT 1,
            steps_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE gestao_demands (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL CHECK (difficulty IN ('simples', 'facil', 'medio', 'alta', 'critica')) DEFAULT 'medio',
            priority TEXT NOT NULL CHECK (priority IN ('procrastinar', 'baixa', 'medio', 'alta', 'critica')) DEFAULT 'medio',
            status TEXT NOT NULL CHECK (status IN ('aberta', 'em_andamento', 'em_revisao', 'bloqueada', 'concluida', 'cancelada')) DEFAULT 'aberta',
            in_kanban INTEGER NOT NULL DEFAULT 0,
            kanban_column TEXT NOT NULL CHECK (kanban_column IN ('backlog', 'todo', 'in_progress', 'review', 'done')) DEFAULT 'todo',
            kanban_order INTEGER NOT NULL DEFAULT 0,
            checklist_json TEXT NOT NULL DEFAULT '[]',
            tags_json TEXT NOT NULL DEFAULT '[]',
            start_date TEXT NULL,
            due_date TEXT NULL,
            completed_at TEXT NULL,
            owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            assigned_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
            pop_id TEXT NULL REFERENCES gestao_pops(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
        `);

        // Usuários legados (incluindo usuário desativado!)
        rawDb
          .prepare(
            `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
             VALUES (?, ?, ?, 'hash', ?, ?, ?, '2025-01-01T00:00:00.000Z')`
          )
          .run('u-admin', 'admin', 'Administrador', 'admin', null, 1);
        rawDb
          .prepare(
            `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
             VALUES (?, ?, ?, 'hash', ?, ?, ?, '2025-01-01T00:00:00.000Z')`
          )
          .run('u-op-active', 'op_ativo', 'Operador Ativo', 'operador', null, 1);
        rawDb
          .prepare(
            `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
             VALUES (?, ?, ?, 'hash', ?, ?, ?, '2025-01-01T00:00:00.000Z')`
          )
          .run('u-op-inactive', 'op_inativo', 'Operador Desativado', 'operador', null, 0);

        // Tarefas legadas (sem demand_id): 1 pendente, 1 concluída
        rawDb
          .prepare(
            `INSERT INTO assigned_tasks (
              id, title, description, duration_minutes, status,
              created_by_id, created_by_name, created_by_role,
              assignee_id, assignee_name, assignee_role,
              created_at, updated_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            'legacy-task-1',
            'Tarefa legada pendente',
            'Desc legada 1',
            45,
            'pendente',
            'u-admin',
            'Administrador',
            'admin',
            'u-op-active',
            'Operador Ativo',
            'operador',
            '2025-06-01T10:00:00.000Z',
            '2025-06-01T11:00:00.000Z',
            null
          );

        rawDb
          .prepare(
            `INSERT INTO assigned_tasks (
              id, title, description, duration_minutes, status,
              created_by_id, created_by_name, created_by_role,
              assignee_id, assignee_name, assignee_role,
              created_at, updated_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            'legacy-task-2',
            'Tarefa legada concluída',
            'Desc legada 2',
            20,
            'completo',
            'u-admin',
            'Administrador',
            'admin',
            'u-op-inactive',
            'Operador Desativado',
            'operador',
            '2025-06-02T09:00:00.000Z',
            '2025-06-02T12:00:00.000Z',
            '2025-06-02T12:00:00.000Z'
          );

        // Demandas legadas:
        // - d1: atribuída a usuário inativo, título > 120 chars, em_revisao (DEVE criar tarefa)
        // - d2: atribuída, concluida com completed_at (DEVE criar tarefa)
        // - d3: cancelada com responsável (NÃO deve criar tarefa)
        // - d4: aberta sem responsável (NÃO deve criar tarefa)
        const longLegacyTitle = 'L'.repeat(150);
        const insertLegacyDemand = rawDb.prepare(
          `INSERT INTO gestao_demands (
            id, title, description, difficulty, priority, status,
            in_kanban, kanban_column, kanban_order, checklist_json, tags_json,
            start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'alta', 'alta', ?, 1, ?, 0, '[]', '[]', NULL, NULL, ?, ?, ?, NULL, ?, ?)`
        );

        insertLegacyDemand.run(
          'legacy-demand-1',
          longLegacyTitle,
          'Desc demanda legada 1',
          'em_revisao',
          'review',
          null,
          'u-admin',
          'u-op-inactive',
          '2025-07-01T08:00:00.000Z',
          '2025-07-01T09:00:00.000Z'
        );
        insertLegacyDemand.run(
          'legacy-demand-2',
          'Demanda legada concluída',
          '',
          'concluida',
          'done',
          '2025-07-02T16:00:00.000Z',
          'u-admin',
          'u-op-active',
          '2025-07-02T08:00:00.000Z',
          '2025-07-02T16:00:00.000Z'
        );
        insertLegacyDemand.run(
          'legacy-demand-cancelled',
          'Demanda legada cancelada',
          '',
          'cancelada',
          'todo',
          null,
          'u-admin',
          'u-op-active',
          '2025-07-03T08:00:00.000Z',
          '2025-07-03T08:00:00.000Z'
        );
        insertLegacyDemand.run(
          'legacy-demand-unassigned',
          'Demanda legada sem responsável',
          '',
          'aberta',
          'backlog',
          null,
          'u-admin',
          null,
          '2025-07-04T08:00:00.000Z',
          '2025-07-04T08:00:00.000Z'
        );

        rawDb.close();

        // 2. Abrir banco legado com AppDatabase -> migra schema + executa backfill
        const upgraded = new AppDatabase(dbPath);
        const adminUser = upgraded.listUsers().find((u) => u.id === 'u-admin')!;

        // Coluna demand_id e índice único foram criados
        const cols = upgraded.db
          .prepare(`PRAGMA table_info(assigned_tasks)`)
          .all() as Array<{ name: string }>;
        expect(cols.some((c) => c.name === 'demand_id')).toBe(true);

        const indexes = upgraded.db
          .prepare(`PRAGMA index_list(assigned_tasks)`)
          .all() as Array<{ name: string; unique: number }>;
        const demandIdx = indexes.find((idx) => idx.name === 'idx_assigned_tasks_demand_id');
        expect(demandIdx).toBeTruthy();
        expect(demandIdx!.unique).toBe(1);

        // Total esperado:
        // - gestao_demands: 4 originais + 2 criadas a partir das tarefas legadas = 6
        // - assigned_tasks: 2 originais + 2 criadas a partir de d1 e d2 (d3 cancelada e d4 sem responsável excluídas) = 4
        const allDemands = upgraded.gestao.listDemands(adminUser);
        const allTasks = upgraded.getAssignedTasksForUser(adminUser);
        expect(allDemands).toHaveLength(6);
        expect(allTasks).toHaveLength(4);

        // Validar preservação das tarefas legadas -> demandas
        const task1 = upgraded.getAssignedTaskById('legacy-task-1')!;
        expect(task1.demandId).toBeTruthy();
        const demandFromTask1 = allDemands.find((d) => d.id === task1.demandId)!;
        expect(demandFromTask1.title).toBe('Tarefa legada pendente');
        expect(demandFromTask1.status).toBe('aberta');
        expect(demandFromTask1.kanbanColumn).toBe('todo');
        expect(demandFromTask1.inKanban).toBe(false);
        expect(demandFromTask1.createdAt).toBe('2025-06-01T10:00:00.000Z');
        expect(demandFromTask1.updatedAt).toBe('2025-06-01T11:00:00.000Z');
        expect(demandFromTask1.completedAt).toBeNull();

        const task2 = upgraded.getAssignedTaskById('legacy-task-2')!;
        expect(task2.demandId).toBeTruthy();
        const demandFromTask2 = allDemands.find((d) => d.id === task2.demandId)!;
        expect(demandFromTask2.status).toBe('concluida');
        expect(demandFromTask2.kanbanColumn).toBe('done');
        expect(demandFromTask2.completedAt).toBe('2025-06-02T12:00:00.000Z');

        // Validar preservação das demandas legadas -> tarefas (incluindo usuário desativado + clamping)
        const demand1 = allDemands.find((d) => d.id === 'legacy-demand-1')!;
        expect(demand1.taskId).toBeTruthy();
        const taskFromDemand1 = upgraded.getAssignedTaskById(demand1.taskId!)!;
        expect(taskFromDemand1.title).toBe('L'.repeat(TASK_TITLE_MAX_LENGTH));
        expect(taskFromDemand1.status).toBe('em_execucao');
        expect(taskFromDemand1.durationMinutes).toBe(DEFAULT_SYNCED_TASK_DURATION_MINUTES);
        expect(taskFromDemand1.assigneeId).toBe('u-op-inactive');
        expect(taskFromDemand1.createdAt).toBe('2025-07-01T08:00:00.000Z');
        expect(taskFromDemand1.updatedAt).toBe('2025-07-01T09:00:00.000Z');

        const demand2 = allDemands.find((d) => d.id === 'legacy-demand-2')!;
        expect(demand2.taskId).toBeTruthy();
        const taskFromDemand2 = upgraded.getAssignedTaskById(demand2.taskId!)!;
        expect(taskFromDemand2.status).toBe('completo');
        expect(taskFromDemand2.completedAt).toBe('2025-07-02T16:00:00.000Z');

        // Cancelada e sem responsável não ganharam tarefa
        expect(allDemands.find((d) => d.id === 'legacy-demand-cancelled')!.taskId).toBeNull();
        expect(allDemands.find((d) => d.id === 'legacy-demand-unassigned')!.taskId).toBeNull();

        // 3. Reexecutar backfill e reabrir o banco: 0 novas linhas (100% idempotente)
        backfillTaskDemandSync(upgraded.db);
        new GestaoDb(upgraded.db);
        expect(upgraded.gestao.listDemands(adminUser)).toHaveLength(6);
        expect(upgraded.getAssignedTasksForUser(adminUser)).toHaveLength(4);

        upgraded.db.close();

        const reopened = new AppDatabase(dbPath);
        const adminReopened = reopened.listUsers().find((u) => u.id === 'u-admin')!;
        expect(reopened.gestao.listDemands(adminReopened)).toHaveLength(6);
        expect(reopened.getAssignedTasksForUser(adminReopened)).toHaveLength(4);
        reopened.db.close();
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
