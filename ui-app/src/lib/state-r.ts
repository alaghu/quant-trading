import fs from "node:fs";
import path from "node:path";

export interface StateEntryStop {
  entryPrice: number | null;
  stopPrice: number | null;
}

const REPO_ROOT = path.resolve(process.cwd(), "..");
const PAPER_DIR = path.resolve(process.cwd(), process.env.PAPER_DATA_DIR ?? "../data/paper");
const CACHE_TTL_MS = 10_000;

let cachedAt = 0;
let cachedMap: Record<string, StateEntryStop> = {};

function candidateStateFiles(): string[] {
  return [
    path.join(PAPER_DIR, "qullamaggie_orb_v2", "state.json"),
    path.join(PAPER_DIR, "qullamaggie_orb_v3", "state.json"),
    path.join(PAPER_DIR, "paper_qullamaggie_orb_v2_state.json"),
    path.join(PAPER_DIR, "paper_qullamaggie_orb_v3_state.json"),
    path.join(REPO_ROOT, "data", "paper", "qullamaggie_orb_v2", "state.json"),
    path.join(REPO_ROOT, "data", "paper", "qullamaggie_orb_v3", "state.json"),
  ];
}

function toFinitePositive(val: unknown): number | null {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function loadStateEntryStopMap(): Record<string, StateEntryStop> {
  const now = Date.now();
  if (now - cachedAt < CACHE_TTL_MS) return cachedMap;

  const map: Record<string, StateEntryStop> = {};

  const visit = (node: unknown, accountHint = "", keyHint = "") => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, accountHint, keyHint);
      return;
    }

    const obj = node as Record<string, unknown>;
    const acct = String(obj.account ?? obj.account_id ?? obj.accountId ?? accountHint ?? "").trim();
    const sym = String(obj.symbol ?? (keyHint && !keyHint.includes(":") ? keyHint : ""))
      .trim()
      .toUpperCase();

    const entryPrice =
      toFinitePositive(obj.entry_price) ??
      toFinitePositive(obj.avg_entry) ??
      toFinitePositive(obj.entryPrice) ??
      toFinitePositive(obj.avg);

    const stopPrice =
      toFinitePositive(obj.stop_price) ??
      toFinitePositive(obj.initial_stop) ??
      toFinitePositive(obj.stopPrice) ??
      toFinitePositive(obj.stop);

    if (sym && (entryPrice !== null || stopPrice !== null)) {
      const prev = map[acct ? `${acct}:${sym}` : sym] ?? { entryPrice: null, stopPrice: null };
      const merged: StateEntryStop = {
        entryPrice: entryPrice ?? prev.entryPrice,
        stopPrice: stopPrice ?? prev.stopPrice,
      };
      if (acct) map[`${acct}:${sym}`] = merged;
      if (!map[sym]) map[sym] = merged;
    }

    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object") visit(v, acct, k);
    }
  };

  for (const file of candidateStateFiles()) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
      visit(parsed);
    } catch {
      // Ignore in-flight/torn write and keep prior cached map if available
    }
  }

  cachedMap = map;
  cachedAt = now;
  return map;
}

export function computeCurrentRFromState(params: {
  account?: string | null;
  symbol?: string | null;
  mark?: number | null;
}): number | null {
  const mark = toFinitePositive(params.mark);
  const symbol = String(params.symbol ?? "").trim().toUpperCase();
  if (mark === null || !symbol) return null;

  const account = String(params.account ?? "").trim();
  const map = loadStateEntryStopMap();
  const hit = (account ? map[`${account}:${symbol}`] : undefined) ?? map[symbol];
  if (!hit || hit.entryPrice === null || hit.stopPrice === null) return null;

  const risk = hit.entryPrice - hit.stopPrice;
  if (!Number.isFinite(risk) || risk <= 0) return null;

  return (mark - hit.entryPrice) / risk;
}
