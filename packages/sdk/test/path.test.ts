import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Avala, encodePathSegment } from "../src/index.js";

const BASE_URL = "https://api.example.com/api/v1";
const RESOURCES_DIR = fileURLToPath(new URL("../src/resources", import.meta.url));

function stubFetch() {
  const fetchMock = vi.fn().mockImplementation(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ results: [], next: null, previous: null }),
      headers: new Headers(),
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("encodePathSegment", () => {
  it.each([
    ["plain-slug_1", "plain-slug_1"],
    ["name with spaces", "name%20with%20spaces"],
    ["@owner", "%40owner"],
    ["100%", "100%25"],
    ["a%20b", "a%2520b"],
    ["a?b=c#d", "a%3Fb%3Dc%23d"],
    ["caf\u00e9", "caf%C3%A9"],
    ["v1.2..3", "v1.2..3"],
  ])("encodes %j once", (value, expected) => {
    expect(encodePathSegment(value)).toBe(expected);
    expect(decodeURIComponent(encodePathSegment(value))).toBe(value);
  });

  it("accepts numbers", () => {
    expect(encodePathSegment(42)).toBe("42");
  });

  it.each(["", ".", "..", "a/b", "a\\b", "a\tb", "a\nb", "a\rb", "a\0b", "a\u001fb", "a\u007fb", "a\u0085b"])(
    "rejects %j",
    (value) => {
      expect(() => encodePathSegment(value, "uid")).toThrow("Path argument 'uid' is not a valid URL path segment.");
    },
  );

  it.each([undefined, null, {}, ["a"], true])("rejects the non-scalar value %j", (value) => {
    expect(() => encodePathSegment(value as never, "uid")).toThrow("must be a string or number");
  });
});

describe("resource paths", () => {
  const client = () => new Avala({ apiKey: "test-api-key", baseUrl: BASE_URL });

  it("sends an identifier with reserved characters as one segment", async () => {
    const fetchMock = stubFetch();
    await client().tasks.get("a?b=c#d");
    expect(fetchMock.mock.calls[0]![0]).toBe(`${BASE_URL}/tasks/a%3Fb%3Dc%23d/`);
  });

  it("encodes spaces, @ and % exactly once", async () => {
    const fetchMock = stubFetch();
    await client().datasets.listItems("@some owner", "100% real");
    expect(fetchMock.mock.calls[0]![0]).toBe(`${BASE_URL}/datasets/%40some%20owner/100%25%20real/items/`);
  });

  it.each(["", ".", "..", ".\t.", "a/b", "a\\b"])("rejects the identifier %j before any request", async (uid) => {
    const fetchMock = stubFetch();
    await expect(client().tasks.get(uid)).rejects.toThrow("not a valid URL path segment");
    await expect(client().sequenceOutcomes.history("owner", "slug", uid)).rejects.toThrow(
      "not a valid URL path segment",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/** Helpers that return an already-encoded path built with `encodePathSegment`. */
const PATH_BUILDERS = new Set(["encodePathSegment", "outcomePath"]);

function isPathBuilderCall(node: ts.Expression): boolean {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && PATH_BUILDERS.has(node.expression.text);
}

function isPathText(text: string): boolean {
  return text.includes("/");
}

/** Report every dynamic value that reaches a path without going through the encoder. */
function scanPaths(source: string, fileName = "sample.ts") {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  let checked = 0;

  const check = (value: ts.Expression) => {
    checked += 1;
    if (!isPathBuilderCall(value)) {
      const { line } = file.getLineAndCharacterOfPosition(value.getStart());
      violations.push(`${fileName}:${line + 1} ${value.getText()}`);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      if (parts.some(isPathText)) node.templateSpans.forEach((span) => check(span.expression));
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      for (const [side, other] of [[node.left, node.right], [node.right, node.left]] as const) {
        const isText = ts.isStringLiteralLike(side) && isPathText(side.text);
        const otherIsText = ts.isStringLiteralLike(other) || ts.isTemplateExpression(other);
        if (isText && !otherIsText) check(other);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { checked, violations };
}

describe("resource path source check", () => {
  it("recognizes raw and encoded values", () => {
    expect(scanPaths("get(`/tasks/${uid}/`)").violations).toEqual(["sample.ts:1 uid"]);
    expect(scanPaths('get("/tasks/" + uid)').violations).toEqual(["sample.ts:1 uid"]);
    expect(scanPaths("get(`/tasks/${encodeURIComponent(uid)}/`)").violations).toHaveLength(1);
    expect(scanPaths("get(`/tasks/${encodePathSegment(uid)}/`)")).toEqual({ checked: 1, violations: [] });
    expect(scanPaths("throw new Error(`frame ${index} missing`)")).toEqual({ checked: 0, violations: [] });
  });

  it("finds every resource path value encoded", () => {
    const files = readdirSync(RESOURCES_DIR, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    const results = files.map((file) => {
      const path = join(RESOURCES_DIR, file);
      return scanPaths(readFileSync(path, "utf8"), relative(RESOURCES_DIR, path));
    });
    expect(results.flatMap((result) => result.violations)).toEqual([]);
    // Guards against the scan silently matching nothing.
    expect(results.reduce((total, result) => total + result.checked, 0)).toBeGreaterThan(80);
  });
});
