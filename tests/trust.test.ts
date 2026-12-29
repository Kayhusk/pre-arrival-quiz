import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {labelledSet,trustRow} from '../src/trust.ts';
import type {TrustAnswer} from '../src/trust.ts';
test('recorded trust report compares the original labelled claims, not confidence or answer labels',()=>{
  const answers=JSON.parse(readFileSync('fixtures/trust/recorded-jev.json','utf8')) as TrustAnswer[];
  for(const house of ['harbor-lofts','pine-court']) {
    const labels=labelledSet(house),row=trustRow(house,labels,answers,'page');
    assert.equal(row.goodLost,0);assert.equal(row.plantedCaught,row.planted);assert.equal(row.good+row.planted,44);
    const corrupt=structuredClone(answers);corrupt.find(a=>a.house===house&&a.mode==='page')!.option='A different claim';
    assert.throws(()=>trustRow(house,labels,corrupt,'page'),/mismatched/);
  }
});
