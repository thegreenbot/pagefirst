import { isSafeId } from "@/lib/page/types";
import { GOOGLE_PROVIDER, type ProviderId } from "./provider";

const idRules: Record<ProviderId, { file: (id: string) => boolean; folder: (id: string) => boolean }> = {
  [GOOGLE_PROVIDER]: { file: isSafeId, folder: (id) => /^[\w-]{10,128}$/.test(id) },
};

export function isProviderFileId(provider: ProviderId, value: string): boolean {
  return idRules[provider]?.file(value) === true;
}

export function isProviderFolderId(provider: ProviderId, value: string): boolean {
  return idRules[provider]?.folder(value) === true;
}
