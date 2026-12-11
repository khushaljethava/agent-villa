// NEXUS local server: static office UI, SSE event stream, run control, replay files.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

try { process.loadEnvFile(); } catch {} // optional .env
const { ROSTER } = await import('./roster.mjs');
const { MODE } = await import('./llm.mjs');
const { runCompany } = await import('./orchestrator.mjs');

const PORT = +process.env.PORT || 4321;
const DEPLOY = process.env.DEPLOY !== '0';
const clients = new Set();
let run = null; // { id, events, ctrl, done }
await mkdir('runs', { recursive: true });

// Bound to one run: a straggler from an old run (e.g. a parallel call still finishing after run.failed)
// can't stamp its events with a newer run's id or reach clients watching the newer run.
const emitter = r => e => {
  const ev = { seq: r.events.length + 1, ts: Date.now(), run_id: r.id, actor: null, target: null, ...e };
  r.events.push(ev);
  appendFile(`runs/${r.id}.jsonl`, JSON.stringify(ev) + '\n').catch(() => {});
  if (r !== run) return;
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(line);
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.jsonl': 'text/plain; charset=utf-8' };
async function serve(res, root, rel) {
  const full = resolve(root, '.' + decodeURIComponent(rel));
  if (full !== resolve(root) && !full.startsWith(resolve(root) + sep)) return send(res, 403, 'forbidden');
  const s = await stat(full).catch(() => null);
  if (!s) return send(res, 404, 'not found');
  if (s.isDirectory()) return serve(res, root, rel.replace(/\/?$/, '/index.html'));
  res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(full).pipe(res);
}
const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const body = req => new Promise(ok => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { ok({}); } }); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      // Reconnect sync: replay the current run so the client can rebuild state.
      for (const ev of run?.events || []) res.write(`data: ${JSON.stringify({ ...ev, catchup: true })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clients.delete(res); clearInterval(ping); });
      return;
    }
    if (p === '/api/config') return send(res, 200, { roster: ROSTER, mode: MODE, deploy: DEPLOY, running: !!run && !run.done, run_id: run?.id });
    if (p === '/api/run' && req.method === 'POST') {
      if (run && !run.done) return send(res, 409, { error: 'a run is already in progress' });
      const { idea } = await body(req);
      if (typeof idea !== 'string' || idea.trim().length < 5 || idea.length > 2000) return send(res, 400, { error: 'idea must be 5–2000 characters' });
      const id = `r${Date.now().toString(36)}`;
      run = { id, events: [], ctrl: new AbortController(), done: false };
      await mkdir(`runs/${id}`, { recursive: true });
      for (const c of clients) c.write(`data: ${JSON.stringify({ type: 'run.reset', run_id: id, mode: MODE, deploy: DEPLOY })}\n\n`);
      const current = run;
      runCompany({ idea: idea.trim(), emit: emitter(current), signal: run.ctrl.signal, deployOn: DEPLOY, localBase: `http://127.0.0.1:${PORT}`, runDir: `runs/${id}` })
        .finally(() => { current.done = true; });
      return send(res, 200, { id });
    }
    if (p === '/api/stop' && req.method === 'POST') { run?.ctrl.abort(); return send(res, 200, { ok: true }); }
    if (p === '/api/runs') {
      const names = (await readdir('runs')).filter(f => f.endsWith('.jsonl'));
      const list = await Promise.all(names.map(async f => {
        const first = (await readFile(`runs/${f}`, 'utf8')).split('\n').find(l => l.includes('"run.started"'));
        return { id: f.slice(0, -6), idea: first ? JSON.parse(first).summary : '(no idea)', mtime: (await stat(`runs/${f}`)).mtimeMs };
      }));
      return send(res, 200, list.sort((a, b) => b.mtime - a.mtime));
    }
    if (p.startsWith('/runs/')) return serve(res, 'runs', p.slice(5));
    if (p.startsWith('/ws/')) return serve(res, 'workspaces', p.slice(3));
    if (p === '/vendor/phaser.js') return serve(res, 'node_modules/phaser/dist', '/phaser.min.js');
    if (p.startsWith('/vendor/three/')) return serve(res, 'node_modules/three', p.slice('/vendor/three'.length)); // build/ + examples/jsm/
    return serve(res, 'public', p);
  } catch (e) {
    send(res, 500, String(e.message));
  }
}).on('error', e => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.error(`Port ${PORT} is busy (another NEXUS server?). Stop it, or run with PORT=4322.`);
  process.exit(1);
}).listen(PORT, '127.0.0.1', () => console.log(`NEXUS office → http://127.0.0.1:${PORT}  (LLM: ${MODE}, deploy: ${DEPLOY ? 'on' : 'off'})`));
