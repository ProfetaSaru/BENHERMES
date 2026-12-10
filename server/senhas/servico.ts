import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Cofre } from './cripto.ts';
import { SISTEMAS, outraSenha, partesDoNome, tresSenhas, type Sistema } from './regra.ts';

/**
 * Gerador de senhas: cadastro, troca de um sistema, status e o relatório "Senhas alteradas".
 * O BenHermes só gera, guarda cifrado e registra: a troca no Vanguard/BenCot/BenHub é manual.
 * Nenhuma mensagem de erro nem registro de auditoria leva a senha.
 */

export interface Equipe {
  codigo: string;
  nome: string;
}

export interface Quem {
  id: string;
  displayName: string;
}

export interface SistemaDaFicha {
  senha: string | null;
  status: 'pendente' | 'alterada';
  geradaEm: string;
  alteradaEm: string | null;
  alteradaPor: string | null;
}

export interface Ficha {
  id: string;
  nome: string;
  login: string;
  equipeCodigo: string;
  criadoEm: string;
  sistemas: Record<Sistema, SistemaDaFicha>;
}

export interface Filtros {
  equipe?: string;
  status?: 'pendente' | 'alterada';
  de?: string; // AAAA-MM-DD (data do cadastro)
  ate?: string;
}

export class ErroSenhas extends Error {
  status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

const LOGIN = /^[A-Z]+(\.[A-Z]+)*@(\d+)$/;

export class SenhasServico {
  private db: DatabaseSync;
  private cofre: Cofre | null;

  constructor(db: DatabaseSync, cofre: Cofre | null) {
    this.db = db;
    this.cofre = cofre;
  }

  get ligado() {
    return this.cofre !== null;
  }

  private exigirCofre(): Cofre {
    if (!this.cofre) throw new ErroSenhas(503, 'Gerador de senhas desligado: defina SENHAS_CHAVE no .env do servidor.');
    return this.cofre;
  }

  private auditar(quem: Quem, acao: string, extra: { funcionarioId?: string; sistema?: string; detalhe?: string } = {}) {
    this.db
      .prepare(
        `INSERT INTO senhas_auditoria (id, quando, usuario_id, usuario_nome, acao, funcionario_id, sistema, detalhe)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(randomUUID(), new Date().toISOString(), quem.id, quem.displayName, acao, extra.funcionarioId ?? null, extra.sistema ?? null, extra.detalhe ?? '');
  }

  // ---------------- equipes
  equipes(): Equipe[] {
    return this.db.prepare(`SELECT codigo, nome FROM senhas_equipes ORDER BY ordem, codigo`).all() as unknown as Equipe[];
  }

  salvarEquipes(lista: unknown, quem: Quem): Equipe[] {
    if (!Array.isArray(lista) || lista.length === 0) throw new ErroSenhas(400, 'Informe ao menos uma equipe.');
    const limpas = lista.map((e: any) => ({ codigo: String(e?.codigo ?? '').trim(), nome: String(e?.nome ?? '').trim() }));
    if (limpas.some((e) => !/^\d+$/.test(e.codigo) || !e.nome)) throw new ErroSenhas(400, 'Cada equipe precisa de um código numérico e um nome.');
    if (new Set(limpas.map((e) => e.codigo)).size !== limpas.length) throw new ErroSenhas(400, 'Há códigos de equipe repetidos.');
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM senhas_equipes');
      const inserir = this.db.prepare(`INSERT INTO senhas_equipes (codigo, nome, ordem) VALUES (?, ?, ?)`);
      limpas.forEach((e, i) => inserir.run(e.codigo, e.nome, i));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.auditar(quem, 'editou_equipes', { detalhe: `${limpas.length} equipes` });
    return this.equipes();
  }

  // ---------------- leitura
  private ficha(id: string): Ficha {
    const cofre = this.exigirCofre();
    const f = this.db.prepare(`SELECT * FROM senhas_funcionarios WHERE id = ?`).get(id) as any;
    if (!f) throw new ErroSenhas(404, 'Funcionário não encontrado.');
    const linhas = this.db.prepare(`SELECT * FROM senhas_sistemas WHERE funcionario_id = ?`).all(id) as any[];
    const sistemas = {} as Record<Sistema, SistemaDaFicha>;
    for (const s of SISTEMAS) {
      const l = linhas.find((x) => x.sistema === s);
      sistemas[s] = {
        senha: l?.senha_cifrada ? cofre.decifrar(l.senha_cifrada) : null,
        status: l?.status ?? 'pendente',
        geradaEm: l?.gerada_em ?? f.criado_em,
        alteradaEm: l?.alterada_em ?? null,
        alteradaPor: l?.alterada_por ?? null,
      };
    }
    return { id: f.id, nome: f.nome, login: f.login_vanguard, equipeCodigo: f.equipe_codigo, criadoEm: f.criado_em, sistemas };
  }

  private ativo(id: string) {
    const f = this.db.prepare(`SELECT nome, encerrado_em FROM senhas_funcionarios WHERE id = ?`).get(id) as any;
    if (!f) throw new ErroSenhas(404, 'Funcionário não encontrado.');
    if (f.encerrado_em) throw new ErroSenhas(409, 'O lote deste funcionário já foi encerrado.');
    return f as { nome: string };
  }

  // ---------------- cadastro
  cadastrar(entrada: { nome?: unknown; login?: unknown }, quem: Quem): Ficha {
    const cofre = this.exigirCofre();
    const nome = String(entrada.nome ?? '').trim().replace(/\s+/g, ' ');
    try {
      partesDoNome(nome);
    } catch {
      throw new ErroSenhas(400, 'Informe o nome completo.');
    }
    const login = String(entrada.login ?? '').trim().toUpperCase();
    const m = login.match(LOGIN);
    if (!m) throw new ErroSenhas(400, 'Login inválido: use PRIMEIRONOME.SOBRENOME@CODIGO, sem acentos.');
    const codigo = m[2];
    if (!this.equipes().some((e) => e.codigo === codigo)) throw new ErroSenhas(400, `Não há equipe com o código ${codigo}.`);
    const repetido = this.db.prepare(`SELECT 1 FROM senhas_funcionarios WHERE login_vanguard = ? AND encerrado_em IS NULL`).get(login);
    if (repetido) throw new ErroSenhas(409, 'Já existe um cadastro em aberto com este login.');

    const id = randomUUID();
    const agora = new Date().toISOString();
    const senhas = tresSenhas(nome);
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(`INSERT INTO senhas_funcionarios (id, nome, login_vanguard, equipe_codigo, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(id, nome, login, codigo, quem.displayName, agora);
      const inserir = this.db.prepare(`INSERT INTO senhas_sistemas (funcionario_id, sistema, senha_cifrada, status, gerada_em) VALUES (?, ?, ?, 'pendente', ?)`);
      for (const s of SISTEMAS) inserir.run(id, s, cofre.cifrar(senhas[s]), agora);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    for (const s of SISTEMAS) this.auditar(quem, 'gerou', { funcionarioId: id, sistema: s });
    return this.ficha(id);
  }

  /** Nova senha só para um sistema; ele volta a "pendente" porque a nova ainda não foi trocada lá */
  gerarOutra(id: string, sistema: string, quem: Quem): Ficha {
    const cofre = this.exigirCofre();
    if (!SISTEMAS.includes(sistema as Sistema)) throw new ErroSenhas(400, 'Sistema inválido.');
    const { nome } = this.ativo(id);
    const atuais = Object.fromEntries(SISTEMAS.map((s) => [s, this.ficha(id).sistemas[s].senha]));
    const nova = outraSenha(nome, atuais as any);
    this.db
      .prepare(`UPDATE senhas_sistemas SET senha_cifrada = ?, status = 'pendente', gerada_em = ?, alterada_em = NULL, alterada_por = NULL WHERE funcionario_id = ? AND sistema = ?`)
      .run(cofre.cifrar(nova), new Date().toISOString(), id, sistema);
    this.auditar(quem, 'gerou_outra', { funcionarioId: id, sistema });
    return this.ficha(id);
  }

  marcar(id: string, sistema: string, status: unknown, quem: Quem): Ficha {
    if (!SISTEMAS.includes(sistema as Sistema)) throw new ErroSenhas(400, 'Sistema inválido.');
    if (status !== 'alterada' && status !== 'pendente') throw new ErroSenhas(400, 'Status inválido.');
    this.ativo(id);
    if (status === 'alterada') {
      this.db
        .prepare(`UPDATE senhas_sistemas SET status = 'alterada', alterada_em = ?, alterada_por = ? WHERE funcionario_id = ? AND sistema = ?`)
        .run(new Date().toISOString(), quem.displayName, id, sistema);
    } else {
      this.db
        .prepare(`UPDATE senhas_sistemas SET status = 'pendente', alterada_em = NULL, alterada_por = NULL WHERE funcionario_id = ? AND sistema = ?`)
        .run(id, sistema);
    }
    this.auditar(quem, status === 'alterada' ? 'marcou_alterada' : 'voltou_pendente', { funcionarioId: id, sistema });
    return this.ficha(id);
  }

  // ---------------- relatório
  listar(filtros: Filtros, quem: Quem): Ficha[] {
    this.exigirCofre();
    const ids = this.db
      .prepare(`SELECT id, criado_em FROM senhas_funcionarios WHERE encerrado_em IS NULL ORDER BY nome COLLATE NOCASE`)
      .all() as { id: string; criado_em: string }[];
    const fichas = ids
      .filter((f) => (!filtros.de || f.criado_em.slice(0, 10) >= filtros.de) && (!filtros.ate || f.criado_em.slice(0, 10) <= filtros.ate))
      .map((f) => this.ficha(f.id))
      .filter((f) => !filtros.equipe || f.equipeCodigo === filtros.equipe)
      .filter((f) => {
        if (!filtros.status) return true;
        const todas = SISTEMAS.every((s) => f.sistemas[s].status === 'alterada');
        return filtros.status === 'alterada' ? todas : !todas;
      });
    this.auditar(quem, 'viu', { detalhe: `${fichas.length} fichas` });
    return fichas;
  }

  /** Quantas pessoas por equipe já estão com as três senhas alteradas (cadastros em aberto) */
  progresso(): { codigo: string; nome: string; total: number; concluidos: number }[] {
    const linhas = this.db
      .prepare(
        `SELECT f.equipe_codigo AS codigo,
                COUNT(*) AS total,
                SUM(CASE WHEN (SELECT COUNT(*) FROM senhas_sistemas s WHERE s.funcionario_id = f.id AND s.status = 'alterada') = 3 THEN 1 ELSE 0 END) AS concluidos
         FROM senhas_funcionarios f WHERE f.encerrado_em IS NULL GROUP BY f.equipe_codigo`
      )
      .all() as any[];
    return this.equipes()
      .map((e) => {
        const l = linhas.find((x) => x.codigo === e.codigo);
        return { ...e, total: Number(l?.total ?? 0), concluidos: Number(l?.concluidos ?? 0) };
      })
      .filter((e) => e.total > 0);
  }

  registrarCopia(entrada: { tipo?: unknown; funcionarioId?: unknown; sistema?: unknown; equipe?: unknown }, quem: Quem): void {
    const tipo = String(entrada.tipo ?? '');
    if (!['senha', 'ficha', 'equipe', 'tudo'].includes(tipo)) throw new ErroSenhas(400, 'Tipo de cópia inválido.');
    this.auditar(quem, `copiou_${tipo}`, {
      funcionarioId: typeof entrada.funcionarioId === 'string' ? entrada.funcionarioId : undefined,
      sistema: typeof entrada.sistema === 'string' && SISTEMAS.includes(entrada.sistema as Sistema) ? entrada.sistema : undefined,
      detalhe: typeof entrada.equipe === 'string' ? `equipe ${entrada.equipe.slice(0, 20)}` : '',
    });
  }

  /** Senha gerada no modelo "Novo Colaborador" (gerada no navegador): registra só quem e qual campo */
  registrarGeracaoNoModelo(entrada: { campo?: unknown }, quem: Quem): void {
    const campo = String(entrada.campo ?? '');
    if (!/^senha_[a-z]{2,20}$/.test(campo)) throw new ErroSenhas(400, 'Campo inválido.');
    this.auditar(quem, 'gerou_no_modelo', { detalhe: campo });
  }

  /** Apaga as senhas de quem está com os três sistemas alterados; fica só o registro de quem trocou e quando */
  encerrarLote(quem: Quem): { encerrados: number } {
    const ids = (
      this.db
        .prepare(
          `SELECT f.id FROM senhas_funcionarios f WHERE f.encerrado_em IS NULL
             AND (SELECT COUNT(*) FROM senhas_sistemas s WHERE s.funcionario_id = f.id AND s.status = 'alterada') = 3`
        )
        .all() as { id: string }[]
    ).map((r) => r.id);
    const agora = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      for (const id of ids) {
        this.db.prepare(`UPDATE senhas_sistemas SET senha_cifrada = NULL WHERE funcionario_id = ?`).run(id);
        this.db.prepare(`UPDATE senhas_funcionarios SET encerrado_em = ? WHERE id = ?`).run(agora, id);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.auditar(quem, 'encerrou_lote', { detalhe: `${ids.length} funcionários` });
    return { encerrados: ids.length };
  }

  auditoria(limite = 200) {
    return this.db
      .prepare(
        `SELECT a.quando, a.usuario_nome AS usuario, a.acao, a.sistema, a.detalhe, f.nome AS funcionario
         FROM senhas_auditoria a LEFT JOIN senhas_funcionarios f ON f.id = a.funcionario_id
         ORDER BY a.quando DESC LIMIT ?`
      )
      .all(limite);
  }
}
