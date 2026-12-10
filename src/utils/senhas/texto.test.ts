import { describe, expect, it } from 'vitest';
import { FichaSenha } from '../../types/senhas';
import { loginSugerido as loginDoServidor } from '../../../server/senhas/nucleo';
import { agruparPorEquipe, loginSugerido, textoDaEquipe, textoDaFicha, textoDeTudo } from './texto';

const EQUIPES = [
  { codigo: '37006', nome: 'Equipe Gabriel' },
  { codigo: '9512', nome: 'Equipe Ariel' },
];

const ficha = (nome: string, login: string, equipeCodigo: string, senhas: string[]): FichaSenha => ({
  id: login,
  nome,
  login,
  equipeCodigo,
  criadoEm: '2026-12-10T12:00:00.000Z',
  sistemas: Object.fromEntries(
    (['vanguard', 'bencot', 'benhub'] as const).map((s, i) => [s, { senha: senhas[i], status: 'pendente', geradaEm: '', alteradaEm: null, alteradaPor: null }])
  ) as FichaSenha['sistemas'],
});

const ANA = ficha('Ana Souza', 'ANA.SOUZA@9512', '9512', ['aNaSoz!1000', 'AnaUza@2000', 'anASZA#3000']);
const BIA = ficha('Bia Lima', 'BIA.LIMA@9512', '9512', ['b1', 'b2', 'b3']);
const CAIO = ficha('Caio Rocha', 'CAIO.ROCHA@37006', '37006', ['c1', 'c2', 'c3']);

describe('texto das fichas para o BenHub', () => {
  it('ficha de uma pessoa', () => {
    expect(textoDaFicha(ANA)).toBe(
      'Funcionário: Ana Souza\nLogin: ANA.SOUZA@9512\nSenha Vanguard: aNaSoz!1000\nSenha BenCot: AnaUza@2000\nSenha BenHub: anASZA#3000'
    );
  });

  it('equipe com *Nome (código)* no topo', () => {
    const t = textoDaEquipe('9512', [ANA, CAIO, BIA], EQUIPES);
    expect(t.startsWith('*Equipe Ariel (9512)*\n\nFuncionário: Ana Souza')).toBe(true);
    expect(t).toContain('Funcionário: Bia Lima');
    expect(t).not.toContain('Caio');
  });

  it('tudo: equipes na ordem da lista, separadas por —————', () => {
    const t = textoDeTudo([ANA, CAIO, BIA], EQUIPES);
    expect(t.split('\n\n—————\n\n').map((p) => p.split('\n')[0])).toEqual(['*Equipe Gabriel (37006)*', '*Equipe Ariel (9512)*']);
    expect(agruparPorEquipe([ANA], EQUIPES).map((g) => g.codigo)).toEqual(['9512']);
  });

  it('login sugerido igual ao do servidor', () => {
    for (const [nome, cod] of [['João da Conceição Pereira', '37006'], ['Maria de Fátima', '9512'], ['T.I', '28751'], ["Ana D'Ávila e Souza", '30069']]) {
      expect(loginSugerido(nome, cod)).toBe(loginDoServidor(nome, cod));
    }
    expect(loginSugerido('   ', '9512')).toBe('');
  });
});
