import { afterEach, describe, expect, it, vi } from 'vitest';
import { PARTICULAS, SIMBOLOS, gerarSenha, loginSugerido, outraSenha, partesDoNome, tresSenhas } from './regra.ts';

const FORMATO = /^([A-Za-z]+)([!@#$%&*?])(\d+)$/;
const VEZES = 400;

/** As letras de `parte` aparecem, na ordem, em `palavra` (sem diferenciar maiúsculas) */
const emOrdem = (parte: string, palavra: string) => {
  let k = 0;
  for (const c of palavra.toUpperCase()) if (c === parte[k]?.toUpperCase()) k++;
  return k === parte.length;
};

const desmontar = (senha: string, primeiro: string) => {
  const m = senha.match(FORMATO);
  expect(m, senha).not.toBeNull();
  const [, letras, simbolo, numero] = m!;
  expect(letras.slice(0, primeiro.length).toUpperCase()).toBe(primeiro.toUpperCase());
  return { letrasSobrenome: letras.slice(primeiro.length), simbolo, numero: Number(numero) };
};

afterEach(() => vi.restoreAllMocks());

describe('partes do nome', () => {
  it('remove acentos, cedilha e o que não é letra; ignora partículas e palavras curtas', () => {
    expect(partesDoNome('  Maria de Fátima  da Conceição ')).toEqual({ primeiro: 'MARIA', sobrenomes: ['FATIMA', 'CONCEICAO'] });
    expect(partesDoNome("Ana D'Ávila e Souza")).toEqual({ primeiro: 'ANA', sobrenomes: ['DAVILA', 'SOUZA'] });
    expect(partesDoNome('João X Do Dos Das Di Du Pereira')).toEqual({ primeiro: 'JOAO', sobrenomes: ['PEREIRA'] });
    expect(PARTICULAS).toEqual(['DA', 'DE', 'DO', 'DAS', 'DOS', 'E', 'DI', 'DU']);
  });

  it('nomes sem sobrenome válido', () => {
    expect(partesDoNome('Digital 1')).toEqual({ primeiro: 'DIGITAL', sobrenomes: [] });
    expect(partesDoNome('T.I')).toEqual({ primeiro: 'TI', sobrenomes: [] });
  });

  it('nome sem nenhuma letra é recusado', () => {
    expect(() => gerarSenha('123 !!')).toThrow();
  });
});

describe('uma senha', () => {
  it('formato, um único símbolo, número de 1000 a 999999 e 3 a 5 letras do sobrenome na ordem', () => {
    const vistos = new Set<number>();
    for (let i = 0; i < VEZES; i++) {
      const s = gerarSenha('Ariel Souza da Conceição');
      const { letrasSobrenome, simbolo, numero } = desmontar(s, 'ARIEL');
      expect([...s].filter((c) => SIMBOLOS.includes(c))).toHaveLength(1);
      expect(simbolo.length).toBe(1);
      expect(numero).toBeGreaterThanOrEqual(1000);
      expect(numero).toBeLessThanOrEqual(999999);
      expect(letrasSobrenome.length).toBeGreaterThanOrEqual(3);
      expect(letrasSobrenome.length).toBeLessThanOrEqual(5);
      expect(emOrdem(letrasSobrenome, 'SOUZA') || emOrdem(letrasSobrenome, 'CONCEICAO')).toBe(true);
      expect(s).not.toMatch(/[^\x21-\x7e]/); // sem acento nem espaço
      vistos.add(letrasSobrenome.length);
    }
    expect([...vistos].sort()).toEqual([3, 4, 5]);
  });

  it('a partícula nunca é sorteada como sobrenome', () => {
    for (let i = 0; i < VEZES; i++) {
      const { letrasSobrenome } = desmontar(gerarSenha('Lia da Silva'), 'LIA');
      expect(emOrdem(letrasSobrenome, 'SILVA'), letrasSobrenome).toBe(true);
    }
  });

  it('maiúsculas e minúsculas sorteadas letra por letra (os dois casos aparecem)', () => {
    const letras = Array.from({ length: VEZES }, () => gerarSenha('Ariel Souza').match(FORMATO)![1]).join('');
    expect(letras).toMatch(/[a-z]/);
    expect(letras).toMatch(/[A-Z]/);
  });

  it('sobrenome com menos de 3 letras: usa todas', () => {
    for (let i = 0; i < 50; i++) {
      const { letrasSobrenome } = desmontar(gerarSenha('Bia Xu'), 'BIA');
      expect(letrasSobrenome.toUpperCase()).toBe('XU');
    }
  });

  it('sem sobrenome válido: só NOME + SÍMBOLO + NÚMERO', () => {
    for (const [nome, primeiro] of [['Digital 1', 'DIGITAL'], ['T.I', 'TI']]) {
      const s = gerarSenha(nome);
      expect(s).toMatch(/^[A-Za-z]+[!@#$%&*?]\d{4,6}$/);
      expect(s.match(FORMATO)![1].toUpperCase()).toBe(primeiro);
    }
  });

  it('não usa Math.random', () => {
    const espiao = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random não pode ser usado');
    });
    gerarSenha('Ariel Souza da Conceição');
    expect(espiao).not.toHaveBeenCalled();
  });
});

describe('três senhas por pessoa', () => {
  it('as três são sempre diferentes, mesmo quando o sorteio repete', () => {
    for (let i = 0; i < VEZES; i++) {
      const t = tresSenhas('Ariel Souza da Conceição');
      expect(new Set([t.vanguard, t.bencot, t.benhub]).size).toBe(3);
    }
    // sorteio que repete as duas primeiras vezes
    const fila = ['A@1000', 'A@1000', 'A@1000', 'B@1000', 'C@1000'];
    const t = tresSenhas('Ariel', () => fila.shift()!);
    expect(t).toEqual({ vanguard: 'A@1000', bencot: 'B@1000', benhub: 'C@1000' });
  });

  it('gerar outra para um sistema não repete nenhuma das três atuais', () => {
    const atuais = { vanguard: 'A@1000', bencot: 'B@1000', benhub: 'C@1000' };
    const fila = ['B@1000', 'A@1000', 'D@1000'];
    expect(outraSenha('Ariel', atuais, () => fila.shift()!)).toBe('D@1000');
  });
});

describe('login sugerido do Vanguard', () => {
  it('PRIMEIRONOME.SOBRENOME@CODIGO em maiúsculas, sem acento, último sobrenome válido', () => {
    expect(loginSugerido('João da Conceição Pereira', '37006')).toBe('JOAO.PEREIRA@37006');
    expect(loginSugerido('Lia Souza da', '9512')).toBe('LIA.SOUZA@9512');
    expect(loginSugerido('T.I', '28751')).toBe('TI@28751');
  });
});
