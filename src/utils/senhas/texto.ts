import { EquipeSenha, FichaSenha, SISTEMAS_SENHA } from '../../types/senhas';

/** Mesmo corte de nome do servidor (server/senhas/regra.ts), sem sorteio: só para sugerir o login */
const PARTICULAS = ['DA', 'DE', 'DO', 'DAS', 'DOS', 'E', 'DI', 'DU'];
const limpar = (p: string) => p.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');

/** PRIMEIRONOME.SOBRENOME@CODIGO (último sobrenome válido), em maiúsculas e sem acentos; '' sem nome */
export const loginSugerido = (nomeCompleto: string, codigoEquipe: string): string => {
  const palavras = nomeCompleto.split(/\s+/).map(limpar).filter(Boolean);
  if (!palavras.length || !codigoEquipe) return '';
  const sobrenomes = palavras.slice(1).filter((p) => p.length >= 2 && !PARTICULAS.includes(p));
  const ultimo = sobrenomes[sobrenomes.length - 1];
  return `${ultimo ? `${palavras[0]}.${ultimo}` : palavras[0]}@${codigoEquipe}`;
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
