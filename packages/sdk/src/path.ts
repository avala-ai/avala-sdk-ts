/**
 * C0 controls, DEL and C1 controls. URL parsers silently drop some of these
 * (tab, line feed, carriage return), so a path containing one is never sent.
 */
export const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * Encode one caller-supplied value as exactly one URL path segment.
 *
 * Pass the raw value. It is always encoded once, so a value that already
 * contains percent escapes is treated as literal text: `a%20b` is sent as
 * `a%2520b` and names the resource whose identifier is `a%20b`.
 *
 * Values that cannot be a single segment are refused rather than rewritten:
 * empty strings, `.`, `..`, and anything containing a slash, a backslash or a
 * control character.
 */
export function encodePathSegment(value: string | number, name = "value"): string {
  // Checked at runtime because JavaScript callers bypass the parameter type.
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error(`Path argument '${name}' must be a string or number.`);
  }

  const text = String(value);
  if (
    text === "" ||
    text === "." ||
    text === ".." ||
    /[/\\]/.test(text) ||
    CONTROL_CHARACTER_PATTERN.test(text)
  ) {
    throw new Error(`Path argument '${name}' is not a valid URL path segment.`);
  }
  return encodeURIComponent(text);
}
