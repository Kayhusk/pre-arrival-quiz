import { readFileSync } from 'node:fs';
export type Settings = {
  host: string; port: number; dataDir: string; maxPoints: number; weightRatio: number;
  demoAccess: { sessionDays: number; minimumLength: number; failureDelayMs: number };
  hostedAccess: 'code'|'open'; hostedDailyQuizLimit: number;
  minQuestions: number; maxQuestions: number; maxCorrectOptions: number;
  bodyLimitBytes: number; guestNameLimit: number; smallSampleSize: number; arrivalWindowDays: number;
  recordedRevision: number; flagShare: number; soonDays: number; pastDays: number; /** More headings than this are folded on the result page. */ partsShown: number; messageLineLength: number; subjects: Record<string,string[]>; buildings: Building[];
  postgres: { maxConnections: number; connectionTimeoutMs: number; idleTimeoutMs: number };
  demoTimeoutMs: number;
  testCalendar: {days:number[];months:number[]};
  /** Page views share one reading of the rules address for this long. Making a quiz always reads it again. */
  rulesMemorySeconds: number;
  selection: { requiredTopics: string[]; costlyConsequences: string[]; protectedConsequences: string[] };
  generation: GenerationSettings;
};
export type GenerationSettings = {
  totalTimeoutMs: number; leaseGraceMs: number; sourceTimeoutMs: number; writerTimeoutMs: number; judgeTimeoutMs: number; refillTimeoutMs:number; activationReserveMs:number;
  sourceLimitBytes: number; dailyLimit: number; candidateCount: number; refillExtra: number; /** At most this many often missed rules are asked about again in one quiz. */ learnRules: number; maxTokens: number; writerAttempts: number; judgeAttempts: number;
  writerModel: string; writerEffort: 'medium'; judgeModel: string; gatewayUrl: string;
  relationThreshold: number; beforeArrivalThreshold: number; judgeConcurrency: number;
  writerInputUsdPerMillion: number; writerOutputUsdPerMillion: number; priceSource: string;
  topicPatterns: Record<string,string[]>; consequenceCosts: Record<string,number>;
};
export type Building = { id: string; name: string; desk: string; deskContact: string; timeZone: string; rulesFile: string; intro: string; arrivalNote: string; rulesUrl: string; art: string };
export function checkedSettings(input: unknown): Settings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Settings must be an object.');
  const value = input as Settings;
  for (const key of ['sessionDays','minimumLength','failureDelayMs'] as const) {
    if (!Number.isSafeInteger(value.demoAccess?.[key]) || value.demoAccess[key] <= 0) throw new Error('Invalid demo access setting: '+key);
  }
  if(!['code','open'].includes(value.hostedAccess)) throw new Error('Hosted access must be code or open, explicitly in config.json.');
  if(!Number.isSafeInteger(value.hostedDailyQuizLimit)||value.hostedDailyQuizLimit<=0) throw new Error('A positive hosted daily quiz limit is required.');
  for (const key of ['port','maxPoints','weightRatio','minQuestions','maxQuestions','maxCorrectOptions','bodyLimitBytes','guestNameLimit','smallSampleSize','arrivalWindowDays','recordedRevision','flagShare','soonDays','pastDays','partsShown','messageLineLength'] as const) if (!Number.isFinite(value[key]) || value[key] <= 0) throw new Error(`Invalid settings: ${key}`);
  if (value.minQuestions > value.maxQuestions || value.maxCorrectOptions >= 4 || value.port < 1024 || value.port > 65535 || !Number.isInteger(value.port) || value.flagShare > 1) throw new Error('Invalid settings bounds.');
  for (const key of ['minQuestions','maxQuestions','maxCorrectOptions','bodyLimitBytes','guestNameLimit','smallSampleSize','arrivalWindowDays','recordedRevision','soonDays','pastDays','partsShown','messageLineLength'] as const) if (!Number.isSafeInteger(value[key])) throw new Error(`Invalid integer setting: ${key}`);
  if(!Number.isSafeInteger(value.demoTimeoutMs)||value.demoTimeoutMs<=0) throw new Error('Invalid demo timeout.');
  if(!value.testCalendar||Object.values(value.testCalendar).some(values=>!Array.isArray(values)||!values.length||values.some((n:unknown)=>typeof n!=='number'||!Number.isSafeInteger(n)||n<=0))) throw new Error('Invalid calendar checks.');
  if(!Number.isSafeInteger(value.rulesMemorySeconds)||value.rulesMemorySeconds<=0) throw new Error('Invalid setting: rulesMemorySeconds');
  if (!value.selection || ['requiredTopics','costlyConsequences','protectedConsequences'].some(key=>!Array.isArray(value.selection[key as keyof typeof value.selection]) || value.selection[key as keyof typeof value.selection].some(v=>typeof v!=='string'||!v))) throw new Error('Invalid candidate selection settings.');
  if (typeof value.host !== 'string' || typeof value.dataDir !== 'string' || !value.dataDir || !value.subjects || typeof value.subjects !== 'object') throw new Error('Invalid runtime settings.');
  if (!Array.isArray(value.buildings) || !value.buildings.length || new Set(value.buildings.map(b => b.id)).size !== value.buildings.length) throw new Error('Buildings must have unique IDs.');
  if (!value.postgres || Object.values(value.postgres).some(n=>!Number.isInteger(n)||n<=0)) throw new Error('Invalid PostgreSQL settings.');
  const g=value.generation;
  if(!g) throw new Error('Generation settings are required.');
  for(const key of ['totalTimeoutMs','leaseGraceMs','sourceTimeoutMs','writerTimeoutMs','judgeTimeoutMs','refillTimeoutMs','activationReserveMs','sourceLimitBytes','dailyLimit','candidateCount','refillExtra','learnRules','maxTokens','judgeConcurrency','writerAttempts','judgeAttempts'] as const) if(!Number.isSafeInteger(g[key])||g[key]<=0) throw new Error(`Invalid generation setting: ${key}`);
  if(g.activationReserveMs>=g.totalTimeoutMs||g.refillTimeoutMs>g.totalTimeoutMs) throw new Error('Invalid refill deadline.');
  for(const key of ['relationThreshold','beforeArrivalThreshold'] as const) if(!Number.isFinite(g[key])||g[key]<=0||g[key]>1) throw new Error(`Invalid generation threshold: ${key}`);
  for(const key of ['writerInputUsdPerMillion','writerOutputUsdPerMillion'] as const) if(!Number.isFinite(g[key])||g[key]<0) throw new Error('Invalid generation price.');
  if(!g.writerModel||!g.judgeModel||g.writerEffort!=='medium'||g.writerTimeoutMs>g.totalTimeoutMs||g.judgeTimeoutMs>g.totalTimeoutMs||g.candidateCount<value.minQuestions||!g.priceSource||new URL(g.gatewayUrl).protocol!=='https:') throw new Error('Invalid generation bounds.');
  for(const [topic,patterns] of Object.entries(g.topicPatterns??{})) { if(!topic||!Array.isArray(patterns)||!patterns.length) throw new Error('Invalid topic patterns.'); for(const pattern of patterns) new RegExp(pattern,'i'); }
  if(!g.topicPatterns||!g.consequenceCosts||Object.values(g.consequenceCosts).some(n=>!Number.isFinite(n)||n<0)) throw new Error('Invalid risk settings.');
  for (const [name,words] of Object.entries(value.subjects)) {
    if (!/^[a-z-]+$/.test(name) || !Array.isArray(words) || words.some(w => typeof w !== 'string')) throw new Error('Invalid subject lookup.');
    new RegExp(`\\b(${words.join('|')})\\b`, 'i');
  }
  for (const b of value.buildings) {
    if (!/^[a-z0-9-]+$/.test(b.id) || !/^[a-z0-9-]+\.md$/.test(b.rulesFile)) throw new Error('Invalid building or rules filename.');
    for (const key of ['name','desk','deskContact','timeZone','intro','arrivalNote','rulesUrl','art'] as const) if (typeof b[key] !== 'string') throw new Error(`Invalid building setting: ${key}`);
    const source=new URL(b.rulesUrl,'http://localhost');
    if(!['http:','https:'].includes(source.protocol)||source.username||source.password||b.rulesUrl.startsWith('//')) throw new Error('Rules source must be an HTTP(S) address without credentials.');
    if (!b.name || !b.desk || !b.rulesUrl) throw new Error('Building name, desk and rules URL are required.');
    if (b.deskContact && !/^(tel:[+0-9 ().-]+|mailto:[^\s@]+@[^\s@]+)$/.test(b.deskContact)) throw new Error('Desk contact must be a phone or email link.');
    new Intl.DateTimeFormat('en', { timeZone: b.timeZone });
  }
  return value;
}
export const config = checkedSettings(JSON.parse(readFileSync('config.json', 'utf8')));
export const quizSettings = (settings: Settings = config) => ({ maxPoints:settings.maxPoints,weightRatio:settings.weightRatio,minQuestions:settings.minQuestions,maxQuestions:settings.maxQuestions,maxCorrectOptions:settings.maxCorrectOptions, selection:settings.selection });
export function getBuilding(id: string): Building {
  const building = config.buildings.find(b => b.id === id);
  if (!building) throw new AppError(404, 'building_not_found', 'That building is not available.');
  return building;
}
export class AppError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
