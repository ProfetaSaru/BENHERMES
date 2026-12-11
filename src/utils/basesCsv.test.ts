import { describe, it, expect } from 'vitest';
import {
  BASE_DIGITAL_HEADER,
  DEFAULT_BASE_NAME,
  MAX_RECENT_BASE_NAMES,
} from '../types/bases';
import {
  autoDetectBaseColumns,
  buildBaseCsvFilename,
  consolidateSourceFiles,
  decodeCsvBuffer,
  detectCsvDelimiter,
  escapeBaseCsvCell,
  extractRowsFromSourceFile,
  findCsvHeaderRowIndex,
  formatBaseDatePart,
  formatBaseTimePart,
  formatBaseTimestampSuffix,
  isMappingComplete,
  normalizeTimestampSuffix,
  parseCsvBuffer,
  parseCsvSourceFile,
  parseRawCsvText,
  pushRecentBaseName,
  reparseCsvWithDelimiter,
  sanitizeBaseName,
} from './basesCsv';

function encodeWindows1252(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0xff) {
      bytes[i] = code;
    } else {
      throw new Error(`Unsupported char in test Windows-1252 encoder: ${text[i]}`);
    }
  }
  return bytes;
}

describe('basesCsv — byte-exact BASE-DIGITAL.csv generation', () => {
  it('generates exact 70-byte empty BASE-DIGITAL.csv without UTF-8 BOM and with CRLF', () => {
    const result = consolidateSourceFiles([]);

    expect(result.rows).toEqual([]);
    expect(result.sourceFileNames).toEqual([]);
    expect(result.csvText).toBe(`${BASE_DIGITAL_HEADER}\r\n`);
    expect(result.csvBytes.byteLength).toBe(70);

    // Must start with 'C' (0x43), NEVER UTF-8 BOM (0xEF 0xBB 0xBF)
    expect(result.csvBytes[0]).toBe(0x43);
    expect(result.csvBytes[1]).toBe(0x50); // 'P'
    expect(result.csvBytes[2]).toBe(0x46); // 'F'
    expect(result.csvBytes[68]).toBe(0x0d); // '\r'
    expect(result.csvBytes[69]).toBe(0x0a); // '\n'
  });

  it('generates populated CSV with exact header, CRLF line endings, 5 empty telephone columns, and trailing CRLF', () => {
    const source = parseCsvBuffer(
      new TextEncoder().encode(
        'CPF;BENEFICIO;NOME\n16392065822;1497351542;ELZA MONTE PORFIRIO\n39698874453;1539448565;CARLOS JOSE DO NASCIMENTO\n'
      ),
      'lote1.csv'
    );

    const result = consolidateSourceFiles([source]);

    expect(result.rows).toHaveLength(2);
    expect(result.csvBytes[0]).toBe(0x43);
    expect(result.csvText).toBe(
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n' +
        '16392065822;1497351542;ELZA MONTE PORFIRIO;;;;;\r\n' +
        '39698874453;1539448565;CARLOS JOSE DO NASCIMENTO;;;;;\r\n'
    );

    const lines = result.csvText.split('\r\n');
    // Last element after trailing \r\n is ''
    expect(lines).toEqual([
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5',
      '16392065822;1497351542;ELZA MONTE PORFIRIO;;;;;',
      '39698874453;1539448565;CARLOS JOSE DO NASCIMENTO;;;;;',
      '',
    ]);
  });
});

describe('basesCsv — zero data modification & RFC 4180 escaping', () => {
  it('preserves leading zeros, punctuation, short raw CPFs, long NBs, mixed case, accents, spaces, and duplicates without mutation', () => {
    const rawCsv = [
      'CPF;BENEFICIO;NOME',
      '00123456789;0098765432;João da Conceição',
      '123.456.789-01;123456789012345;Maria José   Silva ',
      '1234567890;0001;ana paula',
      '00123456789;0098765432;João da Conceição',
    ].join('\r\n');

    const source = parseCsvBuffer(new TextEncoder().encode(rawCsv), 'raw.csv');
    const result = consolidateSourceFiles([source]);

    expect(result.rows).toEqual([
      {
        cpf: '00123456789',
        beneficio: '0098765432',
        nome: 'João da Conceição',
        sourceFileName: 'raw.csv',
      },
      {
        cpf: '123.456.789-01',
        beneficio: '123456789012345',
        nome: 'Maria José   Silva ',
        sourceFileName: 'raw.csv',
      },
      {
        cpf: '1234567890',
        beneficio: '0001',
        nome: 'ana paula',
        sourceFileName: 'raw.csv',
      },
      {
        cpf: '00123456789',
        beneficio: '0098765432',
        nome: 'João da Conceição',
        sourceFileName: 'raw.csv',
      },
    ]);

    expect(result.csvText).toBe(
      `${BASE_DIGITAL_HEADER}\r\n` +
        '00123456789;0098765432;João da Conceição;;;;;\r\n' +
        '123.456.789-01;123456789012345;Maria José   Silva ;;;;;\r\n' +
        '1234567890;0001;ana paula;;;;;\r\n' +
        '00123456789;0098765432;João da Conceição;;;;;\r\n'
    );
  });

  it('applies RFC 4180 quote escaping only when cell contains semicolon, double-quote, CR, or LF', () => {
    expect(escapeBaseCsvCell('MARIA')).toBe('MARIA');
    expect(escapeBaseCsvCell('SILVA, MARIA')).toBe('SILVA, MARIA');
    expect(escapeBaseCsvCell('SILVA; MARIA')).toBe('"SILVA; MARIA"');
    expect(escapeBaseCsvCell('JOÃO "ZÉ"')).toBe('"JOÃO ""ZÉ"""');
    expect(escapeBaseCsvCell('LINHA1\nLINHA2')).toBe('"LINHA1\nLINHA2"');
    expect(escapeBaseCsvCell('LINHA1\r\nLINHA2')).toBe('"LINHA1\r\nLINHA2"');

    const commaCsv = 'CPF,BENEFICIO,NOME\n111,222,"SILVA; ""ZÉ"""\n333,444,"LINHA1\nLINHA2"\n';
    const source = parseCsvBuffer(new TextEncoder().encode(commaCsv), 'quotes.csv');
    const consolidated = consolidateSourceFiles([source]);

    expect(consolidated.rows[0].nome).toBe('SILVA; "ZÉ"');
    expect(consolidated.rows[1].nome).toBe('LINHA1\nLINHA2');
    expect(consolidated.csvText).toBe(
      `${BASE_DIGITAL_HEADER}\r\n` +
        '111;222;"SILVA; ""ZÉ""";;;;;\r\n' +
        '333;444;"LINHA1\nLINHA2";;;;;\r\n'
    );
  });
});

describe('basesCsv — encoding, delimiters, RFC 4180 parser & multi-CSV consolidation', () => {
  it('strips UTF-8 BOM on input and falls back to Windows-1252 for Brazilian accents', () => {
    const utf8WithBom = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode('CPF;BENEFICIO;NOME\n123;456;JOSÉ AÇÃO\n'),
    ]);
    expect(decodeCsvBuffer(utf8WithBom)).toBe('CPF;BENEFICIO;NOME\n123;456;JOSÉ AÇÃO\n');

    const win1252Bytes = encodeWindows1252('CPF;BENEFICIO;NOME\r\n00112233445;998877;JOÃO DA CONCEIÇÃO\r\n');
    const decoded = decodeCsvBuffer(win1252Bytes);
    expect(decoded).toContain('JOÃO DA CONCEIÇÃO');

    const parsed = parseCsvBuffer(win1252Bytes, 'win1252.csv');
    expect(parsed.rows[0][2]).toBe('JOÃO DA CONCEIÇÃO');
  });

  it('detects delimiters (; , \\t) ignoring quoted occurrences and respects tie-breaker priority', () => {
    expect(detectCsvDelimiter('CPF;BENEFICIO;NOME\n1;2;"A, B\tC"')).toBe(';');
    expect(detectCsvDelimiter('CPF,BENEFICIO,NOME\n1,2,"A; B\tC"')).toBe(',');
    expect(detectCsvDelimiter('CPF\tBENEFICIO\tNOME\n1\t2\t"A; B, C"')).toBe('\t');
    // Tie-breaker: ';' > ',' > '\t'
    expect(detectCsvDelimiter('A;B,C\tD\n1;2,3\t4')).toBe(';');
    expect(detectCsvDelimiter('A,B\tC\n1,2\t3')).toBe(',');
    expect(detectCsvDelimiter('')).toBe(';');
  });

  it('parses RFC 4180 quoted fields, embedded newlines, CRLF/LF, and skips trailing blank lines', () => {
    const text =
      'CPF,BENEFICIO,NOME\r\n' +
      '111,222,"SILVA, JOÃO"\n' +
      '333,444,"APELIDO ""ZE""\nCOM QUEBRA"\r\n' +
      '\r\n' +
      '   \r\n';

    const { delimiter, rows } = parseRawCsvText(text);
    expect(delimiter).toBe(',');
    expect(rows).toEqual([
      ['CPF', 'BENEFICIO', 'NOME'],
      ['111', '222', 'SILVA, JOÃO'],
      ['333', '444', 'APELIDO "ZE"\nCOM QUEBRA'],
    ]);
  });

  it('consolidates multiple CSV files with mixed delimiters and encodings in exact order', async () => {
    const csvSemicolon = new TextEncoder().encode(
      '\uFEFFCPF;BENEFICIO;NOME\r\n001;1001;MARIA\r\n;;\r\n'
    );
    const csvComma = new TextEncoder().encode(
      'DOC,NB,NOME_COMPLETO\n002,1002,"SOUZA, CARLOS"\n'
    );
    const csvTabWin1252 = encodeWindows1252(
      'NR_CPF\tNUM_BENEFICIO\tTITULAR\r\n003\t1003\tCONCEIÇÃO\r\n'
    );

    const s1 = parseCsvBuffer(csvSemicolon, 'a.csv');
    const s2 = parseCsvBuffer(csvComma, 'b.csv');
    const file3 = new File([csvTabWin1252], 'c.csv', { type: 'text/csv' });
    const s3 = await parseCsvSourceFile(file3);

    expect(s1.delimiter).toBe(';');
    expect(s2.delimiter).toBe(',');
    expect(s3.delimiter).toBe('\t');

    const result = consolidateSourceFiles([s1, s2, s3]);
    expect(result.sourceFileNames).toEqual(['a.csv', 'b.csv', 'c.csv']);
    expect(result.rows).toEqual([
      { cpf: '001', beneficio: '1001', nome: 'MARIA', sourceFileName: 'a.csv' },
      { cpf: '002', beneficio: '1002', nome: 'SOUZA, CARLOS', sourceFileName: 'b.csv' },
      { cpf: '003', beneficio: '1003', nome: 'CONCEIÇÃO', sourceFileName: 'c.csv' },
    ]);
    expect(result.csvBytes[0]).toBe(0x43);
    expect(result.csvText).toBe(
      `${BASE_DIGITAL_HEADER}\r\n` +
        '001;1001;MARIA;;;;;\r\n' +
        '002;1002;SOUZA, CARLOS;;;;;\r\n' +
        '003;1003;CONCEIÇÃO;;;;;\r\n'
    );
  });

  it('skips rows where all 3 extracted fields are empty in extractRowsFromSourceFile', () => {
    const source = parseCsvBuffer(
      new TextEncoder().encode('CPF;EXTRA;BENEFICIO;NOME\n;ignorado;;\n123;ok;456;ANA\n'),
      'skip.csv'
    );

    expect(extractRowsFromSourceFile(source)).toEqual([
      { cpf: '123', beneficio: '456', nome: 'ANA', sourceFileName: 'skip.csv' },
    ]);
  });
});

describe('basesCsv — header offset & column auto-detection', () => {
  it('detects header row offset within the first 10 rows and falls back to 0 when unmatched', () => {
    const rawRows = [
      ['RELATÓRIO DE CONSIGNAÇÃO'],
      ['Gerado em 10/12/2026'],
      [''],
      ['CPF', 'BENEFÍCIO', 'NOME', 'TELEFONE'],
      ['111', '222', 'JOÃO', '9999'],
    ];

    expect(findCsvHeaderRowIndex(rawRows)).toBe(3);
    expect(findCsvHeaderRowIndex([['COL_A', 'COL_B'], ['1', '2']])).toBe(0);

    const parsed = parseCsvBuffer(
      new TextEncoder().encode(
        'RELATÓRIO;;;\n\n;CPF;;NOME;NB\n;001;;PEDRO;900\n'
      ),
      'offset.csv'
    );
    expect(parsed.headerRowIndex).toBe(2);
    expect(parsed.headers).toEqual(['Coluna 1', 'CPF', 'Coluna 3', 'NOME', 'NB']);
    expect(parsed.mapping).toEqual({
      cpf: 'CPF',
      beneficio: 'NB',
      nome: 'NOME',
    });
    expect(parsed.isValidMapping).toBe(true);
  });

  it('prefers exact header matches before partial matches and avoids false positives like NOME_MAE and DESBLOQUEIO_NB', () => {
    const mapping1 = autoDetectBaseColumns([
      'CPF_REPRESENTANTE',
      'DESBLOQUEIO_NB',
      'TIPO_BENEFICIO',
      'NOME_MAE',
      'NOME',
      'BENEFICIO',
      'CPF',
    ]);

    expect(mapping1).toEqual({
      cpf: 'CPF',
      beneficio: 'BENEFICIO',
      nome: 'NOME',
    });

    // When only false positives exist for missing fields, leave them unmapped instead of mis-assigning
    const mapping2 = autoDetectBaseColumns([
      'CPF',
      'DESBLOQUEIO_NB',
      'NOME_MAE',
      'NOME_BANCO',
    ]);
    expect(mapping2).toEqual({
      cpf: 'CPF',
      beneficio: '',
      nome: '',
    });
    expect(isMappingComplete(mapping2)).toBe(false);

    // Accent/case/punctuation insensitive matching and no duplicate header assignment
    const mapping3 = autoDetectBaseColumns(['Núm. Benefício', 'C.P.F.', 'Nome do Cliente']);
    expect(mapping3).toEqual({
      cpf: 'C.P.F.',
      beneficio: 'Núm. Benefício',
      nome: 'Nome do Cliente',
    });
    expect(isMappingComplete(mapping3)).toBe(true);
  });

  it('never assigns the same header to two different fields', () => {
    const mapping = autoDetectBaseColumns(['CPF', 'NOME_BENEFICIARIO']);
    const values = Object.values(mapping).filter(Boolean);
    expect(new Set(values).size).toBe(values.length);
  });

  it('detects semicolon delimiter on Brazilian CSVs like esteira (3).csv with decimal commas in data rows and zero commas in header', () => {
    const csv = [
      'Proposta;ADE;ADE2;Associativa;"Associativa Valor";Data/Hora;"Data Pagamento";"Data Retorno";"Data Cancelamento";Etapa;Status;CPF;Codigo;Nome;Banco;Beneficio',
      '1001;200;300;Sim;150,00;10/12/2026 10:00;10/12/2026;;;Pago;Ativo;01234567890;99;JOÃO DA SILVA;Banco X;6001234567',
      '1002;201;301;Nao;1.250,50;10/12/2026 11:00;10/12/2026;;;Pago;Ativo;98765432100;100;MARIA SOUZA;Banco Y;6007654321',
      '1003;202;302;Sim;320,75;10/12/2026 12:00;"10/12/2026;obs";;;Pago;Ativo;11122233344;101;CARLOS LIMA;Banco Z;6009998887',
      '1004;203;303;Sim;410,20;10/12/2026 13:00;10/12/2026;;;Pago;Ativo;22233344455;102;ANA COSTA;Banco W;6001112223',
      '1005;204;304;Sim;510,90;10/12/2026 14:00;10/12/2026;;;Pago;Ativo;33344455566;103;PEDRO ALVES;Banco V;6004445556',
    ].join('\r\n');

    const parsed = parseCsvBuffer(new TextEncoder().encode(csv), 'esteira (3).csv');

    expect(parsed.delimiter).toBe(';');
    expect(parsed.headers.length).toBe(16);
    expect(parsed.headers[0]).toBe('Proposta');
    expect(parsed.headers[4]).toBe('Associativa Valor');
    expect(parsed.mapping).toEqual({
      cpf: 'CPF',
      beneficio: 'Beneficio',
      nome: 'Nome',
    });
    expect(parsed.isValidMapping).toBe(true);
    expect(extractRowsFromSourceFile(parsed)[0]).toEqual({
      cpf: '01234567890',
      beneficio: '6001234567',
      nome: 'JOÃO DA SILVA',
      sourceFileName: 'esteira (3).csv',
    });
  });

  it('isolates quote tracking per delimiter when comma precedes quote in semicolon-delimited rows', () => {
    const csv = [
      'CPF;BENEFICIO;NOME;OBS',
      '001;100;MARIA;150,00;"valor"',
      '002;200;JOAO;250,00;"outro"',
    ].join('\r\n');

    expect(detectCsvDelimiter(csv)).toBe(';');
    const parsed = parseCsvBuffer(new TextEncoder().encode(csv), 'quotes.csv');
    expect(parsed.delimiter).toBe(';');
    expect(parsed.mapping).toEqual({ cpf: 'CPF', beneficio: 'BENEFICIO', nome: 'NOME' });
  });

  it('rejects metadata false positives like id_cliente, email_cliente, data_concessao_beneficio, and status_cpf', () => {
    const mapping = autoDetectBaseColumns([
      'ID_CLIENTE',
      'EMAIL_CLIENTE',
      'TELEFONE_CLIENTE',
      'STATUS_CPF',
      'DATA_CONCESSAO_BENEFICIO',
      'NOME_DO_CLIENTE',
      'NUMERO_DO_BENEFICIO',
      'NR_DO_CPF',
    ]);

    expect(mapping).toEqual({
      cpf: 'NR_DO_CPF',
      beneficio: 'NUMERO_DO_BENEFICIO',
      nome: 'NOME_DO_CLIENTE',
    });
  });

  it('disambiguates duplicate headers and supports manual reparseCsvWithDelimiter', () => {
    const buffer = new TextEncoder().encode(
      'CPF;BENEFICIO;NOME;NOME\r\n001;900;TITULAR UM;SECUNDARIO\r\n'
    );
    const parsed = parseCsvBuffer(buffer, 'dup.csv');
    expect(parsed.headers).toEqual(['CPF', 'BENEFICIO', 'NOME', 'NOME (2)']);
    expect(parsed.mapping).toEqual({ cpf: 'CPF', beneficio: 'BENEFICIO', nome: 'NOME' });

    const reparsedComma = reparseCsvWithDelimiter(buffer, 'dup.csv', ',', buffer.byteLength, parsed.id);
    expect(reparsedComma.id).toBe(parsed.id);
    expect(reparsedComma.delimiter).toBe(',');
    expect(reparsedComma.headers).toEqual(['CPF;BENEFICIO;NOME;NOME']);
  });
});

describe('basesCsv — filename builder & MRU last-5 base names', () => {
  it('formats date/time parts, supports all 4 combinations, sanitizes illegal chars & suffixes, and preserves parts on toggle', () => {
    const fixedDate = new Date(2026, 11, 10, 16, 5); // 2026-12-10 16:05
    expect(formatBaseDatePart(fixedDate)).toBe('20261210');
    expect(formatBaseTimePart(fixedDate)).toBe('16-05');
    expect(formatBaseTimestampSuffix(fixedDate)).toBe('_20261210-16-05');
    expect(formatBaseTimestampSuffix(fixedDate, { includeDate: true, includeTime: false })).toBe(
      '_20261210'
    );
    expect(formatBaseTimestampSuffix(fixedDate, { includeDate: false, includeTime: true })).toBe(
      '_16-05'
    );
    expect(formatBaseTimestampSuffix(fixedDate, { includeDate: false, includeTime: false })).toBe(
      ''
    );

    expect(sanitizeBaseName('  Minha:Base/Teste*?.csv  ')).toBe('Minha-Base-Teste-');
    expect(sanitizeBaseName('BASE-DIGITAL_20261210-16-05.csv')).toBe('BASE-DIGITAL');
    expect(sanitizeBaseName('BASE-DIGITAL_20261210.csv')).toBe('BASE-DIGITAL');
    expect(sanitizeBaseName('BASE-DIGITAL_16-05.csv')).toBe('BASE-DIGITAL');
    expect(sanitizeBaseName('BASE-DIGITAL_16:05.csv')).toBe('BASE-DIGITAL');
    expect(sanitizeBaseName('BASE_2026.csv')).toBe('BASE_2026');
    expect(sanitizeBaseName('   ')).toBe(DEFAULT_BASE_NAME);

    // 1. Neither date nor time
    const neither = buildBaseCsvFilename(
      { baseName: 'CAMPANHA INSS', includeDate: false, includeTime: false },
      fixedDate
    );
    expect(neither).toEqual({
      fileName: 'CAMPANHA INSS.csv',
      baseName: 'CAMPANHA INSS',
      includeDate: false,
      includeTime: false,
      includeTimestamp: false,
      timestampSuffix: null,
    });

    // 2. Date only
    const dateOnly = buildBaseCsvFilename(
      { baseName: 'CAMPANHA INSS_20261201.csv', includeDate: true, includeTime: false },
      fixedDate
    );
    expect(dateOnly).toEqual({
      fileName: 'CAMPANHA INSS_20261210.csv',
      baseName: 'CAMPANHA INSS',
      includeDate: true,
      includeTime: false,
      includeTimestamp: true,
      timestampSuffix: '_20261210',
    });

    // 3. Time only
    const timeOnly = buildBaseCsvFilename(
      { baseName: 'CAMPANHA INSS_09-00.csv', includeDate: false, includeTime: true },
      fixedDate
    );
    expect(timeOnly).toEqual({
      fileName: 'CAMPANHA INSS_16-05.csv',
      baseName: 'CAMPANHA INSS',
      includeDate: false,
      includeTime: true,
      includeTimestamp: true,
      timestampSuffix: '_16-05',
    });

    // 4. Both date and time
    const both = buildBaseCsvFilename(
      { baseName: 'CAMPANHA INSS_20261201-09-00.csv', includeDate: true, includeTime: true },
      fixedDate
    );
    expect(both).toEqual({
      fileName: 'CAMPANHA INSS_20261210-16-05.csv',
      baseName: 'CAMPANHA INSS',
      includeDate: true,
      includeTime: true,
      includeTimestamp: true,
      timestampSuffix: '_20261210-16-05',
    });

    // Legacy includeTimestamp compatibility
    const legacyTrue = buildBaseCsvFilename(
      { baseName: 'LEGADO', includeTimestamp: true },
      fixedDate
    );
    expect(legacyTrue).toEqual({
      fileName: 'LEGADO_20261210-16-05.csv',
      baseName: 'LEGADO',
      includeDate: true,
      includeTime: true,
      includeTimestamp: true,
      timestampSuffix: '_20261210-16-05',
    });

    const legacyFalse = buildBaseCsvFilename(
      { baseName: 'LEGADO', includeTimestamp: false },
      fixedDate
    );
    expect(legacyFalse).toEqual({
      fileName: 'LEGADO.csv',
      baseName: 'LEGADO',
      includeDate: false,
      includeTime: false,
      includeTimestamp: false,
      timestampSuffix: null,
    });

    // normalizeTimestampSuffix extracts existing parts and fills missing parts with fallbackDate
    expect(
      normalizeTimestampSuffix('_20260115-08:30', fixedDate, { includeDate: true, includeTime: false })
    ).toBe('_20260115');
    expect(
      normalizeTimestampSuffix('_20260115-08:30', fixedDate, { includeDate: false, includeTime: true })
    ).toBe('_08-30');
    expect(
      normalizeTimestampSuffix('_20260115', fixedDate, { includeDate: true, includeTime: true })
    ).toBe('_20260115-16-05');
    expect(
      normalizeTimestampSuffix('_08:30', fixedDate, { includeDate: true, includeTime: true })
    ).toBe('_20261210-08-30');

    // Preserves explicit timestampSuffix on rename without duplicating
    const renamed = buildBaseCsvFilename({
      baseName: 'NOVO NOME_20261210-16-05.csv',
      includeDate: true,
      includeTime: true,
      timestampSuffix: '_20261210-16-05',
    });
    expect(renamed.fileName).toBe('NOVO NOME_20261210-16-05.csv');
  });

  it('maintains MRU last-5 base names with case-insensitive deduplication and cap at 5', () => {
    let recent: string[] = [];
    const inputs = ['Base A', 'Base B', 'Base C', 'Base D', 'Base E', 'Base F'];

    for (const name of inputs) {
      recent = pushRecentBaseName(recent, name);
    }

    expect(recent).toHaveLength(MAX_RECENT_BASE_NAMES);
    expect(recent).toEqual(['Base F', 'Base E', 'Base D', 'Base C', 'Base B']);

    // Reusing an existing name (different case) moves it to index 0 without duplicating
    recent = pushRecentBaseName(recent, 'base c');
    expect(recent).toEqual(['base c', 'Base F', 'Base E', 'Base D', 'Base B']);
  });
});
