import { NewCollaboratorFormData } from '../types/templates';
import {
  NovoColaboradorLoginItem,
  NovoColaboradorNamePart,
  NovoColaboradorUserAutoFillFormat,
  sanitizeEmailDomain,
} from './novoColaboradorItems';

/**
 * Remove acentos e caracteres especiais para formato seguro de e-mail / slug
 */
export function sanitizeString(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Gera a sugestão de e-mail Benhub no formato: nome.ultimonome@<dominio>
 */
export function generateBenhubEmail(fullName: string, domain = 'benconsig.com'): string {
  if (!fullName.trim()) return '';

  const clean = sanitizeString(fullName);
  const parts = clean.split(/\s+/).filter(Boolean);

  if (parts.length === 0) return '';

  const resolvedDomain = sanitizeEmailDomain(domain, 'benconsig.com');
  if (parts.length === 1) return `${parts[0]}@${resolvedDomain}`;

  const firstName = parts[0];
  const lastName = parts[parts.length - 1];

  return `${firstName}.${lastName}@${resolvedDomain}`;
}

/**
 * Capitaliza adequadamente o nome (ex: "julio cesar" -> "Julio Cesar")
 */
export function formatToTitleCase(name: string): string {
  const lowerWords = ['da', 'de', 'do', 'das', 'dos', 'e'];
  return name
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((word, idx) => {
      if (idx > 0 && lowerWords.includes(word)) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/**
 * Extrai a parte desejada do nome completo e aplica Title Case opcionalmente.
 */
export function formatCollaboratorNameForCard(
  fullName: string,
  part: NovoColaboradorNamePart,
  formatted: boolean
): string {
  const trimmed = fullName.trim();
  if (!trimmed) return '';

  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';

  let extracted: string;
  switch (part) {
    case 'first':
      extracted = parts[0];
      break;
    case 'last':
      extracted = parts[parts.length - 1];
      break;
    case 'first_last':
      extracted = parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1]}`;
      break;
    case 'full':
    default:
      extracted = parts.join(' ');
      break;
  }

  return formatted ? formatToTitleCase(extracted) : extracted;
}

/**
 * Gera o login/usuário automático para um card a partir do nome completo e formato configurado.
 */
export function generateUserLoginForCard(
  fullName: string,
  format: NovoColaboradorUserAutoFillFormat,
  domain = 'benconsig.com'
): string {
  if (format === 'none') return '';
  if (format === 'first.last@domain') {
    return generateBenhubEmail(fullName, domain);
  }

  const clean = sanitizeString(fullName);
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';

  const base = parts.length === 1 ? parts[0] : `${parts[0]}.${parts[parts.length - 1]}`;
  return format === 'FIRST.LAST' ? base.toUpperCase() : base;
}

/**
 * Aplica o auto-preenchimento derivado do Nome Completo aos cards configurados.
 */
export function applyFullNameAutoFillToItems(
  items: NovoColaboradorLoginItem[],
  fullName: string,
  customEdits?: Record<string, { nome?: boolean; login?: boolean }>,
  targetItemId?: string
): NovoColaboradorLoginItem[] {
  return items.map((item) => {
    const isTarget = targetItemId ? item.id === targetItemId : item.active;
    if (!isTarget) return item;

    const edits = customEdits?.[item.id];
    let updated = item;

    if (item.includeNameField && !edits?.nome) {
      const nextName = formatCollaboratorNameForCard(
        fullName,
        item.namePart,
        item.nameFormatted
      );
      if (nextName !== (item.benhubName ?? '')) {
        updated = { ...updated, benhubName: nextName };
      }
    }

    if (item.userAutoFillFormat !== 'none' && !edits?.login) {
      const nextLogin = generateUserLoginForCard(
        fullName,
        item.userAutoFillFormat,
        item.emailDomain || 'benconsig.com'
      );
      if (nextLogin !== updated.login) {
        updated = { ...updated, login: nextLogin };
      }
    }

    return updated;
  });
}

/**
 * Gera o texto final formatado exatamente de acordo com o padrão solicitado.
 */
export function buildNewCollaboratorText(data: NewCollaboratorFormData): string {
  const nomeMaiusculo = (data.fullName || 'NOME DO COLABORADOR').toUpperCase().trim();
  const setor = data.department.trim() || 'Setor';
  const periodo = data.period.trim() || 'xx:xx - xx:xx';

  const loginVanguard = data.vanguardLogin.trim();
  const senhaVanguard = data.vanguardPassword.trim();
  const linkVanguard = data.vanguardLink.trim() || 'https://gestao.sistemacorban.com.br/index.php/';

  const loginArgus = data.argusLogin.trim();
  const senhaArgus = data.argusPassword.trim();

  const nomeNormal = data.benhubName.trim();
  const emailBenhub = data.benhubEmail.trim();
  const senhaBenhub = data.benhubPassword.trim();

  const loginBencot = (data.bencotLogin || '').trim();
  const senhaBencot = (data.bencotPassword || '').trim();

  const equipe = data.team.trim() || 'Equipe';

  const hasVanguard = Boolean(loginVanguard || senhaVanguard);
  const hasArgus = Boolean(loginArgus || senhaArgus);
  const hasBenhub = Boolean(nomeNormal || emailBenhub || senhaBenhub);
  const hasBencot = Boolean(loginBencot || senhaBencot);

  const lines: string[] = [
    `💙NOVO COLABORADOR(A): ${nomeMaiusculo} 💙`,
    `SETOR - ${setor}`,
    `Período: ${periodo}`,
  ];

  const otherAccountLines: string[] = [];

  if (hasArgus) {
    otherAccountLines.push('LOGIN ARGUS', `Login: ${loginArgus}`, `Senha: ${senhaArgus}`);
  }

  if (hasBenhub) {
    otherAccountLines.push(
      'LOGIN BENHUB',
      nomeNormal || data.fullName.trim() || 'Nome Normal',
      `| ${emailBenhub || 'nome.ultimonome@benconsig.com'}`,
      `| ${senhaBenhub || 'senha'}`
    );
  }

  if (hasBencot) {
    otherAccountLines.push('LOGIN BENCOT', `Login: ${loginBencot}`, `Senha: ${senhaBencot}`);
  }

  if (hasVanguard) {
    lines.push(
      'LOGIN VANGUARD',
      `Login: ${loginVanguard}`,
      `Senha: ${senhaVanguard}`,
      'Link:',
      linkVanguard
    );
    if (otherAccountLines.length > 0) {
      lines.push('===============================');
    }
  }

  lines.push(...otherAccountLines);
  lines.push(`EQUIPE: ${equipe}.`);

  return lines.join('\n');
}
