import { describe, it, expect, beforeEach } from 'vitest';
import { AppDatabase } from './db';
import { createApiHandler } from './apiRouter';
import { signAuthToken } from './auth';

function callApi(
  handler: ReturnType<typeof createApiHandler>,
  options: {
    method: string;
    url: string;
    body?: any;
    token?: string;
  }
): Promise<{ status: number; data: any; rawBytes: number }> {
  return new Promise((resolve) => {
    const req: any = {
      method: options.method,
      url: options.url,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      socket: {
        remoteAddress: '127.0.0.1',
      },
      body: options.body,
    };

    const res: any = {
      statusCode: 200,
      setHeader() {},
      end(payload?: string) {
        const raw = payload || '';
        resolve({
          status: this.statusCode,
          data: raw ? JSON.parse(raw) : null,
          rawBytes: Buffer.byteLength(raw, 'utf8'),
        });
      },
    };

    void handler(req, res);
  });
}

function localTodayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function localYesterdayIso(now = new Date()): string {
  const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return localTodayIso(prev);
}

describe('GET /api/dashboard/summary — RBAC, Agregação e Segurança', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false });
  });

  it('retorna 401 quando não autenticado', async () => {
    const res = await callApi(handler, {
      method: 'GET',
      url: '/api/dashboard/summary',
    });
    expect(res.status).toBe(401);
  });

  it('retorna resumo filtrado por RBAC para admin, gerente, supervisor e operador e mantém payload < 15 KB', async () => {
    const adminUser = db.listUsers().find((u) => u.role === 'admin')!;
    const gerenteUser = db.createUser({
      username: 'gerente1',
      displayName: 'Gerente Um',
      password: '123',
      role: 'gerente',
    });
    const supA = db.createUser({
      username: 'supA',
      displayName: 'Supervisor Alpha',
      password: '123',
      role: 'supervisor',
    });
    const supB = db.createUser({
      username: 'supB',
      displayName: 'Supervisor Beta',
      password: '123',
      role: 'supervisor',
    });
    const opA = db.createUser({
      username: 'opA',
      displayName: 'Operador A1',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });

    const today = localTodayIso();
    const yesterday = localYesterdayIso();
    const now = new Date();
    const thirtyHoursAgo = new Date(now.getTime() - 30 * 3_600_000).toISOString();
    const expiredIso = new Date(now.getTime() - 3_600_000).toISOString();

    // Feriado local hoje
    db.setAppState('feriados_locais', [{ data: today, descricao: 'Aniversário da Cidade' }]);

    // Rascunho do operador
    db.saveUserDrafts(opA.id, {
      activeTemplateId: 'produtividade-atendimento',
      tasksByTemplate: {
        'produtividade-atendimento': [
          { id: 't1', title: '123.456.789-00', category: 'Desbloqueados', durationMinutes: 15 },
        ],
      },
      fieldsByTemplate: {
        'produtividade-atendimento': { nome_colaborador: 'Operador A1' },
      },
    });

    // Tarefas atribuídas
    db.createAssignedTask(supA, {
      title: 'Conferir fila Alpha',
      description: 'Urgente',
      durationMinutes: 30,
      assigneeId: opA.id,
    });

    // Demandas e cronograma na Gestão
    db.gestao.createDemand(adminUser, {
      title: 'Demanda Crítica Atrasada',
      priority: 'critica',
      difficulty: 'alta',
      dueDate: yesterday,
      assignedUserId: opA.id,
    });
    db.gestao.createScheduleItem(adminUser, {
      userId: opA.id,
      date: today,
      title: 'Checklist Matinal',
      status: 'concluida',
    });

    // Mapa WhatsApp gigante (5000 eventos no histórico + 2 mesas de supervisores distintos)
    const bigHistorico = Array.from({ length: 5000 }, (_, i) => ({
      em: now.toISOString(),
      chave: `k-${i}`,
      tipo: 'SITUACAO',
      de: 'OK',
      para: 'BANIDO',
      codigo: 'OP1-E1',
      operador: 'Operador X',
      equipe: 'OP1',
      celular: 'Azul',
      vaga: 'Messenger 1',
    }));

    db.setAppState('whatsapp_mapa', {
      versao: 3,
      atualizadoEm: now.toISOString(),
      inicioDoHistorico: now.toISOString(),
      manutencaoAtual: null,
      manutencoes: [],
      historico: bigHistorico,
      celulares: [
        {
          id: 'cel-a',
          cor: 'Azul',
          hex: '#00B0F0',
          apelido: 'Azul Alpha',
          marca: 'SAMSUNG',
          usuarios: 1,
          mesaId: 'mesa-a',
          compartilhado: false,
          nomeBackup: 'Benconsig Comercial',
          vagas: [
            {
              id: 'v-bkp-a',
              grupo: 'Padrão',
              app: 'BUSINESS',
              rotulo: 'Business',
              baia: null,
              numero: '11999990000',
              whatsapp: { situacao: 'RESTRINGIDO', restritoAte: expiredIso, mudouEm: now.toISOString() },
            },
          ],
        },
        {
          id: 'cel-b',
          cor: 'Verde',
          hex: '#00B050',
          apelido: 'Verde Beta',
          marca: 'SAMSUNG',
          usuarios: 1,
          mesaId: 'mesa-b',
          compartilhado: false,
          nomeBackup: 'Benconsig Comercial',
          vagas: [],
        },
      ],
      salas: [
        {
          id: 'sala-1',
          nome: 'Comercial 1',
          mesas: [
            {
              id: 'mesa-a',
              nome: 'Equipe Alpha',
              sigla: 'OP1',
              supervisor: 'Supervisor Alpha',
              supervisorUserId: supA.id,
              whatsappSupervisor: 'PC',
              esq: 2,
              dir: 0,
              centro: 'SUP',
              inicio: 'sup',
              desativadas: [],
              lugares: {
                SUP: { operador: '', whatsapp: { situacao: 'OK', mudouEm: now.toISOString() } },
                E1: { operador: 'Operador A1', whatsapp: { situacao: 'BANIDO', mudouEm: now.toISOString() } },
                E2: { operador: 'Operador A2', whatsapp: { situacao: 'OK', mudouEm: now.toISOString() } },
              },
            },
            {
              id: 'mesa-b',
              nome: 'Equipe Beta',
              sigla: 'OP2',
              supervisor: 'Supervisor Beta',
              supervisorUserId: supB.id,
              whatsappSupervisor: 'PC',
              esq: 1,
              dir: 0,
              centro: 'SUP',
              inicio: 'sup',
              desativadas: [],
              lugares: {
                SUP: { operador: '', whatsapp: { situacao: 'OK', mudouEm: now.toISOString() } },
                E1: {
                  operador: 'Operador B1',
                  whatsapp: {
                    situacao: 'ANALISE',
                    analisePedidaEm: thirtyHoursAgo,
                    mudouEm: thirtyHoursAgo,
                  },
                },
              },
            },
          ],
        },
      ],
    });

    // Escala com base sem lote
    db.setAppState('escala_bases', {
      cadastro: { bases: ['BASE1', 'BASE2'], pessoas: ['Alpha', 'Beta'], semLote: ['BASE2'] },
      historico: [{ data: today, base: 'BASE1', responsavel: 'Alpha' }],
      resultados: {
        [today]: { data: today, atribuicoes: [{ base: 'BASE1', responsavel: 'Alpha' }], ausentes: [], semBase: [], avisos: [] },
      },
    });

    // URA & Ranking
    db.setAppState('relatorio_ura', {
      cadastro: [],
      apelidos: [],
      metas: {},
      historico: [
        { data: today, tipo: 'total_geral', nome: 'TOTAL GERAL', tma: 95, tmo: 120, leads: 400, custo: 1500, vendas: 22, clientes: 18 },
      ],
    });
    db.setAppState('ranking_config', {
      metas: {
        clt: { meta_vendedor: 5, meta_bonus_vendedor: 8, meta_supervisor: 20, meta_bonus_supervisor: 30, meta_cartao: 3 },
        estagio: { meta_vendedor: 3, meta_bonus_vendedor: 5, meta_supervisor: 12, meta_bonus_supervisor: 18, meta_cartao: 2 },
        meta_geral: 100,
      },
    });
    db.setAppState('ranking_historico', [
      {
        id: 'rk-1',
        dia: today,
        geradoEm: now.toISOString(),
        geradoPor: 'Admin',
        provedor: 'frases',
        legenda: 'Ranking do dia',
        relatorio: {
          dia: today,
          vendedores: [{ nome: 'V1' }, { nome: 'V2' }],
          supervisores: [],
          metaCartao: 3,
          tituloVendedor: 'Vendedores',
          tituloSupervisor: 'Supervisores',
          cabecalhoProjecao: 'Projeção',
          total: {
            portabilidade: 45,
            projetando: 15,
            potencial: 60,
            margemCartao: 10,
            andamento: 20,
            projecao: 80,
            elegiveis: 2,
          },
        },
      },
    ]);

    const adminToken = signAuthToken({ id: adminUser.id, username: adminUser.username, role: 'admin' });
    const gerenteToken = signAuthToken({ id: gerenteUser.id, username: gerenteUser.username, role: 'gerente' });
    const supAToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });
    const opAToken = signAuthToken({ id: opA.id, username: opA.username, role: 'operador' });

    // 1. Admin
    const adminRes = await callApi(handler, { method: 'GET', url: '/api/dashboard/summary', token: adminToken });
    expect(adminRes.status).toBe(200);
    expect(adminRes.rawBytes).toBeLessThan(15 * 1024);
    const adminSum = adminRes.data.summary;
    expect(adminSum.todayHoliday).toEqual({ data: today, descricao: 'Aniversário da Cidade' });
    expect(adminSum.whatsapp).toBeTruthy();
    expect(adminSum.whatsapp.banido).toBe(1);
    expect(adminSum.whatsapp.analiseAtrasada).toBe(1);
    expect(adminSum.whatsapp.vencidas).toBe(1);
    expect(adminSum.whatsapp.mesaCount).toBe(2);
    expect(adminSum.whatsapp.historico).toBeUndefined();
    expect(adminSum.whatsapp.salas).toBeUndefined();
    expect(adminSum.operations).toBeTruthy();
    expect(adminSum.operations.escala.semLoteCount).toBe(1);
    expect(adminSum.operations.escala.hasTodayDraw).toBe(true);
    expect(adminSum.operations.ura.leads).toBe(400);
    expect(adminSum.operations.ranking.progressPct).toBe(80);
    expect(adminSum.operations.activeUsersCount).toBeGreaterThanOrEqual(5);
    expect(adminSum.actionQueue.some((a: any) => a.source === 'escala')).toBe(true);
    expect(adminSum.actionQueue.some((a: any) => a.source === 'whatsapp')).toBe(true);
    expect(adminSum.actionQueue.some((a: any) => a.source === 'gestao')).toBe(true);

    // 2. Gerente (vê todos os WhatsApps, sem operations/Escala)
    const gerenteRes = await callApi(handler, { method: 'GET', url: '/api/dashboard/summary', token: gerenteToken });
    expect(gerenteRes.status).toBe(200);
    expect(gerenteRes.rawBytes).toBeLessThan(15 * 1024);
    expect(gerenteRes.data.summary.operations).toBeNull();
    expect(gerenteRes.data.summary.whatsapp.mesaCount).toBe(2);
    expect(gerenteRes.data.summary.actionQueue.some((a: any) => a.source === 'escala')).toBe(false);

    // 3. Supervisor A (estritamente filtrado à Mesa Alpha!)
    const supRes = await callApi(handler, { method: 'GET', url: '/api/dashboard/summary', token: supAToken });
    expect(supRes.status).toBe(200);
    expect(supRes.data.summary.operations).toBeNull();
    expect(supRes.data.summary.whatsapp.mesaCount).toBe(1);
    expect(supRes.data.summary.whatsapp.banido).toBe(1);
    expect(supRes.data.summary.whatsapp.analiseAtrasada).toBe(0); // pertence à Mesa Beta
    expect(supRes.data.summary.whatsapp.vencidas).toBe(1); // celular da Mesa Alpha
    expect(supRes.data.summary.actionQueue.some((a: any) => String(a.title).includes('OP2'))).toBe(false);

    // 4. Operador (sem WhatsApp, sem operations, sem BenCalls, sem Gestão, com rascunho próprio e tarefa sincronizada)
    const opRes = await callApi(handler, { method: 'GET', url: '/api/dashboard/summary', token: opAToken });
    expect(opRes.status).toBe(200);
    const opSum = opRes.data.summary;
    expect(opSum.whatsapp).toBeNull();
    expect(opSum.operations).toBeNull();
    expect(opSum.kpis.whatsappAttentionCount).toBeNull();
    expect(opSum.kpis.bencallsOpenCount).toBeNull();
    // 1 tarefa criada diretamente por supA + 1 tarefa sincronizada da demanda de adminUser atribuída a opA
    expect(opSum.kpis.pendingTasks).toBe(2);
    expect(opSum.kpis.gestaoOpenDemands).toBeNull();
    expect(opSum.kpis.gestaoOverdueDemands).toBeNull();
    expect(opSum.kpis.gestaoCriticalDemands).toBeNull();
    expect(opSum.kpis.gestaoScheduleDone).toBeNull();
    expect(opSum.kpis.gestaoScheduleTotal).toBeNull();
    expect(opSum.kpis.overdueTasks).toBe(opSum.kpis.overdueAssignedTasks);
    expect(opSum.kpis.overdueTargetToolId).toBe('tarefas');
    expect(opSum.draft.activeTemplateId).toBe('produtividade-atendimento');
    expect(opSum.draft.activeTaskCount).toBe(1);
    expect(opSum.draft.hasContent).toBe(true);
    expect(
      opSum.actionQueue.some(
        (a: any) =>
          a.source === 'whatsapp' ||
          a.source === 'escala' ||
          a.source === 'bencalls' ||
          a.source === 'gestao'
      )
    ).toBe(false);
  });

  it('deduplica atrasos e fila de ações entre Gestão e Tarefas para perfis gerenciais sem vazar Gestão ao operador', async () => {
    const adminUser = db.listUsers().find((u) => u.role === 'admin')!;
    const supA = db.createUser({
      username: 'sup_dedup',
      displayName: 'Supervisor Dedup',
      password: '123',
      role: 'supervisor',
    });
    const opA = db.createUser({
      username: 'op_dedup',
      displayName: 'Operador Dedup',
      password: '123',
      role: 'operador',
      supervisorId: supA.id,
    });

    const yesterday = localYesterdayIso();
    const seventyTwoHoursAgo = new Date(Date.now() - 72 * 3_600_000).toISOString();

    // 1. Demanda atrasada (dueDate = ontem) + tarefa sincronizada atrasada (+72h): deve contar 1x (Gestão) e gerar 1 alerta (gestao-*)
    const dOverdue = db.gestao.createDemand(supA, {
      title: 'Demanda Atrasada Sincronizada',
      priority: 'alta',
      dueDate: yesterday,
      assignedUserId: opA.id,
    });
    db.db
      .prepare(`UPDATE assigned_tasks SET created_at = ?, updated_at = ? WHERE id = ?`)
      .run(seventyTwoHoursAgo, seventyTwoHoursAgo, dOverdue.taskId!);

    // 2. Tarefa sem prazo vencido na Gestão, mas pendente há +72h: conta em overdueAssignedTasks e gera alerta task-overdue-*
    const tOnlyStale = db.createAssignedTask(supA, {
      title: 'Tarefa Antiga Sem Prazo Gestão',
      durationMinutes: 30,
      assigneeId: opA.id,
    });
    db.db
      .prepare(`UPDATE assigned_tasks SET created_at = ?, updated_at = ? WHERE id = ?`)
      .run(seventyTwoHoursAgo, seventyTwoHoursAgo, tOnlyStale.id);

    // 3. Demanda bloqueada (sem dueDate vencido, mas já alertada na Gestão) + tarefa atrasada (+72h):
    // conta em overdueAssignedTasks, mas fila de ações mantém apenas o alerta da Gestão
    const dBlocked = db.gestao.createDemand(supA, {
      title: 'Demanda Bloqueada Antiga',
      status: 'bloqueada',
      assignedUserId: opA.id,
    });
    db.db
      .prepare(`UPDATE assigned_tasks SET created_at = ?, updated_at = ? WHERE id = ?`)
      .run(seventyTwoHoursAgo, seventyTwoHoursAgo, dBlocked.taskId!);

    const adminToken = signAuthToken({ id: adminUser.id, username: adminUser.username, role: 'admin' });
    const supToken = signAuthToken({ id: supA.id, username: supA.username, role: 'supervisor' });
    const opToken = signAuthToken({ id: opA.id, username: opA.username, role: 'operador' });

    for (const token of [adminToken, supToken]) {
      const res = await callApi(handler, { method: 'GET', url: '/api/dashboard/summary', token });
      expect(res.status).toBe(200);
      const sum = res.data.summary;

      expect(sum.kpis.gestaoOverdueDemands).toBe(1);
      expect(sum.kpis.overdueAssignedTasks).toBe(2); // tOnlyStale + dBlocked.taskId (dOverdue.taskId deduplicada!)
      expect(sum.kpis.overdueTasks).toBe(sum.kpis.gestaoOverdueDemands + sum.kpis.overdueAssignedTasks);
      expect(sum.kpis.overdueTasks).toBe(3);

      const queueIds = sum.actionQueue.map((a: any) => a.id);
      expect(queueIds).toContain(`gestao-${dOverdue.id}`);
      expect(queueIds).not.toContain(`task-overdue-${dOverdue.taskId}`);
      expect(queueIds).toContain(`task-overdue-${tOnlyStale.id}`);
      expect(queueIds).toContain(`gestao-${dBlocked.id}`);
      expect(queueIds).not.toContain(`task-overdue-${dBlocked.taskId}`);
    }

    // Operador vê os 3 atrasos exclusivamente em Tarefas, sem qualquer KPI ou alerta de Gestão
    const opRes = await callApi(handler, { method: 'GET', url: '/api/dashboard/summary', token: opToken });
    expect(opRes.status).toBe(200);
    const opSum = opRes.data.summary;
    expect(opSum.kpis.gestaoOpenDemands).toBeNull();
    expect(opSum.kpis.gestaoOverdueDemands).toBeNull();
    expect(opSum.kpis.gestaoCriticalDemands).toBeNull();
    expect(opSum.kpis.gestaoScheduleDone).toBeNull();
    expect(opSum.kpis.gestaoScheduleTotal).toBeNull();
    expect(opSum.kpis.overdueAssignedTasks).toBe(3);
    expect(opSum.kpis.overdueTasks).toBe(3);
    expect(opSum.kpis.overdueTargetToolId).toBe('tarefas');
    expect(opSum.actionQueue.every((a: any) => a.source === 'tarefas' && a.targetToolId === 'tarefas')).toBe(true);
    expect(opSum.actionQueue).toHaveLength(3);
  });
});
