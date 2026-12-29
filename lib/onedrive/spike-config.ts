/**
 * Edge/middleware-safe configuration for the OneDrive staging spike (#324).
 * No Node-only imports: proxy.ts, next.config, server pages, and client types share this file.
 */

import { devMockEnabled, devMockForbiddenReason } from "@/lib/dev/mode";

export type OneDriveSpikeEnv = Readonly<Record<string, string | undefined>>;

export type OneDriveSpikePublicConfig = {
  enabled: boolean;
  readWriteClientId: string;
  appFolderClientId: string;
  sharePointOrigin: string | null;
  devMock: boolean;
};

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const SHAREPOINT_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:-my)?\.sharepoint(?:-df)?\.com$/i;

function isTruthy(value: string | undefined): boolean {
  return TRUTHY.has((value ?? "").trim().toLowerCase());
}

function isVercelProduction(env: OneDriveSpikeEnv): boolean {
  return (env.VERCEL_ENV ?? "").trim().toLowerCase() === "production";
}

function trimClientId(value: string | undefined): string {
  return (value ?? "").trim();
}

function safeDevMockEnabled(env: OneDriveSpikeEnv): boolean {
  return devMockForbiddenReason(env) === null && devMockEnabled(env);
}

/**
 * Validates and normalizes a tenant SharePoint/OneDrive origin (e.g.
 * `https://contoso-my.sharepoint.com`). Refuses non-https, credentials,
 * non-default ports, extra paths/queries/hashes, and non-SharePoint hosts.
 */
export function normalizeSpikeSharePointOrigin(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash) return null;
  if (!SHAREPOINT_HOST_PATTERN.test(url.hostname)) return null;
  return url.origin;
}

export function spikeSharePointOrigin(env: OneDriveSpikeEnv = process.env): string | null {
  return normalizeSpikeSharePointOrigin(env.MICROSOFT_SPIKE_SHAREPOINT_HOST);
}

/**
 * Always disabled on Vercel production (`VERCEL_ENV=production`). Elsewhere,
 * enabled by `PAGEFIRST_ONEDRIVE_SPIKE`, either spike client ID, or local dev-mock.
 */
export function oneDriveSpikeEnabled(env: OneDriveSpikeEnv = process.env): boolean {
  if (isVercelProduction(env)) return false;
  if (isTruthy(env.PAGEFIRST_ONEDRIVE_SPIKE)) return true;
  if (trimClientId(env.MICROSOFT_SPIKE_CLIENT_ID) || trimClientId(env.MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER)) {
    return true;
  }
  return safeDevMockEnabled(env);
}

export function getOneDriveSpikeConfig(env: OneDriveSpikeEnv = process.env): OneDriveSpikePublicConfig {
  return {
    enabled: oneDriveSpikeEnabled(env),
    readWriteClientId: trimClientId(env.MICROSOFT_SPIKE_CLIENT_ID),
    appFolderClientId: trimClientId(env.MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER),
    sharePointOrigin: spikeSharePointOrigin(env),
    devMock: safeDevMockEnabled(env),
  };
}
