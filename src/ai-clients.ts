import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { TypeSafeClient } from "@typesafe-ai/sdk";
import { getVercelOidcToken } from "@vercel/oidc";
import { config, AppError } from "./config.ts";
import type { AskAgain } from "./learning.ts";
import type { rulesForWriter } from "./rule-registry.ts";
import { outputSchema, writerSystem, writerTask, relation, about } from "./generation-request.ts";
import { wording, quoted } from "./judge-rubrics.ts";

export type Usage = {
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  costKind: "estimate" | "reported" | "unknown";
};
export type WriterReply = { output: unknown; model: string; usage: Usage; stopReason?: string | null };
export type ChoiceReply = {
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
  model: string;
  usage: Usage;
};
type KnownForWriter = ReturnType<typeof rulesForWriter>[number];
export interface AiClients {
  ready(): boolean;
  unavailableReason?(): string | null;
  prepare?(): Promise<void>;
  write(
    page: string,
    count: number,
    covered: string[],
    missingTopics: string[],
    signal: AbortSignal,
    recover?: { rule: string; reasons: string[] }[],
    again?: AskAgain[],
    known?: KnownForWriter[],
  ): Promise<WriterReply>;
  relation(page: string, question: string, option: string, signal: AbortSignal): Promise<ChoiceReply>;
  about(sentences: string[], signal: AbortSignal): Promise<ChoiceReply>;
  wording?(page: string, text: string, signal: AbortSignal): Promise<ChoiceReply>;
  quoted?(quote: string, question: string, option: string, signal: AbortSignal): Promise<ChoiceReply>;
}
const noUsage: Usage = { inputTokens: null, outputTokens: null, costUsd: null, costKind: "unknown" };
export function sdkClients(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
  oidc = () => getVercelOidcToken(),
): AiClients {
  const unavailableReason = () =>
    !env.ANTHROPIC_API_KEY
      ? "ANTHROPIC_API_KEY is missing. Claude writes the questions; Jev then checks every answer independently against the rules. Use the recorded quizzes here, or try live generation in the hosted version."
      : !(env.AI_GATEWAY_API_KEY || env.VERCEL)
        ? "AI_GATEWAY_API_KEY is missing. Jev checks every answer independently against the rules written for the house. There is no substitute judge. Use the recorded quizzes here, or try live generation in the hosted version."
        : null;
  const ready = () => unavailableReason() === null;
  const judge = async () =>
    new TypeSafeClient({
      apiKey: env.AI_GATEWAY_API_KEY ?? (await oidc()),
      baseURL: config.generation.gatewayUrl,
      defaultModel: config.generation.judgeModel,
      compression: false,
      fetch: fetcher,
      logLevel: "off",
    });
  async function judgeCall(
    kind: "relation" | "about" | "wording" | "quoted",
    state: Record<string, string>,
    signal: AbortSignal,
  ): Promise<ChoiceReply> {
    const client = await judge();
    const result = await client.systemOne(
      { model: config.generation.judgeModel, state, questions: { answer: { relation, about, wording, quoted }[kind] } },
      { signal, timeout: config.generation.judgeTimeoutMs, retry: { maxRetries: 0 } },
    );
    const answer = result.answers.answer;
    // Gateway metadata is forwarded by the SDK at runtime but is not part of its typed response.
    const metadata = (result as unknown as { provider_metadata?: { gateway?: { cost?: unknown } } }).provider_metadata;
    const rawCost = metadata?.gateway?.cost;
    const cost = typeof rawCost === "string" || typeof rawCost === "number" ? Number(rawCost) : NaN;
    return {
      ...answer,
      model: result.model,
      usage: {
        inputTokens: result.usage.input_tokens,
        outputTokens: result.usage.output_tokens,
        costUsd: Number.isFinite(cost) && cost >= 0 ? cost : null,
        costKind: Number.isFinite(cost) && cost >= 0 ? "reported" : "unknown",
      },
    };
  }
  return {
    ready,
    unavailableReason,
    async prepare() {
      if (!ready()) throw new AppError(503, "recorded_mode", "Live generation needs both AI services.");
      if (!env.AI_GATEWAY_API_KEY) {
        try {
          if (!(await oidc())) throw new Error("Token is absent.");
        } catch {
          throw new AppError(
            503,
            "gateway_auth_unavailable",
            "The gateway sign-in is unavailable. No AI call was made.",
          );
        }
      }
    },
    async write(page, count, covered, missingTopics, signal, recover = [], again = [], known = []) {
      if (!ready())
        throw new AppError(
          503,
          "recorded_mode",
          "Live generation needs both AI services. The checked recorded quizzes remain available.",
        );
      const client = new Anthropic({
        apiKey: env.ANTHROPIC_API_KEY,
        maxRetries: 0,
        timeout: config.generation.writerTimeoutMs,
        fetch: fetcher,
        logLevel: "off",
      });
      const stream = client.messages.stream(
        {
          model: config.generation.writerModel,
          max_tokens: config.generation.maxTokens,
          system: writerSystem,
          messages: [{ role: "user", content: writerTask(page, count, covered, missingTopics, recover, again, known) }],
          output_config: { effort: config.generation.writerEffort, format: zodOutputFormat(outputSchema) },
        },
        { signal, maxRetries: 0 },
      );
      const result = await stream.finalMessage();
      const input = result.usage.input_tokens,
        output = result.usage.output_tokens;
      const usage: Usage = {
        inputTokens: input,
        outputTokens: output,
        costUsd:
          (input * config.generation.writerInputUsdPerMillion + output * config.generation.writerOutputUsdPerMillion) /
          1e6,
        costKind: "estimate",
      };
      return {
        output: result.stop_reason === "end_turn" ? result.parsed_output : null,
        model: result.model,
        usage,
        stopReason: result.stop_reason,
      };
    },
    relation: (page, question, option, signal) =>
      judgeCall("relation", { claim: `Question: ${question} Answer: ${option}`, page }, signal),
    about: (sentences, signal) => judgeCall("about", { house_rule: sentences.join(" ") }, signal),
    wording: (page, text, signal) => judgeCall("wording", { page, wording: text }, signal),
    quoted: (quote, question, option, signal) =>
      judgeCall("quoted", { quote, claim: `Question: ${question} Answer: ${option}` }, signal),
  };
}
export { noUsage };
