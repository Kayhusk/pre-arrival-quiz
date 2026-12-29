import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkedRecordings,validateQuiz} from '../src/quizzes.ts';
import {sourceHash,readRules} from '../src/rules.ts';
import {scoreQuiz} from '../src/scoring.ts';
import {config} from '../src/config.ts';
import {wantedProbability} from '../src/generation.ts';
import type {CheckedCandidate} from '../src/generation.ts';
import {Store} from '../src/store.ts';

test('actual runtime recordings match their rules and keys; live provenance is checked when recorded',async()=>{
  const quizzes=checkedRecordings();assert(quizzes.length>0);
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
