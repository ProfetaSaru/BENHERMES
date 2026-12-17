import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResultadoUra } from '../../types/relatorioUra';
import { UraTabela } from './UraTabela';

const vazio: ResultadoUra = {
  data: '2026-12-16',
  linhas: [],
  dataAnterior: null,
  operadoresAtivos: 0,
  semDerivacao: 0,
  custoRobos: 0,
  custoImportado: 0,
  custoIgnorado: 0,
  custoNoRelatorio: 0,
  vendasIgnoradas: 0,
  tarifacoes: [],
  semVinculo: {},
  exColaboradores: {},
  avisos: [],
  arquivos: [],
};

describe('tabela da Produtividade da Discadora', () => {
  it('título com o nome novo e a data', () => {
    const html = renderToStaticMarkup(<UraTabela resultado={vazio} metas={{}} />);
    expect(html).toContain('PRODUTIVIDADE DA DISCADORA 16/12/2026');
    expect(html).not.toContain('URA');
  });
});
