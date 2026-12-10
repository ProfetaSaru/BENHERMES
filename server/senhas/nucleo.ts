/**
 * Regra das senhas dos sistemas da Benconsig, sem dependências: usada pelo servidor (server/senhas/regra.ts,
 * com crypto.randomInt) e pela tela (src/utils/senhas/gerarNoNavegador.ts, com crypto.getRandomValues).
 *   NOME + LETRAS_DO_SOBRENOME + SÍMBOLO + NÚMERO
 * - NOME: o primeiro nome, com maiúscula/minúscula sorteada letra por letra;
 * - LETRAS_DO_SOBRENOME: um sobrenome sorteado (sem partículas e palavras de menos de 2 letras), do qual
 *   saem de 3 a 5 letras ao acaso, na ordem em que aparecem (todas se ele tiver menos de 3);
 * - SÍMBOLO: um entre ! @ # $ % & * ?;  NÚMERO: de 1000 a 999999.
 * Sem sobrenome válido, fica NOME + SÍMBOLO + NÚMERO.
 */

/** Sorteio criptográfico de um inteiro em [min, max) */
export type Sortear = (min: number, max: number) => number;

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

const sortearCaixa = (texto: string, sortear: Sortear) =>
  [...texto].map((c) => (sortear(0, 2) === 0 ? c.toLowerCase() : c.toUpperCase())).join('');

/** De 3 a 5 letras do sobrenome, ao acaso, na ordem original */
const letrasDoSobrenome = (sobrenome: string, sortear: Sortear): string => {
  if (sobrenome.length < 3) return sobrenome;
  const quantas = Math.min(sortear(3, 6), sobrenome.length);
  const posicoes = Array.from({ length: sobrenome.length }, (_, i) => i);
  // Embaralhamento (Fisher–Yates); depois volta à ordem do sobrenome
  for (let i = posicoes.length - 1; i > 0; i--) {
    const j = sortear(0, i + 1);
    [posicoes[i], posicoes[j]] = [posicoes[j], posicoes[i]];
  }
  return posicoes
    .slice(0, quantas)
    .sort((a, b) => a - b)
    .map((i) => sobrenome[i])
    .join('');
};

export const gerarSenhaCom = (nomeCompleto: string, sortear: Sortear): string => {
  const { primeiro, sobrenomes } = partesDoNome(nomeCompleto);
  const sobrenome = sobrenomes.length ? letrasDoSobrenome(sobrenomes[sortear(0, sobrenomes.length)], sortear) : '';
  return `${sortearCaixa(primeiro, sortear)}${sortearCaixa(sobrenome, sortear)}${SIMBOLOS[sortear(0, SIMBOLOS.length)]}${sortear(1000, 1000000)}`;
};

const LIMITE_TENTATIVAS = 1000;

/** Sorteia até sair uma senha que não está em `proibidas` */
export const diferenteDe = (proibidas: string[], sortearSenha: () => string): string => {
  for (let i = 0; i < LIMITE_TENTATIVAS; i++) {
    const s = sortearSenha();
    if (!proibidas.includes(s)) return s;
  }
  throw new Error('Não foi possível sortear uma senha diferente das outras.');
};

/** PRIMEIRONOME.SOBRENOME@CODIGO (último sobrenome válido), em maiúsculas e sem acentos */
export const loginSugerido = (nomeCompleto: string, codigoEquipe: string): string => {
  const { primeiro, sobrenomes } = partesDoNome(nomeCompleto);
  const ultimo = sobrenomes[sobrenomes.length - 1];
  return `${ultimo ? `${primeiro}.${ultimo}` : primeiro}@${codigoEquipe.trim()}`;
};
