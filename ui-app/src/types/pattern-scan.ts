export type SourceTag = "manual" | "cron" | string;
export type GateTier = "STRUCTURE" | "SCREEN" | "STRATEGY_GATE" | string;
export type DecisionLabel = "Proceed to next step" | "Rejected" | string;

export interface ScanRun {
  run_id: string;
  run_ts_utc: string;
  run_date_pt: string;
  run_date_et: string;
  source_tag: SourceTag;
  input_file: string;
  lockbox_date: string;
  target_symbol: string;
  target_mode: string;
  elapsed_sec: number | null;
  csv_path: string | null;
  cli_args_json: string;
}

export interface PcDetail {
  pc: number;
  eig: number;
  var_pct: number;
  tag: string;
}

export interface ParsedStructureMetrics {
  lambda_plus?: number;
  n_signal?: number;
  explained_var_pct?: number;
  pcs?: PcDetail[];
  clusters?: Record<string, string[] | string>;
  ica_components?: Record<string, Record<string, number>>;
  [key: string]: unknown;
}

export interface ScanCheck {
  run_id: string;
  pattern_code: string;
  pattern_name: string;
  gate_tier: GateTier;
  m: number;
  bh_method: string | null;
  bh_pass_count: number | null;
  decision: DecisionLabel;
  next_scope: string | null;
  next_assets: string | null;
  next_time_axis: string | null;
  next_params: string | null;
  next_spec_raw: string;
  n_rows: number | null;
  n_cols: number | null;
  metrics_json: string;
  metrics_parsed?: ParsedStructureMetrics;
}

export interface ScanFeature {
  run_id: string;
  pattern_code: string;
  target_symbol: string;
  target_mode: string;
  feature: string;
  mi_nats: number | null;
  mi_ceil_blk95: number | null;
  spearman_rho: number | null;
  p_raw: number | null;
  p_bh_adj: number | null;
  bh_pass: number | boolean | null;
  lasso_beta: number | null;
  kept: number | boolean | null;
  verdict: string | null;
  closest_twin: string | null;
  companion_check: string | null;
}

export interface RunSummary extends ScanRun {
  checks: ScanCheck[];
}

export interface RunDetail extends ScanRun {
  checks: ScanCheck[];
  features: ScanFeature[];
}

export interface RunFilters {
  run_date_pt?: string;
  source_tag?: string;
  target_symbol?: string;
  target_mode?: string;
  pattern_code?: string;
  decision?: string;
  limit?: number;
}
