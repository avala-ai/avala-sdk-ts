/**
 * Error-detail redaction for HTTP transports.
 *
 * The server commonly echoes parts of the request payload in 4xx/5xx
 * `detail` strings (validation errors are the canonical case:
 * "value 'sk_live_abc123' is not a valid <foo>"). When the SDK
 * re-raises that string into an exception, a secret in the request
 * flows directly into caller logs / Sentry / stdout.
 *
 * This helper applies a small, conservative set of regex redactions to
 * any string we surface to the caller. Pattern set is intentionally
 * narrow — false positives are worse than misses for caller debugging.
 *
 * Sibling of `sdks/python/avala/_redaction.py`. Pattern lists must
 * stay aligned across the two SDKs.
 */

const REDACTED_TOKEN = "[redacted]";

const REDACTION_PATTERNS: RegExp[] = [
  // Authorization: Bearer <token>. Run this BEFORE the generic JWT rule:
  // otherwise a JWT containing an RFC 6750-only character such as `~` after
  // its signature can be partially replaced by the JWT rule, destroying the
  // `Bearer <token>` context and leaving the suffix visible. Keep this
  // character set aligned with ACCESS_TOKEN_PATTERN in http.ts.
  /\bbearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  // Bearer / JWT-style triples (eyJ...).
  /eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g,
  // AWS access key IDs.
  /AKIA[0-9A-Z]{16}/g,
  /ASIA[0-9A-Z]{16}/g,
  // AWS STS session tokens
  // have a fixed magic prefix (``FwoG`` for AWS, ``IQoJ`` for some
  // GovCloud regions) followed by a long base64 blob.
  /\b(?:FwoG|IQoJ)[A-Za-z0-9+/=]{16,}/g,
  // Google OAuth refresh tokens (``1//`` prefix).
  /\b1\/\/[A-Za-z0-9_\-]{20,}/g,
  // PEM private key blocks (RSA, EC, generic).
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |)PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |)PRIVATE KEY-----/g,
  // GCP service-account JSON: redact the private_key_id field's value.
  /"private_key_id"\s*:\s*"[^"]+"/gi,
  // AWS *secret* access keys are
  // 40 chars of base64-ish [A-Za-z0-9/+=] — too generic to match
  // standalone. Redact context-aware: when the secret-key value is
  // echoed next to a known field name (aws_secret_access_key,
  // secretAccessKey, AWS_SECRET_ACCESS_KEY), strip the value.
  /\b(?:aws[_-]?secret[_-]?access[_-]?key|secretaccesskey)["']?\s*[:=]\s*["']?[A-Za-z0-9/+=]{20,}/gi,
  // Generic prefix-keyed secret tokens (Stripe / Resend / Supabase shapes).
  /\b(?:sk|pk|secret|key|token)_(?:live|test|prod)?_?[A-Za-z0-9]{16,}/g,
  // Modern hyphenated provider keys: OpenAI `sk-proj-...` / legacy `sk-...`
  // and Anthropic `sk-ant-api03-...`. The underscore-keyed pattern above
  // misses these because the segments are `-`-separated.
  /\bsk-[A-Za-z0-9][A-Za-z0-9_-]{20,}/g,
  // Avala API key shape: 40 hex chars.
  /\b[a-f0-9]{40}\b/g,
  // X-Avala-Api-Key header echoed in error payloads.
  /X-Avala-Api-Key["']?\s*[:=]\s*["']?[A-Za-z0-9_\-]+/gi,
  // AWS ARNs.
  /arn:aws[a-z0-9\-]*:[a-z0-9\-]*:[a-z0-9\-]*:[0-9]*:[A-Za-z0-9_\-./:*]+/g,
];

/**
 * A JSON field with a scalar value inside free text: `"name": "value"` or
 * `"name": 123`. `null` is left out, so "not set" stays readable.
 */
const EMBEDDED_JSON_FIELD = /"([^"\\]{1,128})"(\s*:\s*)(?:"(?:[^"\\]|\\.)*"|-?\d[\w.+-]*|(?:true|false)\b)/g;

/** Redact secret-shaped fragments, and JSON fields with a sensitive name, from a string. */
export function redactString(value: string): string {
  let out = value.replace(EMBEDDED_JSON_FIELD, (field, key: string, separator: string) =>
    isSensitiveKey(key) ? `"${key}"${separator}"${REDACTED_TOKEN}"` : field,
  );
  for (const pattern of REDACTION_PATTERNS) {
    out = out.replace(pattern, REDACTED_TOKEN);
  }
  return out;
}

// Structured bodies such as {"aws_secret_access_key": "<value>"} are redacted by
// key name, because many credential values have no recognizable shape. Names are
// compared two ways: the whole name with punctuation and case removed, and the
// trailing words, so provider-prefixed names such as `s3_secret_access_key`,
// `webhookSecret` and `deviceToken` match without being listed.
const SENSITIVE_KEY_NAMES: ReadonlySet<string> = new Set([
  "devicetoken",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "awssessiontoken",
  "apikey",
  "xavalaapikey",
  "secret",
  "clientsecret",
  "password",
  "passwd",
  "pwd",
  "credentials",
  "credential",
  "auth",
  "authorization",
  "privatekey",
  "privatekeyid",
  "awssecretaccesskey",
  "secretaccesskey",
  "awsaccesskeyid",
  "accesskeyid",
]);

const SENSITIVE_KEY_SUFFIXES: readonly (readonly string[])[] = [
  ["token"],
  ["jwt"],
  ["api", "key"],
  ["auth", "json", "content"],
  ["auth", "header"],
  ["authorization", "header"],
  ["secret"],
  ["password"],
  ["passwd"],
  ["pwd"],
  ["credentials"],
  ["credential"],
  ["authorization"],
  ["secret", "key"],
  ["private", "key"],
  ["private", "key", "id"],
  ["access", "key"],
  ["access", "key", "id"],
];

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function keyWords(key: string): string[] {
  return key
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Whether a field name identifies a credential, in any casing convention. */
export function isSensitiveKey(key: string): boolean {
  if (SENSITIVE_KEY_NAMES.has(normaliseKey(key))) return true;
  const words = keyWords(key);
  return SENSITIVE_KEY_SUFFIXES.some(
    (suffix) =>
      suffix.length <= words.length &&
      suffix.every((word, index) => words[words.length - suffix.length + index] === word),
  );
}

/**
 * Force-redact every scalar in ``value``. Used for values reached via
 * a sensitive key — by definition the secret, regardless of shape.
 * Recurses into containers so nested structure doesn't slip a secret
 * string through.
 *
 * Numbers and booleans are covered too: numeric OTPs
 * (``{"token": 123456}``) and short-numeric passwords are secrets.
 * Treat any non-``null``/``undefined`` scalar reached via a sensitive
 * key as the secret. ``null`` / ``undefined`` survive so callers can
 * distinguish "not set" from "[redacted]" in their own logs.
 */
function forceRedact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(forceRedact);
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = forceRedact(v);
    }
    return out;
  }
  if (value === null || value === undefined) {
    return value;
  }
  return REDACTED_TOKEN;
}

/**
 * Redact recursively. Strings get pattern-redacted; arrays and plain
 * objects recurse; everything else is returned unchanged.
 *
 * Object values are force-redacted when their key name matches a known
 * sensitive identifier (``aws_secret_access_key``, ``apiKey``,
 * ``Authorization``, ``password``, ...) regardless of the value's
 * content. This closes the structured-body gap where the standalone
 * 40-char base64-ish AWS secret was intentionally too generic for the
 * pattern set and would otherwise pass through unredacted.
 *
 * Non-throwing — redaction is best-effort defense-in-depth, not a
 * security control. Falling back to the original value on any
 * unexpected type is preferable to throwing inside an error path.
 */
export function redact(value: unknown): unknown {
  if (typeof value === "string") {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveKey(k) ? forceRedact(v) : redact(v);
    }
    return out;
  }
  return value;
}
