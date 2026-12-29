import type { ChoiceReply } from "./ai-clients.ts";
import type { Candidate } from "./generation-request.ts";
import type { Question } from "./model.ts";
import { type Learned } from "./learning.ts";
import { type CallRecord } from "./provider-call.ts";
import type { StepRecord } from "./run-log.ts";
export type CheckedCandidate = {
  candidate: Candidate;
  question: Question;
  verdicts: ChoiceReply[];
  arrivalVerdict: ChoiceReply;
  quoteVerdicts?: ChoiceReply[];
  wordingVerdicts?: ChoiceReply[];
};
export type RejectionCode =
  "form" | "same_rule" | "taken_out" | "option_truth" | "option_quote" | "wording" | "judge_failed";
export type Rejection = {
  rule: string;
  reasons: string[];
  candidate: unknown;
  verdicts?: ChoiceReply[];
  quoteVerdicts?: ChoiceReply[];
  wordingVerdicts?: ChoiceReply[];
  code: RejectionCode;
  /** Which options, counted from 1. */ optionNumbers?: number[];
};
export type GenerationReport = {
  sourceUrl: string;
  rulesHash?: string;
  settings: Record<string, unknown>;
  written: number;
  accepted: number;
  selected: number;
  rejections: Rejection[];
  calls: CallRecord[];
  /** What is happening now, and what has happened. */ step?: string;
  steps: StepRecord[];
  /** Topics the building wants asked and no question passed about. The set then waits for the manager. */ missingTopics?: string[];
  /** Old names the writer used without proof; counted as new rules. */ newRules?: string[];
  warnings?: string[];
  /** How the questions were chosen, and the rules and counts it learned from. */ strategy?:
    "by risk" | "by risk and past mistakes";
  learned?: Learned[];
  durationMs: number;
  error?: string;
  message?: string;
  fallbackQuizId?: string | null;
  cost: { knownUsd: number; complete: boolean; kind: "contains-estimates" };
  checked?: CheckedCandidate[];
};
