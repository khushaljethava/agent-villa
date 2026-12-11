// Projector + panels: every animation here is triggered by a real event from the server (or a recorded one in replay).
// 3D office by default; ?2d keeps the original Phaser isometric office (loads Phaser only then).
const USE_2D = new URLSearchParams(location.search).has('2d');
if (USE_2D) await new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src: '/vendor/phaser.js', onload: ok, onerror: no })));
const { createOffice } = await import(USE_2D ? './office.js' : './office3d.js');
if (USE_2D) document.getElementById('hint').textContent = 'Click a person to see their work. Click the conference room for the meeting transcript. Scroll to zoom, drag to pan';

const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const cfg = await (await fetch('/api/config')).json();
const R = Object.fromEntries(cfg.roster.map(a => [a.id, a]));
R.founder = { id: 'founder', name: 'You', role: 'Founder', tier: '—', look: { shirt: '#facc15' } };
const QA = ['aarav', 'riya', 'kiran', 'farah'];
// colour means department: same hue as the team's room in the office (CSS vars --lead, --eng, ...)
const DEPTS = [['lead', 'Leadership', ['ceo', 'exec']], ['product', 'Product & design', ['product']], ['eng', 'Engineering', ['eng']], ['qa', 'QA lab', ['qa']], ['devops', 'DevOps', ['devops']], ['growth', 'Growth & sales', ['growth']]];
const deptOf = id => id === 'founder' ? 'founder' : (DEPTS.find(d => d[2].includes(R[id]?.room)) || DEPTS[0])[0];
const dc = id => `var(--${deptOf(id)})`;
const SVG = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
const ICON = { stage: '<path d="M5 12h14M13 6l6 6-6 6"/>', handoff: '<path d="M4 12h12M12 7l5 5-5 5"/>', talk: '<path d="M4 5h16v11H9l-5 4z"/>', meet: '<circle cx="9" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M3 19c1-3 3.5-4.5 6-4.5s5 1.5 6 4.5M15 15.5c2.5 0 4.5 1.2 5.5 3.5"/>',
  file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>', bug: '<rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7V5M5 11h3M16 11h3M5 16h3M16 16h3"/>', ok: '<path d="M5 12l5 5 9-10"/>', ship: '<path d="M12 3c4 2 6 6 6 10l-3 3H9l-3-3c0-4 2-8 6-10z"/><circle cx="12" cy="10" r="2"/>',
  fail: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>', dot: '<circle cx="12" cy="12" r="2.5"/>', think: '<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>', clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>', fix: '<path d="M14 6a4 4 0 0 0 5 5l-8 8a2 2 0 0 1-3-3z"/>' };
const STATE_CSS = { idle: '#64748b', thinking: '#facc15', working: '#22d3ee', talking: '#4ade80', meeting: '#a78bfa', blocked: '#ef4444', done: '#4ade80' };

let speed = 1, mode = 'live', tab = 'inspector', selected = null, replayTok = null;
let lastSeq = { run: null, seq: 0 };
let agents, company, q, gen = 0;
const inMeeting = new Set();

await document.fonts.load('600 11px "Roboto Flex"').catch(() => {}); // canvas text needs the font before it's drawn
// Office characters are the source of truth for state; the panel mirrors them.
const officeState = {}; let officeReady = false; // onState fires during scene build, before render() exists
const office = await createOffice('stage', cfg.roster, { onSelect: select, onRoom: openMeeting, onState: (id, st) => { officeState[id] = st; if (officeReady) render(); }, peek });
officeReady = true;
const stateOf = id => officeState[id] || 'idle';
// Monitor hover text in the 3D office: what this agent is on right now.
function peek(id) {
  const a = agents?.[id], p = R[id]; if (!a || !p) return '';
  const o = a.outputs.at(-1)?.output, last = o && (o.summary || o.say);
  return [`${p.name} · ${stateOf(id)}`, a.task && `Task: ${a.task}`, last && `Last: ${last}`].filter(Boolean).join('\n').slice(0, 400);
}

function reset() {
  gen++; q = {}; inMeeting.clear(); for (const k in pending) delete pending[k];
  agents = Object.fromEntries(Object.keys(R).map(id => [id, { state: 'idle', task: '', outputs: [], events: [] }]));
  company = { idea: '', stage: 'Idle', proposal: null, decisions: [], transcript: [], files: {}, url: null, report: null, passed: null, evidence: null, runId: null, bugs: 0, fixes: 0, started: null, ended: null };
  office.ids.forEach(id => office.teleportHome(id));
  office.confScreen(false);
  $('#feed').innerHTML = '';
  setStage('Idle'); render();
}

// ---------- per-character animation queues ----------
// Catch-up: queues fall behind live events (one cross-map walk is ~10s), so the more work is queued,
// the faster everything plays. ponytail: one global factor; per-character pacing if one slow queue drags the rest.
const pending = {};
const boost = () => Math.min(5, 1 + Math.max(0, ...Object.values(pending)) / 2);
const sp = () => speed * boost();
const wait = ms => new Promise(r => setTimeout(r, ms / sp()));
function act(id, fn) {
  const my = gen;
  pending[id] = (pending[id] || 0) + 1;
  q[id] = (q[id] || Promise.resolve())
    .then(() => { if (my !== gen) return null; office.focus(id); return fn(); }) // camera follows what is playing now
    .catch(e => console.error(e))
    .finally(() => { if (my === gen) pending[id]--; });
}

function handle(ev) {
  record(ev);
  if (ev.catchup) return; // reconnect sync: rebuild panels only, no animation
  const A = ev.actor, Tg = ev.target;
  switch (ev.type) {
    case 'run.started':
      office.bubble('founder', ev.summary, 'info', 7000 / speed);
      act('maya', async () => { await office.toFounder('maya', sp()); office.state('maya', 'talking'); office.bubble('maya', 'Got it — on it!', 'ok', 2000 / speed); await wait(1400); await office.home('maya', sp()); office.state('maya', 'idle'); });
      break;
    case 'agent.thinking':
      act(A, async () => { if (!inMeeting.has(A)) await office.home(A, sp()); office.state(A, 'thinking'); });
      break;
    case 'agent.output':
      act(A, async () => {
        office.state(A, inMeeting.has(A) ? 'meeting' : 'working'); office.glow(A);
        office.bubble(A, ev.summary, 'say', 3200 / speed); await wait(1300);
        if (office.getState(A) === 'working') office.state(A, 'idle');
      });
      break;
    case 'handoff':
      act(A, async () => {
        office.link?.(A, Tg); // 3D only: an arc desk to desk
        await office.visit(A, Tg, sp()); office.state(A, 'talking');
        office.bubble(A, ev.summary, 'say', 2600 / speed); office.bubble(Tg, '👍', 'ok', 1400 / speed);
        await wait(1500); await office.home(A, sp()); office.state(A, 'idle');
      });
      break;
    case 'meeting.started':
      office.confScreen(true);
      ev.payload.participants.forEach((p, i) => { inMeeting.add(p); act(p, async () => { await office.toConf(p, i, sp()); office.state(p, 'meeting'); }); });
      break;
    case 'meeting.turn':
      act(A, async () => { office.state(A, 'talking'); office.bubble(A, ev.summary, 'say', 5000 / speed); await wait(1800); office.state(A, 'meeting'); });
      break;
    case 'meeting.ended':
      office.confScreen(false);
      ev.payload.participants.forEach(p => act(p, async () => { inMeeting.delete(p); await office.home(p, sp()); office.state(p, 'idle'); }));
      break;
    case 'file.written':
      act(A, async () => { office.state(A, 'working'); office.glow(A); office.floatUp(A, `+ ${ev.summary.split('/').pop()}`); await wait(350); });
      break;
    case 'file.rejected':
      act(A, () => office.bubble(A, `⛔ ${ev.summary}`, 'bug', 3000 / speed));
      break;
    case 'deploy.started':
      act('om', () => { office.state('om', 'working'); office.bubble('om', '🚀 Deploying to Vercel…', 'info', 5000 / speed); });
      ['nikhil', 'leela'].forEach(id => act(id, () => office.state(id, 'working')));
      break;
    case 'deploy.done':
      act('om', () => { office.state('om', 'idle'); office.ring('om', 0x38bdf8); office.bubble('om', ev.payload?.local ? '✅ Local preview is up' : `✅ ${ev.summary}`, 'ok', 4500 / speed); });
      ['nikhil', 'leela'].forEach(id => act(id, () => office.state(id, 'idle')));
      break;
    case 'deploy.failed':
      act('om', () => { office.state('om', 'blocked'); office.bubble('om', '❌ Build failed — routing errors', 'bug', 4500 / speed); });
      break;
    case 'qa.started':
      QA.forEach(id => act(id, () => office.state(id, 'working')));
      act('aarav', () => office.bubble('aarav', '🧪 Running browser checks…', 'info', 4000 / speed));
      break;
    case 'qa.evidence':
      act('aarav', () => office.bubble('aarav', `🔎 ${ev.summary}`, 'info', 4000 / speed));
      break;
    case 'qa.bug':
      act(A, async () => {
        office.link?.(A, Tg, 0xef4444);
        await office.visit(A, Tg, sp()); office.state(A, 'talking'); office.alarm(Tg); office.emote?.(Tg, '😬'); office.bubble(A, `🐞 ${ev.summary}`, 'bug', 3200 / speed);
        banner(`Bug found, sent to ${R[Tg]?.name || 'the team'}`, 'bug'); // when the bug is delivered on screen, not when it arrives
        office.state(Tg, 'blocked'); await wait(1700); await office.home(A, sp()); office.state(A, 'idle');
      });
      break;
    case 'qa.pass':
      act('aarav', () => banner('All checks passed', 'ok'));
      QA.forEach(id => act(id, () => { office.state(id, 'idle'); office.ring(id); office.emote?.(id, '🙌'); office.bubble(id, '✅ Pass', 'ok', 3000 / speed); }));
      break;
    case 'fix.round':
      act('arjun', () => office.bubble('arjun', `🔧 ${ev.summary}`, 'info', 3500 / speed));
      break;
    case 'run.completed':
      // celebrate once Maya's earlier animations have caught up, not while she is still mid-handoff
      act('maya', () => { banner('Shipped', 'ok'); office.confetti(); office.bubble('founder', '🎉', 'ok', 4000 / speed); });
      office.ids.forEach((id, i) => act(id, async () => { await office.toCafe(id, i, sp()); office.state(id, 'done'); }));
      act('maya', () => office.bubble('maya', `🎉 ${ev.summary}`, 'ok', 9000 / speed));
      break;
    case 'run.failed': case 'run.stopped':
      office.confScreen(false);
      office.ids.forEach(id => act(id, async () => { inMeeting.delete(id); await office.home(id, sp()); office.state(id, 'idle'); }));
      act('maya', () => office.bubble('maya', ev.summary, 'bug', 8000 / speed));
      break;
  }
}

// ---------- state for panels ----------
function record(ev) {
  const a = agents[ev.actor];
  if (a) a.events.push(ev);
  if (ev.target && agents[ev.target]) agents[ev.target].events.push(ev);
  switch (ev.type) {
    case 'stage': setStage(ev.summary); break;
    case 'run.started': company.idea = ev.summary; company.runId = ev.run_id; company.started = ev.ts; break;
    case 'agent.thinking': a.task = ev.summary; break;
    case 'agent.output':
      a.outputs.push({ task: ev.payload.task, output: ev.payload.output, ts: ev.ts });
      if (ev.actor === 'maya' && ev.payload.output.product_name && !company.proposal) company.proposal = ev.payload.output;
      break;
    case 'meeting.ended': company.transcript = ev.payload.transcript; company.decisions = ev.payload.decisions; break;
    case 'file.written': company.files[ev.payload.path] = ev.actor; break;
    case 'qa.evidence': company.evidence = ev.payload; break;
    case 'qa.bug': company.bugs++; break;
    case 'fix.round': company.fixes = (company.fixes || 0) + 1; break;
    case 'run.reset': break;
    case 'deploy.done': company.url = ev.payload.url; break;
    case 'deploy.failed': company.url = null; break; // don't keep offering the previous build as "latest"
    case 'run.completed': case 'run.failed': case 'run.stopped':
      company.ended = ev.type; company.endTs = ev.ts; company.passed = !!ev.payload?.passed; company.report = ev.payload?.report || ev.summary;
      if (ev.payload?.url) company.url = ev.payload.url;
      if (mode === 'live') setRunning(false);
      loadRuns(); break;
  }
  company.lastTs = ev.ts; // replay clock: elapsed time is measured in the recording's time, not wall time
  feedRow(ev);
  render();
}

function feedRow(ev) {
  const icon = ICON[{ stage: 'stage', handoff: 'handoff', 'meeting.turn': 'talk', 'meeting.started': 'meet', 'meeting.ended': 'meet', 'file.written': 'file', 'file.rejected': 'fail', 'qa.bug': 'bug', 'qa.pass': 'ok', 'deploy.done': 'ship', 'deploy.started': 'ship', 'deploy.failed': 'fail', 'run.completed': 'ship', 'run.failed': 'fail', 'run.stopped': 'fail', 'agent.thinking': 'think', 'agent.output': 'ok', 'fix.round': 'fix' }[ev.type] || 'dot'];
  const cls = ev.type === 'stage' ? 'stage' : /bug|failed|rejected|stopped/.test(ev.type) ? 'bug' : /pass|completed|deploy.done/.test(ev.type) ? 'ok' : ev.type === 'agent.thinking' ? 'dim' : '';
  const row = el('div', `row ${cls}`);
  const ic = el('span', 'ic'); ic.innerHTML = SVG(icon); row.append(el('span', 't mono', new Date(ev.ts).toTimeString().slice(0, 8)), ic);
  const msg = el('span', 'msg');
  if (ev.actor && R[ev.actor] && ev.type !== 'stage') {
    const b = el('b', '', R[ev.actor].name); b.style.color = dc(ev.actor); msg.append(b);
    if (ev.target && R[ev.target]) { msg.append(' to '); const t = el('b', '', R[ev.target].name); t.style.color = dc(ev.target); msg.append(t); }
    msg.append(': ');
  }
  msg.append(String(ev.summary ?? '').slice(0, 220));
  row.append(msg);
  const feed = $('#feed');
  const stick = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 30;
  feed.append(row);
  while (feed.children.length > 400) feed.firstChild.remove();
  if (stick) feed.scrollTop = feed.scrollHeight;
}

// ---------- side panel ----------
let renderPending = false;
const openState = {};
function render() { if (!renderPending) { renderPending = true; requestAnimationFrame(() => { renderPending = false; draw(); }); } }
function draw() {
  const side = $('#side'); const keep = side.scrollTop;
  // remember which outputs the user expanded/collapsed: the panel is rebuilt on every event
  side.querySelectorAll('details[data-k]').forEach(d => (openState[d.dataset.k] = d.open));
  side.innerHTML = '';
  if (tab === 'inspector') drawInspector(side); else if (tab === 'company') drawCompany(side); else drawProduct(side);
  side.scrollTop = keep;
}
const card = (parent, title) => { const c = el('div', 'card'); if (title) c.append(el('h3', '', title)); parent.append(c); return c; };
const list = (parent, items) => { const u = el('ul', 'clean'); (items || []).forEach(i => u.append(el('li', '', typeof i === 'string' ? i : JSON.stringify(i)))); parent.append(u); };
function avatar(id) { const a = el('div', 'avatar', R[id].name[0]); a.style.background = `var(--${deptOf(id)}-c)`; a.style.color = dc(id); return a; }

function drawInspector(side) {
  if (!selected) {
    const c = card(side, 'The team');
    for (const [key, label, rooms] of DEPTS) {
      const ids = Object.keys(R).filter(id => rooms.includes(R[id].room));
      const g = el('div', 'dept'); g.style.setProperty('--d', `var(--${key})`); g.style.setProperty('--dc', `var(--${key}-c)`);
      const h = el('h4', '', label); h.append(el('span', '', String(ids.length))); g.append(h);
      const team = el('div', 'team');
      ids.forEach(id => {
        const b = el('button'); b.title = `${R[id].name}, ${R[id].role}`;
        const st = stateOf(id), dot = el('span', 'state'); dot.style.background = st === 'idle' ? 'transparent' : (STATE_CSS[st] || '#938f99'); dot.title = st;
        b.append(el('span', 'ini', R[id].name[0]), el('span', 'nm', R[id].name), el('span', 'rl', R[id].role.replace(/^QA · |^DevOps · /, '')), dot);
        b.onclick = () => select(id); team.append(b);
      });
      g.append(team); c.append(g);
    }
    return;
  }
  const a = agents[selected], p = R[selected];
  const head = card(side);
  const back = el('button', 'btn', '← The team'); back.style.marginBottom = '12px'; back.onclick = () => select(selected); head.append(back);
  const who = el('div', 'who'); const info = el('div'); info.append(el('div', 'name', p.name), el('div', 'role', p.role));
  who.append(avatar(selected), info); head.append(who);
  const kv = el('div', 'kv');
  [['State', stateOf(selected)], ['Model', p.tier], ['Current task', a.task || '—'], ['Deliverables', String(a.outputs.length)]].forEach(([k, v]) => kv.append(el('span', '', k), el('span', '', v)));
  head.append(kv);
  if (p.brief) head.append(el('p', 'muted', p.brief));
  const outs = card(side, 'Outputs, newest first');
  if (!a.outputs.length) outs.append(el('div', 'muted', 'Nothing yet.'));
  [...a.outputs].reverse().forEach((o, i) => {
    const d = el('details'); d.dataset.k = `${selected}:${o.ts}`; d.open = openState[d.dataset.k] ?? i === 0;
    d.append(el('summary', '', o.output.summary || o.task));
    d.append(el('div', 'muted', o.task));
    d.append(el('pre', 'mono', JSON.stringify(o.output, null, 2)));
    outs.append(d);
  });
  const hist = card(side, 'Activity');
  const evs = a.events.filter(e => e.type !== 'agent.thinking').slice(-14).reverse();
  if (!evs.length) hist.append(el('div', 'muted', 'No activity yet.'));
  list(hist, evs.map(e => `${e.type}${e.target ? ` → ${R[e.target]?.name || e.target}` : ''}: ${String(e.summary).slice(0, 120)}`));
}

function drawCompany(side) {
  const c = card(side, 'Founder idea'); c.append(el('div', '', company.idea || 'No run yet. Describe an idea in the top bar and press Run company.'));
  if (company.proposal) {
    const p = card(side, 'Proposal by Maya');
    p.append(el('div', 'name', company.proposal.product_name), el('div', 'muted', company.proposal.one_liner));
    list(p, company.proposal.v1_features);
  }
  if (company.decisions?.length) { const d = card(side, 'Kickoff decisions'); list(d, company.decisions); }
  if (company.transcript?.length) { const b = el('button', 'btn', 'Open meeting transcript'); b.onclick = openMeeting; card(side).append(b); } // keyboard path to the transcript
  const files = Object.entries(company.files);
  if (files.length) { const f = card(side, `Files (${files.length})`); list(f, files.map(([path, who]) => `${path}, by ${R[who]?.name || who}`)); }
  const verdicts = QA.map(id => [id, agents[id].outputs.filter(o => 'pass' in o.output).at(-1)]).filter(([, o]) => o);
  if (verdicts.length) {
    const v = card(side, `QA verdicts, ${company.bugs} bug${company.bugs === 1 ? '' : 's'} filed`);
    list(v, verdicts.map(([id, o]) => `${R[id].name}, ${o.output.pass ? 'pass' : 'fail'}: ${o.output.summary}`));
  }
}

function drawProduct(side) {
  if (company.url) {
    const c = card(side, company.ended === 'run.completed' ? 'Live product' : 'Latest build');
    const a = el('a', 'bigurl', company.url); a.href = company.url; a.target = '_blank'; a.rel = 'noopener'; c.append(a);
  }
  if (company.evidence && company.runId) {
    const s = card(side, 'QA evidence from the browser check');
    const shots = el('div', 'shots');
    ['desktop', 'mobile'].forEach(k => { const i = el('img'); i.alt = `${k} screenshot`; i.src = `/runs/${company.runId}/${k}.png?v=${company.bugs}`; shots.append(i); });
    s.append(shots);
    const e = company.evidence;
    list(s, [`HTTP ${e.status}`, `${e.consoleErrors.length} console errors, ${e.pageErrors.length} page errors`, `${e.a11y.length} accessibility findings`, `Mobile overflow: ${e.mobileOverflowPx}px`]);
  }
  if (company.report) { const r = card(side, 'Final report by Maya'); r.append(el('pre', '', company.report)); }
  if (!company.url && !company.report) card(side).append(el('div', 'muted', 'The product appears here once DevOps deploys it.'));
}

function select(id) { selected = id === selected ? null : id; office.select(selected); setTab('inspector'); }
function setTab(t) { tab = t; document.querySelectorAll('.tabs button').forEach(b => { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', b.dataset.tab === t); }); render(); }
document.querySelectorAll('.tabs button').forEach(b => (b.onclick = () => setTab(b.dataset.tab)));

function openMeeting() {
  const body = $('#meetingBody'); body.innerHTML = '';
  body.append(el('h2', '', 'Kickoff meeting transcript'));
  if (!company.transcript?.length) body.append(el('p', 'muted', 'No meeting has happened in this run yet.'));
  company.transcript?.forEach(t => { const d = el('div', 'turn'); d.append(el('b', '', t.who), el('div', '', t.say)); body.append(d); });
  if (company.decisions?.length) { body.append(el('h3', '', 'Decisions')); list(body, company.decisions); }
  $('#meeting').showModal();
}

// ---------- header ----------
function setStage(s) { if (company) company.stage = s; const p = $('#stagePill'); p.textContent = 'Stage: '; p.append(el('b', '', s)); hud(); }

// ---------- game HUD: stage timeline + counters + banners ----------
const STEPS = ['Brief', 'Kickoff', 'Plan', 'Build', 'Integrate', 'Ship & QA', 'Report'];
const stepOf = s => ({ 'Founder brief': 0, 'Kickoff meeting': 1, Planning: 2, Build: 3, Integration: 4, Report: 6 }[s] ?? (/Deploy|Fix/.test(s) ? 5 : -1));
function hud() {
  const h = $('#hud'); if (!h || !company) return;
  const cur = company.ended === 'run.completed' ? STEPS.length : stepOf(company.stage);
  h.querySelector('.steps').innerHTML = STEPS.map((n, i) => `<li class="${i < cur ? 'done' : i === cur ? 'now' : ''}"><i>${i < cur ? '✓' : i + 1}</i>${n}</li>`).join('');
  office.time?.(company.ended === 'run.completed' ? 1 : Math.max(0, cur) / STEPS.length); // 3D: morning at kickoff → dusk at ship
  h.querySelector('.bar b').style.width = `${Math.max(0, Math.min(1, cur / STEPS.length)) * 100}%`;
  h.querySelector('.bar b').className = company.ended && company.ended !== 'run.completed' ? 'bad' : '';
  const now = company.ended ? company.endTs : mode === 'replay' ? company.lastTs : Date.now();
  const sec = company.started ? Math.max(0, Math.round((now - company.started) / 1000)) : 0;
  h.querySelector('.stats').innerHTML = `<span class="f" title="Files written">${SVG(ICON.file)}${Object.keys(company.files).length}</span><span class="b" title="Bugs found">${SVG(ICON.bug)}${company.bugs}</span><span class="x" title="Fix rounds">${SVG(ICON.fix)}${company.fixes || 0}</span><span class="c" title="Elapsed">${SVG(ICON.clock)}${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</span>`;
}
setInterval(hud, 1000);
function banner(text, kind) {
  document.querySelectorAll('.banner').forEach(o => o.remove()); // newest replaces, never a stack
  const b = el('div', `banner ${kind}`, text); b.setAttribute('role', 'status'); $('#stage').append(b);
  setTimeout(() => b.remove(), 2600);
}
function setMode() {
  const m = $('#modePill');
  if (mode === 'replay') { m.className = 'pill info'; m.textContent = 'Replay of a recorded run'; }
  else if (cfg.mode === 'mock') { m.className = 'pill warn'; m.textContent = 'Mock AI, canned answers'; }
  else { m.className = 'pill ok'; m.textContent = 'Live AI'; }
  const d = $('#deployPill'); d.className = `pill ${cfg.deploy ? 'ok' : 'warn'}`; d.textContent = cfg.deploy ? 'Deploys to Vercel' : 'Local preview only';
  m.title = `${m.textContent} · ${d.textContent}`; // deploy pill is hidden on narrow headers
}
// Stop also ends a replay. Replay needs a selected run and nothing live.
function setRunning(on) {
  cfg.running = on;
  $('#runBtn').disabled = on;
  $('#stopBtn').disabled = !on && !replayTok;
  $('#replayBtn').disabled = on || !$('#runsSel').value;
}
setInterval(() => ($('#clock').textContent = new Date().toTimeString().slice(0, 8)), 1000);

$('#runBtn').onclick = async () => {
  const input = $('#idea'), idea = input.value.trim();
  if (idea.length < 5) { input.setCustomValidity('Describe the idea in at least 5 characters.'); input.reportValidity(); return; }
  $('#runBtn').disabled = true; // no double POST while the request is in flight
  const r = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idea }) }).catch(() => null);
  if (!r?.ok) {
    $('#runBtn').disabled = false;
    input.setCustomValidity((await r?.json().catch(() => null))?.error || 'Could not reach the server.'); input.reportValidity();
    return;
  }
  replayTok = null; mode = 'live'; setMode(); // only leave a replay once the live run really started
  setRunning(true);
};
$('#idea').addEventListener('input', e => e.target.setCustomValidity(''));
$('#idea').addEventListener('keydown', e => e.key === 'Enter' && $('#runBtn').click());
$('#stopBtn').onclick = () => {
  if (mode === 'replay' && replayTok) { replayTok = null; setRunning(cfg.running); return; }
  $('#stopBtn').disabled = true; // feedback now; run.stopped re-syncs the buttons
  fetch('/api/stop', { method: 'POST' });
};
$('#speedSel').onchange = e => (speed = +e.target.value);

async function loadRuns() {
  const runs = await (await fetch('/api/runs')).json();
  const sel = $('#runsSel'), keep = sel.value; sel.length = 1;
  runs.forEach(r => { const o = el('option', '', `${new Date(r.mtime).toLocaleTimeString()} · ${r.idea.slice(0, 40)}`); o.value = r.id; sel.append(o); });
  sel.value = keep; setRunning(cfg.running);
}
// refreshed at start-up and whenever a run ends, not on focus (that swapped options while the list was opening)
$('#runsSel').onchange = () => setRunning(cfg.running);
$('#replayBtn').onclick = async () => {
  const id = $('#runsSel').value; if (!id || cfg.running) return;
  const text = await (await fetch(`/runs/${id}.jsonl`)).text();
  const evs = text.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  mode = 'replay'; setMode(); reset();
  const tok = replayTok = {}; setRunning(cfg.running);
  let prev = evs[0]?.ts ?? 0;
  for (const ev of evs) {
    await new Promise(r => setTimeout(r, Math.min(Math.max(ev.ts - prev, 150), 2500) / speed));
    if (tok !== replayTok) return;
    prev = ev.ts;
    handle(ev);
  }
  if (tok === replayTok) { replayTok = null; setRunning(cfg.running); }
};

// ---------- live stream ----------
reset(); setMode(); setRunning(!!cfg.running); loadRuns();
const es = new EventSource('/events');
es.onmessage = m => {
  const ev = JSON.parse(m.data);
  if (ev.type === 'run.reset') { replayTok = null; mode = 'live'; setMode(); lastSeq = { run: ev.run_id, seq: 0 }; reset(); setRunning(true); return; }
  if (mode === 'replay') return;
  if (lastSeq.run !== ev.run_id) lastSeq = { run: ev.run_id, seq: 0 };
  if (ev.seq <= lastSeq.seq) return; // dedupe after reconnect
  lastSeq.seq = ev.seq;
  handle(ev);
};

// ---------- view: hide panels / full screen (remembered) ----------
const view = JSON.parse(localStorage.getItem('nexus.view') || '{"side":true,"feed":true}');
function applyView() {
  document.body.classList.toggle('no-side', !view.side);
  document.body.classList.toggle('no-feed', !view.feed);
  $('#vSide').setAttribute('aria-pressed', view.side);
  $('#vFeed').setAttribute('aria-pressed', view.feed);
  localStorage.setItem('nexus.view', JSON.stringify(view));
}
function setImmersive(on) {
  document.body.classList.toggle('immersive', on);
  $('#vFull').setAttribute('aria-pressed', on);
  $('#vFull span').textContent = on ? 'Exit full screen' : 'Full screen';
}
// Phaser re-fits on window resize; fire one on every stage size change so it tracks the grid animation frame by frame.
new ResizeObserver(() => dispatchEvent(new Event('resize'))).observe($('#stage'));
const toggle = k => { view[k] = !view[k]; applyView(); };
function toggleFull() {
  const fallback = () => setImmersive(!document.body.classList.contains('immersive')); // no Fullscreen API (iPhone) or refused
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(fallback);
  else fallback();
}
document.addEventListener('fullscreenchange', () => { setImmersive(!!document.fullscreenElement); setTimeout(() => dispatchEvent(new Event('resize')), 50); });
$('#vSide').onclick = () => toggle('side');
$('#vFeed').onclick = () => toggle('feed');
$('#vFull').onclick = toggleFull;
addEventListener('keydown', e => {
  if (e.target.closest('input, textarea, select, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'p') toggle('side'); else if (k === 'l') toggle('feed'); else if (k === 'f') toggleFull();
  else if (k === 'escape' && document.body.classList.contains('immersive') && !document.fullscreenElement) setImmersive(false);
});
applyView();
