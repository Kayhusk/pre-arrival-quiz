import type {ChoiceReply} from './ai-clients.ts';
import type {Candidate} from './generation-request.ts';
import type {Question} from './model.ts';
import {type Learned} from './learning.ts';
import {type CallRecord} from './provider-call.ts';
export type CheckedCandidate={candidate:Candidate;question:Question;verdicts:ChoiceReply[];arrivalVerdict:ChoiceReply};
export type Rejection={rule:string;reasons:string[];candidate:unknown;verdicts?:ChoiceReply[]};
export type GenerationReport={sourceUrl:string;rulesHash?:string;settings:Record<string,unknown>;written:number;accepted:number;selected:number;rejections:Rejection[];calls:CallRecord[];warnings?:string[];/** How the questions were chosen, and the rules and counts it learned from. */strategy?:'by risk'|'by risk and past mistakes';learned?:Learned[];durationMs:number;error?:string;message?:string;fallbackQuizId?:string|null;cost:{knownUsd:number;complete:boolean;kind:'contains-estimates'};checked?:CheckedCandidate[]};
