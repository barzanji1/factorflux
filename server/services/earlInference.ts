import Anthropic from "@anthropic-ai/sdk";

export type EarlProviderName = "anthropic" | "openai_compatible";

export const EARL_DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
export const EARL_DEFAULT_MAX_TOKENS = 1400;
export const EARL_DEFAULT_TIMEOUT_MS = 25_000;

/** Approximate USD pricing per 1M tokens for operational cost tracking. */
export const EARL_MODEL_PRICING_PER_MILLION: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 3.0, output: 15.0 },
  "claude-sonnet-5": { input: 3.0, output: 15.0 },
  "claude-sonnet-4-6": { input: 3.0, output: 15.0 },
  "claude-opus-5-5": { input: 15.0, output: 75.0 },
  "claude-haiku-5-5": { input: 0.8, output: 4.0 },
  "claude-haiku-4-5-20251001": { input: 0.8, output: 4.0 },
};

export interface EarlInferenceConfig {
  provider: EarlProviderName;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  maxTokens: number;
  timeoutMs: number;
}

export interface EarlToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface EarlToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface EarlToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

export type EarlTranscriptMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | Array<{ type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }> }
  | { role: "user"; content: EarlToolResultBlock[] };

export interface EarlUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  estimatedCostUsd: number;
}

export interface EarlInferenceRequest {
  system: string;
  messages: EarlTranscriptMessage[];
  tools?: EarlToolDefinition[];
  maxTokens?: number;
  timeoutMs?: number;
}

export interface EarlInferenceResponse {
  provider: EarlProviderName;
  model: string;
  text: string;
  toolCalls: EarlToolCall[];
  stopReason: "end_turn" | "tool_use" | "max_tokens" | "unknown";
  assistantContent: Array<
    | { type: "text"; text: string }
    | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  >;
  usage: EarlUsage;
  latencyMs: number;
}

export interface EarlInferenceProvider {
  readonly provider: EarlProviderName;
  readonly model: string;
  complete(request: EarlInferenceRequest): Promise<EarlInferenceResponse>;
}

export class EarlConfigurationError extends Error {
  readonly code = "EARL_PROVIDER_NOT_CONFIGURED";
  constructor(message: string) {
    super(message);
    this.name = "EarlConfigurationError";
  }
}

export interface ClassifiedEarlError {
  status: number;
  errorCategory:
    | "provider_not_configured"
    | "model_unavailable"
    | "rate_limited"
    | "provider_timeout"
    | "provider_overloaded"
    | "provider_auth_error"
    | "provider_error";
  publicMessage: string;
  retryAfterSeconds?: number;
  upstreamStatus?: number;
}

export function estimateEarlCostUsd(
  provider: EarlProviderName,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  if (provider === "openai_compatible") return 0;
  const pricing = EARL_MODEL_PRICING_PER_MILLION[model] ?? EARL_MODEL_PRICING_PER_MILLION[EARL_DEFAULT_ANTHROPIC_MODEL];
  const raw = (Math.max(0, inputTokens) * pricing.input + Math.max(0, outputTokens) * pricing.output) / 1_000_000;
  return Math.round(raw * 1_000_000) / 1_000_000;
}

export function resolveEarlInferenceConfig(env: NodeJS.ProcessEnv = process.env): EarlInferenceConfig {
  const rawProvider = (env.EARL_AI_PROVIDER || "anthropic").trim().toLowerCase();
  const provider: EarlProviderName =
    rawProvider === "openai_compatible" || rawProvider === "dgx_local"
      ? "openai_compatible"
      : "anthropic";

  const maxTokens = Math.min(
    4096,
    Math.max(256, parseInt(env.EARL_MAX_TOKENS || String(EARL_DEFAULT_MAX_TOKENS), 10) || EARL_DEFAULT_MAX_TOKENS),
  );
  const timeoutMs = Math.min(
    60_000,
    Math.max(2000, parseInt(env.EARL_REQUEST_TIMEOUT_MS || String(EARL_DEFAULT_TIMEOUT_MS), 10) || EARL_DEFAULT_TIMEOUT_MS),
  );

  if (provider === "openai_compatible") {
    const baseUrl = env.EARL_LOCAL_BASE_URL?.trim();
    const model = env.EARL_LOCAL_MODEL?.trim();
    if (!baseUrl || !model) {
      throw new EarlConfigurationError(
        "Local OpenAI-compatible inference is selected but EARL_LOCAL_BASE_URL or EARL_LOCAL_MODEL is not configured.",
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Unsupported protocol");
    } catch {
      throw new EarlConfigurationError("EARL_LOCAL_BASE_URL must be a valid http:// or https:// URL.");
    }
    return {
      provider,
      model,
      baseUrl: parsed.toString().replace(/\/+$/, ""),
      apiKey: env.EARL_LOCAL_API_KEY?.trim() || undefined,
      maxTokens,
      timeoutMs,
    };
  }

  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new EarlConfigurationError(
      "AI Assistant is not configured. Ask your administrator to set the ANTHROPIC_API_KEY.",
    );
  }
  const model = (env.EARL_ANTHROPIC_MODEL || EARL_DEFAULT_ANTHROPIC_MODEL).trim() || EARL_DEFAULT_ANTHROPIC_MODEL;
  return {
    provider: "anthropic",
    model,
    apiKey,
    maxTokens,
    timeoutMs,
  };
}

export class AnthropicEarlProvider implements EarlInferenceProvider {
  readonly provider: EarlProviderName = "anthropic";
  readonly model: string;
  private readonly client: { messages: { create: (payload: any, opts?: any) => Promise<any> } };
  private readonly defaultMaxTokens: number;
  private readonly defaultTimeoutMs: number;

  constructor(
    config: EarlInferenceConfig,
    clientOverride?: { messages: { create: (payload: any, opts?: any) => Promise<any> } },
  ) {
    this.model = config.model;
    this.defaultMaxTokens = config.maxTokens;
    this.defaultTimeoutMs = config.timeoutMs;
    this.client =
      clientOverride ??
      new Anthropic({
        apiKey: config.apiKey,
        timeout: config.timeoutMs,
        maxRetries: 1,
      });
  }

  async complete(request: EarlInferenceRequest): Promise<EarlInferenceResponse> {
    const started = Date.now();
    // Anthropic 5.5 models reject temperature, top_p, and top_k; omit them explicitly.
    const payload: Record<string, unknown> = {
      model: this.model,
      max_tokens: request.maxTokens ?? this.defaultMaxTokens,
      system: request.system,
      messages: request.messages,
    };
    if (request.tools && request.tools.length > 0) {
      payload.tools = request.tools;
    }

    const response = await this.client.messages.create(payload, {
      timeout: request.timeoutMs ?? this.defaultTimeoutMs,
    });
    const latencyMs = Date.now() - started;

    const blocks = Array.isArray(response?.content) ? response.content : [];
    const text = blocks
      .filter((b: any) => b?.type === "text" && typeof b.text === "string")
      .map((b: any) => b.text)
      .join("\n")
      .trim();

    const toolCalls: EarlToolCall[] = blocks
      .filter((b: any) => b?.type === "tool_use" && typeof b.name === "string")
      .map((b: any) => ({
        id: String(b.id || ""),
        name: String(b.name),
        input: b.input && typeof b.input === "object" && !Array.isArray(b.input) ? b.input : {},
      }));

    const assistantContent: EarlInferenceResponse["assistantContent"] = blocks
      .filter((b: any) => b?.type === "text" || b?.type === "tool_use")
      .map((b: any) =>
        b.type === "text"
          ? { type: "text" as const, text: String(b.text ?? "") }
          : {
              type: "tool_use" as const,
              id: String(b.id || ""),
              name: String(b.name),
              input: b.input && typeof b.input === "object" && !Array.isArray(b.input) ? b.input : {},
            },
      );

    const inputTokens = Number(response?.usage?.input_tokens ?? 0);
    const outputTokens = Number(response?.usage?.output_tokens ?? 0);
    const cacheReadInputTokens = Number(response?.usage?.cache_read_input_tokens ?? 0);
    const cacheCreationInputTokens = Number(response?.usage?.cache_creation_input_tokens ?? 0);

    const rawStop = String(response?.stop_reason ?? "");
    const stopReason: EarlInferenceResponse["stopReason"] =
      rawStop === "tool_use"
        ? "tool_use"
        : rawStop === "end_turn"
          ? "end_turn"
          : rawStop === "max_tokens"
            ? "max_tokens"
            : "unknown";

    return {
      provider: this.provider,
      model: String(response?.model || this.model),
      text,
      toolCalls,
      stopReason,
      assistantContent,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        ...(cacheReadInputTokens ? { cacheReadInputTokens } : {}),
        ...(cacheCreationInputTokens ? { cacheCreationInputTokens } : {}),
        estimatedCostUsd: estimateEarlCostUsd(this.provider, this.model, inputTokens, outputTokens),
      },
      latencyMs,
    };
  }
}

function toOpenAIMessages(system: string, messages: EarlTranscriptMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: "system", content: system }];
  for (const msg of messages) {
    if (msg.role === "user" && typeof msg.content === "string") {
      out.push({ role: "user", content: msg.content });
    } else if (msg.role === "user" && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        out.push({
          role: "tool",
          tool_call_id: block.tool_use_id,
          content: block.content,
        });
      }
    } else if (msg.role === "assistant" && typeof msg.content === "string") {
      out.push({ role: "assistant", content: msg.content });
    } else if (msg.role === "assistant" && Array.isArray(msg.content)) {
      const textParts = msg.content
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map(b => b.text)
        .join("\n")
        .trim();
      const toolCalls = msg.content
        .filter((b): b is { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } => b.type === "tool_use")
        .map(b => ({
          id: b.id,
          type: "function",
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
        }));
      out.push({
        role: "assistant",
        content: textParts || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
    }
  }
  return out;
}

/**
 * OpenAI-compatible inference adapter prepared for future local NVIDIA DGX Spark deployment
 * (e.g. vLLM / NIM / TensorRT-LLM). Inactive unless EARL_AI_PROVIDER=openai_compatible is set.
 */
export class OpenAICompatibleEarlProvider implements EarlInferenceProvider {
  readonly provider: EarlProviderName = "openai_compatible";
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly defaultMaxTokens: number;
  private readonly defaultTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: EarlInferenceConfig, fetchImpl: typeof fetch = fetch) {
    if (!config.baseUrl) {
      throw new EarlConfigurationError("EARL_LOCAL_BASE_URL is required for OpenAI-compatible inference.");
    }
    this.model = config.model;
    this.baseUrl = config.baseUrl;
    this.apiKey = config.apiKey;
    this.defaultMaxTokens = config.maxTokens;
    this.defaultTimeoutMs = config.timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  async complete(request: EarlInferenceRequest): Promise<EarlInferenceResponse> {
    const started = Date.now();
    const endpoint = this.baseUrl.endsWith("/v1/chat/completions")
      ? this.baseUrl
      : this.baseUrl.endsWith("/v1")
        ? `${this.baseUrl}/chat/completions`
        : `${this.baseUrl}/v1/chat/completions`;

    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: request.maxTokens ?? this.defaultMaxTokens,
      messages: toOpenAIMessages(request.system, request.messages),
    };
    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map(t => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.input_schema,
        },
      }));
      body.tool_choice = "auto";
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;

    const res = await this.fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(request.timeoutMs ?? this.defaultTimeoutMs),
    });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const err = new Error(`OpenAI-compatible provider HTTP ${res.status}: ${errText.slice(0, 200)}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    const data: any = await res.json();
    const choice = data?.choices?.[0];
    const message = choice?.message ?? {};
    const text = typeof message.content === "string" ? message.content.trim() : "";
    const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const toolCalls: EarlToolCall[] = rawCalls
      .filter((c: any) => c?.function?.name)
      .map((c: any, idx: number) => {
        let parsedInput: Record<string, unknown> = {};
        if (typeof c.function.arguments === "string") {
          try {
            const parsed = JSON.parse(c.function.arguments);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) parsedInput = parsed;
          } catch {
            parsedInput = {};
          }
        } else if (c.function.arguments && typeof c.function.arguments === "object") {
          parsedInput = c.function.arguments;
        }
        return {
          id: String(c.id || `local_call_${idx}`),
          name: String(c.function.name),
          input: parsedInput,
        };
      });

    const assistantContent: EarlInferenceResponse["assistantContent"] = [];
    if (text) assistantContent.push({ type: "text", text });
    for (const tc of toolCalls) {
      assistantContent.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.input });
    }

    const inputTokens = Number(data?.usage?.prompt_tokens ?? 0);
    const outputTokens = Number(data?.usage?.completion_tokens ?? 0);
    const finish = String(choice?.finish_reason ?? "");
    const stopReason: EarlInferenceResponse["stopReason"] =
      finish === "tool_calls" || toolCalls.length > 0
        ? "tool_use"
        : finish === "stop"
          ? "end_turn"
          : finish === "length"
            ? "max_tokens"
            : "unknown";

    return {
      provider: this.provider,
      model: String(data?.model || this.model),
      text,
      toolCalls,
      stopReason,
      assistantContent,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        estimatedCostUsd: 0,
      },
      latencyMs,
    };
  }
}

export function createEarlInferenceProvider(env: NodeJS.ProcessEnv = process.env): EarlInferenceProvider {
  const config = resolveEarlInferenceConfig(env);
  return config.provider === "openai_compatible"
    ? new OpenAICompatibleEarlProvider(config)
    : new AnthropicEarlProvider(config);
}

export function classifyEarlProviderError(error: unknown): ClassifiedEarlError {
  if (error instanceof EarlConfigurationError) {
    return {
      status: 503,
      errorCategory: "provider_not_configured",
      publicMessage: error.message,
    };
  }

  const err = error as { status?: number; statusCode?: number; code?: string; name?: string; message?: string } | null;
  const upstreamStatus = typeof err?.status === "number" ? err.status : typeof err?.statusCode === "number" ? err.statusCode : undefined;
  const code = String(err?.code ?? "");
  const name = String(err?.name ?? "");
  const msg = String(err?.message ?? "").toLowerCase();

  if (
    name === "AbortError" ||
    name === "TimeoutError" ||
    name === "APIConnectionTimeoutError" ||
    code === "ETIMEDOUT" ||
    msg.includes("timed out") ||
    msg.includes("timeout")
  ) {
    return {
      status: 504,
      errorCategory: "provider_timeout",
      publicMessage: "Earl timed out waiting for the AI provider. Please retry.",
      upstreamStatus,
    };
  }

  if (upstreamStatus === 429 || msg.includes("rate_limit") || msg.includes("rate limit")) {
    return {
      status: 429,
      errorCategory: "rate_limited",
      publicMessage: "Earl is temporarily rate-limited by the AI provider. Please retry shortly.",
      retryAfterSeconds: 15,
      upstreamStatus: 429,
    };
  }

  if (upstreamStatus === 404 || msg.includes("not_found_error") || msg.includes("retired") || msg.includes("model:") && msg.includes("not found")) {
    return {
      status: 503,
      errorCategory: "model_unavailable",
      publicMessage: "Earl’s configured AI model is currently unavailable. Please contact an administrator.",
      upstreamStatus: upstreamStatus ?? 404,
    };
  }

  if (upstreamStatus === 401 || upstreamStatus === 403 || msg.includes("authentication_error") || msg.includes("invalid x-api-key")) {
    return {
      status: 503,
      errorCategory: "provider_auth_error",
      publicMessage: "Earl’s AI provider credentials could not be verified. Please contact an administrator.",
      upstreamStatus,
    };
  }

  if (
    upstreamStatus === 529 ||
    upstreamStatus === 502 ||
    upstreamStatus === 503 ||
    code === "ECONNREFUSED" ||
    code === "ECONNRESET" ||
    code === "ENOTFOUND" ||
    msg.includes("overloaded") ||
    msg.includes("connection error") ||
    msg.includes("fetch failed")
  ) {
    return {
      status: 503,
      errorCategory: "provider_overloaded",
      publicMessage: "Earl’s AI provider is temporarily unavailable. Please retry in a moment.",
      retryAfterSeconds: 10,
      upstreamStatus,
    };
  }

  return {
    status: 502,
    errorCategory: "provider_error",
    publicMessage: "Earl could not complete that request due to an upstream AI provider error. Please retry.",
    upstreamStatus,
  };
}

function stableCanonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableCanonicalize);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries.map(([k, v]) => [k, stableCanonicalize(v)]));
  }
  return value;
}

/** Deterministic key for suppressing duplicate tool calls within a single chat turn. */
export function canonicalToolFingerprint(tool: string, args: Record<string, unknown>): string {
  return `${tool}:${JSON.stringify(stableCanonicalize(args))}`;
}
