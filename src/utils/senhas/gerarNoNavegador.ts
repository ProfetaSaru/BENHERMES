import { diferenteDe, gerarSenhaCom, partesDoNome } from '../../../server/senhas/nucleo';

/**
 * Sorteio criptográfico no navegador (crypto.getRandomValues), sem viés: descarta os valores do fim da faixa
 * de 32 bits que não completam um ciclo inteiro. Nunca usa Math.random.
 */
export const sortearNoNavegador = (min: number, max: number): number => {
  const faixa = max - min;
  if (!Number.isInteger(faixa) || faixa <= 0 || faixa > 2 ** 32) throw new Error('Faixa de sorteio inválida.');
  const limite = Math.floor(2 ** 32 / faixa) * faixa;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limite) return min + (buf[0] % faixa);
  }
};

/** Nova senha pela regra, a partir do Nome Completo, diferente das senhas já preenchidas nos outros campos */
export const gerarSenhaParaCampo = (nomeCompleto: string, outrasSenhas: string[]): string => {
  try {
    partesDoNome(nomeCompleto);
  } catch {
    throw new Error('Preencha o Nome Completo para gerar a senha.');
  }
  return diferenteDe(outrasSenhas.filter(Boolean), () => gerarSenhaCom(nomeCompleto, sortearNoNavegador));
};

/** Campos de senha que não ganham o botão Gerar (a senha da Argus segue outro padrão) */
export const CAMPOS_SEM_GERAR = ['senha_argus'];

/** O campo ganha o botão Gerar: é de senha e não está na lista de exceções */
export const campoGeraSenha = (campo: { id: string; type: string }): boolean =>
  campo.type === 'password' && !CAMPOS_SEM_GERAR.includes(campo.id);
