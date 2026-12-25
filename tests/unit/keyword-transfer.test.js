import {
  exportFileName,
  mergeKeywords,
  parseKeywordFile,
  serializeKeywords,
} from '../../src/shared/keyword-transfer.js';
import { KeywordLimits } from '../../src/shared/keywords.js';

const LIST = [
  { id: 'k1', text: '詐騙', enabled: true, createdAt: 1 },
  { id: 'k2', text: 'Line', enabled: false, createdAt: 2 },
];
const file = (keywords, extra = {}) =>
  JSON.stringify({ format: 'threads-blocker-keywords', version: 1, keywords, ...extra });

function merge(list, items) {
  let n = 0;
  return mergeKeywords(list, items, { newId: () => `new${++n}`, now: 100 });
}

describe('serializeKeywords / parseKeywordFile', () => {
  test('writes only text and state, under a format and version', () => {
    expect(JSON.parse(serializeKeywords(LIST))).toEqual({
      format: 'threads-blocker-keywords',
      version: 1,
      keywords: [
        { text: '詐騙', enabled: true },
        { text: 'Line', enabled: false },
      ],
    });
  });

  test('a round trip into an empty list keeps text, state and order', () => {
    const { status, items } = parseKeywordFile(serializeKeywords(LIST));
    expect(status).toBe('ok');
    expect(merge([], items).list).toEqual([
      { id: 'new1', text: '詐騙', enabled: true, createdAt: 100 },
      { id: 'new2', text: 'Line', enabled: false, createdAt: 100 },
    ]);
  });

  test.each([
    ['not JSON', 'hello'],
    ['empty', ''],
    ['null', 'null'],
    ['a bare array', '["a"]'],
    ['another format', file([], { format: 'other' })],
    ['no version', file([], { version: undefined })],
    ['a bad version', file([], { version: '1' })],
    ['keywords not a list', file({ text: 'a' })],
  ])('refuses a file that is %s', (_name, text) => {
    expect(parseKeywordFile(text)).toEqual({ status: 'invalid' });
  });

  test('tells a newer version apart from a broken file', () => {
    expect(parseKeywordFile(file([], { version: 2 }))).toEqual({ status: 'newer' });
  });
});

describe('mergeKeywords', () => {
  test('keeps existing keywords as they are, state included', () => {
    const { list, addedIds, skipped } = merge(LIST, [
      { text: 'LINE', enabled: true },
      { text: '加賴', enabled: true },
    ]);
    expect(list.slice(0, 2)).toEqual(LIST);
    expect(list).toHaveLength(3);
    expect(list[2]).toMatchObject({ text: '加賴', enabled: true, createdAt: 100 });
    expect(addedIds).toEqual([list[2].id]);
    expect(skipped.duplicate).toBe(1);
  });

  test('a keyword repeated in the file is added once', () => {
    const { list, skipped } = merge([], [{ text: 'a' }, { text: ' A ' }]);
    expect(list.map((k) => k.text)).toEqual(['a']);
    expect(skipped.duplicate).toBe(1);
  });

  test('a missing state means enabled', () => {
    expect(merge([], [{ text: 'a' }]).list[0].enabled).toBe(true);
  });

  test('skips only the items that are broken or too long', () => {
    const { list, skipped } = merge(
      [],
      [
        null,
        'a',
        {},
        { text: 5 },
        { text: '  ' },
        { text: 'a\nb' },
        { text: 'x'.repeat(KeywordLimits.MAX_LENGTH + 1) },
        { text: 'ok' },
      ]
    );
    expect(list.map((k) => k.text)).toEqual(['ok']);
    expect(skipped).toEqual({ duplicate: 0, tooLong: 1, full: 0, invalid: 6 });
  });

  test('fills up to the limit in file order, still telling duplicates apart', () => {
    const nearlyFull = Array.from({ length: KeywordLimits.MAX_COUNT - 1 }, (_, i) => ({
      id: `k${i}`,
      text: `kw${i}`,
      enabled: true,
      createdAt: i,
    }));
    const { list, skipped } = merge(nearlyFull, [{ text: 'a' }, { text: 'b' }, { text: 'kw0' }]);
    expect(list).toHaveLength(KeywordLimits.MAX_COUNT);
    expect(list.at(-1).text).toBe('a');
    expect(skipped).toEqual({ duplicate: 1, tooLong: 0, full: 1, invalid: 0 });
  });
});

test('exportFileName uses the local date', () => {
  expect(exportFileName(new Date(2026, 0, 5, 0, 30))).toBe(
    'threads-blocker-keywords-2026-01-05.json'
  );
});
