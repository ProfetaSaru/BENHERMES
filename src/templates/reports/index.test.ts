import { describe, it, expect } from 'vitest';
import { BUILTIN_TEMPLATES } from './index';
import { renderTemplate, renderNovoColaboradorReport } from '../../utils/markdownTemplateParser';
import { NOVO_COLABORADOR_ITEMS_KEY } from '../../utils/novoColaboradorItems';
import {
  applyFullNameAutoFillToItems,
  buildNewCollaboratorText,
  formatCollaboratorNameForCard,
  generateUserLoginForCard,
} from '../../utils/templateHelpers';
import {
  createLoginItemsFromCatalog,
  getDefaultNovoColaboradorCatalog,
} from '../../utils/novoColaboradorItems';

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
    expect(colabText).toBe(
      [
        '============================================================',
        'CREDENCIAIS DE ACESSO: CARLOS SOUZA',
        'SETOR: ATIVO | EQUIPE: OP1 | EXPEDIENTE: hh:mm - hh:mm',
        '============================================================',
        '>>> SISTEMA VANGUARD (CORBAN)',
        'LOGIN:',
        'carlos.souza',
        '',
        'SENHA:',
        '1234',
        '',
        'LINK :',
        'https://gestao.sistemacorban.com.br/index.php/',
        '>>> SISTEMA ARGUS',
        'LOGIN:',
        'csouza',
        '',
        'SENHA:',
        '5678',
        '',
        '>>> E-MAIL & BENHUB',
        'NOME:',
        'Carlos Souza',
        '',
        'EMAIL:',
        '',
        'carlos.souza@benhub.com',
        '',
        '',
        'SENHA:',
        'abcd',
        '>>> SISTEMA BENCOT',
        'LOGIN:',
        'carlos.bencot',
        '',
        'SENHA:',
        'Bencot@99',
      ].join('\n')
    );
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

      expect(text).not.toContain('SISTEMA VANGUARD (CORBAN)');
      expect(text).not.toContain('gestao.sistemacorban.com.br');
      expect(text).toContain('>>> SISTEMA ARGUS\nLOGIN:\nana.paula\n\nSENHA:\nArgus@1');
      expect(text).not.toContain('E-MAIL & BENHUB');
      expect(text).not.toContain('SISTEMA BENCOT');
      expect(text).not.toContain('\n\n\n');
    });

    it('mantém Vanguard quando apenas Vanguard possui dados', () => {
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

      expect(text).toContain('CREDENCIAIS DE ACESSO: LUCAS LIMA');
      expect(text).toContain('SETOR: COMERCIAL | EQUIPE: OP3 | EXPEDIENTE: hh:mm - hh:mm');
      expect(text).toContain(
        '>>> SISTEMA VANGUARD (CORBAN)\nLOGIN:\nlucas.lima\n\nSENHA:\nVang@123\n\nLINK :\nhttps://gestao.sistemacorban.com.br/index.php/'
      );
      expect(text).not.toContain('SISTEMA ARGUS');
      expect(text).not.toContain('E-MAIL & BENHUB');
      expect(text).not.toContain('SISTEMA BENCOT');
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

      expect(semArgusEBencot).toContain('>>> SISTEMA VANGUARD (CORBAN)');
      expect(semArgusEBencot).toContain(
        'LINK :\nhttps://gestao.sistemacorban.com.br/index.php/\n>>> E-MAIL & BENHUB'
      );
      expect(semArgusEBencot).not.toContain('SISTEMA ARGUS');
      expect(semArgusEBencot).not.toContain('SISTEMA BENCOT');
      expect(semArgusEBencot).toContain('EMAIL:\n\nmariana.costa@benconsig.com\n\n\nSENHA:');
      expect(semArgusEBencot).not.toContain('\n\n\n\n');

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

      expect(semBenhub).not.toContain('SISTEMA VANGUARD (CORBAN)');
      expect(semBenhub).toContain('>>> SISTEMA ARGUS');
      expect(semBenhub).not.toContain('E-MAIL & BENHUB');
      expect(semBenhub).toContain('>>> SISTEMA BENCOT');
      expect(semBenhub).toContain('SENHA:\nArg@1\n\n>>> SISTEMA BENCOT');
      expect(semBenhub).not.toContain('\n\n\n');
    });

    it('mantém uma conta quando apenas um de seus campos foi preenchido e usa [NÃO DEFINIDO] nos faltantes', () => {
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

      expect(text).not.toContain('SISTEMA VANGUARD (CORBAN)');
      expect(text).not.toContain('SISTEMA ARGUS');
      expect(text).toContain(
        '>>> E-MAIL & BENHUB\nNOME:\nPedro Rocha\n\nEMAIL:\n\npedro.rocha@benconsig.com\n\n\nSENHA:\n[NÃO DEFINIDO]\n>>> SISTEMA BENCOT'
      );
      expect(text).toContain(
        '>>> SISTEMA BENCOT\nLOGIN:\npedro.bencot\n\nSENHA:\n[NÃO DEFINIDO]'
      );
    });

    it('gera apenas cabeçalho padrão quando nenhuma conta possui dados e aplica fallbacks em branco', () => {
      const preenchido = renderTemplate(
        novoColab.templateBody!,
        {
          nome_completo: 'João Silva',
          setor: 'RH',
          equipe: 'Matriz',
          periodo: '09:00 - 18:00',
        },
        [],
        'novo-colaborador'
      );

      expect(preenchido).toBe(
        [
          '============================================================',
          'CREDENCIAIS DE ACESSO: JOÃO SILVA',
          'SETOR: RH | EQUIPE: MATRIZ | EXPEDIENTE: 09:00 - 18:00',
          '============================================================',
        ].join('\n')
      );

      const emBranco = renderTemplate(novoColab.templateBody!, {}, [], 'novo-colaborador');
      expect(emBranco).toBe(
        [
          '============================================================',
          'CREDENCIAIS DE ACESSO: NOVO COLABORADOR',
          'SETOR: [NÃO DEFINIDO] | EQUIPE: [NÃO DEFINIDO] | EXPEDIENTE: hh:mm - hh:mm',
          '============================================================',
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

    it('omite itens desativados e renderiza sistemas personalizados com link opcional', () => {
      const text = renderNovoColaboradorReport({
        nome_completo: 'Fernanda Alves',
        setor: 'Comercial',
        equipe: 'OP4',
        nome_benhub: 'Fernanda Alves',
        [NOVO_COLABORADOR_ITEMS_KEY]: JSON.stringify([
          {
            id: 'vanguard',
            systemName: 'Vanguard',
            active: false,
            allowGeneratePassword: true,
            hasLink: true,
            defaultLink: 'https://gestao.sistemacorban.com.br/index.php/',
            login: 'fernanda.v',
            password: 'Secret@1',
            link: 'https://gestao.sistemacorban.com.br/index.php/',
          },
          {
            id: 'benhub',
            systemName: 'BenHub',
            active: false,
            allowGeneratePassword: true,
            hasLink: false,
            defaultLink: '',
            benhubName: 'Fernanda Alves',
            login: 'fernanda.alves@benconsig.com',
            password: 'Ben@1',
            link: '',
          },
          {
            id: 'crm_vendas',
            systemName: 'CRM Vendas',
            active: true,
            allowGeneratePassword: true,
            hasLink: true,
            defaultLink: 'https://crm.empresa.com',
            login: 'fernanda.crm',
            password: 'Crm@99',
            link: 'https://crm.empresa.com/login',
          },
        ]),
      });

      expect(text).not.toContain('SISTEMA VANGUARD (CORBAN)');
      expect(text).not.toContain('fernanda.v');
      expect(text).not.toContain('E-MAIL & BENHUB');
      expect(text).not.toContain('fernanda.alves@benconsig.com');
      expect(text).toContain('SETOR: COMERCIAL | EQUIPE: OP4 | EXPEDIENTE: hh:mm - hh:mm');
      expect(text).toContain(
        '>>> CRM VENDAS\nLOGIN:\nfernanda.crm\n\nSENHA:\nCrm@99\n\nLINK :\nhttps://crm.empresa.com/login'
      );
    });

    it('respeita a ordem customizada dos cards sem forçar Vanguard no topo', () => {
      const text = renderNovoColaboradorReport({
        nome_completo: 'Lucas Mendes',
        setor: 'TI',
        equipe: 'Infra',
        [NOVO_COLABORADOR_ITEMS_KEY]: JSON.stringify([
          {
            id: 'argus',
            systemName: 'Argus',
            active: true,
            allowGeneratePassword: false,
            hasLink: false,
            defaultLink: '',
            login: 'lucas.argus',
            password: 'A1',
            link: '',
          },
          {
            id: 'vanguard',
            systemName: 'Vanguard',
            active: true,
            allowGeneratePassword: true,
            hasLink: true,
            defaultLink: 'https://gestao.sistemacorban.com.br/index.php/',
            login: 'lucas.vanguard',
            password: 'V1',
            link: 'https://gestao.sistemacorban.com.br/index.php/',
          },
        ]),
      });

      const argusPos = text.indexOf('>>> SISTEMA ARGUS');
      const vanguardPos = text.indexOf('>>> SISTEMA VANGUARD (CORBAN)');
      expect(argusPos).toBeGreaterThan(-1);
      expect(vanguardPos).toBeGreaterThan(argusPos);
    });

    it('formata Nome do Colaborador e gera Usuário/Login/E-mail com rótulos configuráveis por card', () => {
      expect(formatCollaboratorNameForCard('CARLOS EDUARDO DA SILVA', 'full', true)).toBe(
        'Carlos Eduardo da Silva'
      );
      expect(formatCollaboratorNameForCard('CARLOS EDUARDO DA SILVA', 'first', true)).toBe('Carlos');
      expect(formatCollaboratorNameForCard('CARLOS EDUARDO DA SILVA', 'last', true)).toBe('Silva');
      expect(formatCollaboratorNameForCard('CARLOS EDUARDO DA SILVA', 'first_last', true)).toBe(
        'Carlos Silva'
      );
      expect(formatCollaboratorNameForCard('CARLOS EDUARDO DA SILVA', 'first_last', false)).toBe(
        'CARLOS SILVA'
      );

      expect(generateUserLoginForCard('João Pedro da Costa', 'first.last@domain', '@empresa.com.br')).toBe(
        'joao.costa@empresa.com.br'
      );
      expect(generateUserLoginForCard('João Pedro da Costa', 'first.last')).toBe('joao.costa');
      expect(generateUserLoginForCard('João Pedro da Costa', 'FIRST.LAST')).toBe('JOAO.COSTA');
      expect(generateUserLoginForCard('João Pedro da Costa', 'none')).toBe('');

      const catalog = getDefaultNovoColaboradorCatalog();
      const baseItems = createLoginItemsFromCatalog([
        ...catalog.slice(0, 1),
        {
          id: 'portal_rh',
          systemName: 'Portal RH',
          active: true,
          allowGeneratePassword: true,
          hasLink: false,
          defaultLink: '',
          includeNameField: true,
          namePart: 'first_last',
          nameFormatted: true,
          userFieldLabel: 'usuario',
          userAutoFillFormat: 'FIRST.LAST',
          emailDomain: '',
          emailChatLineCompensation: false,
        },
      ]);

      const filled = applyFullNameAutoFillToItems(baseItems, 'CARLOS EDUARDO DA SILVA');
      expect(filled[1].benhubName).toBe('Carlos Silva');
      expect(filled[1].login).toBe('CARLOS.SILVA');

      const rendered = renderNovoColaboradorReport({
        nome_completo: 'CARLOS EDUARDO DA SILVA',
        setor: 'RH',
        equipe: 'Matriz',
        [NOVO_COLABORADOR_ITEMS_KEY]: JSON.stringify(filled),
      });

      expect(rendered).toContain('>>> PORTAL RH\nNOME:\nCarlos Silva\n\nUSUÁRIO:\nCARLOS.SILVA\n\nSENHA:\n[NÃO DEFINIDO]');
    });
  });
});

