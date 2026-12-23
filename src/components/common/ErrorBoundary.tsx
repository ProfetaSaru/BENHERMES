import React from 'react';

export interface ErrorBoundaryProps {
  moduleName?: string;
  onGoHome?: () => void;
  resetKey?: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function isChunkError(message: string): boolean {
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    message
  );
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'Erro desconhecido');
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary${this.props.moduleName ? `:${this.props.moduleName}` : ''}]`, error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.reset();
    }
  }

  reset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  goHome = () => {
    this.reset();
    this.props.onGoHome?.();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    const { moduleName, onGoHome } = this.props;
    const { errorMessage } = this.state;
    const chunk = isChunkError(errorMessage);

    return (
      <div
        role="alert"
        style={{
          maxWidth: 560,
          margin: '48px auto',
          padding: 24,
          background: 'var(--paper)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius-lg)',
          color: 'var(--ink)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        {moduleName && (
          <span
            style={{
              alignSelf: 'flex-start',
              padding: '2px 10px',
              borderRadius: 999,
              background: 'var(--red-soft)',
              color: 'var(--red)',
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            {moduleName}
          </span>
        )}
        <h2 style={{ margin: 0, fontSize: 18 }}>Ocorreu um erro inesperado ao exibir este módulo</h2>
        <p style={{ margin: 0, color: 'var(--muted)', fontSize: 14 }}>
          {chunk
            ? 'Não foi possível carregar parte do aplicativo. Isso costuma acontecer após uma atualização ou queda de conexão.'
            : 'Seus dados salvos não foram afetados. Tente novamente ou volte ao início.'}
        </p>
        {errorMessage && (
          <details style={{ color: 'var(--muted)', fontSize: 12 }}>
            <summary style={{ cursor: 'pointer' }}>Detalhes técnicos</summary>
            <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '8px 0 0' }}>{errorMessage}</pre>
          </details>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {chunk && (
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Recarregar página
            </button>
          )}
          <button type="button" className={chunk ? 'btn btn-secondary' : 'btn btn-primary'} onClick={this.reset}>
            Tentar novamente
          </button>
          {onGoHome && (
            <button type="button" className="btn btn-secondary" onClick={this.goHome}>
              Voltar ao Início
            </button>
          )}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
