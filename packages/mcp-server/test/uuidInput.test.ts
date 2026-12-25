import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GetClient } from "../src/client.js";
import { registerAgentTools } from "../src/tools/agents.js";
import { registerAnnotationIssueTools } from "../src/tools/annotationIssues.js";
import { registerConsensusTools } from "../src/tools/consensus.js";
import { registerDatasetTools } from "../src/tools/datasets.js";
import { registerFleetTools } from "../src/tools/fleet.js";
import { registerProjectTools } from "../src/tools/projects.js";
import { registerQualityTools } from "../src/tools/quality.js";
import { registerStorageTools } from "../src/tools/storage.js";
import { registerWebhookTools } from "../src/tools/webhooks.js";
import { registerWorkflowTools } from "../src/tools/workflows.js";
import { uuidInputSchema } from "../src/uuidInput.js";

const COMPACT = "0123456789abcdef0123456789abcdef";
const CANONICAL = "01234567-89ab-cdef-0123-456789abcdef";

// Each of these fields is matched by the UUID pattern on its REST route.
const UUID_FIELDS: ReadonlyArray<readonly [tool: string, field: string, rest: Record<string, unknown>]> = [
  ["get_project", "uid", {}],
  ["get_project_quality_summary", "projectUid", {}],
  ["get_frame", "sequenceUid", { owner: "@some owner", slug: "name", frameIdx: 0 }],
  ["get_calibration", "sequenceUid", { owner: "@some owner", slug: "name" }],
  ["delete_agent", "uid", {}],
  ["delete_webhook", "uid", {}],
  ["test_storage_config", "uid", {}],
  ["delete_storage_config", "uid", {}],
  ["evaluate_quality", "projectUid", {}],
  ["compute_consensus", "projectUid", {}],
  ["fleet_acknowledge_alert", "uid", {}],
  ["create_annotation_issue", "sequenceUid", { toolUid: "t", problemUid: "p" }],
  ["update_annotation_issue", "sequenceUid", { issueUid: COMPACT }],
  ["update_annotation_issue", "issueUid", { sequenceUid: COMPACT }],
  ["delete_annotation_issue", "sequenceUid", { issueUid: COMPACT }],
  ["delete_annotation_issue", "issueUid", { sequenceUid: COMPACT }],
];

const closers: Array<() => Promise<void>> = [];

async function connect() {
  const getClient = vi.fn(() => {
    throw new Error("client requested");
  });
  const server = new McpServer({ name: "uuid-input-test", version: "0.0.0" });
  for (const register of [
    registerAgentTools,
    registerAnnotationIssueTools,
    registerConsensusTools,
    registerDatasetTools,
    registerFleetTools,
    registerProjectTools,
    registerQualityTools,
    registerStorageTools,
    registerWebhookTools,
    registerWorkflowTools,
  ] as Array<(server: McpServer, getClient: GetClient, allowMutations?: boolean) => void>) {
    register(server, getClient as unknown as GetClient, true);
  }
  const client = new Client({ name: "uuid-input-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  return { client, getClient };
}

/** Call a tool and report whether its handler ran. */
async function reachesHandler(name: string, args: Record<string, unknown>): Promise<boolean> {
  const { client, getClient } = await connect();
  await client.callTool({ name, arguments: args }).catch(() => undefined);
  return getClient.mock.calls.length > 0;
}

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe("UUID tool inputs", () => {
  it.each([COMPACT, CANONICAL])("accepts %s", (value) => {
    expect(uuidInputSchema.safeParse(value).success).toBe(true);
  });

  it.each(["", "..", "name", `${COMPACT}\n`, `${COMPACT}/x`, `${COMPACT}?a=b`, COMPACT.toUpperCase()])(
    "rejects %j",
    (value) => {
      expect(uuidInputSchema.safeParse(value).success).toBe(false);
    },
  );

  it.each(UUID_FIELDS)("%s validates %s before its handler runs", async (tool, field, rest) => {
    expect(await reachesHandler(tool, { ...rest, [field]: `${COMPACT}/other` })).toBe(false);
    expect(await reachesHandler(tool, { ...rest, [field]: COMPACT })).toBe(true);
    expect(await reachesHandler(tool, { ...rest, [field]: CANONICAL })).toBe(true);
  });
});
