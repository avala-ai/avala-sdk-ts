import {
  AuthenticationError,
  AvalaError,
  NotFoundError,
  RateLimitError,
  ServerError,
  ValidationError,
} from "./errors.js";
import { CONTROL_CHARACTER_PATTERN } from "./path.js";
import { redact, redactString } from "./redaction.js";
import type { CursorPage, RateLimitInfo, RawPageResponse } from "./types.js";

interface HttpConnectionConfig {
  baseUrl: string;
  timeout: number;
  clientName?: string;
  internalClientSecret?: string;
  forwardedClientIp?: string;
  mcpSubjectTokenIssuedAt?: number;
  mcpSubjectAuthenticationTime?: number;
}

export type HttpConfig = HttpConnectionConfig &
  (
    | { apiKey: string; accessToken?: never }
    | { apiKey?: never; accessToken: string }
  );

const CLIENT_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const INTERNAL_CLIENT_SECRET_PATTERN = /^[A-Za-z0-9_-]{32,512}$/;
// RFC 6750 b64token grammar. Bounding the value keeps one credential from
// turning into an oversized downstream request header.
const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9\-._~+/]+=*$/;
const MAX_ACCESS_TOKEN_BYTES = 16 * 1024;
const MAX_FORWARDED_CLIENT_IP_LENGTH = 64;
const IDEMPOTENCY_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS", "TRACE"]);

export interface HttpRequestOptions {
  json?: unknown;
  params?: Record<string, string>;
  /** Canonical UUIDv4 for one reviewed retry-safe mutation. */
  idempotencyKey?: string;
}

/** Validate the exact key format enforced by Django's hosted-MCP boundary. */
export function validateIdempotencyKey(
  value: unknown,
): asserts value is string | undefined {
  if (value === undefined) return;
  if (typeof value !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new Error("idempotencyKey must be a canonical lowercase UUIDv4.");
  }
}

/** Validate a JWT NumericDate that can be rendered as one canonical header. */
export function validateMcpSubjectTokenIssuedAt(value: unknown): asserts value is number | undefined {
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error("mcpSubjectTokenIssuedAt must be a positive safe-integer Unix timestamp.");
  }
}

/** Validate one canonical, bounded RFC 6750 bearer token value. */
export function validateAccessToken(value: unknown): asserts value is string {
  if (typeof value !== "string" || !ACCESS_TOKEN_PATTERN.test(value) || value.length > MAX_ACCESS_TOKEN_BYTES) {
    throw new Error("accessToken must be a canonical RFC 6750 bearer token no larger than 16 KiB.");
  }
}

/** Validate a service credential as one canonical HTTP header value. */
export function validateInternalClientSecret(value: string | undefined, options: { required?: boolean } = {}): void {
  if (value === undefined || value === "") {
    if (options.required) {
      throw new Error("internalClientSecret must contain 32-512 URL-safe ASCII characters.");
    }
    return;
  }
  if (!INTERNAL_CLIENT_SECRET_PATTERN.test(value)) {
    throw new Error("internalClientSecret must contain 32-512 URL-safe ASCII characters.");
  }
}

function isCanonicalIpv4(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every(
      (part) =>
        /^(0|[1-9][0-9]{0,2})$/.test(part) &&
        Number.parseInt(part, 10) <= 255,
    )
  );
}

function isIpv6(value: string): boolean {
  if (!value.includes(":") || value.includes("%")) return false;
  try {
    // WHATWG URL parsing validates the complete bracketed IPv6 literal and
    // rejects trailing data, proxy lists, zone identifiers, and bad groups.
    const parsed = new URL(`http://[${value}]/`);
    return parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
  } catch {
    return false;
  }
}

/** Validate one exact IPv4/IPv6 header value, never a proxy chain. */
export function validateForwardedClientIp(value: string | undefined, options: { required?: boolean } = {}): void {
  if (value === undefined || value === "") {
    if (options.required) {
      throw new Error("forwardedClientIp must contain one valid IPv4 or IPv6 address.");
    }
    return;
  }
  if (
    value.length > MAX_FORWARDED_CLIENT_IP_LENGTH ||
    value !== value.trim() ||
    (!isCanonicalIpv4(value) && !isIpv6(value))
  ) {
    throw new Error("forwardedClientIp must contain one valid IPv4 or IPv6 address.");
  }
}

/** A forwarded identity is meaningful only with trusted service provenance. */
export function validateInternalClientContext(
  internalClientSecret: string | undefined,
  forwardedClientIp: string | undefined,
): void {
  validateInternalClientSecret(internalClientSecret);
  validateForwardedClientIp(forwardedClientIp);
  if (forwardedClientIp && !internalClientSecret) {
    throw new Error("forwardedClientIp requires internalClientSecret.");
  }
}

/**
 * Response fields whose value is a caller-owned map: the field name is camelCased,
 * but the keys inside are returned exactly as written (a stored `run_id` must read
 * back as `run_id`, not `runId`). Add a field here only when the server documents
 * its keys as free-form.
 */
export const OPAQUE_VALUE_KEYS: ReadonlySet<string> = new Set(["source_metadata"]);

/**
 * Convert snake_case keys to camelCase (deep — recurses into nested objects and arrays),
 * except inside the values of `OPAQUE_VALUE_KEYS`, which are copied verbatim.
 */
export function snakeToCamel(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const camelKey = key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    result[camelKey] = OPAQUE_VALUE_KEYS.has(key) ? value : convertValue(value);
  }
  return result;
}

function convertValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map(convertValue);
  }
  if (typeof value === "object" && value.constructor === Object) {
    return snakeToCamel(value as Record<string, unknown>);
  }
  return value;
}

function extractCursor(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    // Support both cursor-based and page-number pagination
    return parsed.searchParams.get("cursor") ?? parsed.searchParams.get("page");
  } catch {
    return null;
  }
}

/** Encode the characters a URL parser may encode by itself, so both spellings compare equal. */
function canonicalPath(path: string): string {
  return path.replace(/[^\u0021-\u007e]+|["<>^`{|}]/g, encodeURIComponent);
}

export class HttpTransport {
  private readonly config: HttpConnectionConfig;
  private readonly credentialHeaders: Readonly<Record<string, string>>;
  private _lastRateLimit: RateLimitInfo = { limit: null, remaining: null, reset: null };

  constructor(config: HttpConfig) {
    // Treat the presence of each credential field as the discriminant, then
    // validate the selected value. This keeps runtime JavaScript callers from
    // creating an ambiguous object such as { apiKey: "...", accessToken: "" }
    // that validates as API-key mode but later sends an empty Bearer header.
    const hasApiKeyField = config.apiKey !== undefined;
    const hasAccessTokenField = config.accessToken !== undefined;
    if (hasApiKeyField === hasAccessTokenField) {
      throw new Error("Provide exactly one of apiKey or accessToken.");
    }
    if (hasApiKeyField && (typeof config.apiKey !== "string" || config.apiKey === "")) {
      throw new Error("apiKey must be a non-empty string.");
    }
    if (hasAccessTokenField) validateAccessToken(config.accessToken);
    if (config.clientName !== undefined && !CLIENT_NAME_PATTERN.test(config.clientName)) {
      throw new Error("clientName must match ^[a-z][a-z0-9_]{0,63}$.");
    }
    validateInternalClientContext(config.internalClientSecret, config.forwardedClientIp);
    validateMcpSubjectTokenIssuedAt(config.mcpSubjectTokenIssuedAt);
    validateMcpSubjectTokenIssuedAt(config.mcpSubjectAuthenticationTime);
    if (
      (config.mcpSubjectTokenIssuedAt !== undefined || config.mcpSubjectAuthenticationTime !== undefined) &&
      (!hasAccessTokenField || !config.internalClientSecret || !config.forwardedClientIp)
    ) {
      throw new Error("mcpSubjectTokenIssuedAt requires accessToken, internalClientSecret, and forwardedClientIp.");
    }
    this.config = {
      baseUrl: config.baseUrl,
      timeout: config.timeout,
      clientName: config.clientName,
      internalClientSecret: config.internalClientSecret,
      forwardedClientIp: config.forwardedClientIp,
      mcpSubjectTokenIssuedAt: config.mcpSubjectTokenIssuedAt,
      mcpSubjectAuthenticationTime: config.mcpSubjectAuthenticationTime,
    };
    this.credentialHeaders = hasAccessTokenField
      ? { Authorization: `Bearer ${config.accessToken as string}` }
      : { "X-Avala-Api-Key": config.apiKey as string };
  }

  get lastRateLimit(): RateLimitInfo {
    return { ...this._lastRateLimit };
  }

  private extractRateLimitHeaders(response: Response): void {
    if (!response.headers) return;
    this._lastRateLimit = {
      limit: response.headers.get("X-RateLimit-Limit"),
      remaining: response.headers.get("X-RateLimit-Remaining"),
      reset: response.headers.get("X-RateLimit-Reset"),
    };
  }

  async request<T>(
    method: string,
    path: string,
    options?: HttpRequestOptions,
  ): Promise<T> {
    validateIdempotencyKey(options?.idempotencyKey);
    if (
      options?.idempotencyKey !== undefined &&
      SAFE_HTTP_METHODS.has(method.toUpperCase())
    ) {
      throw new Error("idempotencyKey is valid only for mutation requests.");
    }
    const url = this.buildUrl(path, options?.params);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.config.timeout);

    try {
      const response = await fetch(url, {
        method,
        headers: {
          ...this.credentialHeaders,
          ...(this.config.clientName ? { "X-Avala-Client": this.config.clientName } : {}),
          ...(this.config.internalClientSecret
            ? { "X-Avala-Internal-Client": this.config.internalClientSecret }
            : {}),
          ...(this.config.forwardedClientIp
            ? { "X-Avala-Forwarded-Client-IP": this.config.forwardedClientIp }
            : {}),
          ...(this.config.mcpSubjectTokenIssuedAt !== undefined
            ? { "X-Avala-OAuth-Subject-Iat": String(this.config.mcpSubjectTokenIssuedAt) }
            : {}),
          ...(this.config.mcpSubjectAuthenticationTime !== undefined
            ? { "X-Avala-OAuth-Subject-Auth-Time": String(this.config.mcpSubjectAuthenticationTime) }
            : {}),
          ...(options?.idempotencyKey
            ? { "Idempotency-Key": options.idempotencyKey }
            : {}),
          "Accept": "application/json",
          ...(options?.json ? { "Content-Type": "application/json" } : {}),
        },
        body: options?.json ? JSON.stringify(options.json) : undefined,
        signal: controller.signal,
        // Never follow redirects. Fetch may replay non-Authorization headers
        // such as X-Avala-Api-Key across origins, and relying on runtime rules
        // for bearer stripping would make the two credential modes diverge.
        redirect: "manual",
      });

      if (response.status >= 300 && response.status < 400) {
        throw new AvalaError(
          `Unexpected redirect (HTTP ${response.status}) from ${url}. The SDK does not follow redirects to avoid leaking credentials.`,
          response.status,
          null,
        );
      }

      this.extractRateLimitHeaders(response);

      if (!response.ok) {
        await this.handleError(response);
      }

      if (response.status === 204) {
        return undefined as T;
      }

      return (await response.json()) as T;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private buildUrl(path: string, params?: Record<string, string>): string {
    if (!path.startsWith("/")) {
      throw new Error("Path must start with '/'.");
    }
    if (path.startsWith("//") || path.startsWith("http://") || path.startsWith("https://")) {
      throw new Error("Path must be a relative API path.");
    }
    if (CONTROL_CHARACTER_PATTERN.test(path)) {
      throw new Error("Path must not contain control characters.");
    }

    // Resource classes encode every caller-supplied value with
    // encodePathSegment. These checks cover paths passed to the transport
    // directly, and keep a mistake at one call site from changing the endpoint.
    const lowered = path.toLowerCase();
    if (lowered.includes("://")) {
      throw new Error("Path must not contain a URL scheme.");
    }
    if (path.includes("/../") || path.endsWith("/..") || path.includes("/./")) {
      throw new Error("Path must not contain traversal segments.");
    }
    if (lowered.includes("%2e%2e") || lowered.includes("%2f%2e%2e")) {
      throw new Error("Path must not contain URL-encoded traversal segments.");
    }
    // Validate every decoding layer: URL parsers collapse mixed dot encodings,
    // and proxies may decode separators before routing. Preserve the original
    // path for the request; normalization here is validation only.
    let decodedPath = path;
    let decodingDepth = 0;
    for (;;) {
      if (decodedPath.replace(/\\/g, "/").split("/").some((segment) => segment === "." || segment === "..")) {
        throw new Error("Path must not contain normalized traversal segments.");
      }
      // Escapes decode to single bytes here, so only the ASCII controls are
      // meaningful: 0x80-0x9f are ordinary UTF-8 continuation bytes.
      if (/[\u0000-\u001f\u007f]/.test(decodedPath)) {
        throw new Error("Path must not contain control characters.");
      }
      const next = decodedPath.replace(/%([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      if (next === decodedPath) break;
      // Bound synchronous work before the request timeout begins. Never send
      // a path whose remaining encoding layers could conceal traversal.
      if (++decodingDepth > 8) {
        throw new Error("Path exceeds the supported URL-encoding depth.");
      }
      decodedPath = next;
    }
    if (path.slice(1).includes("//")) {
      throw new Error("Path must not contain '//' segments.");
    }
    // Query values belong in `params`, which encodes them.
    if (/[?#]/.test(path)) {
      throw new Error("Path must not contain '?' or '#'.");
    }

    const url = `${this.config.baseUrl}${path}`;
    this.assertUrlKeepsPath(url, path);
    if (!params) {
      return url;
    }

    const searchParams = new URLSearchParams(params);
    return `${url}?${searchParams.toString()}`;
  }

  /** Parse the final URL as fetch will, and refuse it unless it addresses exactly `path`. */
  private assertUrlKeepsPath(url: string, path: string): void {
    const base = new URL(this.config.baseUrl);
    const parsed = new URL(url);
    const expected = `${base.pathname.replace(/\/+$/, "")}${path}`;
    if (
      parsed.origin !== base.origin ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      canonicalPath(parsed.pathname) !== canonicalPath(expected)
    ) {
      throw new Error("Path must be sent exactly as written.");
    }
  }

  async requestPage<T>(path: string, params?: Record<string, string>): Promise<CursorPage<T>> {
    const raw = await this.request<RawPageResponse>("GET", path, { params });
    const items = raw.results.map((item) => snakeToCamel(item) as T);
    return {
      items,
      nextCursor: extractCursor(raw.next),
      previousCursor: extractCursor(raw.previous),
      hasMore: raw.next !== null,
    };
  }

  async requestList<T>(path: string, params?: Record<string, string>): Promise<T[]> {
    const raw = await this.request<Record<string, unknown>[]>("GET", path, { params });
    return raw.map((item) => snakeToCamel(item) as T);
  }

  async requestSingle<T>(path: string, params?: Record<string, string>): Promise<T> {
    const raw = await this.request<Record<string, unknown>>("GET", path, { params });
    return snakeToCamel(raw) as T;
  }

  async requestCreate<T>(
    path: string,
    json: unknown,
    options?: Pick<HttpRequestOptions, "idempotencyKey">,
  ): Promise<T> {
    const raw = await this.request<Record<string, unknown>>("POST", path, {
      json,
      ...options,
    });
    return snakeToCamel(raw) as T;
  }

  async requestUpdate<T>(path: string, json: unknown): Promise<T> {
    const raw = await this.request<Record<string, unknown>>("PATCH", path, { json });
    return snakeToCamel(raw) as T;
  }

  async requestPut<T>(path: string, json: unknown): Promise<T> {
    const raw = await this.request<Record<string, unknown>>("PUT", path, { json });
    return snakeToCamel(raw) as T;
  }

  private async handleError(response: Response): Promise<never> {
    let body: unknown;
    let message = `HTTP ${response.status}`;
    try {
      // Redact before building the message, so a value is judged with the
      // field name it was returned under and never reaches the message raw.
      body = redact(await response.json());
      if (typeof body === "object" && body !== null) {
        if ("detail" in body) {
          // ``detail`` may be structured. Only a string becomes the message;
          // otherwise keep ``HTTP <status>`` and let callers read ``body``.
          const rawDetail = (body as { detail: unknown }).detail;
          if (typeof rawDetail === "string") {
            message = rawDetail;
          }
        } else {
          // Django returns field-level validation errors as { field: ["error", ...] }
          const entries = Object.entries(body as Record<string, unknown>);
          const fieldErrors: string[] = [];
          for (const [field, errors] of entries) {
            if (Array.isArray(errors)) {
              fieldErrors.push(`${field}: ${errors.join(", ")}`);
            }
          }
          if (fieldErrors.length > 0) {
            message = fieldErrors.join("; ");
          }
        }
      }
    } catch {
      // ignore JSON parse errors
    }

    // Second pass over the joined text, for shapes that span a field boundary.
    message = redactString(message);

    const status = response.status;
    if (status === 401) throw new AuthenticationError(message, body);
    if (status === 404) throw new NotFoundError(message, body);
    if (status === 429) {
      const retryAfter = response.headers.get("Retry-After");
      throw new RateLimitError(message, body, retryAfter ? parseFloat(retryAfter) : null);
    }
    if (status === 400 || status === 422) {
      throw new ValidationError(message, status, body);
    }
    if (status >= 500) throw new ServerError(message, status, body);
    throw new AvalaError(message, status, body);
  }
}
