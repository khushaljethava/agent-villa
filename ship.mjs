// Real actions: Vercel deploy + Playwright evidence. Agents never call these directly.
import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { chromium } from 'playwright';

// ponytail: always --prod; Hobby preview URLs sit behind Vercel login, so QA tests the public alias.
export function deploy(dir, signal) {
  const args = ['deploy', '--yes', '--prod'];
  if (process.env.VERCEL_SCOPE) args.push('--scope', process.env.VERCEL_SCOPE);
  return new Promise(resolve => {
    const p = spawn('vercel', args, { cwd: dir, signal });
    let log = '';
    p.stdout.on('data', d => (log += d));
    p.stderr.on('data', d => (log += d));
    p.on('error', e => resolve({ ok: false, log: log + e.message }));
    p.on('close', code => {
      const urls = [...log.matchAll(/https:\/\/[a-z0-9.-]+\.vercel\.app/g)].map(m => m[0]);
      // ponytail: shortest vercel.app URL is the project alias; use `vercel inspect` if this ever misfires.
      const alias = `https://${basename(dir)}.vercel.app`;
      const url = urls.includes(alias) ? alias : urls.sort((a, b) => a.length - b.length)[0];
      resolve({ ok: code === 0 && !!url, url, log: log.slice(-4000) });
    });
  });
}

export async function inspect(url, outDir, signal) {
  const browser = await chromium.launch();
  const onAbort = () => browser.close().catch(() => {}); // Stop: kill the browser so the run ends now, not in ~45s
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw new Error('stopped');
    const ev = { url, consoleErrors: [], pageErrors: [], failedRequests: [] };
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('console', m => m.type() === 'error' && ev.consoleErrors.push(m.text().slice(0, 300)));
    page.on('pageerror', e => ev.pageErrors.push(String(e.message).slice(0, 300)));
    page.on('requestfailed', r => ev.failedRequests.push(r.url()));
    page.on('response', r => r.status() >= 400 && ev.failedRequests.push(`${r.status()} ${r.url()}`));
    const res = await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 }).catch(e => (ev.pageErrors.push(e.message), null));
    ev.status = res?.status() ?? 0;
    await page.waitForTimeout(800);
    Object.assign(ev, await page.evaluate(() => {
      const a11y = [];
      if (!document.documentElement.lang) a11y.push('html element has no lang attribute');
      document.querySelectorAll('img:not([alt])').forEach(i => a11y.push(`img without alt: ${i.src.slice(-60)}`));
      document.querySelectorAll('button, a').forEach(b => !b.textContent.trim() && !b.getAttribute('aria-label') && a11y.push(`${b.tagName.toLowerCase()} without accessible name`));
      document.querySelectorAll('input, select, textarea').forEach(i => {
        const named = i.labels?.length || i.getAttribute('aria-label') || i.getAttribute('placeholder');
        if (!named && i.type !== 'hidden') a11y.push(`${i.tagName.toLowerCase()}#${i.id || '?'} has no label`);
      });
      if (!document.querySelector('h1')) a11y.push('no h1 heading');
      return {
        title: document.title,
        meta: document.querySelector('meta[name=description]')?.content || '',
        a11y: a11y.slice(0, 30),
        buttons: [...document.querySelectorAll('button')].map(b => b.textContent.trim()).slice(0, 30),
        text: document.body?.innerText.slice(0, 3000) || '',
      };
    }));
    await page.screenshot({ path: `${outDir}/desktop.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    ev.mobileOverflowPx = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.screenshot({ path: `${outDir}/mobile.png` });
    return ev;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await browser.close().catch(() => {});
  }
}
