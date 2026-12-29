import {AppError} from './config.ts';
import {h} from './view-common.ts';
import {withdraw} from './withdraw.ts';
import {staffPage} from './staff-common.ts';
import {t} from './text.ts';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {config, getBuilding} from './config.ts';
import {Store} from './store.ts';
import * as staff from './staff.ts';
import {generationPanel} from './generation-view.ts';

import {json, html, redirect, formBody} from './http-common.ts';

export async function managerRoutes(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      if (method === 'GET' && path === '/manager') {
        const id = url.searchParams.get('building') ?? config.buildings[0].id;
        const report=await store.manager(id),current=await store.currentQuiz(id).catch(()=>null);
        html(res,staff.managerPage(id,report,store.now(),current));return true;
      }
      if(method==='POST'&&path==='/manager/remove') {
        const data=await formBody(req),value=(name:string)=>data.get(name)??'';
        const b=getBuilding(value('buildingId'));
        try {
          await withdraw(store,{buildingId:b.id,quizId:value('quizId'),questionId:value('questionId'),
            reason:value('reason'),acknowledge:value('acknowledge')==='1'},b.mustAsk,value('requestId'));
          redirect(res,'/manager/quizzes?building='+encodeURIComponent(b.id)+'&removed=1');
        } catch(error) {
          if(!(error instanceof AppError)) throw error;
          const message=error.code==='stale_quiz'?t('pull.changed'):error.message;
          const back='/manager/quizzes?building='+encodeURIComponent(b.id);
          html(res,staffPage(b.id,'quizzes',t('make.title',{building:b.name}),'',
            `<p class="notice" role="alert">${h(message)}</p><a href="${h(back)}">${h(t('nav.ai'))}</a>`),error.status);
        }
        return true;
      }
      if(method==='GET'&&path==='/manager/quizzes') {
        const b=getBuilding(url.searchParams.get('building')??config.buildings[0].id);
        const g=store.generation;
        const [current,run,counts]=await Promise.all([store.currentQuiz(b.id).catch(()=>null),g?.jobs.latest(b.id),store.manager(b.id,{includeDemo:false})]);
        const panel=generationPanel(b.id,g?.ready()??false,current,run??null,g?.unavailableReason(),counts,url.searchParams.get('made')==='1');
        const receipt=url.searchParams.get('removed')==='1'?`<p role="status">${h(t('pull.done'))}</p>`:'';
        html(res,staffPage(b.id,'quizzes',t('make.title',{building:b.name}),'',receipt+panel));return true;
      }
      if(method==='POST'&&path==='/manager/quizzes'&&store.generation) {
        const data=await formBody(req),id=getBuilding(data.get('buildingId')??'').id;
        const result=await store.generation.make(id);redirect(res,`/manager/quizzes?building=${id}${result.status==='active'?'&made=1':''}#quiz-making`);return true;
      }

  return false;
}


export async function managerApi(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      if (method === 'GET' && path === '/api/manager') { json(res, await store.manager(url.searchParams.get('buildingId') ?? config.buildings[0].id)); return true; }

  return false;
}
