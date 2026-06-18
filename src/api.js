const BASE = "http://localhost:9000";
async function get(path) {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(path + " " + res.status);
  return res.json();
}

// yfinance
export const fetchTicker           = ()         => get("/api/ticker");
export const fetchPrice            = (sym, tf)  => get(`/api/price/${sym}?tf=${tf}`);
export const fetchFutures          = (bench)    => get(`/api/futures/${bench}`);
export const fetchMultiHistory     = (tf)       => get(`/api/history?tf=${tf}`);

// EIA
export const fetchEiaDashboard         = ()          => get("/api/eia/dashboard");
export const fetchEiaInventoryHistory  = (prod, wks) => get(`/api/eia/inventory_history?product=${prod}&weeks=${wks||104}`);
export const fetchEiaRefinery          = ()          => get("/api/eia/refinery");
export const fetchEiaProduction        = ()          => get("/api/eia/production");
export const fetchOpec                 = ()          => get("/api/opec");

// Market data
export const fetchRigs      = ()       => get("/api/rigs");
export const fetchCot       = (sym)    => get(`/api/cot/${sym || "WTI"}?weeks=52`);
export const fetchFreight   = ()       => get("/api/freight");
export const fetchMacro     = ()       => get("/api/macro");
export const fetchChinaPmi  = ()       => get("/api/china_pmi");
export const fetchEua       = ()       => get("/api/eua");
export const fetchValueChain= ()       => get("/api/value_chain");

// News
export const fetchNews        = (max)  => get(`/api/news${max ? `?max_items=${max}` : ""}`);
export const NEWS_STREAM_URL  = `${BASE}/api/news/stream`;

// Phase 2 — Regime & Signals
export const fetchRegimeSignals     = ()      => get("/api/regime/signals");
export const fetchRegimeStats       = (inst)  => get(`/api/regime/stats/${inst}`);
export const fetchRegimeRegression  = (inst)  => get(`/api/regime/regression/${inst}`);
export const fetchRegimeSeries      = (inst)  => get(`/api/regime/series/${inst}`);
export const fetchRegimeDashboard   = ()      => get("/api/regime/dashboard");
export const fetchRegimeHistory     = (inst)  => get(`/api/regime/history/${inst}`);
export const fetchRegimeZscore      = (inst)  => get(`/api/regime/zscore/${inst}`);
export const fetchRegimeFairValue   = ()      => get("/api/regime/fairvalue");
export const fetchRegimeFlyAnalysis = ()      => get("/api/regime/flyanalysis");
export const fetchBacktestSummary   = (slip="on") => get(`/api/backtest/summary?slippage=${slip}`);
export const fetchBacktestTrades    = (slip="on") => get(`/api/backtest/trades?slippage=${slip}`);
export const fetchSignalsLive       = ()      => get("/api/signals/live");
export const fetchSignalBlotter     = ()      => get("/api/signals/blotter");

// Desk AI Assistant
export const askAssistant = (question, history = []) =>
  fetch(`${BASE}/api/assistant`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, history }),
  }).then((r) => r.json());
export const fetchAssistantStatus = () => get("/api/assistant/status");
export const fetchDualStrategy      = ()      => get("/api/strategy/dual");
export const fetchBacktestWatcher   = ()      => get("/api/backtest/watcher");
export const triggerBacktestRun     = ()      => fetch(`${BASE}/api/backtest/run`, { method: "POST" }).then(r => r.json());
export const fetchRegimeMultifactor = (inst)  => get(`/api/regime/multifactor/${inst}`);
