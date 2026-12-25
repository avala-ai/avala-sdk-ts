import type { CursorPage, Webhook, WebhookDelivery } from "../types.js";
import { encodePathSegment } from "../path.js";
import { BaseResource } from "./base.js";

export interface CreateWebhookOptions {
  targetUrl: string;
  events: string[];
  isActive?: boolean;
  /**
   * HMAC signing secret for this subscription. Optional: the API generates one
   * when omitted. The create response returns it even when supplied by the
   * caller, so protect both request and response from logs/model context.
   * Supplying one does not redact the response. Later reads omit the secret.
   */
  secret?: string;
}

export interface UpdateWebhookOptions {
  targetUrl?: string;
  events?: string[];
  isActive?: boolean;
}

export class WebhooksResource extends BaseResource {
  async list(options?: { limit?: number; cursor?: string }): Promise<CursorPage<Webhook>> {
    const params: Record<string, string> = {};
    if (options?.limit !== undefined) params.limit = String(options.limit);
    if (options?.cursor) params.cursor = options.cursor;
    return this.http.requestPage<Webhook>("/webhooks/", Object.keys(params).length > 0 ? params : undefined);
  }

  async create(options: CreateWebhookOptions): Promise<Webhook> {
    const payload: Record<string, unknown> = {};
    const keyMap: Record<string, string> = {
      targetUrl: "target_url",
      events: "events",
      isActive: "is_active",
      secret: "secret",
    };
    for (const [camel, snake] of Object.entries(keyMap)) {
      const value = (options as unknown as Record<string, unknown>)[camel];
      if (value !== undefined) payload[snake] = value;
    }
    return this.http.requestCreate<Webhook>("/webhooks/", payload);
  }

  async get(uid: string): Promise<Webhook> {
    return this.http.requestSingle<Webhook>(`/webhooks/${encodePathSegment(uid, "uid")}/`);
  }

  async update(uid: string, options: UpdateWebhookOptions): Promise<Webhook> {
    const payload: Record<string, unknown> = {};
    const keyMap: Record<string, string> = {
      targetUrl: "target_url",
      events: "events",
      isActive: "is_active",
      secret: "secret",
    };
    for (const [camel, snake] of Object.entries(keyMap)) {
      const value = (options as unknown as Record<string, unknown>)[camel];
      if (value !== undefined) payload[snake] = value;
    }
    return this.http.requestUpdate<Webhook>(`/webhooks/${encodePathSegment(uid, "uid")}/`, payload);
  }

  async delete(uid: string): Promise<void> {
    await this.http.request("DELETE", `/webhooks/${encodePathSegment(uid, "uid")}/`);
  }

  async test(uid: string): Promise<{ success: boolean }> {
    return this.http.request("POST", `/webhooks/${encodePathSegment(uid, "uid")}/test/`);
  }
}

export class WebhookDeliveriesResource extends BaseResource {
  async list(options?: { limit?: number; cursor?: string }): Promise<CursorPage<WebhookDelivery>> {
    const params: Record<string, string> = {};
    if (options?.limit !== undefined) params.limit = String(options.limit);
    if (options?.cursor) params.cursor = options.cursor;
    return this.http.requestPage<WebhookDelivery>("/webhook-deliveries/", Object.keys(params).length > 0 ? params : undefined);
  }

  async get(uid: string): Promise<WebhookDelivery> {
    return this.http.requestSingle<WebhookDelivery>(`/webhook-deliveries/${encodePathSegment(uid, "uid")}/`);
  }
}
