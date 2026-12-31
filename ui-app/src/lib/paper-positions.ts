import fs from "node:fs";
import path from "node:path";

export interface PaperPositionRow {
  runner: "orb_v2" | "orb_v3";
  accountId: string;
  symbol: string;
  qty: number;
  avgEntry: number;
  currentPrice: number;
  marketValue: number;
  unrealizedPl: number;
  unrealizedPlPc: number;
  syncStatus: "SYNCED" | "UNTRACKED_IN_STATE";
  source: "alpaca-ro" | "session-fallback";
}

export interface PaperPositionsResult {
  rows: PaperPositionRow[];
  degraded: boolean;
  note?: string;
}

const PAPER_ROOT = "/Users/alaghu/quant-trading/data/paper";

function readTrackedSymbols(runnerDir: string): Set<string> {
  try {
    const raw = fs.readFileSync(path.join(runnerDir, "state.json"), "utf-8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const positions = parsed.positions ?? parsed.open_trades ?? parsed;
    if (positions && typeof positions === "object" && !Array.isArray(positions)) {
      return new Set(Object.keys(positions).map((s) => s.toUpperCase()));
    }
  } catch {
    // Empty/missing state.json yields empty tracked set
  }
  return new Set();
}

function readFallbackSymbols(runnerDir: string): string[] {
  try {
    const lines = fs
      .readFileSync(path.join(runnerDir, "sessions.jsonl"), "utf-8")
      .trim()
      .split("\n")
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const row = JSON.parse(lines[i]) as { open_symbols?: unknown };
      if (Array.isArray(row.open_symbols)) {
        return row.open_symbols.map((s) => String(s).toUpperCase());
      }
    }
  } catch {
    // Ignore unreadable session tail
  }
  return [];
}

async function fetchAccountPositions(cfg: {
  runner: "orb_v2" | "orb_v3";
  accountId: string;
  dirName: string;
  key?: string;
  secret?: string;
}): Promise<{ rows: PaperPositionRow[]; failed: boolean }> {
  const runnerDir = path.join(PAPER_ROOT, cfg.dirName);
  const tracked = readTrackedSymbols(runnerDir);

  if (!cfg.key || !cfg.secret) {
    return {
      failed: true,
      rows: readFallbackSymbols(runnerDir).map((symbol) => ({
        runner: cfg.runner,
        accountId: cfg.accountId,
        symbol,
        qty: 0,
        avgEntry: 0,
        currentPrice: 0,
        marketValue: 0,
        unrealizedPl: 0,
        unrealizedPlPc: 0,
        syncStatus: tracked.has(symbol) ? "SYNCED" : "UNTRACKED_IN_STATE",
        source: "session-fallback",
      })),
    };
  }

  try {
    const res = await fetch("https://paper-api.alpaca.markets/v2/positions", {
      headers: {
        "APCA-API-KEY-ID": cfg.key,
        "APCA-API-SECRET-KEY": cfg.secret,
      },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Array<Record<string, string>>;
    return {
      failed: false,
      rows: data.map((p) => {
        const symbol = String(p.symbol ?? "").toUpperCase();
        return {
          runner: cfg.runner,
          accountId: cfg.accountId,
          symbol,
          qty: Number(p.qty ?? 0),
          avgEntry: Number(p.avg_entry_price ?? 0),
          currentPrice: Number(p.current_price ?? 0),
          marketValue: Number(p.market_value ?? 0),
          unrealizedPl: Number(p.unrealized_pl ?? 0),
          unrealizedPlPc: Number(p.unrealized_plpc ?? 0) * 100,
          syncStatus: tracked.has(symbol) ? "SYNCED" : "UNTRACKED_IN_STATE",
          source: "alpaca-ro",
        };
      }),
    };
  } catch {
    return {
      failed: true,
      rows: readFallbackSymbols(runnerDir).map((symbol) => ({
        runner: cfg.runner,
        accountId: cfg.accountId,
        symbol,
        qty: 0,
        avgEntry: 0,
        currentPrice: 0,
        marketValue: 0,
        unrealizedPl: 0,
        unrealizedPlPc: 0,
        syncStatus: tracked.has(symbol) ? "SYNCED" : "UNTRACKED_IN_STATE",
        source: "session-fallback",
      })),
    };
  }
}

export async function getReadOnlyPaperPositions(): Promise<PaperPositionsResult> {
  const [v2, v3] = await Promise.all([
    fetchAccountPositions({
      runner: "orb_v2",
      accountId: "PA33RRIFR90R",
      dirName: "qullamaggie_orb_v2",
      key: process.env.ALPACA_API_KEY,
      secret: process.env.ALPACA_SECRET_KEY,
    }),
    fetchAccountPositions({
      runner: "orb_v3",
      accountId: "PA3BUN06W",
      dirName: "qullamaggie_orb_v3",
      key: process.env.ALPACA_V3_API_KEY ?? process.env.ALPACA_API_KEY,
      secret: process.env.ALPACA_V3_SECRET_KEY ?? process.env.ALPACA_SECRET_KEY,
    }),
  ]);

  const degraded = v2.failed || v3.failed;
  return {
    rows: [...v2.rows, ...v3.rows],
    degraded,
    note: degraded
      ? "Showing session-fallback symbols for one or more accounts (missing env or Alpaca error)."
      : undefined,
  };
}
