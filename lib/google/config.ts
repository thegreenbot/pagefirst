/** True only when both Google OAuth credentials are present. Never log them. */
export function googleConfigured(): boolean {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  return typeof id === "string" && id.length > 0 && typeof secret === "string" && secret.length > 0;
}

type Env = Readonly<Record<string, string | undefined>>;

export type PickerConfigRead =
  | { state: "off" }
  | { state: "invalid"; message: string }
  | { state: "ready"; apiKey: string; appId: string };

// Browser API keys are `AIza` plus a URL-safe token. OAuth client IDs are a different credential.
const API_KEY = /^AIza[A-Za-z0-9_-]{26,124}$/;
const PROJECT_NUMBER = /^[0-9]{1,20}$/;

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function quoted(value: string): boolean {
  if (value.length < 2) return false;
  const first = value[0];
  const last = value[value.length - 1];
  return (first === "\"" || first === "'") && last === first;
}

/** True when the value's host is apps.googleusercontent.com, the OAuth client id suffix. */
function oauthClientId(value: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(`https://${value}`).hostname;
  } catch {
    return false;
  }
  const labels = hostname.split(".");
  const count = labels.length;
  return count >= 3 && labels[count - 3] === "apps" && labels[count - 2] === "googleusercontent" && labels[count - 1] === "com";
}

function apiKeyMessage(value: string): string | null {
  if (!value) return "Set GOOGLE_PICKER_API_KEY to the browser API key (AIza…). Do not use an OAuth client ID.";
  if (quoted(value)) {
    const inner = value.slice(1, -1).trim();
    if (oauthClientId(inner)) {
      return "GOOGLE_PICKER_API_KEY is a quoted OAuth client ID. Set the browser API key (AIza…) with no surrounding quotes. Put the OAuth client ID in GOOGLE_CLIENT_ID.";
    }
    return "GOOGLE_PICKER_API_KEY is wrapped in quotes. Set the browser API key (AIza…) with no surrounding quotes.";
  }
  if (oauthClientId(value)) {
    return "GOOGLE_PICKER_API_KEY is an OAuth client ID. Set the browser API key (AIza…) instead. Put the OAuth client ID in GOOGLE_CLIENT_ID.";
  }
  if (!API_KEY.test(value)) {
    return "GOOGLE_PICKER_API_KEY must be a browser API key starting with AIza, not an OAuth client ID or a quoted value.";
  }
  return null;
}

function projectMessage(value: string): string | null {
  if (!value) return "Set GOOGLE_CLOUD_PROJECT_NUMBER to the numeric Cloud project number (digits only) for the project that owns the Picker API key.";
  if (quoted(value)) return "GOOGLE_CLOUD_PROJECT_NUMBER is wrapped in quotes. Set the numeric Cloud project number with no surrounding quotes.";
  if (!PROJECT_NUMBER.test(value)) return "GOOGLE_CLOUD_PROJECT_NUMBER must be the numeric Cloud project number (digits only), not a project id.";
  return null;
}

/**
 * Picker settings from the environment. Both variables unset means the picker
 * stays off. A set but unusable value (quoted, an OAuth client ID, a non-numeric
 * project number) is invalid: the message names the fix and never includes the value.
 */
export function readPickerConfig(env: Env = process.env): PickerConfigRead {
  const apiKey = trimmed(env.GOOGLE_PICKER_API_KEY);
  const appId = trimmed(env.GOOGLE_CLOUD_PROJECT_NUMBER);
  if (!apiKey && !appId) return { state: "off" };
  const problems = [apiKeyMessage(apiKey), projectMessage(appId)].filter((problem): problem is string => problem !== null);
  if (problems.length > 0) return { state: "invalid", message: problems.join(" ") };
  return { state: "ready", apiKey, appId };
}

/** Valid picker settings, or null when the picker is off or misconfigured. Never log the key. */
export function pickerConfig(env: Env = process.env): { apiKey: string; appId: string } | null {
  const read = readPickerConfig(env);
  return read.state === "ready" ? { apiKey: read.apiKey, appId: read.appId } : null;
}

/** True when an operator set picker env vars, including values the route will reject. */
export function pickerOffered(env: Env = process.env): boolean {
  return readPickerConfig(env).state !== "off";
}
