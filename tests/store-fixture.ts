import {Store as RuntimeStore} from '../src/store.ts';
import {recordedQuizzes} from '../src/quizzes.ts';
import type {QuizProvider} from '../src/quizzes.ts';
// These named cases test stable scoring/navigation traps, independently of new model fixtures.
export class Store extends RuntimeStore {
  override async init(provider:QuizProvider={loadCheckedQuizzes:async()=>recordedQuizzes()},options={migrations:true}) {return super.init(provider,options);}
}
