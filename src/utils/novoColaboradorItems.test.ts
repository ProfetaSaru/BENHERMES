import { describe, it, expect } from 'vitest';
import {
  NOVO_COLABORADOR_ITEMS_KEY,
  buildMirroredFlatFields,
  buildNovoColaboradorFieldUpdates,
  createSlugSystemId,
  getDefaultNovoColaboradorCatalog,
  getSafeHttpUrl,
  resetNovoColaboradorItems,
  resolveNovoColaboradorItems,
  sanitizeEmailDomain,
  toCatalogItems,
  validateNovoColaboradorCatalogPayload,
} from './novoColaboradorItems';

describe('novoColaboradorItems domain helpers', () => {
  it('retorna os 4 sistemas padrão com configurações iniciais corretas', () => {
    const defaults = getDefaultNovoColaboradorCatalog();
    expect(defaults).toEqual([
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
        id: 'argus',
        systemName: 'Argus',
        active: true,
        allowGeneratePassword: false,
        hasLink: false,
        defaultLink: '',
        includeNameField: false,
        namePart: 'full',
        nameFormatted: true,
        userFieldLabel: 'login',
        userAutoFillFormat: 'none',
        emailDomain: '',
        emailChatLineCompensation: false,
      },
      {
        id: 'benhub',
        systemName: 'BenHub',
        active: true,
        allowGeneratePassword: true,
        hasLink: false,
        defaultLink: '',
        includeNameField: true,
        namePart: 'full',
        nameFormatted: true,
        userFieldLabel: 'email',
        userAutoFillFormat: 'first.last@domain',
        emailDomain: 'benconsig.com',
        emailChatLineCompensation: true,
      },
      {
        id: 'bencot',
        systemName: 'Bencot',
        active: true,
        allowGeneratePassword: true,
        hasLink: false,
        defaultLink: '',
        includeNameField: false,
        namePart: 'full',
        nameFormatted: true,
        userFieldLabel: 'login',
        userAutoFillFormat: 'none',
        emailDomain: '',
        emailChatLineCompensation: false,
      },
    ]);
  });

  it('resolve relatórios legados sem __novo_colaborador_items_json preservando os valores salvos', () => {
    const items = resolveNovoColaboradorItems({
      login_vanguard: 'joao.vanguard',
      senha_vanguard: 'Vang@123',
      login_argus: 'jargus',
      senha_argus: 'Arg@123',
      nome_benhub: 'João Silva',
      email_benhub: 'joao.silva@benconsig.com',
      senha_benhub: 'Ben@123',
      login_bencot: 'joao.bencot',
      senha_bencot: 'Cot@123',
    });

    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({
      id: 'vanguard',
      active: true,
      login: 'joao.vanguard',
      password: 'Vang@123',
      link: 'https://gestao.sistemacorban.com.br/index.php/',
    });
    expect(items[2]).toMatchObject({
      id: 'benhub',
      benhubName: 'João Silva',
      login: 'joao.silva@benconsig.com',
      password: 'Ben@123',
    });
  });

  it('inicializa a partir do catálogo do servidor quando o relatório é novo', () => {
    const customCatalog = [
      ...getDefaultNovoColaboradorCatalog().slice(0, 2),
      {
        id: 'crm_vendas',
        systemName: 'CRM Vendas',
        active: true,
        allowGeneratePassword: true,
        hasLink: true,
        defaultLink: 'https://crm.exemplo.com',
        includeNameField: false,
        namePart: 'full' as const,
        nameFormatted: true,
        userFieldLabel: 'login' as const,
        userAutoFillFormat: 'none' as const,
        emailDomain: '',
        emailChatLineCompensation: false,
      },
    ];

    const items = resolveNovoColaboradorItems({ nome_completo: 'NOVO' }, customCatalog);
    expect(items).toHaveLength(3);
    expect(items[2]).toEqual({
      id: 'crm_vendas',
      systemName: 'CRM Vendas',
      active: true,
      allowGeneratePassword: true,
      hasLink: true,
      defaultLink: 'https://crm.exemplo.com',
      includeNameField: false,
      namePart: 'full',
      nameFormatted: true,
      userFieldLabel: 'login',
      userAutoFillFormat: 'none',
      emailDomain: '',
      emailChatLineCompensation: false,
      login: '',
      password: '',
      link: 'https://crm.exemplo.com',
    });
  });

  it('preserva login/senha/link ao desativar e limpa chaves planas legadas; restaura ao reativar', () => {
    const initial = resolveNovoColaboradorItems({
      login_vanguard: 'maria.v',
      senha_vanguard: 'Pass@1',
      link_vanguard: 'https://custom.vanguard.local',
      email_benhub: 'maria@benconsig.com',
      senha_benhub: 'Ben@1',
      nome_benhub: 'Maria',
    });

    const deactivated = initial.map((item) =>
      item.id === 'vanguard' || item.id === 'benhub' ? { ...item, active: false } : item
    );
    const updatesOff = buildNovoColaboradorFieldUpdates(deactivated);

    expect(updatesOff.login_vanguard).toBe('');
    expect(updatesOff.senha_vanguard).toBe('');
    expect(updatesOff.link_vanguard).toBe('');
    expect(updatesOff.email_benhub).toBe('');
    expect(updatesOff.senha_benhub).toBe('');
    expect(updatesOff.nome_benhub).toBe('');

    const parsedWhileInactive = resolveNovoColaboradorItems(updatesOff);
    const inactiveVanguard = parsedWhileInactive.find((i) => i.id === 'vanguard')!;
    expect(inactiveVanguard.active).toBe(false);
    expect(inactiveVanguard.login).toBe('maria.v');
    expect(inactiveVanguard.password).toBe('Pass@1');
    expect(inactiveVanguard.link).toBe('https://custom.vanguard.local');

    const reactivated = parsedWhileInactive.map((item) =>
      item.id === 'vanguard' ? { ...item, active: true } : item
    );
    const mirroredBack = buildMirroredFlatFields(reactivated);
    expect(mirroredBack.login_vanguard).toBe('maria.v');
    expect(mirroredBack.senha_vanguard).toBe('Pass@1');
    expect(mirroredBack.link_vanguard).toBe('https://custom.vanguard.local');
  });

  it('reseta credenciais mantendo os sistemas configurados e seus links padrão', () => {
    const items = resolveNovoColaboradorItems({
      [NOVO_COLABORADOR_ITEMS_KEY]: JSON.stringify([
        {
          id: 'vanguard',
          systemName: 'Vanguard Pro',
          active: false,
          allowGeneratePassword: true,
          hasLink: true,
          defaultLink: 'https://gestao.sistemacorban.com.br/index.php/',
          login: 'user1',
          password: 'secret',
          link: 'https://override.local',
        },
        {
          id: 'slack',
          systemName: 'Slack',
          active: true,
          allowGeneratePassword: false,
          hasLink: true,
          defaultLink: 'https://app.slack.com',
          login: 'user@slack',
          password: 'pw',
          link: 'https://custom.slack.com',
        },
      ]),
    });

    const reset = resetNovoColaboradorItems(items);
    expect(reset).toEqual([
      {
        id: 'vanguard',
        systemName: 'Vanguard Pro',
        active: false,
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
        login: '',
        password: '',
        link: 'https://gestao.sistemacorban.com.br/index.php/',
      },
      {
        id: 'slack',
        systemName: 'Slack',
        active: true,
        allowGeneratePassword: false,
        hasLink: true,
        defaultLink: 'https://app.slack.com',
        includeNameField: false,
        namePart: 'full',
        nameFormatted: true,
        userFieldLabel: 'login',
        userAutoFillFormat: 'none',
        emailDomain: '',
        emailChatLineCompensation: false,
        login: '',
        password: '',
        link: 'https://app.slack.com',
      },
    ]);
  });

  it('remove credenciais via whitelist estrita ao projetar e validar catálogo global', () => {
    const validation = validateNovoColaboradorCatalogPayload({
      sistemas: [
        {
          id: 'vanguard',
          systemName: '  Vanguard  ',
          active: true,
          allowGeneratePassword: true,
          hasLink: true,
          defaultLink: ' https://gestao.sistemacorban.com.br/index.php/ ',
          login: 'vazamento@empresa.com',
          password: 'SenhaSuperSecreta123',
          link: 'https://link-do-funcionario',
          benhubName: 'Vazamento Nome',
        },
      ],
    });

    expect(validation.valid).toBe(true);
    if (validation.valid) {
      expect(validation.sistemas).toEqual([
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
      ]);
      expect((validation.sistemas[0] as any).login).toBeUndefined();
      expect((validation.sistemas[0] as any).password).toBeUndefined();
      expect((validation.sistemas[0] as any).benhubName).toBeUndefined();
    }

    const projected = toCatalogItems([
      {
        id: 'custom',
        systemName: 'Portal RH',
        active: true,
        allowGeneratePassword: false,
        hasLink: false,
        defaultLink: 'https://ignorar-se-hasLink-falso',
        includeNameField: true,
        namePart: 'first_last',
        nameFormatted: false,
        userFieldLabel: 'usuario',
        userAutoFillFormat: 'FIRST.LAST',
        emailDomain: '',
        emailChatLineCompensation: false,
        benhubName: 'Nome Confidencial',
        login: 'segredo',
        password: '123',
        link: '',
      },
    ]);
    expect(projected[0]).toEqual({
      id: 'custom',
      systemName: 'Portal RH',
      active: true,
      allowGeneratePassword: false,
      hasLink: false,
      defaultLink: '',
      includeNameField: true,
      namePart: 'first_last',
      nameFormatted: false,
      userFieldLabel: 'usuario',
      userAutoFillFormat: 'FIRST.LAST',
      emailDomain: '',
      emailChatLineCompensation: false,
    });
    expect((projected[0] as any).benhubName).toBeUndefined();

    const invalidEmpty = validateNovoColaboradorCatalogPayload({
      sistemas: [{ id: 'x', systemName: '   ' }],
    });
    expect(invalidEmpty.valid).toBe(false);

    const invalidType = validateNovoColaboradorCatalogPayload({ sistemas: 'not-array' });
    expect(invalidType.valid).toBe(false);
  });

  it('sanitiza domínio de e-mail, valida enums e respeita desligamento explícito no BenHub', () => {
    expect(sanitizeEmailDomain('  @@Empresa.COM.BR  ')).toBe('empresa.com.br');
    expect(sanitizeEmailDomain('@@@')).toBe('benconsig.com');
    expect(sanitizeEmailDomain(null, 'fallback.org')).toBe('fallback.org');

    const validation = validateNovoColaboradorCatalogPayload({
      sistemas: [
        {
          id: 'benhub',
          systemName: 'BenHub',
          active: true,
          allowGeneratePassword: true,
          hasLink: false,
          includeNameField: false,
          namePart: 'invalid_part',
          nameFormatted: false,
          userFieldLabel: 'invalid_label',
          userAutoFillFormat: 'invalid_format',
          emailDomain: ' @MinhaEmpresa.com ',
          emailChatLineCompensation: false,
        },
        {
          id: 'slack',
          systemName: 'Slack',
          active: true,
          allowGeneratePassword: false,
          hasLink: false,
          includeNameField: true,
          namePart: 'first',
          nameFormatted: true,
          userFieldLabel: 'email',
          userAutoFillFormat: 'first.last@domain',
          emailDomain: ' @SlackCorp.io ',
        },
      ],
    });

    expect(validation.valid).toBe(true);
    if (validation.valid) {
      expect(validation.sistemas[0]).toMatchObject({
        id: 'benhub',
        includeNameField: false,
        namePart: 'full',
        nameFormatted: false,
        userFieldLabel: 'email',
        userAutoFillFormat: 'first.last@domain',
        emailDomain: 'minhaempresa.com',
        emailChatLineCompensation: false,
      });
      expect(validation.sistemas[1]).toMatchObject({
        id: 'slack',
        includeNameField: true,
        namePart: 'first',
        nameFormatted: true,
        userFieldLabel: 'email',
        userAutoFillFormat: 'first.last@domain',
        emailDomain: 'slackcorp.io',
        emailChatLineCompensation: true,
      });
    }
  });

  it('gera slugs únicos e valida URLs seguras', () => {
    expect(createSlugSystemId('CRM Vendas', ['crm_vendas'])).toBe('crm_vendas_2');
    expect(getSafeHttpUrl('https://exemplo.com/login')).toBe('https://exemplo.com/login');
    expect(getSafeHttpUrl('javascript:alert(1)')).toBeNull();
  });
});
