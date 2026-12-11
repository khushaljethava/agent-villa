// The company pipeline. Agents only return JSON; this file performs every real action and emits events.
import { mkdir, writeFile } from 'node:fs/promises';
import { normalize, isAbsolute, resolve, sep, dirname, basename } from 'node:path';
import { randomBytes } from 'node:crypto';
import { byId, DEVS, QA } from './roster.mjs';
import { callModel } from './llm.mjs';
import { deploy, inspect } from './ship.mjs';

const STACKS = ['static', 'nextjs', 'fastapi'];
const MAX_FIX_ROUNDS = 3;

// Trust boundary: agent-supplied paths must stay inside the workspace and the agent's scope.
export function safePath(root, p, scopes) {
  if (typeof p !== 'string' || !p.trim() || isAbsolute(p) || p.includes('\0')) return null;
  const rel = normalize(p.trim()).replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('.vercel') || rel.startsWith('.git')) return null;
  if (scopes && !scopes.some(s => {
    s = normalize(s).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/$/, '');
    return rel === s || rel.startsWith(s + '/');
  })) return null;
  const full = resolve(root, rel);
  return full.startsWith(resolve(root) + sep) ? { rel, full } : null;
}

export async function runCompany({ idea, emit, signal, deployOn, localBase, runDir }) {
  const files = new Map(); // rel -> { owner, content }
  const ctx = { idea };
  let dir;

  const ask = async (id, task, schema, input, mock) => {
    if (signal.aborted) throw new Error('stopped');
    const a = byId[id];
    emit({ type: 'agent.thinking', actor: id, summary: task.split('.')[0] });
    const system = `You are ${a.name}, ${a.role} at NEXUS Technologies, an autonomous AI software company that builds web products for its Founder. ${a.brief}
Reply with ONLY one JSON object (no prose, no code fences). Always include "summary": one short first-person sentence (max 14 words) saying what you did.`;
    const prompt = `TASK: ${task}\n\nREPLY JSON SCHEMA: ${schema}\n\nCONTEXT:\n${JSON.stringify(input, null, 1)}`;
    const out = await callModel({ tier: a.tier, system, prompt, mock, signal });
    emit({ type: 'agent.output', actor: id, summary: out.summary || task, payload: { task, output: out } });
    return out;
  };
  const say = (type, actor, target, summary, payload) => emit({ type, actor, target, summary, payload });
  const stage = s => emit({ type: 'stage', summary: s });

  const write = async (owner, list, scopes) => {
    for (const f of Array.isArray(list) ? list : []) {
      const sp = safePath(dir, f?.path, scopes);
      if (!sp || typeof f.content !== 'string') {
        say('file.rejected', owner, null, `Rejected ${f?.path} (outside scope)`);
        continue;
      }
      await mkdir(dirname(sp.full), { recursive: true });
      await writeFile(sp.full, f.content);
      files.set(sp.rel, { owner, content: f.content });
      say('file.written', owner, null, sp.rel, { path: sp.rel, bytes: f.content.length });
    }
  };
  const snapshot = (only) => [...files].filter(([, f]) => !only || f.owner === only)
    .map(([path, f]) => ({ path, owner: f.owner, content: f.content.slice(0, 14000) }));

  try {
    // 1. Founder brief → proposal
    stage('Founder brief');
    say('run.started', 'maya', null, idea);
    const proposal = ctx.proposal = await ask('maya',
      'Turn the Founder idea into a proposal for a small web app the company can build and ship today.',
      '{"summary":str,"product_name":str,"one_liner":str,"target_users":str,"v1_features":[str]}',
      { founder_idea: idea }, mockProposal(idea));
    const slug = String(proposal.product_name || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'product';
    dir = resolve('workspaces', `nexus-${slug}-${randomBytes(2).toString('hex')}`);
    await mkdir(dir, { recursive: true });
    say('workspace', 'maya', null, basename(dir), { dir: basename(dir) });
    say('handoff', 'maya', 'priya', `Kickoff for ${proposal.product_name} in 1 minute`);
    say('handoff', 'maya', 'arjun', `Need your architecture call on ${proposal.product_name}`);

    // 2. Kickoff meeting — one real turn each, then decisions
    stage('Kickoff meeting');
    const people = ['maya', 'priya', 'arjun', 'aditi', 'rohan', 'zoya'];
    say('meeting.started', 'maya', null, `Kickoff: ${proposal.product_name}`, { participants: people });
    const transcript = [];
    for (const p of people) {
      const out = await ask(p, 'Kickoff meeting: give your view from your role in 2-3 sentences, reacting to what was already said.',
        '{"summary":str,"say":str}', { proposal, transcript }, mockTurn(p));
      transcript.push({ who: `${byId[p].name} (${byId[p].role})`, say: out.say });
      say('meeting.turn', p, null, out.say);
    }
    const dec = await ask('maya', 'Close the kickoff meeting: extract the concrete decisions.',
      '{"summary":str,"decisions":[str]}', { proposal, transcript }, { summary: 'I closed kickoff with 3 decisions.', decisions: ['Ship a single-page v1 today', 'Static stack, no backend', 'Copy and pricing go into the product'] });
    ctx.decisions = dec.decisions;
    say('meeting.ended', 'maya', null, 'Kickoff closed', { participants: people, transcript, decisions: dec.decisions });

    // 3. Planning in parallel
    stage('Planning');
    const base = { proposal, decisions: ctx.decisions };
    const [scope, stories, ui, arch, copy, pricing, plan] = await Promise.all([
      ask('aditi', 'Define the v1 scope.', '{"summary":str,"in_scope":[str],"out_of_scope":[str]}', base,
        { summary: 'I locked v1 scope.', in_scope: ['Landing hero', 'Feature list', 'Pricing'], out_of_scope: ['Accounts'] }),
      ask('rohan', 'Write user stories and testable acceptance criteria (max 6 each).', '{"summary":str,"stories":[str],"acceptance_criteria":[str]}', base,
        { summary: 'I wrote 3 stories and 3 acceptance criteria.', stories: ['As a visitor I see what it does'], acceptance_criteria: ['Headline visible', 'Features listed', 'CTA button responds when clicked'] }),
      ask('zoya', 'Write the UI spec.', '{"summary":str,"layout":str,"palette":{"bg":str,"fg":str,"accent":str},"typography":str,"components":[str]}', base,
        { summary: 'I specced a dark single-page layout.', layout: 'hero, features grid, pricing', palette: { bg: '#0b1020', fg: '#e5e7eb', accent: '#7c3aed' }, typography: 'system-ui', components: ['hero', 'card', 'button'] }),
      ask('arjun', `Choose the stack and split the work into file scopes for the 4 developers (dev, isha, sameer, neel).
Rules: stack must be one of ${STACKS.join(', ')}; it must deploy on Vercel with zero config; no database, no API keys, data in memory or localStorage;
static = plain HTML/CSS/JS at the root with index.html; nextjs = Next.js app router with package.json; fastapi = api/index.py FastAPI app + requirements.txt + static public/ files.
Every file belongs to exactly one developer. Keep it small: 4-10 files total. Leave a developer's scope empty only if truly unneeded.`,
        '{"summary":str,"stack":str,"architecture":str,"files":[{"path":str,"purpose":str}],"scopes":{"dev":[str],"isha":[str],"sameer":[str],"neel":[str]}}', base,
        { summary: 'I chose a static stack split into 4 files.', stack: 'static', architecture: 'index.html loads styles.css, data.js then app.js; app.js renders window.DATA.',
          files: [{ path: 'index.html', purpose: 'markup' }, { path: 'styles.css', purpose: 'styles' }, { path: 'app.js', purpose: 'render + interactions' }, { path: 'data.js', purpose: 'window.DATA content' }],
          scopes: { dev: ['index.html'], isha: ['styles.css'], sameer: ['app.js'], neel: ['data.js'] } }),
      ask('kunal', 'Write product copy and SEO meta the developers will put into the product.', '{"summary":str,"headline":str,"subheadline":str,"sections":[{"title":str,"body":str}],"cta":str,"meta_title":str,"meta_description":str}', base,
        { summary: 'I wrote the headline, sections and meta.', headline: proposal.product_name, subheadline: proposal.one_liner, sections: [{ title: 'Fast', body: 'Works in seconds.' }], cta: 'Get started', meta_title: proposal.product_name, meta_description: proposal.one_liner }),
      ask('vikram', 'Write a pitch and 3 pricing plans for the pricing section.', '{"summary":str,"pitch":str,"plans":[{"name":str,"price":str,"features":[str]}]}', base,
        { summary: 'I priced 3 plans.', pitch: 'Simple pricing.', plans: [{ name: 'Free', price: '$0', features: ['Basics'] }, { name: 'Pro', price: '$9/mo', features: ['Everything'] }] }),
      ask('priya', 'Write the execution plan (who does what, in order).', '{"summary":str,"plan":[str]}', base,
        { summary: 'I sequenced build, QA and deploy.', plan: ['Build', 'Integrate', 'QA', 'Deploy'] }),
    ]);
    const stack = STACKS.includes(arch.stack) ? arch.stack : 'static';
    const scopes = Object.fromEntries(DEVS.map(d => [d, Array.isArray(arch.scopes?.[d]) ? arch.scopes[d].filter(s => typeof s === 'string') : []]));
    Object.assign(ctx, { stack, scopes, stories, ui, copy, pricing });
    say('handoff', 'priya', 'maya', 'Execution plan is ready');
    for (const d of DEVS) if (scopes[d].length) say('handoff', 'arjun', d, `You own ${scopes[d].join(', ')}`);
    say('handoff', 'rohan', 'aarav', 'Acceptance criteria for QA');
    // Hand copy/pricing to devs who actually own files (an empty scope means nobody to hand to).
    say('handoff', 'kunal', DEVS.find(d => scopes[d].length) || 'arjun', 'Copy + meta for the page');
    say('handoff', 'vikram', DEVS.findLast(d => scopes[d].length) || 'arjun', 'Pricing plans to render');

    // 4. Build in parallel (devs) + growth
    stage('Build');
    const brief = { proposal, decisions: ctx.decisions, stack, architecture: arch.architecture, files_plan: arch.files, scopes, acceptance_criteria: stories.acceptance_criteria, ui_spec: ui, copy, pricing };
    const mock = mockSite(proposal, copy, pricing);
    await Promise.all([
      ...DEVS.filter(d => scopes[d].length).map(async d => {
        const out = await ask(d, `Write the complete content of every file in your scope (${scopes[d].join(', ')}). Your files must work with your teammates' files exactly as the architecture says. Use the given copy, pricing and UI spec. Production quality, no placeholders, no TODOs.`,
          '{"summary":str,"files":[{"path":str,"content":str}]}', { ...brief, your_scope: scopes[d] },
          { summary: `I wrote ${scopes[d].join(', ')}.`, files: scopes[d].map(p => ({ path: p, content: mock[p] ?? '' })) });
        await write(d, out.files, scopes[d]);
      }),
      ask('sara', 'Write the launch plan (max 5 steps).', '{"summary":str,"steps":[str]}', base,
        { summary: 'I planned a 5-step launch.', steps: ['Post on Product Hunt'] }),
    ]);

    // 5. Integration + deploy config
    stage('Integration');
    for (const d of DEVS) if (scopes[d].length) say('handoff', d, 'arjun', 'My files are in');
    const integ = await ask('arjun', 'Integrate: check all files for broken references, mismatched ids/names/imports, and missing files. Return ONLY files you must add or change, with complete content. Return an empty list if everything fits.',
      '{"summary":str,"files":[{"path":str,"content":str}]}', { stack, architecture: arch.architecture, files: snapshot() },
      { summary: 'I checked integration; everything fits.', files: [] });
    await write('arjun', integ.files, null);
    const cfg = await ask('nikhil', `Return deployment config files ONLY if this ${stack} project needs them to deploy on Vercel with zero manual steps (e.g. requirements.txt, package.json, vercel.json). Return an empty list if none are needed.`,
      '{"summary":str,"files":[{"path":str,"content":str}]}', { stack, files: [...files.keys()], package_json: files.get('package.json')?.content },
      { summary: 'Static site needs no config.', files: [] });
    await write('nikhil', cfg.files, null);

    // 6. Ship loop: deploy → evidence → QA → fix
    let url, ev, passed = false, verdicts = [];
    for (let round = 0; round <= MAX_FIX_ROUNDS; round++) {
      stage(round ? `Fix round ${round}` : 'Deploy & QA');
      let bugs = [];
      if (deployOn) {
        say('deploy.started', 'om', null, 'Deploying to Vercel');
        const d = await deploy(dir, signal);
        if (d.ok) { url = d.url; say('deploy.done', 'om', null, url, { url }); }
        else {
          say('deploy.failed', 'om', null, 'Deploy failed', { log: d.log });
          const triage = await ask('om', 'The Vercel deploy failed. Read the log and assign each error to the developer who owns the file.',
            '{"summary":str,"bugs":[{"owner":"dev|isha|sameer|neel","title":str,"detail":str}]}', { log: d.log, owners: Object.fromEntries([...files].map(([p, f]) => [p, f.owner])) },
            { summary: 'Routed the build error.', bugs: [] });
          bugs = (triage.bugs || []).map(b => ({ ...b, by: 'om', severity: 'high' }));
          // Triage found no owner: hand the log to the CTO (unscoped) instead of redeploying unchanged code.
          if (!bugs.length) bugs = [{ owner: 'arjun', title: 'Deploy failed', detail: String(d.log).slice(-2000), by: 'om', severity: 'high' }];
          url = null;
        }
      } else {
        url = `${localBase}/ws/${basename(dir)}/index.html`;
        say('deploy.done', 'om', null, 'Local preview (deploy off)', { url, local: true });
      }

      if (url) {
        say('qa.started', 'aarav', null, `Testing ${url}`);
        ev = await inspect(url, runDir, signal);
        if (signal.aborted) throw new Error('stopped');
        say('qa.evidence', 'aarav', null, `${ev.consoleErrors.length + ev.pageErrors.length} errors, ${ev.a11y.length} a11y findings, mobile overflow ${ev.mobileOverflowPx}px`, { ...ev, text: undefined });
        const qaSchema = '{"summary":str,"pass":bool,"bugs":[{"owner":"dev|isha|sameer|neel","title":str,"detail":str,"severity":"high|low"}]}';
        const rule = 'Only mark severity "high" for problems that break the product or clearly fail your area. Assign each bug to the developer who owns the file (see owners).';
        const owners = Object.fromEntries([...files].map(([p, f]) => [p, f.owner]));
        const evBase = { status: ev.status, consoleErrors: ev.consoleErrors, pageErrors: ev.pageErrors, failedRequests: ev.failedRequests, owners };
        const mockBug = round === 0 && !deployOn ? [{ owner: 'sameer', title: 'CTA button does nothing', detail: 'Clicking the CTA shows no feedback.', severity: 'high' }] : [];
        verdicts = await Promise.all([
          ask('aarav', `Verify every acceptance criterion against the evidence. ${rule}`, qaSchema, { ...evBase, acceptance_criteria: stories.acceptance_criteria, page_text: ev.text, buttons: ev.buttons, title: ev.title },
            { summary: mockBug.length ? 'CTA fails an acceptance criterion.' : 'All acceptance criteria pass.', pass: !mockBug.length, bugs: mockBug }),
          ask('riya', `Review accessibility findings. ${rule}`, qaSchema, { ...evBase, a11y: ev.a11y },
            { summary: 'Accessibility looks fine.', pass: true, bugs: [] }),
          ask('kiran', `Review mobile layout and visual quality. ${rule}`, qaSchema, { ...evBase, mobileOverflowPx: ev.mobileOverflowPx, title: ev.title, meta: ev.meta, ui_spec: ui },
            { summary: 'Mobile layout fits the screen.', pass: true, bugs: [] }),
          ask('farah', `Review the code for bugs, broken references and security problems. ${rule}`, qaSchema, { ...evBase, files: snapshot() },
            { summary: 'No security issues found.', pass: true, bugs: [] }),
        ]);
        // A verdict of pass:false blocks shipping even if the agent only filed low-severity bugs (or none).
        verdicts.forEach((v, i) => {
          const failed = v.pass === false;
          const own = (v.bugs || []).filter(b => failed || b.severity === 'high');
          if (failed && !own.length) own.push({ owner: 'arjun', title: v.summary || 'QA check failed', detail: v.summary || '' });
          own.forEach(b => bugs.push({ ...b, severity: 'high', by: QA[i] }));
        });
      }

      for (const b of bugs) say('qa.bug', b.by, DEVS.includes(b.owner) ? b.owner : 'arjun', b.title, b);
      if (!bugs.length && url) { passed = true; say('qa.pass', 'aarav', null, 'All QA checks passed'); break; }
      if (round === MAX_FIX_ROUNDS) break;

      // Fix: route bugs to their owners (unknown owner → CTO)
      say('fix.round', 'arjun', null, `Fix round ${round + 1}: ${bugs.length} bug(s)`);
      const byOwner = Object.groupBy(bugs, b => (DEVS.includes(b.owner) ? b.owner : 'arjun'));
      await Promise.all(Object.entries(byOwner).map(async ([owner, list]) => {
        const sc = owner === 'arjun' ? null : scopes[owner];
        const out = await ask(owner, 'Fix these bugs. Return the complete new content of every file you change (only files in your scope).',
          '{"summary":str,"files":[{"path":str,"content":str}]}', { bugs: list, stack, your_scope: sc, your_files: owner === 'arjun' ? snapshot() : snapshot(owner) },
          { summary: 'I wired up the CTA button.', files: owner === 'sameer' ? [{ path: 'app.js', content: mock['app.js'].replace('/*CTA*/', mockCta) }] : [] });
        await write(owner, out.files, sc);
        say('handoff', owner, 'arjun', 'Fix pushed');
      }));
    }

    // 7. Verify + report
    stage('Report');
    const health = await ask('leela', 'Give a health verdict for the final product URL from the latest evidence.',
      '{"summary":str,"healthy":bool,"notes":str}', { url, deployed: deployOn, status: ev?.status, consoleErrors: ev?.consoleErrors, pageErrors: ev?.pageErrors },
      { summary: deployOn ? 'Live URL is healthy.' : 'Local preview healthy; deploy is off.', healthy: !!passed, notes: '' });
    say('handoff', 'leela', 'priya', health.healthy ? 'Product is healthy' : 'Product has problems');
    await ask('priya', 'Write a 2-sentence operational status.', '{"summary":str,"status":str}', { passed, url, verdicts: verdicts.map(v => v.summary) },
      { summary: 'Delivery complete.', status: 'Shipped on schedule.' });
    say('handoff', 'priya', 'maya', 'Status report');
    const fin = await ask('maya', 'Write the final report to the Founder: what was built, the URL, quality status, and honest open issues.',
      '{"summary":str,"report":str}', { proposal, url, passed, health, verdicts, files: [...files.keys()] },
      { summary: 'Report ready for the Founder.', report: `MOCK RUN — ${proposal.product_name} built and checked.` });
    say(passed ? 'run.completed' : 'run.failed', 'maya', null, passed ? `Shipped: ${url}` : 'Run ended with open issues',
      { url, passed, report: fin.report, workspace: basename(dir) });
  } catch (e) {
    if (signal.aborted) say('run.stopped', 'maya', null, 'Founder stopped the run');
    else say('run.failed', 'maya', null, `Run failed: ${e.message}`, { error: String(e.stack || e) });
  }
}

// ---------- MOCK MODE CONTENT (only used when LLM_MODE=mock; labelled MOCK in the UI) ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function mockProposal(idea) {
  const name = idea.split(/\s+/).slice(0, 3).join(' ').replace(/[^\w ]/g, '') || 'Product';
  return { summary: 'I turned the idea into a one-page product proposal.', product_name: `Mock ${name}`, one_liner: idea.slice(0, 120), target_users: 'small teams', v1_features: ['Hero', 'Features', 'Pricing'] };
}
function mockTurn(p) {
  const lines = { maya: 'Let us ship a focused v1 today.', priya: 'I will keep the stages tight.', arjun: 'Static stack, four files, zero config.', aditi: 'Scope: hero, features, pricing.', rohan: 'I will write criteria QA can test.', zoya: 'Dark, clean, one accent colour.' };
  return { summary: 'I shared my view.', say: `[MOCK] ${lines[p]}` };
}
const mockCta = `document.getElementById('cta').addEventListener('click', e => { e.target.textContent = 'Thanks — you are in!'; });`;
function mockSite(p, copy, pricing) {
  return {
    'index.html': `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(copy.meta_title || p.product_name)}</title><meta name="description" content="${esc(copy.meta_description || '')}"><link rel="stylesheet" href="styles.css"></head>
<body><header><h1 id="headline"></h1><p id="sub"></p><button id="cta"></button></header><main><section id="features"></section><section id="pricing"></section></main>
<footer>Built autonomously by NEXUS (mock run)</footer><script src="data.js"></script><script src="app.js"></script></body></html>`,
    'styles.css': `body{margin:0;font-family:system-ui;background:#0b1020;color:#e5e7eb}header{padding:64px 24px;text-align:center}h1{font-size:2.4rem;margin:0 0 8px}
#cta{background:#7c3aed;color:#fff;border:0;border-radius:8px;padding:12px 20px;font-size:1rem;cursor:pointer}main{max-width:900px;margin:auto;padding:0 24px;display:grid;gap:24px}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.card{background:#151b30;border:1px solid #232a45;border-radius:10px;padding:16px}footer{text-align:center;padding:40px;opacity:.5}`,
    'data.js': `window.DATA = ${JSON.stringify({ headline: copy.headline, sub: copy.subheadline, cta: copy.cta, sections: copy.sections, plans: pricing.plans })};`,
    'app.js': `const D = window.DATA, $ = id => document.getElementById(id);
$('headline').textContent = D.headline; $('sub').textContent = D.sub; $('cta').textContent = D.cta;
const card = (t, b) => { const c = document.createElement('div'); c.className = 'card'; const h = document.createElement('h3'); h.textContent = t; const p = document.createElement('p'); p.textContent = b; c.append(h, p); return c; };
D.sections.forEach(s => $('features').append(card(s.title, s.body)));
D.plans.forEach(pl => $('pricing').append(card(pl.name + ' — ' + pl.price, pl.features.join(', '))));
/*CTA*/`,
  };
}
