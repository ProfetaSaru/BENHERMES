import { randomInt } from 'node:crypto';

/**
 * Regra das senhas dos sistemas da Benconsig (Vanguard, BenCot e BenHub):
 *   NOME + LETRAS_DO_SOBRENOME + SÍMBOLO + NÚMERO
 * - NOME: o primeiro nome, com maiúscula/minúscula sorteada letra por letra;
 * - LETRAS_DO_SOBRENOME: um sobrenome sorteado (sem partículas e palavras de menos de 2 letras), do qual
 *   saem de 3 a 5 letras ao acaso, na ordem em que aparecem (todas se ele tiver menos de 3);
 * - SÍMBOLO: um entre ! @ # $ % & * ?;  NÚMERO: de 1000 a 999999.
 * Sem sobrenome válido, fica NOME + SÍMBOLO + NÚMERO. Todo sorteio usa crypto.randomInt.
 */

export const SISTEMAS = ['vanguard', 'bencot', 'benhub'] as const;
export type Sistema = (typeof SISTEMAS)[number];
export type TresSenhas = Record<Sistema, string>;

export const SIMBOLOS = '!@#$%&*?';
export const PARTICULAS = ['DA', 'DE', 'DO', 'DAS', 'DOS', 'E', 'DI', 'DU'];

/** Só A–Z: sem acentos, cedilha nem outros caracteres */
const limpar = (palavra: string) =>
  palavra.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');

export const partesDoNome = (nomeCompleto: string): { primeiro: string; sobrenomes: string[] } => {
  const palavras = nomeCompleto.split(/\s+/).map(limpar).filter(Boolean);
  if (palavras.length === 0) throw new Error('O nome precisa ter letras.');
  const [primeiro, ...resto] = palavras;
  return { primeiro, sobrenomes: resto.filter((p) => p.length >= 2 && !PARTICULAS.includes(p)) };
};

const sortearCaixa = (texto: string) =>
  [...texto].map((c) => (randomInt(2) === 0 ? c.toLowerCase() : c.toUpperCase())).join('');

/** De 3 a 5 letras do sobrenome, ao acaso, na ordem original */
const letrasDoSobrenome = (sobrenome: string): string => {
  if (sobrenome.length < 3) return sobrenome;
  const quantas = Math.min(randomInt(3, 6), sobrenome.length);
  const posicoes = Array.from({ length: sobrenome.length }, (_, i) => i);
  // Embaralhamento (Fisher–Yates) com sorteio criptográfico; depois volta à ordem do sobrenome
  for (let i = posicoes.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [posicoes[i], posicoes[j]] = [posicoes[j], posicoes[i]];
  }
  return posicoes
    .slice(0, quantas)
    .sort((a, b) => a - b)
    .map((i) => sobrenome[i])
    .join('');
};

export const gerarSenha = (nomeCompleto: string): string => {
  const { primeiro, sobrenomes } = partesDoNome(nomeCompleto);
  const sobrenome = sobrenomes.length ? letrasDoSobrenome(sobrenomes[randomInt(sobrenomes.length)]) : '';
  return `${sortearCaixa(primeiro)}${sortearCaixa(sobrenome)}${SIMBOLOS[randomInt(SIMBOLOS.length)]}${randomInt(1000, 1000000)}`;
};

const LIMITE_TENTATIVAS = 1000;

const diferenteDe = (proibidas: string[], sortear: () => string): string => {
  for (let i = 0; i < LIMITE_TENTATIVAS; i++) {
    const s = sortear();
    if (!proibidas.includes(s)) return s;
  }
  throw new Error('Não foi possível sortear uma senha diferente das outras.');
};

/** As três senhas de uma pessoa, sorteadas separadamente e nunca iguais entre si */
export const tresSenhas = (nomeCompleto: string, sortear = () => gerarSenha(nomeCompleto)): TresSenhas => {
  const vanguard = diferenteDe([], sortear);
  const bencot = diferenteDe([vanguard], sortear);
  const benhub = diferenteDe([vanguard, bencot], sortear);
  return { vanguard, bencot, benhub };
};

/** Nova senha para um sistema só: diferente das três atuais (inclusive a que está sendo trocada) */
export const outraSenha = (nomeCompleto: string, atuais: Partial<TresSenhas>, sortear = () => gerarSenha(nomeCompleto)) =>
  diferenteDe(Object.values(atuais).filter((s): s is string => Boolean(s)), sortear);

/** PRIMEIRONOME.SOBRENOME@CODIGO (último sobrenome válido), em maiúsculas e sem acentos */
export const loginSugerido = (nomeCompleto: string, codigoEquipe: string): string => {
  const { primeiro, sobrenomes } = partesDoNome(nomeCompleto);
  const ultimo = sobrenomes[sobrenomes.length - 1];
  return `${ultimo ? `${primeiro}.${ultimo}` : primeiro}@${codigoEquipe.trim()}`;
};
