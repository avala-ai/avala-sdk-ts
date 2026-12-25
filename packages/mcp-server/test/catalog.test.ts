import { readFileSync } from "node:fs";
import { snakeToCamel } from "../../sdk/src/http.js";
import { mcapEpisodeWire } from "./fixtures/mcap-episode.js";
import {
  customerQcTarget,
  customerQcWireContext,
} from "./fixtures/customer-qc-context.js";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildCatalogQuery,
  defineCompositeReadCatalogTool,
  defineListOutputSchema,
  defineReadCatalogTool,
  registerCompositeReadCatalogTool,
  registerReadCatalogTool,
  renderCatalogPath,
} from "../src/catalog.js";
import {
  AGENT_READ_CATALOG_TOOLS,
  registerAgentTools,
} from "../src/tools/agents.js";
import {
  ANNOTATION_ISSUE_READ_CATALOG_TOOLS,
  registerAnnotationIssueTools,
} from "../src/tools/annotationIssues.js";
import {
  CONSENSUS_READ_CATALOG_TOOLS,
  registerConsensusTools,
} from "../src/tools/consensus.js";
import {
  DATASET_READ_CATALOG_TOOLS,
  registerDatasetTools,
} from "../src/tools/datasets.js";
import {
  EXPORT_READ_CATALOG_TOOLS,
  registerExportTools,
} from "../src/tools/exports.js";
import {
  FLEET_READ_CATALOG_TOOLS,
  registerFleetTools,
} from "../src/tools/fleet.js";
import {
  ORGANIZATION_READ_CATALOG_TOOLS,
  registerOrganizationTools,
} from "../src/tools/organizations.js";
import {
  QUALITY_READ_CATALOG_TOOLS,
  registerQualityTools,
} from "../src/tools/quality.js";
import {
  registerSliceTools,
  SLICE_READ_CATALOG_TOOLS,
} from "../src/tools/slices.js";
import {
  registerStorageTools,
  STORAGE_READ_CATALOG_TOOLS,
} from "../src/tools/storage.js";
import {
  registerTaskTools,
  TASK_READ_CATALOG_TOOLS,
} from "../src/tools/tasks.js";
import {
  registerWebhookTools,
  WEBHOOK_READ_CATALOG_TOOLS,
} from "../src/tools/webhooks.js";
import { WORKFLOW_COMPOSITE_READ_CATALOG_TOOLS } from "../src/tools/workflows.js";
import {
  registerWorkforceTools,
  WORKFORCE_MUTATION_CATALOG_TOOLS,
  WORKFORCE_READ_CATALOG_TOOLS,
} from "../src/tools/workforce.js";

interface ManifestRoute {
  app: string;
  declares_scope?: string[];
  methods: string[];
  mcp_idempotent_mutation_methods?: string[];
  name: string;
  path: string;
  scope_enforced_domain?: string | null;
  shadow_scope_domain?: string | null;
}

const routeManifestPath = fileURLToPath(
  new URL("../../../../../server/api_route_manifest.json", import.meta.url),
);
const monorepoAvailable = existsSync(
  fileURLToPath(new URL("../../../../../DOCTRINE.md", import.meta.url)),
);
const routeManifestAvailable = existsSync(routeManifestPath);
if (monorepoAvailable && !routeManifestAvailable) {
  throw new Error("Monorepo API route manifest is missing.");
}
const routeManifest = routeManifestAvailable
  ? (JSON.parse(readFileSync(routeManifestPath, "utf8")) as ManifestRoute[])
  : [];

type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
}>;

const SAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  inspect_customer_qc_context: customerQcTarget,
  list_datasets: { limit: 5, cursor: "next-page" },
  get_dataset: { uid: "00000000-0000-0000-0000-000000000001" },
  list_sequences: { owner: "robotics-team", slug: "warehouse-bags", limit: 10 },
  list_mcap_episodes: { owner: "robotics-team", slug: "warehouse-bags", limit: 10 },
  get_mcap_episode: { owner: "robotics-team", slug: "warehouse-bags", episodeUid: mcapEpisodeWire.uid },
  get_sequence: {
    owner: "robotics-team",
    slug: "warehouse-bags",
    sequenceUid: "00000000-0000-0000-0000-000000000002",
  },
  get_sequence_outcome: {
    owner: "robotics-team",
    slug: "warehouse-bags",
    sequenceUid: "00000000-0000-0000-0000-000000000002",
  },
  list_sequence_outcomes: {
    owner: "robotics-team",
    slug: "warehouse-bags",
    outcome: "mistake_and_recovery",
    evaluationMembership: "held_out_eval",
    source: "human",
    autonomyLevel: "teleoperation",
    modelVersion: "policy-v3",
    limit: 10,
  },
  get_dataset_health: { owner: "robotics-team", slug: "warehouse-bags" },
  preview_curation_candidates: {
    datasetUid: "00000000-0000-0000-0000-000000000001",
    unit: "sequence",
    qcDimension: "sequence_workflow",
    requiredState: "customer_approved",
    limit: 10,
  },
  list_capture_submissions: {
    datasetUid: "00000000-0000-0000-0000-000000000020",
    status: "pending",
    limit: 10,
  },
  get_capture_submission: { resultUid: "00000000-0000-0000-0000-000000000021" },
  list_capture_campaigns: {
    datasetUid: "00000000-0000-0000-0000-000000000020",
  },
  list_slices: { owner: "robotics-team", limit: 10 },
  get_slice: { owner: "robotics-team", slug: "training-set" },
  list_tasks: {
    project: "00000000-0000-0000-0000-000000000003",
    status: "active",
    limit: 10,
  },
  get_task: { uid: "00000000-0000-0000-0000-000000000004" },
  list_organizations: { limit: 10 },
  get_organization: { slug: "robotics-team" },
  list_agents: { limit: 10 },
  get_agent: { uid: "00000000-0000-0000-0000-000000000005" },
  list_webhooks: { limit: 10 },
  list_storage_configs: { limit: 10 },
  list_quality_targets: {
    projectUid: "00000000-0000-0000-0000-000000000006",
    limit: 10,
  },
  get_result_acceptance: { resultUid: "00000000-0000-0000-0000-000000000019" },
  get_campaign_acceptance_summary: {
    projectUid: "00000000-0000-0000-0000-000000000006",
  },
  get_campaign_acceptance_coverage: {
    projectUid: "00000000-0000-0000-0000-000000000006",
    axes: "subject,device_tier",
  },
  get_consensus_summary: { projectUid: "00000000-0000-0000-0000-000000000007" },
  fleet_list_devices: { status: "online", type: "camera", limit: 10 },
  fleet_get_device: { uid: "00000000-0000-0000-0000-000000000008" },
  fleet_list_recordings: {
    device: "00000000-0000-0000-0000-000000000008",
    status: "ready",
    limit: 10,
  },
  fleet_get_recording: { uid: "00000000-0000-0000-0000-000000000009" },
  fleet_list_events: {
    recording: "00000000-0000-0000-0000-000000000009",
    device: "00000000-0000-0000-0000-000000000008",
    type: "hard_brake",
    severity: "warning",
    limit: 10,
  },
  fleet_list_alerts: {
    status: "open",
    severity: "warning",
    device: "00000000-0000-0000-0000-000000000008",
    rule: "00000000-0000-0000-0000-000000000010",
    limit: 10,
  },
  fleet_list_rules: { enabled: true, limit: 10 },
  list_annotation_issues_by_sequence: {
    sequenceUid: "00000000-0000-0000-0000-000000000011",
    datasetItemUid: "00000000-0000-0000-0000-000000000012",
    projectUid: "00000000-0000-0000-0000-000000000013",
  },
  list_annotation_issues_by_dataset: {
    owner: "robotics-team",
    datasetSlug: "warehouse-bags",
    sequenceUid: "00000000-0000-0000-0000-000000000011",
  },
  get_annotation_issue_metrics: {
    owner: "robotics-team",
    datasetSlug: "warehouse-bags",
    sequenceUid: "00000000-0000-0000-0000-000000000011",
  },
  list_qc_tools: { datasetType: "lidar" },
  list_exports: { limit: 10, cursor: "next-page" },
  get_export_status: { uid: "00000000-0000-0000-0000-000000000018" },
  get_workforce_operations_overview: {
    windowDays: 14,
    attentionLimit: 5,
  },
  get_coworker_journey: {
    coworkerUid: "00000000000000000000000000000007",
  },
  list_blocked_onboarding_coworkers: { limit: 10 },
  list_coworker_training_candidates: {
    completedFrom: "2026-01-01T00:00:00Z",
    completedBefore: "2026-09-01T00:00:00Z",
    limit: 10,
    cursor: "00000000000000000000000000000006",
  },
  list_workforce_training_cohort_evidence: {
    journeyUid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    cohortStartedFrom: "2026-03-02T00:00:00Z",
    cohortStartedBefore: "2026-03-09T00:00:00Z",
    limit: 10,
  },
  get_workforce_coworker_reliability: {
    observedFrom: "2026-09-01T00:00:00Z",
    observedBefore: "2026-09-02T00:00:00Z",
    limit: 25,
  },
  get_workforce_batch_attention: {
    batchUid: "00000000000000000000000000000001",
  },
  list_workforce_batches: {
    organizationUid: "00000000000000000000000000000002",
    projectUid: "00000000000000000000000000000003",
    datasetUid: "00000000000000000000000000000004",
    sequenceUid: "00000000000000000000000000000005",
    status: "available",
    priority: "high",
    limit: 25,
    cursor: "00000000000000000000000000000006",
  },
  get_workforce_dispatch_health: {
    organizationUid: "00000000000000000000000000000002",
    projectUid: "00000000000000000000000000000003",
    datasetUid: "00000000000000000000000000000004",
    sequenceUid: "00000000000000000000000000000005",
    priority: "high",
    limit: 25,
    cursor: "00000000000000000000000000000006",
  },
  get_workforce_dispatch_observations: {
    observedFrom: "2026-08-01T00:00:00Z",
    observedBefore: "2026-09-01T00:00:00Z",
    batchUid: "00000000000000000000000000000001",
    organizationUid: "00000000000000000000000000000002",
    projectUid: "00000000000000000000000000000003",
    datasetUid: "00000000000000000000000000000004",
    sequenceUid: "00000000000000000000000000000005",
    currentStatus: "available",
    currentPriority: "high",
    limit: 25,
    cursor: "00000000000000000000000000000006",
  },
  get_workforce_dispatch_outcomes: {
    releasedFrom: "2026-09-01T00:00:00Z",
    releasedBefore: "2026-10-01T00:00:00Z",
    thresholdDays: 7,
    organizationUid: "00000000000000000000000000000002",
    projectUid: "00000000000000000000000000000003",
    datasetUid: "00000000000000000000000000000004",
    sequenceUid: "00000000000000000000000000000005",
    currentPriority: "high",
    limit: 25,
    cursor: "00000000000000000000000000000006",
  },

  list_workforce_operation_events: {
    occurredFrom: "2026-08-01T00:00:00Z",
    occurredBefore: "2026-09-01T00:00:00Z",
    eventKind: "work_batch",
    operation: "priority_changed",
    source: "mcp",
    batchUid: "00000000000000000000000000000001",
    limit: 25,
    cursor: "00000000000000000000000000000008",
  },
  get_workforce_operation_event: {
    operationEventUid: "00000000000000000000000000000009",
  },
  list_workforce_groups: {
    search: "lidar",
    hasActiveApprovedCoworkers: true,
    limit: 25,
    cursor: "00000000000000000000000000000006",
  },
  list_workforce_group_members: {
    groupUid: "00000000000000000000000000000006",
    active: true,
    approved: true,
    hasActiveWork: false,
    limit: 25,
    cursor: "00000000000000000000000000000007",
  },
  preview_workforce_group_membership_impact: {
    groupUid: "00000000000000000000000000000006",
    coworkerUid: "00000000000000000000000000000007",
    operation: "remove",
    limit: 25,
    cursor: "00000000000000000000000000000008",
  },
  list_workforce_batch_units: {
    batchUid: "00000000000000000000000000000001",
    status: "in_progress",
    assigned: true,
    workflowRole: "review",
    limit: 25,
    cursor: "00000000000000000000000000000002",
  },
  get_workforce_sequence_status: {
    sequenceUid: "00000000000000000000000000000005",
  },
  list_workforce_assignment_candidates: {
    workUnitUid: "00000000000000000000000000000006",
    windowDays: 14,
    limit: 25,
    cursor: "00000000000000000000000000000007",
  },
  list_workforce_batch_staffing_candidates: {
    batchUid: "00000000000000000000000000000001",
    allocated: false,
    windowDays: 14,
    limit: 25,
    cursor: "00000000000000000000000000000007",
  },
  list_workforce_batch_coworker_activity: {
    batchUid: "00000000000000000000000000000001",
    allocated: true,
    windowDays: 14,
    limit: 25,
    cursor: "00000000000000000000000000000007",
  },
  preview_workforce_batch_allocation_impact: {
    batchUid: "00000000000000000000000000000001",
    coworkerUid: "00000000000000000000000000000007",
    operation: "add",
  },
};

const READ_CATALOG_TOOLS = [
  ...DATASET_READ_CATALOG_TOOLS,
  ...SLICE_READ_CATALOG_TOOLS,
  ...TASK_READ_CATALOG_TOOLS,
  ...ORGANIZATION_READ_CATALOG_TOOLS,
  ...AGENT_READ_CATALOG_TOOLS,
  ...WEBHOOK_READ_CATALOG_TOOLS,
  ...STORAGE_READ_CATALOG_TOOLS,
  ...QUALITY_READ_CATALOG_TOOLS,
  ...CONSENSUS_READ_CATALOG_TOOLS,
  ...FLEET_READ_CATALOG_TOOLS,
  ...ANNOTATION_ISSUE_READ_CATALOG_TOOLS,
  ...EXPORT_READ_CATALOG_TOOLS,
  ...WORKFORCE_READ_CATALOG_TOOLS,
] as const;

const SCOPE_BY_DOMAIN: Record<string, string> = {
  dataset: "datasets.read",
  slice: "slices.read",
  task: "tasks.read",
  organization: "organizations.read",
  agent: "agents.read",
  webhook: "webhooks.read",
  storage: "storage.read",
  quality_control: "qc.read",
  fleet: "fleet.read",
  export: "exports.read",
  workforce: "workforce.read",
};

const TOOLSET_BY_DOMAIN: Record<string, string> = {
  dataset: "datasets",
  slice: "slices",
  task: "tasks",
  organization: "organizations",
  agent: "agents",
  webhook: "webhooks",
  storage: "storage",
  quality_control: "quality",
  fleet: "fleet",
  export: "exports",
  workforce: "staff",
};

function expectedToolsetForRoute(
  route: ManifestRoute,
  scopeDomain: string | null | undefined,
): string | undefined {
  if (route.name.startsWith("workforce-")) return "staff";
  if (route.name === "customer-qc-context") return "quality";
  if (route.path.includes("/consensus/")) return "consensus";
  if (route.app === "quality_control") return "quality";
  if (route.path.includes("/sequences/")) return "sequences";
  if (!scopeDomain && route.app === "dataset") return "datasets";
  return scopeDomain ? TOOLSET_BY_DOMAIN[scopeDomain] : undefined;
}

function manifestPathPattern(path: string): RegExp {
  let pattern = path.replace(/^api\/v1\//, "");
  if (pattern.startsWith("^")) pattern = pattern.slice(1);
  if (pattern.endsWith("$")) pattern = pattern.slice(0, -1);
  pattern = pattern.replace(/\(\?P<[^>]+>/g, "(?:");
  pattern = pattern.replace(/<[^>]+>/g, "[^/]+");
  return new RegExp(`^/${pattern}$`);
}

describe("declarative MCP catalog", () => {
  it.each([
    { extra: {}, expected: { "avala.ai/required-scope": "datasets.read" } },
    {
      extra: { additionalScopes: ["qc.read"] },
      expected: { "avala.ai/required-scopes": ["datasets.read", "qc.read"] },
    },
    {
      extra: { alternativeScopes: ["operations.proposal.read"] },
      expected: {
        "avala.ai/required-any-scopes": ["datasets.read", "operations.proposal.read"],
      },
    },
    {
      extra: { alternativeScopes: ["operations.proposal.read"], additionalScopes: ["qc.read"] },
      expected: {
        "avala.ai/required-any-scopes": ["datasets.read", "operations.proposal.read"],
        "avala.ai/required-scopes": ["qc.read"],
      },
    },
  ])(
    "keeps additional scopes conjunctive without changing alternative semantics: %j",
    ({ extra, expected }) => {
      const server = { registerTool: vi.fn() };
      registerReadCatalogTool(
        server as never,
        (() => { throw new Error("no I/O at registration"); }) as never,
        defineReadCatalogTool({
          name: "scope_example",
          title: "Scope example",
          description: "Scope example",
          inputSchema: z.object({}),
          outputSchema: z.object({}),
          route: {
            name: "scope-example", method: "GET", path: "/example/",
            response: "single", scope: "datasets.read", toolset: "quality",
            ...extra,
          },
        }),
      );
      expect(server.registerTool.mock.calls[0]![1]._meta).toEqual({
        "avala.ai/rest-route": "scope-example",
        "avala.ai/rest-method": "GET",
        "avala.ai/toolset": "quality",
        ...expected,
      });
    },
  );

  it("registers and executes every catalog read through its declared transport", async () => {
    const registrations = new Map<
      string,
      { config: Record<string, unknown>; handler: ToolHandler }
    >();
    const calls: {
      method: "GET";
      path: string;
      query?: Record<string, string>;
    }[] = [];
    const sampleEntity = {
      uid: "result",
      name: "Result dataset",
      slug: "result-dataset",
      itemCount: 1,
      dataType: "image",
      isSequence: true,
      type: "image_classification",
      project: "project-result",
      createdAt: "2026-08-24T00:00:00Z",
      updatedAt: "2026-08-24T00:00:00Z",
      handle: null,
      logo: null,
      industry: "robotics",
      plan: "enterprise",
      isVerified: true,
      isActive: true,
      memberCount: 5,
      teamCount: 2,
      role: "owner",
      billingStatus: "active",
      joinedAt: "2026-08-24T00:00:00Z",
      publicSlug: "result-dataset",
      description: "Robotics team",
      website: "https://example.com",
      email: null,
      phone: null,
      datasetCount: 1,
      projectCount: 1,
      sliceCount: 1,
      allowedDomains: ["example.com"],
      slugEditsRemaining: 3,
      events: ["task.completed"],
      callbackUrl: "https://example.com/agent-callback",
      taskTypes: ["annotation"],
      executionStats: { completed: 1 },
      targetUrl: "https://example.com/webhook",
      provider: "aws_s3",
      s3BucketName: "robotics-data",
      s3BucketRegion: "us-west-2",
      s3BucketPrefix: "datasets/",
      s3IsAccelerated: false,
      s3AuthMethod: "iam_role",
      gcStorageBucketName: null,
      r2AccountId: null,
      r2PublicBaseUrl: null,
      lastVerifiedAt: "2026-08-24T00:00:00Z",
      metric: "acceptance_rate",
      operator: "gte",
      threshold: 0.95,
      severity: "warning",
      notifyWebhook: true,
      notifyEmails: ["quality@example.com"],
      lastEvaluatedAt: "2026-08-24T00:00:00Z",
      lastValue: 0.97,
      isBreached: false,
      breachCount: 0,
      lastBreachedAt: null,
      meanScore: 0.9,
      medianScore: 0.92,
      minScore: 0.7,
      maxScore: 1,
      totalItems: 10,
      itemsWithConsensus: 8,
      scoreDistribution: { "0.8-1.0": 8 },
      byTaskName: [{ taskName: "label", meanScore: 0.9, count: 8 }],
      tags: ["warehouse"],
      firmwareVersion: "1.0.0",
      metadata: { location: "warehouse" },
      lastSeenAt: "2026-08-24T00:00:00Z",
      device: "00000000-0000-0000-0000-000000000008",
      durationSeconds: 60,
      sizeBytes: 1024,
      topicCount: 2,
      topics: [{ name: "/camera/front" }],
      startedAt: "2026-08-24T00:00:00Z",
      endedAt: "2026-08-24T00:01:00Z",
      recording: "00000000-0000-0000-0000-000000000009",
      label: "Hard brake",
      timestamp: "2026-08-24T00:00:30Z",
      durationMs: 500,
      rule: "00000000-0000-0000-0000-000000000010",
      message: "Threshold exceeded",
      triggeredAt: "2026-08-24T00:00:30Z",
      acknowledgedAt: null,
      acknowledgedBy: null,
      resolvedAt: null,
      resolutionNote: null,
      enabled: true,
      condition: { type: "threshold" },
      actions: [{ type: "webhook" }],
      scope: { deviceTypes: ["camera"] },
      hitCount: 1,
      lastHitAt: null,
      ownerName: "robotics-team",
      organization: null,
      visibility: "private",
      subSlices: [],
      sourceData: [],
      featuredSliceItemUrls: [],
      customUuid: null,
      key: "sequence-key",
      status: "created",
      statusLabel: "Created",
      observedAt: "2026-08-24T00:00:00Z",
      workflowRevisionUid: null,
      transitionMode: "sequence",
      availableTransitions: [],
      featuredImage: null,
      numberOfFrames: 1,
      predefinedLabels: [],
      frames: [],
      metrics: null,
      datasetUid: "00000000000000000000000000000020",
      sequenceUid: "00000000000000000000000000000011",
      allowLidarCalibration: false,
      lidarCalibrationEnabled: false,
      cameraCalibrationEnabled: false,
      cropData: null,
      datasetSlug: "result-dataset",
      datasetStatus: "created",
      sequenceCount: 0,
      totalFrames: 0,
      s3Prefix: null,
      gcStoragePrefix: null,
      lastUpdatedAt: null,
      sequences: [],
      ingestOk: true,
      issues: [],
      resultUid: "00000000-0000-0000-0000-000000000021",
      itemUid: "00000000000000000000000000000022",
      playbackUrl: "https://media.example/capture.mp4",
      mediaWidth: 1920,
      mediaHeight: 1080,
      durationS: 12.5,
      audio: true,
      submitter: {
        uid: "00000000-0000-0000-0000-000000000023",
        username: "operator",
      },
      submittedAt: "2026-08-24T00:00:00Z",
      rejectReason: null,
      rejectNote: null,
      reviewedBy: null,
      reviewedAt: null,
      episodeUid: null,
      extractionStatus: null,
      channels: null,
      thumbnailUrl: null,
      acceptance: {
        machineVerdict: "accept",
        blockingReasons: [],
        unmeasured: [],
        evaluatedAt: "2026-08-24T00:01:00Z",
      },
      campaign: {
        uid: "00000000-0000-0000-0000-000000000024",
        name: "Warehouse capture",
        taskDescription: {
          spec: "front-view",
          name: "Front view",
          config: {
            captureKind: "video",
            captureTier: "standard",
            camera: "rear",
            durationS: 15,
            audio: true,
            orientation: "landscape",
            clipsPerSession: 2,
            handGuardrail: true,
            handGuardrailMinHands: 2,
            subject: "warehouse tote",
            subjectByLocale: {},
            instructions: "Keep both hands in frame.",
            instructionsByLocale: {},
          },
        },
      },
    };
    const annotationIssue = {
      uid: "00000000-0000-0000-0000-000000000017",
      datasetItemUid: "00000000-0000-0000-0000-000000000012",
      sequenceUid: "00000000-0000-0000-0000-000000000011",
      project: {
        uid: "00000000-0000-0000-0000-000000000013",
        name: "Warehouse QC",
      },
      reporter: {
        username: "reviewer",
        picture: null,
        fullName: "Avala Reviewer",
        type: "customer",
        isStaff: false,
      },
      priority: "high",
      severity: "moderate",
      description: "Incorrect class",
      status: "open",
      tool: {
        uid: "00000000-0000-0000-0000-000000000014",
        name: "Cuboid",
        default: true,
      },
      problem: {
        uid: "00000000-0000-0000-0000-000000000015",
        title: "Wrong class",
      },
      wrongClass: "car",
      correctClass: "truck",
      shouldReAnnotate: true,
      shouldDelete: false,
      framesAffected: "1,2",
      coordinates: { x: 1, y: 2, z: 3 },
      queryParams: { camera: "front" },
      createdAt: "2026-08-24T00:00:00Z",
      closedAt: null,
      objectUid: "00000000-0000-0000-0000-000000000016",
    };
    const sequenceOutcome = {
      uid: "00000000-0000-0000-0000-000000000026",
      sequenceUid: "00000000-0000-0000-0000-000000000002",
      version: 2,
      isCurrent: true,
      outcome: "mistake_and_recovery",
      progress: 0.75,
      quality: 4,
      speed: 2,
      subtasks: [{ label: "regrasp", startTs: 1.5, endTs: 4, outcome: null }],
      mistakeType: "grasp_slip",
      recoveryType: "regrasp",
      failureStage: "",
      autonomyLevel: "teleoperation",
      modelVersion: "",
      evaluationMembership: "held_out_eval",
      leakageGroups: { location: "kitchen-3" },
      source: "human",
      labeledBy: null,
      confidence: null,
      createdAt: "2026-09-30T00:00:00Z",
      updatedAt: "2026-09-30T00:00:00Z",
    };
    const annotationIssueTool = {
      uid: "00000000-0000-0000-0000-000000000014",
      name: "Cuboid",
      datasetType: "lidar",
      default: true,
      problems: [
        {
          uid: "00000000-0000-0000-0000-000000000015",
          title: "Wrong class",
        },
      ],
    };
    const annotationIssueMetrics = {
      statusCount: { open: 3 },
      priorityCount: { high: 2, medium: 1 },
      severityCount: { critical: 1, moderate: 2 },
      meanSecondsCloseTimeAll: 120,
      meanSecondsCloseTimeCustomer: 150,
      meanUnresolvedIssueAgeAll: 300,
      meanUnresolvedIssueAgeCustomer: 360,
      objectCountByAnnotationIssueProblemUid: [
        {
          annotationIssueProblemUid: "00000000-0000-0000-0000-000000000015",
          count: 4,
        },
      ],
    };
    const exportItem = {
      uid: "00000000-0000-0000-0000-000000000018",
      name: "Warehouse labels",
      format: "avala-json-external",
      filterQueryString: null,
      totalTaskCount: 20,
      exportedTaskCount: 20,
      downloadUrl: "https://downloads.example.com/export.json",
      status: "exported",
      datasets: ["00000000-0000-0000-0000-000000000001"],
      slices: [],
      projects: ["00000000-0000-0000-0000-000000000013"],
      createdAt: "2026-08-24T00:00:00Z",
    };
    const captureProgress = {
      totalSlots: 2,
      notRecorded: 0,
      awaitingReview: 1,
      accepted: 1,
      rejected: 0,
      recaptureRequested: 0,
    };
    const captureConfig = {
      captureKind: "video",
      captureTier: "standard",
      camera: "rear",
      durationS: 15,
      audio: true,
      orientation: "landscape",
      clipsPerSession: 2,
      handGuardrail: true,
      handGuardrailMinHands: 2,
      subject: "warehouse tote",
      subjectByLocale: {},
      instructions: "Keep both hands in frame.",
      instructionsByLocale: {},
    };
    const captureCampaigns = {
      campaigns: [
        {
          projectUid: "00000000-0000-0000-0000-000000000025",
          name: "Warehouse capture",
          status: "active",
          createdAt: "2026-08-24T00:00:00Z",
          finishedAt: null,
          config: captureConfig,
          progress: captureProgress,
          canManage: true,
          taskDescriptions: [
            {
              spec: "front-view",
              name: "Front view",
              config: captureConfig,
              progress: captureProgress,
            },
          ],
        },
      ],
      progress: captureProgress,
    };
    const acceptanceSummary = {
      total: 2,
      byMachineVerdict: { accept: 1, reject: 1 },
      machineAcceptanceRate: 0.5,
      reviewed: 2,
      actualAcceptanceRate: 0.5,
      agreementRate: 1,
      agreement: {
        compared: 2,
        agreed: 2,
        agreementRate: 1,
        machineAbstained: 0,
        notReviewed: 0,
        confusion: { accept: { accept: 1 }, reject: { reject: 1 } },
        machineRejectedHumanAccepted: 0,
        machineAcceptedHumanRejected: 0,
      },
      byDeviceTier: [],
      byOperator: [],
      topRejectReasons: [{ reason: "too_short", count: 1 }],
    };
    const resultAcceptance = {
      resultUid: "00000000-0000-0000-0000-000000000019",
      machineVerdict: "quarantine",
      criteria: [
        {
          key: "capture_health",
          version: 1,
          status: "insufficient_evidence",
          reason: null,
          detail: {},
        },
      ],
      blockingReasons: [],
      unmeasured: ["capture_health"],
      engineVersion: 3,
      policyRevision: 2,
      signalsExtractorVersion: 4,
      evaluatedAt: "2026-08-24T00:00:00Z",
      signals: {
        status: "extracted",
        extractorVersion: 4,
        captureKind: "mcap",
        durationS: 180,
        channels: ["/camera/video"],
        deviceTier: "lidar_current",
        dedupSearched: true,
        axisValues: {},
        narrationScores: null,
      },
    };
    const acceptanceCoverage = {
      totalAccepted: 1,
      axes: [
        {
          axis: "subject",
          cells: [{ value: "fold laundry", count: 1 }],
          distinctValues: 1,
          unfilled: 0,
        },
      ],
    };
    const curationPreview = {
      datasetUid: "00000000000000000000000000000001",
      unit: "sequence",
      criterion: {
        dimension: "sequence_workflow",
        requiredState: "customer_approved",
        minimumConsensus: null,
        projectUid: null,
        taskName: null,
        deliverableId: null,
        deliverableStateField: null,
        evidenceStatus: "available",
      },
      candidateUids: [],
      counts: {
        selected: 0,
        excludedByMembership: 0,
        missingQcEvidence: 0,
        rejectedByThreshold: 0,
      },
      hasMore: false,
      nextCursor: null,
      limitations: [],
    };
    const workforceOperationsOverview = {
      generatedAt: "2026-08-29T20:00:00Z",
      window: { days: 14, startsAt: "2026-08-15T20:00:00Z" },
      coworkers: {
        total: 3,
        accountStatus: { active: 2, inactive: 1 },
        onboarding: {
          joinedInWindow: 1,
          loggedInInWindow: 2,
          neverLoggedIn: 1,
          phoneVerified: 2,
          phoneUnverified: 1,
          missingProfile: 0,
        },
        workRoles: { assignee: 2, reviewer: 1, dataCollection: 1 },
      },
      sessions: {
        createdInWindow: 4,
        workersInWindow: 2,
        byStatus: {
          pending: 0,
          ready: 0,
          assigned: 1,
          finished: 3,
          abandoned: 0,
        },
        expiredAssigned: 1,
      },
      workQueues: {
        batchesByStatus: { available: 1, unavailable: 1, archived: 0 },
        unitsByStatus: {
          unavailable: 0,
          backlog: 2,
          inProgress: 1,
          inReview: 1,
          completed: 10,
          error: 1,
        },
        unassignedBacklog: 2,
        attentionBatches: [
          {
            batchUid: "00000000000000000000000000000001",
            batchStatus: "available",
            priority: "high",
            errorUnits: 1,
            inReviewUnits: 1,
          },
        ],
      },
      attention: [
        {
          code: "errored_work_units",
          severity: "blocking",
          count: 1,
          remediation: "Inspect the affected batches.",
        },
      ],
    };
    const workforceTrainingCandidates = {
      generatedAt: "2026-08-29T20:00:00Z",
      window: {
        completedFrom: "2026-01-01T00:00:00Z",
        completedBefore: "2026-09-01T00:00:00Z",
      },
      coverage: {
        scanOrder: "coworker_uid",
        candidateOrder: "earliest_completed_at",
        scannedCoworkers: 0,
        matchedLearningIdentities: 0,
        notLinkedLearningIdentities: 0,
        completedTrainingCoworkers: 0,
        excludedWithPaidOutcomes: 0,
        globalEarliestComplete: false,
      },
      candidates: [],
      hasMore: false,
      nextCursor: null,
    };
    const workforceTrainingCohortEvidence = {
      generatedAt: "2026-09-03T12:05:00Z",
      learningGeneratedAt: "2026-09-03T12:00:00Z",
      criteria: {
        journeyUid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        cohortStartedFrom: "2026-03-02T00:00:00Z",
        cohortStartedBefore: "2026-03-09T00:00:00Z",
        boundary: "half_open",
      },
      definitions: {
        cohortStart: "stored_journey_enrollment",
        cohortHistoryCoverage: "current_stored_enrollment_rows_only",
        progressPoint:
          "latest_completed_step_fact_in_current_journey_modules",
        progressPointIsNot: "page_abandonment_or_actual_stall",
        productionOutput:
          "current_visible_non_practice_nonobsolete_task_results_after_completion",
        productionHistoryCoverage: "current_result_rows_and_status_only",
        sequenceResultCoverage: "not_included",
        summaryScope: "returned_coworker_scan_page",
        practicePopulation:
          "returned_current_cohort_members_without_observed_currently_qualifying_output",
        practiceOutcomeHistory:
          "current_user_step_progress_rows_after_current_enrollment; deleted_rows_and_prior_content_versions_unavailable",
        practiceFailureWithoutPass:
          "unresolved_recorded_evidence_not_causal_dropoff_or_actual_stall",
        practiceLoadFailureInterpretation:
          "positive_rows_are_recorded_product_failure_evidence; absence_does_not_prove_success; no_coworker_skill_inference",
        practicePageAggregation:
          "sum_matching_current_exercise_step_uids_across_every_unchanged_cursor_page; global_claims_require_single_page_global_reconciliation_or_full_scan_sum_matching_repeated_cohort_total",
      },
      cohort: {
        currentStoredLearningMembers: 0,
        evidenceCoverage: "current_stored_enrollment_rows_only",
      },
      progressEvidence: {
        source: "analytics_step_facts",
        availability: "not_queried_no_matched_cohort_records",
        sourceCompletionWatermark: null,
      },
      coverage: {
        scanOrder: "coworker_uid",
        scannedCoworkers: 0,
        matchedLearningIdentities: 0,
        notLinkedLearningIdentities: 0,
        inWindowCohortMembers: 0,
        outsideWindowEnrollments: 0,
        notEnrolledInJourney: 0,
        progressPointsAvailable: 0,
        progressPointsContentUnmapped: 0,
        progressPointsWithoutMatchingCompletedFact: 0,
        progressPointsRollupNotComputed: 0,
        globalReconciliationComplete: true,
      },
      summary: {
        started: 0,
        completedCurrentEnrollment: 0,
        trainingIncomplete: 0,
        observedCurrentlyQualifyingOutput: 0,
        completedWithoutCurrentlyQualifyingOutput: 0,
        withoutObservedCurrentlyQualifyingOutput: 0,
        completionRate: null,
        currentOutputRateFromCompleted: null,
        overallCurrentYield: null,
      },
      practiceExerciseEvidence: {
        availability:
          "not_queried_no_returned_members_without_observed_current_output",
        learningGeneratedAt: null,
        population: {
          scope:
            "returned_current_cohort_members_without_observed_currently_qualifying_output",
          returnedMembersWithoutObservedCurrentlyQualifyingOutput: 0,
          matchedCurrentLearningMembers: 0,
        },
        outcomeEvidence: {
          source: "user_step_progress.practice_results",
          coverage:
            "not_queried_no_returned_members_without_observed_current_output",
        },
        loadFailureEvidence: {
          source: "practice_task_load_failures",
          conservativeRecordingStartedAt: null,
          windowCoverage:
            "not_queried_no_returned_members_without_observed_current_output",
          delivery: "best_effort_client_diagnostics",
        },
        currentJourneyExerciseCount: null,
        exercises: [],
      },
      members: [],
      hasMore: false,
      nextCursor: null,
    };
    const workforceCoworkerReliability = {
      generatedAt: "2026-09-03T20:00:00Z",
      measurement: {
        scope: "sampled_global_work_queue",
        summaryScope: "page",
        observationWindow: {
          observedFrom: "2026-09-01T00:00:00Z",
          observedBefore: "2026-09-02T00:00:00Z",
          boundary: "half_open",
        },
        storageAvailableAt: "2026-08-31T00:00:00Z",
        storageWindowStatus: "complete",
        storageWindowComplete: true,
        observationDefinition:
          "A successful self-service request to the initial page of the coworker's global available-work-batches queue. Continuation pages are excluded because an empty later page does not mean the global queue was empty.",
        samplingDefinition:
          "Only the first response per coworker, UTC day, and outcome is retained. A later different outcome on the same day is retained separately.",
        visibleQueueCountDefinition:
          "Counts describe only the returned response page and are lower bounds when another page exists.",
        outputDefinition:
          "At least one recorded non-practice result creation or work-unit transition from IN_PROGRESS to IN_REVIEW or COMPLETED inside the same window.",
        classificationDefinition:
          "Task shortage requires no output plus only recorded no-eligible-work observations. Any recorded eligible queue or active assignment puts a no-output coworker in work-available; mixed evidence therefore never becomes task shortage. This is an operational follow-up signal, not proof of deliberate idleness.",
        identityDefinition:
          "Rows contain only the coworker's stable public UID; names, contact details, pay, rankings, customer payloads, and group details are excluded.",
        recordingMode: "sampled_best_effort",
        recordingCompletenessProven: false,
        legacyBackfillPerformed: false,
      },
      coverage: {
        evidenceScope: "page",
        returnedCoworkers: 0,
        recordedObservations: 0,
        recordedObservationDays: 0,
        preStorageObservations: 0,
        coworkersWithActivityEvidenceUnavailable: 0,
      },
      summary: {
        outputObserved: 0,
        noOutputTaskShortageObserved: 0,
        noOutputWorkAvailableObserved: 0,
        activityEvidenceUnavailable: 0,
      },
      coworkers: [],
      hasMore: false,
      nextCursor: null,
    };
    const coworkerJourney = {
      generatedAt: "2026-08-29T20:00:00Z",
      coworkerUid: "00000000000000000000000000000007",
      displayName: "Ari",
      account: {
        active: true,
        approvedForWork: true,
        phoneVerified: true,
        joinedAt: "2026-01-02T20:00:00Z",
        lastLoginAt: null,
      },
      workRoles: {
        assignee: false,
        reviewer: false,
        dataCollection: false,
      },
      learning: {
        identity: { status: "not_linked" },
        learningAccess: null,
        onboarding: null,
        training: null,
        taskAccess: null,
      },
      production: {
        results: {
          scope: "visible_non_practice",
          total: 0,
          byStatus: { pending: 0, accepted: 0, rejected: 0, overlooked: 0 },
          firstCreatedAt: null,
          lastCreatedAt: null,
          firstAcceptedAt: null,
          lastAcceptedAt: null,
        },
        sessions: {
          scope: "non_practice",
          total: 0,
          byStatus: {
            pending: 0,
            ready: 0,
            assigned: 0,
            finished: 0,
            abandoned: 0,
          },
          firstCreatedAt: null,
          lastCreatedAt: null,
        },
        workUnits: {
          scope: "non_practice_or_unscoped",
          assignedUnits: {
            total: 0,
            byStatus: {
              unavailable: 0,
              backlog: 0,
              inProgress: 0,
              inReview: 0,
              completed: 0,
              error: 0,
            },
          },
          transitions: {
            submittedForReview: 0,
            completed: 0,
            abandoned: 0,
            errored: 0,
            firstActivityAt: null,
            lastActivityAt: null,
          },
        },
      },
      diagnosis: {
        currentStage: "learning_identity",
        nextRequiredStep: {
          code: "link_learning_identity",
          evidence: [
            {
              source: "learning",
              fact: "identity.status",
              observed: "not_linked",
            },
          ],
        },
        blocker: {
          code: "learning_identity_not_linked",
          evidence: [
            {
              source: "learning",
              fact: "identity.status",
              observed: "not_linked",
            },
          ],
        },
      },
    };
    const workforceBatchAttention = {
      generatedAt: "2026-08-29T20:00:00Z",
      batchUid: "00000000000000000000000000000001",
      batchStatus: "available",
      priority: "high",
      unitsByStatus: {
        unavailable: 0,
        backlog: 2,
        inProgress: 1,
        inReview: 0,
        completed: 10,
        error: 1,
      },
      unitsByRole: {
        firstPass: {
          unavailable: 0,
          backlog: 1,
          inProgress: 1,
          inReview: 0,
          completed: 10,
          error: 0,
        },
        review: {
          unavailable: 0,
          backlog: 1,
          inProgress: 0,
          inReview: 0,
          completed: 0,
          error: 0,
        },
        escalation: {
          unavailable: 0,
          backlog: 0,
          inProgress: 0,
          inReview: 0,
          completed: 0,
          error: 0,
        },
        unspecified: {
          unavailable: 0,
          backlog: 0,
          inProgress: 0,
          inReview: 0,
          completed: 0,
          error: 1,
        },
      },
      queueAge: {
        oldestBacklogUpdatedAt: {
          firstPass: "2026-08-29T18:00:00Z",
          review: "2026-08-29T19:00:00Z",
          escalation: null,
          unspecified: null,
        },
        oldestErrorUpdatedAt: "2026-08-29T17:00:00Z",
      },
      attention: {
        errorUnits: 1,
        reviewBacklogUnits: 1,
        escalationBacklogUnits: 0,
      },
    };
    const workforceBatchInventory = {
      generatedAt: "2026-08-29T20:00:00Z",
      batches: [
        {
          batchUid: "00000000000000000000000000000001",
          batchStatus: "available",
          priority: "high",
          staffingMode: "allocated",
          lineContext: {
            organizationUid: "00000000000000000000000000000002",
            projectUid: "00000000000000000000000000000003",
            datasetUid: "00000000000000000000000000000004",
            sequenceUid: "00000000000000000000000000000005",
          },
          unitsByStatus: {
            unavailable: 0,
            backlog: 2,
            inProgress: 1,
            inReview: 0,
            completed: 10,
            error: 1,
          },
          createdAt: "2026-08-28T20:00:00Z",
          updatedAt: "2026-08-29T19:58:00Z",
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceGroupCatalog = {
      generatedAt: "2026-08-29T20:00:00Z",
      groups: [
        {
          groupUid: "00000000000000000000000000000006",
          name: "first-pass-lidar",
          memberCounts: {
            coworkers: 12,
            activeCoworkers: 10,
            activeApprovedCoworkers: 8,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceGroupMembers = {
      generatedAt: "2026-08-29T20:00:00Z",
      groupUid: "00000000000000000000000000000006",
      members: [
        {
          coworkerUid: "00000000000000000000000000000007",
          displayName: "Ari",
          readiness: {
            active: true,
            approved: true,
            hasActiveWork: false,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceGroupMembershipImpact = {
      generatedAt: "2026-08-29T20:00:00Z",
      operation: "remove",
      groupUid: "00000000000000000000000000000006",
      coworkerUid: "00000000000000000000000000000007",
      currentMembership: true,
      readiness: {
        active: true,
        approved: true,
        hasActiveWork: false,
      },
      effect: {
        scope: "global_group",
        mayAffectPlatformCapabilities: true,
        wouldChangeMembership: true,
        coworkerReadyForNewWork: true,
        assignedInProgressGroupWorkUnits: 0,
        removalBlockedByActiveGroupWork: false,
      },
      affectedBatchesByStatus: {
        available: 1,
        unavailable: 0,
        archived: 0,
      },
      affectedGroupUnitsByStatus: {
        unavailable: 0,
        backlog: 2,
        inProgress: 0,
        inReview: 0,
        completed: 10,
        error: 0,
      },
      affectedBatches: [
        {
          batchUid: "00000000000000000000000000000008",
          batchStatus: "available",
          lineContext: {
            organizationUid: "00000000000000000000000000000002",
            projectUid: "00000000000000000000000000000003",
            datasetUid: "00000000000000000000000000000004",
            sequenceUid: "00000000000000000000000000000005",
          },
          groupUnitsByStatus: {
            unavailable: 0,
            backlog: 2,
            inProgress: 0,
            inReview: 0,
            completed: 10,
            error: 0,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceBatchUnits = {
      generatedAt: "2026-08-29T20:00:00Z",
      batchUid: "00000000000000000000000000000001",
      batchStatus: "available",
      lineContext: {
        organizationUid: "00000000000000000000000000000002",
        projectUid: "00000000000000000000000000000003",
        datasetUid: "00000000000000000000000000000004",
        sequenceUid: "00000000000000000000000000000005",
      },
      units: [
        {
          workUnitUid: "00000000000000000000000000000006",
          status: "in_progress",
          taskName: "cuboid",
          workflowRole: "review",
          assigned: true,
          updatedAt: "2026-08-29T19:58:00Z",
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceAssignmentCandidates = {
      generatedAt: "2026-08-29T20:00:00Z",
      batchUid: "00000000000000000000000000000001",
      batchStatus: "available",
      lineContext: {
        organizationUid: "00000000000000000000000000000002",
        projectUid: "00000000000000000000000000000003",
        datasetUid: "00000000000000000000000000000004",
        sequenceUid: "00000000000000000000000000000005",
      },
      workUnitUid: "00000000000000000000000000000006",
      workUnitStatus: "backlog",
      assigned: false,
      updatedAt: "2026-08-29T19:58:00Z",
      signalWindow: {
        days: 14,
        startsAt: "2026-08-15T20:00:00.000Z",
      },
      signalScope: {
        taskName: "cuboid",
        workflowRole: "review",
      },
      candidates: [
        {
          coworkerUid: "00000000000000000000000000000007",
          operationalSignals: {
            completedWorkUnits: 12,
            abandonedWorkUnits: 2,
            erroredWorkUnits: 1,
            lastCompletedAt: "2026-08-29T18:00:00Z",
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceBatchStaffingCandidates = {
      generatedAt: "2026-08-29T20:00:00Z",
      batchUid: "00000000000000000000000000000001",
      batchStatus: "unavailable",
      staffingMode: "allocated",
      lineContext: {
        organizationUid: "00000000000000000000000000000002",
        projectUid: "00000000000000000000000000000003",
        datasetUid: "00000000000000000000000000000004",
        sequenceUid: "00000000000000000000000000000005",
      },
      signalWindow: {
        days: 14,
        startsAt: "2026-08-15T20:00:00.000Z",
      },
      signalScope: {
        organizationUid: "00000000000000000000000000000002",
        batchUid: "00000000000000000000000000000001",
      },
      candidates: [
        {
          coworkerUid: "00000000000000000000000000000007",
          currentAllocation: false,
          readiness: {
            active: true,
            approved: true,
            hasActiveWork: false,
          },
          matchingGroupUnitsByStatus: {
            unavailable: 0,
            backlog: 2,
            inProgress: 0,
            inReview: 0,
            completed: 10,
            error: 0,
          },
          operationalSignals: {
            completedWorkUnits: 12,
            abandonedWorkUnits: 2,
            erroredWorkUnits: 1,
            lastCompletedAt: "2026-08-29T18:00:00Z",
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceBatchCoworkerActivity = {
      generatedAt: "2026-08-29T20:00:00Z",
      batchUid: "00000000000000000000000000000001",
      batchStatus: "available",
      staffingMode: "allocated",
      lineContext: {
        organizationUid: "00000000000000000000000000000002",
        projectUid: "00000000000000000000000000000003",
        datasetUid: "00000000000000000000000000000004",
        sequenceUid: "00000000000000000000000000000005",
      },
      activityWindow: {
        days: 14,
        startsAt: "2026-08-15T20:00:00.000Z",
      },
      coworkers: [
        {
          coworkerUid: "00000000000000000000000000000007",
          currentAllocation: true,
          readiness: {
            active: true,
            approved: true,
            hasActiveWork: true,
          },
          assignedUnitsByStatus: {
            unavailable: 0,
            backlog: 0,
            inProgress: 2,
            inReview: 1,
            completed: 10,
            error: 1,
          },
          activity: {
            submittedForReviewWorkUnits: 9,
            completedWorkUnits: 8,
            abandonedWorkUnits: 1,
            erroredWorkUnits: 1,
            lastActivityAt: "2026-08-29T18:00:00Z",
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const workforceBatchAllocationImpact = {
      generatedAt: "2026-08-29T20:00:00Z",
      operation: "add",
      batchUid: "00000000000000000000000000000001",
      coworkerUid: "00000000000000000000000000000007",
      batchStatus: "unavailable",
      staffingMode: "allocated",
      batchUpdatedAt: "2026-08-29T19:58:00Z",
      lineContext: {
        organizationUid: "00000000000000000000000000000002",
        projectUid: "00000000000000000000000000000003",
        datasetUid: "00000000000000000000000000000004",
        sequenceUid: "00000000000000000000000000000005",
      },
      currentAllocation: false,
      readiness: {
        active: true,
        approved: true,
        hasActiveWork: false,
      },
      matchingGroupUnitsByStatus: {
        unavailable: 0,
        backlog: 2,
        inProgress: 0,
        inReview: 0,
        completed: 10,
        error: 0,
      },
      effect: {
        scope: "batch",
        wouldChangeAllocation: true,
        qualifiedForBatchWork: true,
        currentEligibility: false,
        projectedEligibility: true,
        activeAssignedBatchWorkUnits: 0,
        removalBlockedByActiveBatchWork: false,
        eligibleAllocatedCoworkersAfterChange: 1,
        removalWouldLeaveAvailableBatchUnstaffed: false,
      },
    };
    const workforceDispatchHealth = {
      generatedAt: "2026-08-29T20:00:00Z",
      measurement: {
        scope: "current_snapshot",
        summaryScope: "page",
        unit: "work_unit",
        releasedDefinition:
          "BACKLOG work unit in a currently AVAILABLE batch.",
        claimableDefinition:
          "Released work unit with an active, approved group member who has no IN_PROGRESS work in an AVAILABLE batch and, for allocated batches, has an active allocation.",
        historicalWindowSupported: false,
      },
      summary: {
        availableBatches: 0,
        batchesWithBacklog: 0,
        batchesWithClaimableWork: 0,
        batchesWithBlockedWork: 0,
        emptyBatches: 0,
        releasedBacklogWorkUnits: 0,
        claimableBacklogWorkUnits: 0,
        blockedBacklogWorkUnits: 0,
      },
      batches: [],
      hasMore: false,
      nextCursor: null,
      observationReceipt: {
        persistenceStatus: "not_applicable_empty_page",
        observationSource: "staff_dispatch_health",
        scope: "returned_page",
        sampling: "first_identical_state_per_batch_per_utc_hour",
        observedAt: "2026-08-29T20:00:00Z",
        batchesInPage: 0,
        definition:
          "Immutable state sampled when staff requested a dispatch-health page. Identical state is stored at most once per batch per UTC hour; different states in the same hour remain distinct. This is sampled observation, not continuous history, and gaps between successful reads are unobserved.",
      },
    };
    const workforceDispatchOutcomes = {
      generatedAt: "2026-09-15T20:00:00Z",
      measurement: {
        scope: "observed_release_history",
        summaryScope: "page",
        releaseWindow: {
          releasedFrom: "2026-09-01T00:00:00Z",
          releasedBefore: "2026-10-01T00:00:00Z",
          boundary: "half_open",
        },
        thresholdDays: 7,
        releaseInstrumentationStartedAt: "2026-09-01T00:00:00Z",
        queueVisibilityStorageAvailableAt: "2026-09-01T00:00:00Z",
        releaseDefinition:
          "First database-observed transition of the batch into AVAILABLE after release instrumentation.",
        queueVisibilityDefinition:
          "First recorded server-generated queue response for a coworker authorized and approved for work, containing the batch or one of its eligible BACKLOG work units while the coworker had no active work; coworker identity is not stored and client receipt is not proven.",
        queueVisibilityDelayDefinition:
          "Elapsed seconds from observed release to first recorded queue visibility, rounded up. This is recorded exposure evidence, not proof that the batch could not have been visible earlier.",
        firstClaimDefinition:
          "Earliest recorded work-unit transition into IN_PROGRESS at or after the observed batch release.",
        claimDelayDefinition:
          "Elapsed seconds from observed release to first recorded claim, rounded up to preserve threshold classification.",
        thresholdDefinition:
          "A claim at or before release plus threshold_days is within threshold.",
        currentContextDefinition:
          "Batch line context, lifecycle status, priority, and staffing mode reflect report time, not release time. Filters on those fields also use current values.",
        queueVisibilitySupported: true,
        historicalBlockersSupported: false,
        legacyBackfillPerformed: false,
      },
      coverage: {
        releaseEvidenceScope: "filtered_population",
        queueVisibilityEvidenceScope: "page",
        claimEvidenceScope: "page",
        filterScopeBatchesCreatedBeforeWindowEnd: 0,
        observedReleaseBatchesInWindow: 0,
        batchesWithUnobservableWindowMembership: 0,
        releaseWindowObservationStatus: "complete",
        releaseWindowMembershipComplete: true,
        returnedBatches: 0,
        queueVisibilityObservedBatches: 0,
        queueVisibilityObservedAfterStorageGapBatches: 0,
        queueVisibilityTimeUnavailableBatches: 0,
        noRecordedQueueVisibilityBatches: 0,
        claimTimeObservedBatches: 0,
        claimTimeUnavailableBatches: 0,
        noRecordedClaimBatches: 0,
      },
      summary: {
        claimedWithinThreshold: 0,
        claimedAfterThreshold: 0,
        noRecordedClaimOverdue: 0,
        noRecordedClaimPending: 0,
        claimTimeUnavailable: 0,
      },
      batches: [],
      hasMore: false,
      nextCursor: null,
    };

    const workforceDispatchObservations = {
      generatedAt: "2026-09-03T20:00:00Z",
      measurement: {
        scope: "sampled_dispatch_observation_history",
        summaryScope: "page",
        observationWindow: {
          observedFrom: "2026-08-01T00:00:00Z",
          observedBefore: "2026-09-01T00:00:00Z",
          boundary: "half_open",
        },
        storageAvailableAt: "2026-08-01T00:00:00Z",
        observationSource: "staff_dispatch_health",
        sampling: "first_identical_state_per_batch_per_utc_hour",
        observationDefinition:
          "Immutable state sampled when staff requested a dispatch-health page. Identical state is stored at most once per batch per UTC hour; different states in the same hour remain distinct. This is sampled observation, not continuous history, and gaps between successful reads are unobserved.",
        absenceDefinition:
          "No observation means no staff dispatch-health response recorded that returned batch state in the interval. It does not prove the line was healthy, unchanged, unavailable to coworkers, or continuously monitored.",
        currentContextDefinition:
          "Batch lifecycle, priority, staffing mode, and line context reflect report time, not observation time. Filters on those fields also use current values.",
        continuousHistorySupported: false,
        legacyBackfillPerformed: false,
      },
      coverage: {
        evidenceScope: "page",
        storageWindowStatus: "available",
        returnedObservations: 0,
        returnedDistinctBatches: 0,
        observedEvidenceRows: 0,
        preStorageAnomalyRows: 0,
      },
      summary: {
        statusObservations: {
          empty: 0,
          drained: 0,
          blocked: 0,
          partiallyBlocked: 0,
          claimable: 0,
        },
        blockerObservations: {
          noWorkUnits: 0,
          noEligibleGroupMembers: 0,
          noEligibleAllocatedGroupMembers: 0,
          eligibleCoworkersBusy: 0,
        },
      },
      observations: [],
      hasMore: false,
      nextCursor: null,
    };

    const workforceOperationEvent = {
      generatedAt: "2026-09-03T20:00:00Z",
      eventUid: "00000000000000000000000000000009",
      eventKind: "work_batch",
      operation: "priority_changed",
      occurredAt: "2026-09-03T19:59:00Z",
      target: {
        batchUid: "00000000000000000000000000000001",
        sequenceUid: null,
        groupUid: null,
        coworkerUid: null,
        workUnitUid: null,
        allocationUid: null,
      },
      effect: {
        previousStatus: null,
        currentStatus: null,
        previousPriority: "medium",
        currentPriority: "high",
        previousStaffingMode: null,
        currentStaffingMode: null,
        previousMembership: null,
        currentMembership: null,
        previousAllocation: null,
        currentAllocation: null,
        previousAssigned: null,
        currentAssigned: null,
        workUnitsCreated: null,
      },
      provenance: {
        source: "mcp",
        actorRecorded: true,
        clientRecorded: true,
        reasonRecorded: true,
      },
      verification: { status: "complete", issues: [] },
    };
    const workforceOperationEventHistory = {
      generatedAt: "2026-09-03T20:00:00Z",
      measurement: {
        scope: "immutable_workforce_operation_history",
        summaryScope: "page",
        occurrenceWindow: {
          occurredFrom: "2026-08-01T00:00:00Z",
          occurredBefore: "2026-09-01T00:00:00Z",
          boundary: "half_open",
        },
        ordering: "ascending_opaque_event_uid",
        absenceDefinition:
          "No returned event means no immutable operation record matched the requested filters and window. It does not prove that no change occurred before the relevant ledger existed or through an uninstrumented mutation path.",
        storageDefinition:
          "A ledger window is available when its database table existed for the full requested interval. This describes storage availability, not proof that every mutation path emitted an event.",
        legacyBackfillPerformed: false,
      },
      coverage: {
        evidenceScope: "page",
        queriedEventKinds: ["work_batch"],
        ledgerWindows: {
          workBatch: {
            queried: true,
            storageAvailableAt: "2026-07-01T00:00:00Z",
            storageWindowStatus: "available",
          },
          sequence: {
            queried: false,
            storageAvailableAt: "2026-07-02T00:00:00Z",
            storageWindowStatus: "available",
          },
          groupMembership: {
            queried: false,
            storageAvailableAt: "2026-07-03T00:00:00Z",
            storageWindowStatus: "available",
          },
        },
        returnedEvents: 1,
        verification: { complete: 1, partial: 0, unavailable: 0 },
      },
      summary: {
        eventKinds: { workBatch: 1, sequence: 0, groupMembership: 0 },
        operations: {
          batchCreated: 0,
          priorityChanged: 1,
          statusChanged: 0,
          workUnitAssigned: 0,
          workUnitDeassigned: 0,
          coworkerAllocated: 0,
          coworkerDeallocated: 0,
          memberAdded: 0,
          memberRemoved: 0,
          unknown: 0,
        },
      },
      events: [
        {
          eventEvidenceStatus: "observed",
          ...workforceOperationEvent,
          occurredAt: "2026-08-10T10:15:00Z",
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
    const transport = {
      requestPage: vi.fn(
        async (path: string, query?: Record<string, string>) => {
          calls.push({ method: "GET", path, query });
          return {
            items: [
              path.endsWith("/mcap-episodes/")
                ? snakeToCamel(mcapEpisodeWire)
                : path === "/exports/"
                ? exportItem
                : path.endsWith("/sequence-outcomes/")
                  ? sequenceOutcome
                  : sampleEntity,
            ],
            nextCursor: null,
            previousCursor: null,
            hasMore: false,
          };
        },
      ),
      requestSingle: vi.fn(
        async (path: string, query?: Record<string, string>) => {
          calls.push({ method: "GET", path, query });
          if (path.includes("/mcap-episodes/")) return snakeToCamel(mcapEpisodeWire);
          if (path.endsWith("/annotation-issues/metrics/"))
            return annotationIssueMetrics;
          if (path.startsWith("/customer-qc/"))
            return snakeToCamel(customerQcWireContext);
          if (
            path.endsWith(
              "/results/00000000-0000-0000-0000-000000000019/acceptance/",
            )
          ) {
            return resultAcceptance;
          }
          if (path.endsWith("/acceptance/summary/")) return acceptanceSummary;
          if (path.endsWith("/acceptance/coverage/")) return acceptanceCoverage;
          if (path.endsWith("/capture-campaigns/")) return captureCampaigns;
          if (path.endsWith("/curation-preview/")) return curationPreview;
          if (path === "/admin/workforce/overview/")
            return workforceOperationsOverview;
          if (path === "/admin/workforce/coworkers/onboarding-blockers/")
            return snakeToCamel(JSON.parse(readFileSync(new URL("./fixtures/onboarding-blockers.json", import.meta.url), "utf8")));
          if (path === "/admin/workforce/coworkers/training-candidates/")
            return workforceTrainingCandidates;
          if (
            path ===
            "/admin/workforce/coworkers/training-cohort-evidence/"
          )
            return workforceTrainingCohortEvidence;
          if (path === "/admin/workforce/coworkers/reliability/")
            return workforceCoworkerReliability;
          if (
            path ===
            "/admin/workforce/coworkers/00000000000000000000000000000007/journey/"
          )
            return coworkerJourney;
          if (path === "/admin/workforce/batches/")
            return workforceBatchInventory;
          if (path === "/admin/workforce/dispatch-health/")
            return workforceDispatchHealth;
          if (path === "/admin/workforce/dispatch-observations/")
            return workforceDispatchObservations;
          if (path === "/admin/workforce/dispatch-outcomes/")
            return workforceDispatchOutcomes;
          if (path === "/admin/workforce/operation-events/")
            return workforceOperationEventHistory;
          if (
            path ===
            "/admin/workforce/operation-events/00000000000000000000000000000009/"
          )
            return workforceOperationEvent;
          if (path === "/admin/workforce/groups/")
            return workforceGroupCatalog;
          if (
            path ===
            "/admin/workforce/groups/00000000000000000000000000000006/members/"
          )
            return workforceGroupMembers;
          if (
            path ===
            "/admin/workforce/groups/00000000000000000000000000000006/members/00000000000000000000000000000007/impact/"
          )
            return workforceGroupMembershipImpact;
          if (
            path ===
            "/admin/workforce/batches/00000000000000000000000000000001/attention/"
          )
            return workforceBatchAttention;
          if (
            path ===
            "/admin/workforce/batches/00000000000000000000000000000001/units/"
          )
            return workforceBatchUnits;
          if (
            path ===
            "/admin/workforce/work-units/00000000000000000000000000000006/assignment-candidates/"
          )
            return workforceAssignmentCandidates;
          if (
            path ===
            "/admin/workforce/batches/00000000000000000000000000000001/staffing-candidates/"
          )
            return workforceBatchStaffingCandidates;
          if (
            path ===
            "/admin/workforce/batches/00000000000000000000000000000001/coworker-activity/"
          )
            return workforceBatchCoworkerActivity;
          if (
            path ===
            "/admin/workforce/batches/00000000000000000000000000000001/coworkers/00000000000000000000000000000007/allocation-impact/"
          )
            return workforceBatchAllocationImpact;
          if (path.startsWith("/exports/")) return exportItem;
          if (path.endsWith("/outcome/")) return sequenceOutcome;
          return sampleEntity;
        },
      ),
      requestList: vi.fn(
        async (path: string, query?: Record<string, string>) => {
          calls.push({ method: "GET", path, query });
          if (path === "/qc-available-tools/") return [annotationIssueTool];
          if (path.includes("/annotation-issues/")) return [annotationIssue];
          return [sampleEntity];
        },
      ),
    };
    const server = {
      tool: vi.fn(),
      registerTool: vi.fn(
        (
          name: string,
          config: Record<string, unknown>,
          handler: ToolHandler,
        ) => {
          registrations.set(name, { config, handler });
        },
      ),
    };
    registerDatasetTools(
      server as never,
      (() => ({ transport })) as never,
      true,
    );
    registerSliceTools(server as never, (() => ({ transport })) as never);
    registerTaskTools(server as never, (() => ({ transport })) as never);
    registerOrganizationTools(
      server as never,
      (() => ({ transport })) as never,
    );
    registerAgentTools(server as never, (() => ({ transport })) as never);
    registerWebhookTools(server as never, (() => ({ transport })) as never);
    registerStorageTools(server as never, (() => ({ transport })) as never);
    registerQualityTools(server as never, (() => ({ transport })) as never);
    registerConsensusTools(server as never, (() => ({ transport })) as never);
    registerFleetTools(server as never, (() => ({ transport })) as never);
    registerAnnotationIssueTools(
      server as never,
      (() => ({ transport })) as never,
    );
    registerExportTools(server as never, (() => ({ transport })) as never);
    registerWorkforceTools(server as never, (() => ({ transport })) as never);

    for (const definition of READ_CATALOG_TOOLS) {
      const manifestRoute = routeManifest.find(
        (route) => route.name === definition.route.name,
      );
      if (monorepoAvailable) {
        expect(
          manifestRoute,
          `${definition.name} route is absent from the server manifest`,
        ).toBeDefined();
        expect(manifestRoute!.methods).toContain(
          definition.route.method.toLowerCase(),
        );

        const scopeDomain =
          manifestRoute!.scope_enforced_domain ??
          manifestRoute!.shadow_scope_domain;
        const expectedScopes = manifestRoute!.declares_scope?.length
          ? manifestRoute!.declares_scope!
          : scopeDomain
            ? [SCOPE_BY_DOMAIN[scopeDomain]]
            : [];
        expect(
          [
            definition.route.scope,
            ...(definition.route.alternativeScopes ?? []),
            ...(definition.route.additionalScopes ?? []),
          ].sort(),
        ).toEqual([...expectedScopes].sort());
        const expectedToolset = expectedToolsetForRoute(
          manifestRoute!,
          scopeDomain,
        );
        expect(definition.route.toolset).toBe(expectedToolset);
      }

      const registration = registrations.get(definition.name)!;
      const config = registration.config as {
        annotations: Record<string, unknown>;
        outputSchema: unknown;
        _meta: Record<string, unknown>;
      };
      expect(config.outputSchema).toBe(definition.outputSchema);
      expect(config.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      });
      expect(config._meta).toMatchObject({
        "avala.ai/rest-route": definition.route.name,
        "avala.ai/rest-method": definition.route.method,
        ...(definition.route.alternativeScopes
          ? {
              "avala.ai/required-any-scopes": [
                definition.route.scope,
                ...definition.route.alternativeScopes,
              ],
            }
          : definition.route.additionalScopes
            ? {
                "avala.ai/required-scopes": [
                  definition.route.scope,
                  ...definition.route.additionalScopes,
                ],
              }
            : { "avala.ai/required-scope": definition.route.scope }),
        "avala.ai/toolset": definition.route.toolset,
      });

      const callCount = calls.length;
      const result = await registration.handler(SAMPLE_ARGS[definition.name]!);
      expect(calls).toHaveLength(callCount + 1);
      const actualCall = calls.at(-1)!;
      expect(actualCall.method).toBe(definition.route.method);
      expect(actualCall.path).toBe(
        renderCatalogPath(definition.route.path, SAMPLE_ARGS[definition.name]!),
      );
      expect(actualCall.query).toEqual(
        buildCatalogQuery(
          definition.route.query,
          SAMPLE_ARGS[definition.name]!,
          definition.route.fixedQuery,
        ),
      );
      if (manifestRoute) {
        expect(
          manifestPathPattern(manifestRoute.path).test(actualCall.path),
        ).toBe(true);
      }
      expect(result.structuredContent).toBeDefined();
      expect(JSON.parse(result.content[0]!.text)).toEqual(
        definition.route.response === "list"
          ? (result.structuredContent as { items: unknown[] }).items
          : result.structuredContent,
      );
    }
  });

  it.skipIf(!monorepoAvailable)(
    "pins every reviewed mutation to an idempotent enforcing route",
    () => {
      for (const definition of WORKFORCE_MUTATION_CATALOG_TOOLS) {
        const manifestRoute = routeManifest.find(
          (candidate) => candidate.name === definition.route.name,
        );
        expect(
          manifestRoute,
          `${definition.name} route is absent from the server manifest`,
        ).toBeDefined();
        expect(manifestRoute!.methods).toContain(
          definition.route.method.toLowerCase(),
        );
        expect(manifestRoute!.mcp_idempotent_mutation_methods).toContain(
          definition.route.method.toLowerCase(),
        );
        expect(manifestRoute!.declares_scope).toEqual([
          definition.route.scope,
        ]);
        expect(definition.route.scope).toMatch(/\.write$/);
        expect(definition.route.toolset).toBe("staff");
        expect(
          manifestPathPattern(manifestRoute!.path).test(
            renderCatalogPath(definition.route.path, {
              batchUid: "00000000000000000000000000000001",
              groupUid: "00000000000000000000000000000004",
              coworkerUid: "00000000000000000000000000000005",
              workUnitUid: "00000000000000000000000000000002",
              sequenceUid: "00000000000000000000000000000003",
            }),
          ),
        ).toBe(true);
      }
    },
  );

  it.skipIf(!monorepoAvailable)(
    "pins every composite dependency to the route manifest",
    () => {
      for (const definition of WORKFLOW_COMPOSITE_READ_CATALOG_TOOLS) {
        for (const route of definition.routes) {
          const manifestRoute = routeManifest.find(
            (candidate) => candidate.name === route.name,
          );
          expect(
            manifestRoute,
            `${definition.name} dependency ${route.name} is absent from the server manifest`,
          ).toBeDefined();
          expect(manifestRoute!.methods).toContain(route.method.toLowerCase());
          expect(
            manifestPathPattern(manifestRoute!.path).test(
              renderCatalogPath(route.path, {}),
            ),
          ).toBe(true);

          const scopeDomain =
            manifestRoute!.scope_enforced_domain ??
            manifestRoute!.shadow_scope_domain;
          expect(scopeDomain).toBeDefined();
          expect(route.scope).toBe(SCOPE_BY_DOMAIN[scopeDomain!]);
          expect(route.toolset).toBe(TOOLSET_BY_DOMAIN[scopeDomain!]);
        }
      }
    },
  );

  it("encodes one path segment and rejects values that could change routes", () => {
    expect(
      renderCatalogPath("/datasets/{owner}/{slug}/", {
        owner: "person@example.com",
        slug: "bag 1",
      }),
    ).toBe("/datasets/person%40example.com/bag%201/");
    expect(() =>
      renderCatalogPath("/datasets/{owner}/", { owner: "../admin" }),
    ).toThrow("not a valid URL path segment");
    expect(() =>
      renderCatalogPath("/datasets/{owner}/", { owner: "a\tb" }),
    ).toThrow("not a valid URL path segment");
    expect(() => renderCatalogPath("/datasets/{owner}/", {})).toThrow(
      "must be a string or number",
    );
    expect(() =>
      renderCatalogPath("//attacker.example/{owner}/", { owner: "safe" }),
    ).toThrow("must be an absolute, trailing-slash API path");
    expect(() => renderCatalogPath("/datasets/{not-valid}/", {})).toThrow(
      "contains an invalid placeholder",
    );
  });

  it("maps only present primitive query arguments", () => {
    expect(
      buildCatalogQuery(
        { dataType: "data_type", limit: "limit", cursor: "cursor" },
        { dataType: "mcap", limit: 25, cursor: undefined },
      ),
    ).toEqual({ data_type: "mcap", limit: "25" });
    expect(
      buildCatalogQuery(
        { limit: "limit" },
        { limit: 500 },
        { limit: "100", status: "open" },
      ),
    ).toEqual({
      limit: "100",
      status: "open",
    });
  });

  it("wraps bare REST lists for structured content while preserving text compatibility", async () => {
    const itemSchema = z.object({ uid: z.string(), name: z.string() }).strip();
    const definition = defineReadCatalogTool({
      name: "list_example_items",
      title: "List example items",
      description: "List example items.",
      inputSchema: z.object({ kind: z.string().optional() }),
      outputSchema: defineListOutputSchema(itemSchema),
      route: {
        name: "example-items",
        method: "GET",
        path: "/example-items/",
        query: { kind: "kind" },
        response: "list",
        scope: "datasets.read",
        toolset: "datasets",
      },
    });
    const requestList = vi.fn(async () => [
      { uid: "item-1", name: "Example", unexpected: "must be stripped" },
    ]);
    let handler: ToolHandler | undefined;
    const server = {
      registerTool: vi.fn(
        (_name: string, _config: unknown, callback: ToolHandler) => {
          handler = callback;
        },
      ),
    };

    registerReadCatalogTool(
      server as never,
      (() => ({ transport: { requestList } })) as never,
      definition,
    );
    const result = await handler!({ kind: "camera" });

    expect(requestList).toHaveBeenCalledWith("/example-items/", {
      kind: "camera",
    });
    expect(result.structuredContent).toEqual({
      items: [{ uid: "item-1", name: "Example" }],
    });
    expect(JSON.parse(result.content[0]!.text)).toEqual([
      { uid: "item-1", name: "Example" },
    ]);
  });

  it("redacts sensitive REST fields from text and structured content", async () => {
    const definition = defineReadCatalogTool({
      name: "get_example_item",
      title: "Get example item",
      description: "Get one example item.",
      inputSchema: z.object({}),
      outputSchema: z
        .object({
          uid: z.string(),
          metadata: z.record(z.string(), z.unknown()),
        })
        .passthrough(),
      route: {
        name: "example-item",
        method: "GET",
        path: "/example-item/",
        response: "single",
        scope: "datasets.read",
        toolset: "datasets",
      },
    });
    const requestSingle = vi.fn(async () => ({
      uid: "item-1",
      token: "top-level-token",
      metadata: {
        api_key: "nested-api-key",
        s3_secret_access_key: "nested-s3-secret",
        stripe_secret_key: "nested-stripe-secret",
        auth_token: "nested-auth-token",
        api_token: "nested-api-token",
        gc_storage_auth_json_content: "nested-storage-auth-json",
        auth_header: "nested-auth-header",
        aws_access_key: "nested-aws-access-key",
        workerJwt: "nested-worker-jwt",
        nested: [{ Authorization: "Bearer nested-token" }],
        secret: null,
      },
    }));
    let handler: ToolHandler | undefined;
    const server = {
      registerTool: vi.fn(
        (_name: string, _config: unknown, callback: ToolHandler) => {
          handler = callback;
        },
      ),
    };

    registerReadCatalogTool(
      server as never,
      (() => ({ transport: { requestSingle } })) as never,
      definition,
    );
    const result = await handler!({});

    expect(result.structuredContent).toEqual({
      uid: "item-1",
      token: "[redacted]",
      metadata: {
        api_key: "[redacted]",
        s3_secret_access_key: "[redacted]",
        stripe_secret_key: "[redacted]",
        auth_token: "[redacted]",
        api_token: "[redacted]",
        gc_storage_auth_json_content: "[redacted]",
        auth_header: "[redacted]",
        aws_access_key: "[redacted]",
        workerJwt: "[redacted]",
        nested: [{ Authorization: "[redacted]" }],
        secret: null,
      },
    });
    expect(JSON.parse(result.content[0]!.text)).toEqual(
      result.structuredContent,
    );
    expect(result.content[0]!.text).not.toContain("top-level-token");
    expect(result.content[0]!.text).not.toContain("nested-api-key");
    expect(result.content[0]!.text).not.toContain("nested-s3-secret");
    expect(result.content[0]!.text).not.toContain("nested-stripe-secret");
    expect(result.content[0]!.text).not.toContain("nested-auth-token");
    expect(result.content[0]!.text).not.toContain("nested-api-token");
    expect(result.content[0]!.text).not.toContain("nested-storage-auth-json");
    expect(result.content[0]!.text).not.toContain("nested-auth-header");
    expect(result.content[0]!.text).not.toContain("nested-aws-access-key");
    expect(result.content[0]!.text).not.toContain("nested-worker-jwt");
    expect(result.content[0]!.text).not.toContain("nested-token");
  });

  it("forwards declared query arguments to single-object reads", async () => {
    const definition = defineReadCatalogTool({
      name: "get_example_metrics",
      title: "Get example metrics",
      description: "Get filtered example metrics.",
      inputSchema: z.object({ sequenceUid: z.string().optional() }),
      outputSchema: z.object({ total: z.number() }).strip(),
      route: {
        name: "example-metrics",
        method: "GET",
        path: "/example-metrics/",
        query: { sequenceUid: "sequence_uid" },
        response: "single",
        scope: "qc.read",
        toolset: "quality",
      },
    });
    const requestSingle = vi.fn(async () => ({ total: 3 }));
    let handler: ToolHandler | undefined;
    const server = {
      registerTool: vi.fn(
        (_name: string, _config: unknown, callback: ToolHandler) => {
          handler = callback;
        },
      ),
    };

    registerReadCatalogTool(
      server as never,
      (() => ({ transport: { requestSingle } })) as never,
      definition,
    );
    const result = await handler!({ sequenceUid: "seq-001" });

    expect(requestSingle).toHaveBeenCalledWith("/example-metrics/", {
      sequence_uid: "seq-001",
    });
    expect(result.structuredContent).toEqual({ total: 3 });
    expect(JSON.parse(result.content[0]!.text)).toEqual({ total: 3 });
  });

  it("executes composite reads only through declared routes", async () => {
    // Additional scopes remain conjunctive even when used by a composite.
    const definition = defineCompositeReadCatalogTool({
      name: "get_example_health",
      title: "Get example health",
      description: "Combine device and alert health.",
      inputSchema: z.object({
        type: z.string().optional(),
        useUnknown: z.boolean().optional(),
      }),
      outputSchema: z
        .object({ deviceCount: z.number(), alertCount: z.number() })
        .passthrough(),
      routes: [
        {
          name: "example-device-list",
          method: "GET",
          path: "/example-devices/",
          query: { type: "type" },
          fixedQuery: { limit: "100" },
          response: "page",
          scope: "fleet.read",
          toolset: "fleet",
        },
        {
          name: "example-alert-list",
          method: "GET",
          path: "/example-alerts/",
          fixedQuery: { status: "open" },
          response: "list",
          scope: "fleet.read",
          additionalScopes: ["qc.read"],
          toolset: "fleet",
        },
      ],
      execute: async (args, read) => {
        if (args.useUnknown) return read("undeclared-route");
        const [devicePage, alerts] = await Promise.all([
          read("example-device-list") as Promise<{ items: unknown[] }>,
          read("example-alert-list") as Promise<unknown[]>,
        ]);
        return {
          deviceCount: devicePage.items.length,
          alertCount: alerts.length,
          details: { clientSecret: "composite-secret" },
        };
      },
    });
    const transport = {
      requestPage: vi.fn(async () => ({
        items: [{ uid: "device-1" }],
        hasMore: false,
      })),
      requestList: vi.fn(async () => [{ uid: "alert-1" }, { uid: "alert-2" }]),
    };
    const getClient = vi.fn(() => ({ transport }));
    let handler: ToolHandler | undefined;
    let config: Record<string, unknown> | undefined;
    const server = {
      registerTool: vi.fn(
        (
          _name: string,
          toolConfig: Record<string, unknown>,
          callback: ToolHandler,
        ) => {
          config = toolConfig;
          handler = callback;
        },
      ),
    };

    registerCompositeReadCatalogTool(
      server as never,
      getClient as never,
      definition,
    );
    const result = await handler!({ type: "camera" });

    expect(getClient).toHaveBeenCalledTimes(1);
    expect(transport.requestPage).toHaveBeenCalledWith("/example-devices/", {
      limit: "100",
      type: "camera",
    });
    expect(transport.requestList).toHaveBeenCalledWith("/example-alerts/", {
      status: "open",
    });
    expect(result.structuredContent).toEqual({
      deviceCount: 1,
      alertCount: 2,
      details: { clientSecret: "[redacted]" },
    });
    expect(JSON.parse(result.content[0]!.text)).toEqual(
      result.structuredContent,
    );
    expect(result.content[0]!.text).not.toContain("composite-secret");
    expect(config!._meta).toEqual({
      "avala.ai/rest-routes": ["example-device-list", "example-alert-list"],
      "avala.ai/rest-methods": ["GET", "GET"],
      "avala.ai/required-scopes": ["fleet.read", "qc.read"],
      "avala.ai/toolsets": ["fleet"],
      "avala.ai/toolset": "fleet",
    });
    await expect(handler!({ useUnknown: true })).rejects.toThrow(
      "tried to read undeclared route 'undeclared-route'",
    );
  });
});
