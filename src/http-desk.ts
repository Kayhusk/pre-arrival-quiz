import type {IncomingMessage, ServerResponse} from 'node:http';
import {AppError, config, getBuilding} from './config.ts';
import {Store} from './store.ts';
import * as staff from './staff.ts';

import {json, html, redirect, revision, formBody, objectBody} from './http-common.ts';

export async function deskRoutes(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      if (method === 'GET' && path === '/desk') { const id = url.searchParams.get('building') ?? config.buildings[0].id; html(res, staff.deskPage(id, await store.desk(id), origin, store.now(), { guest: url.searchParams.get('guest') ?? '', did: url.searchParams.get('did') ?? '' })); return true; }
      if (method === 'POST' && path === '/desk/actions') {
        const data = await formBody(req); const buildingId = data.get('buildingId') ?? ''; getBuilding(buildingId);
        const guest = encodeURIComponent(data.get('arrivalId') ?? ''); let did = data.get('state') ?? '';
        try { await store.mark(data.get('arrivalId') ?? '', data.get('attemptId') || null, did, data.get('initials') ?? '',revision(data.get('revision'))); }
        catch (error) { if (error instanceof AppError && ['desk_changed', 'new_attempt'].includes(error.code)) did = 'changed'; else throw error; }
        redirect(res, `/desk?building=${buildingId}&guest=${guest}&did=${did}#arrival-${guest}`); return true;
      }

  return false;
}


export async function deskApi(req:IncomingMessage,res:ServerResponse,url:URL,store:Store,origin=url.origin):Promise<boolean> {
  const path=url.pathname,method=req.method==='HEAD'?'GET':req.method;
  let match:RegExpExecArray|null;
      if (method === 'GET' && path === '/api/desk') { json(res, { arrivals: await store.desk(url.searchParams.get('buildingId') ?? config.buildings[0].id) }); return true; }
      match = /^\/api\/desk\/([^/]+)\/actions$/.exec(path);
      if (method === 'POST' && match) { const data = await objectBody(req); await store.mark(match[1], data.attemptId as string|null, String(data.action ?? ''), String(data.initials ?? ''),revision(data.revision)); json(res, { saved: true }); return true; }

  return false;
}
