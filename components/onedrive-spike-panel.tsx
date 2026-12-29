"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OneDriveSpikePublicConfig } from "@/lib/onedrive/spike-config";
import {
  buildPickerV8ActionUrl,
  buildPickerV8Config,
  classifyMicrosoftAccount,
  compareSpikeItemId,
  decodeJwtToken,
  formatSpikeMarkdownReport,
  isTrustedPickerInitialize,
  MICROSOFT_COMMON_AUTHORIZE_URL,
  MICROSOFT_COMMON_TOKEN_URL,
  SPIKE_PICKER_PERSONAL_SCOPES,
  SPIKE_SCOPES_APPFOLDER,
  SPIKE_SCOPES_READWRITE,
  type DecodedJwtToken,
  type MicrosoftAccountType,
  type SpikeIdComparison,
  type Step3Record,
  type Step4Record,
  type Step5Record,
} from "@/lib/onedrive/spike-protocol";

type ScopeSet = "Files.ReadWrite" | "Files.ReadWrite.AppFolder";

type TokenBundle = {
  accessToken: string;
  idToken?: string;
  refreshToken?: string;
  scope?: string;
  expiresIn?: number;
  obtainedAt: string;
};

type PendingOAuth = {
  state: string;
  verifier: string;
  scopeSet: ScopeSet;
  clientId: string;
  redirectUri: string;
  mode: "graph" | "picker";
  requestedScopes: string[];
};

type SelfCheckResult = {
  ok: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
};

type DocxVerification = {
  passed: boolean;
  foundTags: string[];
  missingTags: string[];
  extraTags: string[];
  allExpectedTagsPresent: boolean;
  hasTrackedChanges: boolean;
  texts: string[];
  altFound: string | null;
  altPreserved: boolean;
  imagePresent: boolean;
  imageTarget: string | null;
  imageSha256: string | null;
  imageBytesExactMatch: boolean;
  parseDocxResult: { ok: true; nodeCount: number; mediaCount: number; title: string } | { ok: false; error: string };
};

type DriveItemInfo = {
  id: string;
  name?: string;
  eTag?: string;
  cTag?: string;
  size?: number;
  lastModifiedDateTime?: string;
  webUrl?: string;
};

const STORAGE_PENDING_KEY = "pf_onedrive_spike_pending";
const STORAGE_OVERRIDES_KEY = "pf_onedrive_spike_overrides";
const STORAGE_GRAPH_KEY = "pf_onedrive_spike_graph_token";
const STORAGE_PICKER_KEY = "pf_onedrive_spike_picker_token";
const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function generateBrowserPkce(): Promise<{ verifier: string; challenge: string }> {
  const random = new Uint8Array(32);
  window.crypto.getRandomValues(random);
  const verifier = toBase64Url(random);
  const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

function summarizeClaims(decoded: DecodedJwtToken | null): {
  format: string;
  iss: string;
  tid: string;
  oidOrSub: string;
  aud: string;
  scp: string;
  exp: string;
  email: string;
} {
  if (!decoded) {
    return { format: "none", iss: "", tid: "", oidOrSub: "", aud: "", scp: "", exp: "", email: "" };
  }
  if (decoded.format !== "jwt") {
    return { format: decoded.format, iss: "—", tid: "—", oidOrSub: "—", aud: decoded.format, scp: "—", exp: "—", email: "—" };
  }
  const p = decoded.payload;
  const expNum = typeof p.exp === "number" ? new Date(p.exp * 1000).toISOString() : "";
  return {
    format: "jwt",
    iss: typeof p.iss === "string" ? p.iss : "",
    tid: typeof p.tid === "string" ? p.tid : "",
    oidOrSub: typeof p.oid === "string" ? p.oid : typeof p.sub === "string" ? p.sub : "",
    aud: typeof p.aud === "string" ? p.aud : "",
    scp: typeof p.scp === "string" ? p.scp : "",
    exp: expNum,
    email: typeof p.email === "string" ? p.email : typeof p.preferred_username === "string" ? p.preferred_username : "",
  };
}

function readJsonStorage<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    if (value == null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // sessionStorage unavailable
  }
}

function formatHttpSnippet(status: number, body: unknown): string {
  if (typeof body === "string") return `HTTP ${status}: ${body.slice(0, 240)}`;
  if (body && typeof body === "object") {
    const err = (body as { error?: { code?: string; message?: string } }).error;
    if (err?.code || err?.message) {
      return `HTTP ${status} (${err.code ?? "error"}): ${(err.message ?? "").slice(0, 240)}`;
    }
  }
  return `HTTP ${status}`;
}

export function OneDriveSpikePanel({ config }: { config: OneDriveSpikePublicConfig }) {
  const [origin, setOrigin] = useState("");
  const [rwClientOverride, setRwClientOverride] = useState("");
  const [afClientOverride, setAfClientOverride] = useState("");
  const [spOriginOverride, setSpOriginOverride] = useState("");
  const [listUrl, setListUrl] = useState("");
  const [copiedNote, setCopiedNote] = useState<string | null>(null);

  // Local self-check state
  const [selfCheck, setSelfCheck] = useState<SelfCheckResult | null>(null);
  const [selfCheckBusy, setSelfCheckBusy] = useState(false);

  // Step 3 auth state
  const [scopeSet, setScopeSet] = useState<ScopeSet>("Files.ReadWrite");
  const [promptMode, setPromptMode] = useState<"" | "consent" | "select_account">("");
  const [graphBundle, setGraphBundle] = useState<TokenBundle | null>(null);
  const [pickerBundle, setPickerBundle] = useState<TokenBundle | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<string>("not tested");
  const [consentNote, setConsentNote] = useState<string>("");
  const [seedGetResult, setSeedGetResult] = useState<string>("not tested");
  const [driveDiscovery, setDriveDiscovery] = useState<string>("");
  const [authBusy, setAuthBusy] = useState(false);

  // Step 4 Picker v8 state
  const [cspViolations, setCspViolations] = useState<string[]>([]);
  const [pickerActive, setPickerActive] = useState(false);
  const [pickerActionUrl, setPickerActionUrl] = useState("");
  const [pickerExpectedOrigin, setPickerExpectedOrigin] = useState("");
  const [pickerChannelId, setPickerChannelId] = useState("");
  const [pickerLog, setPickerLog] = useState<string[]>([]);
  const [pickedMeta, setPickedMeta] = useState<string>("");
  const [pickedIdCheck, setPickedIdCheck] = useState<SpikeIdComparison | null>(null);
  const [popupResult, setPopupResult] = useState<string>("");
  const [pickerMode, setPickerMode] = useState<"iframe" | "popup">("iframe");
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerLaunchSeq, setPickerLaunchSeq] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeFormRef = useRef<HTMLFormElement>(null);
  const popupFormRef = useRef<HTMLFormElement>(null);
  const popupWindowRef = useRef<Window | null>(null);
  const activePortRef = useRef<MessagePort | null>(null);

  // Step 5 Word round-trip & stale-eTag state
  const [fixtureItem, setFixtureItem] = useState<DriveItemInfo | null>(null);
  const [baselineETag, setBaselineETag] = useState("");
  const [currentETag, setCurrentETag] = useState("");
  const [verification, setVerification] = useState<DocxVerification | null>(null);
  const [step5Log, setStep5Log] = useState<string[]>([]);
  const [simplePutStaleResult, setSimplePutStaleResult] = useState("not tested");
  const [simplePutFreshResult, setSimplePutFreshResult] = useState("not tested");
  const [sessionStaleResult, setSessionStaleResult] = useState("not tested");
  const [sessionMidEditResult, setSessionMidEditResult] = useState("not tested");
  const [uploadSessionUrl, setUploadSessionUrl] = useState("");
  const [deferCommit, setDeferCommit] = useState(false);
  const [step5Busy, setStep5Busy] = useState(false);

  // Step 6 Report state
  const [step3Rows, setStep3Rows] = useState<Step3Record[]>([]);
  const [step4Rows, setStep4Rows] = useState<Step4Record[]>([]);
  const [step5Rows, setStep5Rows] = useState<Step5Record[]>([]);
  const [decision, setDecision] = useState("pending");
  const [recommendedScopeSet, setRecommendedScopeSet] = useState("Files.ReadWrite");
  const [recommendedWritePath, setRecommendedWritePath] = useState("pending");
  const [reportNotes, setReportNotes] = useState("");

  const effectiveRwClientId = rwClientOverride.trim() || config.readWriteClientId;
  const effectiveAfClientId = afClientOverride.trim() || config.appFolderClientId;
  const effectiveClientId = scopeSet === "Files.ReadWrite" ? effectiveRwClientId : effectiveAfClientId;
  const effectiveSpOrigin = spOriginOverride.trim() || config.sharePointOrigin || "";
  const redirectUri = origin ? `${origin}/onedrive-spike` : "";

  const decodedId = useMemo(
    () => (graphBundle?.idToken ? decodeJwtToken(graphBundle.idToken) : null),
    [graphBundle],
  );
  const decodedGraphAccess = useMemo(
    () => (graphBundle?.accessToken ? decodeJwtToken(graphBundle.accessToken) : null),
    [graphBundle],
  );
  const decodedPickerAccess = useMemo(
    () => (pickerBundle?.accessToken ? decodeJwtToken(pickerBundle.accessToken) : null),
    [pickerBundle],
  );

  const idClaims = useMemo(() => summarizeClaims(decodedId), [decodedId]);
  const graphClaims = useMemo(() => summarizeClaims(decodedGraphAccess), [decodedGraphAccess]);
  const pickerClaims = useMemo(() => summarizeClaims(decodedPickerAccess), [decodedPickerAccess]);
  const accountType: MicrosoftAccountType = useMemo(
    () => classifyMicrosoftAccount(idClaims.tid || graphClaims.tid),
    [idClaims.tid, graphClaims.tid],
  );

  const pushPickerLog = useCallback((line: string) => {
    setPickerLog((prev) => [...prev.slice(-24), `${new Date().toISOString().slice(11, 19)} ${line}`]);
  }, []);

  const pushStep5Log = useCallback((line: string) => {
    setStep5Log((prev) => [...prev.slice(-24), `${new Date().toISOString().slice(11, 19)} ${line}`]);
  }, []);

  const copyText = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNote(`Copied ${label}.`);
      setTimeout(() => setCopiedNote(null), 2500);
    } catch {
      setCopiedNote(`Could not copy ${label} automatically.`);
    }
  }, []);

  // Hydrate origin, overrides, and session tokens on mount
  useEffect(() => {
    setOrigin(window.location.origin);
    const savedOverrides = readJsonStorage<{ rw?: string; af?: string; sp?: string; list?: string }>(STORAGE_OVERRIDES_KEY);
    if (savedOverrides) {
      if (savedOverrides.rw) setRwClientOverride(savedOverrides.rw);
      if (savedOverrides.af) setAfClientOverride(savedOverrides.af);
      if (savedOverrides.sp) setSpOriginOverride(savedOverrides.sp);
      if (savedOverrides.list) setListUrl(savedOverrides.list);
    }
    const savedGraph = readJsonStorage<TokenBundle>(STORAGE_GRAPH_KEY);
    if (savedGraph) setGraphBundle(savedGraph);
    const savedPicker = readJsonStorage<TokenBundle>(STORAGE_PICKER_KEY);
    if (savedPicker) setPickerBundle(savedPicker);
  }, []);

  // Persist overrides in sessionStorage only
  useEffect(() => {
    writeJsonStorage(STORAGE_OVERRIDES_KEY, {
      rw: rwClientOverride,
      af: afClientOverride,
      sp: spOriginOverride,
      list: listUrl,
    });
  }, [rwClientOverride, afClientOverride, spOriginOverride, listUrl]);

  // Listen for CSP violations (#347)
  useEffect(() => {
    const onViolation = (event: SecurityPolicyViolationEvent) => {
      const entry = `${event.effectiveDirective || event.violatedDirective} blocked ${event.blockedURI || "(inline)"}`;
      setCspViolations((prev) => (prev.includes(entry) ? prev : [...prev.slice(-19), entry]));
      pushPickerLog(`CSP violation: ${entry}`);
    };
    document.addEventListener("securitypolicyviolation", onViolation);
    return () => document.removeEventListener("securitypolicyviolation", onViolation);
  }, [pushPickerLog]);

  // Handle OAuth authorization code callback
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const error = params.get("error");
    const errorDescription = params.get("error_description");
    if (!code && !error) return;

    window.history.replaceState({}, "", window.location.pathname);

    if (error) {
      const detail = `${error}${errorDescription ? `: ${errorDescription}` : ""}`;
      setAuthError(detail);
      if (detail.includes("AADSTS65001")) {
        setConsentNote("admin approval required (AADSTS65001)");
      }
      return;
    }

    const pending = readJsonStorage<PendingOAuth>(STORAGE_PENDING_KEY);
    writeJsonStorage(STORAGE_PENDING_KEY, null);
    if (!pending || !state || pending.state !== state) {
      setAuthError("OAuth state mismatch or missing PKCE verifier in sessionStorage.");
      return;
    }

    setScopeSet(pending.scopeSet);
    setAuthBusy(true);
    setAuthError(null);
    void (async () => {
      try {
        const res = await fetch(MICROSOFT_COMMON_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: pending.clientId,
            grant_type: "authorization_code",
            code: code!,
            redirect_uri: pending.redirectUri,
            code_verifier: pending.verifier,
            scope: pending.requestedScopes.join(" "),
          }),
        });
        const data = (await res.json()) as {
          access_token?: string;
          id_token?: string;
          refresh_token?: string;
          scope?: string;
          expires_in?: number;
          error?: string;
          error_description?: string;
        };
        if (!res.ok || !data.access_token) {
          throw new Error(data.error_description || data.error || `Token exchange failed (HTTP ${res.status}).`);
        }
        const bundle: TokenBundle = {
          accessToken: data.access_token,
          idToken: data.id_token,
          refreshToken: data.refresh_token,
          scope: data.scope,
          expiresIn: data.expires_in,
          obtainedAt: new Date().toISOString(),
        };
        if (pending.mode === "picker") {
          setPickerBundle(bundle);
          writeJsonStorage(STORAGE_PICKER_KEY, bundle);
          pushPickerLog("Picker token acquired via PKCE redirect.");
        } else {
          setGraphBundle(bundle);
          writeJsonStorage(STORAGE_GRAPH_KEY, bundle);
          setRefreshStatus("ready (refresh_token present: " + (data.refresh_token ? "yes" : "no") + ")");
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : "OAuth token exchange failed.");
      } finally {
        setAuthBusy(false);
      }
    })();
  }, [pushPickerLog]);

  // Listen for Picker v8 MessageChannel initialize handshake (#347)
  useEffect(() => {
    if (!pickerActive || !pickerExpectedOrigin || !pickerChannelId) return;

    const onMessage = (event: MessageEvent) => {
      const targetWindow =
        pickerMode === "iframe" ? iframeRef.current?.contentWindow : popupWindowRef.current;
      const hasPort = Boolean(event.ports && event.ports[0]);
      const trusted = isTrustedPickerInitialize({
        eventOrigin: event.origin,
        expectedOrigin: pickerExpectedOrigin,
        sourceMatchesWindow: Boolean(targetWindow && event.source === targetWindow),
        data: event.data,
        expectedChannelId: pickerChannelId,
        hasPort,
      });
      if (!trusted) {
        if (event.data && typeof event.data === "object" && (event.data as { type?: unknown }).type === "initialize") {
          pushPickerLog(`Rejected untrusted initialize from origin=${event.origin} sourceMatch=${Boolean(targetWindow && event.source === targetWindow)}`);
        }
        return;
      }

      const port = event.ports[0];
      activePortRef.current?.close();
      activePortRef.current = port;
      pushPickerLog(`Trusted initialize accepted from ${event.origin}; activating channel.`);

      port.addEventListener("message", async (channelEvent: MessageEvent) => {
        const payload = channelEvent.data as {
          type?: string;
          id?: string;
          data?: {
            notification?: string;
            command?: string;
            items?: { id?: string; name?: string; parentReference?: { driveId?: string }; "@sharePoint.endpoint"?: string }[];
          };
        };
        if (payload?.type === "notification") {
          pushPickerLog(`notification: ${payload.data?.notification ?? JSON.stringify(payload.data)}`);
          return;
        }
        if (payload?.type !== "command" || !payload.id) return;
        port.postMessage({ type: "acknowledge", id: payload.id });
        const cmd = payload.data?.command;
        if (cmd === "authenticate") {
          const tokenToSend = pickerBundle?.accessToken || graphBundle?.accessToken || "";
          if (!tokenToSend) {
            port.postMessage({
              type: "result",
              id: payload.id,
              data: { result: "error", error: { code: "unableToObtainToken", message: "No Picker or Graph token available." } },
            });
            pushPickerLog("authenticate failed: no token available.");
            return;
          }
          port.postMessage({ type: "result", id: payload.id, data: { result: "token", token: tokenToSend } });
          pushPickerLog(`authenticate replied using ${pickerBundle ? "picker" : "graph"} token.`);
        } else if (cmd === "pick") {
          const item = payload.data?.items?.[0];
          const pickedId = item?.id ?? "";
          setPickedIdCheck(compareSpikeItemId(pickedId));
          setPickedMeta(
            JSON.stringify(
              {
                id: item?.id,
                name: item?.name,
                driveId: item?.parentReference?.driveId,
                endpoint: item?.["@sharePoint.endpoint"],
              },
              null,
              2,
            ),
          );
          if (pickerMode === "popup") setPopupResult("picked successfully");
          pushPickerLog(`pick received item id=${pickedId}`);
          port.postMessage({ type: "result", id: payload.id, data: { result: "success" } });
        } else if (cmd === "close") {
          pushPickerLog("close command received.");
          setPickerActive(false);
          if (pickerMode === "popup") {
            try {
              popupWindowRef.current?.close();
            } catch {
              // ignore COOP close errors
            }
          }
        } else {
          port.postMessage({
            type: "result",
            id: payload.id,
            data: { result: "error", error: { code: "unsupportedCommand", message: String(cmd) } },
          });
          pushPickerLog(`unsupported command: ${String(cmd)}`);
        }
      });
      port.start();
      port.postMessage({ type: "activate" });
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      activePortRef.current?.close();
      activePortRef.current = null;
    };
  }, [pickerActive, pickerExpectedOrigin, pickerChannelId, pickerMode, pickerBundle, graphBundle, pushPickerLog]);

  async function runSelfCheck() {
    setSelfCheckBusy(true);
    try {
      const res = await fetch("/api/onedrive-spike/self-check", { cache: "no-store" });
      const data = (await res.json()) as SelfCheckResult;
      setSelfCheck(data);
    } catch (err) {
      setSelfCheck({ ok: false, checks: [{ name: "request", ok: false, detail: err instanceof Error ? err.message : "Failed" }] });
    } finally {
      setSelfCheckBusy(false);
    }
  }

  async function startPkceSignIn(mode: "graph" | "picker", customScopes?: string[]) {
    setAuthError(null);
    const clientId = mode === "picker" ? effectiveRwClientId || effectiveClientId : effectiveClientId;
    if (!clientId) {
      setAuthError(`Missing client ID for ${scopeSet}. Configure env vars or paste an override above.`);
      return;
    }
    if (!redirectUri) {
      setAuthError("Waiting for window origin.");
      return;
    }
    const scopes =
      customScopes ??
      (scopeSet === "Files.ReadWrite" ? [...SPIKE_SCOPES_READWRITE] : [...SPIKE_SCOPES_APPFOLDER]);
    const { verifier, challenge } = await generateBrowserPkce();
    const state = window.crypto.randomUUID();
    const pending: PendingOAuth = { state, verifier, scopeSet, clientId, redirectUri, mode, requestedScopes: scopes };
    writeJsonStorage(STORAGE_PENDING_KEY, pending);

    const url = new URL(MICROSOFT_COMMON_AUTHORIZE_URL);
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_mode", "query");
    url.searchParams.set("scope", scopes.join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    if (promptMode) url.searchParams.set("prompt", promptMode);
    window.location.assign(url.toString());
  }

  async function forceRefreshGraphToken() {
    if (!graphBundle?.refreshToken || !effectiveClientId) {
      setAuthError("Need an active refresh token and client ID to refresh.");
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    const scopes = scopeSet === "Files.ReadWrite" ? SPIKE_SCOPES_READWRITE : SPIKE_SCOPES_APPFOLDER;
    try {
      const res = await fetch(MICROSOFT_COMMON_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: effectiveClientId,
          grant_type: "refresh_token",
          refresh_token: graphBundle.refreshToken,
          scope: scopes.join(" "),
        }),
      });
      const data = (await res.json()) as {
        access_token?: string;
        id_token?: string;
        refresh_token?: string;
        scope?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };
      if (!res.ok || !data.access_token) {
        const msg = data.error_description || data.error || `HTTP ${res.status}`;
        setRefreshStatus(`failed: ${msg.slice(0, 120)}`);
        throw new Error(msg);
      }
      const next: TokenBundle = {
        accessToken: data.access_token,
        idToken: data.id_token ?? graphBundle.idToken,
        refreshToken: data.refresh_token ?? graphBundle.refreshToken,
        scope: data.scope,
        expiresIn: data.expires_in,
        obtainedAt: new Date().toISOString(),
      };
      setGraphBundle(next);
      writeJsonStorage(STORAGE_GRAPH_KEY, next);
      setRefreshStatus(`ok (${new Date().toISOString().slice(11, 19)})`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Refresh failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function acquirePickerToken() {
    const pickerScopes =
      accountType === "work_or_school"
        ? [`${effectiveSpOrigin.replace(/\/+$/, "")}/.default`]
        : [...SPIKE_PICKER_PERSONAL_SCOPES];
    if (accountType === "work_or_school" && !effectiveSpOrigin) {
      setPickerError("Enter or discover your Work/School SharePoint origin first.");
      return;
    }
    setPickerError(null);
    if (graphBundle?.refreshToken && (effectiveRwClientId || effectiveClientId)) {
      try {
        const res = await fetch(MICROSOFT_COMMON_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: effectiveRwClientId || effectiveClientId,
            grant_type: "refresh_token",
            refresh_token: graphBundle.refreshToken,
            scope: pickerScopes.join(" "),
          }),
        });
        const data = (await res.json()) as {
          access_token?: string;
          scope?: string;
          expires_in?: number;
          error?: string;
          error_description?: string;
        };
        if (res.ok && data.access_token) {
          const next: TokenBundle = {
            accessToken: data.access_token,
            scope: data.scope,
            expiresIn: data.expires_in,
            obtainedAt: new Date().toISOString(),
          };
          setPickerBundle(next);
          writeJsonStorage(STORAGE_PICKER_KEY, next);
          pushPickerLog(`Picker token refreshed for ${pickerScopes.join(" ")}.`);
          return;
        }
        pushPickerLog(`Refresh for Picker scopes failed (${data.error ?? res.status}); falling back to PKCE redirect.`);
      } catch {
        pushPickerLog("Picker token refresh errored; falling back to PKCE redirect.");
      }
    }
    await startPkceSignIn("picker", [...pickerScopes, "offline_access"]);
  }

  async function checkSeedFile() {
    if (!graphBundle?.accessToken) return;
    setAuthBusy(true);
    try {
      const res = await fetch(`${GRAPH_BASE}/me/drive/root:/pagefirst-spike/seed.docx`, {
        headers: { Authorization: `Bearer ${graphBundle.accessToken}` },
      });
      const body = (await res.json().catch(() => null)) as DriveItemInfo | null;
      setSeedGetResult(formatHttpSnippet(res.status, body) + (body?.id ? ` id=${body.id}` : ""));
    } catch (err) {
      setSeedGetResult(err instanceof Error ? err.message : "Request failed");
    } finally {
      setAuthBusy(false);
    }
  }

  async function discoverDriveHost() {
    if (!graphBundle?.accessToken) return;
    setAuthBusy(true);
    try {
      const res = await fetch(`${GRAPH_BASE}/me/drive`, {
        headers: { Authorization: `Bearer ${graphBundle.accessToken}` },
      });
      const body = (await res.json().catch(() => null)) as { webUrl?: string; driveType?: string } | null;
      if (!res.ok || !body?.webUrl) {
        setDriveDiscovery(formatHttpSnippet(res.status, body));
        return;
      }
      const discoveredOrigin = new URL(body.webUrl).origin;
      setDriveDiscovery(`driveType=${body.driveType ?? "?"} webUrl=${body.webUrl}`);
      if (discoveredOrigin.includes("sharepoint")) {
        setSpOriginOverride(discoveredOrigin);
        setListUrl(body.webUrl.replace(/\/Documents\/?$/i, ""));
      }
    } catch (err) {
      setDriveDiscovery(err instanceof Error ? err.message : "Request failed");
    } finally {
      setAuthBusy(false);
    }
  }

  useEffect(() => {
    if (pickerLaunchSeq === 0 || !pickerActive || !pickerActionUrl) return;
    if (pickerMode === "popup") {
      popupFormRef.current?.submit();
      const timer = window.setTimeout(() => {
        const popup = popupWindowRef.current;
        if (!popup) return;
        try {
          pushPickerLog(`COOP check: popup.closed=${String(popup.closed)}`);
        } catch (err) {
          setPopupResult(`COOP access error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }, 1500);
      return () => window.clearTimeout(timer);
    }
    iframeFormRef.current?.submit();
  }, [pickerLaunchSeq, pickerActive, pickerActionUrl, pickerMode, pushPickerLog]);

  function launchPicker(mode: "iframe" | "popup") {
    setPickerError(null);
    const tokenToSend = pickerBundle?.accessToken || graphBundle?.accessToken;
    if (!tokenToSend) {
      setPickerError("Sign in or acquire a Picker token first.");
      return;
    }
    try {
      const channelId = window.crypto.randomUUID();
      const options = buildPickerV8Config({
        accountType,
        origin: window.location.origin,
        channelId,
        listUrl: listUrl.trim() || undefined,
      });
      const { actionUrl, expectedOrigin } = buildPickerV8ActionUrl({
        accountType,
        sharePointOrigin: effectiveSpOrigin || null,
        options,
      });
      if (mode === "popup") {
        // Keep window.open synchronous inside the click handler so browsers do not block the popup.
        const popup = window.open("", "onedrive-picker-popup", "width=1080,height=680");
        popupWindowRef.current = popup;
        if (!popup) {
          setPopupResult("popup blocked by browser");
          setPickerError("Popup blocked by browser.");
          return;
        }
        setPopupResult(`opened (popup.closed=${String(popup.closed)})`);
      }
      setPickerMode(mode);
      setPickerChannelId(channelId);
      setPickerActionUrl(actionUrl);
      setPickerExpectedOrigin(expectedOrigin);
      setPickerActive(true);
      setPickerLaunchSeq((seq) => seq + 1);
      pushPickerLog(`Launching ${mode} Picker -> ${expectedOrigin}`);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : "Could not launch Picker.");
    }
  }

  async function uploadFixture() {
    if (!graphBundle?.accessToken) return;
    setStep5Busy(true);
    try {
      const fixtureRes = await fetch("/api/onedrive-spike/fixture", { cache: "no-store" });
      if (!fixtureRes.ok) throw new Error(`Fixture download failed (HTTP ${fixtureRes.status}).`);
      const bytes = await fixtureRes.arrayBuffer();
      const res = await fetch(`${GRAPH_BASE}/me/drive/root:/pagefirst-spike/fixture.docx:/content`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${graphBundle.accessToken}`,
          "Content-Type": DOCX_MIME,
        },
        body: bytes,
      });
      const data = (await res.json().catch(() => null)) as DriveItemInfo | null;
      if (!res.ok || !data?.id) {
        pushStep5Log(`upload failed: ${formatHttpSnippet(res.status, data)}`);
        return;
      }
      setFixtureItem(data);
      if (data.eTag) {
        setBaselineETag(data.eTag);
        setCurrentETag(data.eTag);
      }
      pushStep5Log(`Uploaded fixture.docx id=${data.id} eTag=${data.eTag ?? "?"}`);
    } catch (err) {
      pushStep5Log(`upload error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function refreshFixtureMeta() {
    if (!graphBundle?.accessToken || !fixtureItem?.id) return;
    setStep5Busy(true);
    try {
      const res = await fetch(
        `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(fixtureItem.id)}?$select=id,name,eTag,cTag,size,lastModifiedDateTime,webUrl`,
        { headers: { Authorization: `Bearer ${graphBundle.accessToken}` } },
      );
      const data = (await res.json().catch(() => null)) as DriveItemInfo | null;
      if (!res.ok || !data?.id) {
        pushStep5Log(`meta failed: ${formatHttpSnippet(res.status, data)}`);
        return;
      }
      setFixtureItem(data);
      setCurrentETag(data.eTag ?? "");
      const changed = baselineETag && data.eTag && baselineETag !== data.eTag;
      pushStep5Log(`Meta refreshed eTag=${data.eTag ?? "?"} changedFromBaseline=${String(Boolean(changed))}`);
    } catch (err) {
      pushStep5Log(`meta error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function verifyFromGraph() {
    if (!graphBundle?.accessToken || !fixtureItem?.id) return;
    setStep5Busy(true);
    try {
      const res = await fetch("/api/onedrive-spike/verify-docx", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${graphBundle.accessToken}`,
        },
        body: JSON.stringify({ itemId: fixtureItem.id }),
      });
      const data = (await res.json()) as { ok: boolean; verification?: DocxVerification; error?: string };
      if (!res.ok || !data.verification) {
        pushStep5Log(`verify failed: ${data.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setVerification(data.verification);
      pushStep5Log(`Verified DOCX passed=${data.verification.passed} tags=${data.verification.foundTags.join(",")}`);
    } catch (err) {
      pushStep5Log(`verify error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function verifyUploadedFile(file: File | undefined) {
    if (!file) return;
    setStep5Busy(true);
    try {
      const bytes = await file.arrayBuffer();
      const res = await fetch("/api/onedrive-spike/verify-docx", {
        method: "POST",
        headers: { "Content-Type": DOCX_MIME },
        body: bytes,
      });
      const data = (await res.json()) as { ok: boolean; verification?: DocxVerification; error?: string };
      if (!res.ok || !data.verification) {
        pushStep5Log(`local verify failed: ${data.error ?? `HTTP ${res.status}`}`);
        return;
      }
      setVerification(data.verification);
      pushStep5Log(`Verified local file passed=${data.verification.passed}`);
    } catch (err) {
      pushStep5Log(`local verify error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function runSimplePut(kind: "stale" | "fresh") {
    if (!graphBundle?.accessToken || !fixtureItem?.id) return;
    const eTag = kind === "stale" ? baselineETag : currentETag;
    if (!eTag) {
      pushStep5Log(`Need ${kind} eTag before PUT.`);
      return;
    }
    setStep5Busy(true);
    try {
      const fixtureRes = await fetch("/api/onedrive-spike/fixture", { cache: "no-store" });
      const bytes = await fixtureRes.arrayBuffer();
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(fixtureItem.id)}/content`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${graphBundle.accessToken}`,
          "Content-Type": DOCX_MIME,
          "If-Match": eTag,
        },
        body: bytes,
      });
      const data = (await res.json().catch(() => null)) as DriveItemInfo | null;
      const summary = formatHttpSnippet(res.status, data);
      if (kind === "stale") setSimplePutStaleResult(summary);
      else {
        setSimplePutFreshResult(summary);
        if (res.ok && data?.eTag) setCurrentETag(data.eTag);
      }
      pushStep5Log(`Simple PUT (${kind}) -> ${summary}`);
    } catch (err) {
      pushStep5Log(`Simple PUT (${kind}) error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function runCreateUploadSession(kind: "stale" | "open") {
    if (!graphBundle?.accessToken || !fixtureItem?.id) return;
    const eTag = kind === "stale" ? baselineETag : currentETag;
    if (!eTag) {
      pushStep5Log(`Need ${kind} eTag before createUploadSession.`);
      return;
    }
    setStep5Busy(true);
    try {
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(fixtureItem.id)}/createUploadSession`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${graphBundle.accessToken}`,
          "Content-Type": "application/json",
          "If-Match": eTag,
        },
        body: JSON.stringify({
          item: { "@microsoft.graph.conflictBehavior": "replace" },
          ...(deferCommit ? { deferCommit: true } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as { uploadUrl?: string } | null;
      const summary = formatHttpSnippet(res.status, data);
      if (kind === "stale") {
        setSessionStaleResult(summary);
      } else if (data?.uploadUrl) {
        setUploadSessionUrl(data.uploadUrl);
        setSessionMidEditResult(`session open (deferCommit=${deferCommit})`);
      }
      pushStep5Log(`createUploadSession (${kind}) -> ${summary}`);
    } catch (err) {
      pushStep5Log(`createUploadSession (${kind}) error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function finalizeUploadSession() {
    if (!uploadSessionUrl) return;
    setStep5Busy(true);
    try {
      const fixtureRes = await fetch("/api/onedrive-spike/fixture", { cache: "no-store" });
      const bytes = await fixtureRes.arrayBuffer();
      const res = await fetch(uploadSessionUrl, {
        method: "PUT",
        headers: {
          "Content-Type": DOCX_MIME,
          "Content-Range": `bytes 0-${bytes.byteLength - 1}/${bytes.byteLength}`,
        },
        body: bytes,
      });
      const data = (await res.json().catch(() => null)) as unknown;
      const summary = formatHttpSnippet(res.status, data);
      setSessionMidEditResult(summary);
      pushStep5Log(`uploadSession PUT -> ${summary}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSessionMidEditResult(`blocked in browser (${msg}); use CLI probe below`);
      pushStep5Log(`uploadSession browser PUT blocked/failed: ${msg}`);
    } finally {
      setStep5Busy(false);
    }
  }

  async function deleteFixture() {
    if (!graphBundle?.accessToken || !fixtureItem?.id) return;
    setStep5Busy(true);
    try {
      const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(fixtureItem.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${graphBundle.accessToken}` },
      });
      pushStep5Log(`DELETE fixture.docx -> HTTP ${res.status}`);
      if (res.status === 204 || res.status === 404) {
        setFixtureItem(null);
        setBaselineETag("");
        setCurrentETag("");
        setUploadSessionUrl("");
      }
    } catch (err) {
      pushStep5Log(`DELETE error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStep5Busy(false);
    }
  }

  function recordStep3() {
    setStep3Rows((prev) => [
      ...prev,
      {
        accountType,
        scopeSet,
        issuer: idClaims.iss || graphClaims.iss,
        tenantId: idClaims.tid || graphClaims.tid,
        consentUx: consentNote || "observed interactively",
        refreshResult: refreshStatus,
        existingFileAccess: seedGetResult,
      },
    ]);
  }

  function recordStep4() {
    if (!pickedIdCheck) return;
    setStep4Rows((prev) => [
      ...prev,
      {
        accountType,
        pickedId: pickedIdCheck.id,
        oneDriveValid: pickedIdCheck.oneDriveValid,
        googleValid: pickedIdCheck.googleValid,
        containsBang: pickedIdCheck.containsBang,
        pickerTokenAud: pickerClaims.aud || "(none)",
        pickerTokenScp: pickerClaims.scp || "(none)",
        graphTokenAud: graphClaims.aud || "(none)",
        graphTokenScp: graphClaims.scp || "(none)",
        cspViolations: [...cspViolations],
        popupResult: popupResult || undefined,
      },
    ]);
  }

  function recordStep5() {
    setStep5Rows((prev) => [
      ...prev,
      {
        accountType,
        tagsKept: verification ? `${verification.foundTags.length}/3 (missing: ${verification.missingTags.join(",") || "none"})` : "not verified",
        altPreserved: verification ? String(verification.altPreserved) : "—",
        imagePreserved: verification ? `present=${verification.imagePresent}, exact=${verification.imageBytesExactMatch}` : "—",
        simplePutStale: simplePutStaleResult,
        simplePutFresh: simplePutFreshResult,
        uploadSessionStaleAtCreate: sessionStaleResult,
        uploadSessionMidEdit: sessionMidEditResult,
      },
    ]);
  }

  const cliProbeCommand = fixtureItem?.id
    ? `ONEDRIVE_SPIKE_TOKEN="<paste-token>" npx tsx tests/spikes/onedrive-write-probe.ts ${
        uploadSessionUrl
          ? `session-commit "${uploadSessionUrl}"`
          : `session-stale "${fixtureItem.id}" "${baselineETag || "<old-etag>"}"`
      }`
    : `ONEDRIVE_SPIKE_TOKEN="<paste-token>" npx tsx tests/spikes/onedrive-write-probe.ts upload`;

  const markdownReport = useMemo(
    () =>
      formatSpikeMarkdownReport({
        step3: step3Rows,
        step4: step4Rows,
        step5: step5Rows,
        decision,
        recommendedScopeSet,
        recommendedWritePath,
        sharePointOrigin: effectiveSpOrigin || null,
        notes: reportNotes,
      }),
    [step3Rows, step4Rows, step5Rows, decision, recommendedScopeSet, recommendedWritePath, effectiveSpOrigin, reportNotes],
  );

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8 px-5 py-8">
      {copiedNote ? <p className="text-xs text-ink-soft">{copiedNote}</p> : null}

      {/* Section 1: Setup & Offline Self-Check */}
      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">1. Setup &amp; local self-check (#344, #345)</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            SPA Redirect URI: <code className="text-ink">{redirectUri || "…"}</code>
          </span>
          {redirectUri ? (
            <button
              type="button"
              className="border border-rule px-2 py-0.5 text-xs"
              onClick={() => void copyText(redirectUri, "redirect URI")}
            >
              Copy URI
            </button>
          ) : null}
        </div>
        <p className="text-xs text-ink-soft">
          Env config: RW client ID {config.readWriteClientId ? "set" : "unset"} · AppFolder client ID{" "}
          {config.appFolderClientId ? "set" : "unset"} · SharePoint origin {config.sharePointOrigin ?? "unset"} · dev-mock{" "}
          {config.devMock ? "on" : "off"}. Overrides below stay in <code className="text-ink">sessionStorage</code> only.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs">
            RW Client ID override
            <input
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={rwClientOverride}
              onChange={(e) => setRwClientOverride(e.target.value)}
              placeholder={config.readWriteClientId ? "(using env)" : "MICROSOFT_SPIKE_CLIENT_ID"}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            AppFolder Client ID override
            <input
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={afClientOverride}
              onChange={(e) => setAfClientOverride(e.target.value)}
              placeholder={config.appFolderClientId ? "(using env)" : "MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER"}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            Work/School SharePoint origin
            <input
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={spOriginOverride}
              onChange={(e) => setSpOriginOverride(e.target.value)}
              placeholder={config.sharePointOrigin ?? "https://tenant-my.sharepoint.com"}
            />
            <span className="text-[11px] text-ink-soft">
              Server CSP (<code>frame-src</code>/<code>form-action</code>) only allows{" "}
              <code>MICROSOFT_SPIKE_SHAREPOINT_HOST</code>.
            </span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="border border-rule px-3 py-1 text-sm disabled:opacity-50"
            disabled={selfCheckBusy}
            onClick={() => void runSelfCheck()}
          >
            {selfCheckBusy ? "Running…" : "Run offline self-check"}
          </button>
          <a className="border border-rule px-3 py-1 text-sm" href="/api/onedrive-spike/fixture">
            Download fixture.docx
          </a>
        </div>
        {selfCheck ? (
          <ul className="flex flex-col gap-1 border border-rule bg-paper-2/40 p-3 text-xs">
            {selfCheck.checks.map((check) => (
              <li key={check.name}>
                <strong>{check.ok ? "PASS" : "FAIL"}</strong> — {check.name}: <code className="text-ink-soft">{check.detail}</code>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* Section 2: Step 3 Graph Auth, Refresh & Consent */}
      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">2. Graph sign-in, refresh &amp; consent (#346)</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1.5">
            Scope set
            <select
              className="border border-rule bg-paper px-2 py-1"
              value={scopeSet}
              onChange={(e) => setScopeSet(e.target.value as ScopeSet)}
            >
              <option value="Files.ReadWrite">Files.ReadWrite</option>
              <option value="Files.ReadWrite.AppFolder">Files.ReadWrite.AppFolder</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            prompt
            <select
              className="border border-rule bg-paper px-2 py-1"
              value={promptMode}
              onChange={(e) => setPromptMode(e.target.value as "" | "consent" | "select_account")}
            >
              <option value="">default</option>
              <option value="consent">consent</option>
              <option value="select_account">select_account</option>
            </select>
          </label>
          <button
            type="button"
            className="border border-ink bg-ink px-3 py-1 text-sm text-paper disabled:opacity-50"
            disabled={authBusy}
            onClick={() => void startPkceSignIn("graph")}
          >
            Sign in with Microsoft (/common PKCE)
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 text-sm disabled:opacity-50"
            disabled={authBusy || !graphBundle?.refreshToken}
            onClick={() => void forceRefreshGraphToken()}
          >
            Force refresh token
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 text-sm disabled:opacity-50"
            disabled={!graphBundle}
            onClick={() => {
              setGraphBundle(null);
              setPickerBundle(null);
              writeJsonStorage(STORAGE_GRAPH_KEY, null);
              writeJsonStorage(STORAGE_PICKER_KEY, null);
            }}
          >
            Clear tokens
          </button>
        </div>
        {authError ? <p className="text-sm text-red-800">{authError}</p> : null}
        {graphBundle ? (
          <div className="grid gap-2 border border-rule bg-paper-2/40 p-3 text-xs sm:grid-cols-2">
            <div>
              <p><strong>Account type:</strong> {accountType}</p>
              <p><strong>ID token iss:</strong> {idClaims.iss || "—"}</p>
              <p><strong>ID token tid:</strong> {idClaims.tid || "—"}</p>
              <p><strong>oid / sub:</strong> {idClaims.oidOrSub || "—"}</p>
              <p><strong>email:</strong> {idClaims.email || "—"}</p>
            </div>
            <div>
              <p><strong>Graph token format:</strong> {graphClaims.format}</p>
              <p><strong>Graph aud:</strong> {graphClaims.aud || "—"}</p>
              <p><strong>Graph scp:</strong> {graphClaims.scp || graphBundle.scope || "—"}</p>
              <p><strong>Refresh:</strong> {refreshStatus}</p>
              <p><strong>Expires:</strong> {graphClaims.exp || (graphBundle.expiresIn ? `${graphBundle.expiresIn}s` : "—")}</p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-ink-soft">Not signed in yet.</p>
        )}
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={authBusy || !graphBundle?.accessToken}
            onClick={() => void checkSeedFile()}
          >
            GET pagefirst-spike/seed.docx
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={authBusy || !graphBundle?.accessToken}
            onClick={() => void discoverDriveHost()}
          >
            Discover /me/drive host
          </button>
          <label className="flex flex-col gap-1 text-xs">
            Consent UX observed
            <input
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={consentNote}
              onChange={(e) => setConsentNote(e.target.value)}
              placeholder="e.g. user consent / AADSTS65001"
            />
          </label>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={!graphBundle}
            onClick={recordStep3}
          >
            Record to Step 3 table
          </button>
        </div>
        <p className="text-xs text-ink-soft">
          Seed GET: <code className="text-ink">{seedGetResult}</code>
          {driveDiscovery ? (
            <>
              {" "}· Drive: <code className="text-ink">{driveDiscovery}</code>
            </>
          ) : null}
        </p>
      </section>

      {/* Section 3: Step 4 Picker v8 */}
      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">3. OneDrive File Picker v8 under security headers (#347)</h2>
        <p className="text-xs text-ink-soft">
          Submits a POST form from the host page with <code className="text-ink">target=&quot;onedrive-picker-frame&quot;</code>,
          validates <code className="text-ink">event.origin</code>, <code className="text-ink">event.source</code>,{" "}
          <code className="text-ink">channelId</code>, and <code className="text-ink">MessagePort</code> before sending a token.
        </p>
        <div className="flex flex-wrap gap-2 text-sm">
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={!graphBundle && !effectiveRwClientId}
            onClick={() => void acquirePickerToken()}
          >
            Acquire Picker token
          </button>
          <button
            type="button"
            className="border border-ink bg-ink px-3 py-1 text-paper disabled:opacity-50"
            disabled={!graphBundle?.accessToken && !pickerBundle?.accessToken}
            onClick={() => launchPicker("iframe")}
          >
            Open Embedded Picker (iframe)
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={!graphBundle?.accessToken && !pickerBundle?.accessToken}
            onClick={() => launchPicker("popup")}
          >
            Test Popup Picker (COOP check)
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={!pickedIdCheck}
            onClick={recordStep4}
          >
            Record to Step 4 table
          </button>
        </div>
        <label className="flex flex-col gap-1 text-xs">
          Work/School OneDrive list URL (optional, auto-filled by Discover /me/drive host)
          <input
            className="border border-rule bg-paper px-2 py-1 text-sm"
            value={listUrl}
            onChange={(e) => setListUrl(e.target.value)}
            placeholder="https://tenant-my.sharepoint.com/personal/user_tenant_onmicrosoft_com"
          />
        </label>
        {pickerError ? <p className="text-sm text-red-800">{pickerError}</p> : null}

        <div className="grid gap-2 border border-rule bg-paper-2/40 p-3 text-xs sm:grid-cols-2">
          <div>
            <p><strong>Picker token:</strong> {pickerBundle ? `${pickerClaims.format} · aud=${pickerClaims.aud || "—"}` : "none (falls back to Graph token)"}</p>
            <p><strong>Picker scp:</strong> {pickerBundle ? pickerClaims.scp || pickerBundle.scope || "—" : "—"}</p>
            <p><strong>Popup (COOP):</strong> {popupResult || "not tested"}</p>
          </div>
          <div>
            <p><strong>Graph token:</strong> {graphBundle ? `${graphClaims.format} · aud=${graphClaims.aud || "—"}` : "none"}</p>
            <p><strong>Graph scp:</strong> {graphBundle ? graphClaims.scp || graphBundle.scope || "—" : "—"}</p>
            <p><strong>CSP violations:</strong> {cspViolations.length ? cspViolations.join("; ") : "none"}</p>
          </div>
        </div>

        {/* Hidden host-document POST forms so re-opening never touches cross-origin iframe.contentWindow.document */}
        <form ref={iframeFormRef} method="POST" action={pickerActionUrl || undefined} target="onedrive-picker-frame" className="hidden">
          <input type="hidden" name="access_token" value={pickerBundle?.accessToken || graphBundle?.accessToken || ""} />
        </form>
        <form ref={popupFormRef} method="POST" action={pickerActionUrl || undefined} target="onedrive-picker-popup" className="hidden">
          <input type="hidden" name="access_token" value={pickerBundle?.accessToken || graphBundle?.accessToken || ""} />
        </form>

        {pickerActive && pickerMode === "iframe" ? (
          <iframe
            ref={iframeRef}
            name="onedrive-picker-frame"
            title="OneDrive File Picker v8"
            className="h-[520px] w-full border border-rule bg-paper"
          />
        ) : null}

        {pickedIdCheck ? (
          <div className="border border-rule bg-paper-2/40 p-3 text-xs">
            <p>
              <strong>Picked ID:</strong> <code className="text-ink">{pickedIdCheck.id}</code> · contains <code>!</code>:{" "}
              {String(pickedIdCheck.containsBang)} · OneDrive valid: <strong>{String(pickedIdCheck.oneDriveValid)}</strong> · Google{" "}
              <code>isSafeId</code>: <strong>{String(pickedIdCheck.googleValid)}</strong>
            </p>
            {pickedMeta ? <pre className="mt-2 overflow-x-auto text-ink-soft">{pickedMeta}</pre> : null}
          </div>
        ) : null}

        {pickerLog.length > 0 ? (
          <pre className="max-h-40 overflow-auto border border-rule bg-paper-2/40 p-2 text-xs text-ink-soft">
            {pickerLog.join("\n")}
          </pre>
        ) : null}
      </section>

      {/* Section 4: Step 5 Word Round-Trip & Stale-eTag Writes */}
      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">4. Word round-trip &amp; stale-eTag writes (#348)</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <button
            type="button"
            className="border border-ink bg-ink px-3 py-1 text-paper disabled:opacity-50"
            disabled={step5Busy || !graphBundle?.accessToken}
            onClick={() => void uploadFixture()}
          >
            Upload fixture.docx
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id}
            onClick={() => void refreshFixtureMeta()}
          >
            Refresh metadata &amp; eTag
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id}
            onClick={() => void verifyFromGraph()}
          >
            Download &amp; verify via server
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id}
            onClick={() => void deleteFixture()}
          >
            Delete fixture.docx
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            onClick={recordStep5}
          >
            Record to Step 5 table
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs">
          Or verify a downloaded .docx locally:
          <input
            type="file"
            accept=".docx"
            disabled={step5Busy}
            onChange={(e) => void verifyUploadedFile(e.target.files?.[0])}
          />
        </label>

        {fixtureItem ? (
          <div className="border border-rule bg-paper-2/40 p-3 text-xs">
            <p>
              <strong>Item ID:</strong> <code className="text-ink">{fixtureItem.id}</code>
              {fixtureItem.webUrl ? (
                <>
                  {" "}·{" "}
                  <a className="underline" href={fixtureItem.webUrl} target="_blank" rel="noreferrer">
                    Open in Word for the web
                  </a>
                </>
              ) : null}
            </p>
            <p>
              <strong>Baseline eTag:</strong> <code className="text-ink">{baselineETag || "—"}</code> ·{" "}
              <strong>Current eTag:</strong> <code className="text-ink">{currentETag || "—"}</code>{" "}
              {baselineETag && currentETag ? (
                <span>({baselineETag === currentETag ? "unchanged" : "CHANGED"})</span>
              ) : null}
            </p>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id || !baselineETag}
            onClick={() => void runSimplePut("stale")}
          >
            Simple PUT (stale eTag)
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id || !currentETag}
            onClick={() => void runSimplePut("fresh")}
          >
            Simple PUT (fresh eTag)
          </button>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={deferCommit} onChange={(e) => setDeferCommit(e.target.checked)} />
            deferCommit
          </label>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id || !baselineETag}
            onClick={() => void runCreateUploadSession("stale")}
          >
            Upload session (stale at create)
          </button>
          <button
            type="button"
            className="border border-rule px-3 py-1 disabled:opacity-50"
            disabled={step5Busy || !fixtureItem?.id || !currentETag}
            onClick={() => void runCreateUploadSession("open")}
          >
            Open upload session
          </button>
          {uploadSessionUrl ? (
            <button
              type="button"
              className="border border-rule px-3 py-1 disabled:opacity-50"
              disabled={step5Busy}
              onClick={() => void finalizeUploadSession()}
            >
              Upload bytes to open session
            </button>
          ) : null}
        </div>

        <div className="border border-rule bg-paper-2/40 p-3 text-xs">
          <p className="mb-1"><strong>CLI fallback probe (outside browser CSP):</strong></p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all text-ink">{cliProbeCommand}</code>
            <button
              type="button"
              className="border border-rule px-2 py-0.5"
              onClick={() => void copyText(cliProbeCommand, "CLI command")}
            >
              Copy
            </button>
          </div>
        </div>

        {verification ? (
          <pre className="overflow-x-auto border border-rule bg-paper-2/40 p-3 text-xs text-ink">
            {JSON.stringify(verification, null, 2)}
          </pre>
        ) : null}

        {step5Log.length > 0 ? (
          <pre className="max-h-40 overflow-auto border border-rule bg-paper-2/40 p-2 text-xs text-ink-soft">
            {step5Log.join("\n")}
          </pre>
        ) : null}
      </section>

      {/* Section 5: Step 6 Markdown Report */}
      <section className="flex flex-col gap-3 border-t border-rule pt-6">
        <h2 className="font-serif text-xl text-ink">5. Export findings Markdown (#349)</h2>
        <div className="grid gap-3 sm:grid-cols-3 text-xs">
          <label className="flex flex-col gap-1">
            Decision
            <select
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={decision}
              onChange={(e) => setDecision(e.target.value)}
            >
              <option value="pending">pending</option>
              <option value="go">go</option>
              <option value="go-with-conditions">go-with-conditions</option>
              <option value="no-go">no-go</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Recommended scope set
            <input
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={recommendedScopeSet}
              onChange={(e) => setRecommendedScopeSet(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            Recommended write path
            <input
              className="border border-rule bg-paper px-2 py-1 text-sm"
              value={recommendedWritePath}
              onChange={(e) => setRecommendedWritePath(e.target.value)}
            />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-xs">
          Notes
          <textarea
            className="border border-rule bg-paper p-2 text-sm"
            rows={2}
            value={reportNotes}
            onChange={(e) => setReportNotes(e.target.value)}
            placeholder="Consent quirks, header adjustments, or follow-up notes for #322…"
          />
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            className="border border-ink bg-ink px-3 py-1 text-sm text-paper"
            onClick={() => void copyText(markdownReport, "Markdown report")}
          >
            Copy Markdown
          </button>
        </div>
        <pre className="overflow-x-auto border border-rule bg-paper-2/40 p-3 text-xs text-ink">{markdownReport}</pre>
      </section>
    </div>
  );
}
