import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Shared demo password using the browser's standard HTTP Basic prompt, only over HTTPS online. */
export function allowDemo(req: IncomingMessage, res: ServerResponse, code: string): boolean {
  const header = req.headers.authorization ?? '';
  const decoded = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64').toString('utf8') : '';
  const separator = decoded.indexOf(':');
  const password = separator > 0 ? decoded.slice(separator+1) : '';
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (code && timingSafeEqual(digest(password),digest(code))) return true;
  res.writeHead(401, {'WWW-Authenticate':'Basic realm="Before arrival demo", charset="UTF-8"','Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'});
  res.end('Enter the shared demo access code as the password. Use any name.');
  return false;
}
