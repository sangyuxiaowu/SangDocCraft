// @vitest-environment jsdom

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import { createDiffHunks } from '../../utils/diffUtils';
import { aiReviewExtension, aiReviewTheme, getReviewPositions } from './aiReview';

describe('inline AI review', () => {
  it('renders changes in the original document without modifying it', () => {
    const originalText = 'before\nold\nafter';
    const modifiedText = `before\nhttps://example.com/${'long'.repeat(100)}\nafter`;
    const hunks = createDiffHunks(originalText, modifiedText);
    const accept = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: originalText, extensions: [aiReviewTheme, aiReviewExtension({ id: 'review', originalText, modifiedText, hunks, createdAt: '' }, { accept, reject: vi.fn() })] }),
    });
    expect(view.state.doc.toString()).toBe(originalText);
    expect(host.querySelector('.cm-ai-review-removed')?.textContent).toBe('old');
    expect(host.querySelector('.cm-ai-review-added')?.textContent).toContain(modifiedText.split('\n')[1]);
    host.querySelector<HTMLButtonElement>('[aria-label="接受此处修改"]')!.click();
    expect(accept).toHaveBeenCalledWith(hunks.find(hunk => hunk.type === 'change')!.id);
    view.destroy();
    host.remove();
  });

  it('highlights individual changes on both sides of a replacement', () => {
    const originalText = '金额为 120 元，期限 3 天';
    const modifiedText = '金额为 180 元，期限 5 天';
    const host = document.createElement('div');
    document.body.append(host);
    const view = new EditorView({ parent: host, state: EditorState.create({
      doc: originalText,
      extensions: [aiReviewExtension({ id: 'review', originalText, modifiedText, hunks: createDiffHunks(originalText, modifiedText), createdAt: '' }, { accept: vi.fn(), reject: vi.fn() })],
    }) });
    expect(Array.from(host.querySelectorAll('.cm-ai-review-removed-change'), element => element.textContent)).toEqual(['2', '3']);
    expect(Array.from(host.querySelectorAll('.cm-ai-review-added-change'), element => element.textContent)).toEqual(['8', '5']);
    expect(view.state.doc.toString()).toBe(originalText);
    view.destroy();
    host.remove();
  });

  it.each([
    ['alpha X\nbeta Y', 'alpha P\nbeta Q', ['X', 'Y'], ['P', 'Q']],
    ['保留原文', '保留新增原文', [], ['新增']],
    ['保留删除原文', '保留原文', ['删除'], []],
    ['价格：100\r\n期限：3天', '价格：200\r\n期限：5天', ['1', '3'], ['2', '5']],
    ['价格😊', '价格😄', ['😊'], ['😄']],
    [`https://example.com/${'x'.repeat(1000)}old`, `https://example.com/${'x'.repeat(1000)}new`, ['old'], ['new']],
  ])('highlights character changes across a change block %#', (originalText, modifiedText, removed, added) => {
    const host = document.createElement('div');
    document.body.append(host);
    const view = new EditorView({ parent: host, state: EditorState.create({
      doc: originalText.replace(/\r\n/g, '\n'),
      extensions: [aiReviewExtension({ id: 'review', originalText, modifiedText, hunks: createDiffHunks(originalText, modifiedText), createdAt: '' }, { accept: vi.fn(), reject: vi.fn() })],
    }) });
    expect(Array.from(host.querySelectorAll('.cm-ai-review-removed-change'), element => element.textContent)).toEqual(removed);
    expect(Array.from(host.querySelectorAll('.cm-ai-review-added-change'), element => element.textContent)).toEqual(added);
    expect(host.querySelector('.cm-ai-review-widget')?.textContent).toContain(modifiedText.split(/\r?\n/)[0]);
    view.destroy();
    host.remove();
  });

  it.each([
    ['', 'added', 0, false],
    ['first\nlast', 'added\nfirst\nlast', 0, false],
    ['first\nlast', 'first\nlast\nadded', 10, true],
    ['first\nlast', 'first', 6, false],
    ['first\r\nlast', 'first\r\nnew', 6, false],
  ])('maps changes against the original text %#', (originalText, modifiedText, from, afterDocument) => {
    const state = EditorState.create({ doc: originalText.replace(/\r\n/g, '\n') });
    const positions = getReviewPositions(state.doc, createDiffHunks(originalText, modifiedText));
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ from, afterDocument });
  });

  it('clears stale decorations when the source document changes', () => {
    const originalText = 'first\nsecond\nthird';
    const modifiedText = 'first\nchanged\nthird';
    const host = document.createElement('div');
    document.body.append(host);
    const view = new EditorView({ parent: host, state: EditorState.create({
      doc: originalText,
      extensions: [aiReviewExtension({ id: 'review', originalText, modifiedText, hunks: createDiffHunks(originalText, modifiedText), createdAt: '' }, { accept: vi.fn(), reject: vi.fn() })],
    }) });
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'new' } });
    expect(host.querySelector('.cm-ai-review-widget')).toBeNull();
    expect(view.state.doc.toString()).toBe('new');
    view.destroy();
    host.remove();
  });
});