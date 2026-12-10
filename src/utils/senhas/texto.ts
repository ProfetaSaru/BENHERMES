import { loginSugerido as loginDoNucleo } from '../../../server/senhas/nucleo';
import { EquipeSenha, FichaSenha, SISTEMAS_SENHA } from '../../types/senhas';

/** PRIMEIRONOME.SOBRENOME@CODIGO pela mesma regra do servidor (server/senhas/nucleo.ts); '' sem nome ou equipe */
export const loginSugerido = (nomeCompleto: string, codigoEquipe: string): string => {
  if (!codigoEquipe) return '';
  try {
    return loginDoNucleo(nomeCompleto, codigoEquipe);
  } catch {
    return '';
  }
};

export const textoDaFicha = (f: FichaSenha): string =>
  [
    `Funcionário: ${f.nome}`,
    `Login: ${f.login}`,
    ...SISTEMAS_SENHA.map((s) => `Senha ${s.nome}: ${f.sistemas[s.id].senha ?? ''}`),
  ].join('\n');

const nomeDaEquipe = (codigo: string, equipes: EquipeSenha[]) => equipes.find((e) => e.codigo === codigo)?.nome ?? 'Equipe';

export const textoDaEquipe = (codigo: string, fichas: FichaSenha[], equipes: EquipeSenha[]): string =>
  [`*${nomeDaEquipe(codigo, equipes)} (${codigo})*`, ...fichas.filter((f) => f.equipeCodigo === codigo).map(textoDaFicha)].join('\n\n');

/** Fichas agrupadas por equipe, na ordem da lista de equipes (equipes sem ficha não aparecem) */
export const agruparPorEquipe = (fichas: FichaSenha[], equipes: EquipeSenha[]): { codigo: string; nome: string; fichas: FichaSenha[] }[] => {
  const codigos = [...equipes.map((e) => e.codigo), ...fichas.map((f) => f.equipeCodigo)];
  return [...new Set(codigos)]
    .map((codigo) => ({ codigo, nome: nomeDaEquipe(codigo, equipes), fichas: fichas.filter((f) => f.equipeCodigo === codigo) }))
    .filter((g) => g.fichas.length > 0);
};

export const textoDeTudo = (fichas: FichaSenha[], equipes: EquipeSenha[]): string =>
  agruparPorEquipe(fichas, equipes)
    .map((g) => textoDaEquipe(g.codigo, fichas, equipes))
    .join('\n\n—————\n\n');
