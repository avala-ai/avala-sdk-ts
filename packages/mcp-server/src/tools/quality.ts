import type { McpServer } from "@modelcontextprotocol/server";
import type { GetClient } from "../client.js";
import { uuidInputSchema } from "../uuidInput.js";
import {
  definePageOutputSchema,
  defineReadCatalogTool,
  registerReadCatalogTool,
} from "../catalog.js";
import { z } from "zod";
import { inspectCustomerQcContextTool } from "./customerQc.js";
import { MUTATION_ANNOTATIONS } from "../annotations.js";

const qualityTargetOutputSchema = z
  .object({
    uid: z.string(),
    name: z.string(),
    metric: z.string(),
    operator: z.string(),
    threshold: z.number(),
    severity: z.string().nullable(),
    isActive: z.boolean(),
    notifyWebhook: z.boolean(),
    notifyEmails: z.array(z.string()),
    lastEvaluatedAt: z.string().nullable(),
    lastValue: z.number().nullable(),
    isBreached: z.boolean(),
    breachCount: z.number(),
    lastBreachedAt: z.string().nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
  })
  .passthrough();

const acceptanceRateBreakdownOutputSchema = z
  .object({
    key: z.string(),
    total: z.number(),
    accepted: z.number(),
    quarantined: z.number(),
    rejected: z.number(),
    acceptanceRate: z.number().nullable(),
  })
  .passthrough();

const agreementOutputSchema = z
  .object({
    compared: z.number(),
    agreed: z.number(),
    agreementRate: z.number().nullable(),
    machineAbstained: z.number(),
    notReviewed: z.number(),
    confusion: z.record(z.string(), z.record(z.string(), z.number())),
    machineRejectedHumanAccepted: z.number(),
    machineAcceptedHumanRejected: z.number(),
  })
  .passthrough();

const acceptanceSummaryOutputSchema = z
  .object({
    total: z.number(),
    byMachineVerdict: z.record(z.string(), z.number()),
    machineAcceptanceRate: z.number().nullable(),
    reviewed: z.number(),
    actualAcceptanceRate: z.number().nullable(),
    agreementRate: z.number().nullable(),
    agreement: agreementOutputSchema,
    byDeviceTier: z.array(acceptanceRateBreakdownOutputSchema),
    byOperator: z.array(acceptanceRateBreakdownOutputSchema),
    topRejectReasons: z.array(
      z.object({
        reason: z.string(),
        count: z.number(),
      }),
    ),
  })
  .passthrough();

const acceptanceCoverageOutputSchema = z
  .object({
    totalAccepted: z.number(),
    axes: z.array(
      z
        .object({
          axis: z.string(),
          cells: z.array(
            z.object({
              value: z.string(),
              count: z.number(),
            }),
          ),
          distinctValues: z.number(),
          unfilled: z.number(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

const acceptanceCriterionOutputSchema = z
  .object({
    key: z.string(),
    version: z.number(),
    status: z.string(),
    reason: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
  })
  .passthrough();

const episodeSignalsOutputSchema = z
  .object({
    status: z.string(),
    extractorVersion: z.number(),
    captureKind: z.string(),
    durationS: z.number().nullable(),
    campaignDurationS: z.number().nullable(),
    handGuardrailRequired: z.boolean().nullable(),
    handGuardrailMinHands: z.number().nullable(),
    handObservedS: z.number().nullable(),
    handMissingS: z.number().nullable(),
    handLongestGapS: z.number().nullable(),
    handGapCount: z.number().nullable(),
    mcapValid: z.boolean().nullable(),
    channels: z.array(z.string()),
    hasAudio: z.boolean().nullable(),
    hasIntrinsics: z.boolean().nullable(),
    hasDepth: z.boolean().nullable(),
    deviceTier: z.string(),
    dedupSearched: z.boolean(),
    duplicateOf: z.string(),
    axisValues: z.record(z.string(), z.unknown()),
    narrationScores: z.unknown().nullable(),
  })
  .partial()
  .passthrough();

const resultAcceptanceOutputSchema = z
  .object({
    resultUid: z.string(),
    machineVerdict: z.string(),
    criteria: z.array(acceptanceCriterionOutputSchema),
    blockingReasons: z.array(z.string()),
    unmeasured: z.array(z.string()),
    engineVersion: z.number(),
    policyRevision: z.number(),
    signalsExtractorVersion: z.number(),
    evaluatedAt: z.string().nullable(),
    signals: episodeSignalsOutputSchema,
  })
  .passthrough();

const QUALITY_TARGET_CONCISE_KEYS = [
  "uid",
  "name",
  "metric",
  "isBreached",
  "lastValue",
  "severity",
] as const;

const RESULT_ACCEPTANCE_CONCISE_KEYS = [
  "resultUid",
  "machineVerdict",
] as const;

const ACCEPTANCE_SUMMARY_CONCISE_KEYS = [
  "total",
  "reviewed",
  "machineAcceptanceRate",
  "actualAcceptanceRate",
  "agreementRate",
] as const;

const ACCEPTANCE_COVERAGE_CONCISE_KEYS = ["totalAccepted"] as const;

const listQualityTargetsTool = defineReadCatalogTool({
  name: "list_quality_targets",
  title: "List quality targets",
  description:
    "List quality targets for a project. Default detail is identity, metric, and breach state. Notification lists require detail=full.",
  inputSchema: z.object({
    projectUid: z
      .string()
      .describe("The unique identifier (UUID) of the project"),
    limit: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Maximum number of quality targets to return. Defaults to 25 when omitted.",
      ),
    cursor: z
      .string()
      .optional()
      .describe("Pagination cursor from a previous request"),
  }),
  outputSchema: definePageOutputSchema(qualityTargetOutputSchema),
  conciseKeys: QUALITY_TARGET_CONCISE_KEYS,
  route: {
    name: "quality-targets-list",
    method: "GET",
    path: "/projects/{projectUid}/quality-targets/",
    query: { limit: "limit", cursor: "cursor" },
    response: "page",
    scope: "qc.read",
    toolset: "quality",
  },
});

const getCampaignAcceptanceSummaryTool = defineReadCatalogTool({
  name: "get_campaign_acceptance_summary",
  title: "Get campaign acceptance summary",
  description:
    "Get a capture campaign's acceptance rates. Default detail is headline rates. Breakdowns require detail=full.",
  inputSchema: z.object({
    projectUid: z
      .string()
      .describe("The unique identifier (UUID) of the campaign project"),
  }),
  outputSchema: acceptanceSummaryOutputSchema,
  conciseKeys: ACCEPTANCE_SUMMARY_CONCISE_KEYS,
  route: {
    name: "campaign-acceptance-summary",
    method: "GET",
    path: "/projects/{projectUid}/acceptance/summary/",
    response: "single",
    scope: "datasets.read",
    toolset: "quality",
  },
});

const getResultAcceptanceTool = defineReadCatalogTool({
  name: "get_result_acceptance",
  title: "Get capture acceptance verdict",
  description:
    "Get the machine acceptance verdict for one capture submission. Default detail is resultUid and verdict. Criteria and signals require detail=full.",
  inputSchema: z.object({
    resultUid: z
      .string()
      .describe("The unique identifier (UUID) of the capture result"),
  }),
  outputSchema: resultAcceptanceOutputSchema,
  conciseKeys: RESULT_ACCEPTANCE_CONCISE_KEYS,
  route: {
    name: "result-acceptance",
    method: "GET",
    path: "/results/{resultUid}/acceptance/",
    response: "single",
    scope: "datasets.read",
    toolset: "quality",
  },
});

const getCampaignAcceptanceCoverageTool = defineReadCatalogTool({
  name: "get_campaign_acceptance_coverage",
  title: "Get campaign acceptance coverage",
  description:
    "Get under-covered values across reviewer-accepted captures. Default detail is totalAccepted. Axis cells require detail=full.",
  inputSchema: z.object({
    projectUid: z
      .string()
      .describe("The unique identifier (UUID) of the campaign project"),
    axes: z
      .string()
      .optional()
      .describe(
        "Optional comma-separated coverage axes, for example 'subject,environment,device_tier'",
      ),
  }),
  outputSchema: acceptanceCoverageOutputSchema,
  conciseKeys: ACCEPTANCE_COVERAGE_CONCISE_KEYS,
  route: {
    name: "campaign-acceptance-coverage",
    method: "GET",
    path: "/projects/{projectUid}/acceptance/coverage/",
    query: { axes: "axes" },
    response: "single",
    scope: "datasets.read",
    toolset: "quality",
  },
});

export const QUALITY_READ_CATALOG_TOOLS = [
  inspectCustomerQcContextTool,
  listQualityTargetsTool,
  getResultAcceptanceTool,
  getCampaignAcceptanceSummaryTool,
  getCampaignAcceptanceCoverageTool,
] as const;

export function registerQualityTools(
  server: McpServer,
  getClient: GetClient,
  allowMutations = false,
): void {
  registerReadCatalogTool(server, getClient, inspectCustomerQcContextTool);
  registerReadCatalogTool(server, getClient, listQualityTargetsTool);
  registerReadCatalogTool(server, getClient, getResultAcceptanceTool);
  registerReadCatalogTool(server, getClient, getCampaignAcceptanceSummaryTool);
  registerReadCatalogTool(server, getClient, getCampaignAcceptanceCoverageTool);

  if (allowMutations) {
    server.registerTool(
      "evaluate_quality",
      {
        description:
          "Evaluate all quality targets for a project and return their current status.",
        inputSchema: z.object({
          projectUid: uuidInputSchema
            .describe(
              "The unique identifier (UUID) of the project to evaluate",
            ),
        }),
        annotations: MUTATION_ANNOTATIONS,
        _meta: {
          "avala.ai/required-scope": "qc.write",
          "avala.ai/toolset": "quality",
        },
      },
      async ({ projectUid }) => {
        const avala = getClient("evaluate_quality");
        const evaluations = await avala.qualityTargets.evaluate(projectUid);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(evaluations, null, 2),
            },
          ],
        };
      },
    );
  }
}
