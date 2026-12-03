import { MockDocs, type MockDocsSnapshot } from "./mock-docs";
import { ensureDevPersistLoaded, noteDevPersistWrite } from "./persist";

/**
 * The process-wide mock Google Docs backend (#262, wired in #263). One instance
 * so the editor, the API and the dev banner's reset all see the same Docs.
 * Held on globalThis so Next.js HMR keeps it; optional disk persistence is #268.
 */

const holder = globalThis as typeof globalThis & { __pagefirstMockDocs?: MockDocs };

function createStore(): MockDocs {
  return new MockDocs({ onChange: () => noteDevPersistWrite() });
}

export function applyPersistedDocs(snapshot: MockDocsSnapshot): void {
  const store = (holder.__pagefirstMockDocs ??= createStore());
  store.restore(snapshot);
}

export function exportPersistedDocs(): MockDocsSnapshot {
  return (holder.__pagefirstMockDocs ??= createStore()).snapshot();
}

export function devMockDocs(): MockDocs {
  ensureDevPersistLoaded();
  return (holder.__pagefirstMockDocs ??= createStore());
}
