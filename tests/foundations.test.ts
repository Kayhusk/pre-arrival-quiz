import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, checkedSettings, quizSettings } from '../src/config.ts';
import { chooseCandidates } from '../src/selection.ts';
import { recordedQuizzes } from '../src/quizzes.ts';
import { scoreQuiz } from '../src/scoring.ts';

test('candidate selection covers present required topics and chooses costly rules ahead of extras', () => {
  const base = recordedQuizzes()[0].questions[0];
  const extras = Array.from({length:6},(_,i)=>({...base,id:`extra-${i}`,topics:[],consequences:[]}));
  const important = config.selection.requiredTopics.map((topic,i)=>({...base,id:topic,topics:[topic],consequences:i===0?['towing']:[]}));
  const cost = {...base,id:'cost',topics:[],consequences:['money']};
  const selected = chooseCandidates([...extras,...important,cost],5);
  assert.deepEqual(new Set(selected.map(q=>q.id)),new Set([...config.selection.requiredTopics,'cost']));
  assert.throws(()=>chooseCandidates(important,3),/cannot cover/);
});

test('settings reject invalid limits; deployment settings do not change a quiz snapshot', () => {
  assert.throws(()=>checkedSettings({...config,maxQuestions:0}),/Invalid settings/);
  assert.throws(()=>checkedSettings({...config,maxQuestions:6.5}),/integer/);
  assert.throws(()=>checkedSettings({...config,selection:null}),/selection/);
  assert.deepEqual(quizSettings({...config,port:9999,host:'elsewhere'}),quizSettings());
  const quiz = structuredClone(recordedQuizzes()[0]);
  quiz.settingsSnapshot = {...quiz.settingsSnapshot,maxPoints:8};
  const answers = Object.fromEntries(quiz.questions.map(q=>[q.id,{optionIds:q.correctOptionIds,unsure:false,leftOpen:false}]));
  assert.equal(scoreQuiz(quiz,answers).finalScore,8);
});
