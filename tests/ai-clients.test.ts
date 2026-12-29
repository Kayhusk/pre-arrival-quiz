import { test } from "node:test";
import assert from "node:assert/strict";
import { sdkClients } from "../src/ai-clients.ts";
import { config } from "../src/config.ts";
import { relation, about } from "../src/generation-request.ts";

test("official SDK transports use structured Claude output and exact full-page Jev rubrics", async () => {
  const bodies: Record<string, unknown>[] = [];
  const clients = sdkClients(
    { ANTHROPIC_API_KEY: "unit-test-placeholder", AI_GATEWAY_API_KEY: "unit-test-placeholder" },
    async (input, init) => {
      const request = new Request(input, init),
        body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      if (request.url.includes("anthropic")) {
        assert.equal(body.model, config.generation.writerModel);
        assert.equal(body.max_tokens, config.generation.maxTokens);
        assert.equal((body.output_config as { format: { type: string } }).format.type, "json_schema");
        assert.equal(body.stream, true);
        const events = [
          {
            type: "message_start",
            message: {
              id: "unit-test",
              type: "message",
              role: "assistant",
              model: config.generation.writerModel,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 10, output_tokens: 0 },
            },
          },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: JSON.stringify({ questions: [] }) },
          },
          { type: "content_block_stop", index: 0 },
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 20 },
          },
          { type: "message_stop" },
        ];
        return new Response(
          events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      assert.equal(request.url, config.generation.gatewayUrl + "/v1/systemone");
      assert.equal(request.headers.get("content-encoding"), null);
      const question = (body.questions as { answer: unknown }).answer;
      const isRelation = (question as { instructions: string }).instructions === relation.instructions;
      assert.deepEqual(question, isRelation ? relation : about);
      assert.deepEqual(
        body.state,
        isRelation
          ? { claim: "Question: Arrival? Answer: At eleven", page: "The whole page, including another section." }
          : { house_rule: "One exact sentence. Another exact sentence." },
      );
      return Response.json({
        model: config.generation.judgeModel,
        answers: {
          answer: {
            type: "choice",
            choice: "supports",
            confidence: 0.2,
            probabilities: { supports: 0.9, contradicts: 0.05, says_nothing: 0.05 },
          },
        },
        usage: { input_tokens: 7, output_tokens: 2 },
        provider_metadata: { gateway: { cost: "0.00001" } },
      });
    },
  );
  const signal = new AbortController().signal;
  const written = await clients.write("Rules page", 10, [], [], signal);
  assert.deepEqual(written.output, { questions: [] });
  assert.equal(written.usage.costKind, "estimate");
  const checked = await clients.relation("The whole page, including another section.", "Arrival?", "At eleven", signal);
  assert.equal(checked.probabilities.supports, 0.9);
  assert.equal(checked.usage.costUsd, 0.00001);
  await clients.about(["One exact sentence.", "Another exact sentence."], signal);
  assert.equal(bodies.length, 3);
});

test("official clients make no automatic retry when a provider fails", async () => {
  let requests = 0;
  const clients = sdkClients(
    { ANTHROPIC_API_KEY: "unit-test-placeholder", AI_GATEWAY_API_KEY: "unit-test-placeholder" },
    async () => {
      requests++;
      return Response.json({ error: { type: "overloaded_error", message: "unit test outage" } }, { status: 503 });
    },
  );
  const signal = new AbortController().signal;
  await assert.rejects(() => clients.write("page", 10, [], [], signal));
  assert.equal(requests, 1);
  await assert.rejects(() => clients.relation("page", "question", "option", signal));
  assert.equal(requests, 2);
});

test("missing hosted OIDC is checked before the paid writer and fresh tokens are acquired per judge call", async () => {
  let tokens = 0,
    requests = 0;
  const missing = sdkClients(
    { ANTHROPIC_API_KEY: "unit-test-placeholder", VERCEL: "1" },
    async () => {
      requests++;
      throw new Error("No transport expected.");
    },
    async () => {
      throw new Error("No OIDC in this test.");
    },
  );
  await assert.rejects(() => missing.prepare!(), /No AI call was made/);
  assert.equal(requests, 0);
  const clients = sdkClients(
    { ANTHROPIC_API_KEY: "unit-test-placeholder", VERCEL: "1" },
    async () =>
      Response.json({
        model: config.generation.judgeModel,
        answers: {
          answer: {
            type: "choice",
            choice: "supports",
            confidence: 1,
            probabilities: { supports: 1, contradicts: 0, says_nothing: 0 },
          },
        },
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    async () => {
      tokens++;
      return "unit-test-placeholder";
    },
  );
  await clients.prepare!();
  const signal = new AbortController().signal;
  await clients.relation("page", "q", "a", signal);
  await clients.relation("page", "q", "b", signal);
  assert.equal(tokens, 3);
});

test("a single configured key says which service is missing and why the independent judge is needed", () => {
  const noJudge = sdkClients({ ANTHROPIC_API_KEY: "unit-test-placeholder" });
  assert(noJudge.unavailableReason!()!.includes("AI_GATEWAY_API_KEY is missing"));
  assert(noJudge.unavailableReason!()!.includes("independently"));
  const noWriter = sdkClients({ AI_GATEWAY_API_KEY: "unit-test-placeholder" });
  assert(noWriter.unavailableReason!()!.includes("ANTHROPIC_API_KEY is missing"));
  assert(noWriter.unavailableReason!()!.includes("Claude writes"));
});
