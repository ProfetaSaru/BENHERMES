import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Senhas guardadas com AES-256-GCM. A chave vem de SENHAS_CHAVE (32 bytes em base64 ou 64 caracteres hex),
 * definida no .env do servidor, fora do repositório. Sem chave válida o gerador fica desligado: não há
 * chave padrão. Para criar uma: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */

const lerChave = (valor: string | undefined): Buffer | null => {
  const v = (valor ?? '').trim();
  if (!v) return null;
  const chave = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64');
  return chave.length === 32 ? chave : null;
};

export interface Cofre {
  cifrar(texto: string): string;
  decifrar(guardado: string): string;
}

export const criarCofre = (valorDaChave = process.env.SENHAS_CHAVE): Cofre | null => {
  const chave = lerChave(valorDaChave);
  if (!chave) return null;
  return {
    cifrar(texto) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', chave, iv);
      const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
      return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), dados.toString('base64')].join(':');
    },
    decifrar(guardado) {
      const [versao, iv, tag, dados] = guardado.split(':');
      if (versao !== 'v1' || !iv || !tag || dados === undefined) throw new Error('Senha guardada em formato desconhecido.');
      const d = createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(dados, 'base64')), d.final()]).toString('utf8');
    },
  };
};
