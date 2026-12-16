import { describe, it, expect } from 'vitest';
import {
  MAX_HISTORY_STEPS,
  createEmptyHistoryState,
  pushHistorySnapshot,
  redoHistory,
  undoHistory,
} from './novoColaboradorHistory';
import {
  createLoginItemsFromCatalog,
  getDefaultNovoColaboradorCatalog,
  NovoColaboradorLoginItem,
} from './novoColaboradorItems';

function makeSampleItems(): NovoColaboradorLoginItem[] {
  const items = createLoginItemsFromCatalog(getDefaultNovoColaboradorCatalog());
  items[0].login = 'carlos.vanguard';
  items[0].password = 'Vang@1';
  items[1].login = 'carlos.argus';
  items[1].password = 'Arg@2';
  items[2].benhubName = 'Carlos Souza';
  items[2].login = 'carlos.souza@benconsig.com';
  items[2].password = 'Ben@3';
  return items;
}

describe('novoColaboradorHistory', () => {
  it('desfaz e refaz múltiplos passos preservando posição e credenciais dos cards', () => {
    const initial = makeSampleItems();
    let history = createEmptyHistoryState();

    // Passo 1: remove Argus (índice 1)
    const afterRemove = initial.filter((i) => i.id !== 'argus');
    history = pushHistorySnapshot(history, initial, 'Sistema "Argus" removido');

    // Passo 2: move BenHub para o índice 0
    const afterReorder = [afterRemove[1], afterRemove[0], afterRemove[2]];
    history = pushHistorySnapshot(history, afterRemove, 'Ordem dos sistemas alterada');

    // Desfaz Passo 2
    const undo1 = undoHistory(history, afterReorder);
    expect(undo1).not.toBeNull();
    expect(undo1!.label).toBe('Ordem dos sistemas alterada');
    expect(undo1!.items.map((i) => i.id)).toEqual(['vanguard', 'benhub', 'bencot']);

    // Desfaz Passo 1 -> Argus volta na posição 1 com credenciais intactas
    const undo2 = undoHistory(undo1!.state, undo1!.items);
    expect(undo2).not.toBeNull();
    expect(undo2!.label).toBe('Sistema "Argus" removido');
    expect(undo2!.items.map((i) => i.id)).toEqual(['vanguard', 'argus', 'benhub', 'bencot']);
    expect(undo2!.items[1].login).toBe('carlos.argus');
    expect(undo2!.items[1].password).toBe('Arg@2');

    // Nada mais para desfazer
    expect(undoHistory(undo2!.state, undo2!.items)).toBeNull();

    // Refaz Passo 1
    const redo1 = redoHistory(undo2!.state, undo2!.items);
    expect(redo1).not.toBeNull();
    expect(redo1!.items.map((i) => i.id)).toEqual(['vanguard', 'benhub', 'bencot']);

    // Refaz Passo 2
    const redo2 = redoHistory(redo1!.state, redo1!.items);
    expect(redo2).not.toBeNull();
    expect(redo2!.items.map((i) => i.id)).toEqual(['benhub', 'vanguard', 'bencot']);
    expect(redoHistory(redo2!.state, redo2!.items)).toBeNull();
  });

  it('limpa a pilha future quando uma nova ação estrutural ocorre após Undo', () => {
    const initial = makeSampleItems();
    let history = createEmptyHistoryState();

    const step1 = initial.slice(0, 3);
    history = pushHistorySnapshot(history, initial, 'Removeu Bencot');

    const undone = undoHistory(history, step1)!;
    expect(undone.state.future).toHaveLength(1);

    const branchStep = initial.slice(0, 2);
    const branched = pushHistorySnapshot(undone.state, undone.items, 'Removeu BenHub e Bencot');
    expect(branched.future).toHaveLength(0);
    expect(redoHistory(branched, branchStep)).toBeNull();
  });

  it('respeita o limite máximo de 30 passos e isola objetos por clone', () => {
    const base = makeSampleItems();
    let history = createEmptyHistoryState();

    for (let i = 1; i <= 35; i += 1) {
      const snapshot = base.map((item) => ({ ...item, login: `step-${i}` }));
      history = pushHistorySnapshot(history, snapshot, `Ação ${i}`);
    }

    expect(history.past).toHaveLength(MAX_HISTORY_STEPS);
    expect(history.past[0].label).toBe('Ação 6');
    expect(history.past[MAX_HISTORY_STEPS - 1].label).toBe('Ação 35');

    // Mutação externa nos itens retornados não afeta o histórico
    const undone = undoHistory(history, base)!;
    undone.items[0].login = 'MUTADO';
    const undoneAgain = undoHistory(history, base)!;
    expect(undoneAgain.items[0].login).toBe('step-35');
  });
});
