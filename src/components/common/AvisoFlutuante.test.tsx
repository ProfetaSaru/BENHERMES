import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AvisoFlutuante, avisoFlutuanteNaTela } from './AvisoFlutuante';

describe('aviso flutuante do app', () => {
  it('aparece com a mensagem e o tipo, e some sem mensagem', () => {
    const html = renderToStaticMarkup(<AvisoFlutuante notification={{ message: 'Escala copiada!', type: 'success' }} />);
    expect(html).toContain('aviso-flutuante');
    expect(html).toContain('Escala copiada!');
    expect(html).toContain('form-message success');
    expect(html).not.toContain('form-message-close');
    expect(renderToStaticMarkup(<AvisoFlutuante notification={{ message: '', type: '' }} />)).toBe('');
  });

  it('vale para todas as telas, inclusive a Central de Relatorios', () => {
    for (const tela of ['escala', 'relatorio-ura', 'ranking', 'configuracoes', 'arquivos', 'anotacoes', 'historico', 'usuarios', 'relatorios']) {
      expect(avisoFlutuanteNaTela(tela), tela).toBe(true);
    }
  });

  it('mostra botao de fechar quando onClose e informado e usa role alert para erro', () => {
    const html = renderToStaticMarkup(
      <AvisoFlutuante notification={{ message: 'Falhou', type: 'error' }} onClose={() => {}} />
    );
    expect(html).toContain('form-message-close');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="assertive"');
  });
});
