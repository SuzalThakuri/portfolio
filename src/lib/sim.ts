// A teaching model of LLM serving, not a benchmark. Every user always has one question in flight.
// Shape follows the vLLM docs: continuous batching, chunked prefill, automatic prefix caching, quantisation.
export interface SimInput { users: number; batching: boolean; prefixCache: boolean; quantised: boolean; smallModelShare: number }
export interface SimResult {
  /** Average seconds from asking to the first word, including time in the queue. */
  firstToken: number;
  /** Answer tokens per second, all users together, both models. */
  tokensPerSecond: number;
  /** Answer tokens per second one user sees once their answer has started, averaged over users. */
  perUser: number;
  /** Share (0 to 1) of the main GPU's budget holding weights and live KV cache. */
  memoryUsed: number;
  /** Tokens processed per question. A small-model token counts by model size, so 1/8. */
  tokensBilled: number;
  /** Questions queued, not yet running. */
  waiting: number;
}

export const MAX_USERS = 64; // enough to overfill the GPU with everything off
export const GPU_GB = 24; // one common workstation-class card per model
export const GPU_BUDGET = 0.9; // the server leaves some memory free as working space
const BANDWIDTH_GB = 1000; // GB/s; writing a token means reading weights and cache, so this sets decode speed
const STEP_OVERHEAD = 0.005; // seconds of scheduling per decode step, so small models are not infinitely fast
export const SHARED_TOKENS = 2000; // instructions repeated at the start of every question
export const UNIQUE_TOKENS = 1000; // the question itself and its retrieved text
export const ANSWER_TOKENS = 300; // a few paragraphs
export const QUANTISED_SIZE = 0.3; // 4-bit weights plus overhead, against 16-bit

interface Model { params: number; weightsGB: number; kvGB: number; prefill: number }
// kvGB per token = 2 (key, value) x layers x KV heads x head size x 2 bytes. prefill = prompt tokens read per second.
export const LARGE: Model = { params: 8, weightsGB: 16, kvGB: (2 * 32 * 8 * 128 * 2) / 1e9, prefill: 10_000 }; // typical 8B model
export const SMALL: Model = { params: 1, weightsGB: 2, kvGB: (2 * 16 * 8 * 64 * 2) / 1e9, prefill: 80_000 }; // typical 1B model, 8x less work to read

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function serve(model: Model, requests: number, { batching, prefixCache, quantised }: SimInput) {
  const budget = GPU_GB * GPU_BUDGET;
  const weights = model.weightsGB * (quantised ? QUANTISED_SIZE : 1);
  // Prefix caching keeps one copy of the shared instructions for everyone.
  const common = prefixCache ? SHARED_TOKENS * model.kvGB : 0;
  const context = (SHARED_TOKENS + UNIQUE_TOKENS + ANSWER_TOKENS) * model.kvGB;
  const each = context - common;
  const slots = batching ? Math.floor((budget - weights - common) / each) : 1;
  const running = Math.min(requests, slots);
  const waiting = requests - running;

  const prefill = (UNIQUE_TOKENS + (prefixCache ? 0 : SHARED_TOKENS)) / model.prefill;
  // One decode step gives every running request a token: weights are read once, each request's cache once.
  const step = STEP_OVERHEAD + (weights + running * context) / BANDWIDTH_GB;
  // While one request runs, the GPU also fits in one prefill for each request beside it.
  const writing = ANSWER_TOKENS * step + Math.max(0, running - 1) * prefill;
  const total = prefill + writing;
  return {
    running, waiting,
    firstToken: running ? (waiting * total) / running + prefill + step : 0,
    tokensPerSecond: (running * ANSWER_TOKENS) / total,
    perUser: ANSWER_TOKENS / writing,
    memoryUsed: (weights + (running ? common : 0) + running * each) / budget,
  };
}

export function simulate(input: SimInput): SimResult {
  const users = clamp(Math.round(input.users), 1, MAX_USERS);
  const share = clamp(input.smallModelShare, 0, 1);
  const toSmall = Math.round(users * share);
  // The small model has its own GPU, so it takes nothing from the large one.
  const large = serve(LARGE, users - toSmall, input);
  const small = serve(SMALL, toSmall, input);
  const tokens = UNIQUE_TOKENS + ANSWER_TOKENS + (input.prefixCache ? 0 : SHARED_TOKENS);
  const average = (a: number, b: number) => (a * (users - toSmall) + b * toSmall) / users;
  return {
    firstToken: average(large.firstToken, small.firstToken),
    tokensPerSecond: large.tokensPerSecond + small.tokensPerSecond,
    perUser: average(large.perUser, small.perUser),
    memoryUsed: large.memoryUsed,
    tokensBilled: tokens * (1 - share + (share * SMALL.params) / LARGE.params),
    waiting: large.waiting + small.waiting,
  };
}
