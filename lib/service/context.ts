import type { ContentProvider, ProviderId } from "@/lib/content/provider";
import type { Page } from "@/lib/page/types";

/**
 * What a caller is allowed to do. Browser sessions hold every scope; API keys
 * and MCP tokens (#36) hold the subset their owner granted. Publish is never
 * implied by commit.
 */
export const SCOPES = ["pages:read", "pages:commit", "pages:import", "pages:publish"] as const;
export type Scope = (typeof SCOPES)[number];

export type Client = "ui" | "api" | "mcp";

/**
 * Everything a service call needs, passed explicitly. Nothing in lib/service
 * reads cookies or request headers: an adapter (route handler, API, MCP, job)
 * builds this and calls in.
 */
export type ServiceContext = {
  /** The Pagefirst account the call runs as, when known. */
  actor: { sub: string | null; client: Client };
  source: {
    provider: ProviderId;
    accessToken: string | null;
    /** Direct parent ids allowed by the credential, in this provider's namespace. */
    folderIds?: readonly string[];
    /** Development and test override. */
    adapter?: ContentProvider;
  };
  requestId: string;
  /** An organization site the caller selected (X-Pagefirst-Site) and may publish to. Omitted means their own site. */
  siteId?: string;
  idempotencyKey?: string;
  /** Granted scopes. Omitted means a full browser session. */
  scopes?: ReadonlySet<Scope>;
};

export type ServiceErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid"
  | "unsupported"
  | "rate_limited"
  | "upstream_quota"
  /** The Doc has suggested edits no one has accepted or rejected, so publishing it would drop them. */
  | "suggestions_pending"
  | "upstream_error";

const STATUS: Record<ServiceErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid: 400,
  unsupported: 501,
  rate_limited: 429,
  upstream_quota: 429,
  suggestions_pending: 409,
  upstream_error: 502,
};

/** A typed failure. Adapters map `code` to a status; callers never match on message text. */
export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  readonly status: number;
  readonly page?: Page;
  /** For quota refusals: seconds until the caller should retry (becomes Retry-After). */
  readonly retryAfterSeconds?: number;

  constructor(code: ServiceErrorCode, message: string, options: { page?: Page; retryAfterSeconds?: number } = {}) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.status = STATUS[code];
    this.page = options.page;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function hasScope(ctx: ServiceContext, scope: Scope): boolean {
  return ctx.scopes === undefined || ctx.scopes.has(scope);
}

/** Throws `forbidden` unless the caller holds `scope`. Called at the top of every service function. */
export function requireScope(ctx: ServiceContext, scope: Scope): void {
  if (!hasScope(ctx, scope)) throw new ServiceError("forbidden", `This credential lacks the ${scope} scope.`);
}

export function statusForCode(code: ServiceErrorCode): number {
  return STATUS[code];
}
