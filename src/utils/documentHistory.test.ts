import { describe, expect, it } from 'vitest';
import { getRegisteredThemes } from '../themes/themeRegistry';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import type { DocumentHistoryEntry } from '../types';
import { appendUniqueHistory, createHistoryEntry, getNextVersionId } from './documentHistory';

describe('document history', () => {
  it('deduplicates system snapshots but preserves manual and tool versions', async () => {
    const theme = getRegisteredThemes()[0];
    const first = await createHistoryEntry('# 文档', DEFAULT_DOCUMENT_META, theme, 'idle', 1);
    const unchangedIdle = await createHistoryEntry('# 文档', DEFAULT_DOCUMENT_META, theme, 'idle', 2);
    expect(appendUniqueHistory([first], unchangedIdle)).toEqual([first]);

    const manual = await createHistoryEntry('# 文档', DEFAULT_DOCUMENT_META, theme, 'manual', 2, '首轮定稿');
    expect(appendUniqueHistory([first], manual)).toEqual([first, manual]);
  });

  it('increments built-in version ids', async () => {
    const theme = getRegisteredThemes()[0];
    const first = await createHistoryEntry('# 文档', DEFAULT_DOCUMENT_META, theme, 'manual', 1);
    const ai = await createHistoryEntry('# 文档', DEFAULT_DOCUMENT_META, theme, 'system', 2);
    expect(getNextVersionId([first, ai])).toBe(3);
  });

  it('keeps the newest snapshots within the limit', async () => {
    const theme = getRegisteredThemes()[0];
    const entries = await Promise.all(['a', 'b', 'c'].map((text) => createHistoryEntry(text, DEFAULT_DOCUMENT_META, theme, 'idle')));
    expect(entries.reduce<DocumentHistoryEntry[]>((history, entry) => appendUniqueHistory(history, entry, 2), [])).toEqual(entries.slice(1));
  });
});