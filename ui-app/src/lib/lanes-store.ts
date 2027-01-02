import fs from "node:fs";
import path from "node:path";

export type LaneBucket =
  | "Available for CDX"
  | "Lab Only"
  | "Backlog (Cost > $10)";

export type HighestGateCleared = "receipt" | "m=0" | "BH-FDR" | "STG";
export type JoinReadiness = "CDX + CDX" | "CDX + Lab" | "Blocked by Cost";

export interface ComboItem {
  id: string;
  pair: string;
  readiness: JoinReadiness;
  pitRule: string;
  maxM: number;
}

export interface DataLaneItem {
  id: string;
  label: string;
  bucket: LaneBucket;
  enabled: boolean;
  lockboxMax: string;
  receiptStatus: "PASS" | "MISSING" | "LAB_PROXY" | "PENDING_QUOTE";
  highestGate: HighestGateCleared;
  joinReady: JoinReadiness;
  pivotAxis: string;
  note: string;
}

const REPO_ROOT = path.resolve(process.cwd(), "..");
const POD_MANIFEST_PATH = path.join(REPO_ROOT, "configs", "pod_manifests.json");
const RECEIPTS_DIR = path.join(REPO_ROOT, "data", "ingest_receipts");

const DEFAULT_LANES: DataLaneItem[] = [
  { id: "macro_etf_1d", label: "macro_etf_1d", bucket: "Available for CDX", enabled: true, lockboxMax: "2025-12-31", receiptStatus: "PASS", highestGate: "BH-FDR", joinReady: "CDX + CDX", pivotAxis: "mode / clock / regime", note: "CDX-verified IS lockbox" },
  { id: "macro_etf_1h", label: "macro_etf_1h", bucket: "Available for CDX", enabled: true, lockboxMax: "2025-12-31", receiptStatus: "PASS", highestGate: "m=0", joinReady: "CDX + CDX", pivotAxis: "session / clock", note: "Receipt- & lockbox-verified" },
  { id: "fred_pit_macro_1d", label: "fred_pit_macro_1d", bucket: "Available for CDX", enabled: true, lockboxMax: "2025-12-31", receiptStatus: "PASS", highestGate: "m=0", joinReady: "CDX + CDX", pivotAxis: "PIT release lag", note: "Point-in-time macro" },
  { id: "carry_curve_1d", label: "carry_curve_1d", bucket: "Available for CDX", enabled: true, lockboxMax: "2025-12-31", receiptStatus: "PASS", highestGate: "m=0", joinReady: "CDX + CDX", pivotAxis: "term structure / regime", note: "Carry curve lane" },
  { id: "macro_universe_1d", label: "macro_universe_1d", bucket: "Available for CDX", enabled: true, lockboxMax: "2025-12-31", receiptStatus: "PASS", highestGate: "m=0", joinReady: "CDX + CDX", pivotAxis: "universe / regime", note: "Pod config universe" },
  { id: "sec_edgar_8k_form4", label: "sec_edgar_8k_form4", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "catalyst conditioning", note: "Lab-only event lane" },
  { id: "fx_1h", label: "fx_1h", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "adapter / session join", note: "fx_1h.receipt.json parked" },
  { id: "crypto_basket_12h", label: "crypto_basket_12h", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "funding / routing fix", note: "Parked: 0/3 LAB-2E-PERP-v1 & 404 metrics" },
  { id: "qullamaggie_5m", label: "qullamaggie_5m", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "target / intraday guard", note: "Synthetic-target guarded" },
  { id: "breadth_10d", label: "breadth_10d", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "breadth conditioning", note: "Synthetic-target guarded" },
  { id: "vol_surface_1d_local", label: "vol_surface_1d (free/local)", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "local proxy check", note: "Free/local surface" },
  { id: "pairs_coint_1d_local", label: "pairs_coint_1d (free/local)", bucket: "Lab Only", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "LAB_PROXY", highestGate: "receipt", joinReady: "CDX + Lab", pivotAxis: "coint window / lag", note: "Free/local pairs" },
  { id: "databento_glbx_mdp3", label: "Databento / GLBX.MDP3", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "metadata.get_cost()", note: "No confirmed item < $30" },
  { id: "cot_backlog", label: "COT", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "quote-first gate", note: "Backlog > $10" },
  { id: "slices_1m", label: "1m slices", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "scope trim / quote", note: "Backlog > $10" },
  { id: "delisted_equities", label: "delisted equities", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "survivorship quote", note: "Backlog > $10" },
  { id: "opra_options", label: "OPRA", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "quote-first gate", note: "Backlog > $10" },
  { id: "vol_surface_1d_paid", label: "vol_surface_1d (paid)", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "quote-first gate", note: "Paid vendor tier" },
  { id: "pairs_coint_1d_paid", label: "pairs_coint_1d (paid)", bucket: "Backlog (Cost > $10)", enabled: false, lockboxMax: "2025-12-31", receiptStatus: "PENDING_QUOTE", highestGate: "receipt", joinReady: "Blocked by Cost", pivotAxis: "quote-first gate", note: "Paid vendor tier" },
];

export function getDataLanesSnapshot() {
  let manifestKeys: string[] = [];
  if (fs.existsSync(POD_MANIFEST_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(POD_MANIFEST_PATH, "utf-8"));
      if (parsed && typeof parsed === "object") {
        manifestKeys = Object.keys(parsed as Record<string, unknown>);
      }
    } catch {
      manifestKeys = [];
    }
  }

  const receiptFiles = fs.existsSync(RECEIPTS_DIR)
    ? fs.readdirSync(RECEIPTS_DIR).filter((f) => f.endsWith(".receipt.json"))
    : [];

  return {
    readOnly: true,
    lockboxCutoff: "2026-01-01",
    backlogRule: "Backlog (Cost > $10) until vendor quote/receipt proves otherwise",
    manifestFound: fs.existsSync(POD_MANIFEST_PATH),
    manifestKeys,
    receiptFiles,
    lanes: DEFAULT_LANES,
    combos: [
      { id: "cdx_macro_fred", pair: "macro_etf_1d + fred_pit_macro_1d", readiness: "CDX + CDX" as JoinReadiness, pitRule: "release_ts <= asof_ts", maxM: 6 },
      { id: "cdx_carry_curve", pair: "macro_etf_1h + carry_curve_1d", readiness: "CDX + CDX" as JoinReadiness, pitRule: "session_close aligned", maxM: 4 },
      { id: "cdx_edgar_lab", pair: "macro_etf_1d + sec_edgar_8k_form4", readiness: "CDX + Lab" as JoinReadiness, pitRule: "acceptance_ts lag + IS gate", maxM: 3 },
      { id: "cdx_glbx_blocked", pair: "macro_etf_1d + GLBX.MDP3", readiness: "Blocked by Cost" as JoinReadiness, pitRule: "metadata.get_cost() required", maxM: 0 },
    ],
  };
}
