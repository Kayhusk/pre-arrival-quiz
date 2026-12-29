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
        const panel=store.generation?generationPanel(id,store.generation.ready(),current,await store.generation.jobs.latest(id),store.generation.unavailableReason(),report,url.searchParams.get('made')==='1'):'';
        html(res,staff.managerPage(id,report,store.now(),current,panel));return true;
      }
      if(method==='POST'&&path==='/manager/quizzes'&&store.generation) {
        const data=await formBody(req),id=getBuilding(data.get('buildingId')??'').id;
        const result=await store.generation.make(id);redirect(res,`/manager?building=${id}${result.status==='active'?'&made=1':''}#quiz-making`);return true;
      }

  return false;
}


export async function managerApi(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      if (method === 'GET' && path === '/api/manager') { json(res, await store.manager(url.searchParams.get('buildingId') ?? config.buildings[0].id)); return true; }

  return false;
}
