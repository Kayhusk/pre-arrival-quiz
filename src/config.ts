import { readFileSync } from 'node:fs';
export const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8')) as {
  host: string; port: number; dataDir: string; maxPoints: number; weightRatio: number;
  minQuestions: number; maxQuestions: number; maxCorrectOptions: number;
  bodyLimitBytes: number; guestNameLimit: number; smallSampleSize: number; arrivalWindowDays: number;
  buildings: Building[];
};
export type Building = { id: string; name: string; desk: string; deskContact: string; timeZone: string; rulesFile: string; intro: string };
export function getBuilding(id: string): Building {
  const building = config.buildings.find(b => b.id === id);
  if (!building) throw new AppError(404, 'building_not_found', 'That building is not available.');
  return building;
}
export class AppError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
