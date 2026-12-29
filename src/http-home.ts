import type {IncomingMessage, ServerResponse} from 'node:http';
import {AppError, getBuilding} from './config.ts';
import {Store} from './store.ts';
import * as views from './views.ts';

import {html, redirect, formBody} from './http-common.ts';

export async function homeRoutes(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      if (method === 'GET' && path === '/') { html(res, views.home()); return true; }
      match = /^\/buildings\/([^/]+)$/.exec(path);
      if (method === 'GET' && match) { html(res, views.registration(match[1], store.now(), url.searchParams.get('problem') ?? '')); return true; }
      match = /^\/rules\/([^/]+)$/.exec(path);
      if (method === 'GET' && match) {
        const b = getBuilding(match[1]), rules=await store.rules(b.id);
        let back=`/buildings/${b.id}`;
        const token=url.searchParams.get('guest');
        if(token) { const arrival=await store.arrival(token); if(arrival.buildingId===b.id) back=`/guest/${arrival.token}`; }
        html(res,views.rulesPage(b.id,rules.text,back,rules.cached?rules.recordedAt:null)); return true;
      }
      if (method === 'POST' && path === '/arrivals') {
        const data = await formBody(req);
        const buildingId = data.get('buildingId') ?? '';
        try { redirect(res, `/guest/${(await store.createArrival({ buildingId, guestName: data.get('guestName') ?? '', arrivalDate: data.get('arrivalDate') ?? '' })).token}`); }
        catch (error) {
          const problem = error instanceof AppError && { invalid_name: 'name', invalid_date: 'date', arrival_out_of_range: 'date' }[error.code];
          if (problem) redirect(res, `/buildings/${buildingId}?problem=${problem}`); else throw error;
        }
        return true;
      }

  return false;
}
