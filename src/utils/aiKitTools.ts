import type { ResponsesTool } from 'sang-ai-kit';
import { AiToolExecutionError, type AiToolRuntime } from '../types/ai';

async function executeAiToolRuntime(runtime: AiToolRuntime, args: Record<string, unknown>) {
  const timeoutMs = runtime.requiresUserConfirmation ? 0 : (runtime.timeoutMs ?? 10_000);
  if (timeoutMs <= 0) return runtime.handler(args);
  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      runtime.onTimeout?.();
      reject(new AiToolExecutionError('timeout', `工具执行超时：${runtime.definition.function.name}`));
    }, timeoutMs);
    runtime.handler(args).then(resolve, reject).finally(() => clearTimeout(timeout));
  });
}

export function adaptAiTools(tools: AiToolRuntime[]): ResponsesTool[] {
  return tools.map(runtime => ({
    ...runtime.definition.function,
    execute: async (args, signal) => {
      signal.throwIfAborted();
      const cancel = () => runtime.onTimeout?.();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const result = await executeAiToolRuntime(runtime, args);
        signal.throwIfAborted();
        try {
          return JSON.parse(result) as unknown;
        } catch {
          return result;
        }
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    }
  }));
}