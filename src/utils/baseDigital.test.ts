import { describe, it, expect } from 'vitest';
import {
  buildBaseDigitalCsv,
  decodeCsvBytes,
  detectCsvDelimiter,
  formatBeneficio,
  formatCpf,
  formatNome,
  isBaseDigitalTemplateCandidate,
  parseBaseDigitalTemplate,
  parseCsvRfc4180,
  parseSourceCsvBytes,
} from './baseDigital';

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function encodeUtf8WithBom(text: string): Uint8Array {
  const body = encodeUtf8(text);
  const out = new Uint8Array(3 + body.length);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(body, 3);
  return out;
}

describe('Motor BASE-DIGITAL (baseDigital.ts)', () => {
  it('gera cabeçalho padrão exato de 70 bytes sem BOM, com CRLF e 5 pontos-e-vírgula finais por linha', () => {
    const csvInput = encodeUtf8(
      'CPF;BENEFICIO;NOME\r\n16392065822;1497351542;ELZA MONTE PORFIRIO\r\n'
    );
    const source = parseSourceCsvBytes(csvInput, 'lote1.csv');
    const result = buildBaseDigitalCsv([source], { dateStamp: '20261126' });

    expect(result.fileName).toBe('BASE-DIGITAL_20261126.csv');
    expect(result.rowCount).toBe(1);

    // Sem BOM UTF-8 (primeiro byte deve ser 'C' = 0x43)
    expect(result.bytes[0]).toBe(0x43);
    expect(result.bytes[1]).toBe(0x50);
    expect(result.bytes[2]).toBe(0x46);
    expect(result.bytes[3]).toBe(0x3b);

    // Cabeçalho exato de 70 bytes
    const headerBytes = result.bytes.slice(0, 70);
    expect(new TextDecoder().decode(headerBytes)).toBe(
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n'
    );

    const fullText = new TextDecoder().decode(result.bytes);
    expect(fullText).toBe(
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5\r\n' +
        '16392065822;1497351542;ELZA MONTE PORFIRIO;;;;;\r\n'
    );
  });

  it('consolida múltiplos CSVs com delimitadores diferentes (; , \\t |) e ordens de colunas distintas', () => {
    const csvComma = encodeUtf8(
      'NOME,CPF,NB\nMARIA SILVA,123.456.789-01,1112223334\n'
    );
    const csvTab = encodeUtf8(
      'BENEFICIO\tTELEFONE\tNOME DO CLIENTE\tCPF\n0098765432\t11999998888\tJOAO SOUZA\t98765432100\n'
    );
    const csvPipe = encodeUtf8(
      'NR CPF|NR BENEFICIO|NOME COMPLETO\n55544433322|7778889990|ANA PAULA\n'
    );

    const sources = [
      parseSourceCsvBytes(csvComma, 'a.csv'),
      parseSourceCsvBytes(csvTab, 'b.csv'),
      parseSourceCsvBytes(csvPipe, 'c.csv'),
    ];

    expect(sources[0].delimiter).toBe(',');
    expect(sources[1].delimiter).toBe('\t');
    expect(sources[2].delimiter).toBe('|');

    const result = buildBaseDigitalCsv(sources, { dateStamp: '20261127' });
    expect(result.rowCount).toBe(3);

    const text = new TextDecoder().decode(result.bytes);
    const lines = text.split('\r\n').filter(Boolean);
    expect(lines).toEqual([
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5',
      '12345678901;1112223334;MARIA SILVA;;;;;',
      '98765432100;0098765432;JOAO SOUZA;;;;;',
      '55544433322;7778889990;ANA PAULA;;;;;',
    ]);
  });

  it('decodifica entrada Windows-1252 (ANSI) e UTF-8 com BOM corretamente', () => {
    // Bytes Windows-1252 para "CPF;BENEFICIO;NOME\r\n12345678901;0123456789;JOÃO JOSÉ CONCEIÇÃO\r\n"
    const win1252Bytes = Uint8Array.from([
      0x43, 0x50, 0x46, 0x3b, 0x42, 0x45, 0x4e, 0x45, 0x46, 0x49, 0x43, 0x49, 0x4f, 0x3b,
      0x4e, 0x4f, 0x4d, 0x45, 0x0d, 0x0a,
      0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x30, 0x31, 0x3b,
      0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3b,
      0x4a, 0x4f, 0xc3, 0x4f, 0x20, 0x4a, 0x4f, 0x53, 0xc9, 0x20, 0x43, 0x4f, 0x4e, 0x43, 0x45, 0x49, 0xc7, 0xc3, 0x4f,
      0x0d, 0x0a,
    ]);

    const decoded = decodeCsvBytes(win1252Bytes);
    expect(decoded.encoding).toBe('windows-1252');

    const srcWin = parseSourceCsvBytes(win1252Bytes, 'ansi.csv');
    const srcBom = parseSourceCsvBytes(
      encodeUtf8WithBom('CPF;BENEFICIO;NOME\n99988877766;0001112223;MARIA CLARA\n'),
      'bom.csv'
    );

    expect(srcBom.encoding).toBe('utf-8');
    expect(srcBom.headers[0]).toBe('CPF');

    const res = buildBaseDigitalCsv([srcWin, srcBom], { dateStamp: '20261127' });
    const out = new TextDecoder().decode(res.bytes);
    expect(out).toContain('12345678901;0123456789;JOÃO JOSÉ CONCEIÇÃO;;;;;\r\n');
    expect(out).toContain('99988877766;0001112223;MARIA CLARA;;;;;\r\n');
  });

  it('formata CPF, BENEFICIO e NOME preservando zeros à esquerda e impedindo deslocamento de colunas', () => {
    expect(formatCpf('123456789')).toBe('00123456789');
    expect(formatCpf('123456789.0')).toBe('00123456789');
    expect(formatCpf('00016392065822')).toBe('16392065822');
    expect(formatCpf('163.920.658-22')).toBe('16392065822');

    expect(formatBeneficio('0045123890.0')).toBe('0045123890');
    expect(formatBeneficio('000123')).toBe('000123');

    expect(formatNome('  ELZA;  MONTE\n\tPORFIRIO ;  ')).toBe('ELZA MONTE PORFIRIO');

    const dirtyCsv = encodeUtf8(
      'CPF;BENEFICIO;NOME\n' +
        '123456789.0;0045123890.0;"SILVA; JOSE\nDA\tCOSTA"\n'
    );
    const parsed = parseSourceCsvBytes(dirtyCsv, 'sujo.csv');
    const out = new TextDecoder().decode(
      buildBaseDigitalCsv([parsed], { dateStamp: '20261127' }).bytes
    );
    const dataLine = out.split('\r\n')[1];
    expect(dataLine).toBe('00123456789;0045123890;SILVA JOSE DA COSTA;;;;;');
    expect(dataLine.split(';')).toHaveLength(8);
  });

  it('preserva linhas duplicadas e descarta apenas linhas vazias e cabeçalhos repetidos', () => {
    const csv = encodeUtf8(
      'CPF;BENEFICIO;NOME\n' +
        '85541630100;1631319717;LINDALVA MORAIS DE CASTRO\n' +
        '85541630100;1631319717;LINDALVA MORAIS DE CASTRO\n' +
        ';;\n' +
        'CPF;BENEFICIO;NOME\n' +
        '16392065822;1497351542;ELZA MONTE PORFIRIO\n'
    );
    const parsed = parseSourceCsvBytes(csv, 'dups.csv');
    const result = buildBaseDigitalCsv([parsed], { dateStamp: '20261126' });

    expect(result.rowCount).toBe(3);
    const lines = new TextDecoder().decode(result.bytes).split('\r\n').filter(Boolean);
    expect(lines).toEqual([
      'CPF;BENEFICIO;NOME;TELEFONE1;TELEFONE2;TELEFONE3;TELEFONE4;TELEFONE5',
      '85541630100;1631319717;LINDALVA MORAIS DE CASTRO;;;;;',
      '85541630100;1631319717;LINDALVA MORAIS DE CASTRO;;;;;',
      '16392065822;1497351542;ELZA MONTE PORFIRIO;;;;;',
    ]);
  });

  it('ignora falsos positivos de cabeçalho (NOME MAE, NOME OPERADOR, etc.) e aplica heurística de conteúdo sem cabeçalho', () => {
    const csvWithFalsePositives = encodeUtf8(
      'NOME MAE;NOME OPERADOR;NOME BANCO;CPF;BENEFICIO;NOME\n' +
        'MARIA MAE;OPERADOR 1;BANCO X;16392065822;1497351542;ELZA MONTE PORFIRIO\n'
    );
    const parsedA = parseSourceCsvBytes(csvWithFalsePositives, 'falsos.csv');
    expect(parsedA.mapping).toEqual({ cpf: 3, beneficio: 4, nome: 5 });

    // CSV sem cabeçalho: heurística deve detectar CPF (11 dígitos válidos), Benefício (10 dígitos) e Nome
    const csvNoHeader = encodeUtf8(
      '52998224725;1497351542;CARLOS JOSE DO NASCIMENTO\n' +
        '16392065822;1539448565;ELZA MONTE PORFIRIO\n'
    );
    const parsedB = parseSourceCsvBytes(csvNoHeader, 'sem_header.csv');
    expect(parsedB.hasHeader).toBe(false);
    expect(parsedB.mapping).toEqual({ cpf: 0, beneficio: 1, nome: 2 });
  });

  it('suporta molde customizado preservando BOM/sem-BOM, quebra de linha, delimitador e número de colunas', () => {
    const customTemplateBytes = encodeUtf8WithBom(
      'NOME,CPF,BENEFICIO,OBS1,OBS2\n'
    );
    expect(isBaseDigitalTemplateCandidate('BASE-DIGITAL.csv', customTemplateBytes)).toBe(true);

    const tpl = parseBaseDigitalTemplate(customTemplateBytes, 'BASE-DIGITAL.csv');
    expect(tpl.hasBom).toBe(true);
    expect(tpl.lineEnding).toBe('\n');
    expect(tpl.delimiter).toBe(',');
    expect(tpl.columnCount).toBe(5);
    expect(tpl.nomeIndex).toBe(0);
    expect(tpl.cpfIndex).toBe(1);
    expect(tpl.beneficioIndex).toBe(2);

    const source = parseSourceCsvBytes(
      encodeUtf8('CPF;BENEFICIO;NOME\n16392065822;1497351542;ELZA MONTE\n'),
      'origem.csv'
    );
    const result = buildBaseDigitalCsv([source], { dateStamp: '20261127', template: tpl });

    // BOM preservado conforme molde customizado
    expect(result.bytes[0]).toBe(0xef);
    expect(result.bytes[1]).toBe(0xbb);
    expect(result.bytes[2]).toBe(0xbf);

    const text = new TextDecoder().decode(result.bytes.slice(3));
    expect(text).toBe('NOME,CPF,BENEFICIO,OBS1,OBS2\nELZA MONTE,16392065822,1497351542,,\n');
  });

  it('parser RFC 4180 lida corretamente com aspas escapadas e delimitadores internos', () => {
    const text = 'CPF;BENEFICIO;NOME\r\n"16392065822";"1497351542";"MARIA ""CLARA""; SILVA"\r\n';
    expect(detectCsvDelimiter(text)).toBe(';');
    const rows = parseCsvRfc4180(text, ';');
    expect(rows).toEqual([
      ['CPF', 'BENEFICIO', 'NOME'],
      ['16392065822', '1497351542', 'MARIA "CLARA"; SILVA'],
    ]);
  });
});
