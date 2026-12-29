import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const files=readdirSync('tests').filter(f=>f.endsWith('.test.ts')).map(f=>`tests/${f}`);
for(const day of ['2026-12-31T17:00:00Z','2027-01-02T17:00:00Z']) {
  console.log(`Calendar check: ${day}`);
  const run=spawnSync(process.execPath,['--import','./tests/fixed-clock.ts','--test','--test-concurrency=1',...files],{stdio:'inherit',env:{...process.env,TEST_NOW:day}});
  if(run.error||run.status!==0) {process.exitCode=1;break;}
}
