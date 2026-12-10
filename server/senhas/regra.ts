import { randomInt } from 'node:crypto';
import { diferenteDe, gerarSenhaCom } from './nucleo.ts';

/** A regra das senhas está em nucleo.ts; aqui o sorteio é o do servidor (crypto.randomInt) */
export { PARTICULAS, SIMBOLOS, loginSugerido, partesDoNome } from './nucleo.ts';

export const SISTEMAS = ['vanguard', 'bencot', 'benhub'] as const;
export type Sistema = (typeof SISTEMAS)[number];
export type TresSenhas = Record<Sistema, string>;

export const gerarSenha = (nomeCompleto: string): string => gerarSenhaCom(nomeCompleto, (min, max) => randomInt(min, max));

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
