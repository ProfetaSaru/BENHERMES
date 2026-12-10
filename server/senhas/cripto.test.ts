import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { criarCofre } from './cripto.ts';

const CHAVE = randomBytes(32).toString('base64');

describe('cofre das senhas', () => {
  it('cifra e decifra; o texto guardado não contém a senha e muda a cada vez', () => {
    const cofre = criarCofre(CHAVE)!;
    const a = cofre.cifrar('aRIelOio@33857');
    const b = cofre.cifrar('aRIelOio@33857');
    expect(a).not.toContain('aRIelOio');
    expect(a).not.toBe(b);
    expect(cofre.decifrar(a)).toBe('aRIelOio@33857');
  });

  it('sem chave, ou chave de tamanho errado, fica desligado', () => {
    expect(criarCofre(undefined)).toBeNull();
    expect(criarCofre('')).toBeNull();
    expect(criarCofre(randomBytes(16).toString('base64'))).toBeNull();
    expect(criarCofre(randomBytes(32).toString('hex'))).not.toBeNull();
  });

  it('chave errada ou dado alterado não decifra', () => {
    const guardado = criarCofre(CHAVE)!.cifrar('x@1000');
    expect(() => criarCofre(randomBytes(32).toString('base64'))!.decifrar(guardado)).toThrow();
    const partes = guardado.split(':');
    partes[3] = Buffer.from('outra').toString('base64');
    expect(() => criarCofre(CHAVE)!.decifrar(partes.join(':'))).toThrow();
  });
});
