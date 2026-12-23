import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from './clipboard';

const originalNavigator = globalThis.navigator;
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

function restoreGlobals() {
  Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
}

describe('copyTextToClipboard', () => {
  afterEach(() => {
    restoreGlobals();
    vi.restoreAllMocks();
  });

  it('usa navigator.clipboard.writeText quando em contexto seguro', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { isSecureContext: true },
      configurable: true,
    });

    const ok = await copyTextToClipboard('relatorio-ok');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('relatorio-ok');
  });

  it('cai para fallback execCommand em HTTP/LAN (isSecureContext = false)', async () => {
    const writeText = vi.fn();
    const removed: unknown[] = [];
    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    const execCommand = vi.fn().mockReturnValue(true);

    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { isSecureContext: false },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn().mockReturnValue(textarea),
        body: {
          appendChild: vi.fn(),
          removeChild: vi.fn((el) => removed.push(el)),
        },
        execCommand,
      },
      configurable: true,
    });

    const ok = await copyTextToClipboard('texto-lan');
    expect(ok).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(textarea.value).toBe('texto-lan');
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(removed).toContain(textarea);
  });

  it('cai para fallback quando navigator.clipboard.writeText falha', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };

    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { isSecureContext: true },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn().mockReturnValue(textarea),
        body: { appendChild: vi.fn(), removeChild: vi.fn() },
        execCommand: vi.fn().mockReturnValue(true),
      },
      configurable: true,
    });

    const ok = await copyTextToClipboard('fallback-ok');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('retorna false sem lançar erro quando nenhuma API está disponível', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true });

    const ok = await copyTextToClipboard('sem-api');
    expect(ok).toBe(false);
  });
});
