import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { rememberBrowserFile, type DocumentFileHandle } from './browserDocumentStore';

class TestHandle implements DocumentFileHandle {
  constructor(readonly name: string) {}

  async getFile(): Promise<File> { throw new Error('not implemented'); }
  async isSameEntry(other: DocumentFileHandle): Promise<boolean> {
    if (other.name === 'stale.sdc') throw new DOMException('The user aborted a request.', 'AbortError');
    if (other.name === 'broken.sdc') throw new Error('comparison failed');
    return this.name === other.name;
  }
  async queryPermission(): Promise<PermissionState> { return 'granted'; }
  async requestPermission(): Promise<PermissionState> { return 'granted'; }
  async createWritable(): ReturnType<DocumentFileHandle['createWritable']> { throw new Error('not implemented'); }
}

async function seedFiles(names: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('sangdoccraft-local-files', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('handles', { keyPath: 'id' });
      request.result.createObjectStore('transfers');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('handles', 'readwrite');
      names.forEach((name, index) => transaction.objectStore('handles').put({ id: String(index), handle: new TestHandle(name) }));
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => { database.close(); reject(transaction.error); };
    };
  });
}

describe('browser document store', () => {
  beforeEach(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('sangdoccraft-local-files');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });

  it('skips an aborted comparison and still reuses a matching file record', async () => {
    await seedFiles(['stale.sdc', 'existing.sdc']);

    const remembered = await rememberBrowserFile(new TestHandle('existing.sdc'));
    expect(remembered.id).toBe('1');
  });

  it('creates a record when an aborted comparison has no subsequent match', async () => {
    await seedFiles(['stale.sdc']);
    const remembered = await rememberBrowserFile(new TestHandle('new.sdc'));
    expect(remembered.handle.name).toBe('new.sdc');
    expect(remembered.id).not.toBe('0');
  });

  it('propagates other comparison failures', async () => {
    await seedFiles(['broken.sdc']);
    await expect(rememberBrowserFile(new TestHandle('new.sdc'))).rejects.toThrow('comparison failed');
  });
});