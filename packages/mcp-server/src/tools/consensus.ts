import type { McpServer } from "@modelcontextprotocol/server";
import type { GetClient } from "../client.js";
import { uuidInputSchema } from "../uuidInput.js";
import { defineReadCatalogTool, registerReadCatalogTool } from "../catalog.js";
import { z } from "zod";
import { MUTATION_ANNOTATIONS } from "../annotations.js";

const consensusSummaryOutputSchema = z
  .object({
    meanScore: z.number(),
    medianScore: z.number(),
    minScore: z.number(),
    maxScore: z.number(),
    totalItems: z.number(),
    itemsWithConsensus: z.number(),
    scoreDistribution: z.record(z.string(), z.unknown()),
    byTaskName: z.array(z.unknown()),
  })
  .passthrough();

const CONSENSUS_CONCISE_KEYS = [
  "meanScore",
  "medianScore",
  "totalItems",
  "itemsWithConsensus",
] as const;

const getConsensusSummaryTool = defineReadCatalogTool({
  name: "get_consensus_summary",
  title: "Get consensus summary",
  description:
    "Get a consensus summary for a project. Default detail is mean/median scores and item counts. Distribution histograms require detail=full.",
  inputSchema: z.object({
    projectUid: z
      .string()
      .describe("The unique identifier (UUID) of the project"),
  }),
  outputSchema: consensusSummaryOutputSchema,
  conciseKeys: CONSENSUS_CONCISE_KEYS,
  route: {
    name: "consensus-summary",
    method: "GET",
    path: "/projects/{projectUid}/consensus/",
    response: "single",
    scope: "qc.read",
    toolset: "consensus",
  },
});

export const CONSENSUS_READ_CATALOG_TOOLS = [getConsensusSummaryTool] as const;

export function registerConsensusTools(
  server: McpServer,
  getClient: GetClient,
  allowMutations = false,
): void {
  registerReadCatalogTool(server, getClient, getConsensusSummaryTool);

  if (allowMutations) {
    server.registerTool(
      "compute_consensus",
      {
        description: "Trigger consensus computation for a project.",
        inputSchema: z.object({
          projectUid: uuidInputSchema
            .describe("The unique identifier (UUID) of the project"),
        }),
        annotations: MUTATION_ANNOTATIONS,
        _meta: {
          "avala.ai/required-scope": "qc.write",
          "avala.ai/toolset": "consensus",
        },
      },
      async ({ projectUid }) => {
        const avala = getClient("compute_consensus");
        const result = await avala.consensus.compute(projectUid);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      },
    );
  }
}
