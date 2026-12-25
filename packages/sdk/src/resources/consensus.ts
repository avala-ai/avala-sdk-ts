import type { ConsensusComputeResult, ConsensusConfig, ConsensusScore, ConsensusSummary, CursorPage } from "../types.js";
import { encodePathSegment } from "../path.js";
import { BaseResource } from "./base.js";

export interface UpdateConsensusConfigOptions {
  iouThreshold?: number;
  minAgreementRatio?: number;
  minAnnotations?: number;
}

export class ConsensusResource extends BaseResource {
  async getSummary(projectUid: string): Promise<ConsensusSummary> {
    return this.http.requestSingle<ConsensusSummary>(`/projects/${encodePathSegment(projectUid, "projectUid")}/consensus/`);
  }

  async listScores(projectUid: string, options?: { limit?: number; cursor?: string }): Promise<CursorPage<ConsensusScore>> {
    const params: Record<string, string> = {};
    if (options?.limit !== undefined) params.limit = String(options.limit);
    if (options?.cursor) params.cursor = options.cursor;
    return this.http.requestPage<ConsensusScore>(
      `/projects/${encodePathSegment(projectUid, "projectUid")}/consensus/scores/`,
      Object.keys(params).length > 0 ? params : undefined,
    );
  }

  async compute(projectUid: string): Promise<ConsensusComputeResult> {
    return this.http.requestCreate<ConsensusComputeResult>(`/projects/${encodePathSegment(projectUid, "projectUid")}/consensus/compute/`, {});
  }

  async getConfig(projectUid: string): Promise<ConsensusConfig> {
    return this.http.requestSingle<ConsensusConfig>(`/projects/${encodePathSegment(projectUid, "projectUid")}/consensus/config/`);
  }

  async updateConfig(projectUid: string, options: UpdateConsensusConfigOptions): Promise<ConsensusConfig> {
    const payload: Record<string, unknown> = {};
    const keyMap: Record<string, string> = {
      iouThreshold: "iou_threshold",
      minAgreementRatio: "min_agreement_ratio",
      minAnnotations: "min_annotations",
    };
    for (const [camel, snake] of Object.entries(keyMap)) {
      const value = (options as unknown as Record<string, unknown>)[camel];
      if (value !== undefined) payload[snake] = value;
    }
    return this.http.requestPut<ConsensusConfig>(`/projects/${encodePathSegment(projectUid, "projectUid")}/consensus/config/`, payload);
  }
}
