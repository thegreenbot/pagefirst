/**
 * Pure browser- and Node-safe protocol helpers for the OneDrive staging spike (#324).
 * No Node-only imports: shared by the client spike panel and Node unit tests.
 */

export const MICROSOFT_CONSUMER_TENANT_ID = "9188040d-6c67-4c5b-b112-36a304b66dad";
export const MICROSOFT_COMMON_AUTHORIZE_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
export const MICROSOFT_COMMON_TOKEN_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/token";

export const ONEDRIVE_PERSONAL_PICKER_ORIGIN = "https://onedrive.live.com";
export const ONEDRIVE_PERSONAL_PICKER_URL = "https://onedrive.live.com/picker";

export const SPIKE_SCOPES_READWRITE = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "User.Read",
  "Files.ReadWrite",
] as const;

export const SPIKE_SCOPES_APPFOLDER = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "User.Read",
  "Files.ReadWrite.AppFolder",
] as const;

export const SPIKE_PICKER_PERSONAL_SCOPES = ["OneDrive.ReadWrite"] as const;

export type MicrosoftAccountType = "personal" | "work_or_school" | "unknown";

export type DecodedJwtToken =
  | { format: "jwt"; header: Record<string, unknown>; payload: Record<string, unknown> }
  | { format: "jwe"; header: Record<string, unknown> }
  | { format: "opaque" };

export type SpikeIdComparison = {
  id: string;
  oneDriveValid: boolean;
  googleValid: boolean;
  containsBang: boolean;
};

export type PickerV8Options = {
  sdk: "8.0";
  entry: { sharePoint: { byPath: { list: string } } } | { oneDrive: Record<string, never> };
  authentication: Record<string, never>;
  messaging: { origin: string; channelId: string };
  typesAndSources: { mode: "files"; pivots: { oneDrive: true } };
  selection: { mode: "single" };
};

export type Step3Record = {
  accountType: MicrosoftAccountType;
  scopeSet: "Files.ReadWrite" | "Files.ReadWrite.AppFolder";
  issuer: string;
  tenantId: string;
  consentUx: string;
  refreshResult: string;
  existingFileAccess: string;
};

export type Step4Record = {
  accountType: MicrosoftAccountType;
  pickedId: string;
  oneDriveValid: boolean;
  googleValid: boolean;
  containsBang: boolean;
  pickerTokenAud: string;
  pickerTokenScp: string;
  graphTokenAud: string;
  graphTokenScp: string;
  cspViolations: string[];
  popupResult?: string;
};

export type Step5Record = {
  accountType: MicrosoftAccountType;
  tagsKept: string;
  altPreserved: string;
  imagePreserved: string;
  simplePutStale: string;
  simplePutFresh: string;
  uploadSessionStaleAtCreate: string;
  uploadSessionMidEdit: string;
};

export type SpikeReportInput = {
  step3: Step3Record[];
  step4: Step4Record[];
  step5: Step5Record[];
  decision?: string;
  recommendedScopeSet?: string;
  recommendedWritePath?: string;
  sharePointOrigin?: string | null;
  notes?: string;
};

const ONEDRIVE_ID_PATTERN = /^[A-Za-z0-9!._-]{1,200}$/;
const GOOGLE_SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;
const TENANT_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

function decodeBase64UrlToUtf8(segment: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function parseJsonObject(segment: string): Record<string, unknown> | null {
  const decoded = decodeBase64UrlToUtf8(segment);
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(decoded);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Safely decodes a JWT (3 segments) or JWE header (5 segments) for inspection.
 * Returns `{ format: "opaque" }` for consumer opaque tokens or malformed input.
 */
export function decodeJwtToken(token: string): DecodedJwtToken {
  if (typeof token !== "string" || token.length === 0) return { format: "opaque" };
  const parts = token.split(".");
  if (parts.length === 3) {
    const header = parseJsonObject(parts[0]);
    const payload = parseJsonObject(parts[1]);
    if (header && payload) return { format: "jwt", header, payload };
    return { format: "opaque" };
  }
  if (parts.length === 5) {
    const header = parseJsonObject(parts[0]);
    if (header) return { format: "jwe", header };
    return { format: "opaque" };
  }
  return { format: "opaque" };
}

export function classifyMicrosoftAccount(tid: string | null | undefined): MicrosoftAccountType {
  if (typeof tid !== "string") return "unknown";
  const trimmed = tid.trim();
  if (!trimmed || !TENANT_ID_PATTERN.test(trimmed)) return "unknown";
  if (trimmed.toLowerCase() === MICROSOFT_CONSUMER_TENANT_ID) return "personal";
  return "work_or_school";
}

/**
 * Compares a candidate file ID against OneDrive rules (`lib/onedrive/ids.ts`, allows `!`)
 * and Google rules (`isSafeId` in `lib/page/types.ts`, rejects `!` and `.`).
 */
export function compareSpikeItemId(id: string): SpikeIdComparison {
  const oneDriveValid =
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 200 &&
    id !== "." &&
    !id.includes("..") &&
    ONEDRIVE_ID_PATTERN.test(id);
  const googleValid = typeof id === "string" && GOOGLE_SAFE_ID_PATTERN.test(id);
  return {
    id,
    oneDriveValid,
    googleValid,
    containsBang: typeof id === "string" && id.includes("!"),
  };
}

export function buildPickerV8Config(input: {
  accountType: MicrosoftAccountType;
  origin: string;
  channelId: string;
  listUrl?: string;
}): PickerV8Options {
  const entry =
    input.accountType === "work_or_school" && input.listUrl
      ? { sharePoint: { byPath: { list: input.listUrl } } }
      : { oneDrive: {} };
  return {
    sdk: "8.0",
    entry,
    authentication: {},
    messaging: {
      origin: input.origin,
      channelId: input.channelId,
    },
    typesAndSources: {
      mode: "files",
      pivots: { oneDrive: true },
    },
    selection: {
      mode: "single",
    },
  };
}

export function buildPickerV8ActionUrl(input: {
  accountType: MicrosoftAccountType;
  sharePointOrigin?: string | null;
  options: PickerV8Options;
  locale?: string;
}): { actionUrl: string; expectedOrigin: string } {
  const query = new URLSearchParams({
    filePicker: JSON.stringify(input.options),
    locale: input.locale ?? "en-us",
  });
  if (input.accountType === "work_or_school") {
    const rawOrigin = input.sharePointOrigin?.trim();
    if (!rawOrigin) {
      throw new Error("A SharePoint/OneDrive origin (https://<tenant>-my.sharepoint.com) is required for Work/School Picker v8.");
    }
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new Error("SharePoint/OneDrive origin must be a clean https origin.");
    }
    const expectedOrigin = parsed.origin;
    return {
      actionUrl: `${expectedOrigin}/_layouts/15/FilePicker.aspx?${query.toString()}`,
      expectedOrigin,
    };
  }
  return {
    actionUrl: `${ONEDRIVE_PERSONAL_PICKER_URL}?${query.toString()}`,
    expectedOrigin: ONEDRIVE_PERSONAL_PICKER_ORIGIN,
  };
}

/**
 * Enforces every handshake invariant before sending a token over the Picker MessagePort (#347):
 * exact origin match, window source match, `type === "initialize"`, matching channelId, and port present.
 */
export function isTrustedPickerInitialize(input: {
  eventOrigin: string;
  expectedOrigin: string;
  sourceMatchesWindow: boolean;
  data: unknown;
  expectedChannelId: string;
  hasPort: boolean;
}): boolean {
  if (!input.expectedOrigin || input.eventOrigin !== input.expectedOrigin) return false;
  if (!input.sourceMatchesWindow) return false;
  if (!input.hasPort) return false;
  if (!input.expectedChannelId) return false;
  if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) return false;
  const payload = input.data as { type?: unknown; channelId?: unknown };
  return payload.type === "initialize" && payload.channelId === input.expectedChannelId;
}

function cell(value: string | boolean | undefined): string {
  const raw = value === undefined ? "—" : String(value);
  return raw.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim() || "—";
}

function formatAccount(accountType: MicrosoftAccountType): string {
  if (accountType === "personal") return "Personal";
  if (accountType === "work_or_school") return "Work/School";
  return "Unknown";
}

export function formatSpikeMarkdownReport(input: SpikeReportInput): string {
  const lines: string[] = [
    "## OneDrive Staging Spike Findings (#324)",
    "",
    `- **Decision:** ${input.decision?.trim() || "pending"}`,
    `- **Recommended scope set:** ${input.recommendedScopeSet?.trim() || "pending"}`,
    `- **Recommended write path:** ${input.recommendedWritePath?.trim() || "pending"}`,
    `- **Work/School OneDrive origin:** ${input.sharePointOrigin?.trim() || "not recorded"}`,
    "",
    "### Step 3 — Sign-in, Refresh & Consent (#346)",
    "",
    "| Account | Scope set | Issuer / `tid` | Consent UX | Refresh | Existing `seed.docx` GET |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  if (input.step3.length === 0) {
    lines.push("| — | — | — | — | — | — |");
  } else {
    for (const row of input.step3) {
      const issTid = row.issuer || row.tenantId ? `${row.issuer} (\`${row.tenantId}\`)` : "—";
      lines.push(
        `| ${formatAccount(row.accountType)} | \`${row.scopeSet}\` | ${cell(issTid)} | ${cell(row.consentUx)} | ${cell(row.refreshResult)} | ${cell(row.existingFileAccess)} |`,
      );
    }
  }

  lines.push(
    "",
    "### Step 4 — Picker v8 & CSP (#347)",
    "",
    "| Account | Picked ID | `!`? | OneDrive valid | Google `isSafeId` | Picker `aud` / `scp` | Graph `aud` / `scp` | CSP violations | Popup (COOP) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  if (input.step4.length === 0) {
    lines.push("| — | — | — | — | — | — | — | — | — |");
  } else {
    for (const row of input.step4) {
      lines.push(
        `| ${formatAccount(row.accountType)} | \`${cell(row.pickedId)}\` | ${row.containsBang ? "yes" : "no"} | ${row.oneDriveValid ? "yes" : "no"} | ${row.googleValid ? "yes" : "no"} | ${cell(`${row.pickerTokenAud} / ${row.pickerTokenScp}`)} | ${cell(`${row.graphTokenAud} / ${row.graphTokenScp}`)} | ${cell(row.cspViolations.length ? row.cspViolations.join("; ") : "none")} | ${cell(row.popupResult)} |`,
      );
    }
  }

  lines.push(
    "",
    "### Step 5 — Word Round-Trip & Stale-eTag Writes (#348)",
    "",
    "| Account | Tags kept | Alt text | Image | Simple PUT stale | Simple PUT fresh | Upload session stale (create) | Upload session mid-edit |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  if (input.step5.length === 0) {
    lines.push("| — | — | — | — | — | — | — | — |");
  } else {
    for (const row of input.step5) {
      lines.push(
        `| ${formatAccount(row.accountType)} | ${cell(row.tagsKept)} | ${cell(row.altPreserved)} | ${cell(row.imagePreserved)} | ${cell(row.simplePutStale)} | ${cell(row.simplePutFresh)} | ${cell(row.uploadSessionStaleAtCreate)} | ${cell(row.uploadSessionMidEdit)} |`,
      );
    }
  }

  lines.push(
    "",
    "### CSP & Header Changes Needed",
    "",
    `- \`frame-src\`: \`https://onedrive.live.com\`${input.sharePointOrigin ? ` and \`${input.sharePointOrigin}\`` : ""}`,
    `- \`form-action\`: \`'self' https://onedrive.live.com\`${input.sharePointOrigin ? ` and \`${input.sharePointOrigin}\`` : ""}`,
    `- \`connect-src\`: \`https://login.microsoftonline.com https://graph.microsoft.com\`${input.sharePointOrigin ? ` and \`${input.sharePointOrigin}\`` : ""}`,
  );

  if (input.notes?.trim()) {
    lines.push("", "### Notes", "", input.notes.trim());
  }

  return lines.join("\n");
}
