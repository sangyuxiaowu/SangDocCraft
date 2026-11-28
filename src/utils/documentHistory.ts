import { strToU8 } from 'fflate';
import type { DocumentHistoryCreationType, DocumentHistoryEntry, DocumentMeta, DocumentTheme } from '../types';
import { sha256Hex } from './documentPackage';

export function getHistoryCreationType(entry: DocumentHistoryEntry): DocumentHistoryCreationType {
  if (entry.creationType) return entry.creationType;
  if (entry.reason === 'manual') return 'manual';
  if (entry.reason === 'tool') return 'tool';
  return 'system';
}

export async function createHistoryEntry(
  markdown: string,
  meta: DocumentMeta,
  theme: DocumentTheme,
  reason: DocumentHistoryEntry['reason'],
  versionId?: number,
  note?: string,
): Promise<DocumentHistoryEntry> {
  const createdAt = new Date().toISOString();
  const contentHash = await sha256Hex(strToU8(JSON.stringify({ markdown, meta, theme })));
  return {
    id: `${createdAt}-${contentHash.slice(0, 12)}`,
    versionId,
    note: note?.trim() || undefined,
    creationType: reason === 'idle' || reason === 'ai'
      ? 'system'
      : reason,
    createdAt,
    reason,
    contentHash,
    markdown,
    meta: structuredClone(meta),
    theme: structuredClone(theme),
  };
}

export function getNextVersionId(history: DocumentHistoryEntry[]): number {
  return history.reduce((max, entry) => Math.max(max, entry.versionId ?? 0), 0) + 1;
}

export function appendUniqueHistory(
  history: DocumentHistoryEntry[],
  entry: DocumentHistoryEntry,
  limit = 50,
): DocumentHistoryEntry[] {
  if (getHistoryCreationType(entry) === 'system' && history.at(-1)?.contentHash === entry.contentHash) return history;
  return [...history, entry].slice(-limit);
}