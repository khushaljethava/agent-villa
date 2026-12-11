// The ONLY provider-specific file. Swap callLive() once the endpoint curl arrives.
export const MODE = process.env.LLM_MODE === 'mock' || !process.env.LLM_URL ? 'mock' : 'live';

const MODELS = { opus: process.env.MODEL_OPUS || 'opus', sonnet: process.env.MODEL_SONNET || 'sonnet' };

// Returns parsed JSON. In mock mode returns the caller-supplied mock after a short think delay.
export async function callModel({ tier, system, prompt, mock, signal }) {
  if (MODE === 'mock') {
    await sleep(500 + Math.random() * 1200, signal);
    return structuredClone(mock);
  }
  let text = await callLive({ model: MODELS[tier], system, prompt, signal });
  try { return parseJson(text); } catch {
    text = await callLive({ model: MODELS[tier], system, signal,
      prompt: `${prompt}\n\nYour previous reply was not valid JSON. Reply with ONLY the JSON object.` });
    return parseJson(text);
  }
}

// OpenAI-compatible /v1/chat/completions (the local claude-api proxy: uvicorn main:app --port 8000).
async function callLive({ model, system, prompt, signal }) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(process.env.LLM_URL, {
        method: 'POST',
        signal: AbortSignal.any([signal, AbortSignal.timeout(600_000)].filter(Boolean)),
        headers: { 'content-type': 'application/json', ...(process.env.LLM_KEY ? { authorization: `Bearer ${process.env.LLM_KEY}` } : {}) },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    } catch (e) {
      if (signal?.aborted || attempt >= 2) throw e;
      await sleep(1500 * (attempt + 1));
    }
  }
}

export function parseJson(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e < s) throw new Error('no JSON object in model reply');
  return JSON.parse(text.slice(s, e + 1));
}

export const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(new Error('stopped')); }, { once: true });
});
