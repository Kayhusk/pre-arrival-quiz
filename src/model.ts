export type Option = { id: string; text: string; quote: string };
export type Question = { id: string; ruleId: string; prompt: string; options: Option[]; correctOptionIds: string[]; quotes: string[]; contextQuotes?: string[]; beforeArrival: boolean; /** Goes for every guest, so nobody has to say it is about them. */ everyone?: boolean; condition: string; section: string; topics?: string[]; consequences?: string[] };
export type Quiz = { id: string; buildingId: string; rulesHash: string; rulesText: string; recordedAt: string; provenance: string; questions: Question[]; weights: number[]; settingsSnapshot?: Record<string, unknown>; recordedRevision?: number; generation?: import('./generation.ts').GenerationReport };
export type Answer = { optionIds: string[]; unsure: boolean; leftOpen: boolean };
export type Answers = Record<string, Answer>;
export type QuestionResult = { questionId: string; ruleId: string; score: number; missedOptionIds: string[]; wrongOptionIds: string[]; unsure: boolean; leftOpen: boolean };
export type Score = { questions: QuestionResult[]; finalScore: number; weightedTotal: number; weightTotal: number };
export type Arrival = { id: string; buildingId: string; guestName: string; arrivalDate: string; token: string };
export type Attempt = { id: string; arrivalId: string; quizId: string; number: number; revision: number; answers: Answers; result: Score | null; startedAt: string; submittedAt: string | null };
export type ActionState = { messageSentAt: string | null; settledAt: string | null; initials: string; sentBy: string; settledBy: string; revision: number };
export type Issue = { question: Question; result: QuestionResult };
export type DeskRow = { arrival: Arrival; attempt: Attempt | null; quiz: Quiz; state: 'settle' | 'mention' | 'ok' | 'none'; issues: Issue[]; settleIssues: Issue[]; informationIssues: Issue[]; actions: ActionState; reopened: boolean; message: string; rulesNotice?: string };
/** Not answered: never seen, or passed with Next. */
export const isOpen = (attempt: Attempt, questionId: string) => attempt.answers[questionId]?.leftOpen ?? true;
