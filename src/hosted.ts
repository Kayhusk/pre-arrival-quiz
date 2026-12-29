import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { basicPassword, checkCode, sessionCookie, signedIn } from './access.ts';
import { formBody, handler } from './http.ts';
import { doorPage } from './door.ts';
import type { Store } from './store.ts';
import { setTimeout as pause } from 'node:timers/promises';
import { AppError, config } from './config.ts';

const assets = new Set(['/door.css', '/fonts/dm-sans.woff2', '/fonts/source-serif-4-normal.woff2']);

export function hostedHandler(store: Store, origin: string, code: string, mode=config.hostedAccess) {
  return protectedHandler(async()=>store, origin, code, mode);
}

function door(res: ServerResponse, retry: string | null = null) {
  res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(doorPage(retry === 'wrong'));
}

function redirect(res: ServerResponse, url: URL) {
  res.writeHead(303, { Location: url.pathname + url.search });
  res.end();
}

// An expired sign-in must never replay an action. Resume at its readable page.
function resume(url: URL, form: URLSearchParams) {
  if (/^\/guest\/[^/]+\/(start|attempts\/[^/]+\/(answer|submit))$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/(start|answer|submit)$/, '');
  } else if (['/arrivals','/manager/quizzes','/desk/actions'].includes(url.pathname)) {
    const id = form.get('buildingId');
    const building = config.buildings.find(b => b.id === id);
    url.pathname = url.pathname === '/arrivals' ? (building ? '/buildings/' + building.id : '/') : url.pathname.split('/').slice(0,2).join('/');
    if (building && !url.pathname.startsWith('/buildings/')) url.searchParams.set('building', building.id);
  }
}

export function protectedHandler(load:()=>Promise<Store>, origin:string, configuredCode:string, mode=config.hostedAccess) {
  const code = configuredCode.trim();
  const closed = [...code].length < config.demoAccess.minimumLength;
  if (mode === 'code' && closed) console.error('Demo closed. DEMO_ACCESS_CODE is missing or shorter than the configured minimum.');
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    const app = async () => handler(await load(), origin)(req, res);
    if (mode === 'open') return app();

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (closed) { res.writeHead(401); res.end('This demo is closed.'); return; }

    const raw = req.url ?? '/';
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\r\n\t]/.test(raw)) {
      res.writeHead(400); res.end(); return;
    }
    const url = new URL(raw, origin);
    if (url.origin !== origin || /^\/(?:\/|%2f|%5c)/i.test(url.pathname)) {
      res.writeHead(400); res.end(); return;
    }
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (read && assets.has(url.pathname)) {
      const content = await readFile('public' + url.pathname);
      res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'font/woff2' });
      res.end(content); return;
    }
    if (signedIn(req.headers.cookie, code, origin)) return app();

    const authorization = req.headers.authorization;
    const formPost = req.method === 'POST' && req.headers['content-type']?.split(';')[0].trim() === 'application/x-www-form-urlencoded';
    // A browser can keep sending Basic credentials from an older deployment.
    // Always take the submitted form first and never send a browser challenge.
    if (formPost) {
      if (req.headers.origin !== origin) { res.writeHead(403); res.end(); return; }
      let data: URLSearchParams;
      try { data = await formBody(req); }
      catch (error) { res.writeHead(error instanceof AppError ? error.status : 400); res.end(); return; }
      url.searchParams.delete('access');
      url.searchParams.delete('code');
      resume(url, data);
      if (!data.has('code')) return redirect(res, url);
      if (data.size === 1 && checkCode(data.get('code')!.trim(), code)) {
        res.setHeader('Set-Cookie', sessionCookie(code, origin));
      } else {
        await pause(config.demoAccess.failureDelayMs);
        url.searchParams.set('access', 'wrong');
      }
      return redirect(res, url);
    }
    if (authorization) {
      if (checkCode(basicPassword(authorization), code)) return app();
      await pause(config.demoAccess.failureDelayMs);
    }
    return door(res, url.searchParams.get('access'));
  };
}
