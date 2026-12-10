export const VERSAO_TIMEZONE = 'America/Sao_Paulo';
export const VERSAO_FALLBACK_TEXTO = 'Indisponível';

/**
 * Formata uma data/timestamp no fuso de Brasília (`dd/MM/yyyy às HH:mm`).
 */
export function formatarDataVersao(entrada?: string | number | Date | null): string {
  if (entrada === undefined || entrada === null) {
    return VERSAO_FALLBACK_TEXTO;
  }
  if (typeof entrada === 'string' && entrada.trim() === '') {
    return VERSAO_FALLBACK_TEXTO;
  }
  if (typeof entrada === 'number' && !Number.isFinite(entrada)) {
    return VERSAO_FALLBACK_TEXTO;
  }

  const data = entrada instanceof Date ? entrada : new Date(entrada);
  if (Number.isNaN(data.getTime())) {
    return VERSAO_FALLBACK_TEXTO;
  }

  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: VERSAO_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(data);

  const mapa: Record<string, string> = {};
  for (const parte of partes) {
    if (parte.type !== 'literal') {
      mapa[parte.type] = parte.value;
    }
  }

  const { day, month, year, minute } = mapa;
  const hour = mapa.hour === '24' ? '00' : mapa.hour;

  if (!day || !month || !year || !hour || !minute) {
    return VERSAO_FALLBACK_TEXTO;
  }

  return `${day}/${month}/${year} às ${hour}:${minute}`;
}

/**
 * Obtém o timestamp ISO da versão injetado em tempo de build/dev (ou override explícito).
 */
export function obterIsoVersaoApp(isoOverride?: string | null): string {
  return isoOverride ?? (typeof __BENHERMES_VERSION_ISO__ !== 'undefined' ? __BENHERMES_VERSION_ISO__ : '');
}

/**
 * Retorna a data formatada da versão do aplicativo para exibição na interface.
 */
export function obterDataVersaoApp(isoOverride?: string | null): string {
  return formatarDataVersao(obterIsoVersaoApp(isoOverride));
}
