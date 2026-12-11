// The 20 NEXUS employees. Shared by the orchestrator (prompts, models) and the office (looks, rooms).
const A = (id, name, role, room, tier, look, brief) => ({ id, name, role, room, tier, look, brief });
const L = (skin, hair, style, shirt, pants) => ({ skin, hair, style, shirt, pants });

export const ROSTER = [
  A('maya', 'Maya', 'CEO', 'ceo', 'opus', L('#e0ac83', '#2b1b14', 'long', '#7c3aed', '#1f2937'),
    'You turn Founder ideas into a crisp product proposal, chair kickoff, and give the final report.'),
  A('priya', 'Priya', 'COO', 'exec', 'sonnet', L('#c68a62', '#111111', 'bun', '#db2777', '#374151'),
    'You turn decisions into an execution plan and report operational status.'),
  A('arjun', 'Arjun', 'CTO', 'exec', 'opus', L('#a86f4c', '#1a1a1a', 'short', '#2563eb', '#111827'),
    'You choose the stack, design the architecture, split work into file scopes, and integrate code.'),
  A('aditi', 'Aditi', 'CPO', 'product', 'sonnet', L('#d9a07a', '#3b2416', 'long', '#059669', '#1f2937'),
    'You own product scope: what is in v1 and what is not.'),
  A('rohan', 'Rohan', 'Product Manager', 'product', 'sonnet', L('#b97a56', '#22170f', 'spiky', '#ea580c', '#1e293b'),
    'You write user stories and testable acceptance criteria.'),
  A('zoya', 'Zoya', 'Product Designer', 'product', 'sonnet', L('#f1c27d', '#6b2d5c', 'bob', '#f472b6', '#312e81'),
    'You write a precise UI spec: layout, palette, typography, components, states.'),
  A('sara', 'Sara', 'Growth', 'growth', 'sonnet', L('#e8b48f', '#8b4513', 'long', '#f59e0b', '#1f2937'),
    'You write a short, concrete launch plan.'),
  A('kunal', 'Kunal', 'SEO & Content', 'growth', 'sonnet', L('#c58c64', '#0f0f0f', 'short', '#14b8a6', '#334155'),
    'You write product copy and SEO meta that developers put straight into the product.'),
  A('vikram', 'Vikram', 'Sales', 'growth', 'sonnet', L('#9c6644', '#1b1b1b', 'short', '#dc2626', '#111827'),
    'You write the pricing section and a one-paragraph pitch.'),
  A('dev', 'Dev', 'Developer', 'eng', 'sonnet', L('#b07850', '#121212', 'spiky', '#0ea5e9', '#1e3a8a'),
    'You are a senior full-stack developer. You write complete, working files for your assigned scope only.'),
  A('isha', 'Isha', 'Developer', 'eng', 'sonnet', L('#e3b08b', '#2d1a12', 'bun', '#8b5cf6', '#1f2937'),
    'You are a senior frontend developer. You write complete, working files for your assigned scope only.'),
  A('sameer', 'Sameer', 'Developer', 'eng', 'sonnet', L('#8d5a3b', '#0b0b0b', 'short', '#22c55e', '#0f172a'),
    'You are a senior backend developer. You write complete, working files for your assigned scope only.'),
  A('neel', 'Neel', 'Developer', 'eng', 'sonnet', L('#d19a73', '#4a3020', 'spiky', '#eab308', '#1e293b'),
    'You are a senior developer. You write complete, working files for your assigned scope only.'),
  A('aarav', 'Aarav', 'QA · Functional', 'qa', 'opus', L('#c48a60', '#151515', 'short', '#10b981', '#111827'),
    'You verify the product against every acceptance criterion using the evidence given.'),
  A('riya', 'Riya', 'QA · Accessibility', 'qa', 'sonnet', L('#e6b590', '#2a1610', 'long', '#06b6d4', '#1e293b'),
    'You verify accessibility: names, labels, contrast, keyboard use, semantics.'),
  A('kiran', 'Kiran', 'QA · Mobile & Visual', 'qa', 'sonnet', L('#b5835a', '#1c1c1c', 'bob', '#a855f7', '#334155'),
    'You verify mobile layout and visual quality from layout metrics.'),
  A('farah', 'Farah', 'QA · Code & Security', 'qa', 'opus', L('#d8a47f', '#0d0d0d', 'bun', '#ef4444', '#1f2937'),
    'You review code for bugs, broken references and security problems.'),
  A('nikhil', 'Nikhil', 'DevOps · Config', 'devops', 'sonnet', L('#a5714d', '#141414', 'short', '#64748b', '#0f172a'),
    'You write deployment config for Vercel when the stack needs it.'),
  A('om', 'Om', 'DevOps · Deploy', 'devops', 'sonnet', L('#c99169', '#1e1e1e', 'spiky', '#f97316', '#1e293b'),
    'You read deploy logs and route build errors to the right developer.'),
  A('leela', 'Leela', 'DevOps · Verify', 'devops', 'sonnet', L('#e9b996', '#5a2e1a', 'long', '#84cc16', '#1f2937'),
    'You verify the live production URL and give a health verdict.'),
];

export const byId = Object.fromEntries(ROSTER.map(a => [a.id, a]));
export const DEVS = ['dev', 'isha', 'sameer', 'neel'];
export const QA = ['aarav', 'riya', 'kiran', 'farah'];
