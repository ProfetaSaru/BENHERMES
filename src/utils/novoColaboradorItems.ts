export const NOVO_COLABORADOR_ITEMS_KEY = '__novo_colaborador_items_json';
export const NOVO_COLABORADOR_CATALOG_STATE_KEY = 'novo_colaborador_sistemas_catalogo';

export const BUILTIN_SYSTEM_IDS = ['vanguard', 'argus', 'benhub', 'bencot'] as const;
export type BuiltinSystemId = (typeof BUILTIN_SYSTEM_IDS)[number];

export const NOVO_COLABORADOR_LEGACY_CREDENTIAL_KEYS = [
  'login_vanguard',
  'senha_vanguard',
  'link_vanguard',
  'login_argus',
  'senha_argus',
  'nome_benhub',
  'email_benhub',
  'senha_benhub',
  'login_bencot',
  'senha_bencot',
] as const;

export type NovoColaboradorNamePart = 'full' | 'first' | 'last' | 'first_last';
export type NovoColaboradorUserLabel = 'usuario' | 'login' | 'email';
export type NovoColaboradorUserAutoFillFormat =
  | 'none'
  | 'first.last@domain'
  | 'first.last'
  | 'FIRST.LAST';

const VALID_NAME_PARTS = new Set<string>(['full', 'first', 'last', 'first_last']);
const VALID_USER_LABELS = new Set<string>(['usuario', 'login', 'email']);
const VALID_USER_AUTOFILL_FORMATS = new Set<string>([
  'none',
  'first.last@domain',
  'first.last',
  'FIRST.LAST',
]);

export interface NovoColaboradorCatalogItem {
  id: string;
  systemName: string;
  active: boolean;
  allowGeneratePassword: boolean;
  hasLink: boolean;
  defaultLink: string;
  includeNameField: boolean;
  namePart: NovoColaboradorNamePart;
  nameFormatted: boolean;
  userFieldLabel: NovoColaboradorUserLabel;
  userAutoFillFormat: NovoColaboradorUserAutoFillFormat;
  emailDomain: string;
  emailChatLineCompensation: boolean;
}

export interface NovoColaboradorLoginItem extends NovoColaboradorCatalogItem {
  login: string;
  password: string;
  link: string;
  benhubName?: string;
}

export function sanitizeEmailDomain(raw: unknown, fallback = 'benconsig.com'): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '');
  return cleaned || fallback;
}

const DEFAULT_CATALOG_ITEMS: readonly NovoColaboradorCatalogItem[] = [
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
];

export function getDefaultNovoColaboradorCatalog(): NovoColaboradorCatalogItem[] {
  return DEFAULT_CATALOG_ITEMS.map((item) => ({ ...item }));
}

export function createSlugSystemId(systemName: string, existingIds: string[] = []): string {
  const normalized = systemName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const base = normalized || 'sistema';
  const taken = new Set(existingIds.map((id) => id.toLowerCase()));
  if (!taken.has(base)) {
    return base;
  }

  let index = 2;
  while (taken.has(`${base}_${index}`)) {
    index += 1;
  }
  return `${base}_${index}`;
}

function sanitizeSystemId(rawId: unknown, systemName: string, takenIds: Set<string>): string {
  const rawStr = typeof rawId === 'string' ? rawId.trim().toLowerCase() : '';
  const cleaned = rawStr
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 40);

  if (cleaned && !takenIds.has(cleaned)) {
    takenIds.add(cleaned);
    return cleaned;
  }

  const generated = createSlugSystemId(systemName, Array.from(takenIds));
  takenIds.add(generated);
  return generated;
}

export function sanitizeCatalogItem(
  raw: unknown,
  takenIds: Set<string> = new Set()
): NovoColaboradorCatalogItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const systemName = typeof record.systemName === 'string' ? record.systemName.trim() : '';
  if (!systemName) {
    return null;
  }

  const id = sanitizeSystemId(record.id, systemName, takenIds);
  const isLegacyBenhub = id === 'benhub';

  const hasLink = Boolean(record.hasLink);
  const defaultLink =
    hasLink && typeof record.defaultLink === 'string' ? record.defaultLink.trim() : '';

  const includeNameField =
    record.includeNameField !== undefined ? Boolean(record.includeNameField) : isLegacyBenhub;

  const namePart: NovoColaboradorNamePart =
    typeof record.namePart === 'string' && VALID_NAME_PARTS.has(record.namePart)
      ? (record.namePart as NovoColaboradorNamePart)
      : 'full';

  const nameFormatted =
    record.nameFormatted !== undefined ? Boolean(record.nameFormatted) : true;

  const userFieldLabel: NovoColaboradorUserLabel =
    typeof record.userFieldLabel === 'string' && VALID_USER_LABELS.has(record.userFieldLabel)
      ? (record.userFieldLabel as NovoColaboradorUserLabel)
      : isLegacyBenhub
      ? 'email'
      : 'login';

  const userAutoFillFormat: NovoColaboradorUserAutoFillFormat =
    typeof record.userAutoFillFormat === 'string' &&
    VALID_USER_AUTOFILL_FORMATS.has(record.userAutoFillFormat)
      ? (record.userAutoFillFormat as NovoColaboradorUserAutoFillFormat)
      : isLegacyBenhub
      ? 'first.last@domain'
      : 'none';

  const emailDomain =
    userAutoFillFormat === 'first.last@domain'
      ? sanitizeEmailDomain(record.emailDomain, 'benconsig.com')
      : typeof record.emailDomain === 'string' && record.emailDomain.trim().length > 0
      ? sanitizeEmailDomain(record.emailDomain, '')
      : '';

  const emailChatLineCompensation =
    record.emailChatLineCompensation !== undefined
      ? Boolean(record.emailChatLineCompensation)
      : isLegacyBenhub || userAutoFillFormat === 'first.last@domain' || userFieldLabel === 'email';

  return {
    id,
    systemName,
    active: record.active === undefined ? true : Boolean(record.active),
    allowGeneratePassword: Boolean(record.allowGeneratePassword),
    hasLink,
    defaultLink,
    includeNameField,
    namePart,
    nameFormatted,
    userFieldLabel,
    userAutoFillFormat,
    emailDomain,
    emailChatLineCompensation,
  };
}

export function sanitizeNovoColaboradorCatalog(rawList: unknown): NovoColaboradorCatalogItem[] {
  if (!Array.isArray(rawList)) {
    return getDefaultNovoColaboradorCatalog();
  }

  const takenIds = new Set<string>();
  const sanitized: NovoColaboradorCatalogItem[] = [];
  for (const item of rawList) {
    const clean = sanitizeCatalogItem(item, takenIds);
    if (clean) {
      sanitized.push(clean);
    }
  }
  return sanitized;
}

export type CatalogPayloadValidationResult =
  | { valid: true; sistemas: NovoColaboradorCatalogItem[] }
  | { valid: false; error: string };

export function validateNovoColaboradorCatalogPayload(
  body: unknown
): CatalogPayloadValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Corpo da requisição inválido.' };
  }

  const rawSistemas = (body as Record<string, unknown>).sistemas;
  if (!Array.isArray(rawSistemas)) {
    return { valid: false, error: 'O campo "sistemas" deve ser uma lista.' };
  }

  const takenIds = new Set<string>();
  const sanitized: NovoColaboradorCatalogItem[] = [];

  for (const entry of rawSistemas) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { valid: false, error: 'Cada sistema do catálogo deve ser um objeto válido.' };
    }
    const clean = sanitizeCatalogItem(entry, takenIds);
    if (!clean) {
      return {
        valid: false,
        error: 'Todos os sistemas do catálogo devem possuir um nome preenchido.',
      };
    }
    sanitized.push(clean);
  }

  return { valid: true, sistemas: sanitized };
}

export function toCatalogItems(
  items: NovoColaboradorLoginItem[]
): NovoColaboradorCatalogItem[] {
  const takenIds = new Set<string>();
  const result: NovoColaboradorCatalogItem[] = [];
  for (const item of items) {
    const clean = sanitizeCatalogItem(
      {
        id: item.id,
        systemName: item.systemName,
        active: item.active,
        allowGeneratePassword: item.allowGeneratePassword,
        hasLink: item.hasLink,
        defaultLink: item.defaultLink,
        includeNameField: item.includeNameField,
        namePart: item.namePart,
        nameFormatted: item.nameFormatted,
        userFieldLabel: item.userFieldLabel,
        userAutoFillFormat: item.userAutoFillFormat,
        emailDomain: item.emailDomain,
        emailChatLineCompensation: item.emailChatLineCompensation,
      },
      takenIds
    );
    if (clean) {
      result.push(clean);
    }
  }
  return result;
}

export function createLoginItemsFromCatalog(
  catalog: NovoColaboradorCatalogItem[]
): NovoColaboradorLoginItem[] {
  return catalog.map((item) => ({
    ...item,
    login: '',
    password: '',
    link: item.hasLink ? item.defaultLink : '',
    ...(item.includeNameField || item.id === 'benhub' ? { benhubName: '' } : {}),
  }));
}

export function hasLegacyNovoColaboradorCredentials(
  fieldValues?: Record<string, string>
): boolean {
  if (!fieldValues) return false;
  return NOVO_COLABORADOR_LEGACY_CREDENTIAL_KEYS.some(
    (key) => typeof fieldValues[key] === 'string' && fieldValues[key].length > 0
  );
}

function sanitizeStoredLoginItem(
  raw: unknown,
  takenIds: Set<string>,
  fieldValues?: Record<string, string>
): NovoColaboradorLoginItem | null {
  const base = sanitizeCatalogItem(raw, takenIds);
  if (!base) return null;

  const record = raw as Record<string, unknown>;
  const login = typeof record.login === 'string' ? record.login : '';
  const password = typeof record.password === 'string' ? record.password : '';
  const link = base.hasLink
    ? typeof record.link === 'string'
      ? record.link
      : base.defaultLink
    : '';

  if (base.includeNameField || base.id === 'benhub' || typeof record.benhubName === 'string') {
    const rawBenhubName =
      typeof record.benhubName === 'string'
        ? record.benhubName
        : base.id === 'benhub' && base.active && typeof fieldValues?.nome_benhub === 'string'
        ? fieldValues.nome_benhub
        : '';
    return {
      ...base,
      login,
      password,
      link,
      benhubName: rawBenhubName,
    };
  }

  return {
    ...base,
    login,
    password,
    link,
  };
}

export function resolveNovoColaboradorItems(
  fieldValues: Record<string, string> = {},
  fallbackCatalog?: NovoColaboradorCatalogItem[]
): NovoColaboradorLoginItem[] {
  const rawJson = fieldValues[NOVO_COLABORADOR_ITEMS_KEY];
  if (typeof rawJson === 'string' && rawJson.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        const takenIds = new Set<string>();
        const items: NovoColaboradorLoginItem[] = [];
        for (const entry of parsed) {
          const clean = sanitizeStoredLoginItem(entry, takenIds, fieldValues);
          if (clean) {
            items.push(clean);
          }
        }
        return items;
      }
    } catch {
      // Fall through to legacy/default resolution when JSON is malformed
    }
  }

  if (hasLegacyNovoColaboradorCredentials(fieldValues)) {
    const defaults = getDefaultNovoColaboradorCatalog();
    return defaults.map((item) => {
      if (item.id === 'vanguard') {
        return {
          ...item,
          login: fieldValues.login_vanguard || '',
          password: fieldValues.senha_vanguard || '',
          link:
            fieldValues.link_vanguard !== undefined
              ? fieldValues.link_vanguard
              : item.defaultLink,
        };
      }
      if (item.id === 'argus') {
        return {
          ...item,
          login: fieldValues.login_argus || '',
          password: fieldValues.senha_argus || '',
          link: '',
        };
      }
      if (item.id === 'benhub') {
        return {
          ...item,
          benhubName: fieldValues.nome_benhub || '',
          login: fieldValues.email_benhub || '',
          password: fieldValues.senha_benhub || '',
          link: '',
        };
      }
      if (item.id === 'bencot') {
        return {
          ...item,
          login: fieldValues.login_bencot || '',
          password: fieldValues.senha_bencot || '',
          link: '',
        };
      }
      return {
        ...item,
        login: '',
        password: '',
        link: item.hasLink ? item.defaultLink : '',
      };
    });
  }

  const catalog = fallbackCatalog ?? getDefaultNovoColaboradorCatalog();
  return createLoginItemsFromCatalog(catalog);
}

export function serializeNovoColaboradorItems(items: NovoColaboradorLoginItem[]): string {
  return JSON.stringify(
    items.map((item) => ({
      id: item.id,
      systemName: item.systemName,
      active: Boolean(item.active),
      allowGeneratePassword: Boolean(item.allowGeneratePassword),
      hasLink: Boolean(item.hasLink),
      defaultLink: item.hasLink ? item.defaultLink : '',
      includeNameField: Boolean(item.includeNameField),
      namePart: item.namePart,
      nameFormatted: Boolean(item.nameFormatted),
      userFieldLabel: item.userFieldLabel,
      userAutoFillFormat: item.userAutoFillFormat,
      emailDomain: item.emailDomain,
      emailChatLineCompensation: Boolean(item.emailChatLineCompensation),
      login: item.login,
      password: item.password,
      link: item.hasLink ? item.link : '',
      ...(item.includeNameField || item.id === 'benhub' || Boolean(item.benhubName)
        ? { benhubName: item.benhubName ?? '' }
        : {}),
    }))
  );
}

export function buildMirroredFlatFields(
  items: NovoColaboradorLoginItem[]
): Record<string, string> {
  const byId = new Map<string, NovoColaboradorLoginItem>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const vanguard = byId.get('vanguard');
  const argus = byId.get('argus');
  const benhub = byId.get('benhub');
  const bencot = byId.get('bencot');

  return {
    login_vanguard: vanguard?.active ? vanguard.login : '',
    senha_vanguard: vanguard?.active ? vanguard.password : '',
    link_vanguard: vanguard?.active && vanguard.hasLink ? vanguard.link : '',
    login_argus: argus?.active ? argus.login : '',
    senha_argus: argus?.active ? argus.password : '',
    nome_benhub: benhub?.active && benhub.includeNameField ? benhub.benhubName ?? '' : '',
    email_benhub: benhub?.active ? benhub.login : '',
    senha_benhub: benhub?.active ? benhub.password : '',
    login_bencot: bencot?.active ? bencot.login : '',
    senha_bencot: bencot?.active ? bencot.password : '',
  };
}

export function buildNovoColaboradorFieldUpdates(
  items: NovoColaboradorLoginItem[]
): Record<string, string> {
  return {
    [NOVO_COLABORADOR_ITEMS_KEY]: serializeNovoColaboradorItems(items),
    ...buildMirroredFlatFields(items),
  };
}

export function resetNovoColaboradorItems(
  items: NovoColaboradorLoginItem[]
): NovoColaboradorLoginItem[] {
  return items.map((item) => ({
    ...item,
    login: '',
    password: '',
    link: item.hasLink ? item.defaultLink : '',
    ...(item.includeNameField || item.id === 'benhub' || item.benhubName !== undefined
      ? { benhubName: '' }
      : {}),
  }));
}

export function getSafeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}
