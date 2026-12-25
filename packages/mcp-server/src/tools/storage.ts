import type { McpServer } from "@modelcontextprotocol/server";
import type { GetClient } from "../client.js";
import { uuidInputSchema } from "../uuidInput.js";
import {
  definePageOutputSchema,
  defineReadCatalogTool,
  registerReadCatalogTool,
} from "../catalog.js";
import { z } from "zod";
import { MUTATION_ANNOTATIONS } from "../annotations.js";

const storageConfigOutputSchema = z
  .object({
    uid: z.string(),
    name: z.string(),
    provider: z.string(),
    s3BucketName: z.string().nullable(),
    s3BucketRegion: z.string().nullable(),
    s3BucketPrefix: z.string().nullable(),
    s3IsAccelerated: z.boolean(),
    s3AuthMethod: z.string().nullable(),
    gcStorageBucketName: z.string().nullable(),
    gcStoragePrefix: z.string().nullable(),
    r2AccountId: z.string().nullable(),
    r2PublicBaseUrl: z.string().nullable(),
    isVerified: z.boolean(),
    lastVerifiedAt: z.string().nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
  })
  .passthrough();

const STORAGE_CONCISE_KEYS = [
  "uid",
  "name",
  "provider",
  "isVerified",
  "updatedAt",
] as const;

const listStorageConfigsTool = defineReadCatalogTool({
  name: "list_storage_configs",
  title: "List storage configurations",
  description:
    "List storage configurations. Default detail is identity, provider, and verification status. Bucket names and prefixes require detail=full.",
  inputSchema: z.object({
    limit: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Maximum number of storage configs to return. Defaults to 25 when omitted.",
      ),
    cursor: z
      .string()
      .optional()
      .describe("Pagination cursor from a previous request"),
  }),
  outputSchema: definePageOutputSchema(storageConfigOutputSchema),
  conciseKeys: STORAGE_CONCISE_KEYS,
  route: {
    name: "storage-config-list",
    method: "GET",
    path: "/storage-configs/",
    query: { limit: "limit", cursor: "cursor" },
    response: "page",
    scope: "storage.read",
    toolset: "storage",
  },
});

export const STORAGE_READ_CATALOG_TOOLS = [listStorageConfigsTool] as const;

export function registerStorageTools(
  server: McpServer,
  getClient: GetClient,
  allowMutations = false,
): void {
  registerReadCatalogTool(server, getClient, listStorageConfigsTool);

  if (allowMutations) {
    server.registerTool(
      "create_storage_config",
      {
        description:
          "Create a new storage configuration (S3 or Google Cloud Storage) with non-sensitive settings only (bucket, region, prefix). Credentials must be provisioned separately through the Avala web console — this tool will NOT accept access keys or service-account JSON, because any value passed here is stored in the LLM's conversation context and logs.",
        inputSchema: z.object({
          name: z.string().describe("Name for the storage configuration"),
          provider: z
            .string()
            .describe("Storage provider type (e.g. 's3', 'gcs')"),
          s3BucketName: z.string().optional().describe("S3 bucket name"),
          s3BucketRegion: z.string().optional().describe("S3 bucket region"),
          s3BucketPrefix: z.string().optional().describe("S3 key prefix"),
          s3IsAccelerated: z
            .boolean()
            .optional()
            .describe("Enable S3 Transfer Acceleration"),
          gcStorageBucketName: z
            .string()
            .optional()
            .describe("Google Cloud Storage bucket name"),
          gcStoragePrefix: z
            .string()
            .optional()
            .describe("Google Cloud Storage prefix"),
        }),
        annotations: MUTATION_ANNOTATIONS,
        _meta: {
          "avala.ai/required-scope": "storage.write",
          "avala.ai/toolset": "storage",
        },
      },
      async ({
        name,
        provider,
        s3BucketName,
        s3BucketRegion,
        s3BucketPrefix,
        s3IsAccelerated,
        gcStorageBucketName,
        gcStoragePrefix,
      }) => {
        const avala = getClient("create_storage_config");
        const config = await avala.storageConfigs.create({
          name,
          provider,
          s3BucketName,
          s3BucketRegion,
          s3BucketPrefix,
          s3IsAccelerated,
          gcStorageBucketName,
          gcStoragePrefix,
        });
        return {
          content: [
            {
              type: "text" as const,
              text:
                JSON.stringify(config, null, 2) +
                "\n\nNOTE: This storage config has no credentials attached. " +
                "Add credentials via the Avala web console (Settings → Storage) before attaching datasets.",
            },
          ],
        };
      },
    );
  }

  if (allowMutations) {
    server.registerTool(
      "test_storage_config",
      {
        description: "Test connectivity for a storage configuration.",
        inputSchema: z.object({
          uid: uuidInputSchema
            .describe(
              "The unique identifier (UUID) of the storage config to test",
            ),
        }),
        annotations: MUTATION_ANNOTATIONS,
        _meta: {
          "avala.ai/required-scope": "storage.write",
          "avala.ai/toolset": "storage",
        },
      },
      async ({ uid }) => {
        const avala = getClient("test_storage_config");
        const result = await avala.storageConfigs.test(uid);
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

  if (allowMutations) {
    server.registerTool(
      "delete_storage_config",
      {
        description: "Delete a storage configuration by its UID.",
        inputSchema: z.object({
          uid: uuidInputSchema
            .describe(
              "The unique identifier (UUID) of the storage config to delete",
            ),
        }),
        annotations: MUTATION_ANNOTATIONS,
        _meta: {
          "avala.ai/required-scope": "storage.write",
          "avala.ai/toolset": "storage",
        },
      },
      async ({ uid }) => {
        const avala = getClient("delete_storage_config");
        await avala.storageConfigs.delete(uid);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                message: `Storage config ${uid} deleted.`,
              }),
            },
          ],
        };
      },
    );
  }
}
