import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpTransport } from "../src/http.js";
import { redact, redactString } from "../src/redaction.js";
import { signup } from "../src/signup.js";
import keyNames from "./fixtures/redaction-key-names.json" with { type: "json" };

describe("redactString", () => {
  it("passes through safe strings", () => {
    expect(redactString("Validation failed for field 'name'")).toBe("Validation failed for field 'name'");
  });

  it("redacts JWT tokens", () => {
    const leaky =
      "Invalid JWT: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyMSJ9.signature_here_aaa";
    const out = redactString(leaky);
    expect(out).not.toContain("eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(out).toContain("[redacted]");
  });

  it("redacts AWS access keys", () => {
    const leaky = "Provided key 'AKIAIOSFODNN7EXAMPLE' is not valid";
    const out = redactString(leaky);
    expect(out).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(out).toContain("[redacted]");
  });

  it("redacts prefix-keyed secrets", () => {
    // Synthetic ``secret_*`` shape — picked so GitHub's secret scanner
    // doesn't flag this test fixture as a real provider key.
    const leaky = "Got secret_NotARealKeyJustATestValueXYZ123456 rejected";
    const out = redactString(leaky);
    expect(out).not.toContain("NotARealKeyJustATestValueXYZ123456");
    expect(out).toContain("[redacted]");
  });

  it("redacts modern hyphenated provider keys (sk-proj / sk-ant)", () => {
    // OpenAI `sk-proj-...` and Anthropic `sk-ant-api03-...` are
    // `-`-separated, so the underscore-keyed pattern missed them and an
    // inference `config.api_key` echoed in a `detail` string leaked.
    for (const leaky of [
      "Invalid provider config api_key=sk-proj-NotARealKeyJustATestValue0123456789abcdef",
      "bad anthropic key sk-ant-api03-NotARealKeyJustATestValue0123456789abcdef",
    ]) {
      const out = redactString(leaky);
      expect(out).not.toContain("NotARealKeyJustATestValue0123456789abcdef");
      expect(out).toContain("[redacted]");
    }
  });

  it("redacts the Avala 40-hex API key shape", () => {
    const leaky = "Auth failed for key 0123456789abcdef0123456789abcdef01234567";
    const out = redactString(leaky);
    expect(out).not.toContain("0123456789abcdef0123456789abcdef01234567");
  });

  it.each([
    "abc123tokendata",
    "abc-def",
    "abc.def",
    "abc_def",
    "abc~def",
    "abc+def",
    "abc/def",
    "abc=",
  ])("fully redacts accepted Bearer token punctuation in %s", (token) => {
    const out = redactString(`Server got Authorization: bEaReR ${token}`);
    expect(out).not.toContain(token);
    expect(out).toContain("Authorization: [redacted]");
  });

  it("fully redacts a JWT-shaped Bearer token with an RFC 6750 suffix", () => {
    const token = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature~suffix";
    const out = redactString(`Server got Authorization: Bearer ${token}`);
    expect(out).toBe("Server got Authorization: [redacted]");
    expect(out).not.toContain("suffix");
  });

  it("redacts X-Avala-Api-Key echoes", () => {
    const leaky = "X-Avala-Api-Key: my-secret-value rejected by middleware";
    const out = redactString(leaky);
    expect(out).not.toContain("my-secret-value");
  });

  it("redacts AWS ARNs", () => {
    const leaky =
      "User arn:aws:iam::123456789012:user/customer-bridge lacks permission";
    const out = redactString(leaky);
    expect(out).not.toContain("arn:aws:iam::123456789012:user/customer-bridge");
    expect(out).toContain("[redacted]");
  });

  it("redacts AWS secret access key field echoes (snake_case)", () => {
    // AWS *secret* access keys are
    // 40 chars of base64-ish — too generic to match standalone. Context-
    // aware redaction kicks in next to a known field name. Synthetic
    // value picked so the test fixture isn't flagged as a real key.
    const leaky = "Got aws_secret_access_key=NotARealKeyThisIsJustATestValueXYZ123 rejected";
    const out = redactString(leaky);
    expect(out).not.toContain("NotARealKeyThisIsJustATestValueXYZ123");
    expect(out).toContain("[redacted]");
  });

  it("redacts AWS secret access key field echoes (camelCase JSON)", () => {
    const leaky = 'config.secretAccessKey: "NotARealKeyThisIsJustATestValueXYZ123"';
    const out = redactString(leaky);
    expect(out).not.toContain("NotARealKeyThisIsJustATestValueXYZ123");
  });

  it("redacts AWS_SECRET_ACCESS_KEY env-style echoes", () => {
    const leaky = "AWS_SECRET_ACCESS_KEY=NotARealKeyThisIsJustATestValueXYZ123";
    const out = redactString(leaky);
    expect(out).not.toContain("NotARealKeyThisIsJustATestValueXYZ123");
  });
});

describe("HttpTransport.handleError defends against structured detail", () => {
  it("does not throw when body.detail is an object instead of a string", async () => {
    // A structured ``detail`` payload (some DRF
    // serializers return ``{"detail": {"field": ["error"]}}``) was
    // previously cast to ``string`` and then ``redactString`` was
    // called on it, throwing TypeError. Verify the type guard kicks in
    // and the SDK still raises a proper ``AvalaError`` subclass.
    const { HttpTransport } = await import("../src/http.js");
    const { ValidationError } = await import("../src/errors.js");

    const transport = new HttpTransport({ apiKey: "x", baseUrl: "https://api.example", timeout: 1000 });
    const response = new Response(
      JSON.stringify({ detail: { field: ["error"] } }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );

    await expect(
      (transport as unknown as { handleError: (r: Response) => Promise<never> }).handleError(response),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("redact (recursive)", () => {
  it("recurses into objects", () => {
    const body = {
      detail: "Bad token: AKIAIOSFODNN7EXAMPLE",
      code: "validation_failed",
      field: "credentials",
    };
    const out = redact(body) as Record<string, string>;
    expect(out.detail).not.toContain("AKIAIOSFODNN7EXAMPLE");
    // Non-secret fields untouched.
    expect(out.code).toBe("validation_failed");
    expect(out.field).toBe("credentials");
  });

  it("recurses into arrays", () => {
    const body = ["fine", "Bearer leaky_token", { detail: "AKIAIOSFODNN7EXAMPLE bad" }];
    const out = redact(body) as Array<string | Record<string, string>>;
    expect(out[0]).toBe("fine");
    expect(out[1]).not.toContain("leaky_token");
    expect((out[2] as Record<string, string>).detail).not.toContain("AKIAIOSFODNN7EXAMPLE");
  });

  it("passes non-string non-container values through", () => {
    expect(redact(null)).toBe(null);
    expect(redact(undefined)).toBe(undefined);
    expect(redact(42)).toBe(42);
    expect(redact(true)).toBe(true);
  });

  it("handles empty containers", () => {
    expect(redact({})).toEqual({});
    expect(redact([])).toEqual([]);
  });
});

describe("redact (key-aware force redaction)", () => {
  // Structured bodies like
  // {"aws_secret_access_key": "<40-char value>"} lost key context during
  // recursive redaction. The standalone 40-char base64-ish value is
  // intentionally too generic for the regex set, so the raw secret
  // stayed in the error body. Force-redact any scalar whose object key
  // matches a known sensitive name.

  it("force-redacts AWS secret access key in structured body", () => {
    const body = { aws_secret_access_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
    const out = redact(body) as Record<string, string>;
    expect(out.aws_secret_access_key).toBe("[redacted]");
  });

  it("force-redacts camelCase secretAccessKey", () => {
    const body = { secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
    const out = redact(body) as Record<string, string>;
    expect(out.secretAccessKey).toBe("[redacted]");
  });

  it("force-redacts kebab-case AWS-Secret-Access-Key", () => {
    const body: Record<string, string> = { "AWS-Secret-Access-Key": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
    const out = redact(body) as Record<string, string>;
    expect(out["AWS-Secret-Access-Key"]).toBe("[redacted]");
  });

  it.each([
    "apiKey",
    "api_key",
    "Authorization",
    "authorization",
    "password",
    "Password",
    "accessToken",
    "refresh_token",
    "client_secret",
    "private_key",
  ])("force-redacts sensitive key name '%s'", (key) => {
    const body: Record<string, string> = { [key]: "any-secret-value-regardless-of-shape" };
    const out = redact(body) as Record<string, string>;
    expect(out[key]).toBe("[redacted]");
  });

  it("recursively force-redacts under a sensitive parent key", () => {
    const body = {
      credentials: {
        secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        id: "AKIAIOSFODNN7EXAMPLE",
      },
    };
    const out = redact(body) as Record<string, Record<string, string>>;
    expect(out.credentials.secret).toBe("[redacted]");
    expect(out.credentials.id).toBe("[redacted]");
  });

  it("leaves non-sensitive keys with safe values untouched", () => {
    const body = { region: "us-east-1", bucket: "customer-uploads" };
    const out = redact(body) as Record<string, string>;
    expect(out).toEqual({ region: "us-east-1", bucket: "customer-uploads" });
  });

  it("force-redacts numeric secrets under sensitive keys", () => {
    // Numeric OTPs ({"token": 123456})
    // and short-numeric passwords ARE secrets. Previous "pass-through
    // for non-string scalars" rationale was wrong — JSON parsers
    // collapse numeric-string secrets to numbers, and OTPs are
    // inherently numeric.
    const body = { token: 123456 as unknown, password: 1234 as unknown, client_secret: false as unknown };
    const out = redact(body) as Record<string, unknown>;
    expect(out.token).toBe("[redacted]");
    expect(out.password).toBe("[redacted]");
    expect(out.client_secret).toBe("[redacted]");
  });

  it("passes null/undefined under sensitive keys through", () => {
    // null/undefined cannot encode a secret and signal "not set" to
    // the caller. Distinguishing this from an actively-redacted value
    // matters for debugging.
    const body = { secret: null as unknown, password: undefined as unknown };
    const out = redact(body) as Record<string, unknown>;
    expect(out.secret).toBe(null);
    expect(out.password).toBe(undefined);
  });
});

describe("additional credential shapes", () => {
  it("redacts AWS STS session token under aws_session_token snake_case key", () => {
    // ``aws_session_token`` normalises to ``awssessiontoken``,
    // not ``sessiontoken``. The pre-fix sensitive-key set missed it.
    const body = { detail: { aws_session_token: "FwoGZXIvYXdzECoaDExlYWtTZWNyZXRWYWx1ZQ==" } };
    const out = redact(body) as Record<string, Record<string, unknown>>;
    expect(out.detail.aws_session_token).toBe("[redacted]");
  });

  it("redacts AWS STS session token by value-shape regex when not under the key", () => {
    const out = redactString("Invalid session token: FwoGZXIvYXdzECoaDExlYWtTZWNyZXRWYWx1ZQ==");
    expect(out).not.toContain("FwoGZXIvYXdzECoaDExlYWtTZWNyZXRWYWx1ZQ");
    expect(out).toContain("[redacted]");
  });

  it("redacts Google OAuth refresh tokens (1// prefix)", () => {
    // ``1//...`` shape was not in the regex set.
    const out = redactString("Refresh failed: 1//04hPzLOLXIQEOCgYIARAAGAQSNwF-L9Irbadtoken_x9ZmVx");
    expect(out).not.toContain("1//04hPzLOLXIQEOCgYIARAAGAQSNwF");
    expect(out).toContain("[redacted]");
  });

  it("redacts PEM private key blocks in body strings", () => {
    // PEM blocks from echoed GCP service-account JSON.
    const leaky =
      "Invalid private_key:\n" +
      "-----BEGIN RSA PRIVATE KEY-----\n" +
      "MIIEowIBAAKCAQEA+SECRETKEYBYTES+\n" +
      "morebase64lines==\n" +
      "-----END RSA PRIVATE KEY-----";
    const out = redactString(leaky);
    expect(out).not.toContain("SECRETKEYBYTES");
    expect(out).not.toContain("morebase64lines");
    expect(out).toContain("[redacted]");
  });

  it("redacts private_key_id field value embedded in JSON strings", () => {
    const out = redactString(
      '{"type":"service_account","private_key_id":"abc123def456abc123def456abc123def456abc1"}',
    );
    expect(out).not.toContain("abc123def456abc123def456abc123def456abc1");
    expect(out).toContain("[redacted]");
    // Non-sensitive type field stays.
    expect(out).toContain("service_account");
  });

  it("force-redacts private_key_id when surfaced as a structured key", () => {
    const body = { private_key_id: "any-shape-token-Z9" };
    const out = redact(body) as Record<string, unknown>;
    expect(out.private_key_id).toBe("[redacted]");
  });
});

describe("redact (shared key-name list)", () => {
  it.each(keyNames.redacted)("redacts the value of '%s'", (key) => {
    expect(redact({ [key]: "opaque-value" })).toEqual({ [key]: "[redacted]" });
  });

  it.each(keyNames.kept)("keeps the value of '%s'", (key) => {
    expect(redact({ [key]: "opaque-value" })).toEqual({ [key]: "opaque-value" });
  });

  it.each([
    ['rejected {"token":123456}', 'rejected {"token":"[redacted]"}'],
    ['{"password" : 1234, "count": 7}', '{"password" : "[redacted]", "count": 7}'],
    ['{"device_token":-1.5e+10}', '{"device_token":"[redacted]"}'],
    ['{"client_secret":true,"api_key":false}', '{"client_secret":"[redacted]","api_key":"[redacted]"}'],
  ])("redacts unquoted values of sensitive fields in %j", (text, expected) => {
    expect(redactString(text)).toBe(expected);
  });

  it.each([
    '{"count":123456,"limit": 50,"token_count":12,"enabled":true}',
    '{"token":null,"password": null}',
  ])("keeps other unquoted values in %j", (text) => {
    expect(redactString(text)).toBe(text);
  });

  it("redacts by field name inside JSON embedded in a string", () => {
    expect(redactString('rejected {"device_token": "opaque-value", "name": "cam-1"}')).toBe(
      'rejected {"device_token": "[redacted]", "name": "cam-1"}',
    );
  });
});

describe("error messages", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const callers = {
    transport: () =>
      new HttpTransport({ apiKey: "x", baseUrl: "https://api.example.com", timeout: 1000 }).request("POST", "/items/"),
    signup: () => signup({ email: "dev@example.com", password: "opaque-value", baseUrl: "https://api.example.com" }),
  };

  it.each(Object.entries(callers))("%s builds the message from redacted fields", async (_name, call) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          Response.json(
            { s3_secret_access_key: ["'opaque-value' is not valid."], name: ["This field is required."] },
            { status: 400 },
          ),
        ),
      ),
    );
    const error = (await call().catch((caught: unknown) => caught)) as Error & { body: unknown };
    expect(error.message).toBe("s3_secret_access_key: [redacted]; name: This field is required.");
    expect(JSON.stringify(error.body)).not.toContain("opaque-value");
  });
});
