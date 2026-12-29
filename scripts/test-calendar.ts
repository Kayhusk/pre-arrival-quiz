import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {config} from '../src/config.ts';
const files=readdirSync('tests').filter(f=>f.endsWith('.test.ts')).map(f=>`tests/${f}`);
const today=new Date();today.setUTCHours(17,0,0,0);
const days=[...config.testCalendar.days.map(offset=>{const date=new Date(today);date.setUTCDate(date.getUTCDate()+offset);return date.toISOString();}),
  ...config.testCalendar.months.map(offset=>{const date=new Date(today),day=date.getUTCDate();date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+offset);const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();date.setUTCDate(Math.min(day,last));return date.toISOString();})];
for(const day of days) {
  console.log(`Calendar check: ${day}`);
  const run=spawnSync(process.execPath,['--import','./tests/fixed-clock.ts','--test','--test-concurrency=1',...files],{stdio:'inherit',env:{...process.env,TEST_NOW:day}});
  if(run.error||run.status!==0) {process.exitCode=1;break;}
}
