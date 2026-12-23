import { EscalaRegistro, EscalaTroca, ResultadoSorteio } from '../types/escala';
import { normalizarNome } from './calendario';
import { RESERVA, SEM_LOTE } from './escalaBases';

/**
 * Troca da base do dia: a partir das 14:00 o supervisor pode pedir outra base.
 * Só vale base que ninguém trabalhou no dia, nem ele nem outro supervisor.
 * A escala sorteada não muda (o rodízio dos próximos dias segue igual): a troca fica anotada à parte.
 */
export const HORA_DA_TROCA = '14:00';

const igual = (a: string, b: string) => normalizarNome(a) === normalizarNome(b);
const contem = (lista: string[], base: string) => lista.some((b) => igual(b, base));

/** Quem está na base agora; null se é reserva, sem lote ou se a pessoa já saiu dela */
export const quemEstaNaBase = (resultado: ResultadoSorteio, base: string): string | null => {
  const trocas = resultado.trocas ?? [];
  if (trocas.some((t) => igual(t.de, base))) return null;
  const chegou = trocas.find((t) => igual(t.para, base));
  if (chegou) return chegou.responsavel;
  const original = resultado.atribuicoes.find((a) => igual(a.base, base))?.responsavel;
  return !original || original === RESERVA || original === SEM_LOTE ? null : original;
};

/** Bases com lote que ninguém trabalhou no dia */
export const basesLivresParaTroca = (resultado: ResultadoSorteio, semLote: string[] = []): string[] =>
  resultado.atribuicoes
    .filter((a) => a.responsavel === RESERVA && !contem(semLote, a.base))
    .filter((a) => !(resultado.trocas ?? []).some((t) => igual(t.para, a.base)))
    .map((a) => a.base);

export const trocarBase = (
  resultado: ResultadoSorteio,
  de: string,
  para: string,
  hora: string,
  semLote: string[] = []
): ResultadoSorteio => {
  const responsavel = quemEstaNaBase(resultado, de);
  if (!responsavel) throw new Error(`Não há ninguém em ${de} para trocar.`);
  if (!contem(basesLivresParaTroca(resultado, semLote), para)) {
    throw new Error(`${para} não está livre: já foi trabalhada hoje ou está sem lote.`);
  }
  const troca: EscalaTroca = { responsavel, de, para, hora };
  return { ...resultado, trocas: [...(resultado.trocas ?? []), troca] };
};

/**
 * Escala do dia depois que alguém saiu do cadastro: a base dessa pessoa vira reserva e as outras não mudam.
 * Quem já trocou de base hoje fica, porque trabalhou. Com gente nova no cadastro (ou nome corrigido) nada
 * muda sozinho: é caso de refazer a escala. Devolve o mesmo objeto quando não há o que liberar.
 */
export const liberarForaDoCadastro = (resultado: ResultadoSorteio, pessoas: string[]): ResultadoSorteio => {
  const naEscala = [...resultado.atribuicoes.map((a) => a.responsavel), ...resultado.ausentes, ...resultado.semBase];
  if (pessoas.length === 0 || pessoas.some((p) => !contem(naEscala, p))) return resultado;
  const saiu = (nome: string) =>
    nome !== RESERVA &&
    nome !== SEM_LOTE &&
    !contem(pessoas, nome) &&
    !(resultado.trocas ?? []).some((t) => igual(t.responsavel, nome));
  if (!resultado.atribuicoes.some((a) => saiu(a.responsavel))) return resultado;
  return {
    ...resultado,
    atribuicoes: resultado.atribuicoes.map((a) => (saiu(a.responsavel) ? { ...a, responsavel: RESERVA } : a)),
  };
};

/** Desfaz a última troca do dia (clique errado) */
export const desfazerUltimaTroca = (resultado: ResultadoSorteio): ResultadoSorteio => ({
  ...resultado,
  trocas: (resultado.trocas ?? []).slice(0, -1),
});

/** Leva para a escala refeita as trocas que ainda valem nela */
export const manterTrocasValidas = (novo: ResultadoSorteio, trocas: EscalaTroca[]): ResultadoSorteio =>
  trocas.reduce((atual, t) => {
    const mesmaPessoa = quemEstaNaBase(atual, t.de) === t.responsavel;
    return mesmaPessoa && contem(basesLivresParaTroca(atual), t.para) ? trocarBase(atual, t.de, t.para, t.hora) : atual;
  }, novo);

/**
 * Lote acabou / lote novo num dia que já teve troca. Refazer o rodízio perderia as trocas,
 * então quem está na base vai para a primeira livre e o resto do dia fica como está.
 * `semLote` já vem com a mudança aplicada.
 */
export const aplicarLoteComTrocas = (
  resultado: ResultadoSorteio,
  base: string,
  acabou: boolean,
  hora: string,
  semLote: string[]
): ResultadoSorteio => {
  if (!acabou) {
    return {
      ...resultado,
      atribuicoes: resultado.atribuicoes.map((a) =>
        igual(a.base, base) && a.responsavel === SEM_LOTE ? { ...a, responsavel: RESERVA } : a
      ),
    };
  }
  const quem = quemEstaNaBase(resultado, base);
  if (!quem) return resultado;
  const [livre] = basesLivresParaTroca(resultado, semLote);
  if (livre) return trocarBase(resultado, base, livre, hora, semLote);
  return { ...resultado, avisos: [...resultado.avisos, `${base} ficou sem lote às ${hora} e não há base livre para ${quem}.`] };
};

/** Último dia, antes da data, em que a pessoa trabalhou a base (na escala ou por troca) */
export const ultimaVezNaBase = (
  historico: EscalaRegistro[],
  resultados: Record<string, ResultadoSorteio>,
  pessoa: string,
  base: string,
  data: string
): string | null => {
  const dias = [
    ...historico.filter((r) => igual(r.responsavel, pessoa) && igual(r.base, base)).map((r) => r.data),
    ...Object.values(resultados)
      .filter((r) => (r.trocas ?? []).some((t) => igual(t.responsavel, pessoa) && igual(t.para, base)))
      .map((r) => r.data),
  ].filter((d) => d < data);
  return dias.sort().pop() ?? null;
};
