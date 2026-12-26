/**
 * Keyword list export and import — the file format and the merge rules.
 * Pure functions; the keyword manager does the file and storage work.
 */

import { appendKeyword } from './keywords.js';

const FORMAT = 'threads-blocker-keywords';
// Raise only for a change older versions would read wrongly: they refuse
// anything newer than what they know
const VERSION = 1;

/** Ids and stats stay behind: they mean nothing in another install */
export function serializeKeywords(list) {
  const keywords = list.map(({ text, enabled }) => ({ text, enabled }));
  return `${JSON.stringify({ format: FORMAT, version: VERSION, keywords }, null, 2)}\n`;
}

/**
 * @param {string} text
 * @returns {{status: 'ok', items: unknown[]} | {status: 'invalid'|'newer'}}
 *   items are unchecked, mergeKeywords judges each one
 */
export function parseKeywordFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { status: 'invalid' };
  }
  if (data?.format !== FORMAT || !Number.isInteger(data.version)) return { status: 'invalid' };
  if (data.version > VERSION) return { status: 'newer' };
  if (!Array.isArray(data.keywords)) return { status: 'invalid' };
  return { status: 'ok', items: data.keywords };
}

/**
 * Add the items to the list under the same rules as typing them in. Keywords
 * already in the list are left exactly as they are.
 *
 * @param {object[]} list
 * @param {unknown[]} items
 * @param {{newId: () => string, now: number}} meta
 */
export function mergeKeywords(list, items, { newId, now }) {
  const skipped = { duplicate: 0, tooLong: 0, full: 0, invalid: 0 };
  const addedIds = [];
  let merged = list;
  for (const item of items) {
    const text = item?.text;
    // The input field can't produce a line break either
    if (typeof text !== 'string' || /[\r\n]/.test(text.trim())) {
      skipped.invalid += 1;
      continue;
    }
    const id = newId();
    const result = appendKeyword(merged, text, { id, now });
    if (result.status === 'added') {
      merged = result.list.map((k) =>
        k.id === id ? { ...k, enabled: item.enabled !== false } : k
      );
      addedIds.push(id);
    } else if (result.status === 'duplicate') skipped.duplicate += 1;
    else if (result.status === 'too-long') skipped.tooLong += 1;
    else if (result.status === 'full') skipped.full += 1;
    else skipped.invalid += 1;
  }
  return { list: merged, addedIds, skipped };
}

export function exportFileName(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${FORMAT}-${day}.json`;
}
