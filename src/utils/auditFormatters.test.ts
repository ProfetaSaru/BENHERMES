import { describe, it, expect } from 'vitest';
import {
  buildAuditQueryParams,
  formatAuditActorDisplay,
  formatAuditDateTime,
  formatAuditDuration,
  formatMetadataPreview,
  getPresetDateRange,
  localDateInputToIsoBounds,
  parseContentDispositionFilename,
} from './auditFormatters';

describe('buildAuditQueryParams', () => {
  it('omits empty and undefined values while trimming strings', () => {
    const params = buildAuditQueryParams({
      page: 2,
      pageSize: 50,
      search: '  login falho  ',
      module: 'auth',
      action: '   ',
      outcome: 'denied',
      actor: ' user-123 ',
      method: ' post ',
      ip: ' 192.168.0.10 ',
      from: '2026-12-01T00:00:00.000Z',
      to: '',
    });

    expect(params.get('page')).toBe('2');
    expect(params.get('pageSize')).toBe('50');
    expect(params.get('search')).toBe('login falho');
    expect(params.get('module')).toBe('auth');
    expect(params.has('action')).toBe(false);
    expect(params.get('outcome')).toBe('denied');
    expect(params.get('actor')).toBe('user-123');
    expect(params.get('method')).toBe('POST');
    expect(params.get('ip')).toBe('192.168.0.10');
    expect(params.get('from')).toBe('2026-12-01T00:00:00.000Z');
    expect(params.has('to')).toBe(false);
  });

  it('supports extra format and limit options and ignores invalid numbers', () => {
    const params = buildAuditQueryParams(
      {
        page: 0,
        pageSize: -10,
        module: '',
        outcome: '',
        search: 'relatorio',
      },
      { format: 'xlsx', limit: 10000 }
    );

    expect(params.has('page')).toBe(false);
    expect(params.has('pageSize')).toBe(false);
    expect(params.has('module')).toBe(false);
    expect(params.has('outcome')).toBe(false);
    expect(params.get('search')).toBe('relatorio');
    expect(params.get('format')).toBe('xlsx');
    expect(params.get('limit')).toBe('10000');
  });

  it('returns empty query params when all filters are omitted', () => {
    const params = buildAuditQueryParams({});
    expect(params.toString()).toBe('');
  });
});

describe('localDateInputToIsoBounds', () => {
  it('converts local YYYY-MM-DD dates into exact start and end ISO UTC bounds', () => {
    const bounds = localDateInputToIsoBounds('2026-04-10', '2026-04-15');

    const expectedFrom = new Date(2026, 3, 10, 0, 0, 0, 0).toISOString();
    const expectedTo = new Date(2026, 3, 15, 23, 59, 59, 999).toISOString();

    expect(bounds.from).toBe(expectedFrom);
    expect(bounds.to).toBe(expectedTo);
  });

  it('handles single-sided bounds and ignores invalid calendar dates', () => {
    const onlyFrom = localDateInputToIsoBounds('2026-01-01', undefined);
    expect(onlyFrom.from).toBe(new Date(2026, 0, 1, 0, 0, 0, 0).toISOString());
    expect(onlyFrom.to).toBeUndefined();

    const invalid = localDateInputToIsoBounds('2026-02-31', 'not-a-date');
    expect(invalid).toEqual({});
  });
});

describe('getPresetDateRange', () => {
  it('computes today, 7d, 30d and all presets in local timezone', () => {
    const ref = new Date(2026, 2, 5, 14, 30, 0); // 05/03/2026 local

    expect(getPresetDateRange('today', ref)).toEqual({
      fromDate: '2026-03-05',
      toDate: '2026-03-05',
    });

    // 7 dias inclusivos (27/02/2026 .. 05/03/2026 em ano não bissexto)
    expect(getPresetDateRange('7d', ref)).toEqual({
      fromDate: '2026-02-27',
      toDate: '2026-03-05',
    });

    // 30 dias inclusivos (04/02/2026 .. 05/03/2026)
    expect(getPresetDateRange('30d', ref)).toEqual({
      fromDate: '2026-02-04',
      toDate: '2026-03-05',
    });

    expect(getPresetDateRange('all', ref)).toEqual({
      fromDate: '',
      toDate: '',
    });
  });

  it('handles year rollover correctly', () => {
    const ref = new Date(2026, 0, 3, 9, 0, 0); // 03/01/2026 local
    expect(getPresetDateRange('7d', ref)).toEqual({
      fromDate: '2025-12-28',
      toDate: '2026-01-03',
    });
  });
});

describe('formatAuditDateTime', () => {
  it('formats a valid ISO timestamp into pt-BR local date and time', () => {
    const localDate = new Date(2026, 11, 22, 9, 5, 7);
    const formatted = formatAuditDateTime(localDate.toISOString());

    expect(formatted).toEqual({
      date: '22/12/2026',
      time: '09:05:07',
      full: '22/12/2026 09:05:07',
    });
  });

  it('returns safe fallback for invalid or empty timestamps', () => {
    expect(formatAuditDateTime('')).toEqual({ date: '—', time: '—', full: '—' });
    expect(formatAuditDateTime('invalid-date')).toEqual({
      date: '—',
      time: '—',
      full: '—',
    });
  });
});

describe('formatAuditDuration', () => {
  it('formats milliseconds, seconds with pt-BR comma, and minutes', () => {
    expect(formatAuditDuration(0)).toBe('0 ms');
    expect(formatAuditDuration(12)).toBe('12 ms');
    expect(formatAuditDuration(999)).toBe('999 ms');
    expect(formatAuditDuration(1400)).toBe('1,4 s');
    expect(formatAuditDuration(2560)).toBe('2,6 s');
    expect(formatAuditDuration(60_000)).toBe('1m');
    expect(formatAuditDuration(65_000)).toBe('1m 5s');
  });

  it('falls back safely on negative or non-finite values', () => {
    expect(formatAuditDuration(-5)).toBe('0 ms');
    expect(formatAuditDuration(Number.NaN)).toBe('0 ms');
    expect(formatAuditDuration(Number.POSITIVE_INFINITY)).toBe('0 ms');
  });
});

describe('formatAuditActorDisplay', () => {
  it('formats authenticated users with display name and @username', () => {
    expect(
      formatAuditActorDisplay({
        actorDisplayName: 'Maria Silva',
        actorUsername: 'maria.silva',
        actorRole: 'admin',
      })
    ).toEqual({ primary: 'Maria Silva', secondary: '@maria.silva' });
  });

  it('formats system actors with display name or default label', () => {
    expect(
      formatAuditActorDisplay({
        actorDisplayName: 'Integração BenCalls',
        actorUsername: null,
        actorRole: 'system',
      })
    ).toEqual({ primary: 'Integração BenCalls', secondary: null });

    expect(
      formatAuditActorDisplay({
        actorDisplayName: null,
        actorUsername: null,
        actorRole: 'system',
      })
    ).toEqual({ primary: 'Sistema', secondary: null });
  });

  it('formats anonymous and username-only actors', () => {
    expect(
      formatAuditActorDisplay({
        actorDisplayName: null,
        actorUsername: 'tentativa.login',
        actorRole: 'anonymous',
      })
    ).toEqual({ primary: '@tentativa.login', secondary: null });

    expect(
      formatAuditActorDisplay({
        actorDisplayName: null,
        actorUsername: null,
        actorRole: 'anonymous',
      })
    ).toEqual({ primary: 'Anônimo', secondary: null });

    expect(
      formatAuditActorDisplay({
        actorDisplayName: null,
        actorUsername: null,
        actorRole: null,
      })
    ).toEqual({ primary: 'Anônimo', secondary: null });
  });
});

describe('parseContentDispositionFilename', () => {
  it('parses UTF-8 RFC 5987 filename* with priority over ASCII filename', () => {
    const header =
      "attachment; filename=\"auditoria.csv\"; filename*=UTF-8''relat%C3%B3rio-auditoria-2026.csv";
    expect(parseContentDispositionFilename(header, 'fallback.csv')).toBe(
      'relatório-auditoria-2026.csv'
    );
  });

  it('parses quoted and unquoted ASCII filenames', () => {
    expect(
      parseContentDispositionFilename(
        'attachment; filename="auditoria-benhermes-20261222.xlsx"',
        'fallback.xlsx'
      )
    ).toBe('auditoria-benhermes-20261222.xlsx');

    expect(
      parseContentDispositionFilename(
        'attachment; filename=auditoria.json',
        'fallback.json'
      )
    ).toBe('auditoria.json');
  });

  it('sanitizes directory traversal and falls back cleanly on missing or invalid headers', () => {
    expect(parseContentDispositionFilename(null, 'padrao.csv')).toBe('padrao.csv');
    expect(parseContentDispositionFilename('', 'padrao.csv')).toBe('padrao.csv');
    expect(
      parseContentDispositionFilename(
        'attachment; filename="../../segredo.csv"',
        'padrao.csv'
      )
    ).toBe('segredo.csv');
    expect(
      parseContentDispositionFilename(
        "attachment; filename*=UTF-8''%E0%A4%A; filename=\"valido.csv\"",
        'padrao.csv'
      )
    ).toBe('valido.csv');
  });
});

describe('formatMetadataPreview', () => {
  it('pretty-prints valid metadata objects', () => {
    const result = formatMetadataPreview({
      module: 'users',
      changedFields: ['role', 'active'],
      count: 2,
    });
    expect(result).toBe(
      JSON.stringify(
        { module: 'users', changedFields: ['role', 'active'], count: 2 },
        null,
        2
      )
    );
  });

  it('handles empty, shared, circular, and bigint values safely without throwing', () => {
    expect(formatMetadataPreview({})).toBe('{}');

    const shared = { id: 7 };
    const sharedOutput = formatMetadataPreview({ a: shared, b: shared });
    expect(sharedOutput).not.toContain('[Circular]');
    expect(sharedOutput).toContain('"id": 7');

    const circular: Record<string, unknown> = { ok: true, big: BigInt(42) };
    circular.self = circular;

    const output = formatMetadataPreview(circular);
    expect(output).toContain('"ok": true');
    expect(output).toContain('"big": "42"');
    expect(output).toContain('"self": "[Circular]"');
  });
});
