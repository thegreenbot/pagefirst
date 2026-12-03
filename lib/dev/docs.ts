import { MockDocs } from "./mock-docs";

/**
 * The process-wide mock Google Docs backend (#262, wired in #263). One instance
 * so the editor, the API and the dev banner's reset all see the same Docs.
 */

const holder = globalThis as typeof globalThis & { __pagefirstMockDocs?: MockDocs };

export function devMockDocs(): MockDocs {
  return (holder.__pagefirstMockDocs ??= new MockDocs());
}
