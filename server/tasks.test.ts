import { describe, it, expect, beforeEach } from 'vitest';
import { AppDatabase } from './db';
import { createApiHandler } from './apiRouter';
import { signAuthToken } from './auth';
import {
  canAssignTask,
  canCreateAssignedTasks,
  canEditOrDeleteAssignedTask,
  canTransitionTaskStatus,
  canViewAssignedTask,
  formatTaskDuration,
  getAssignableTargets,
  validateAssignedTaskPayload,
  type AssignedTask,
  type TaskUserLike,
} from '../src/types/assignedTask';

function callApi(
  handler: ReturnType<typeof createApiHandler>,
  options: {
    method: string;
    url: string;
    body?: any;
    token?: string;
    ip?: string;
  }
): Promise<{ status: number; data: any }> {
  return new Promise((resolve) => {
    const req: any = {
      method: options.method,
      url: options.url,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.ip ? { 'x-forwarded-for': options.ip } : {}),
      },
      socket: {
        remoteAddress: options.ip || '127.0.0.1',
      },
      body: options.body,
    };

    const headers: Record<string, string> = {};
    const res: any = {
      statusCode: 200,
      setHeader(k: string, v: string) {
        headers[k.toLowerCase()] = v;
      },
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

describe('Regras Puras do Módulo de Tarefas Atribuíveis (RBAC, Validação e Estados)', () => {
  const adminA: TaskUserLike = { id: 'adm-1', role: 'admin', supervisorId: null, active: true };
  const adminB: TaskUserLike = { id: 'adm-2', role: 'admin', supervisorId: null, active: true };
  const gerenteA: TaskUserLike = { id: 'ger-1', role: 'gerente', supervisorId: null, active: true };
  const gerenteB: TaskUserLike = { id: 'ger-2', role: 'gerente', supervisorId: null, active: true };
  const supA: TaskUserLike = { id: 'sup-1', role: 'supervisor', supervisorId: null, active: true };
  const supB: TaskUserLike = { id: 'sup-2', role: 'supervisor', supervisorId: null, active: true };
  const opA: TaskUserLike = { id: 'op-1', role: 'operador', supervisorId: 'sup-1', active: true };
  const opB: TaskUserLike = { id: 'op-2', role: 'operador', supervisorId: 'sup-2', active: true };
  const opSemSup: TaskUserLike = { id: 'op-3', role: 'operador', supervisorId: null, active: true };
  const opInativo: TaskUserLike = { id: 'op-4', role: 'operador', supervisorId: 'sup-1', active: false };
  const supInativo: TaskUserLike = { id: 'sup-3', role: 'supervisor', supervisorId: null, active: false };

  it('valida canCreateAssignedTasks por perfil', () => {
    expect(canCreateAssignedTasks('admin')).toBe(true);
    expect(canCreateAssignedTasks('gerente')).toBe(true);
    expect(canCreateAssignedTasks('supervisor')).toBe(true);
    expect(canCreateAssignedTasks('operador')).toBe(false);
  });

  it('aplica todas as 16 combinações da matriz RBAC em canAssignTask + auto-atribuição + usuários inativos', () => {
    // Linha 1: Admin -> Admin, Gerente, Supervisor, Operador (4/4 = true)
    expect(canAssignTask(adminA, adminB)).toBe(true);
    expect(canAssignTask(adminA, adminA)).toBe(true); // auto-atribuição permitida para admin
    expect(canAssignTask(adminA, gerenteA)).toBe(true);
    expect(canAssignTask(adminA, supA)).toBe(true);
    expect(canAssignTask(adminA, opA)).toBe(true);

    // Linha 2: Gerente -> Admin (false), Gerente (false), Supervisor (true), Operador (true)
    expect(canAssignTask(gerenteA, adminA)).toBe(false);
    expect(canAssignTask(gerenteA, gerenteB)).toBe(false);
    expect(canAssignTask(gerenteA, gerenteA)).toBe(false); // auto-atribuição bloqueada
    expect(canAssignTask(gerenteA, supA)).toBe(true);
    expect(canAssignTask(gerenteA, opA)).toBe(true);
    expect(canAssignTask(gerenteA, opSemSup)).toBe(true);

    // Linha 3: Supervisor -> Admin (false), Gerente (false), Supervisor (false), Operador (apenas próprio)
    expect(canAssignTask(supA, adminA)).toBe(false);
    expect(canAssignTask(supA, gerenteA)).toBe(false);
    expect(canAssignTask(supA, supB)).toBe(false);
    expect(canAssignTask(supA, supA)).toBe(false); // auto-atribuição bloqueada
    expect(canAssignTask(supA, opA)).toBe(true); // operador vinculado ao supA
    expect(canAssignTask(supA, opB)).toBe(false); // operador de outro supervisor
    expect(canAssignTask(supA, opSemSup)).toBe(false); // operador sem supervisor

    // Linha 4: Operador -> qualquer perfil (4/4 = false)
    expect(canAssignTask(opA, adminA)).toBe(false);
    expect(canAssignTask(opA, gerenteA)).toBe(false);
    expect(canAssignTask(opA, supA)).toBe(false);
    expect(canAssignTask(opA, opB)).toBe(false);
    expect(canAssignTask(opA, opA)).toBe(false); // auto-atribuição bloqueada

    // Usuários inativos: sempre bloqueado
    expect(canAssignTask(adminA, opInativo)).toBe(false);
    expect(canAssignTask(supA, opInativo)).toBe(false);
    expect(canAssignTask(supInativo, opA)).toBe(false);
  });

  it('filtra corretamente os alvos permitidos em getAssignableTargets', () => {
    const allUsers = [adminA, adminB, gerenteA, supA, supB, opA, opB, opSemSup, opInativo];

    expect(getAssignableTargets(adminA, allUsers).map((u) => u.id)).toEqual([
      'adm-1',
      'adm-2',
      'ger-1',
      'sup-1',
      'sup-2',
      'op-1',
      'op-2',
      'op-3',
    ]);
    expect(getAssignableTargets(gerenteA, allUsers).map((u) => u.id)).toEqual([
      'sup-1',
      'sup-2',
      'op-1',
      'op-2',
      'op-3',
    ]);
    expect(getAssignableTargets(supA, allUsers).map((u) => u.id)).toEqual(['op-1']);
    expect(getAssignableTargets(opA, allUsers)).toEqual([]);
  });

  it('valida payload de criação e atualização com validateAssignedTaskPayload', () => {
    const validCreate = validateAssignedTaskPayload(
      {
        title: '  Revisar atendimentos do turno  ',
        description: '  Conferir casos prioritários  ',
        durationMinutes: 45,
        assigneeId: 'op-1',
      },
      'create'
    );
    expect(validCreate.valid).toBe(true);
    if (validCreate.valid) {
      expect(validCreate.sanitized.title).toBe('Revisar atendimentos do turno');
      expect(validCreate.sanitized.description).toBe('Conferir casos prioritários');
      expect(validCreate.sanitized.durationMinutes).toBe(45);
      expect(validCreate.sanitized.assigneeId).toBe('op-1');
    }

    // Limites válidos (1 min, 1440 min, descrição omitida)
    expect(
      validateAssignedTaskPayload({ title: 'A'.repeat(120), durationMinutes: 1, assigneeId: 'op-1' }, 'create').valid
    ).toBe(true);
    expect(
      validateAssignedTaskPayload({ title: 'Turno completo', durationMinutes: 1440, assigneeId: 'op-1' }, 'create').valid
    ).toBe(true);

    // Títulos inválidos
    expect(validateAssignedTaskPayload({ title: '', durationMinutes: 30, assigneeId: 'op-1' }, 'create').valid).toBe(false);
    expect(validateAssignedTaskPayload({ title: '    ', durationMinutes: 30, assigneeId: 'op-1' }, 'create').valid).toBe(false);
    expect(
      validateAssignedTaskPayload({ title: 'A'.repeat(121), durationMinutes: 30, assigneeId: 'op-1' }, 'create').valid
    ).toBe(false);

    // Descrição acima do limite
    expect(
      validateAssignedTaskPayload(
        { title: 'Ok', description: 'X'.repeat(2001), durationMinutes: 30, assigneeId: 'op-1' },
        'create'
      ).valid
    ).toBe(false);

    // Durações inválidas
    for (const badDuration of [0, -10, 15.5, NaN, Infinity, 1441, '30', 'abc', null, true]) {
      expect(
        validateAssignedTaskPayload(
          { title: 'Tarefa', durationMinutes: badDuration, assigneeId: 'op-1' },
          'create'
        ).valid
      ).toBe(false);
    }

    // Status inválido
    expect(validateAssignedTaskPayload({ status: 'invalido' }, 'update').valid).toBe(false);
    expect(validateAssignedTaskPayload({ status: 'em_execucao' }, 'update').valid).toBe(true);
  });

  it('aplica a máquina de transições de estado corretamente por papel (canTransitionTaskStatus)', () => {
    const baseTask: AssignedTask = {
      id: 't-1',
      title: 'Conferir fila',
      description: '',
      durationMinutes: 30,
      status: 'pendente',
      createdById: supA.id,
      createdByName: 'Sup A',
      createdByRole: 'supervisor',
      assigneeId: opA.id,
      assigneeName: 'Op A',
      assigneeRole: 'operador',
      assigneeSupervisorId: supA.id,
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-20T10:00:00.000Z',
      completedAt: null,
    };

    // Responsável (opA): apenas pendente -> em_execucao -> completo
    expect(canTransitionTaskStatus(opA, baseTask, 'em_execucao')).toBe(true);
    expect(canTransitionTaskStatus(opA, baseTask, 'completo')).toBe(false); // salto direto bloqueado

    const runningTask = { ...baseTask, status: 'em_execucao' as const };
    expect(canTransitionTaskStatus(opA, runningTask, 'completo')).toBe(true);
    expect(canTransitionTaskStatus(opA, runningTask, 'pendente')).toBe(false); // retrocesso bloqueado

    const completedTask = { ...baseTask, status: 'completo' as const, completedAt: '2026-11-20T11:00:00.000Z' };
    expect(canTransitionTaskStatus(opA, completedTask, 'pendente')).toBe(false); // reabertura bloqueada
    expect(canTransitionTaskStatus(opA, completedTask, 'em_execucao')).toBe(false);

    // Criador (supA) e Admin: qualquer transição válida, incluindo salto direto e reabertura
    expect(canTransitionTaskStatus(supA, baseTask, 'completo')).toBe(true);
    expect(canTransitionTaskStatus(supA, completedTask, 'pendente')).toBe(true);
    expect(canTransitionTaskStatus(adminA, baseTask, 'completo')).toBe(true);
    expect(canTransitionTaskStatus(adminA, completedTask, 'pendente')).toBe(true);

    // Terceiros não relacionados (opB, supB, gerenteA que não criou a tarefa)
    expect(canTransitionTaskStatus(opB, baseTask, 'em_execucao')).toBe(false);
    expect(canTransitionTaskStatus(supB, baseTask, 'em_execucao')).toBe(false);
    expect(canTransitionTaskStatus(gerenteA, baseTask, 'em_execucao')).toBe(false);

    // Visibilidade e edição
    expect(canViewAssignedTask(opA, baseTask)).toBe(true);
    expect(canViewAssignedTask(opB, baseTask)).toBe(false);
    expect(canEditOrDeleteAssignedTask(opA, baseTask)).toBe(false);
    expect(canEditOrDeleteAssignedTask(supA, baseTask)).toBe(true);
    expect(canEditOrDeleteAssignedTask(adminA, baseTask)).toBe(true);
    expect(canEditOrDeleteAssignedTask(gerenteA, baseTask)).toBe(false);
  });

  it('formata durações em minutos de forma legível', () => {
    expect(formatTaskDuration(15)).toBe('15 min');
    expect(formatTaskDuration(60)).toBe('1h');
    expect(formatTaskDuration(90)).toBe('1h 30min');
    expect(formatTaskDuration(1440)).toBe('24h');
    expect(formatTaskDuration(0)).toBe('0 min');
  });
});

describe('API REST /api/tasks: Autenticação, RBAC, Visibilidade, Estados e Integridade', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  let adminId: string;
  let admin2Id: string;
  let gerenteAId: string;
  let gerenteBId: string;
  let supAId: string;
  let supBId: string;
  let opAId: string;
  let opBId: string;
  let opSemSupId: string;

  let adminToken: string;
  let gerenteAToken: string;
  let supAToken: string;
  let supBToken: string;
  let opAToken: string;
  let opBToken: string;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false });

    const admin = db.authenticateUser('admin', process.env.ADMIN_PASSWORD || 'admin123')!;
    adminId = admin.id;
    adminToken = signAuthToken({ id: admin.id, username: admin.username, role: 'admin' });

    const admin2 = db.createUser({
      username: 'admin2',
      displayName: 'Segundo Admin',
      password: '123',
      role: 'admin',
    });
    admin2Id = admin2.id;

    const gerenteA = db.createUser({
      username: 'gerente_a',
      displayName: 'Ana Gerente',
      password: '123',
      role: 'gerente',
    });
    gerenteAId = gerenteA.id;
    gerenteAToken = signAuthToken({ id: gerenteA.id, username: gerenteA.username, role: 'gerente' });

    const gerenteB = db.createUser({
      username: 'gerente_b',
      displayName: 'Bruno Gerente',
      password: '123',
      role: 'gerente',
    });
    gerenteBId = gerenteB.id;

    const supA = db.createUser({
      username: 'sup_a',
      displayName: 'Marcos Supervisor A',
      password: '123',
      role: 'supervisor',
    });
    supAId = supA.id;
    supAToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });

    const supB = db.createUser({
      username: 'sup_b',
      displayName: 'Julia Supervisor B',
      password: '123',
      role: 'supervisor',
    });
    supBId = supB.id;
    supBToken = signAuthToken({ id: supB.id, username: supB.username, role: 'supervisor' });

    const opA = db.createUser({
      username: 'op_a',
      displayName: 'Carlos Operador A',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });
    opAId = opA.id;
    opAToken = signAuthToken({ id: opA.id, username: opA.username, role: 'operador' });

    const opB = db.createUser({
      username: 'op_b',
      displayName: 'Beatriz Operador B',
      password: '123',
      role: 'operador',
      supervisorId: supB.id,
    });
    opBId = opB.id;
    opBToken = signAuthToken({ id: opB.id, username: opB.username, role: 'operador' });

    const opSemSup = db.createUser({
      username: 'op_sem_sup',
      displayName: 'Diego Sem Supervisor',
      password: '123',
      role: 'operador',
      supervisorId: null,
    });
    opSemSupId = opSemSup.id;
  });

  it('rejeita requisições sem sessão autenticada com 401 em todos os endpoints de /api/tasks', async () => {
    expect((await callApi(handler, { method: 'GET', url: '/api/tasks' })).status).toBe(401);
    expect((await callApi(handler, { method: 'POST', url: '/api/tasks', body: { title: 'X' } })).status).toBe(401);
    expect((await callApi(handler, { method: 'GET', url: '/api/tasks/abc' })).status).toBe(401);
    expect((await callApi(handler, { method: 'PATCH', url: '/api/tasks/abc', body: { status: 'completo' } })).status).toBe(401);
    expect((await callApi(handler, { method: 'DELETE', url: '/api/tasks/abc' })).status).toBe(401);
  });

  it('aplica RBAC estrito na criação (POST /api/tasks) e impede spoofing de createdById', async () => {
    // 1. Admin pode atribuir para qualquer perfil, inclusive para si mesmo e outro admin
    for (const targetId of [adminId, admin2Id, gerenteAId, supAId, opAId]) {
      const res = await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: adminToken,
        body: {
          title: `Tarefa admin -> ${targetId}`,
          description: 'Descrição teste',
          durationMinutes: 30,
          assigneeId: targetId,
          createdById: opAId, // tentativa de spoofing deve ser ignorada
        },
      });
      expect(res.status).toBe(201);
      expect(res.data.task.status).toBe('pendente');
      expect(res.data.task.completedAt).toBeNull();
      expect(res.data.task.createdById).toBe(adminId);
      expect(res.data.task.assigneeId).toBe(targetId);
    }

    // 2. Gerente cria para supervisor e operador (201), mas é bloqueado (403) para admin, outro gerente e auto-atribuição
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/tasks',
          token: gerenteAToken,
          body: { title: 'Para Sup A', durationMinutes: 45, assigneeId: supAId, createdById: adminId },
        })
      ).status
    ).toBe(201);

    const gerenteToOp = await callApi(handler, {
      method: 'POST',
      url: '/api/tasks',
      token: gerenteAToken,
      body: { title: 'Para Op B', durationMinutes: 20, assigneeId: opBId, createdById: adminId },
    });
    expect(gerenteToOp.status).toBe(201);
    expect(gerenteToOp.data.task.createdById).toBe(gerenteAId); // anti-spoofing

    for (const forbiddenTarget of [adminId, gerenteBId, gerenteAId]) {
      const denied = await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: gerenteAToken,
        body: { title: 'Proibido', durationMinutes: 30, assigneeId: forbiddenTarget },
      });
      expect(denied.status).toBe(403);
    }

    // 3. Supervisor A cria para seu operador (opA -> 201), bloqueado (403) para opB, opSemSup, supB, supA, gerente, admin
    const supToOwnOp = await callApi(handler, {
      method: 'POST',
      url: '/api/tasks',
      token: supAToken,
      body: { title: 'Tarefa para meu operador', durationMinutes: 60, assigneeId: opAId },
    });
    expect(supToOwnOp.status).toBe(201);
    expect(supToOwnOp.data.task.createdById).toBe(supAId);

    for (const forbiddenTarget of [opBId, opSemSupId, supBId, supAId, gerenteAId, adminId]) {
      const denied = await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: supAToken,
        body: { title: 'Fora do escopo', durationMinutes: 30, assigneeId: forbiddenTarget },
      });
      expect(denied.status).toBe(403);
    }

    // 4. Operador nunca pode criar tarefas (403)
    const opCreate = await callApi(handler, {
      method: 'POST',
      url: '/api/tasks',
      token: opAToken,
      body: { title: 'Tentativa operador', durationMinutes: 15, assigneeId: opAId },
    });
    expect(opCreate.status).toBe(403);

    // 5. Responsável inexistente (404) e usuário desativado (400)
    const notFoundTarget = await callApi(handler, {
      method: 'POST',
      url: '/api/tasks',
      token: adminToken,
      body: { title: 'Fantasma', durationMinutes: 15, assigneeId: 'id-inexistente' },
    });
    expect(notFoundTarget.status).toBe(404);

    db.updateUser(opSemSupId, { active: false });
    const inactiveTarget = await callApi(handler, {
      method: 'POST',
      url: '/api/tasks',
      token: adminToken,
      body: { title: 'Para inativo', durationMinutes: 15, assigneeId: opSemSupId },
    });
    expect(inactiveTarget.status).toBe(400);

    // 6. Validações de título e duração na rota HTTP (400)
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/tasks',
          token: adminToken,
          body: { title: '   ', durationMinutes: 30, assigneeId: opAId },
        })
      ).status
    ).toBe(400);
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/tasks',
          token: adminToken,
          body: { title: 'Duração zero', durationMinutes: 0, assigneeId: opAId },
        })
      ).status
    ).toBe(400);
    expect(
      (
        await callApi(handler, {
          method: 'POST',
          url: '/api/tasks',
          token: adminToken,
          body: { title: 'Duração texto', durationMinutes: 'abc', assigneeId: opAId },
        })
      ).status
    ).toBe(400);
  });

  it('isola visibilidade por perfil, reflete transferência de operador e preserva histórico de usuário desativado', async () => {
    const tAdminToAdmin = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: adminToken,
        body: { title: 'Interna Admin', durationMinutes: 30, assigneeId: admin2Id },
      })
    ).data.task;

    const tSupAToOpA = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: supAToken,
        body: { title: 'Tarefa Op A', durationMinutes: 40, assigneeId: opAId },
      })
    ).data.task;

    const tSupBToOpB = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: supBToken,
        body: { title: 'Tarefa Op B', durationMinutes: 50, assigneeId: opBId },
      })
    ).data.task;

    const tGerenteToSupA = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: gerenteAToken,
        body: { title: 'Tarefa para Sup A', durationMinutes: 60, assigneeId: supAId },
      })
    ).data.task;

    // Operador A vê apenas sua tarefa; GET da tarefa de Op B retorna 404 (sem vazar existência)
    const opAList = await callApi(handler, { method: 'GET', url: '/api/tasks', token: opAToken });
    expect(opAList.status).toBe(200);
    expect(opAList.data.tasks.map((t: any) => t.id)).toEqual([tSupAToOpA.id]);
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/tasks/${tSupBToOpB.id}`, token: opAToken })).status
    ).toBe(404);

    // Supervisor A vê a tarefa atribuída a si e a de Op A, mas NÃO vê Op B nem Interna Admin
    const supAList = await callApi(handler, { method: 'GET', url: '/api/tasks', token: supAToken });
    const supAIds = supAList.data.tasks.map((t: any) => t.id);
    expect(supAIds).toContain(tSupAToOpA.id);
    expect(supAIds).toContain(tGerenteToSupA.id);
    expect(supAIds).not.toContain(tSupBToOpB.id);
    expect(supAIds).not.toContain(tAdminToAdmin.id);
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/tasks/${tSupBToOpB.id}`, token: supAToken })).status
    ).toBe(404);

    // Gerente vê todas de supervisores/operadores + criadas por ele, mas NÃO vê tarefa admin->admin
    const gerenteList = await callApi(handler, { method: 'GET', url: '/api/tasks', token: gerenteAToken });
    const gerenteIds = gerenteList.data.tasks.map((t: any) => t.id);
    expect(gerenteIds).toContain(tSupAToOpA.id);
    expect(gerenteIds).toContain(tSupBToOpB.id);
    expect(gerenteIds).toContain(tGerenteToSupA.id);
    expect(gerenteIds).not.toContain(tAdminToAdmin.id);
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/tasks/${tAdminToAdmin.id}`, token: gerenteAToken })).status
    ).toBe(404);

    // Admin vê todas as 4 tarefas
    const adminList = await callApi(handler, { method: 'GET', url: '/api/tasks', token: adminToken });
    expect(adminList.data.tasks).toHaveLength(4);

    // Filtros via querystring
    const mineForSupA = await callApi(handler, { method: 'GET', url: '/api/tasks?scope=mine', token: supAToken });
    expect(mineForSupA.data.tasks.map((t: any) => t.id)).toEqual([tGerenteToSupA.id]);
    const createdBySupA = await callApi(handler, { method: 'GET', url: '/api/tasks?scope=created', token: supAToken });
    expect(createdBySupA.data.tasks.map((t: any) => t.id)).toEqual([tSupAToOpA.id]);
    expect(
      (await callApi(handler, { method: 'GET', url: '/api/tasks?status=invalido', token: adminToken })).status
    ).toBe(400);

    // Transferência de Operador A do Supervisor A para o Supervisor B
    db.updateUser(opAId, { supervisorId: supBId });

    const supAAfterTransfer = await callApi(handler, { method: 'GET', url: '/api/tasks', token: supAToken });
    expect(supAAfterTransfer.data.tasks.map((t: any) => t.id)).not.toContain(tSupAToOpA.id);
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/tasks/${tSupAToOpA.id}`, token: supAToken })).status
    ).toBe(404);

    const supBAfterTransfer = await callApi(handler, { method: 'GET', url: '/api/tasks', token: supBToken });
    const supBIds = supBAfterTransfer.data.tasks.map((t: any) => t.id);
    expect(supBIds).toContain(tSupAToOpA.id);
    expect(supBIds).toContain(tSupBToOpB.id);

    // Usuário desativado mantém histórico preservado para admin/gerente/supervisor atual
    db.updateUser(opAId, { active: false });
    const adminHistory = await callApi(handler, {
      method: 'GET',
      url: `/api/tasks/${tSupAToOpA.id}`,
      token: adminToken,
    });
    expect(adminHistory.status).toBe(200);
    expect(adminHistory.data.task.assigneeName).toBe('Carlos Operador A');
  });

  it('executa fluxo ponta a ponta de transição de estado, completedAt e contagem de pendentes', async () => {
    // 1. Supervisor A cria tarefa para Operador A
    const createRes = await callApi(handler, {
      method: 'POST',
      url: '/api/tasks',
      token: supAToken,
      body: {
        title: 'Auditar atendimentos',
        description: 'Verificar fila da manhã',
        durationMinutes: 90,
        assigneeId: opAId,
      },
    });
    expect(createRes.status).toBe(201);
    const taskId = createRes.data.task.id;
    expect(createRes.data.task.status).toBe('pendente');
    expect(createRes.data.task.completedAt).toBeNull();

    // Contagem pendente do operador = 1
    const pendingBefore = await callApi(handler, {
      method: 'GET',
      url: '/api/tasks/pending-count',
      token: opAToken,
    });
    expect(pendingBefore.status).toBe(200);
    expect(pendingBefore.data.pendingCount).toBe(1);

    // 2. Operador tenta pular direto para completo -> 400
    const skipRes = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: opAToken,
      body: { status: 'completo' },
    });
    expect(skipRes.status).toBe(400);

    // 3. Operador inicia (pendente -> em_execucao) -> 200
    const startRes = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: opAToken,
      body: { status: 'em_execucao' },
    });
    expect(startRes.status).toBe(200);
    expect(startRes.data.task.status).toBe('em_execucao');
    expect(startRes.data.task.completedAt).toBeNull();

    // Operador tenta voltar para pendente -> 400
    expect(
      (
        await callApi(handler, {
          method: 'PATCH',
          url: `/api/tasks/${taskId}`,
          token: opAToken,
          body: { status: 'pendente' },
        })
      ).status
    ).toBe(400);

    // 4. Operador conclui (em_execucao -> completo) -> 200 com completedAt preenchido
    const completeRes = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: opAToken,
      body: { status: 'completo' },
    });
    expect(completeRes.status).toBe(200);
    expect(completeRes.data.task.status).toBe('completo');
    expect(completeRes.data.task.completedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(completeRes.data.task.completedAt))).toBe(false);

    // Contagem pendente do operador agora é 0
    const pendingAfter = await callApi(handler, {
      method: 'GET',
      url: '/api/tasks/pending-count',
      token: opAToken,
    });
    expect(pendingAfter.data.pendingCount).toBe(0);

    // Supervisor vê tarefa completa com completedAt
    const supView = await callApi(handler, {
      method: 'GET',
      url: `/api/tasks/${taskId}`,
      token: supAToken,
    });
    expect(supView.status).toBe(200);
    expect(supView.data.task.status).toBe('completo');
    expect(supView.data.task.completedAt).toBe(completeRes.data.task.completedAt);

    // 5. Operador tenta reabrir -> 400
    const opReopen = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: opAToken,
      body: { status: 'pendente' },
    });
    expect(opReopen.status).toBe(400);

    // 6. Gerente (terceiro não-criador e não-responsável) tenta alterar estado -> 403
    const gerenteMutate = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: gerenteAToken,
      body: { status: 'pendente' },
    });
    expect(gerenteMutate.status).toBe(403);

    // 7. Supervisor (criador) reabre -> 200 e completedAt volta a ser null
    const supReopen = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: supAToken,
      body: { status: 'pendente' },
    });
    expect(supReopen.status).toBe(200);
    expect(supReopen.data.task.status).toBe('pendente');
    expect(supReopen.data.task.completedAt).toBeNull();

    // 8. Admin conclui diretamente e reabre com sucesso
    const adminComplete = await callApi(handler, {
      method: 'PUT',
      url: `/api/tasks/${taskId}`,
      token: adminToken,
      body: { status: 'completo' },
    });
    expect(adminComplete.status).toBe(200);
    expect(adminComplete.data.task.completedAt).toBeTruthy();

    const adminReopen = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${taskId}`,
      token: adminToken,
      body: { status: 'em_execucao' },
    });
    expect(adminReopen.status).toBe(200);
    expect(adminReopen.data.task.completedAt).toBeNull();
  });

  it('controla permissões de edição, reatribuição e exclusão (PATCH/PUT/DELETE /api/tasks/:id)', async () => {
    const created = (
      await callApi(handler, {
        method: 'POST',
        url: '/api/tasks',
        token: supAToken,
        body: {
          title: 'Título Original',
          description: 'Descrição original',
          durationMinutes: 30,
          assigneeId: opAId,
        },
      })
    ).data.task;

    // Operador (responsável) NÃO pode editar título, duração nem excluir (403)
    expect(
      (
        await callApi(handler, {
          method: 'PATCH',
          url: `/api/tasks/${created.id}`,
          token: opAToken,
          body: { title: 'Alterado pelo operador' },
        })
      ).status
    ).toBe(403);

    expect(
      (
        await callApi(handler, {
          method: 'PATCH',
          url: `/api/tasks/${created.id}`,
          token: opAToken,
          body: { durationMinutes: 120 },
        })
      ).status
    ).toBe(403);

    expect(
      (
        await callApi(handler, {
          method: 'DELETE',
          url: `/api/tasks/${created.id}`,
          token: opAToken,
        })
      ).status
    ).toBe(403);

    // Gerente (que vê a tarefa, mas não criou) NÃO pode editar nem excluir (403)
    expect(
      (
        await callApi(handler, {
          method: 'PATCH',
          url: `/api/tasks/${created.id}`,
          token: gerenteAToken,
          body: { title: 'Tentativa gerente' },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await callApi(handler, {
          method: 'DELETE',
          url: `/api/tasks/${created.id}`,
          token: gerenteAToken,
        })
      ).status
    ).toBe(403);

    // Supervisor A (criador) pode editar dados estruturais (200)
    const supEdit = await callApi(handler, {
      method: 'PUT',
      url: `/api/tasks/${created.id}`,
      token: supAToken,
      body: {
        title: 'Título Atualizado',
        description: 'Nova descrição',
        durationMinutes: 75,
      },
    });
    expect(supEdit.status).toBe(200);
    expect(supEdit.data.task.title).toBe('Título Atualizado');
    expect(supEdit.data.task.description).toBe('Nova descrição');
    expect(supEdit.data.task.durationMinutes).toBe(75);

    // Supervisor A tenta reatribuir para Op B (de outro supervisor) -> 403
    const badReassign = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${created.id}`,
      token: supAToken,
      body: { assigneeId: opBId },
    });
    expect(badReassign.status).toBe(403);

    // Admin pode reatribuir para qualquer usuário ativo e excluir a tarefa
    const adminReassign = await callApi(handler, {
      method: 'PATCH',
      url: `/api/tasks/${created.id}`,
      token: adminToken,
      body: { assigneeId: supBId, title: 'Reatribuída pelo Admin' },
    });
    expect(adminReassign.status).toBe(200);
    expect(adminReassign.data.task.assigneeId).toBe(supBId);
    expect(adminReassign.data.task.title).toBe('Reatribuída pelo Admin');

    const adminDelete = await callApi(handler, {
      method: 'DELETE',
      url: `/api/tasks/${created.id}`,
      token: adminToken,
    });
    expect(adminDelete.status).toBe(200);
    expect(adminDelete.data.ok).toBe(true);

    // Após exclusão, GET retorna 404
    expect(
      (await callApi(handler, { method: 'GET', url: `/api/tasks/${created.id}`, token: adminToken })).status
    ).toBe(404);
  });
});
