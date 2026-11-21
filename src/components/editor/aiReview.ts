import { StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { diff, type Change } from '@codemirror/merge';
import type { DiffHunk, DiffReviewSession } from '../../types/ai';

interface ReviewActions {
  accept: (id: string) => void;
  reject: (id: string) => void;
}

export function getReviewPositions(doc: Text, hunks: DiffHunk[]) {
  let originalLineIndex = 0;
  const positions: { hunk: DiffHunk; from: number; to: number; afterDocument: boolean }[] = [];
  for (const hunk of hunks) {
    if (hunk.type === 'change') {
      const afterDocument = originalLineIndex >= doc.lines;
      const from = afterDocument ? doc.length : doc.line(originalLineIndex + 1).from;
      const lastLine = Math.min(originalLineIndex + hunk.originalLines.length, doc.lines);
      const to = lastLine > originalLineIndex ? doc.line(lastLine).to : from;
      positions.push({ hunk, from, to, afterDocument });
    }
    originalLineIndex += hunk.originalLines.length;
  }
  return positions;
}

class ReviewWidget extends WidgetType {
  constructor(private hunk: DiffHunk, private actions: ReviewActions, private changes: readonly Change[]) { super(); }

  toDOM() {
    const container = document.createElement('div');
    container.className = `cm-ai-review-widget cm-ai-review-${this.hunk.status}`;
    container.dataset.hunkId = this.hunk.id;
    const toolbar = document.createElement('div');
    toolbar.className = 'cm-ai-review-actions';
    const status = document.createElement('span');
    status.className = 'cm-ai-review-status';
    status.textContent = this.hunk.status === 'accepted' ? '已接受' : this.hunk.status === 'rejected' ? '已保留原文' : '待确认';
    toolbar.append(status);
    for (const [label, action, state] of [['接受', this.actions.accept, 'accepted'], ['保留原文', this.actions.reject, 'rejected']] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `cm-ai-review-button cm-ai-review-button-${state}`;
      button.textContent = label;
      button.setAttribute('aria-label', `${label}此处修改`);
      button.setAttribute('aria-pressed', String(this.hunk.status === state));
      button.title = label === '接受' ? '接受此处 AI 修改' : '保留此处原文';
      button.addEventListener('click', () => action(this.hunk.id));
      toolbar.append(button);
    }
    container.append(toolbar);
    let lineOffset = 0;
    let changeIndex = 0;
    for (const line of this.hunk.modifiedLines) {
      const added = document.createElement('div');
      added.className = 'cm-ai-review-added';
      added.append(document.createTextNode('+ '));
      let cursor = 0;
      while (changeIndex < this.changes.length && this.changes[changeIndex].toB <= lineOffset) changeIndex++;
      for (let index = changeIndex; index < this.changes.length && this.changes[index].fromB < lineOffset + line.length; index++) {
        const change = this.changes[index];
        const from = Math.max(0, change.fromB - lineOffset);
        const to = Math.min(line.length, change.toB - lineOffset);
        if (from >= to) continue;
        added.append(document.createTextNode(line.slice(cursor, from)));
        const highlight = document.createElement('span');
        highlight.className = 'cm-ai-review-added-change';
        highlight.textContent = line.slice(from, to);
        added.append(highlight);
        cursor = to;
      }
      added.append(document.createTextNode(line.slice(cursor)));
      container.append(added);
      lineOffset += line.length + 1;
    }
    return container;
  }

  ignoreEvent() { return false; }
}

export function aiReviewExtension(session: DiffReviewSession, actions: ReviewActions): Extension {
  return StateField.define<DecorationSet>({
    create(state) {
      const ranges: ReturnType<Decoration['range']>[] = [];
      if (!state.doc.eq(state.toText(session.originalText))) return Decoration.none;
      for (const { hunk, from, afterDocument } of getReviewPositions(state.doc, session.hunks)) {
        const changes = hunk.originalLines.length && hunk.modifiedLines.length
          ? diff(hunk.originalLines.join('\n'), hunk.modifiedLines.join('\n'), { scanLimit: 1000, timeout: 50 })
          : [];
        ranges.push(Decoration.widget({ widget: new ReviewWidget(hunk, actions, changes), block: true, side: afterDocument ? 1 : -1 }).range(from));
        for (const change of changes) {
          if (change.fromA < change.toA) {
            ranges.push(Decoration.mark({ class: 'cm-ai-review-removed-change' }).range(from + change.fromA, from + change.toA));
          }
        }
        const firstLine = state.doc.lineAt(from).number;
        for (let index = 0; index < hunk.originalLines.length && firstLine + index <= state.doc.lines; index++) {
          const line = state.doc.line(firstLine + index);
          ranges.push(Decoration.line({ class: `cm-ai-review-removed cm-ai-review-${hunk.status}` }).range(line.from));
        }
      }
      return Decoration.set(ranges, true);
    },
    update(value, transaction) { return transaction.docChanged ? Decoration.none : value; },
    provide: field => EditorView.decorations.from(field),
  });
}

export const aiReviewTheme = EditorView.baseTheme({
  '.cm-ai-review-widget': { padding: '4px 16px', whiteSpace: 'normal', overflowWrap: 'anywhere' },
  '.cm-ai-review-actions': { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', padding: '5px 0 7px', fontSize: '11px', lineHeight: '1.2' },
  '.cm-ai-review-status': { marginRight: '4px', color: '#92400e', fontWeight: '600' },
  '.cm-ai-review-accepted .cm-ai-review-status': { color: '#15803d' },
  '.cm-ai-review-rejected .cm-ai-review-status': { color: '#475569' },
  '.cm-ai-review-actions .cm-ai-review-button': {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: '26px',
    padding: '0 9px', border: '1px solid #cbd5e1', borderRadius: '4px',
    backgroundColor: '#ffffff', color: '#475569', font: 'inherit', fontWeight: '500',
    cursor: 'pointer', transition: 'background-color 120ms, border-color 120ms, color 120ms',
  },
  '.cm-ai-review-actions .cm-ai-review-button-accepted': { color: '#15803d', borderColor: '#86cfa1' },
  '.cm-ai-review-actions .cm-ai-review-button-accepted:hover': { backgroundColor: '#f0fdf4', borderColor: '#22c55e' },
  '.cm-ai-review-actions .cm-ai-review-button-rejected:hover': { backgroundColor: '#f1f5f9', borderColor: '#94a3b8' },
  '.cm-ai-review-actions .cm-ai-review-button-accepted[aria-pressed="true"]': { backgroundColor: '#15803d', borderColor: '#15803d', color: '#ffffff' },
  '.cm-ai-review-actions .cm-ai-review-button-rejected[aria-pressed="true"]': { backgroundColor: '#475569', borderColor: '#475569', color: '#ffffff' },
  '.cm-ai-review-actions .cm-ai-review-button:focus-visible': { outline: '2px solid #3b82f6', outlineOffset: '2px' },
  '&dark .cm-ai-review-status': { color: '#fbbf24' },
  '&dark .cm-ai-review-accepted .cm-ai-review-status': { color: '#86efac' },
  '&dark .cm-ai-review-rejected .cm-ai-review-status': { color: '#a1a1aa' },
  '&dark .cm-ai-review-actions .cm-ai-review-button': { backgroundColor: '#18181b', borderColor: '#52525b', color: '#d4d4d8' },
  '&dark .cm-ai-review-actions .cm-ai-review-button-accepted': { borderColor: '#166534', color: '#86efac' },
  '&dark .cm-ai-review-actions .cm-ai-review-button-accepted:hover': { backgroundColor: '#052e16', borderColor: '#22c55e' },
  '&dark .cm-ai-review-actions .cm-ai-review-button-rejected:hover': { backgroundColor: '#27272a', borderColor: '#71717a' },
  '&dark .cm-ai-review-actions .cm-ai-review-button-accepted[aria-pressed="true"]': { backgroundColor: '#166534', borderColor: '#22c55e', color: '#ffffff' },
  '&dark .cm-ai-review-actions .cm-ai-review-button-rejected[aria-pressed="true"]': { backgroundColor: '#52525b', borderColor: '#71717a', color: '#ffffff' },
  '.cm-ai-review-added': { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', backgroundColor: '#22c55e26', color: '#15803d' },
  '.cm-ai-review-removed': { backgroundColor: '#f43f5e26' },
  '.cm-ai-review-added-change': { backgroundColor: '#22c55e55', borderRadius: '2px' },
  '.cm-ai-review-removed-change': { backgroundColor: '#f43f5e55', borderRadius: '2px' },
  '.cm-ai-review-rejected .cm-ai-review-added, .cm-ai-review-removed.cm-ai-review-accepted': { opacity: '0.5', textDecoration: 'line-through' },
  '&dark .cm-ai-review-added': { color: '#86efac' },
  '&dark .cm-ai-review-added-change': { backgroundColor: '#22c55e66' },
  '&dark .cm-ai-review-removed-change': { backgroundColor: '#f43f5e66' },
});