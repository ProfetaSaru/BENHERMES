import { afterEach, describe, expect, it, vi } from 'vitest';
import { campoGeraSenha, gerarSenhaParaCampo, sortearNoNavegador } from './gerarNoNavegador';

afterEach(() => vi.restoreAllMocks());

describe('senha gerada no navegador (modelo Novo Colaborador)', () => {
  it('sorteio criptográfico dentro da faixa, cobrindo todos os valores', () => {
    const vistos = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const n = sortearNoNavegador(3, 6);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThan(6);
      vistos.add(n);
    }
    expect([...vistos].sort()).toEqual([3, 4, 5]);
    const grande = sortearNoNavegador(1000, 1000000);
    expect(grande).toBeGreaterThanOrEqual(1000);
    expect(grande).toBeLessThanOrEqual(999999);
  });

  it('segue a regra e não usa Math.random', () => {
    const espiao = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random não pode ser usado');
    });
    for (let i = 0; i < 200; i++) {
      const s = gerarSenhaParaCampo('Ariel Souza da Conceição', []);
      const m = s.match(/^(ariel)([A-Za-z]{3,5})([!@#$%&*?])(\d+)$/i);
      expect(m, s).not.toBeNull();
      expect(Number(m![4])).toBeGreaterThanOrEqual(1000);
      expect(Number(m![4])).toBeLessThanOrEqual(999999);
    }
    expect(espiao).not.toHaveBeenCalled();
  });

  it('nunca repete a senha dos outros campos', () => {
    const outras = Array.from({ length: 50 }, () => gerarSenhaParaCampo('Bia Xu', []));
    for (let i = 0; i < 200; i++) expect(outras).not.toContain(gerarSenhaParaCampo('Bia Xu', outras));
  });

  it('nome sem letras é recusado com mensagem', () => {
    expect(() => gerarSenhaParaCampo('   ', [])).toThrow('Preencha o Nome Completo');
  });
});

describe('quais campos ganham o botão Gerar', () => {
  it('as senhas do Vanguard, BenHub e BenCot; a da Argus não', () => {
    expect(['senha_vanguard', 'senha_benhub', 'senha_bencot'].every((id) => campoGeraSenha({ id, type: 'password' }))).toBe(true);
    expect(campoGeraSenha({ id: 'senha_argus', type: 'password' })).toBe(false);
    expect(campoGeraSenha({ id: 'login_vanguard', type: 'text' })).toBe(false);
  });
});
