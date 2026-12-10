import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from './db';
import { createApiHandler } from './apiRouter';
import { signAuthToken } from './auth';
import { criarCofre } from './senhas/cripto';

function chamar(handler: ReturnType<typeof createApiHandler>, o: { method: string; url: string; body?: any; token?: string }): Promise<{ status: number; data: any; bruto: string }> {
  return new Promise((resolve) => {
    const req: any = { method: o.method, url: o.url, headers: o.token ? { authorization: `Bearer ${o.token}` } : {}, socket: { remoteAddress: '127.0.0.1' }, body: o.body === undefined ? undefined : JSON.stringify(o.body) };
    const res: any = { statusCode: 200, setHeader() {}, end(p?: string) { resolve({ status: this.statusCode, data: p ? JSON.parse(p) : null, bruto: p ?? '' }); } };
    void handler(req, res);
  });
}

describe('rotas do gerador de senhas', () => {
  let db: AppDatabase;
  let handler: ReturnType<typeof createApiHandler>;
  const tokens: Record<string, string> = {};
  const admin = (method: string, url: string, body?: any) => chamar(handler, { method, url, body, token: tokens.admin });

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    handler = createApiHandler(db, { enforceIp: false, senhasCofre: criarCofre(randomBytes(32).toString('base64')) });
    const a = db.authenticateUser(process.env.ADMIN_USERNAME || 'admin', process.env.ADMIN_PASSWORD || 'admin123')!;
    tokens.admin = signAuthToken({ id: a.id, username: a.username, role: a.role });
    for (const role of ['gerente', 'supervisor', 'operador'] as const) {
      const u = db.createUser({ username: `u_${role}`, displayName: role, password: 'senha-123456', role, supervisorId: null } as any);
      tokens[role] = signAuthToken({ id: u.id, username: u.username, role });
    }
  });

  it('só o admin acessa', async () => {
    for (const role of ['gerente', 'supervisor', 'operador']) {
      for (const [method, url] of [['GET', '/api/senhas/equipes'], ['GET', '/api/senhas/funcionarios'], ['POST', '/api/senhas/funcionarios'], ['POST', '/api/senhas/encerrar-lote'], ['GET', '/api/senhas/auditoria'], ['GET', '/api/senhas/progresso']]) {
        expect((await chamar(handler, { method, url, token: tokens[role], body: {} })).status, `${role} ${method} ${url}`).toBe(403);
      }
    }
    expect((await chamar(handler, { method: 'GET', url: '/api/senhas/equipes' })).status).toBe(401);
  });

  it('equipes iniciais e edição', async () => {
    const { data } = await admin('GET', '/api/senhas/equipes');
    expect(data.equipes).toHaveLength(8);
    expect(data.equipes).toContainEqual({ codigo: '9512', nome: 'Equipe Ariel' });
    expect((await admin('PUT', '/api/senhas/equipes', { equipes: [{ codigo: 'x', nome: 'A' }] })).status).toBe(400);
    const ok = await admin('PUT', '/api/senhas/equipes', { equipes: [...data.equipes, { codigo: '40000', nome: 'Equipe Nova' }] });
    expect(ok.data.equipes).toHaveLength(9);
  });

  it('cadastro: três senhas diferentes, cifradas no banco, e a equipe sai do código do login', async () => {
    const r = await admin('POST', '/api/senhas/funcionarios', { nome: 'Joao da Silva Pereira', login: 'joao.pereira@37006' });
    expect(r.status).toBe(201);
    const f = r.data.ficha;
    expect(f.login).toBe('JOAO.PEREIRA@37006');
    expect(f.equipeCodigo).toBe('37006');
    const senhas = ['vanguard', 'bencot', 'benhub'].map((s) => f.sistemas[s].senha);
    expect(new Set(senhas).size).toBe(3);
    expect(f.sistemas.vanguard.status).toBe('pendente');

    // Nenhuma senha em texto no banco nem na auditoria
    const tudo = JSON.stringify([
      db.db.prepare('SELECT * FROM senhas_sistemas').all(),
      db.db.prepare('SELECT * FROM senhas_auditoria').all(),
      db.db.prepare('SELECT * FROM senhas_funcionarios').all(),
    ]);
    for (const s of senhas) expect(tudo).not.toContain(s);
    const acoes = (db.db.prepare('SELECT acao FROM senhas_auditoria').all() as any[]).map((a) => a.acao);
    expect(acoes.filter((a) => a === 'gerou')).toHaveLength(3);
  });

  it('recusa login inválido, equipe desconhecida e login repetido em aberto', async () => {
    expect((await admin('POST', '/api/senhas/funcionarios', { nome: 'Ana Souza', login: 'ANA SOUZA' })).status).toBe(400);
    expect((await admin('POST', '/api/senhas/funcionarios', { nome: 'Ana Souza', login: 'ANA.SOUZA@11111' })).status).toBe(400);
    expect((await admin('POST', '/api/senhas/funcionarios', { nome: '', login: 'ANA.SOUZA@9512' })).status).toBe(400);
    expect((await admin('POST', '/api/senhas/funcionarios', { nome: 'Ana Souza', login: 'ANA.SOUZA@9512' })).status).toBe(201);
    expect((await admin('POST', '/api/senhas/funcionarios', { nome: 'Ana Souza', login: 'ana.souza@9512' })).status).toBe(409);
  });

  it('gerar outra mexe só no sistema pedido; marcar alterada guarda quem e quando', async () => {
    const f = (await admin('POST', '/api/senhas/funcionarios', { nome: 'Ana Souza', login: 'ANA.SOUZA@9512' })).data.ficha;
    await admin('POST', `/api/senhas/funcionarios/${f.id}/bencot/status`, { status: 'alterada' });
    const g = (await admin('POST', `/api/senhas/funcionarios/${f.id}/bencot/gerar`)).data.ficha;
    expect(g.sistemas.vanguard.senha).toBe(f.sistemas.vanguard.senha);
    expect(g.sistemas.benhub.senha).toBe(f.sistemas.benhub.senha);
    expect(g.sistemas.bencot.senha).not.toBe(f.sistemas.bencot.senha);
    expect(g.sistemas.bencot.status).toBe('pendente');
    expect(new Set(Object.values(g.sistemas).map((s: any) => s.senha)).size).toBe(3);

    const m = (await admin('POST', `/api/senhas/funcionarios/${f.id}/vanguard/status`, { status: 'alterada' })).data.ficha;
    expect(m.sistemas.vanguard.status).toBe('alterada');
    expect(m.sistemas.vanguard.alteradaPor).toBe('Administrador');
    expect(m.sistemas.vanguard.alteradaEm).toMatch(/^\d{4}-/);
    expect((await admin('POST', `/api/senhas/funcionarios/${f.id}/outro/gerar`)).status).toBe(400);
  });

  it('relatório com filtros e progresso; encerrar lote apaga só as senhas de quem trocou as três', async () => {
    const a = (await admin('POST', '/api/senhas/funcionarios', { nome: 'Ana Souza', login: 'ANA.SOUZA@9512' })).data.ficha;
    await admin('POST', '/api/senhas/funcionarios', { nome: 'Bia Lima', login: 'BIA.LIMA@9512' });
    await admin('POST', '/api/senhas/funcionarios', { nome: 'Caio Rocha', login: 'CAIO.ROCHA@37006' });
    for (const s of ['vanguard', 'bencot', 'benhub']) await admin('POST', `/api/senhas/funcionarios/${a.id}/${s}/status`, { status: 'alterada' });

    const todos = (await admin('GET', '/api/senhas/funcionarios')).data;
    expect(todos.fichas).toHaveLength(3);
    expect(todos.progresso).toEqual([
      { codigo: '37006', nome: 'Equipe Gabriel', total: 1, concluidos: 0 },
      { codigo: '9512', nome: 'Equipe Ariel', total: 2, concluidos: 1 },
    ]);
    expect((await admin('GET', '/api/senhas/progresso')).data.progresso).toEqual(todos.progresso);
    expect((await admin('GET', '/api/senhas/funcionarios?equipe=9512')).data.fichas).toHaveLength(2);
    expect((await admin('GET', '/api/senhas/funcionarios?status=alterada')).data.fichas.map((f: any) => f.nome)).toEqual(['Ana Souza']);
    expect((await admin('GET', '/api/senhas/funcionarios?status=pendente')).data.fichas).toHaveLength(2);
    expect((await admin('GET', '/api/senhas/funcionarios?de=2999-01-01')).data.fichas).toHaveLength(0);

    expect((await admin('POST', '/api/senhas/encerrar-lote')).data).toEqual({ encerrados: 1 });
    const depois = (await admin('GET', '/api/senhas/funcionarios')).data.fichas;
    expect(depois.map((f: any) => f.nome)).toEqual(['Bia Lima', 'Caio Rocha']);
    const linhaA = db.db.prepare('SELECT senha_cifrada, status, alterada_em FROM senhas_sistemas WHERE funcionario_id = ?').all(a.id) as any[];
    expect(linhaA.every((l) => l.senha_cifrada === null && l.status === 'alterada' && l.alterada_em)).toBe(true);
    expect((await admin('POST', `/api/senhas/funcionarios/${a.id}/vanguard/gerar`)).status).toBe(409);

    expect((await admin('POST', '/api/senhas/modelo/gerou', { campo: 'aRIelOio@33857' })).status).toBe(400);
    expect((await admin('POST', '/api/senhas/modelo/gerou', { campo: 'senha_argus' })).status).toBe(200);
    expect((await chamar(handler, { method: 'POST', url: '/api/senhas/modelo/gerou', token: tokens.operador, body: { campo: 'senha_argus' } })).status).toBe(403);
    await admin('POST', '/api/senhas/copias', { tipo: 'tudo' });
    const acoes = (await admin('GET', '/api/senhas/auditoria')).data.registros.map((r: any) => r.acao);
    expect(acoes).toEqual(expect.arrayContaining(['viu', 'marcou_alterada', 'encerrou_lote', 'copiou_tudo', 'gerou_no_modelo']));
  });

  it('sem SENHAS_CHAVE o gerador fica desligado', async () => {
    const h = createApiHandler(db, { enforceIp: false, senhasCofre: null });
    const r = await chamar(h, { method: 'POST', url: '/api/senhas/funcionarios', token: tokens.admin, body: { nome: 'Ana Souza', login: 'ANA.SOUZA@9512' } });
    expect(r.status).toBe(503);
    expect((await chamar(h, { method: 'GET', url: '/api/senhas/estado', token: tokens.admin })).data).toEqual({ ligado: false });
  });
});
