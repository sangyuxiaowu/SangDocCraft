import { describe, expect, it, vi } from 'vitest';
import { adaptAiTools } from './aiKitTools';
import type { AiToolRuntime } from '../types/ai';

describe('adaptAiTools', () => {
  it('preserves definitions and returns structured tool results', async () => {
    const handler = vi.fn(async () => '{"value":42}');
    const runtime: AiToolRuntime = {
      definition: { type: 'function', function: { name: 'read', description: 'Read', parameters: { type: 'object' } } },
      handler
    };
    const [tool] = adaptAiTools([runtime]);
    expect(tool.name).toBe('read');
    expect(await tool.execute({ key: 'value' }, new AbortController().signal)).toEqual({ value: 42 });
    expect(handler).toHaveBeenCalledWith({ key: 'value' });
  });

  it('cancels a pending confirmation when the request stops', async () => {
    const controller = new AbortController();
    let finish!: (value: string) => void;
    const onTimeout = vi.fn(() => finish('cancelled'));
    const [tool] = adaptAiTools([{
      definition: { type: 'function', function: { name: 'edit', description: 'Edit', parameters: {} } },
      requiresUserConfirmation: true,
      onTimeout,
      handler: () => new Promise(resolve => { finish = resolve; })
    }]);
    const result = tool.execute({}, controller.signal);
    controller.abort();
    await expect(result).rejects.toThrow();
    expect(onTimeout).toHaveBeenCalledOnce();
  });
});