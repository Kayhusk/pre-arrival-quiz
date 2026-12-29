import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkedRecordings,validateQuiz} from '../src/quizzes.ts';
import {sourceHash,readRules} from '../src/rules.ts';
import {scoreQuiz} from '../src/scoring.ts';
import {config} from '../src/config.ts';
import {wantedProbability} from '../src/generation.ts';
import type {CheckedCandidate} from '../src/generation.ts';
import {Store} from '../src/store.ts';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {handler} from '../src/http.ts';
import {seedDemo} from '../src/demo.ts';

test('actual runtime recordings match their rules and keys; live provenance is checked when recorded',async()=>{
  const quizzes=checkedRecordings();assert.equal(quizzes.length,config.buildings.length);assert(quizzes.every(q=>q.generation));
  const store=new Store();await store.init();
  try {
    for(const quiz of quizzes) {
      validateQuiz(quiz);assert.equal(quiz.rulesHash,sourceHash(readRules(quiz.buildingId)));
      assert.equal((await store.currentQuiz(quiz.buildingId)).id,quiz.id);
      const right=Object.fromEntries(quiz.questions.map(q=>[q.id,{optionIds:q.correctOptionIds,unsure:false,leftOpen:false}]));
      assert.equal(scoreQuiz(quiz,right).finalScore,config.maxPoints);
      if(!quiz.generation) continue; // The real live run is an explicit external check, not fabricated test data.
      assert.equal(quiz.generation.rulesHash,quiz.rulesHash);
      for(const question of quiz.questions) {
        const checked:CheckedCandidate|undefined=quiz.generation.checked!.find(c=>c.question.id===question.id);assert(checked);
        assert.equal(checked.verdicts.length,4);
        for(let i=0;i<4;i++) assert(wantedProbability(checked.verdicts[i],checked.candidate.options[i].right?'supports':'contradicts')>=config.generation.relationThreshold);
      }
    }
  } finally {await store.close();}
});

test('real checked recordings drive the repeat-safe nine-guest demo without authored question names',async()=>{
  const store=new Store();await store.init();let base='';
  const server=createServer((req,res)=>{void handler(store,base)(req,res);});server.listen(0,'127.0.0.1');await once(server,'listening');
  base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  try {
    assert.deepEqual(await seedDemo(base,'',store.now()),{created:9,skipped:0});
    assert.deepEqual(await seedDemo(base,'',store.now()),{created:0,skipped:9});
    const rows=(await Promise.all(config.buildings.map(b=>store.desk(b.id)))).flat();assert.equal(rows.length,9);
    assert(rows.some(r=>r.actions.messageSentAt)&&rows.some(r=>r.actions.settledAt));
    for(const row of rows) {assert(row.quiz?.generation);if(row.attempt) assert.equal(row.attempt.quizId,row.quiz.id);}
  } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await store.close();}
});
