// Everything the site says lives here.
// `example: true` marks text that is NOT confirmed by Sujal. The site shows an "Example" tag beside it.
// Replace the text with the real thing and delete the flag, and the tag disappears.
export interface Point { text: string; example?: boolean }

export const person = {
  name: 'Sujal Thakuri',
  role: 'AI engineer',
  location: 'India',
  email: 'szlthk@gmail.com',
  tagline: 'I build AI systems that run inside a company’s own walls, and make the models behind them faster and cheaper to use.',
  links: [] as { label: string; href: string }[], // e.g. { label: 'GitHub', href: 'https://github.com/…' }
};

// The question that travels through the page. A made-up demo, not a real policy.
export const demo = {
  question: 'Can I carry unused leave into next year?',
  tokens: ['Can', ' I', ' carry', ' unused', ' leave', ' into', ' next', ' year', '?'],
  documents: ['Leave policy, section 4.2', 'HR circular, January', 'Travel rules, section 1'],
  answer: [
    { text: 'Yes. You can carry up to 10 unused days into next year,', source: 0 },
    { text: ' as long as your manager approves them by 31 March.', source: 1 },
  ],
};

// Index matches the server layer, top to bottom.
export const layers = [
  { name: 'Agents', body: 'Decide what the question needs. Plan the steps, pick a tool, check the result, and ask a person before anything risky.', skills: ['Tool calling', 'Planning', 'Human approval'] },
  { name: 'Retrieval', body: 'Find the few paragraphs that matter in a company’s own documents, so the model answers from them and can cite them.', skills: ['On-prem RAG', 'Search and ranking', 'Citations'] },
  { name: 'Serving', body: 'Run the model for many people at once. Batching, KV cache and token budgets decide how long everyone waits.', skills: ['vLLM', 'KV cache', 'Token optimisation'] },
  { name: 'Hardware', body: 'GPUs in the company’s own room. Questions, documents and answers never leave the building.', skills: ['On-prem deployment', 'Open-weight models', 'GPU memory'] },
];

export const projects = {
  assistant: {
    name: 'On-prem assistant',
    role: 'Open-weight models',
    summary: 'A company’s own AI assistant, running entirely on its own hardware. I served the models with vLLM and other inference engines, and managed the KV cache and the serving details myself.',
    points: [
      { text: 'Open-weight models served with vLLM and other inference engines' },
      { text: 'KV cache and serving settings managed myself' },
      { text: 'Continuous batching, so requests share the GPU', example: true },
      { text: 'Quantised weights to fit the memory available', example: true },
    ] as Point[],
  },
  railway: {
    name: 'Railway models',
    role: 'Closed-weight models',
    summary: 'Closed-weight models served through Databricks and specialised for internal teams at Indian Railways. The weights can’t be changed, so the work is in what goes in and how often.',
    points: [
      { text: 'Specialised for Indian Railways internal teams' },
      { text: 'Fewer tokens for each question' },
      { text: 'Prompt caching for shared instructions', example: true },
      { text: 'Simple questions sent to a smaller model', example: true },
    ] as Point[],
  },
  agent: {
    name: 'Ticket agent',
    role: 'Agents',
    example: true, // the whole project is a placeholder
    summary: 'An agent that reads a support ticket, checks the logs and the runbook, and drafts a fix. A person approves it before anything runs.',
    points: [
      { text: 'Every step is logged and can be replayed' },
      { text: 'Stops and asks when it isn’t sure' },
    ] as Point[],
  },
};

// Oldest first: the section reads as a sequence.
export const experience = [
  { from: '2022', to: '2026', company: 'NIT Kurukshetra', title: 'Computer engineering', body: 'Studied computer engineering at the National Institute of Technology, Kurukshetra.' },
  { from: '2026', to: 'Now', company: 'CRIS', title: 'AI engineer', body: 'Centre for Railway Information Systems. Building AI for Indian Railways’ internal teams.' },
];
