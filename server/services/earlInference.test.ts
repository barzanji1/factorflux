import test from "node:test";
import assert from "node:assert/strict";
import {
  AnthropicEarlProvider,
  OpenAICompatibleEarlProvider,
  EarlConfigurationError,
  EARL_DEFAULT_ANTHROPIC_MODEL,
  canonicalToolFingerprint,
  classifyEarlProviderError,
  estimateEarlCostUsd,
  resolveEarlInferenceConfig,
} from "./earlInference";
import {
  claimDurableEarlApproval,
  createDurableEarlApproval,
  finalizeDurableEarlApproval,
  getDurableEarlApproval,
  isEarlMutationToolAllowed,
} from "./earlApprovals";

test("centralized config defaults to verified claude-sonnet-5-5 and supports DGX OpenAI-compatible config without hardware", () => {
  const defaultCfg = resolveEarlInferenceConfig({ ANTHROPIC_API_KEY: "synthetic-key" });
  assert.equal(defaultCfg.provider, "anthropic");
  assert.equal(defaultCfg.model, EARL_DEFAULT_ANTHROPIC_MODEL);
  assert.equal(defaultCfg.model, "claude-sonnet-5-5");

  const overrideCfg = resolveEarlInferenceConfig({
    ANTHROPIC_API_KEY: "synthetic-key",
    EARL_ANTHROPIC_MODEL: "claude-opus-5-5",
    EARL_MAX_TOKENS: "2048",
    EARL_REQUEST_TIMEOUT_MS: "15000",
  });
  assert.equal(overrideCfg.model, "claude-opus-5-5");
  assert.equal(overrideCfg.maxTokens, 2048);
  assert.equal(overrideCfg.timeoutMs, 15000);

  assert.throws(
    () => resolveEarlInferenceConfig({}),
    EarlConfigurationError,
  );

  // DGX Spark OpenAI-compatible config validates URL + model without activating by default
  const dgxCfg = resolveEarlInferenceConfig({
    EARL_AI_PROVIDER: "openai_compatible",
    EARL_LOCAL_BASE_URL: "http://10.0.0.50:8000/v1/",
    EARL_LOCAL_MODEL: "meta-llama/Llama-3.3-70B-Instruct",
  });
  assert.equal(dgxCfg.provider, "openai_compatible");
  assert.equal(dgxCfg.baseUrl, "http://10.0.0.50:8000/v1");
  assert.equal(dgxCfg.model, "meta-llama/Llama-3.3-70B-Instruct");

  assert.throws(
    () => resolveEarlInferenceConfig({ EARL_AI_PROVIDER: "openai_compatible" }),
    EarlConfigurationError,
  );
  assert.throws(
    () => resolveEarlInferenceConfig({
      EARL_AI_PROVIDER: "openai_compatible",
      EARL_LOCAL_BASE_URL: "ftp://invalid.local",
      EARL_LOCAL_MODEL: "llama",
    }),
    EarlConfigurationError,
  );
});

test("AnthropicEarlProvider omits temperature/top_p/top_k and tracks tokens, cost, and tool calls", async () => {
  let capturedPayload: any = null;
  const provider = new AnthropicEarlProvider(
    {
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      apiKey: "synthetic",
      maxTokens: 1400,
      timeoutMs: 10000,
    },
    {
      messages: {
        create: async (payload: any) => {
          capturedPayload = payload;
          return {
            model: "claude-sonnet-5-5",
            stop_reason: "tool_use",
            content: [
              { type: "text", text: "Checking carrier status." },
              { type: "tool_use", id: "toolu_1", name: "get_carrier", input: { identifier: "MC-12345" } },
            ],
            usage: { input_tokens: 1000, output_tokens: 200 },
          };
        },
      },
    },
  );

  const res = await provider.complete({
    system: "You are Earl.",
    messages: [{ role: "user", content: "Look up MC-12345" }],
    tools: [{ name: "get_carrier", description: "Lookup", input_schema: { type: "object" } }],
  });

  assert.equal(capturedPayload.model, "claude-sonnet-5-5");
  assert.equal("temperature" in capturedPayload, false);
  assert.equal("top_p" in capturedPayload, false);
  assert.equal("top_k" in capturedPayload, false);
  assert.equal(res.provider, "anthropic");
  assert.equal(res.stopReason, "tool_use");
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, "get_carrier");
  assert.equal(res.usage.inputTokens, 1000);
  assert.equal(res.usage.outputTokens, 200);
  assert.equal(res.usage.totalTokens, 1200);
  assert.equal(res.usage.estimatedCostUsd, estimateEarlCostUsd("anthropic", "claude-sonnet-5-5", 1000, 200));
  assert.ok(res.usage.estimatedCostUsd > 0);
});

test("OpenAICompatibleEarlProvider translates canonical transcript and tools for future DGX Spark inference", async () => {
  let capturedUrl = "";
  let capturedBody: any = null;
  const fakeFetch = (async (url: string, init: any) => {
    capturedUrl = url;
    capturedBody = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        model: "dgx-llama-70b",
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              content: null,
              tool_calls: [
                {
                  id: "call_abc",
                  type: "function",
                  function: { name: "get_dashboard_stats", arguments: "{}" },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 450, completion_tokens: 40 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const provider = new OpenAICompatibleEarlProvider(
    {
      provider: "openai_compatible",
      model: "dgx-llama-70b",
      baseUrl: "http://10.0.0.50:8000",
      apiKey: "local-token",
      maxTokens: 1400,
      timeoutMs: 10000,
    },
    fakeFetch,
  );

  const res = await provider.complete({
    system: "You are Earl.",
    messages: [{ role: "user", content: "Show dashboard stats" }],
    tools: [{ name: "get_dashboard_stats", description: "Stats", input_schema: { type: "object", properties: {} } }],
  });

  assert.equal(capturedUrl, "http://10.0.0.50:8000/v1/chat/completions");
  assert.equal(capturedBody.model, "dgx-llama-70b");
  assert.equal(capturedBody.messages[0].role, "system");
  assert.equal(capturedBody.tools[0].type, "function");
  assert.equal(res.provider, "openai_compatible");
  assert.equal(res.stopReason, "tool_use");
  assert.equal(res.toolCalls[0].name, "get_dashboard_stats");
  assert.equal(res.usage.estimatedCostUsd, 0);
  assert.equal(res.usage.totalTokens, 490);
});

test("provider errors classify retired models, rate limits, timeouts, and outages gracefully", () => {
  const retired = classifyEarlProviderError(
    Object.assign(new Error("model: claude-sonnet-4-5 was not found. It was retired on 2026-11-30."), { status: 404 }),
  );
  assert.equal(retired.status, 503);
  assert.equal(retired.errorCategory, "model_unavailable");

  const rateLimited = classifyEarlProviderError(Object.assign(new Error("rate_limit_error"), { status: 429 }));
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.errorCategory, "rate_limited");
  assert.equal(rateLimited.retryAfterSeconds, 15);

  const timedOut = classifyEarlProviderError(Object.assign(new Error("Request timed out"), { name: "TimeoutError" }));
  assert.equal(timedOut.status, 504);
  assert.equal(timedOut.errorCategory, "provider_timeout");

  const overloaded = classifyEarlProviderError(Object.assign(new Error("Overloaded"), { status: 529 }));
  assert.equal(overloaded.status, 503);
  assert.equal(overloaded.errorCategory, "provider_overloaded");
  assert.equal(overloaded.retryAfterSeconds, 10);

  const authFail = classifyEarlProviderError(Object.assign(new Error("invalid x-api-key"), { status: 401 }));
  assert.equal(authFail.status, 503);
  assert.equal(authFail.errorCategory, "provider_auth_error");
});

test("canonicalToolFingerprint detects duplicate tool calls regardless of key ordering", () => {
  const fp1 = canonicalToolFingerprint("get_invoice", { invoice_number: "INV-100", mc: "123456" });
  const fp2 = canonicalToolFingerprint("get_invoice", { mc: "123456", invoice_number: "INV-100" });
  const fp3 = canonicalToolFingerprint("get_invoice", { invoice_number: "INV-101", mc: "123456" });
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
});

test("unauthorized financial mutations are strictly blocked from Earl approval workflows", async () => {
  for (const forbidden of ["fund_invoice", "settle_invoice", "create_invoice", "credit_reserve", "reverse_chargeback", "initiate_wire"]) {
    assert.equal(isEarlMutationToolAllowed(forbidden), false);
    await assert.rejects(
      createDurableEarlApproval({ userId: "isolated-admin", tool: forbidden, args: {} }),
      /not permitted/,
    );
  }
  assert.equal(isEarlMutationToolAllowed("hold_invoice"), true);
  assert.equal(isEarlMutationToolAllowed("assign_task"), true);
  assert.equal(isEarlMutationToolAllowed("send_carrier_message"), true);
  assert.equal(isEarlMutationToolAllowed("resend_broker_confirmation"), true);
});

test("durable Earl approvals enforce concurrent locking, failure/interruption non-replay, expiry, and revocation", async () => {
  // 1. Concurrent confirmation + completion
  const created = await createDurableEarlApproval({
    userId: "isolated-admin",
    tool: "hold_invoice",
    args: { invoice_id: 42, reason: "Missing BOL" },
  });
  assert.ok(created.id.length >= 32);

  // Wrong user cannot claim
  const wrongUser = await claimDurableEarlApproval(created.id, "isolated-employee");
  assert.equal(wrongUser.kind, "forbidden");

  // Concurrent double-claim executes atomically once
  const [c1, c2] = await Promise.all([
    claimDurableEarlApproval(created.id, "isolated-admin"),
    claimDurableEarlApproval(created.id, "isolated-admin"),
  ]);
  const kinds = [c1.kind, c2.kind].sort();
  assert.deepEqual(kinds, ["already_executing", "claimed"]);

  // Finalize as completed -> replay reports already_completed
  assert.equal(await finalizeDurableEarlApproval(created.id, { status: "completed" }), true);
  assert.equal((await getDurableEarlApproval(created.id))?.status, "completed");
  assert.equal((await claimDurableEarlApproval(created.id, "isolated-admin")).kind, "already_completed");

  // 2. Execution failure -> transitions to failed, cannot report false success or replay
  const failing = await createDurableEarlApproval({
    userId: "isolated-admin",
    tool: "hold_invoice",
    args: { invoice_id: 999999, reason: "Missing rate con" },
  });
  const failClaim = await claimDurableEarlApproval(failing.id, "isolated-admin");
  assert.equal(failClaim.kind, "claimed");
  assert.equal(await finalizeDurableEarlApproval(failing.id, { status: "failed", reason: "Invoice already funded" }), true);
  const failedRow = await getDurableEarlApproval(failing.id);
  assert.equal(failedRow?.status, "failed");
  assert.equal(failedRow?.failureReason, "Invoice already funded");
  const failedReplay = await claimDurableEarlApproval(failing.id, "isolated-admin");
  assert.equal(failedReplay.kind, "already_failed");

  // 3. Process interruption (claimed -> never finalized) -> stays executing, blocks duplicate execution and false success
  const interrupted = await createDurableEarlApproval({
    userId: "isolated-admin",
    tool: "assign_task",
    args: { title: "Check POD", assigned_to: "isolated-admin" },
  });
  const intClaim = await claimDurableEarlApproval(interrupted.id, "isolated-admin");
  assert.equal(intClaim.kind, "claimed");
  assert.equal((await getDurableEarlApproval(interrupted.id))?.status, "executing");
  const intReplay = await claimDurableEarlApproval(interrupted.id, "isolated-admin");
  assert.equal(intReplay.kind, "already_executing");

  // 4. Permission revocation after proposal -> transitions to revoked, blocks replay
  const revoked = await createDurableEarlApproval({
    userId: "isolated-employee",
    tool: "send_carrier_message",
    args: { carrier_id: 10, message: "Hello" },
  });
  const revClaim = await claimDurableEarlApproval(revoked.id, "isolated-employee");
  assert.equal(revClaim.kind, "claimed");
  assert.equal(await finalizeDurableEarlApproval(revoked.id, { status: "revoked", reason: "permission_revoked" }), true);
  assert.equal((await getDurableEarlApproval(revoked.id))?.status, "revoked");
  assert.equal((await claimDurableEarlApproval(revoked.id, "isolated-employee")).kind, "already_revoked");

  // 5. Expired approval cannot be claimed
  const expired = await createDurableEarlApproval({
    userId: "isolated-admin",
    tool: "assign_task",
    args: { title: "Follow up", assigned_to: "isolated-admin" },
    ttlMs: -1000,
  });
  const expiredClaim = await claimDurableEarlApproval(expired.id, "isolated-admin");
  assert.equal(expiredClaim.kind, "expired");
  assert.equal((await getDurableEarlApproval(expired.id))?.status, "expired");
});
