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

describe('API Router, RBAC, Auto-Save e Permissões do WhatsApp Baias', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: true });
  });

  it('bloqueia IPs fora da whitelist e permite os IPs IPv4 e blocos IPv6 /48 autorizados', async () => {
    const blocked = await callApi(handler, {
      method: 'GET',
      url: '/api/health',
      ip: '189.10.20.30',
    });
    expect(blocked.status).toBe(403);

    const allowedIpv6 = await callApi(handler, {
      method: 'GET',
      url: '/api/health',
      ip: '2804:431:80f7:7700::abcd',
    });
    expect(allowedIpv6.status).toBe(200);
    expect(allowedIpv6.data.ok).toBe(true);

    const allowedIpv4 = await callApi(handler, {
      method: 'GET',
      url: '/api/health',
      ip: '201.93.163.133',
    });
    expect(allowedIpv4.status).toBe(200);
  });

  it('respeita a hierarquia de relatórios entre Admin, Gerente, Supervisor e Operador e suporta auto-save', async () => {
    // 1. Admin faz login
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.data.token as string;

    // 2. Admin cria Gerente, Supervisor A, Supervisor B, Operador A1 (ligado a Sup A) e Operador B1 (ligado a Sup B)
    const gerenteRes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'gerente1', displayName: 'Gerente Geral', password: '123', role: 'gerente' },
    });
    expect(gerenteRes.status).toBe(201);

    const supARes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'supA', displayName: 'Supervisor Alpha', password: '123', role: 'supervisor' },
    });
    expect(supARes.status).toBe(201);
    const supA = supARes.data.user;

    const supBRes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'supB', displayName: 'Supervisor Beta', password: '123', role: 'supervisor' },
    });
    expect(supBRes.status).toBe(201);
    const supB = supBRes.data.user;

    const opA1Res = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: {
        username: 'opA1',
        displayName: 'Operador A1',
        password: '123',
        role: 'operador',
        supervisorId: supA.id,
      },
    });
    expect(opA1Res.status).toBe(201);
    const opA1 = opA1Res.data.user;
    expect(opA1.supervisorName).toBe('Supervisor Alpha');

    const opB1Res = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: {
        username: 'opB1',
        displayName: 'Operador B1',
        password: '123',
        role: 'operador',
        supervisorId: supB.id,
      },
    });
    expect(opB1Res.status).toBe(201);
    const opB1 = opB1Res.data.user;

    const gerenteToken = signAuthToken({ id: gerenteRes.data.user.id, username: 'gerente1', role: 'gerente' });
    const supAToken = signAuthToken({ id: supA.id, username: 'supA', role: 'supervisor' });
    const opA1Token = signAuthToken({ id: opA1.id, username: 'opA1', role: 'operador' });
    const opB1Token = signAuthToken({ id: opB1.id, username: 'opB1', role: 'operador' });

    // 3. Operador A1 faz auto-save de um relatório e depois atualiza o mesmo relatório (sem duplicar)
    const auto1 = await callApi(handler, {
      method: 'POST',
      url: '/api/reports/autosave',
      token: opA1Token,
      body: {
        id: 'rep-op-a1',
        title: 'Relatório Diário A1',
        displayDate: '2026-10-28',
        displayTime: '10:00',
        templateId: 'atividades-padrao',
        templateTitle: 'Relatório de Atividades',
        templateCategory: 'geral',
        isExpandable: true,
        tasks: [{ id: 't1', title: 'ATENDIMENTO', start: '09:00', end: '10:00', category: 'Rotina', description: 'Teste' }],
        reportText: 'Versão 1',
      },
    });
    expect(auto1.status).toBe(200);
    expect(auto1.data.report.title).toBe('Operador A1 - 28/10/2026 - 10:00');

    const auto2 = await callApi(handler, {
      method: 'POST',
      url: '/api/reports/autosave',
      token: opA1Token,
      body: {
        id: 'rep-op-a1',
        title: 'Relatório Diário A1',
        displayDate: '2026-10-28',
        displayTime: '10:15',
        templateId: 'atividades-padrao',
        templateTitle: 'Relatório de Atividades',
        templateCategory: 'geral',
        isExpandable: true,
        tasks: [
          { id: 't1', title: 'ATENDIMENTO', start: '09:00', end: '10:00', category: 'Rotina', description: 'Teste' },
          { id: 't2', title: 'FOLLOW UP', start: '10:00', end: '10:15', category: 'Rotina', description: 'Teste 2' },
        ],
        reportText: 'Versão 2 Atualizada Automaticamente',
      },
    });
    expect(auto2.status).toBe(200);
    expect(auto2.data.report.reportText).toBe('Versão 2 Atualizada Automaticamente');
    expect(auto2.data.report.taskCount).toBe(2);

    // 4. Operador B1 e Supervisor A também salvam relatórios
    await callApi(handler, {
      method: 'POST',
      url: '/api/reports/autosave',
      token: opB1Token,
      body: {
        id: 'rep-op-b1',
        title: 'Relatório Diário B1',
        displayDate: '2026-10-28',
        displayTime: '11:00',
        templateId: 'atividades-padrao',
        templateTitle: 'Relatório de Atividades',
        templateCategory: 'geral',
        isExpandable: true,
        tasks: [],
        reportText: 'Relatório do B1',
      },
    });

    await callApi(handler, {
      method: 'POST',
      url: '/api/reports/autosave',
      token: supAToken,
      body: {
        id: 'rep-sup-a',
        title: 'Relatório Supervisor Alpha',
        displayDate: '2026-10-28',
        displayTime: '11:30',
        templateId: 'atividades-padrao',
        templateTitle: 'Relatório de Atividades',
        templateCategory: 'geral',
        isExpandable: true,
        tasks: [],
        reportText: 'Relatório do Sup A',
      },
    });

    // 5. Verificar visibilidade:
    // Operador A1 vê apenas o próprio (1 relatório)
    const listOpA1 = await callApi(handler, { method: 'GET', url: '/api/reports', token: opA1Token });
    expect(listOpA1.data.reports.map((r: any) => r.id)).toEqual(['rep-op-a1']);

    // Supervisor A vê o próprio + o do Operador A1 (não vê o do Operador B1)
    const listSupA = await callApi(handler, { method: 'GET', url: '/api/reports', token: supAToken });
    expect(listSupA.data.reports.map((r: any) => r.id).sort()).toEqual(['rep-op-a1', 'rep-sup-a']);

    // Gerente vê todos os 3 relatórios
    const listGerente = await callApi(handler, { method: 'GET', url: '/api/reports', token: gerenteToken });
    expect(listGerente.data.reports.length).toBe(3);

    // Admin vê todos os 3 relatórios
    const listAdmin = await callApi(handler, { method: 'GET', url: '/api/reports', token: adminToken });
    expect(listAdmin.data.reports.length).toBe(3);

    // Supervisor não pode excluir relatório, mas Admin pode
    const delBySup = await callApi(handler, {
      method: 'DELETE',
      url: '/api/reports/rep-op-a1',
      token: supAToken,
    });
    expect(delBySup.status).toBe(403);

    const delByAdmin = await callApi(handler, {
      method: 'DELETE',
      url: '/api/reports/rep-op-a1',
      token: adminToken,
    });
    expect(delByAdmin.status).toBe(200);
  });

  it('aplica restrições de operadores nos relatórios (título automático, renomeação proibida e restrição de templates)', async () => {
    // 1. Criar operador
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    const adminToken = adminLogin.data.token as string;

    const opRes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: {
        username: 'carlos_op',
        displayName: 'Carlos Eduardo da Silva',
        password: '123',
        role: 'operador',
      },
    });
    expect(opRes.status).toBe(201);
    const opToken = signAuthToken({ id: opRes.data.user.id, username: 'carlos_op', role: 'operador' });

    // 2. Operador salva relatório de atividades: título deve ser padronizado para "Carlos Silva - 30/10/2026 - 12:45"
    const saveRes = await callApi(handler, {
      method: 'POST',
      url: '/api/reports',
      token: opToken,
      body: {
        id: 'rep-carlos-1',
        title: 'Título Ignorado Pelo Servidor',
        displayDate: '2026-10-30',
        displayTime: '12:45',
        templateId: 'atividades-padrao',
        tasks: [{ id: 't1', title: 'Atendimento', start: '12:00', end: '12:45', category: 'Rotina' }],
      },
    });
    expect(saveRes.status).toBe(200);
    expect(saveRes.data.report.title).toBe('Carlos Silva - 30/10/2026 - 12:45');

    // 3. Operador salva relatório de TMA & Produtividade (permitido):
    const saveTmaRes = await callApi(handler, {
      method: 'POST',
      url: '/api/reports',
      token: opToken,
      body: {
        id: 'rep-carlos-tma',
        displayDate: '2026-10-30',
        displayTime: '14:00',
        templateId: 'produtividade-atendimento',
        tasks: [],
      },
    });
    expect(saveTmaRes.status).toBe(200);
    expect(saveTmaRes.data.report.templateId).toBe('produtividade-atendimento');
    expect(saveTmaRes.data.report.title).toBe('Carlos Silva - 30/10/2026 - 14:00');

    // 4. Operador tentando salvar modelo não permitido (ex: relatorio-incidente) é forçado para atividades-padrao:
    const saveRestritoRes = await callApi(handler, {
      method: 'POST',
      url: '/api/reports',
      token: opToken,
      body: {
        id: 'rep-carlos-restrito',
        displayDate: '2026-10-30',
        displayTime: '15:30',
        templateId: 'relatorio-incidente',
        tasks: [],
      },
    });
    expect(saveRestritoRes.status).toBe(200);
    expect(saveRestritoRes.data.report.templateId).toBe('atividades-padrao');
    expect(saveRestritoRes.data.report.title).toBe('Carlos Silva - 30/10/2026 - 15:30');

    // 5. Operador não pode renomear relatório:
    const renameRes = await callApi(handler, {
      method: 'PUT',
      url: '/api/reports/rep-carlos-1',
      token: opToken,
      body: { title: 'Tentativa de Alterar Título' },
    });
    expect(renameRes.status).toBe(403);
    expect(renameRes.data.erro).toContain('Operadores não podem alterar o título');
  });

  it('aplica permissões do Controle de WhatsApps (Supervisor pode registrar/alterar mas não manutenção nem excluir)', async () => {
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    const adminToken = adminLogin.data.token as string;

    const supRes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'sup1', displayName: 'Supervisor 1', password: '123', role: 'supervisor' },
    });
    const supToken = signAuthToken({ id: supRes.data.user.id, username: 'sup1', role: 'supervisor' });

    const mapaInicial = {
      versao: 3,
      atualizadoEm: '2026-10-28T12:00:00Z',
      salas: [
        {
          id: 'sala-1',
          nome: 'Comercial 1',
          mesas: [{ id: 'mesa-1', nome: '1º Equipe', sigla: 'OP1', supervisor: 'João', lugares: {} }],
        },
      ],
      celulares: [
        {
          id: 'cel-1',
          cor: 'Azul',
          vagas: [{ id: 'vaga-1', rotulo: 'Messenger 1', whatsapp: { situacao: 'OK' } }],
        },
      ],
      historico: [],
      manutencoes: [],
      manutencaoAtual: null,
    };

    // Admin salva mapa inicial
    const saveInit = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: adminToken,
      body: { mapa: mapaInicial },
    });
    expect(saveInit.status).toBe(200);

    // Supervisor altera situação e adiciona um novo celular -> PERMITIDO (200)
    const mapaAlterado = {
      ...mapaInicial,
      celulares: [
        {
          id: 'cel-1',
          cor: 'Azul',
          vagas: [{ id: 'vaga-1', rotulo: 'Messenger 1', whatsapp: { situacao: 'BANIDO' } }],
        },
        {
          id: 'cel-2',
          cor: 'Preto',
          vagas: [],
        },
      ],
    };
    const supAlter = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: supToken,
      body: { mapa: mapaAlterado },
    });
    expect(supAlter.status).toBe(200);

    // Supervisor tenta iniciar manutenção -> BLOQUEADO (403)
    const supManut = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: supToken,
      body: {
        mapa: {
          ...mapaAlterado,
          manutencaoAtual: { id: 'm1', inicio: '2026-10-28T12:10:00Z', janela: 'MANHA', conferidos: [], acoes: [] },
        },
      },
    });
    expect(supManut.status).toBe(403);

    // Supervisor tenta excluir celular existente -> BLOQUEADO (403)
    const supDeleteCel = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: supToken,
      body: {
        mapa: {
          ...mapaAlterado,
          celulares: [mapaAlterado.celulares[0]], // removeu cel-2
        },
      },
    });
    expect(supDeleteCel.status).toBe(403);
  });

  it('isola completamente os rascunhos (/api/drafts) e o relatório em edição de cada conta, sem sincronizar entre contas diferentes', async () => {
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    const adminToken = adminLogin.data.token as string;
    const adminUser = adminLogin.data.user;

    const op1Res = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'op1', displayName: 'Operador 1', password: '123', role: 'operador' },
    });
    const op1 = op1Res.data.user;
    const op1Token = signAuthToken({ id: op1.id, username: 'op1', role: 'operador' });

    const op2Res = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'op2', displayName: 'Operador 2', password: '123', role: 'operador' },
    });
    const op2 = op2Res.data.user;
    const op2Token = signAuthToken({ id: op2.id, username: 'op2', role: 'operador' });

    // 1. Operador 1 salva rascunho de tarefas e campos na sua conta
    await callApi(handler, {
      method: 'PUT',
      url: '/api/drafts',
      token: op1Token,
      body: {
        activeTemplateId: 'atividades-padrao',
        tasksByTemplate: {
          'atividades-padrao': [{ id: 't-op1', title: 'TAREFA EXCLUSIVA OP1', start: '08:00', end: '09:00' }],
        },
        fieldsByTemplate: {
          'atividades-padrao': { obs: 'Observação do OP1' },
        },
        activeReportIds: {
          'atividades-padrao': 'relatorio-op1',
        },
      },
    });

    // 2. Operador 2 e Admin consultam seus próprios /api/drafts -> devem vir vazios e jamais mostrar os dados do Operador 1
    const op2Drafts = await callApi(handler, {
      method: 'GET',
      url: '/api/drafts',
      token: op2Token,
    });
    expect(op2Drafts.status).toBe(200);
    expect(op2Drafts.data.drafts.tasksByTemplate).toEqual({});
    expect(op2Drafts.data.drafts.fieldsByTemplate).toEqual({});
    expect(op2Drafts.data.drafts.activeReportIds).toEqual({});

    const adminDrafts = await callApi(handler, {
      method: 'GET',
      url: '/api/drafts',
      token: adminToken,
    });
    expect(adminDrafts.status).toBe(200);
    expect(adminDrafts.data.drafts.tasksByTemplate).toEqual({});

    // 3. Operador 1 auto-salva seu relatório 'relatorio-op1'
    const op1Saved = await callApi(handler, {
      method: 'POST',
      url: '/api/reports/autosave',
      token: op1Token,
      body: {
        id: 'relatorio-op1',
        title: 'Relatório do Operador 1',
        displayDate: '2026-10-28',
        displayTime: '09:00',
        templateId: 'atividades-padrao',
        templateTitle: 'Relatório de Atividades',
        templateCategory: 'geral',
        isExpandable: true,
        tasks: [{ id: 't-op1', title: 'TAREFA EXCLUSIVA OP1', start: '08:00', end: '09:00' }],
        reportText: 'Texto exclusivo do Operador 1',
      },
    });
    expect(op1Saved.status).toBe(200);
    expect(op1Saved.data.report.id).toBe('relatorio-op1');
    expect(op1Saved.data.report.userId).toBe(op1.id);

    // 4. Mesmo se o Admin (ou outro usuário) enviar o mesmo ID 'relatorio-op1' no auto-save,
    // o servidor NÃO sobrescreve o relatório do Operador 1: cria um novo relatório próprio para o Admin!
    const adminSaved = await callApi(handler, {
      method: 'POST',
      url: '/api/reports/autosave',
      token: adminToken,
      body: {
        id: 'relatorio-op1',
        title: 'Relatório do Admin',
        displayDate: '2026-10-28',
        displayTime: '09:30',
        templateId: 'atividades-padrao',
        templateTitle: 'Relatório de Atividades',
        templateCategory: 'geral',
        isExpandable: true,
        tasks: [],
        reportText: 'Texto exclusivo do Admin',
      },
    });
    expect(adminSaved.status).toBe(200);
    expect(adminSaved.data.report.id).not.toBe('relatorio-op1');
    expect(adminSaved.data.report.userId).toBe(adminUser.id);

    // 5. O relatório original do Operador 1 permanece intacto
    const op1Reports = await callApi(handler, {
      method: 'GET',
      url: '/api/reports',
      token: op1Token,
    });
    expect(op1Reports.data.reports).toHaveLength(1);
    expect(op1Reports.data.reports[0].id).toBe('relatorio-op1');
    expect(op1Reports.data.reports[0].reportText).toBe('Texto exclusivo do Operador 1');
  });

  it('permite que qualquer usuário autenticado altere sua própria senha via PUT /api/auth/password e salve preferência de tema', async () => {
    // 1. Admin cria um usuário de teste
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    const adminToken = adminLogin.data.token as string;

    const userRes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'user_troca', displayName: 'Usuário Troca Senha', password: 'senhaAntiga123', role: 'operador' },
    });
    expect(userRes.status).toBe(201);

    // 2. Login com a senha antiga
    const login1 = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'user_troca', password: 'senhaAntiga123' },
    });
    expect(login1.status).toBe(200);
    const userToken = login1.data.token as string;

    // 3. Tentativa de troca com senha atual errada -> Erro 400
    const errTroca = await callApi(handler, {
      method: 'PUT',
      url: '/api/auth/password',
      token: userToken,
      body: { currentPassword: 'senhaErrada', newPassword: 'senhaNova456' },
    });
    expect(errTroca.status).toBe(400);
    expect(errTroca.data.erro).toContain('incorreta');

    // 4. Troca com senha atual correta -> Sucesso 200
    const okTroca = await callApi(handler, {
      method: 'PUT',
      url: '/api/auth/password',
      token: userToken,
      body: { currentPassword: 'senhaAntiga123', newPassword: 'senhaNova456' },
    });
    expect(okTroca.status).toBe(200);
    expect(okTroca.data.ok).toBe(true);

    // 5. Testar login com a nova senha
    const loginNovo = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'user_troca', password: 'senhaNova456' },
    });
    expect(loginNovo.status).toBe(200);
    const novoToken = loginNovo.data.token as string;

    // 6. Testar persistência de preferência de tema no drafts
    await callApi(handler, {
      method: 'PUT',
      url: '/api/drafts',
      token: novoToken,
      body: {
        activeTemplateId: 'atividades-padrao',
        tasksByTemplate: {},
        fieldsByTemplate: {},
        activeReportIds: {},
        theme: 'dark',
      },
    });

    const getDrafts = await callApi(handler, {
      method: 'GET',
      url: '/api/drafts',
      token: novoToken,
    });
    expect(getDrafts.status).toBe(200);
    expect(getDrafts.data.drafts.theme).toBe('dark');
  });

  it('aplica permissões estritas para Supervisor e Gerente no Controle de WhatsApps', async () => {
    // 1. Admin faz login
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    const adminToken = adminLogin.data.token as string;

    // 2. Cria 2 Supervisores e 1 Gerente
    const sup1Res = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'sup_maria', displayName: 'Maria Silva', password: '123', role: 'supervisor' },
    });
    const sup1 = sup1Res.data.user;

    const sup2Res = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'sup_joao', displayName: 'João Santos', password: '123', role: 'supervisor' },
    });
    const sup2 = sup2Res.data.user;

    const gerRes = await callApi(handler, {
      method: 'POST',
      url: '/api/users',
      token: adminToken,
      body: { username: 'ger_carlos', displayName: 'Carlos Gerente', password: '123', role: 'gerente' },
    });
    const gerente = gerRes.data.user;

    const sup1Token = signAuthToken({ id: sup1.id, username: sup1.username, role: sup1.role });
    const sup2Token = signAuthToken({ id: sup2.id, username: sup2.username, role: sup2.role });
    const gerToken = signAuthToken({ id: gerente.id, username: gerente.username, role: gerente.role });

    // 3. Admin cria mapa com 2 mesas: Mesa 1 (alocada para Maria) e Mesa 2 (alocada para João)
    const baseMap = {
      versao: 3,
      atualizadoEm: new Date().toISOString(),
      salas: [
        {
          id: 'sala-1',
          nome: 'Operação Central',
          mesas: [
            {
              id: 'mesa-1',
              nome: 'Equipe Maria',
              sigla: 'EQ1',
              supervisor: 'Maria Silva',
              supervisorUserId: sup1.id,
              whatsappSupervisor: 'PC',
              esq: 2,
              dir: 2,
              centro: 'SUP',
              inicio: 'sup',
              desativadas: [],
              lugares: {
                SUP: { operador: 'Maria Silva', whatsapp: { situacao: 'OK', mudouEm: new Date().toISOString() } },
                E1: { operador: 'Op 1A', whatsapp: { situacao: 'OK', mudouEm: new Date().toISOString() } },
                D1: { operador: 'Op 1B', whatsapp: { situacao: 'OK', mudouEm: new Date().toISOString() } },
              },
            },
            {
              id: 'mesa-2',
              nome: 'Equipe João',
              sigla: 'EQ2',
              supervisor: 'João Santos',
              supervisorUserId: sup2.id,
              whatsappSupervisor: 'PC',
              esq: 2,
              dir: 2,
              centro: 'SUP',
              inicio: 'sup',
              desativadas: [],
              lugares: {
                SUP: { operador: 'João Santos', whatsapp: { situacao: 'OK', mudouEm: new Date().toISOString() } },
                E1: { operador: 'Op 2A', whatsapp: { situacao: 'OK', mudouEm: new Date().toISOString() } },
                D1: { operador: 'Op 2B', whatsapp: { situacao: 'OK', mudouEm: new Date().toISOString() } },
              },
            },
          ],
        },
      ],
      celulares: [],
      historico: [],
      manutencoes: [],
      manutencaoAtual: null,
      inicioDoHistorico: new Date().toISOString(),
    };

    const saveMapAdmin = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: adminToken,
      body: { mapa: baseMap },
    });
    expect(saveMapAdmin.status).toBe(200);

    // 4. Supervisor 1 (Maria) edita o status na sua própria mesa -> Sucesso 200
    const sup1EditOwn = JSON.parse(JSON.stringify(baseMap));
    sup1EditOwn.salas[0].mesas[0].lugares.E1.whatsapp.situacao = 'BANIDO';
    const resSup1Own = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: sup1Token,
      body: { mapa: sup1EditOwn },
    });
    expect(resSup1Own.status).toBe(200);

    // 5. Supervisor 1 tenta alterar um lugar na mesa do Supervisor 2 (João) -> Erro 403
    const sup1EditOther = JSON.parse(JSON.stringify(sup1EditOwn));
    sup1EditOther.salas[0].mesas[1].lugares.E1.whatsapp.situacao = 'BANIDO';
    const resSup1Other = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: sup1Token,
      body: { mapa: sup1EditOther },
    });
    expect(resSup1Other.status).toBe(403);
    expect(resSup1Other.data.erro).toContain('Supervisores só podem alterar lugares da sua própria mesa');

    // 6. Supervisor 1 tenta iniciar manutenção -> Erro 403
    const sup1Maintenance = JSON.parse(JSON.stringify(sup1EditOwn));
    sup1Maintenance.manutencaoAtual = { id: 'manut-1', inicio: new Date().toISOString() };
    const resSup1Maint = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: sup1Token,
      body: { mapa: sup1Maintenance },
    });
    expect(resSup1Maint.status).toBe(403);
    expect(resSup1Maint.data.erro).toContain('manutenção');

    // 7. Supervisor 1 tenta alterar a alocação de supervisor de sua mesa -> Erro 403
    const sup1ChangeSup = JSON.parse(JSON.stringify(sup1EditOwn));
    sup1ChangeSup.salas[0].mesas[0].supervisorUserId = sup2.id;
    const resSup1ChangeSup = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: sup1Token,
      body: { mapa: sup1ChangeSup },
    });
    expect(resSup1ChangeSup.status).toBe(403);
    expect(resSup1ChangeSup.data.erro).toContain('Apenas o Admin pode alocar ou alterar o supervisor da mesa');

    // 8. Gerente pode alterar lugares em qualquer mesa -> Sucesso 200
    const gerEdit = JSON.parse(JSON.stringify(sup1EditOwn));
    gerEdit.salas[0].mesas[0].lugares.D1.whatsapp.situacao = 'RESTRINGIDO';
    gerEdit.salas[0].mesas[1].lugares.D1.whatsapp.situacao = 'ANALISE';
    const resGerEdit = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: gerToken,
      body: { mapa: gerEdit },
    });
    expect(resGerEdit.status).toBe(200);

    // 9. Gerente tenta iniciar manutenção ou excluir mesa -> Erro 403
    const gerMaint = JSON.parse(JSON.stringify(gerEdit));
    gerMaint.manutencaoAtual = { id: 'manut-2', inicio: new Date().toISOString() };
    const resGerMaint = await callApi(handler, {
      method: 'PUT',
      url: '/api/whatsapp',
      token: gerToken,
      body: { mapa: gerMaint },
    });
    expect(resGerMaint.status).toBe(403);
  });

  it('restringe Escala, Relatório URA e Proxy Argus exclusivamente para Admin (403 para demais perfis)', async () => {
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.data.token as string;

    const nonAdminTokens: Record<'gerente' | 'supervisor' | 'operador', string> = {} as any;
    for (const role of ['gerente', 'supervisor', 'operador'] as const) {
      const created = await callApi(handler, {
        method: 'POST',
        url: '/api/users',
        token: adminToken,
        body: {
          username: `rbac_${role}`,
          displayName: `Usuário ${role}`,
          password: '123',
          role,
        },
      });
      expect(created.status).toBe(201);
      nonAdminTokens[role] = signAuthToken({
        id: created.data.user.id,
        username: created.data.user.username,
        role,
      });
    }

    const adminOnlyEndpoints: Array<{ method: string; url: string; body?: any }> = [
      { method: 'GET', url: '/api/escala' },
      { method: 'PUT', url: '/api/escala', body: { dados: {} } },
      { method: 'GET', url: '/api/relatorio-ura' },
      { method: 'PUT', url: '/api/relatorio-ura', body: { dados: {} } },
      { method: 'POST', url: '/api/argus?caminho=cmd/listargrupos', body: {} },
    ];

    for (const role of ['gerente', 'supervisor', 'operador'] as const) {
      for (const ep of adminOnlyEndpoints) {
        const res = await callApi(handler, {
          method: ep.method,
          url: ep.url,
          token: nonAdminTokens[role],
          body: ep.body,
        });
        expect(res.status, `${role} ${ep.method} ${ep.url}`).toBe(403);
      }
    }

    const adminEscala = await callApi(handler, {
      method: 'GET',
      url: '/api/escala',
      token: adminToken,
    });
    expect(adminEscala.status).toBe(200);

    const adminUra = await callApi(handler, {
      method: 'GET',
      url: '/api/relatorio-ura',
      token: adminToken,
    });
    expect(adminUra.status).toBe(200);
  });

  it('persiste catálogo global de sistemas do Novo Colaborador, bloqueia operador (403) e remove credenciais', async () => {
    const adminLogin = await callApi(handler, {
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'admin', password: process.env.ADMIN_PASSWORD || 'admin123' },
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.data.token as string;

    const roles = ['gerente', 'supervisor', 'operador'] as const;
    const tokens: Record<string, string> = {};
    for (const role of roles) {
      const res = await callApi(handler, {
        method: 'POST',
        url: '/api/users',
        token: adminToken,
        body: {
          username: `nc_${role}`,
          displayName: `NC ${role}`,
          password: '123',
          role,
        },
      });
      expect(res.status).toBe(201);
      tokens[role] = signAuthToken({
        id: res.data.user.id,
        username: res.data.user.username,
        role,
      });
    }

    // Sem autenticação -> 401
    const unauth = await callApi(handler, {
      method: 'GET',
      url: '/api/novo-colaborador/sistemas',
    });
    expect(unauth.status).toBe(401);

    // Operador -> 403 em GET e PUT
    const opGet = await callApi(handler, {
      method: 'GET',
      url: '/api/novo-colaborador/sistemas',
      token: tokens.operador,
    });
    expect(opGet.status).toBe(403);

    const opPut = await callApi(handler, {
      method: 'PUT',
      url: '/api/novo-colaborador/sistemas',
      token: tokens.operador,
      body: { sistemas: [] },
    });
    expect(opPut.status).toBe(403);

    // GET inicial retorna os 4 sistemas padrão
    const initialGet = await callApi(handler, {
      method: 'GET',
      url: '/api/novo-colaborador/sistemas',
      token: tokens.supervisor,
    });
    expect(initialGet.status).toBe(200);
    expect(initialGet.data.sistemas.map((s: any) => s.id)).toEqual([
      'vanguard',
      'argus',
      'benhub',
      'bencot',
    ]);

    // PUT inválido -> 400
    const badBody = await callApi(handler, {
      method: 'PUT',
      url: '/api/novo-colaborador/sistemas',
      token: adminToken,
      body: { sistemas: 'invalid' },
    });
    expect(badBody.status).toBe(400);

    const emptyName = await callApi(handler, {
      method: 'PUT',
      url: '/api/novo-colaborador/sistemas',
      token: adminToken,
      body: {
        sistemas: [
          {
            id: 'vanguard',
            systemName: '   ',
            active: true,
            allowGeneratePassword: true,
            hasLink: true,
            defaultLink: '',
          },
        ],
      },
    });
    expect(emptyName.status).toBe(400);

    // PUT válido sanitiza via whitelist e nunca grava login/password/link de colaborador
    const putRes = await callApi(handler, {
      method: 'PUT',
      url: '/api/novo-colaborador/sistemas',
      token: tokens.gerente,
      body: {
        sistemas: [
          {
            id: 'vanguard',
            systemName: 'Vanguard',
            active: true,
            allowGeneratePassword: true,
            hasLink: true,
            defaultLink: 'https://gestao.sistemacorban.com.br/index.php/',
            login: 'nao.salvar@empresa.com',
            password: 'SenhaConfidencial123',
            link: 'https://link-colaborador.local',
            benhubName: 'Não Persistir Nome',
          },
          {
            id: 'crm_vendas',
            systemName: 'CRM Vendas',
            active: true,
            allowGeneratePassword: false,
            hasLink: true,
            defaultLink: 'https://crm.empresa.com',
            includeNameField: true,
            namePart: 'first_last',
            nameFormatted: false,
            userFieldLabel: 'usuario',
            userAutoFillFormat: 'FIRST.LAST',
            emailDomain: '',
            emailChatLineCompensation: false,
            benhubName: 'Fulano Confidencial',
            login: 'crm.login',
            password: 'crm.password',
          },
        ],
      },
    });
    expect(putRes.status).toBe(200);
    expect(putRes.data.sistemas).toHaveLength(2);
    expect(putRes.data.sistemas[0].login).toBeUndefined();
    expect(putRes.data.sistemas[0].password).toBeUndefined();
    expect(putRes.data.sistemas[0].link).toBeUndefined();
    expect(putRes.data.sistemas[0].benhubName).toBeUndefined();
    expect(putRes.data.sistemas[1].benhubName).toBeUndefined();

    // Outro usuário (supervisor) lê o catálogo global persistido sem credenciais
    const supGet = await callApi(handler, {
      method: 'GET',
      url: '/api/novo-colaborador/sistemas',
      token: tokens.supervisor,
    });
    expect(supGet.status).toBe(200);
    expect(supGet.data.sistemas).toEqual([
      {
        id: 'vanguard',
        systemName: 'Vanguard',
        active: true,
        allowGeneratePassword: true,
        hasLink: true,
        defaultLink: 'https://gestao.sistemacorban.com.br/index.php/',
        includeNameField: false,
        namePart: 'full',
        nameFormatted: true,
        userFieldLabel: 'login',
        userAutoFillFormat: 'none',
        emailDomain: '',
        emailChatLineCompensation: false,
      },
      {
        id: 'crm_vendas',
        systemName: 'CRM Vendas',
        active: true,
        allowGeneratePassword: false,
        hasLink: true,
        defaultLink: 'https://crm.empresa.com',
        includeNameField: true,
        namePart: 'first_last',
        nameFormatted: false,
        userFieldLabel: 'usuario',
        userAutoFillFormat: 'FIRST.LAST',
        emailDomain: '',
        emailChatLineCompensation: false,
      },
    ]);
  });
});

