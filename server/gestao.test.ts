import { describe, it, expect, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppDatabase, type PublicUser } from './db.ts';
import { GestaoDb, GestaoOperationError } from './gestaoDb.ts';
import { handleGestaoRoutes } from './gestaoRoutes.ts';
import { DEFAULT_KANBAN_BOARD_ID, KANBAN_COLUMN_IDS, POP_STEP_TYPES } from '../src/types/gestao.ts';

function readMockJsonBody(req: IncomingMessage & { body?: unknown }): Promise<any> {
  if (req.body === '__INVALID_JSON__') {
    return Promise.reject(new Error('JSON inválido no corpo da requisição.'));
  }
  return Promise.resolve(req.body);
}

function sendMockJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function callGestaoRoute(params: {
  gestaoDb: GestaoDb;
  user: PublicUser;
  method: string;
  url: string;
  body?: unknown;
}): Promise<{ handled: boolean; status: number; data: any }> {
  const urlObj = new URL(params.url, 'http://localhost');
  let status = 200;
  let payloadText = '';

  const req = {
    method: params.method,
    url: params.url,
    headers: {},
    body: params.body,
  } as unknown as IncomingMessage & { body?: unknown };

  const res = {
    statusCode: 200,
    setHeader() {},
    end(chunk?: string) {
      status = this.statusCode;
      payloadText = chunk || '';
    },
  } as unknown as ServerResponse;

  const handled = await handleGestaoRoutes({
    req,
    res,
    urlObj,
    pathname: urlObj.pathname,
    method: params.method,
    currentUser: params.user,
    gestaoDb: params.gestaoDb,
    readJsonBody: readMockJsonBody,
    sendJson: sendMockJson,
  });

  return {
    handled,
    status,
    data: payloadText ? JSON.parse(payloadText) : null,
  };
}

describe('Hub de Gestão & Produtividade — GestaoDb + handleGestaoRoutes', () => {
  let appDb: AppDatabase;
  let gestaoDb: GestaoDb;
  let admin: PublicUser;
  let gerente: PublicUser;
  let supA: PublicUser;
  let supB: PublicUser;
  let opA1: PublicUser;
  let opA2: PublicUser;
  let opB1: PublicUser;
  let opInativo: PublicUser;

  beforeEach(() => {
    appDb = new AppDatabase(':memory:');
    gestaoDb = new GestaoDb(appDb.db);

    const existingAdmin = appDb.listUsers().find((u) => u.role === 'admin')!;
    admin = existingAdmin;

    gerente = appDb.createUser({
      username: 'gerente1',
      displayName: 'Gerente Um',
      password: '123',
      role: 'gerente',
    });

    supA = appDb.createUser({
      username: 'sup_a',
      displayName: 'Supervisor A',
      password: '123',
      role: 'supervisor',
    });

    supB = appDb.createUser({
      username: 'sup_b',
      displayName: 'Supervisor B',
      password: '123',
      role: 'supervisor',
    });

    opA1 = appDb.createUser({
      username: 'op_a1',
      displayName: 'Operador A1',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });

    opA2 = appDb.createUser({
      username: 'op_a2',
      displayName: 'Operador A2',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });

    opB1 = appDb.createUser({
      username: 'op_b1',
      displayName: 'Operador B1',
      password: '123',
      role: 'operador',
      supervisorId: supB.id,
    });

    opInativo = appDb.createUser({
      username: 'op_inativo',
      displayName: 'Operador Inativo',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });
    opInativo = appDb.updateUser(opInativo.id, { active: false });
  });

  describe('Matriz de Delegação Hierárquica e Visibilidade (Demandas & Cronograma)', () => {
    it('admin pode atribuir a todos os usuários ativos, mas não a usuários inativos', () => {
      for (const target of [admin, gerente, supA, opA1, opB1]) {
        const d = gestaoDb.createDemand(admin, {
          title: `Demanda para ${target.username}`,
          assignedUserId: target.id,
        });
        expect(d.assignedUserId).toBe(target.id);
      }

      expect(() =>
        gestaoDb.createDemand(admin, {
          title: 'Para inativo',
          assignedUserId: opInativo.id,
        })
      ).toThrowError(GestaoOperationError);

      try {
        gestaoDb.createDemand(admin, { title: 'Para inativo', assignedUserId: opInativo.id });
      } catch (err: any) {
        expect(err.status).toBe(403);
      }
    });

    it('gerente atribui a si mesmo, supervisores e operadores; recebe 403 para admin ou outro gerente', () => {
      const gerente2 = appDb.createUser({
        username: 'gerente2',
        displayName: 'Gerente Dois',
        password: '123',
        role: 'gerente',
      });

      expect(
        gestaoDb.createDemand(gerente, { title: 'Self', assignedUserId: gerente.id }).assignedUserId
      ).toBe(gerente.id);
      expect(
        gestaoDb.createDemand(gerente, { title: 'Sup', assignedUserId: supA.id }).assignedUserId
      ).toBe(supA.id);
      expect(
        gestaoDb.createDemand(gerente, { title: 'Op', assignedUserId: opB1.id }).assignedUserId
      ).toBe(opB1.id);

      for (const forbidden of [admin, gerente2]) {
        try {
          gestaoDb.createDemand(gerente, { title: 'Proibida', assignedUserId: forbidden.id });
          expect.unreachable('Deveria lançar 403');
        } catch (err: any) {
          expect(err).toBeInstanceOf(GestaoOperationError);
          expect(err.status).toBe(403);
        }
      }
    });

    it('supervisor atribui apenas a si mesmo e seus operadores vinculados; recebe 403 fora da equipe', () => {
      expect(
        gestaoDb.createDemand(supA, { title: 'Self', assignedUserId: supA.id }).assignedUserId
      ).toBe(supA.id);
      expect(
        gestaoDb.createDemand(supA, { title: 'Meu Op', assignedUserId: opA1.id }).assignedUserId
      ).toBe(opA1.id);

      for (const forbidden of [admin, gerente, supB, opB1]) {
        try {
          gestaoDb.createScheduleItem(supA, {
            date: '2026-12-11',
            title: 'Fora da equipe',
            userId: forbidden.id,
          });
          expect.unreachable('Deveria lançar 403');
        } catch (err: any) {
          expect(err).toBeInstanceOf(GestaoOperationError);
          expect(err.status).toBe(403);
        }
      }
    });

    it('operador é bloqueado com 403 em todos os métodos públicos de GestaoDb', () => {
      const demand = gestaoDb.createDemand(supA, {
        title: 'Demanda delegada ao operador',
        assignedUserId: opA1.id,
        inKanban: true,
      });
      const pop = gestaoDb.createPop(supA, { title: 'POP Ativo', isShared: true });
      const sched = gestaoDb.createScheduleItem(supA, {
        userId: opA1.id,
        date: '2026-12-11',
        title: 'Atividade do cronograma',
      });
      const daily = gestaoDb.upsertDailyReport(supA, {
        userId: opA1.id,
        date: '2026-12-11',
        summary: 'Resumo do dia',
      });

      const forbiddenCalls: Array<() => unknown> = [
        () => gestaoDb.listDemands(opA1),
        () => gestaoDb.createDemand(opA1, { title: 'Minha demanda', assignedUserId: opA1.id }),
        () => gestaoDb.updateDemand(demand.id, opA1, { status: 'em_andamento' }),
        () => gestaoDb.updateDemandKanban(demand.id, opA1, { kanbanColumn: 'in_progress' }),
        () => gestaoDb.deleteDemand(demand.id, opA1),
        () => gestaoDb.listPops(opA1),
        () => gestaoDb.createPop(opA1, { title: 'POP Op' }),
        () => gestaoDb.updatePop(pop.id, opA1, { title: 'Edit Op' }),
        () => gestaoDb.deletePop(pop.id, opA1),
        () => gestaoDb.listScheduleItems(opA1),
        () => gestaoDb.createScheduleItem(opA1, { date: '2026-12-11', title: 'Cronograma Op' }),
        () => gestaoDb.updateScheduleItem(sched.id, opA1, { status: 'concluida' }),
        () => gestaoDb.deleteScheduleItem(sched.id, opA1),
        () => gestaoDb.listDailyReports(opA1),
        () => gestaoDb.upsertDailyReport(opA1, { date: '2026-12-11', summary: 'Resumo Op' }),
        () => gestaoDb.deleteDailyReport(daily.id, opA1),
        () => gestaoDb.getOverview(opA1, { month: '2026-12' }),
      ];

      for (const call of forbiddenCalls) {
        try {
          call();
          expect.unreachable('Deveria lançar GestaoOperationError(403)');
        } catch (err: any) {
          expect(err).toBeInstanceOf(GestaoOperationError);
          expect(err.status).toBe(403);
        }
      }
    });

    it('filtra visibilidade corretamente para admin, gerente e supervisor (e bloqueia operador)', () => {
      const dSupA = gestaoDb.createDemand(supA, { title: 'Demanda SupA', assignedUserId: opA1.id });
      const dAdminOpA2 = gestaoDb.createDemand(admin, {
        title: 'Demanda para OpA2',
        assignedUserId: opA2.id,
      });
      const dSupB = gestaoDb.createDemand(supB, { title: 'Demanda SupB', assignedUserId: opB1.id });
      const dGerente = gestaoDb.createDemand(gerente, { title: 'Demanda Gerente' });

      expect(gestaoDb.listDemands(admin).map((d) => d.id)).toHaveLength(4);
      expect(gestaoDb.listDemands(gerente).map((d) => d.id)).toHaveLength(4);

      const supAVisible = gestaoDb.listDemands(supA).map((d) => d.id);
      expect(supAVisible).toContain(dSupA.id);
      expect(supAVisible).toContain(dAdminOpA2.id);
      expect(supAVisible).not.toContain(dSupB.id);
      expect(supAVisible).not.toContain(dGerente.id);

      try {
        gestaoDb.listDemands(opA1);
        expect.unreachable('Operador não deve listar demandas de Gestão');
      } catch (err: any) {
        expect(err).toBeInstanceOf(GestaoOperationError);
        expect(err.status).toBe(403);
      }
    });
  });

  describe('Proteção de Edição vs Exclusão em Tarefas Delegadas e Reatribuição', () => {
    it('supervisor pode editar demanda delegada pelo gerente, mas não pode excluí-la nem reatribuir fora da equipe', () => {
      const delegated = gestaoDb.createDemand(gerente, {
        title: 'Analisar fila crítica',
        assignedUserId: supA.id,
        inKanban: true,
      });

      const listForSup = gestaoDb.listDemands(supA);
      expect(listForSup[0].canEdit).toBe(true);
      expect(listForSup[0].canDelete).toBe(false);

      const updatedBySup = gestaoDb.updateDemand(delegated.id, supA, {
        status: 'em_andamento',
      });
      expect(updatedBySup.status).toBe('em_andamento');
      expect(updatedBySup.kanbanColumn).toBe('in_progress');

      // Reatribuir para operador de outra equipe é bloqueado (403)
      try {
        gestaoDb.updateDemand(delegated.id, supA, { assignedUserId: opB1.id });
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Remover responsável (null) sem canDelete é bloqueado (403)
      try {
        gestaoDb.updateDemand(delegated.id, supA, { assignedUserId: null });
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Excluir pelo supervisor atribuído é bloqueado (403)
      try {
        gestaoDb.deleteDemand(delegated.id, supA);
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Gerente (dono) pode excluir
      gestaoDb.deleteDemand(delegated.id, gerente);
      expect(gestaoDb.listDemands(admin)).toHaveLength(0);
    });

    it('supervisor pode editar/qualificar item do cronograma delegado pelo gerente, mas não pode excluí-lo', () => {
      const item = gestaoDb.createScheduleItem(gerente, {
        userId: supA.id,
        date: '2026-12-11',
        title: 'Conferir backlog do turno',
      });

      const supList = gestaoDb.listScheduleItems(supA, { date: '2026-12-11' });
      expect(supList[0].canEdit).toBe(true);
      expect(supList[0].canDelete).toBe(false);
      expect(supList[0].createdByUserId).toBe(gerente.id);

      const qualified = gestaoDb.updateScheduleItem(item.id, supA, {
        status: 'concluida',
        startedAt: '2026-12-11T09:00',
        completedAt: '2026-12-11T10:30',
        qualification: 'excelente',
        qualificationScore: 5,
        qualificationNotes: 'Concluído no prazo',
      });
      expect(qualified.qualification).toBe('excelente');
      expect(qualified.qualificationScore).toBe(5);

      try {
        gestaoDb.deleteScheduleItem(item.id, supA);
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Gerente (criador) consegue excluir
      gestaoDb.deleteScheduleItem(item.id, gerente);
      expect(gestaoDb.listScheduleItems(gerente, { date: '2026-12-11' })).toHaveLength(0);
    });
  });

  describe('Sincronização Bidirecional Demanda <-> Kanban', () => {
    it('sincroniza status e completedAt ao mover no Kanban e vice-versa', () => {
      const demand = gestaoDb.createDemand(admin, {
        title: 'Integrar módulo',
        inKanban: true,
        difficulty: 'alta',
        priority: 'alta',
      });
      expect(demand.status).toBe('aberta');
      expect(demand.kanbanColumn).toBe('todo');
      expect(demand.completedAt).toBeNull();

      // Mover no Kanban para in_progress
      const inProg = gestaoDb.updateDemandKanban(demand.id, admin, {
        kanbanColumn: 'in_progress',
        kanbanOrder: 2,
        checklist: [{ id: 'c1', text: 'Subtarefa 1', done: true }],
      });
      expect(inProg.status).toBe('em_andamento');
      expect(inProg.kanbanOrder).toBe(2);
      expect(inProg.checklist).toHaveLength(1);
      expect(inProg.completedAt).toBeNull();

      // Mover no Kanban para done -> preenche completedAt
      const done = gestaoDb.updateDemandKanban(demand.id, admin, {
        kanbanColumn: 'done',
      });
      expect(done.status).toBe('concluida');
      expect(done.completedAt).not.toBeNull();

      // Voltar status para em_revisao via updateDemand -> limpa completedAt e move para review
      const review = gestaoDb.updateDemand(demand.id, admin, {
        status: 'em_revisao',
      });
      expect(review.kanbanColumn).toBe('review');
      expect(review.completedAt).toBeNull();

      // Alterar kanbanColumn para backlog via updateDemand -> status vira aberta
      const backlog = gestaoDb.updateDemand(demand.id, admin, {
        kanbanColumn: 'backlog',
      });
      expect(backlog.status).toBe('aberta');
      expect(backlog.kanbanColumn).toBe('backlog');
    });
  });

  describe('POPs Compartilhados/Privados e Integridade Referencial (ON DELETE SET NULL)', () => {
    it('respeita visibilidade de POPs compartilhados, privados e arquivados', () => {
      const popPublic = gestaoDb.createPop(supA, {
        title: 'POP Público Operacional',
        isShared: true,
        status: 'ativo',
        steps: [
          { id: 's1', order: 1, type: 'inicio', title: 'Início', description: '', responsibleRole: 'Operador', estimatedMinutes: 5 },
          { id: 's2', order: 2, type: 'fim', title: 'Fim', description: '', responsibleRole: 'Operador', estimatedMinutes: 5 },
        ],
      });
      expect(popPublic.code).toBe('POP-001');

      const popPrivate = gestaoDb.createPop(supA, {
        code: 'POP-PRIV',
        title: 'POP Privado Sup A',
        isShared: false,
        status: 'ativo',
      });

      const popArchived = gestaoDb.createPop(supA, {
        title: 'POP Arquivado',
        isShared: true,
        status: 'arquivado',
      });

      // Supervisor B (outro supervisor) só vê o público ativo e não pode editar/excluir
      const supBPops = gestaoDb.listPops(supB);
      expect(supBPops.map((p) => p.id)).toEqual([popPublic.id]);
      expect(supBPops[0].canEdit).toBe(false);
      expect(supBPops[0].canDelete).toBe(false);

      // SupA vê todos os seus 3 POPs
      expect(gestaoDb.listPops(supA)).toHaveLength(3);

      // Admin vê todos e pode editar
      const adminPops = gestaoDb.listPops(admin);
      expect(adminPops).toHaveLength(3);
      expect(adminPops.every((p) => p.canEdit && p.canDelete)).toBe(true);

      // Supervisor B não edita POP de outro dono (403)
      try {
        gestaoDb.updatePop(popPublic.id, supB, { title: 'Hack' });
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Operador não tem acesso a POPs (403)
      try {
        gestaoDb.listPops(opB1);
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Evita unused var
      expect(popPrivate.id).toBeTruthy();
      expect(popArchived.id).toBeTruthy();
    });

    it('mantém demanda ao excluir POP (pop_id = NULL) e mantém cronograma ao excluir demanda (demand_id = NULL)', () => {
      const pop = gestaoDb.createPop(admin, { title: 'POP Base' });
      const demand = gestaoDb.createDemand(admin, {
        title: 'Demanda ligada ao POP',
        popId: pop.id,
      });
      expect(demand.popId).toBe(pop.id);
      expect(demand.popTitle).toBe('POP Base');

      const schedule = gestaoDb.createScheduleItem(admin, {
        date: '2026-12-11',
        title: 'Executar demanda',
        demandId: demand.id,
      });
      expect(schedule.demandId).toBe(demand.id);
      expect(schedule.demandTitle).toBe('Demanda ligada ao POP');

      // Excluir POP -> demanda permanece com popId = null
      gestaoDb.deletePop(pop.id, admin);
      const demandsAfterPopDelete = gestaoDb.listDemands(admin);
      expect(demandsAfterPopDelete).toHaveLength(1);
      expect(demandsAfterPopDelete[0].popId).toBeNull();
      expect(demandsAfterPopDelete[0].popCode).toBeNull();

      // Excluir Demanda -> cronograma permanece com demandId = null
      gestaoDb.deleteDemand(demand.id, admin);
      const scheduleAfterDemandDelete = gestaoDb.listScheduleItems(admin, { date: '2026-12-11' });
      expect(scheduleAfterDemandDelete).toHaveLength(1);
      expect(scheduleAfterDemandDelete[0].demandId).toBeNull();
      expect(scheduleAfterDemandDelete[0].demandTitle).toBeNull();
    });
  });

  describe('Validações (400) e Relatório Diário (UPSERT + Permissões)', () => {
    it('rejeita entradas inválidas com status 400', () => {
      const cases: Array<() => unknown> = [
        () => gestaoDb.createDemand(admin, { title: '   ' }),
        () => gestaoDb.createDemand(admin, { title: 'Ok', difficulty: 'extrema' as any }),
        () => gestaoDb.createDemand(admin, { title: 'Ok', startDate: '2026-12-20', dueDate: '2026-12-10' }),
        () => gestaoDb.createDemand(admin, { title: 'Ok', startDate: '2026-02-30' }),
        () => gestaoDb.createDemand(admin, { title: 'Ok', popId: 'pop-inexistente' }),
        () => gestaoDb.createScheduleItem(admin, { date: '2026-12-11', title: '' }),
        () => gestaoDb.createScheduleItem(admin, { date: '11/12/2026', title: 'Data errada' }),
        () =>
          gestaoDb.createScheduleItem(admin, {
            date: '2026-12-11',
            title: 'Horário invertido',
            startedAt: '2026-12-11T14:00',
            completedAt: '2026-12-11T13:00',
          }),
        () =>
          gestaoDb.createScheduleItem(admin, {
            date: '2026-12-11',
            title: 'Nota inválida',
            qualificationScore: 6,
          }),
        () =>
          gestaoDb.createScheduleItem(admin, {
            date: '2026-12-11',
            title: 'Nota decimal',
            qualificationScore: 3.5,
          }),
        () =>
          gestaoDb.createScheduleItem(admin, {
            date: '2026-12-11',
            title: 'Demanda inexistente',
            demandId: 'demanda-nao-existe',
          }),
        () => gestaoDb.createPop(admin, { title: '' }),
        () => gestaoDb.upsertDailyReport(admin, { date: '2026-12-11', summary: '' }),
      ];

      for (const run of cases) {
        try {
          run();
          expect.unreachable('Deveria lançar GestaoOperationError(400)');
        } catch (err: any) {
          expect(err).toBeInstanceOf(GestaoOperationError);
          expect(err.status).toBe(400);
        }
      }
    });

    it('faz UPSERT idempotente no relatório diário e valida permissões de equipe', () => {
      const created = gestaoDb.upsertDailyReport(supA, {
        date: '2026-12-11',
        summary: 'Resumo inicial',
        accomplishments: 'Item 1',
        moodStatus: 'estavel',
      });

      const updated = gestaoDb.upsertDailyReport(supA, {
        date: '2026-12-11',
        summary: 'Resumo atualizado',
        accomplishments: 'Item 1 e 2',
        blockers: 'Nenhum',
        nextSteps: 'Continuar amanhã',
        moodStatus: 'otimo',
      });

      expect(updated.id).toBe(created.id);
      expect(updated.summary).toBe('Resumo atualizado');
      expect(updated.moodStatus).toBe('otimo');
      expect(gestaoDb.listDailyReports(supA, { date: '2026-12-11' })).toHaveLength(1);

      // Supervisor pode registrar para seu operador vinculado
      const bySup = gestaoDb.upsertDailyReport(supA, {
        userId: opA2.id,
        date: '2026-12-11',
        summary: 'Registrado pelo supervisor',
      });
      expect(bySup.userId).toBe(opA2.id);

      // Supervisor não pode registrar para operador de outro supervisor (403)
      try {
        gestaoDb.upsertDailyReport(supA, {
          userId: opB1.id,
          date: '2026-12-11',
          summary: 'Proibido',
        });
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Supervisor B não vê relatório da equipe A e não exclui relatório de SupA
      expect(gestaoDb.listDailyReports(supB)).toHaveLength(0);
      try {
        gestaoDb.deleteDailyReport(created.id, supB);
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }

      // Operador recebe 403
      try {
        gestaoDb.upsertDailyReport(opA1, {
          date: '2026-12-11',
          summary: 'Bloqueado para operador',
        });
        expect.unreachable('Deveria lançar 403');
      } catch (err: any) {
        expect(err.status).toBe(403);
      }
    });
  });

  describe('Roteador HTTP handleGestaoRoutes', () => {
    it('atende fluxo completo via HTTP REST e ignora rotas fora de /api/gestao', async () => {
      const outside = await callGestaoRoute({
        gestaoDb,
        user: admin,
        method: 'GET',
        url: '/api/tasks',
      });
      expect(outside.handled).toBe(false);

      // 1. Criar POP
      const popRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'POST',
        url: '/api/gestao/pops',
        body: {
          title: 'POP Atendimento Prioritário',
          area: 'Suporte',
          steps: [
            { type: 'inicio', title: 'Receber ticket', estimatedMinutes: 2 },
            { type: 'decisao', title: 'É crítico?', conditionYesLabel: 'Sim', conditionNoLabel: 'Não' },
          ],
        },
      });
      expect(popRes.handled).toBe(true);
      expect(popRes.status).toBe(201);
      const popId = popRes.data.pop.id;

      // 2. Criar Demanda vinculada ao POP e atribuída a opA1
      const demandRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'POST',
        url: '/api/gestao/demands',
        body: {
          title: 'Resolver fila urgente',
          difficulty: 'alta',
          priority: 'critica',
          inKanban: true,
          assignedUserId: opA1.id,
          popId,
          startDate: '2026-12-10',
          dueDate: '2026-12-15',
        },
      });
      expect(demandRes.status).toBe(201);
      const demandId = demandRes.data.demand.id;

      // 3. Movimentar Kanban como supervisor dono
      const kanbanRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'PUT',
        url: `/api/gestao/demands/${demandId}/kanban`,
        body: {
          kanbanColumn: 'done',
          kanbanOrder: 0,
        },
      });
      expect(kanbanRes.status).toBe(200);
      expect(kanbanRes.data.demand.status).toBe('concluida');
      expect(kanbanRes.data.demand.completedAt).toBeTruthy();

      // 4. Criar dois itens no cronograma em dias diferentes do mês 2026-12
      const sched1 = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'POST',
        url: '/api/gestao/schedule',
        body: {
          userId: opA1.id,
          date: '2026-12-11',
          title: 'Execução dia 11',
          demandId,
          startedAt: '09:00',
          completedAt: '11:00',
          status: 'concluida',
          qualification: 'excelente',
          qualificationScore: 5,
        },
      });
      expect(sched1.status).toBe(201);

      const sched2 = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'POST',
        url: '/api/gestao/schedule',
        body: {
          userId: opA1.id,
          date: '2026-12-12',
          title: 'Execução dia 12',
        },
      });
      expect(sched2.status).toBe(201);

      // 5. Registrar Relatório Diário via PUT
      const reportRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'PUT',
        url: '/api/gestao/daily-reports',
        body: {
          userId: opA1.id,
          date: '2026-12-11',
          summary: 'Dia produtivo com entrega concluída.',
          moodStatus: 'otimo',
        },
      });
      expect(reportRes.status).toBe(200);
      const reportId = reportRes.data.report.id;

      // 6. Overview para supA retorna os 2 itens do mês 2026-12 (não apenas date=2026-12-11) e sua equipe
      const overviewSup = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'GET',
        url: '/api/gestao/overview?month=2026-12&date=2026-12-11',
      });
      expect(overviewSup.status).toBe(200);
      expect(overviewSup.data.demands).toHaveLength(1);
      expect(overviewSup.data.pops).toHaveLength(1);
      expect(overviewSup.data.scheduleItems).toHaveLength(2);
      expect(overviewSup.data.dailyReports).toHaveLength(1);
      expect(overviewSup.data.kanbanBoards).toHaveLength(1);
      expect(overviewSup.data.kanbanBoards[0].id).toBe(DEFAULT_KANBAN_BOARD_ID);
      expect(overviewSup.data.kanbanBoards[0].columns.map((c: any) => c.id)).toEqual([...KANBAN_COLUMN_IDS]);
      const supTeamIds = overviewSup.data.teamUsers.map((u: any) => u.id);
      expect(supTeamIds).toContain(supA.id);
      expect(supTeamIds).toContain(opA1.id);
      expect(supTeamIds).toContain(opA2.id);
      expect(supTeamIds).not.toContain(opB1.id);
      expect(supTeamIds).not.toContain(opInativo.id);

      // 7. Erros de JSON inválido e rota inexistente para perfis gerenciais
      const invalidJson = await callGestaoRoute({
        gestaoDb,
        user: admin,
        method: 'POST',
        url: '/api/gestao/demands',
        body: '__INVALID_JSON__',
      });
      expect(invalidJson.status).toBe(400);

      const unknownRoute = await callGestaoRoute({
        gestaoDb,
        user: admin,
        method: 'GET',
        url: '/api/gestao/desconhecida',
      });
      expect(unknownRoute.status).toBe(404);

      // 8. DELETE endpoints
      const delReport = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'DELETE',
        url: `/api/gestao/daily-reports/${reportId}`,
      });
      expect(delReport.status).toBe(200);
      expect(delReport.data.ok).toBe(true);

      const delSched = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'DELETE',
        url: `/api/gestao/schedule/${sched1.data.item.id}`,
      });
      expect(delSched.status).toBe(200);

      // supB tentando excluir demanda do supA via HTTP recebe 403
      const delDemandForbidden = await callGestaoRoute({
        gestaoDb,
        user: supB,
        method: 'DELETE',
        url: `/api/gestao/demands/${demandId}`,
      });
      expect(delDemandForbidden.status).toBe(403);
    });

    it('bloqueia operador com HTTP 403 em todos os endpoints /api/gestao/* (incluindo rotas desconhecidas e JSON inválido)', async () => {
      const demand = gestaoDb.createDemand(supA, {
        title: 'Demanda de teste 403',
        assignedUserId: opA1.id,
      });
      const pop = gestaoDb.createPop(supA, { title: 'POP de teste 403' });
      const sched = gestaoDb.createScheduleItem(supA, {
        userId: opA1.id,
        date: '2026-12-11',
        title: 'Item de teste 403',
      });
      const report = gestaoDb.upsertDailyReport(supA, {
        userId: opA1.id,
        date: '2026-12-11',
        summary: 'Relatório de teste 403',
      });

      const endpoints: Array<{ method: string; url: string; body?: unknown }> = [
        { method: 'GET', url: '/api/gestao' },
        { method: 'GET', url: '/api/gestao/overview?month=2026-12' },
        { method: 'GET', url: '/api/gestao/demands' },
        { method: 'POST', url: '/api/gestao/demands', body: { title: 'Tentativa' } },
        { method: 'POST', url: '/api/gestao/demands', body: '__INVALID_JSON__' },
        { method: 'PUT', url: `/api/gestao/demands/${demand.id}`, body: { status: 'concluida' } },
        { method: 'PATCH', url: `/api/gestao/demands/${demand.id}`, body: { status: 'concluida' } },
        { method: 'PUT', url: `/api/gestao/demands/${demand.id}/kanban`, body: { kanbanColumn: 'done' } },
        { method: 'DELETE', url: `/api/gestao/demands/${demand.id}` },
        { method: 'GET', url: '/api/gestao/pops' },
        { method: 'POST', url: '/api/gestao/pops', body: { title: 'POP' } },
        { method: 'PUT', url: `/api/gestao/pops/${pop.id}`, body: { title: 'POP 2' } },
        { method: 'DELETE', url: `/api/gestao/pops/${pop.id}` },
        { method: 'GET', url: '/api/gestao/schedule' },
        { method: 'POST', url: '/api/gestao/schedule', body: { date: '2026-12-11', title: 'X' } },
        { method: 'PUT', url: `/api/gestao/schedule/${sched.id}`, body: { status: 'concluida' } },
        { method: 'DELETE', url: `/api/gestao/schedule/${sched.id}` },
        { method: 'GET', url: '/api/gestao/daily-reports' },
        { method: 'PUT', url: '/api/gestao/daily-reports', body: { date: '2026-12-11', summary: 'X' } },
        { method: 'DELETE', url: `/api/gestao/daily-reports/${report.id}` },
        { method: 'GET', url: '/api/gestao/kanban/boards' },
        { method: 'POST', url: '/api/gestao/kanban/boards', body: { title: 'Quadro Op' } },
        { method: 'PUT', url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}`, body: { title: 'Edit Op' } },
        { method: 'DELETE', url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}` },
        { method: 'POST', url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}/columns`, body: { title: 'Col Op' } },
        { method: 'PUT', url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}/columns/reorder`, body: { columnIds: [...KANBAN_COLUMN_IDS] } },
        { method: 'PUT', url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}/columns/todo`, body: { title: 'Col Edit' } },
        { method: 'DELETE', url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}/columns/todo` },
        { method: 'GET', url: '/api/gestao/rota-inexistente' },
      ];

      for (const ep of endpoints) {
        const res = await callGestaoRoute({
          gestaoDb,
          user: opA1,
          method: ep.method,
          url: ep.url,
          body: ep.body,
        });
        expect(res.handled).toBe(true);
        expect(res.status).toBe(403);
        expect(res.data?.erro).toBe('Acesso restrito à equipe de gestão.');
      }
    });
  });

  describe('Múltiplos Quadros Kanban, Colunas Personalizadas e Migração Legada', () => {
    it('faz seed idempotente do quadro padrão e suas 5 colunas legadas', () => {
      const boards = gestaoDb.listKanbanBoards(admin);
      expect(boards).toHaveLength(1);
      const def = boards[0];
      expect(def.id).toBe(DEFAULT_KANBAN_BOARD_ID);
      expect(def.title).toBe('Quadro Padrão');
      expect(def.isDefault).toBe(true);
      expect(def.isShared).toBe(true);
      expect(def.canEdit).toBe(true);
      expect(def.canDelete).toBe(false);
      expect(def.columns.map((c) => c.id)).toEqual([...KANBAN_COLUMN_IDS]);

      // Renomeia uma coluna e remove outra; re-instanciar GestaoDb não recria nem sobrescreve
      gestaoDb.updateKanbanColumn(DEFAULT_KANBAN_BOARD_ID, 'backlog', admin, { title: 'Triagem' });
      gestaoDb.deleteKanbanColumn(DEFAULT_KANBAN_BOARD_ID, 'review', admin, { targetColumnId: 'in_progress' });

      const reinitialized = new GestaoDb(appDb.db);
      const boardsAfter = reinitialized.listKanbanBoards(admin);
      expect(boardsAfter[0].columns.map((c) => c.id)).toEqual(['backlog', 'todo', 'in_progress', 'done']);
      expect(boardsAfter[0].columns[0].title).toBe('Triagem');
    });

    it('cria quadros com colunas padrão ou customizadas e aplica ACL compartilhado vs privado', async () => {
      // Bloqueia useDefaultColumns: false sem colunas
      expect(() =>
        gestaoDb.createKanbanBoard(supA, {
          title: 'Vazio',
          useDefaultColumns: false,
        })
      ).toThrowError(GestaoOperationError);

      // Quadro privado criado por supA com colunas customizadas
      const privBoard = gestaoDb.createKanbanBoard(supA, {
        title: 'Quadro Privado SupA',
        description: 'Fluxo interno',
        isShared: false,
        columns: [
          { title: 'Entrada', mappedStatus: 'aberta', color: 'slate' },
          { title: 'Produção', mappedStatus: 'em_andamento', color: 'amber' },
          { title: 'Entrega', mappedStatus: 'concluida', color: 'emerald' },
        ],
      });
      expect(privBoard.isShared).toBe(false);
      expect(privBoard.isDefault).toBe(false);
      expect(privBoard.columns).toHaveLength(3);
      expect(privBoard.columns.map((c) => c.mappedStatus)).toEqual(['aberta', 'em_andamento', 'concluida']);

      // Quadro compartilhado criado por supB com colunas padrão (UUIDs próprios)
      const sharedBoardRes = await callGestaoRoute({
        gestaoDb,
        user: supB,
        method: 'POST',
        url: '/api/gestao/kanban/boards',
        body: {
          title: 'Quadro Compartilhado SupB',
          isShared: true,
        },
      });
      expect(sharedBoardRes.status).toBe(201);
      const sharedBoard = sharedBoardRes.data.board;
      expect(sharedBoard.columns).toHaveLength(5);
      expect(sharedBoard.columns.every((c: any) => !KANBAN_COLUMN_IDS.includes(c.id))).toBe(true);

      // Visibilidade: supB não vê quadro privado de supA; supA vê default + privBoard + sharedBoard
      const supBBoards = gestaoDb.listKanbanBoards(supB);
      expect(supBBoards.map((b) => b.id)).toEqual([DEFAULT_KANBAN_BOARD_ID, sharedBoard.id]);
      const sharedInSupA = gestaoDb.listKanbanBoards(supA).find((b) => b.id === sharedBoard.id)!;
      expect(sharedInSupA.canEdit).toBe(false);
      expect(sharedInSupA.canDelete).toBe(false);

      // Admin e gerente veem e podem editar quadro privado de supA
      const adminBoards = gestaoDb.listKanbanBoards(admin);
      const privForAdmin = adminBoards.find((b) => b.id === privBoard.id)!;
      expect(privForAdmin).toBeTruthy();
      expect(privForAdmin.canEdit).toBe(true);
      expect(privForAdmin.canDelete).toBe(true);

      const gerenteBoards = gestaoDb.listKanbanBoards(gerente);
      expect(gerenteBoards.find((b) => b.id === privBoard.id)?.canEdit).toBe(true);

      // supB recebe 403 ao tentar acessar/editar/excluir quadro privado de supA ou criar demanda nele
      for (const forbidden of [
        () => gestaoDb.createDemand(supB, { title: 'Hack', kanbanBoardId: privBoard.id, inKanban: true }),
        () => gestaoDb.updateKanbanBoard(privBoard.id, supB, { title: 'Hack' }),
        () => gestaoDb.deleteKanbanBoard(privBoard.id, supB),
        () => gestaoDb.createKanbanColumn(privBoard.id, supB, { title: 'Hack' }),
      ]) {
        try {
          forbidden();
          expect.unreachable('Deveria lançar 403');
        } catch (err: any) {
          expect(err.status).toBe(403);
        }
      }

      // Quadro padrão não pode ser tornado privado nem excluído (400)
      try {
        gestaoDb.updateKanbanBoard(DEFAULT_KANBAN_BOARD_ID, admin, { isShared: false });
        expect.unreachable('Deveria lançar 400');
      } catch (err: any) {
        expect(err.status).toBe(400);
      }

      const delDefaultRes = await callGestaoRoute({
        gestaoDb,
        user: admin,
        method: 'DELETE',
        url: `/api/gestao/kanban/boards/${DEFAULT_KANBAN_BOARD_ID}`,
      });
      expect(delDefaultRes.status).toBe(400);
    });

    it('gerencia CRUD/reordenação de colunas e move cards + sincroniza status/assigned_tasks ao excluir coluna', async () => {
      const board = gestaoDb.createKanbanBoard(supA, {
        title: 'Fluxo Custom',
        columns: [
          { title: 'Caixa de Entrada', mappedStatus: 'aberta', color: 'blue' },
          { title: 'Finalizado', mappedStatus: 'concluida', color: 'emerald' },
        ],
      });
      const colInbox = board.columns[0];
      const colDone = board.columns[1];

      // Adiciona coluna intermediária via HTTP
      const addColRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'POST',
        url: `/api/gestao/kanban/boards/${board.id}/columns`,
        body: {
          title: 'Validação',
          description: 'Conferência técnica',
          color: 'purple',
          mappedStatus: 'em_revisao',
        },
      });
      expect(addColRes.status).toBe(201);
      const colValidation = addColRes.data.column;
      expect(colValidation.orderIndex).toBe(2);

      // Reordena colunas via HTTP (/columns/reorder antes de /columns/:columnId)
      const reorderRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'PUT',
        url: `/api/gestao/kanban/boards/${board.id}/columns/reorder`,
        body: {
          columnIds: [colInbox.id, colValidation.id, colDone.id],
        },
      });
      expect(reorderRes.status).toBe(200);
      expect(reorderRes.data.board.columns.map((c: any) => c.id)).toEqual([
        colInbox.id,
        colValidation.id,
        colDone.id,
      ]);

      // Cria demanda na coluna colInbox vinculada a opA1 (sincroniza assigned_tasks)
      const demand = gestaoDb.createDemand(supA, {
        title: 'Card no fluxo customizado',
        inKanban: true,
        kanbanBoardId: board.id,
        kanbanColumn: colInbox.id,
        assignedUserId: opA1.id,
      });
      expect(demand.kanbanBoardId).toBe(board.id);
      expect(demand.kanbanColumn).toBe(colInbox.id);
      expect(demand.status).toBe('aberta');
      expect(demand.taskId).toBeTruthy();

      // Rejeita coluna que não pertence ao quadro
      try {
        gestaoDb.updateDemandKanban(demand.id, supA, {
          kanbanBoardId: board.id,
          kanbanColumn: 'todo',
        });
        expect.unreachable('Deveria lançar 400');
      } catch (err: any) {
        expect(err.status).toBe(400);
      }

      // Exclui colInbox movendo cards para colDone via HTTP -> status vira concluida e tarefa vira completo
      const delColRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'DELETE',
        url: `/api/gestao/kanban/boards/${board.id}/columns/${colInbox.id}?targetColumnId=${colDone.id}`,
      });
      expect(delColRes.status).toBe(200);
      expect(delColRes.data.movedCount).toBe(1);
      expect(delColRes.data.board.columns.map((c: any) => c.id)).toEqual([colValidation.id, colDone.id]);

      const updatedDemand = gestaoDb.listDemands(supA).find((d) => d.id === demand.id)!;
      expect(updatedDemand.kanbanColumn).toBe(colDone.id);
      expect(updatedDemand.status).toBe('concluida');
      expect(updatedDemand.completedAt).not.toBeNull();
      expect(appDb.getAssignedTaskById(demand.taskId!)?.status).toBe('completo');

      // Exclui penúltima coluna via JSON body e tenta excluir a última coluna (400)
      const delSecondRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'DELETE',
        url: `/api/gestao/kanban/boards/${board.id}/columns/${colValidation.id}`,
        body: { targetColumnId: colDone.id },
      });
      expect(delSecondRes.status).toBe(200);
      expect(delSecondRes.data.board.columns).toHaveLength(1);

      const delLastRes = await callGestaoRoute({
        gestaoDb,
        user: supA,
        method: 'DELETE',
        url: `/api/gestao/kanban/boards/${board.id}/columns/${colDone.id}`,
      });
      expect(delLastRes.status).toBe(400);
    });

    it('exclui quadro com cardAction="unlink" e cardAction="move" preservando demandas', async () => {
      const boardA = gestaoDb.createKanbanBoard(admin, {
        title: 'Quadro A',
        columns: [
          { title: 'Abertas', mappedStatus: 'aberta' },
          { title: 'Executando', mappedStatus: 'em_andamento' },
        ],
      });
      const boardB = gestaoDb.createKanbanBoard(admin, {
        title: 'Quadro B',
        columns: [
          { title: 'Fila B', mappedStatus: 'aberta' },
          { title: 'Execução B', mappedStatus: 'em_andamento' },
          { title: 'Fim B', mappedStatus: 'concluida' },
        ],
      });

      const d1 = gestaoDb.createDemand(admin, {
        title: 'Demanda A1',
        inKanban: true,
        kanbanBoardId: boardA.id,
        kanbanColumn: boardA.columns[1].id,
      });
      expect(d1.status).toBe('em_andamento');

      // Excluir boardA movendo cards para boardB via HTTP
      const moveDeleteRes = await callGestaoRoute({
        gestaoDb,
        user: admin,
        method: 'DELETE',
        url: `/api/gestao/kanban/boards/${boardA.id}`,
        body: { cardAction: 'move', targetBoardId: boardB.id },
      });
      expect(moveDeleteRes.status).toBe(200);
      expect(moveDeleteRes.data).toEqual({ ok: true, movedCount: 1, unlinkedCount: 0 });

      const d1AfterMove = gestaoDb.listDemands(admin).find((d) => d.id === d1.id)!;
      expect(d1AfterMove.inKanban).toBe(true);
      expect(d1AfterMove.kanbanBoardId).toBe(boardB.id);
      expect(d1AfterMove.kanbanColumn).toBe(boardB.columns[1].id);
      expect(d1AfterMove.status).toBe('em_andamento');

      // Excluir boardB desvinculando cards (cardAction: 'unlink')
      const unlinkDeleteRes = await callGestaoRoute({
        gestaoDb,
        user: admin,
        method: 'DELETE',
        url: `/api/gestao/kanban/boards/${boardB.id}?cardAction=unlink`,
      });
      expect(unlinkDeleteRes.status).toBe(200);
      expect(unlinkDeleteRes.data).toEqual({ ok: true, movedCount: 0, unlinkedCount: 1 });

      const d1AfterUnlink = gestaoDb.listDemands(admin).find((d) => d.id === d1.id)!;
      expect(d1AfterUnlink.inKanban).toBe(false);
      expect(d1AfterUnlink.kanbanBoardId).toBe(DEFAULT_KANBAN_BOARD_ID);
      expect(d1AfterUnlink.kanbanColumn).toBe('in_progress');
    });

    it('migra tabela legada gestao_demands (com CHECK e sem kanban_board_id) preservando FKs', () => {
      const legacyDb = new DatabaseSync(':memory:');
      legacyDb.exec(`
        PRAGMA foreign_keys = ON;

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

        CREATE TABLE gestao_pops (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL,
          title TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'Geral',
          area TEXT NOT NULL DEFAULT 'Operações',
          objective TEXT NOT NULL DEFAULT '',
          owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          version TEXT NOT NULL DEFAULT '1.0',
          status TEXT NOT NULL DEFAULT 'ativo',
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

        CREATE TABLE assigned_tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          duration_minutes INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pendente',
          created_by_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_by_name TEXT NOT NULL,
          created_by_role TEXT NOT NULL,
          assignee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          assignee_name TEXT NOT NULL,
          assignee_role TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT NULL,
          demand_id TEXT NULL REFERENCES gestao_demands(id) ON DELETE SET NULL
        );

        CREATE TABLE gestao_schedule_items (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_by_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
          date TEXT NOT NULL,
          title TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          demand_id TEXT NULL REFERENCES gestao_demands(id) ON DELETE SET NULL,
          priority TEXT NOT NULL DEFAULT 'medio',
          difficulty TEXT NOT NULL DEFAULT 'medio',
          status TEXT NOT NULL DEFAULT 'pendente',
          started_at TEXT NULL,
          completed_at TEXT NULL,
          qualification TEXT NULL,
          qualification_score INTEGER NULL,
          qualification_notes TEXT NOT NULL DEFAULT '',
          order_index INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      legacyDb
        .prepare(
          `INSERT INTO users (id, username, display_name, password_hash, role, supervisor_id, active, created_at)
           VALUES ('u-adm', 'admin', 'Admin', 'h', 'admin', NULL, 1, '2025-01-01T00:00:00.000Z')`
        )
        .run();

      legacyDb
        .prepare(
          `INSERT INTO gestao_demands (
             id, title, description, difficulty, priority, status,
             in_kanban, kanban_column, kanban_order, checklist_json, tags_json,
             start_date, due_date, completed_at, owner_user_id, assigned_user_id, pop_id,
             created_at, updated_at
           ) VALUES ('d-leg', 'Demanda Legada', 'Desc', 'alta', 'alta', 'em_andamento', 1, 'in_progress', 3, '[]', '[]', NULL, NULL, NULL, 'u-adm', 'u-adm', NULL, '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')`
        )
        .run();

      legacyDb
        .prepare(
          `INSERT INTO assigned_tasks (
             id, title, description, duration_minutes, status,
             created_by_id, created_by_name, created_by_role,
             assignee_id, assignee_name, assignee_role,
             created_at, updated_at, completed_at, demand_id
           ) VALUES ('t-leg', 'Demanda Legada', 'Desc', 30, 'em_execucao', 'u-adm', 'Admin', 'admin', 'u-adm', 'Admin', 'admin', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z', NULL, 'd-leg')`
        )
        .run();

      legacyDb
        .prepare(
          `INSERT INTO gestao_schedule_items (
             id, user_id, created_by_user_id, date, title, demand_id, created_at, updated_at
           ) VALUES ('s-leg', 'u-adm', 'u-adm', '2026-12-11', 'Agenda Legada', 'd-leg', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')`
        )
        .run();

      const migratedGestao = new GestaoDb(legacyDb);
      const schemaRow = legacyDb
        .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'gestao_demands'`)
        .get() as { sql: string };
      expect(schemaRow.sql).toContain('kanban_board_id');
      expect(schemaRow.sql).not.toMatch(/CHECK\s*\(\s*kanban_column\s+IN/i);

      const adminActor: PublicUser = {
        id: 'u-adm',
        username: 'admin',
        displayName: 'Admin',
        role: 'admin',
        supervisorId: null,
        active: true,
        createdAt: '2025-01-01T00:00:00.000Z',
      };

      const existingDemands = migratedGestao.listDemands(adminActor);
      expect(existingDemands).toHaveLength(1);
      expect(existingDemands[0].kanbanBoardId).toBe(DEFAULT_KANBAN_BOARD_ID);
      expect(existingDemands[0].kanbanColumn).toBe('in_progress');
      expect(existingDemands[0].taskId).toBe('t-leg');

      // Pode mover a demanda migrada para uma coluna customizada em um novo quadro
      const customBoard = migratedGestao.createKanbanBoard(adminActor, {
        title: 'Quadro Pós-Migração',
        columns: [{ title: 'Coluna Única Custom', mappedStatus: 'em_revisao' }],
      });
      const moved = migratedGestao.updateDemandKanban(existingDemands[0].id, adminActor, {
        kanbanBoardId: customBoard.id,
        kanbanColumn: customBoard.columns[0].id,
      });
      expect(moved.kanbanBoardId).toBe(customBoard.id);
      expect(moved.kanbanColumn).toBe(customBoard.columns[0].id);
      expect(moved.status).toBe('em_revisao');

      // FKs preservadas: PRAGMA foreign_key_check limpo e exclusão aciona ON DELETE SET NULL no cronograma
      expect(legacyDb.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      migratedGestao.deleteDemand('d-leg', adminActor);
      expect(migratedGestao.listScheduleItems(adminActor)[0].demandId).toBeNull();
      legacyDb.close();
    });
  });

  describe('POPs: 8 tipos de etapa, sanitização de ponteiros em 2 passagens e retrocompatibilidade', () => {
    it('aceita todos os 8 tipos de etapa, reordena 1..N e preserva ponteiros válidos entre etapas e subPopId', () => {
      const targetSubPop = gestaoDb.createPop(supA, { title: 'POP Filho de Triagem' });

      const pop = gestaoDb.createPop(supA, {
        title: 'POP Fluxo Completo',
        steps: [
          {
            id: 'st-fim',
            order: 80,
            type: 'fim',
            title: 'Encerrar',
            description: '',
            responsibleRole: 'Operador',
            estimatedMinutes: 1,
          },
          {
            id: 'st-ini',
            order: 10,
            type: 'inicio',
            title: 'Início',
            description: '',
            responsibleRole: 'Triagem',
            estimatedMinutes: 2,
            nextStepId: 'st-dec', // salto válido para etapa fora da ordem imediata
          },
          {
            id: 'st-acao',
            order: 20,
            type: 'acao',
            title: 'Executar ação',
            description: '',
            responsibleRole: 'Operador',
            estimatedMinutes: 5,
            nextStepId: 'st-esp',
          },
          {
            id: 'st-dec',
            order: 30,
            type: 'decisao',
            title: 'Validou?',
            description: '',
            responsibleRole: 'Supervisor',
            estimatedMinutes: 3,
            conditionYesLabel: 'Sim',
            conditionNoLabel: 'Voltar',
            conditionYesStepId: 'st-doc',
            conditionNoStepId: 'st-acao',
          },
          {
            id: 'st-esp',
            order: 40,
            type: 'espera',
            title: 'Aguardar SLA',
            description: '',
            responsibleRole: 'Sistema',
            estimatedMinutes: 10,
          },
          {
            id: 'st-alerta',
            order: 50,
            type: 'alerta',
            title: 'Risco crítico',
            description: '',
            responsibleRole: 'Supervisor',
            estimatedMinutes: 2,
          },
          {
            id: 'st-doc',
            order: 60,
            type: 'documento',
            title: 'Registrar evidência',
            description: '',
            responsibleRole: 'Operador',
            estimatedMinutes: 4,
          },
          {
            id: 'st-sub',
            order: 70,
            type: 'subpop',
            title: 'Executar sub-POP',
            description: '',
            responsibleRole: 'Operador',
            estimatedMinutes: 5,
            subPopId: `  ${targetSubPop.id}  `,
            nextStepId: 'st-fim',
          },
        ],
      });

      expect(pop.steps.map((s) => s.type)).toEqual([...POP_STEP_TYPES]);
      expect(pop.steps.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

      const byId = new Map(pop.steps.map((s) => [s.id, s]));
      expect(byId.get('st-ini')?.nextStepId).toBe('st-dec');
      expect(byId.get('st-acao')?.nextStepId).toBe('st-esp');
      expect(byId.get('st-dec')?.conditionYesStepId).toBe('st-doc');
      expect(byId.get('st-dec')?.conditionNoStepId).toBe('st-acao');
      expect(byId.get('st-sub')?.subPopId).toBe(targetSubPop.id);
      expect(byId.get('st-sub')?.nextStepId).toBe('st-fim');
    });

    it('sanitiza ponteiros inválidos, auto-referências, saídas de "fim", campos incompatíveis e auto-referência de subPopId', () => {
      const pop = gestaoDb.createPop(supA, {
        title: 'POP Sanitização',
        steps: [
          {
            id: 's1',
            order: 1,
            type: 'inicio',
            title: 'Começo',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            nextStepId: 's1', // auto-referência -> removida
            conditionYesLabel: 'Sim indevido',
            conditionNoLabel: 'Não indevido',
            conditionYesStepId: 's2',
            conditionNoStepId: 's3',
            subPopId: 'algum-pop',
          } as any,
          {
            id: 's2',
            order: 2,
            type: 'decisao',
            title: 'Decidir',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            conditionYesLabel: '  Ok  ',
            conditionNoLabel: '  ',
            conditionYesStepId: 'etapa-inexistente', // ID ausente -> removido
            conditionNoStepId: 's2', // auto-referência -> removida
            nextStepId: 's3', // incompatível com decisao -> removido
            subPopId: 'algum-pop', // incompatível com decisao -> removido
          } as any,
          {
            id: 's3',
            order: 3,
            type: 'fim',
            title: 'Término',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            nextStepId: 's1',
            conditionYesLabel: 'Sim',
            conditionNoLabel: 'Não',
            conditionYesStepId: 's1',
            conditionNoStepId: 's2',
            subPopId: 'algum-pop',
          } as any,
        ],
      });

      const [s1, s2, s3] = pop.steps;
      expect(s1.nextStepId).toBeUndefined();
      expect(s1.conditionYesLabel).toBeUndefined();
      expect(s1.conditionNoLabel).toBeUndefined();
      expect(s1.conditionYesStepId).toBeUndefined();
      expect(s1.conditionNoStepId).toBeUndefined();
      expect(s1.subPopId).toBeUndefined();

      expect(s2.conditionYesLabel).toBe('Ok');
      expect(s2.conditionNoLabel).toBeUndefined();
      expect(s2.conditionYesStepId).toBeUndefined();
      expect(s2.conditionNoStepId).toBeUndefined();
      expect(s2.nextStepId).toBeUndefined();
      expect(s2.subPopId).toBeUndefined();

      expect(s3.nextStepId).toBeUndefined();
      expect(s3.conditionYesLabel).toBeUndefined();
      expect(s3.conditionNoLabel).toBeUndefined();
      expect(s3.conditionYesStepId).toBeUndefined();
      expect(s3.conditionNoStepId).toBeUndefined();
      expect(s3.subPopId).toBeUndefined();

      // Em updatePop, subPopId igual ao próprio pop.id é removido; subPopId diferente é mantido; etapa removida limpa ponteiro órfão
      const otherPop = gestaoDb.createPop(supA, { title: 'Outro POP' });
      const updated = gestaoDb.updatePop(pop.id, supA, {
        steps: [
          {
            id: 's1',
            order: 1,
            type: 'subpop',
            title: 'Auto-subpop',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            subPopId: pop.id, // auto-referência ao próprio POP -> removida
            nextStepId: 's3', // s3 será removida neste update -> ponteiro órfão removido
          },
          {
            id: 's2',
            order: 2,
            type: 'subpop',
            title: 'Subpop válido',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            subPopId: otherPop.id,
          },
        ],
      });

      expect(updated.steps[0].subPopId).toBeUndefined();
      expect(updated.steps[0].nextStepId).toBeUndefined();
      expect(updated.steps[1].subPopId).toBe(otherPop.id);

      // Tipo de etapa inválido continua rejeitando com 400
      try {
        gestaoDb.createPop(supA, {
          title: 'Tipo inválido',
          steps: [{ id: 'x', order: 1, type: 'desconhecido' as any, title: 'X', description: '', responsibleRole: '', estimatedMinutes: null }],
        });
        expect.unreachable('Deveria lançar 400');
      } catch (err: any) {
        expect(err).toBeInstanceOf(GestaoOperationError);
        expect(err.status).toBe(400);
      }
    });

    it('preserva retrocompatibilidade ao ler steps_json legado sem os novos campos', () => {
      const legacySteps = [
        {
          id: 'leg-1',
          order: 1,
          type: 'inicio',
          title: 'Etapa Legada 1',
          description: 'Descrição legada',
          responsibleRole: 'Operador',
          estimatedMinutes: 5,
        },
        {
          id: 'leg-2',
          order: 2,
          type: 'acao',
          title: 'Etapa Legada 2',
          description: '',
          responsibleRole: '',
          estimatedMinutes: null,
        },
      ];

      const now = new Date().toISOString();
      appDb.db
        .prepare(
          `INSERT INTO gestao_pops (
            id, code, title, category, area, objective, owner_user_id,
            version, status, is_shared, steps_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'pop-legado-1',
          'POP-999',
          'POP Legado Persistido',
          'Geral',
          'Operações',
          '',
          supA.id,
          '1.0',
          'ativo',
          1,
          JSON.stringify(legacySteps),
          now,
          now
        );

      const loaded = gestaoDb.listPops(supA).find((p) => p.id === 'pop-legado-1');
      expect(loaded).toBeTruthy();
      expect(loaded!.steps).toHaveLength(2);
      expect(loaded!.steps[0]).toMatchObject({
        id: 'leg-1',
        order: 1,
        type: 'inicio',
        title: 'Etapa Legada 1',
      });
      expect(loaded!.steps[0].nextStepId).toBeUndefined();
      expect(loaded!.steps[0].position).toBeUndefined();
      expect(loaded!.steps[1].subPopId).toBeUndefined();
      expect(loaded!.steps[1].position).toBeUndefined();

      const updatedLegacy = gestaoDb.updatePop('pop-legado-1', supA, {
        steps: loaded!.steps.map((s) => ({ ...s, title: `${s.title} Atualizada` })),
      });
      expect(updatedLegacy.steps).toHaveLength(2);
      expect(updatedLegacy.steps[0].title).toBe('Etapa Legada 1 Atualizada');
      expect(updatedLegacy.steps[0].position).toBeUndefined();
    });

    it('persiste position arredondada quando válida e descarta posições inválidas sem erro', () => {
      const pop = gestaoDb.createPop(supA, {
        title: 'POP Posições 2D',
        steps: [
          {
            id: 'pos-valid',
            order: 1,
            type: 'inicio',
            title: 'Válida arredondada',
            description: '',
            responsibleRole: 'Operador',
            estimatedMinutes: 2,
            position: { x: 120.6, y: 240.2 },
          },
          {
            id: 'pos-null',
            order: 2,
            type: 'acao',
            title: 'Null',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: null,
          },
          {
            id: 'pos-nan',
            order: 3,
            type: 'acao',
            title: 'NaN',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: { x: Number.NaN, y: 10 },
          },
          {
            id: 'pos-inf',
            order: 4,
            type: 'acao',
            title: 'Infinity',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: { x: Number.POSITIVE_INFINITY, y: 10 },
          },
          {
            id: 'pos-missing-y',
            order: 5,
            type: 'acao',
            title: 'Sem y',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: { x: 10 } as any,
          },
          {
            id: 'pos-empty-str',
            order: 6,
            type: 'acao',
            title: 'String vazia',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: { x: '', y: 10 } as any,
          },
          {
            id: 'pos-str',
            order: 7,
            type: 'acao',
            title: 'String ruim',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: 'bad' as any,
          },
          {
            id: 'pos-arr',
            order: 8,
            type: 'fim',
            title: 'Array inválido',
            description: '',
            responsibleRole: '',
            estimatedMinutes: null,
            position: [] as any,
          },
        ],
      });

      const byId = new Map(pop.steps.map((s) => [s.id, s]));
      expect(byId.get('pos-valid')?.position).toEqual({ x: 121, y: 240 });
      expect(byId.get('pos-null')?.position).toBeUndefined();
      expect(byId.get('pos-nan')?.position).toBeUndefined();
      expect(byId.get('pos-inf')?.position).toBeUndefined();
      expect(byId.get('pos-missing-y')?.position).toBeUndefined();
      expect(byId.get('pos-empty-str')?.position).toBeUndefined();
      expect(byId.get('pos-str')?.position).toBeUndefined();
      expect(byId.get('pos-arr')?.position).toBeUndefined();

      const reloaded = gestaoDb.listPops(supA).find((p) => p.id === pop.id);
      expect(reloaded?.steps[0].position).toEqual({ x: 121, y: 240 });
      expect(reloaded?.steps[1].position).toBeUndefined();

      const updated = gestaoDb.updatePop(pop.id, supA, {
        steps: [
          {
            ...byId.get('pos-valid')!,
            position: { x: -12.4, y: -0.1 },
          },
          {
            ...byId.get('pos-arr')!,
            position: { x: 300.4, y: 450.9 },
          },
        ],
      });

      expect(updated.steps[0].position).toEqual({ x: -12, y: 0 });
      expect(updated.steps[1].position).toEqual({ x: 300, y: 451 });
    });
  });
});
