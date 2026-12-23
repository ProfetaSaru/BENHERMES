import { describe, expect, it } from 'vitest';
import { ResultadoSorteio } from '../types/escala';
import {
  aplicarLoteComTrocas,
  basesLivresParaTroca,
  desfazerUltimaTroca,
  liberarForaDoCadastro,
  manterTrocasValidas,
  quemEstaNaBase,
  trocarBase,
  ultimaVezNaBase,
} from './escalaTroca';
import { RESERVA, SEM_LOTE, textoDaEscala } from './escalaBases';

// 5 bases e 3 supervisores (nomes fictícios): sobram 2 reservas
const dia = (): ResultadoSorteio => ({
  data: '2026-12-23',
  atribuicoes: [
    { base: 'NOTA 0', responsavel: 'ANA' },
    { base: 'NOTA 1', responsavel: 'BRUNO' },
    { base: 'NOTA 2', responsavel: 'CARLA' },
    { base: 'NOTA 3', responsavel: RESERVA },
    { base: 'NOTA 4', responsavel: RESERVA },
  ],
  ausentes: [],
  semBase: [],
  avisos: [],
});

describe('troca de base do supervisor', () => {
  it('só oferece bases que ninguém trabalhou no dia', () => {
    expect(basesLivresParaTroca(dia())).toEqual(['NOTA 3', 'NOTA 4']);
  });

  it('não oferece base sem lote', () => {
    expect(basesLivresParaTroca(dia(), ['NOTA 3'])).toEqual(['NOTA 4']);
    const comMarcador = dia();
    comMarcador.atribuicoes[4] = { base: 'NOTA 4', responsavel: SEM_LOTE };
    expect(basesLivresParaTroca(comMarcador)).toEqual(['NOTA 3']);
  });

  it('troca e tira a base nova das opções dos outros; a base antiga não volta a ficar livre', () => {
    const r = trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05');
    expect(r.trocas).toEqual([{ responsavel: 'BRUNO', de: 'NOTA 1', para: 'NOTA 3', hora: '14:05' }]);
    expect(quemEstaNaBase(r, 'NOTA 3')).toBe('BRUNO');
    expect(quemEstaNaBase(r, 'NOTA 1')).toBeNull(); // já trocada, não troca de novo
    expect(basesLivresParaTroca(r)).toEqual(['NOTA 4']);
    // a escala original do dia (e o rodízio) não muda
    expect(r.atribuicoes).toEqual(dia().atribuicoes);
  });

  it('quem já trocou pode trocar de novo a partir da base nova', () => {
    const r = trocarBase(trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05'), 'NOTA 3', 'NOTA 4', '16:00');
    expect(r.trocas!.map((t) => `${t.responsavel}:${t.de}>${t.para}`)).toEqual(['BRUNO:NOTA 1>NOTA 3', 'BRUNO:NOTA 3>NOTA 4']);
    expect(basesLivresParaTroca(r)).toEqual([]);
  });

  it('recusa base já trabalhada no dia, base sem responsável e base inexistente', () => {
    expect(() => trocarBase(dia(), 'NOTA 0', 'NOTA 2', '14:00')).toThrow(/não está livre/);
    expect(() => trocarBase(dia(), 'NOTA 3', 'NOTA 4', '14:00')).toThrow(/ninguém/);
    const r = trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05');
    expect(() => trocarBase(r, 'NOTA 0', 'NOTA 3', '14:10')).toThrow(/não está livre/);
    expect(() => trocarBase(r, 'NOTA 0', 'NOTA 1', '14:10')).toThrow(/não está livre/);
  });

  it('ao refazer a escala, mantém só as trocas que ainda valem', () => {
    const antigo = trocarBase(trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05'), 'NOTA 2', 'NOTA 4', '14:30');
    // NOTA 4 ficou sem lote no novo resultado: a troca da CARLA cai, a do BRUNO fica
    const novo = dia();
    novo.atribuicoes[4] = { base: 'NOTA 4', responsavel: SEM_LOTE };
    const mantido = manterTrocasValidas(novo, antigo.trocas ?? []);
    expect(mantido.trocas).toEqual([{ responsavel: 'BRUNO', de: 'NOTA 1', para: 'NOTA 3', hora: '14:05' }]);
  });

  it('o texto da escala lista as trocas', () => {
    const texto = textoDaEscala(trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05'));
    expect(texto).toContain('Trocas de base:');
    expect(texto).toContain('• BRUNO: NOTA 1 → NOTA 3 (14:05)');
    expect(texto).toContain('Reserva: NOTA 4');
  });

  it('lote que acaba depois de uma troca leva a pessoa para a base livre, sem perder as outras trocas', () => {
    const r = trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05');
    const depois = aplicarLoteComTrocas(r, 'NOTA 3', true, '15:00', ['NOTA 3']);
    expect(quemEstaNaBase(depois, 'NOTA 4')).toBe('BRUNO');
    const semSaida = aplicarLoteComTrocas(depois, 'NOTA 0', true, '16:00', ['NOTA 3', 'NOTA 0']);
    expect(semSaida.trocas).toEqual(depois.trocas);
    expect(semSaida.avisos.join()).toContain('não há base livre para ANA');
  });

  it('quem saiu do cadastro libera a base, sem mexer nos outros', () => {
    const cheia = dia();
    cheia.atribuicoes[3].responsavel = 'DIEGO';
    cheia.atribuicoes[4].responsavel = 'ELISA';
    expect(basesLivresParaTroca(cheia)).toEqual([]);
    const r = liberarForaDoCadastro(cheia, ['ANA', 'BRUNO', 'CARLA']);
    expect(r.atribuicoes).toEqual(dia().atribuicoes);
    expect(basesLivresParaTroca(r)).toEqual(['NOTA 3', 'NOTA 4']);
  });

  it('não libera sozinho com nome corrigido, cadastro vazio, ninguém fora ou quem já trocou hoje', () => {
    const d = dia();
    expect(liberarForaDoCadastro(d, ['ANA', 'BRUNO SILVA', 'CARLA'])).toBe(d);
    expect(liberarForaDoCadastro(d, [])).toBe(d);
    expect(liberarForaDoCadastro(d, ['ANA', 'BRUNO', 'CARLA'])).toBe(d);
    const trocou = trocarBase(d, 'NOTA 1', 'NOTA 3', '14:05');
    expect(liberarForaDoCadastro(trocou, ['ANA', 'CARLA'])).toBe(trocou);
  });

  it('desfaz a última troca e a base volta a ficar livre', () => {
    const r = desfazerUltimaTroca(trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05'));
    expect(quemEstaNaBase(r, 'NOTA 1')).toBe('BRUNO');
    expect(basesLivresParaTroca(r)).toEqual(['NOTA 3', 'NOTA 4']);
  });

  it('última vez na base considera escala e trocas de dias anteriores', () => {
    const historico = [{ data: '2026-12-18', base: 'NOTA 3', responsavel: 'BRUNO' }];
    const ontem = { ...trocarBase(dia(), 'NOTA 1', 'NOTA 3', '14:05'), data: '2026-12-22' };
    expect(ultimaVezNaBase(historico, {}, 'BRUNO', 'NOTA 3', '2026-12-23')).toBe('2026-12-18');
    expect(ultimaVezNaBase(historico, { '2026-12-22': ontem }, 'BRUNO', 'NOTA 3', '2026-12-23')).toBe('2026-12-22');
    expect(ultimaVezNaBase(historico, {}, 'BRUNO', 'NOTA 4', '2026-12-23')).toBeNull();
  });
});
