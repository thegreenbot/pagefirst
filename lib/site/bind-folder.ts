import { devMockDocs } from "@/lib/dev/docs";
import { devMockEnabled } from "@/lib/dev/mode";
import { getDriveFile } from "@/lib/google/docs";
import { checkPickedFolder, isFolderId, writeRootFolder, type FolderBindCheck, type SiteRootFolder } from "./root-folder";

function statusOf(error: unknown): number | undefined {
  if (error instanceof Error) {
    const match = /\((\d{3})\)/.exec(error.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}

/** Reads Drive metadata for a picked folder, using the mock store in dev-mock. */
export async function readPickedFolder(token: string, folderId: string): Promise<FolderBindCheck> {
  if (!isFolderId(folderId)) return { ok: false, status: 400, error: "folderId is not a Google Drive folder id." };
  try {
    const meta = devMockEnabled()
      ? await devMockDocs().client().getDriveFile!(token, folderId)
      : await getDriveFile(token, folderId);
    return checkPickedFolder(meta);
  } catch (error) {
    return checkPickedFolder(null, statusOf(error));
  }
}

/** Validates the picked folder with Drive, then stores it on the site. */
export async function bindRootFolder(
  token: string,
  siteId: string,
  folderId: string,
): Promise<{ ok: true; binding: SiteRootFolder } | Extract<FolderBindCheck, { ok: false }>> {
  const checked = await readPickedFolder(token, folderId);
  if (!checked.ok) return checked;
  const binding = await writeRootFolder(siteId, checked.meta.id, checked.meta.name);
  return { ok: true, binding };
}
