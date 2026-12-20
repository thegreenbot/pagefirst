export type OneDriveItemMeta = {
  id: string;
  name: string;
  eTag: string;
  modifiedTime: string | null;
  size: number;
  parentId?: string;
};

/** Microsoft Graph OneDrive transport, replaceable by mocks in tests. */
export type OneDriveClient = {
  listItems(token: string, folderId?: string): Promise<OneDriveItemMeta[]>;
  getItemMeta(token: string, itemId: string): Promise<OneDriveItemMeta>;
  downloadContent(token: string, itemId: string): Promise<{ bytes: Uint8Array; eTag: string }>;
  uploadContent(
    token: string,
    itemId: string,
    bytes: Uint8Array,
    ifMatchETag: string,
  ): Promise<OneDriveItemMeta>;
};

export type MockOneDriveSeedItem = {
  id: string;
  name: string;
  bytes: Uint8Array;
  eTag?: string;
  modifiedTime?: string | null;
  parentId?: string;
  locked?: boolean;
};

export type MockOneDriveClient = OneDriveClient & {
  simulateExternalEdit(itemId: string, bytes: Uint8Array): OneDriveItemMeta;
  setLocked(itemId: string, locked: boolean): void;
  seedItem(item: MockOneDriveSeedItem): OneDriveItemMeta;
};

type StoredItem = {
  id: string;
  name: string;
  bytes: Uint8Array;
  version: number;
  eTag: string;
  modifiedTime: string | null;
  parentId?: string;
  locked: boolean;
};

function toMeta(item: StoredItem): OneDriveItemMeta {
  return {
    id: item.id,
    name: item.name,
    eTag: item.eTag,
    modifiedTime: item.modifiedTime,
    size: item.bytes.byteLength,
    ...(item.parentId !== undefined ? { parentId: item.parentId } : {}),
  };
}

export function createMockOneDriveClient(seed: MockOneDriveSeedItem[] = []): MockOneDriveClient {
  const items = new Map<string, StoredItem>();

  const requireItem = (itemId: string): StoredItem => {
    const item = items.get(itemId);
    if (!item) throw new Error(`OneDrive item not found (404): ${itemId}`);
    return item;
  };

  const seedItem = (entry: MockOneDriveSeedItem): OneDriveItemMeta => {
    const copy = new Uint8Array(entry.bytes);
    const stored: StoredItem = {
      id: entry.id,
      name: entry.name,
      bytes: copy,
      version: 1,
      eTag: entry.eTag ?? `"mock-etag-${entry.id}-v1"`,
      modifiedTime: entry.modifiedTime === undefined ? new Date().toISOString() : entry.modifiedTime,
      parentId: entry.parentId,
      locked: entry.locked ?? false,
    };
    items.set(entry.id, stored);
    return toMeta(stored);
  };

  for (const entry of seed) seedItem(entry);

  return {
    seedItem,
    simulateExternalEdit(itemId, bytes) {
      const item = requireItem(itemId);
      item.version += 1;
      item.bytes = new Uint8Array(bytes);
      item.eTag = `"mock-etag-${item.id}-v${item.version}"`;
      item.modifiedTime = new Date().toISOString();
      return toMeta(item);
    },
    setLocked(itemId, locked) {
      const item = requireItem(itemId);
      item.locked = locked;
    },
    async listItems(_token, folderId) {
      return [...items.values()]
        .filter((item) => (folderId ? item.parentId === folderId : true))
        .map(toMeta);
    },
    async getItemMeta(_token, itemId) {
      return toMeta(requireItem(itemId));
    },
    async downloadContent(_token, itemId) {
      const item = requireItem(itemId);
      return { bytes: new Uint8Array(item.bytes), eTag: item.eTag };
    },
    async uploadContent(_token, itemId, bytes, ifMatchETag) {
      const item = requireItem(itemId);
      if (item.locked) {
        throw new Error(`OneDrive item is locked for editing (423): ${itemId}`);
      }
      if (ifMatchETag !== item.eTag) {
        throw new Error(`OneDrive ETag precondition failed (412): expected ${item.eTag}`);
      }
      item.version += 1;
      item.bytes = new Uint8Array(bytes);
      item.eTag = `"mock-etag-${item.id}-v${item.version}"`;
      item.modifiedTime = new Date().toISOString();
      return toMeta(item);
    },
  };
}
