// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ModalDialogContainer } from './ModalDialogContainer';
import { modal } from '../utils/modalDialog';

describe('modal dialogs', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<ModalDialogContainer isDark={false} />); });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    modal.closeCurrent();
  });

  it('keeps the note input focused so the version note can be typed', async () => {
    let pending!: Promise<string | null>;
    await act(async () => { pending = modal.prompt({ title: '保存文档版本 1', message: '可填写版本备注' }); });
    const input = container.querySelector('input')!;
    expect(input).not.toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
    expect(document.activeElement).toBe(input);

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setValue.call(input, '完成 第三章');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('完成 第三章');

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await expect(pending).resolves.toBe('完成 第三章');
  });

  it('still focuses the primary button for confirm dialogs', async () => {
    let pending!: Promise<boolean>;
    await act(async () => { pending = modal.confirm({ title: '删除', message: '确定删除吗？' }); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
    const button = container.querySelectorAll('button');
    expect(document.activeElement).toBe(button[button.length - 1]);
    act(() => modal.closeCurrent());
    await expect(pending).resolves.toBe(false);
  });
});
