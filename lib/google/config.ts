/** True only when both Google OAuth credentials are present. Never log them. */
export function googleConfigured(): boolean {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  return typeof id === "string" && id.length > 0 && typeof secret === "string" && secret.length > 0;
}

/**
 * Why Picker env vars cannot be handed to the browser. `missing` means the
 * feature is off; the other codes are set-but-unusable values.
 */
export type PickerConfigProblem =
  | "missing"
  | "api_key_quoted"
  | "api_key_client_id"
  | "api_key_format"
  | "project_number_quoted"
  | "project_number";

export type PickerConfigRead =
  | { ok: true; apiKey: string; appId: string }
  | { ok: false; problem: PickerConfigProblem; error: string };

/** Browser API keys are `AIza` plus letters, digits, underscores, and hyphens. */
const API_KEY = /^AIza[A-Za-z0-9_-]{10,}$/;
/** Cloud project numbers are digits. Project ids are strings and are not the Picker app id. */
const PROJECT_NUMBER = /^\d{6,20}$/;

/**
 * Reads `GOOGLE_PICKER_API_KEY` and `GOOGLE_CLOUD_PROJECT_NUMBER`.
 * A quoted value, an OAuth client id, or anything that is not an `AIza…` key
 * is rejected here so the browser never opens Google's "invalid developer key" dialog.
 * The returned strings are safe to send to the signed-in caller; do not log them.
 */
export function readPickerConfig(): PickerConfigRead {
  const apiKey = process.env.GOOGLE_PICKER_API_KEY?.trim() ?? "";
  const appId = process.env.GOOGLE_CLOUD_PROJECT_NUMBER?.trim() ?? "";
  if (!apiKey || !appId) {
    return { ok: false, problem: "missing", error: "The Google Picker is not configured." };
  }
  const key = apiKeyProblem(apiKey);
  if (key) return key;
  const project = projectNumberProblem(appId);
  if (project) return project;
  return { ok: true, apiKey, appId };
}

/** Valid Picker credentials, or null when the feature is off or the values are unusable. */
export function pickerConfig(): { apiKey: string; appId: string } | null {
  const read = readPickerConfig();
  return read.ok ? { apiKey: read.apiKey, appId: read.appId } : null;
}

/**
 * True when both Picker variables are set, including when the values are
 * malformed. The button stays available so the route can explain the problem
 * instead of failing inside Google's iframe.
 */
export function pickerOffered(): boolean {
  const apiKey = process.env.GOOGLE_PICKER_API_KEY?.trim() ?? "";
  const appId = process.env.GOOGLE_CLOUD_PROJECT_NUMBER?.trim() ?? "";
  return apiKey.length > 0 && appId.length > 0;
}

function apiKeyProblem(apiKey: string): PickerConfigRead | null {
  if (apiKey.includes('"') || apiKey.includes("'")) {
    return {
      ok: false,
      problem: "api_key_quoted",
      error: "GOOGLE_PICKER_API_KEY includes quotation marks. Set the raw browser API key with no quotes.",
    };
  }
  if (isGoogleOAuthClientHost(apiKey)) {
    return {
      ok: false,
      problem: "api_key_client_id",
      error: "GOOGLE_PICKER_API_KEY looks like an OAuth client id. Use a browser API key that starts with AIza.",
    };
  }
  if (!API_KEY.test(apiKey)) {
    return {
      ok: false,
      problem: "api_key_format",
      error: "GOOGLE_PICKER_API_KEY must be an unquoted browser API key starting with AIza.",
    };
  }
  return null;
}

/**
 * OAuth client ids are hosts under apps.googleusercontent.com. The host is
 * parsed so a lookalike string that only contains that name is not treated
 * as a client id.
 */
function isGoogleOAuthClientHost(value: string): boolean {
  let host: string;
  try {
    host = new URL(value.includes("://") ? value : `https://${value}`).hostname;
  } catch {
    return false;
  }
  return host === "apps.googleusercontent.com" || host.endsWith(".apps.googleusercontent.com");
}

function projectNumberProblem(appId: string): PickerConfigRead | null {
  if (appId.includes('"') || appId.includes("'")) {
    return {
      ok: false,
      problem: "project_number_quoted",
      error: "GOOGLE_CLOUD_PROJECT_NUMBER includes quotation marks. Set the numeric project number with no quotes.",
    };
  }
  if (!PROJECT_NUMBER.test(appId)) {
    return {
      ok: false,
      problem: "project_number",
      error: "GOOGLE_CLOUD_PROJECT_NUMBER must be the numeric Cloud project number (the Picker app id), not the project id.",
    };
  }
  return null;
}
