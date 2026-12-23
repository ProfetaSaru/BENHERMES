import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary } from './ErrorBoundary';

describe('ErrorBoundary', () => {
  it('renderiza normalmente os filhos quando não há erro', () => {
    const html = renderToStaticMarkup(
      <ErrorBoundary moduleName="Relatórios">
        <div>Conteúdo saudável</div>
      </ErrorBoundary>
    );
    expect(html).toContain('Conteúdo saudável');
    expect(html).not.toContain('Ocorreu um erro inesperado');
  });

  it('gera estado de erro formatado a partir de exceções', () => {
    const next = ErrorBoundary.getDerivedStateFromError(new TypeError('Falha ao ler propriedade'));
    expect(next.hasError).toBe(true);
    expect(next.errorMessage).toContain('TypeError: Falha ao ler propriedade');
  });

  it('exibe tela de recuperação amigável com botão de recarregar para erro de chunk', () => {
    const instance = new ErrorBoundary({
      moduleName: 'Gestão',
      onGoHome: () => {},
      children: null,
    });
    instance.state = ErrorBoundary.getDerivedStateFromError(
      new Error('Failed to fetch dynamically imported module: /assets/GestaoHub.js')
    );

    const html = renderToStaticMarkup(instance.render() as React.ReactElement);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Gestão');
    expect(html).toContain('Recarregar página');
    expect(html).toContain('Tentar novamente');
    expect(html).toContain('Voltar ao Início');
  });
});
