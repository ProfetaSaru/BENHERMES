import { describe, it, expect } from 'vitest';
import { BUILTIN_TEMPLATES } from './index';
import { renderTemplate } from '../../utils/markdownTemplateParser';
import { buildNewCollaboratorText } from '../../utils/templateHelpers';

describe('Modelos Nativos em TypeScript (BUILTIN_TEMPLATES)', () => {
  it('possui os 7 modelos nativos adaptados sem dependência de arquivos .md', () => {
    expect(BUILTIN_TEMPLATES.map((t) => t.id)).toEqual([
      'atividades-padrao',
      'produtividade-atendimento',
      'atividades-tabela',
      'passagem-plantao',
      'novo-colaborador',
      'comunicado-geral',
      'relatorio-incidente',
    ]);

    for (const tpl of BUILTIN_TEMPLATES) {
      expect(tpl.isBuiltin).toBe(true);
      expect(tpl.fields && tpl.fields.length > 0).toBe(true);
      expect(tpl.templateBody && tpl.templateBody.length > 0).toBe(true);
    }
  });

  it('renderiza corretamente o modelo de Produtividade & TMA e o de Novo Colaborador', () => {
    const prod = BUILTIN_TEMPLATES.find((t) => t.id === 'produtividade-atendimento')!;
    const prodText = renderTemplate(
      prod.templateBody!,
      { nome_colaborador: 'MARIA SILVA' },
      [
        {
          id: '1',
          title: '123.456.789-00',
          start: '09:00',
          end: '09:15',
          category: 'Desbloqueados',
          description: '',
        },
      ]
    );
    expect(prodText).toContain('RELATÓRIO DE PRODUTIVIDADE - MARIA SILVA');
    expect(prodText).toContain('TOTAL DESBLOQUEADO: 1');
    expect(prodText).toContain('TMA: 15 min');

    const novoColab = BUILTIN_TEMPLATES.find((t) => t.id === 'novo-colaborador')!;
    const colabText = renderTemplate(
      novoColab.templateBody!,
      {
        nome_completo: 'Carlos Souza',
        setor: 'Ativo',
        login_vanguard: 'carlos.souza',
        senha_vanguard: '1234',
        login_argus: 'csouza',
        senha_argus: '5678',
        nome_benhub: 'Carlos Souza',
        email_benhub: 'carlos.souza@benhub.com',
        senha_benhub: 'abcd',
        login_bencot: 'carlos.bencot',
        senha_bencot: 'Bencot@99',
        equipe: 'OP1',
      },
      []
    );
    expect(colabText).toContain('💙NOVO COLABORADOR(A): CARLOS SOUZA 💙');
    expect(colabText).toContain('SETOR - Ativo');
    expect(colabText).toContain('LOGIN BENCOT');
    expect(colabText).toContain('Login: carlos.bencot');
    expect(colabText).toContain('Senha: Bencot@99');
    expect(colabText).toContain('EQUIPE: OP1.');
    expect(colabText.indexOf('LOGIN BENCOT')).toBeGreaterThan(colabText.indexOf('LOGIN BENHUB'));
    expect(colabText.indexOf('EQUIPE: OP1.')).toBeGreaterThan(colabText.indexOf('LOGIN BENCOT'));
  });

  it('renderiza corretamente o modelo de Relatório de Atividades Padrão com novo formato', () => {
    const padrao = BUILTIN_TEMPLATES.find((t) => t.id === 'atividades-padrao')!;
    const rendered = renderTemplate(
      padrao.templateBody!,
      {},
      [
        {
          id: '1',
          title: 'Atendimento',
          description: 'Chamados',
          start: '08:00',
          end: '12:00',
        },
      ]
    );

    expect(rendered).toContain('---\n# 📋 RELATÓRIO DE CONCLUSÃO DE ATIVIDADES\n\n');
    expect(rendered).toContain('08:00 – 12:00 *ATENDIMENTO:* - Chamados;');
    expect(rendered.endsWith('---')).toBe(true);
  });

  describe('omissão de contas sem dados no modelo Novo Colaborador', () => {
    const novoColab = BUILTIN_TEMPLATES.find((t) => t.id === 'novo-colaborador')!;

    it('omite Vanguard e o separador quando login e senha Vanguard estão vazios (mesmo com link padrão)', () => {
      const text = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'Ana Paula',
          setor: 'Operações',
          login_vanguard: '   ',
          senha_vanguard: '',
          link_vanguard: 'https://gestao.sistemacorban.com.br/index.php/',
          login_argus: 'ana.paula',
          senha_argus: 'Argus@1',
          equipe: 'OP2',
        },
        [],
        'novo-colaborador'
      );

      expect(text).not.toContain('LOGIN VANGUARD');
      expect(text).not.toContain('gestao.sistemacorban.com.br');
      expect(text).not.toContain('===============================');
      expect(text).toContain('LOGIN ARGUS');
      expect(text).toContain('Login: ana.paula');
      expect(text).not.toContain('LOGIN BENHUB');
      expect(text).not.toContain('LOGIN BENCOT');
      expect(text).not.toContain('\n\n\n');
    });

    it('mantém Vanguard e omite separador quando apenas Vanguard possui dados', () => {
      const text = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'Lucas Lima',
          setor: 'Comercial',
          login_vanguard: 'lucas.lima',
          senha_vanguard: 'Vang@123',
          equipe: 'OP3',
        },
        [],
        'novo-colaborador'
      );

      expect(text).toContain('LOGIN VANGUARD');
      expect(text).toContain('Login: lucas.lima');
      expect(text).toContain('Link:https://gestao.sistemacorban.com.br/index.php/');
      expect(text).not.toContain('===============================');
      expect(text).not.toContain('LOGIN ARGUS');
      expect(text).not.toContain('LOGIN BENHUB');
      expect(text).not.toContain('LOGIN BENCOT');
      expect(text).toContain('EQUIPE: OP3.');
      expect(text).not.toContain('\n\n\n');
    });

    it('omite apenas as contas individuais sem dados (Argus, BenHub ou Bencot)', () => {
      const semArgusEBencot = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'Mariana Costa',
          setor: 'Ativo',
          login_vanguard: 'mariana.costa',
          senha_vanguard: 'Vang@1',
          nome_benhub: 'Mariana Costa',
          email_benhub: 'mariana.costa@benconsig.com',
          senha_benhub: 'Ben@1',
          equipe: 'OP1',
        },
        [],
        'novo-colaborador'
      );

      expect(semArgusEBencot).toContain('LOGIN VANGUARD');
      expect(semArgusEBencot).toContain('===============================');
      expect(semArgusEBencot).not.toContain('LOGIN ARGUS');
      expect(semArgusEBencot).toContain('LOGIN BENHUB');
      expect(semArgusEBencot).not.toContain('LOGIN BENCOT');
      expect(semArgusEBencot).not.toContain('\n\n\n');

      const semBenhub = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'Mariana Costa',
          setor: 'Ativo',
          login_argus: 'mcosta',
          senha_argus: 'Arg@1',
          nome_benhub: '',
          email_benhub: '',
          senha_benhub: '',
          login_bencot: 'mariana.bencot',
          senha_bencot: 'Cot@1',
          equipe: 'OP1',
        },
        [],
        'novo-colaborador'
      );

      expect(semBenhub).not.toContain('LOGIN VANGUARD');
      expect(semBenhub).not.toContain('===============================');
      expect(semBenhub).toContain('LOGIN ARGUS');
      expect(semBenhub).not.toContain('LOGIN BENHUB');
      expect(semBenhub).toContain('LOGIN BENCOT');
      expect(semBenhub).not.toContain('\n\n\n');
    });

    it('mantém uma conta quando apenas um de seus campos foi preenchido', () => {
      const text = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'Pedro Rocha',
          setor: 'TI',
          email_benhub: 'pedro.rocha@benconsig.com',
          login_bencot: 'pedro.bencot',
          equipe: 'TI',
        },
        [],
        'novo-colaborador'
      );

      expect(text).not.toContain('LOGIN VANGUARD');
      expect(text).not.toContain('LOGIN ARGUS');
      expect(text).toContain('LOGIN BENHUB');
      expect(text).toContain('| pedro.rocha@benconsig.com');
      expect(text).toContain('LOGIN BENCOT');
      expect(text).toContain('Login: pedro.bencot');
    });

    it('gera apenas cabeçalho e equipe quando nenhuma das 4 contas possui dados', () => {
      const text = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'João Silva',
          setor: 'RH',
          equipe: 'Matriz',
        },
        [],
        'novo-colaborador'
      );

      expect(text).toBe(
        [
          '💙NOVO COLABORADOR(A): JOÃO SILVA 💙',
          'SETOR - RH',
          '',
          'Período: 08:00 - 17:00',
          '',
          'EQUIPE: Matriz.',
        ].join('\n')
      );
    });

    it('buildNewCollaboratorText também omite contas vazias e separador órfão', () => {
      const text = buildNewCollaboratorText({
        fullName: 'Carla Dias',
        department: 'Financeiro',
        period: '08:00 - 17:00',
        vanguardLogin: '',
        vanguardPassword: '',
        vanguardLink: 'https://gestao.sistemacorban.com.br/index.php/',
        argusLogin: 'cdias',
        argusPassword: '123',
        benhubName: '',
        benhubEmail: '',
        benhubPassword: '',
        bencotLogin: '',
        bencotPassword: '',
        team: 'FIN',
      });

      expect(text).not.toContain('LOGIN VANGUARD');
      expect(text).not.toContain('===============================');
      expect(text).toContain('LOGIN ARGUS');
      expect(text).not.toContain('LOGIN BENHUB');
      expect(text).not.toContain('LOGIN BENCOT');
      expect(text).toContain('EQUIPE: FIN.');
    });
  });
});

