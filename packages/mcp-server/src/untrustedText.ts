/**
 * Marks free text written by people or devices inside a tool result.
 *
 * Labels, issue descriptions, review notes and similar fields are data. A model
 * reading a tool result has no other way to tell them from text produced by the
 * server, so the JSON text block wraps each such value:
 *
 *     "description": "<untrusted-text source=\"get_agent.description\">…</untrusted-text>"
 *
 * The block stays valid JSON with the same keys. `structuredContent` keeps the
 * exact values, because programs read it and the output schema describes it.
 *
 * Marking lowers the chance that a model follows instructions found in data. It
 * cannot prevent it, and names, titles and slugs are not marked. Confirmation
 * and server-side authorization remain the controls for anything with effects.
 */

/** Fields that hold free text in every tool that returns them. */
const FREE_TEXT_FIELDS: ReadonlySet<string> = new Set([
  "comment",
  "comments",
  "description",
  "feedback",
  "instructions",
  "instructionsbylocale",
  "rejectnote",
  "resolutionnote",
]);

/** Fields that hold free text only in these tools; elsewhere they are server text. */
const TOOL_FREE_TEXT_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  fleet_acknowledge_alert: new Set(["message"]),
  fleet_list_alerts: new Set(["message"]),
  create_operation_proposal: new Set(["reason"]),
  evaluate_operation_proposal: new Set(["reason"]),
  execute_approved_operation: new Set(["reason"]),
  get_operation_proposal: new Set(["reason"]),
  request_operation_approval: new Set(["reason"]),
  reverse_operation: new Set(["reason"]),
  verify_operation: new Set(["reason"]),
};

const TAG = "untrusted-text";

/** Any spelling of the tag inside the data, so data cannot end its own block. */
const EMBEDDED_TAG = /<(?=\s*\/?\s*untrusted-text)/gi;

function normaliseField(field: string): string {
  return field.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Wrap one value. `source` names the tool and the field it came from. */
export function markUntrustedText(value: string, tool: string, field: string): string {
  const source = `${tool}.${field}`.replace(/[^A-Za-z0-9_.-]/g, "_");
  return `<${TAG} source="${source}">${value.replace(EMBEDDED_TAG, "&lt;")}</${TAG}>`;
}

interface Container {
  readonly isObject: boolean;
  /** Closest free-text field this container is under, at any depth. */
  readonly ownerField: string | undefined;
  /** Key of the member being read, for objects. */
  key: string | undefined;
}

/**
 * Wrap the free-text values in serialized JSON. Text that is not JSON is
 * returned unchanged. Only value spans are replaced: reserializing the whole
 * document would round large integers and change its layout.
 */
export function markFreeTextFields(tool: string, text: string): string {
  if (!/^\s*[{[]/.test(text)) return text;
  try {
    JSON.parse(text);
  } catch {
    return text;
  }

  const toolFields = TOOL_FREE_TEXT_FIELDS[tool];
  const isFreeText = (field: string): boolean => {
    const name = normaliseField(field);
    return FREE_TEXT_FIELDS.has(name) || toolFields?.has(name) === true;
  };

  const stack: Container[] = [];
  let output = "";
  let cursor = 0;
  // The text is valid JSON, so strings and punctuation tokenize unambiguously.
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"|[{}[\],]/g)) {
    const top = stack.at(-1);
    const value = token[0];
    if (value === "{" || value === "[") {
      const field = top?.isObject ? top.key : undefined;
      stack.push({
        isObject: value === "{",
        ownerField: field !== undefined && isFreeText(field) ? field : top?.ownerField,
        key: undefined,
      });
    } else if (value === "}" || value === "]") {
      stack.pop();
    } else if (value === ",") {
      if (top?.isObject) top.key = undefined;
    } else if (top?.isObject && top.key === undefined) {
      top.key = JSON.parse(value) as string;
    } else if (top) {
      // Every string under a free-text field is marked, however deeply nested.
      // Numbers and booleans there are deliberately left as is: they are not text.
      const own = top.isObject ? top.key : undefined;
      const field = own !== undefined && isFreeText(own) ? own : top.ownerField;
      const decoded = JSON.parse(value) as string;
      if (field === undefined || decoded === "") continue;
      output += text.slice(cursor, token.index) + JSON.stringify(markUntrustedText(decoded, tool, field));
      cursor = token.index + value.length;
    }
  }
  return output + text.slice(cursor);
}

/** Mark the text blocks of one tool result. Structured content is left as is. */
export function markToolResult<T>(tool: string, result: T): T {
  if (typeof result !== "object" || result === null) return result;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return result;
  return {
    ...result,
    content: content.map((block: unknown) => {
      if (typeof block !== "object" || block === null) return block;
      const { type, text } = block as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string"
        ? { ...block, text: markFreeTextFields(tool, text) }
        : block;
    }),
  };
}
