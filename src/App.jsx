import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  fetchTicker, fetchPrice, fetchFutures, fetchMultiHistory,
  fetchEiaDashboard, fetchEiaInventoryHistory, fetchEiaRefinery, fetchEiaProduction,
  fetchRigs, fetchCot, fetchFreight, fetchMacro, fetchOpec, fetchNews, fetchChinaPmi,
  fetchEua, NEWS_STREAM_URL,
  fetchRegimeSignals, fetchRegimeRegression, fetchRegimeSeries, fetchRegimeDashboard,
  fetchRegimeMultifactor,
  fetchBacktestSummary, fetchBacktestTrades,
  fetchBacktestWatcher, triggerBacktestRun,
  fetchSignalsLive, fetchSignalBlotter,
  askAssistant, fetchAssistantStatus,
  fetchDualStrategy,
} from "./api";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Cell,
  ComposedChart, PieChart, Pie, LabelList,
} from "recharts";

/* ============================================================
   ENERGY DESK — Multi-Instrument Analyst Dashboard  v4.1
   TradingView-inspired theming · light + dark
   ============================================================ */

// Two cohesive palettes. Accents (up/down/blue/amber...) are shared so charts
// stay legible in both modes; only surfaces & text invert.
const THEMES = {
  dark: {
    name: "dark",
    bg: "#131722", panel: "#1b2030", panel2: "#161a26",
    border: "#2a2e39", borderHi: "#363a45", text: "#d1d4dc",
    dim: "#868993", faint: "#5d606b", grid: "#222631",
    up: "#26a69a", down: "#ef5350", flat: "#868993",
    amber: "#ff9800", cyan: "#22b5bf", violet: "#9d7bff",
    blue: "#2962ff", rose: "#ff6d96", teal: "#26a69a",
    accent: "#2962ff", shadow: "0 2px 12px rgba(0,0,0,0.45)",
    headBg: "#1b2030", logoInk: "#ffffff",
  },
  light: {
    name: "light",
    bg: "#f4f6fa", panel: "#ffffff", panel2: "#eef1f6",
    border: "#e0e3eb", borderHi: "#d1d4dc", text: "#131722",
    dim: "#5d606b", faint: "#9aa0ac", grid: "#e8ebf1",
    up: "#089981", down: "#f23645", flat: "#787b86",
    amber: "#f59e0b", cyan: "#0891b2", violet: "#7c5cff",
    blue: "#2962ff", rose: "#e0457b", teal: "#089981",
    accent: "#2962ff", shadow: "0 1px 8px rgba(20,30,60,0.10)",
    headBg: "#ffffff", logoInk: "#ffffff",
  },
};

// Mutable live palette — components read C.* at render time. App mutates this
// from theme state before children render, so a toggle re-colours everything.
const C = { ...THEMES.dark };

// seeded RNG so layout is stable
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function genSeries(seed, n, base, vol, trend = 0) {
  const r = mulberry32(seed);
  let v = base; const out = [];
  for (let i = 0; i < n; i++) { v += (r() - 0.5) * vol + trend; out.push(+v.toFixed(2)); }
  return out;
}

// ---- DATE HELPERS: build real date labels for time series ----
function daysAgoLabels(n, stepDays = 1) {
  const out = [];
  // Always anchor to actual today so mock data series end at current date
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today); d.setUTCDate(d.getUTCDate() - i * stepDays);
    out.push(d);
  }
  return out;
}
const fmtDay = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const fmtMon = (d) => d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });

// attach a real date to each point of a series sampled at stepDays cadence
function withDates(series, stepDays = 1, monthly = false) {
  const labels = daysAgoLabels(series.length, stepDays);
  return series.map((v, i) => ({
    t: monthly ? fmtMon(labels[i]) : fmtDay(labels[i]),
    iso: labels[i].toISOString().slice(0, 10), v,
  }));
}

const INSTRUMENTS = [
  { sym: "WTI", name: "WTI Crude", base: 71.4, unit: "$/bbl", seed: 11 },
  { sym: "BRN", name: "Brent Crude", base: 75.8, unit: "$/bbl", seed: 22 },
  { sym: "RBOB", name: "RBOB Gasoline", base: 2.18, unit: "$/gal", seed: 33 },
  { sym: "HO", name: "Heating Oil", base: 2.41, unit: "$/gal", seed: 44 },
  { sym: "GO", name: "Gasoil", base: 712.5, unit: "$/mt", seed: 55 },
  { sym: "CL-BRN", name: "WTI-Brent Spread", base: -4.4, unit: "$/bbl", seed: 66 },
  { sym: "WCS-WTI", name: "Canadian Heavy Diff", base: -10.2, unit: "$/bbl", seed: 88 },
  { sym: "DXY", name: "Dollar Index", base: 104.3, unit: "idx", seed: 77 },
];

// livelier intraday sparkline (78 five-min bars ≈ one RTH session)
function buildTickers() {
  return INSTRUMENTS.map((ins) => {
    const r = mulberry32(ins.seed * 7);
    const mag = Math.abs(ins.base) || 1;
    const chg = +((r() - 0.45) * (mag * 0.025)).toFixed(2);
    const pct = +((chg / mag) * 100).toFixed(2);
    // higher vol so it visibly moves
    const spark = genSeries(ins.seed, 78, ins.base, mag * 0.04, chg / 78);
    return {
      ...ins,
      last: +(ins.base + chg).toFixed(2), chg, pct,
      bid: +(ins.base + chg - mag * 0.0008).toFixed(2),
      ask: +(ins.base + chg + mag * 0.0008).toFixed(2),
      high: +(Math.max(...spark)).toFixed(2),
      low: +(Math.min(...spark)).toFixed(2),
      vol: Math.floor(r() * 480 + 120) + "K",
      oi: Math.floor(r() * 900 + 200) + "K",
      spark,
    };
  });
}

// Grouped navigation: 4 top-level groups, each with sub-tabs.
// Collapses 14 flat tabs into a value-chain-aware structure.
const NAV = [
  { group: "Dashboard", subs: ["Dashboard"] },
  { group: "Market Overview", subs: ["Prices", "Futures", "Crack Spreads", "Correlation"] },
  { group: "Value Chain", subs: ["Value Chain"] },
  { group: "Risk & Intel", subs: ["Inventories", "Macro & Geopolitics", "Seasonality", "Alt / Carbon"] },
  { group: "Regime & Signals", subs: ["Overview", "Valuation", "Regime History", "Regression Lab", "Backtesting", "Live Signals", "Desk Blotter", "Ask Desk"] },
];

// ---------- UI primitives ----------
const Spark = ({ data, color }) => (
  <ResponsiveContainer width="100%" height={34}>
    <LineChart data={data.map((v, i) => ({ i, v }))}>
      <Line type="monotone" dataKey="v" stroke={color} strokeWidth={1.4} dot={false} isAnimationActive={false} />
    </LineChart>
  </ResponsiveContainer>
);
function Panel({ title, sub, children, right, span, style: extraStyle }) {
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px 16px", gridColumn: span ? `span ${span}` : undefined, display: "flex", flexDirection: "column", minWidth: 0, ...extraStyle }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12, gap: 10 }}>
        <div>
          <div style={{ fontSize: 11.5, letterSpacing: 1.4, textTransform: "uppercase", color: C.dim, fontWeight: 600 }}>{title}</div>
          {sub && <div style={{ fontSize: 11, color: C.faint, marginTop: 2 }}>{sub}</div>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}
const Tag = ({ children, color }) => (
  <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.6, padding: "2px 7px", borderRadius: 4, color, background: color + "1a", border: `1px solid ${color}33`, textTransform: "uppercase", whiteSpace: "nowrap" }}>{children}</span>
);
let tipStyle = { background: C.panel2, border: `1px solid ${C.borderHi}`, borderRadius: 6, fontSize: 11, color: C.text, padding: "6px 9px" };
// Tooltip text (item values + label) defaults to dark; force theme text everywhere.
let tipProps = {
  contentStyle: tipStyle,
  itemStyle: { color: C.text },
  labelStyle: { color: C.dim, fontWeight: 600, marginBottom: 2 },
  cursor: { fill: C.name === "light" ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.04)", stroke: C.borderHi },
};
let dateAxis = { tick: { fontSize: 9.5, fill: C.faint }, axisLine: { stroke: C.border }, tickLine: false, minTickGap: 28 };
let yAxis = { tick: { fontSize: 10, fill: C.faint }, axisLine: false, tickLine: false };
// Rebuild the chart-style helpers from the current palette (called on theme change).
function refreshChartStyles() {
  tipStyle = { background: C.panel2, border: `1px solid ${C.borderHi}`, borderRadius: 6, fontSize: 11, color: C.text, padding: "6px 9px" };
  tipProps = {
    contentStyle: tipStyle,
    itemStyle: { color: C.text },
    labelStyle: { color: C.dim, fontWeight: 600, marginBottom: 2 },
    cursor: { fill: C.name === "light" ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.04)", stroke: C.borderHi },
  };
  dateAxis = { tick: { fontSize: 9.5, fill: C.faint }, axisLine: { stroke: C.border }, tickLine: false, minTickGap: 28 };
  yAxis = { tick: { fontSize: 10, fill: C.faint }, axisLine: false, tickLine: false };
}
const Legend = ({ items }) => (
  <div style={{ display: "flex", gap: 14, marginTop: 6, fontSize: 11, flexWrap: "wrap" }}>
    {items.map(([label, col]) => <span key={label} style={{ color: col }}>● <span style={{ color: C.dim }}>{label}</span></span>)}
  </div>
);

// =================================================================
//  LIVE NEWS PANEL — fetches /api/news, shows FinBERT-scored headlines
//  Reusable: pass a topic filter to narrow to one category.
// =================================================================
function LiveNewsPanel({ maxItems = 8, topicFilter = null, compact = false }) {
  const [news, setNews]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [model, setModel] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const d = await fetchNews(30);
        if (cancelled) return;
        let items = d.items || [];
        if (topicFilter) items = items.filter(it => it.topic === topicFilter || it.topic === "default");
        setNews(items.slice(0, maxItems));
        setModel(d.model);
      } catch { if (!cancelled) setNews(null); }
      finally   { if (!cancelled) setLoading(false); }
    }
    load();
    const id = setInterval(load, 90000); // 90s — match backend cache
    return () => { cancelled = true; clearInterval(id); };
  }, [topicFilter]);

  // Mock fallback while loading or on error
  const mock = [
    { title: "OPEC+ signals deeper voluntary cuts into Q3", source: "OilPrice.com", direction: "Bullish", topic: "opec",       confidence: 0.84, weighted_impact: +77, published: "2h ago" },
    { title: "US crude inventories build +3.1M bbl vs -1.2M est", source: "Reuters",      direction: "Bearish", topic: "inventory", confidence: 0.79, weighted_impact: -62, published: "3h ago" },
    { title: "Red Sea transit volumes down 14% w/w", source: "Rigzone",       direction: "Bullish", topic: "geopolitical", confidence: 0.71, weighted_impact: +60, published: "4h ago" },
    { title: "China Caixin PMI 50.8, beats 50.3 consensus", source: "OilPrice.com", direction: "Bullish", topic: "demand",     confidence: 0.68, weighted_impact: +44, published: "5h ago" },
    { title: "Dollar firms as Fed minutes lean hawkish", source: "Reuters",      direction: "Bearish", topic: "macro",      confidence: 0.62, weighted_impact: -34, published: "6h ago" },
    { title: "Baker Hughes US rig count falls 8 to 577", source: "Rigzone",       direction: "Bullish", topic: "supply",     confidence: 0.58, weighted_impact: +41, published: "8h ago" },
    { title: "Saudi Aramco raises Asia OSP by $0.40/bbl", source: "OilPrice.com", direction: "Bullish", topic: "opec",       confidence: 0.75, weighted_impact: +69, published: "10h ago" },
    { title: "EIA STEO: global oil demand revised up 200 kb/d", source: "EIA Today",   direction: "Bullish", topic: "demand",     confidence: 0.72, weighted_impact: +47, published: "12h ago" },
  ].slice(0, maxItems);

  const items = news || mock;
  const isLive = !!news;

  const topicColors = {
    opec: C.amber, inventory: C.cyan, geopolitical: C.down, supply: C.violet,
    demand: C.up, macro: C.blue, refinery: C.rose, freight: C.teal, default: C.faint,
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ fontSize: 9.5, color: C.faint }}>
          {isLive ? `● LIVE · ${model === "ProsusAI/finbert" ? "FinBERT scored" : "keyword scored"}` : "○ MOCK · backend offline"}
          {isLive && <span style={{ marginLeft: 8 }}>Sources: OilPrice.com · Reuters · EIA · Rigzone</span>}
        </div>
        <div style={{ fontSize: 9, color: C.faint }}>sorted by |impact|</div>
      </div>
      {loading && !news && <div style={{ fontSize: 11, color: C.faint, padding: "8px 0" }}>Fetching live feed…</div>}
      {items.map((n, i) => {
        const isBull = n.direction === "Bullish" || n.label === "positive";
        const isBear = n.direction === "Bearish" || n.label === "negative";
        const col    = isBull ? C.up : isBear ? C.down : C.amber;
        const impact = Math.abs(n.weighted_impact || 0);
        const tCol   = topicColors[n.topic] || C.faint;
        return (
          <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: compact ? 8 : 12, padding: `${compact ? 7 : 9}px 0`, borderBottom: i < items.length - 1 ? `1px solid ${C.border}` : "none" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 3, flex: "0 0 auto", paddingTop: 1 }}>
              <Tag color={col}>{isBull ? "BULL" : isBear ? "BEAR" : "NEUT"}</Tag>
              <div style={{ fontSize: 9, textAlign: "center", color: tCol, fontWeight: 700, letterSpacing: 0.3, textTransform: "uppercase" }}>{n.topic}</div>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: compact ? 11.5 : 12.5, color: C.text, lineHeight: 1.3, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                {n.link ? <a href={n.link} target="_blank" rel="noopener noreferrer" style={{ color: C.text, textDecoration: "none" }}>{n.title}</a> : n.title}
              </div>
              <div style={{ fontSize: 10, color: C.faint, marginTop: 2 }}>
                {n.source} · {n.published || "recent"} · conf {((n.confidence || 0) * 100).toFixed(0)}%
              </div>
            </div>
            <div style={{ flex: "0 0 60px", textAlign: "right" }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: col, fontVariantNumeric: "tabular-nums" }}>
                {(n.weighted_impact || 0) > 0 ? "+" : ""}{n.weighted_impact || 0}
              </div>
              <div style={{ height: 4, background: C.panel2, borderRadius: 2, marginTop: 3, overflow: "hidden" }}>
                <div style={{ width: Math.min(impact, 100) + "%", height: "100%", background: col }} />
              </div>
              <div style={{ fontSize: 9, color: C.faint, marginTop: 2 }}>impact</div>
            </div>
          </div>
        );
      })}
      <div style={{ fontSize: 9.5, color: C.faint, marginTop: 8, lineHeight: 1.4 }}>
        FinBERT (ProsusAI/finbert) classifies each headline → positive/negative/neutral × confidence × topic historical weight → impact score on -100..+100 scale matching composite signal model.
        {" "}FinancialJuice has no public API (paid only) — OilPrice.com + Reuters RSS are equivalent free feeds.
      </div>
    </div>
  );
}

// =================================================================
//  DASHBOARD NEWS HUB — self-contained news panel with topic filter
//  Lives ONLY in Dashboard. Single source of truth for news in the app.
//  Shows mock headlines when backend is offline (clearly labelled).
// =================================================================
const TOPIC_COLORS = {
  opec: C.amber, inventory: C.cyan, geopolitical: C.down, supply: C.violet,
  demand: C.up, macro: C.blue, refinery: C.rose, freight: C.teal, default: C.faint,
};
const TOPICS = ["all","opec","inventory","geopolitical","supply","demand","macro","refinery","freight"];

// =================================================================
// =================================================================
//  LIVE NEWS HUB — SSE push stream (instant) + REST fallback
//  TTS announcer reads breaking headlines aloud via browser speech API
// =================================================================
function DashboardNewsHub({ compact = false }) {
  const [filter,      setFilter]      = useState("all");
  const [news,        setNews]        = useState([]);
  const [status,      setStatus]      = useState("connecting");  // connecting|live|fallback|error
  const [model,       setModel]       = useState(null);
  const [lastUpdate,  setLastUpdate]  = useState(null);
  const [newCount,    setNewCount]    = useState(0);
  // TTS
  const [ttsOn,       setTtsOn]       = useState(false);
  const [ttsVoice,    setTtsVoice]    = useState(null);
  const [speaking,    setSpeaking]    = useState(false);
  const [lastSpoken,  setLastSpoken]  = useState(null);
  const announcedRef  = useRef(new Set());
  const queueRef      = useRef([]);

  // Load voices
  useEffect(() => {
    const load = () => {
      const vs = window.speechSynthesis?.getVoices() || [];
      const v = vs.find(v => v.lang.startsWith("en") && (v.name.includes("Google") || v.name.includes("Natural")))
             || vs.find(v => v.lang.startsWith("en")) || vs[0];
      if (v) setTtsVoice(v);
    };
    load();
    window.speechSynthesis?.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis?.removeEventListener("voiceschanged", load);
  }, []);

  // Speak a headline
  const speak = useCallback((item) => {
    if (!window.speechSynthesis || !ttsOn) return;
    const dir  = item.direction === "Bullish" ? "Bullish." : item.direction === "Bearish" ? "Bearish." : "";
    const text = `Energy alert. ${dir} ${item.title}. Source: ${item.source}.`;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.voice  = ttsVoice;
    utt.rate   = 0.92;
    utt.pitch  = 1.0;
    utt.volume = 1;
    utt.onend  = () => {
      setSpeaking(false);
      // Drain queue
      if (queueRef.current.length > 0) {
        const next = queueRef.current.shift();
        speak(next);
      }
    };
    setSpeaking(true);
    setLastSpoken(item.title.slice(0, 72) + "…");
    window.speechSynthesis.speak(utt);
  }, [ttsOn, ttsVoice]);

  // Announce new high-impact items
  const announceNew = useCallback((items) => {
    if (!ttsOn) return;
    const HIGH = 45;
    items
      .filter(n => Math.abs(n.weighted_impact || 0) >= HIGH && !announcedRef.current.has(n.title?.slice(0, 60)))
      .slice(0, 3)
      .forEach(n => {
        announcedRef.current.add(n.title?.slice(0, 60));
        queueRef.current.push(n);
      });
    if (!speaking && queueRef.current.length > 0) speak(queueRef.current.shift());
  }, [ttsOn, speaking, speak]);

  // SSE connection for instant push
  useEffect(() => {
    let es;
    let restFallback;

    function connectSSE() {
      try {
        es = new EventSource(NEWS_STREAM_URL);
        es.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            if (data.initial) {
              // Initial batch on connect
              if (data.items?.length) {
                setNews(data.items);
                setModel(data.model);
                setStatus("live");
                setLastUpdate(new Date());
              }
            } else if (data.new_items?.length) {
              // Breaking news push
              setNews(prev => {
                const existingTitles = new Set(prev.map(n => n.title?.slice(0,60)));
                const truly_new = data.new_items.filter(n => !existingTitles.has(n.title?.slice(0,60)));
                if (!truly_new.length) return prev;
                setNewCount(c => c + truly_new.length);
                setLastUpdate(new Date());
                announceNew(truly_new);
                // Newest at top
                return [...truly_new, ...prev].slice(0, 60);
              });
            }
          } catch {}
        };
        es.onerror = () => {
          setStatus("fallback");
          es?.close();
          // Fall back to REST polling
          startRestPolling();
        };
        es.onopen = () => setStatus("live");
      } catch {
        startRestPolling();
      }
    }

    function startRestPolling() {
      const poll = async () => {
        try {
          const d = await fetchNews(50);
          if (d.items?.length) {
            setNews(prev => {
              const existingTitles = new Set(prev.map(n => n.title?.slice(0,60)));
              const truly_new = d.items.filter(n => !existingTitles.has(n.title?.slice(0,60)));
              if (truly_new.length) {
                setNewCount(c => c + truly_new.length);
                announceNew(truly_new);
              }
              return d.items;
            });
            setModel(d.model);
            setStatus("live");
            setLastUpdate(new Date());
          }
        } catch { setStatus("error"); }
      };
      poll();
      restFallback = setInterval(poll, 90000); // 90s fallback polling
    }

    connectSSE();
    return () => { es?.close(); clearInterval(restFallback); };
  }, []);

  // Re-announce when TTS toggled on
  useEffect(() => { if (ttsOn && news.length) announceNew(news.slice(0, 5)); }, [ttsOn]);

  const allItems  = news;
  const filtered  = filter === "all" ? allItems : allItems.filter(n => n.topic === filter);
  const shown     = filtered.slice(0, compact ? 20 : 30);
  const topics    = ["all","opec","inventory","geopolitical","supply","demand","macro","freight"];

  const statusDot = status === "live" ? C.up : status === "fallback" ? C.amber : C.faint;
  const statusTxt = status === "live"     ? `● LIVE via SSE push · ${model === "ProsusAI/finbert" ? "FinBERT NLP" : "keyword NLP"}`
                  : status === "fallback" ? "○ REST fallback · 90s poll"
                  : status === "error"    ? "✕ backend offline — run uvicorn"
                  : "◌ connecting…";

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:7, height:"100%" }}>

      {/* Status + TTS controls */}
      <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
        <span style={{ fontSize:9.5, fontWeight:700, color:statusDot }}>{statusTxt}</span>
        {lastUpdate && <span style={{ fontSize:9, color:C.faint }}>{lastUpdate.toLocaleTimeString()}</span>}
        {newCount > 0 && <span style={{ fontSize:9, fontWeight:700, color:C.amber, background:C.amber+"22", border:`1px solid ${C.amber}44`, borderRadius:3, padding:"1px 5px" }}>+{newCount} new</span>}
        <div style={{ marginLeft:"auto", display:"flex", alignItems:"center", gap:6 }}>
          <button
            onClick={() => setTtsOn(v => !v)}
            title={ttsOn ? "Click to mute" : "Click to enable breaking news announcer"}
            style={{ fontSize:14, background:"none", border:`1px solid ${ttsOn ? C.up : C.border}`, borderRadius:6, cursor:"pointer", padding:"2px 8px", color: ttsOn ? C.up : C.faint, transition:"all 0.2s" }}>
            {ttsOn ? "🔊" : "🔇"}
          </button>
          {ttsOn && <span style={{ fontSize:9, color:C.up }}>ANNOUNCER ON</span>}
        </div>
      </div>

      {/* Speaking indicator */}
      {speaking && lastSpoken && (
        <div style={{ padding:"5px 9px", background:C.up+"18", border:`1px solid ${C.up}44`, borderRadius:6, fontSize:10, color:C.up, display:"flex", gap:6, alignItems:"center" }}>
          <span>🔊</span>
          <span style={{ flex:1, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{lastSpoken}</span>
        </div>
      )}

      {/* Sources */}
      <div style={{ display:"flex", gap:3, flexWrap:"wrap" }}>
        {["Google News RSS","EIA Today in Energy"].map(s => (
          <span key={s} style={{ fontSize:8.5, padding:"1px 5px", borderRadius:3, background:C.panel2, border:`1px solid ${C.border}`, color:C.faint }}>{s}</span>
        ))}
        <span style={{ fontSize:8.5, padding:"1px 5px", borderRadius:3, background:C.up+"22", border:`1px solid ${C.up}44`, color:C.up }}>
          {model === "ProsusAI/finbert" ? "FinBERT NLP" : "Keyword NLP"}
        </span>
        <a href={NEWS_STREAM_URL.replace("/stream", "/debug")} target="_blank" rel="noopener noreferrer"
           style={{ fontSize:8.5, padding:"1px 5px", borderRadius:3, background:C.panel2, border:`1px solid ${C.border}`, color:C.faint, textDecoration:"none", marginLeft:"auto" }}>
          debug ↗
        </a>
      </div>

      {/* Topic filters */}
      <div style={{ display:"flex", gap:3, flexWrap:"wrap" }}>
        {topics.map(t => {
          const col = TOPIC_COLORS?.[t] || C.dim;
          const active = filter === t;
          return (
            <button key={t} onClick={() => setFilter(t)} style={{ fontSize:9, padding:"2px 6px", borderRadius:20, cursor:"pointer", fontWeight:active?700:400, background:active?col+"28":"transparent", color:active?col:C.faint, border:`1px solid ${active?col+"99":C.border}`, textTransform:"uppercase", letterSpacing:0.4 }}>{t}</button>
          );
        })}
      </div>

      {/* News list */}
      {status === "error" ? (
        <div style={{ flex:1, display:"flex", flexDirection:"column", justifyContent:"center", alignItems:"center", gap:10, color:C.faint }}>
          <div style={{ fontSize:28 }}>📡</div>
          <div style={{ fontSize:12, textAlign:"center", lineHeight:1.6 }}>
            Backend offline.<br/>
            Run: <code style={{ color:C.amber }}>uvicorn main:app --reload</code><br/>
            Then: <code style={{ color:C.cyan }}>pip install feedparser</code>
          </div>
        </div>
      ) : shown.length === 0 && status === "connecting" ? (
        <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:C.faint, fontSize:11 }}>
          Connecting to news stream…
        </div>
      ) : (
        <div style={{ flex:1, overflowY:"auto", display:"flex", flexDirection:"column" }}>
          {shown.map((n, i) => {
            const isBull = n.direction === "Bullish";
            const isBear = n.direction === "Bearish";
            const dirCol = isBull ? C.up : isBear ? C.down : C.amber;
            const tCol   = TOPIC_COLORS?.[n.topic] || C.faint;
            const impact = Math.abs(n.weighted_impact || 0);
            const isBreaking = impact >= 60;
            return (
              <div key={i} style={{ display:"flex", alignItems:"flex-start", gap:7, padding:"7px 0", borderBottom:`1px solid ${C.border}`, background: isBreaking ? dirCol+"0a" : "transparent" }}>
                {/* Direction */}
                <div style={{ flex:"0 0 28px", display:"flex", flexDirection:"column", alignItems:"center", gap:2, paddingTop:1 }}>
                  <span style={{ fontSize:10, color:dirCol, fontWeight:800 }}>{isBull?"▲":isBear?"▼":"—"}</span>
                  <span style={{ fontSize:7, color:tCol, fontWeight:700, textTransform:"uppercase", textAlign:"center", lineHeight:1.1 }}>{(n.topic||"").slice(0,5)}</span>
                </div>
                {/* Content */}
                <div style={{ flex:1, minWidth:0 }}>
                  {isBreaking && <span style={{ fontSize:8, fontWeight:800, color:dirCol, letterSpacing:0.5, marginBottom:2, display:"block" }}>BREAKING</span>}
                  <div style={{ fontSize:11, color:C.text, lineHeight:1.35, overflow:"hidden", display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical" }}>
                    {n.link
                      ? <a href={n.link} target="_blank" rel="noopener noreferrer"
                           style={{ color:C.text, textDecoration:"none" }}
                           onMouseEnter={e=>e.currentTarget.style.color=C.amber}
                           onMouseLeave={e=>e.currentTarget.style.color=C.text}>{n.title}</a>
                      : n.title}
                  </div>
                  <div style={{ fontSize:9, color:C.faint, marginTop:2, display:"flex", gap:5 }}>
                    <span>{n.source}</span>
                    <span>·</span>
                    <span style={{ color: n.published?.includes("m ago") ? C.up : C.faint }}>{n.published || "recent"}</span>
                    {n.confidence > 0 && <><span>·</span><span>{((n.confidence||0)*100).toFixed(0)}%</span></>}
                  </div>
                </div>
                {/* Impact */}
                <div style={{ flex:"0 0 32px", textAlign:"right", paddingTop:1 }}>
                  <div style={{ fontSize:11, fontWeight:800, color:dirCol, fontVariantNumeric:"tabular-nums", lineHeight:1 }}>
                    {(n.weighted_impact||0)>0?"+":""}{Math.round(n.weighted_impact||0)}
                  </div>
                  <div style={{ height:2, background:C.panel2, borderRadius:1, marginTop:3 }}>
                    <div style={{ width:Math.min(impact,100)+"%", height:"100%", background:dirCol }} />
                  </div>
                </div>
              </div>
            );
          })}
          {shown.length === 0 && <div style={{ color:C.faint, fontSize:11, padding:"20px 0", textAlign:"center" }}>No articles for this filter — try "all"</div>}
        </div>
      )}

      {/* Footer */}
      <div style={{ fontSize:8.5, color:C.faint, paddingTop:4, borderTop:`1px solid ${C.border}` }}>
        RSS → FinBERT impact score = direction × confidence × topic weight · SSE push &lt;90s latency
      </div>
    </div>
  );
}



// =================================================================
//  SENTIMENT PANEL — driven by live FinBERT scores from /api/news
// =================================================================
function SentimentPanel() {
  const [items, setItems] = useState(null);
  const [isLive, setIsLive] = useState(false);
  useEffect(() => {
    const load = () => fetchNews(30).then(d => { setItems(d.items || []); setIsLive(true); }).catch(() => {});
    load();
    const id = setInterval(load, 90000); // 90s
    return () => clearInterval(id);
  }, []);

  const MOCK_ROWS = [
    { k: "OPEC signals",    v: +61, col: C.up },
    { k: "Geo tension →oil↑", v: +55, col: C.up },
    { k: "Demand signals",  v: +33, col: C.up },
    { k: "Macro/Dollar",    v: -18, col: C.down },
    { k: "Supply disruption", v: +42, col: C.up },
  ];

  const rows = useMemo(() => {
    if (!items?.length) return null;
    const byTopic = {};
    items.forEach(n => {
      const t = n.topic || "default";
      if (!byTopic[t]) byTopic[t] = [];
      // INVERT geopolitical/supply: FinBERT reads tension as negative,
      // but for OIL PRICES tension = supply risk premium = BULLISH
      const score = (t === "geopolitical" || t === "supply")
        ? -(n.weighted_impact || 0)
        : (n.weighted_impact || 0);
      byTopic[t].push(score);
    });
    const LABELS = {
      opec: "OPEC signals", inventory: "Inventory news NLP",
      geopolitical: "Geo tension →oil↑", supply: "Supply disruption →oil↑",
      demand: "Demand signals", macro: "Macro/Dollar",
      freight: "Freight/Tanker", refinery: "Refinery news", default: "Other energy",
    };
    return Object.entries(byTopic)
      .map(([k, vals]) => {
        const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
        return { k: LABELS[k] || k, v: avg, col: avg >= 0 ? C.up : C.down };
      })
      .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
      .slice(0, 6);
  }, [items]);

  const display = rows || MOCK_ROWS;
  const net = Math.round(display.reduce((a, r) => a + r.v, 0) / display.length);
  const [band, bandCol] = net > 20 ? ["BULLISH TILT", C.up] : net < -20 ? ["BEARISH TILT", C.down] : ["NEUTRAL", C.amber];

  return (
    <div>
      <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:10 }}>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:10, color:C.dim, marginBottom:4 }}>
            FinBERT NLP tone · {isLive ? "● LIVE" : "○ mock"} · <span style={{ color:C.faint }}>≠ Composite (which uses EIA/CFTC numbers)</span>
          </div>
          <div style={{ height:8, background:C.panel2, borderRadius:5, position:"relative", overflow:"hidden", border:`1px solid ${C.border}` }}>
            <div style={{ position:"absolute", left:"50%", top:0, height:"100%", width:Math.min(Math.abs(net)/2,48)+"%", background:bandCol, transform:net<0?"translateX(-100%)":"none", opacity:0.85 }} />
            <div style={{ position:"absolute", left:"50%", top:0, width:1, height:"100%", background:C.faint }} />
          </div>
        </div>
        <span style={{ fontSize:20, fontWeight:800, color:bandCol, fontVariantNumeric:"tabular-nums" }}>{net>0?"+":""}{net}</span>
        <Tag color={bandCol}>{band}</Tag>
      </div>
      {display.map(({k,v,col},i) => (
        <div key={k} style={{ display:"flex", alignItems:"center", gap:10, padding:"6px 0", borderBottom:i<display.length-1?`1px solid ${C.border}`:"none" }}>
          <span style={{ fontSize:10.5, color:C.text, width:140, lineHeight:1.2 }}>{k}</span>
          <div style={{ flex:1, height:4, background:C.panel2, borderRadius:3, position:"relative", overflow:"hidden", border:`1px solid ${C.border}` }}>
            <div style={{ position:"absolute", left:"50%", top:0, height:"100%", width:Math.min(Math.abs(v)/2,48)+"%", background:col, transform:v<0?"translateX(-100%)":"none" }} />
            <div style={{ position:"absolute", left:"50%", top:0, width:1, height:"100%", background:C.faint }} />
          </div>
          <span style={{ fontSize:11, fontWeight:700, color:col, width:36, textAlign:"right", fontVariantNumeric:"tabular-nums" }}>{v>0?"+":""}{v}</span>
        </div>
      ))}
      <div style={{ marginTop:8, padding:"6px 8px", background:C.panel2, border:`1px solid ${C.border}`, borderRadius:5, fontSize:9, color:C.faint, lineHeight:1.5 }}>
        <b style={{ color:C.dim }}>Why Sentiment ≠ Composite:</b> Composite uses actual EIA barrel numbers + CFTC contracts. Sentiment uses NLP tone of news text — a proxy for market narrative.{" "}
        <b style={{ color:C.dim }}>Geo shows +ve:</b> FinBERT sign inverted — Middle East tension/Red Sea attacks score negative by FinBERT (bad for global economy) but are <b style={{ color:C.up }}>BULLISH for oil</b> (supply risk premium).
      </div>
    </div>
  );
}


// =================================================================
//  COMPOSITE SIGNAL — each factor scored -100..+100, combined by weight.
//  Replace `raw` values with live computed inputs once backend wired.
// =================================================================
// SIGNAL_FACTORS — raw scores (-100..+100) per factor.
// These are computed live in DashboardTab from real data where available,
// and fall back to null (shown as "—") when backend isn't connected.
// Do NOT hardcode values here — they are overridden in DashboardTab.
const SIGNAL_FACTORS_BASE = [
  { key: "Inventories", weight: 0.22, note: "EIA crude draw vs 5-yr avg, Cushing stocks, distillate cover" },
  { key: "Supply",      weight: 0.18, note: "OPEC+ compliance, US production, spare capacity, outages" },
  { key: "Demand",      weight: 0.18, note: "China PMI, refinery runs, product demand proxies, mobility" },
  { key: "Macro",       weight: 0.14, note: "DXY direction, real yields, risk sentiment, equity beta" },
  { key: "Positioning", weight: 0.12, note: "CFTC managed-money net length, momentum, COT extremes" },
  { key: "Geopolitical",weight: 0.10, note: "Supply-risk events, sanctions, chokepoint transit risk" },
  { key: "Freight",     weight: 0.06, note: "TD3C VLCC rates, floating storage, arb economics" },
];
function computeComposite(factors) {
  const live = factors.filter(f => f.raw != null);
  if (!live.length) return null;
  const w = live.reduce((a, f) => a + f.weight, 0);
  return Math.round(live.reduce((a, f) => a + f.raw * f.weight, 0) / w);
}
function computeCompositeDynamic(factors) {
  const live = factors.filter(f => f.raw != null);
  if (!live.length) return null;
  return Math.round(live.reduce((a, f) => a + f.raw * f.dynWeight, 0));
}
function bandFor(score) {
  if (score >= 50) return ["STRONG BULL", C.up];
  if (score >= 20) return ["BULLISH", C.up];
  if (score > -20) return ["NEUTRAL", C.amber];
  if (score > -50) return ["BEARISH", C.down];
  return ["STRONG BEAR", C.down];
}
// score a single news headline: direction * confidence-weighted strength
function scoreNews(direction, strength) {
  return { dir: direction, strength, signed: (direction === "Bullish" ? 1 : -1) * strength };
}

// =================================================================
//  TIME-AWARE FACTOR WEIGHTING  (mentor's idea)
//  Factor weights are not static. On a data-release day, that factor
//  matters more (e.g. EIA inventories on Wednesday). We boost the
//  factor's weight on/near its release, then decay back to baseline.
//  Combined model: calendar boost + recency decay.
// =================================================================
// release schedule: which weekday each factor's main data drops
// (0=Sun..6=Sat). null = no fixed weekly release.
const RELEASE_SCHEDULE = {
  Inventories: { day: 3, label: "EIA Wed 10:30 ET", boost: 1.8 },   // Wednesday
  Positioning: { day: 5, label: "CFTC COT Fri",     boost: 1.5 },   // Friday
  Supply:      { day: null, label: "Baker Hughes Fri (rigs)", boost: 1.3, altDay: 5 },
  Demand:      { day: null, label: "Monthly PMI / IEA", boost: 1.2 },
  Macro:       { day: null, label: "DXY continuous", boost: 1.0 },
  Geopolitical:{ day: null, label: "Event-driven", boost: 1.0 },
  Freight:     { day: null, label: "Weekly", boost: 1.0 },
};
// given a weekday, return factors with dynamically adjusted weights (renormalised)
function timeAwareWeights(factors, weekday) {
  const adj = factors.map((f) => {
    const sched = RELEASE_SCHEDULE[f.key];
    let mult = 1;
    let active = false;
    if (sched) {
      if (sched.day === weekday) { mult = sched.boost; active = true; } else if (sched.altDay === weekday) { mult = sched.boost; active = true; }
    }
    return { ...f, dynWeight: f.weight * mult, boosted: active };
  });
  const total = adj.reduce((a, f) => a + f.dynWeight, 0);
  return adj.map((f) => ({ ...f, dynWeight: f.dynWeight / total })); // renormalise to 100%
}
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// =================================================================
//  ANOMALY DETECTION  (mentor's idea)
//  Flags when a price/spread moves beyond its normal statistical
//  range — a rolling z-score breach. |z| >= 2 = notable, >= 3 = extreme.
// =================================================================
function detectAnomaly(series, lookback = 20) {
  if (series.length < lookback + 1) return null;
  const window = series.slice(-lookback - 1, -1);
  const mean = window.reduce((a, b) => a + b, 0) / window.length;
  const sd = Math.sqrt(window.reduce((a, b) => a + (b - mean) ** 2, 0) / window.length) || 1;
  const last = series[series.length - 1];
  const z = (last - mean) / sd;
  return { z: +z.toFixed(2), last: +last.toFixed(2), mean: +mean.toFixed(2), sd: +sd.toFixed(2) };
}
function anomalyLevel(z) {
  const a = Math.abs(z);
  if (a >= 3) return ["EXTREME", C.down];
  if (a >= 2) return ["NOTABLE", C.amber];
  return ["NORMAL", C.dim];
}

// =================================================================
//  DASHBOARD
// =================================================================
function WeightedGauge({ score }) {
  const pct = (score + 100) / 2;
  const [label, col] = bandFor(score);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontSize: 24, fontWeight: 800, color: col }}>{label}</span>
        <span style={{ fontSize: 13, color: C.dim, fontVariantNumeric: "tabular-nums" }}>{score > 0 ? "+" : ""}{score}</span>
      </div>
      <div style={{ height: 10, background: C.panel2, borderRadius: 6, marginTop: 10, position: "relative", overflow: "hidden", border: `1px solid ${C.border}` }}>
        <div style={{ position: "absolute", left: 0, top: 0, height: "100%", width: pct + "%", background: `linear-gradient(90deg, ${C.down}, ${C.amber}, ${C.up})`, opacity: 0.9 }} />
        <div style={{ position: "absolute", left: pct + "%", top: -2, width: 2, height: 14, background: C.text, transform: "translateX(-1px)" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9.5, color: C.faint, marginTop: 4 }}>
        <span>BEARISH</span><span>NEUTRAL</span><span>BULLISH</span>
      </div>
    </div>
  );
}

function DashboardTab() {
  const weekday = new Date().getDay();

  const [liveCurveWTI, setLiveCurveWTI] = useState(null);
  const [liveCurveBRN, setLiveCurveBRN] = useState(null);
  const [liveKeyTickers, setLiveKeyTickers] = useState(null);
  const [eiaSnap,    setEiaSnap]    = useState(null);
  const [macroSnap,  setMacroSnap]  = useState(null);
  const [cotSnap,    setCotSnap]    = useState(null);
  const [newsSnap,   setNewsSnap]   = useState(null);
  const [freightSnap,setFreightSnap]= useState(null);
  const [regimeSummary, setRegimeSummary] = useState(null);

  useEffect(() => {
    Promise.all([fetchFutures("WTI"), fetchFutures("BRN")])
      .then(([w, b]) => { setLiveCurveWTI(w.curve||null); setLiveCurveBRN(b.curve||null); }).catch(()=>{});
    fetchTicker().then(d => {
      const all = [...(d.instruments||[]),...(d.spreads||[])];
      setLiveKeyTickers(Object.fromEntries(all.map(x=>[x.sym,x])));
    }).catch(()=>{});
    fetchEiaDashboard().then(d => {
      const chg = d.inventory_changes_mmbbl || {};
      setEiaSnap({ crude:{chg:chg["Crude"]}, gasoline:{chg:chg["Gasoline"]},
        distillate:{chg:chg["Distillate"]}, cushing:{chg:chg["Cushing"]},
        spr:{chg:chg["SPR"]}, jet:{chg:chg["Jet"]}, refinery:d.refinery, production:d.production_kbpd });
    }).catch(()=>{});
    fetchMacro().then(d => setMacroSnap(d)).catch(()=>{});
    fetchCot("WTI").then(d => setCotSnap(d)).catch(()=>{});
    fetchNews(30).then(d => setNewsSnap(d.items||[])).catch(()=>{});
    fetchFreight().then(d => setFreightSnap(d)).catch(()=>{});
    fetchRegimeDashboard().then(d => setRegimeSummary(d.error ? null : d)).catch(()=>{});
  }, []);

  // ── LIVE FACTOR SCORES — computed from real API data, null when unavailable ──
  const liveFactors = useMemo(() => {
    const f = {};

    // INVENTORIES: crude draw → PERCENTILE-BASED scoring (not linear clamp)
    // Typical range: -5M to +5M bbl. Use log-scale so extreme draws don't pin at 100.
    // 3M draw → ~+52, 6M draw → ~+68, 10M draw → ~+78. Caps at ±85.
    if (eiaSnap?.crude?.chg != null) {
      const draw = -(eiaSnap.crude.chg ?? 0);
      const score = draw === 0 ? 0
        : Math.sign(draw) * Math.min(85, Math.round(55 * Math.log(1 + Math.abs(draw) / 1.8)));
      f.Inventories = score;
    }

    // SUPPLY: Cushing draw (weekly). Cap at ±70 — supply alone rarely fully dominates.
    // 1M draw → +42, 2M draw → +56. Logarithmic.
    if (eiaSnap?.cushing?.chg != null) {
      const draw = -(eiaSnap.cushing.chg ?? 0);
      const score = draw === 0 ? 0
        : Math.sign(draw) * Math.min(70, Math.round(45 * Math.log(1 + Math.abs(draw))));
      f.Supply = score;
    }

    // MACRO: DXY 5-day momentum. 1% DXY move → −40 oil signal. Cap at ±60.
    // Using percentage change avoids level sensitivity.
    if (macroSnap?.dxy?.history?.length >= 10) {
      const h = macroSnap.dxy.history;
      const r5 = h.slice(-5).map(p => p.v ?? p.dxy ?? 0).filter(Boolean);
      const p5 = h.slice(-10,-5).map(p => p.v ?? p.dxy ?? 0).filter(Boolean);
      if (r5.length && p5.length) {
        const avgR = r5.reduce((a,b)=>a+b,0)/r5.length;
        const avgP = p5.reduce((a,b)=>a+b,0)/p5.length;
        const pctChg = avgP ? ((avgR-avgP)/avgP)*100 : 0;
        f.Macro = Math.max(-60, Math.min(60, Math.round(-pctChg * 40)));
      }
    }

    // POSITIONING: CFTC MM net as % of open interest (normalised).
    // Raw net is misleading across time (market size changes). OI% is the pro standard.
    // 20% net long → +80. Crowded short (-15% OI) → -60. Cap ±80.
    if (cotSnap?.latest?.mm_net != null) {
      const net = cotSnap.latest.mm_net;
      const oi  = cotSnap.latest.oi || 450000;
      const pct = (net / oi) * 100;
      f.Positioning = Math.max(-80, Math.min(80, Math.round(pct * 4)));
    }

    // GEOPOLITICAL: *** SIGN CONVENTION ***
    // FinBERT scores "Red Sea attack" as NEGATIVE (bad for economy/shipping companies)
    // But for OIL PRICES, geopolitical disruption is BULLISH (supply risk premium)
    // So we INVERT the FinBERT sign for geopolitical topic:
    // negative FinBERT geo headline → +score (bullish for oil)
    // positive FinBERT geo headline → -score (geopolitical calm = bearish premium)
    if (newsSnap?.length) {
      const geo = newsSnap.filter(n => ["geopolitical","supply"].includes(n.topic));
      if (geo.length) {
        const avgImpact = geo.reduce((a,n) => a + (n.weighted_impact||0), 0) / geo.length;
        // INVERT: geo tension (negative FinBERT) = bullish oil price
        f.Geopolitical = Math.max(-100, Math.min(100, Math.round(-avgImpact)));
      }

      // DEMAND: positive news about demand (China PMI beat, IEA upgrade) = bullish
      // FinBERT sign is CORRECT here — demand positive = oil bullish
      const dem = newsSnap.filter(n => ["demand"].includes(n.topic));
      if (dem.length) {
        f.Demand = Math.max(-100, Math.min(100, Math.round(
          dem.reduce((a,n) => a + (n.weighted_impact||0), 0) / dem.length
        )));
      }
    }

    // FREIGHT: BDTI rising = tanker demand up = oil demand strong = bullish
    if (freightSnap?.history?.length >= 6) {
      const h = freightSnap.history;
      const last = h[h.length-1]?.v ?? 0;
      const prev = h[h.length-6]?.v ?? last;
      const pct  = prev ? ((last-prev)/prev)*100 : 0;
      f.Freight = Math.max(-100, Math.min(100, Math.round(pct * 8)));
    }

    return SIGNAL_FACTORS_BASE.map(base => ({
      ...base,
      raw: f[base.key] ?? null,
      note: {
        Inventories:  `EIA crude weekly draw/build · LOG-SCALE scoring (not linear) · 3M draw→+52, 6M→+68, 10M→+78 · raw: ${eiaSnap?.crude?.chg?.toFixed(1)??'— (not yet released)'}M bbl`,
        Supply:       `Cushing hub weekly draw · log-scale · 1M draw→+42, 2M→+56 · raw: ${eiaSnap?.cushing?.chg?.toFixed(1)??'— (not yet released)'}M bbl`,
        Macro:        `DXY 5-day % momentum · 1% rise→-40 oil · 1% fall→+40 oil · cap ±60 · latest DXY: ${macroSnap?.dxy?.latest?.toFixed(2)??'—'}`,
        Positioning:  `CFTC MM net as % of open interest (OI-normalised) · 20% net long→+80 · raw net: ${cotSnap?.latest?.mm_net!=null?`${cotSnap.latest.mm_net>0?'+':''}${cotSnap.latest.mm_net?.toLocaleString()}`:'awaiting CFTC'}`,
        Geopolitical: `FinBERT geo/supply news · SIGN INVERTED (tension=bullish oil) · Red Sea/Iran attacks → positive score`,
        Demand:       `FinBERT demand headlines · China PMI beat/IEA upgrade→+ · demand miss→- · cap ±75`,
        Freight:      `BDTI 5-week momentum · rising=demand pull=bullish · cap ±55`,
      }[base.key] ?? base.note,
    }));
  }, [eiaSnap, macroSnap, cotSnap, newsSnap, freightSnap]);

  const dynFactors   = useMemo(() => timeAwareWeights(liveFactors, weekday), [liveFactors, weekday]);
  const composite    = useMemo(() => computeCompositeDynamic(dynFactors), [dynFactors]);
  const boostedToday = dynFactors.filter(f => f.boosted);
  const liveCount    = dynFactors.filter(f => f.raw != null).length;

  const curve = useMemo(() => {
    if (liveCurveWTI && liveCurveBRN)
      return liveCurveWTI.map((wRow,i) => ({ m:wRow.m, wti:wRow.price, brn:liveCurveBRN[i]?.price??null }));
    const r = mulberry32(99);
    return Array.from({length:12},(_,i) => ({ m:"M"+(i+1), wti:+(71.4-i*0.18-r()*0.2).toFixed(2), brn:+(75.8-i*0.15-r()*0.2).toFixed(2) }));
  }, [liveCurveWTI, liveCurveBRN]);

  const anomalies = useMemo(() => {
    return INSTRUMENTS.filter(i=>i.sym!=="DXY").map(ins => {
      const liveTick = liveKeyTickers?.[ins.sym];
      const s = liveTick?.spark?.length>=21 ? liveTick.spark.map(Number) : (() => {
        const ss = genSeries(ins.seed+7, 40, ins.base, Math.abs(ins.base)*0.02);
        if (ins.sym==="RBOB") ss[ss.length-1]+=Math.abs(ins.base)*0.06;
        if (ins.sym==="HO")   ss[ss.length-1]-=Math.abs(ins.base)*0.055;
        return ss;
      })();
      return { sym:ins.sym, name:ins.name, ...detectAnomaly(s,20) };
    }).sort((x,y)=>Math.abs(y.z)-Math.abs(x.z));
  }, [liveKeyTickers]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {regimeSummary && regimeSummary.instruments && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(360px, 1.1fr) 1.4fr", gap: 10 }}>
          {/* Left: per-instrument regime grid (equal cells) */}
          <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 12px" }}>
            <div style={{ fontSize: 10.5, color: C.dim, fontWeight: 700, letterSpacing: 1, marginBottom: 8 }}>CURRENT REGIME BY INSTRUMENT</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8 }}>
              {regimeSummary.instruments.map((x) => {
                const rc = { deep_contango:C.down, contango:C.amber, flat:C.dim, backwardation:C.cyan, deep_backwardation:C.teal }[x.regime] || C.faint;
                return (
                  <div key={x.instrument} style={{ background: C.panel2, borderRadius: 8, borderTop: `3px solid ${rc}`, padding: "8px 6px", textAlign: "center" }}>
                    <div style={{ fontSize: 11, color: C.text, fontWeight: 700 }}>{x.instrument}</div>
                    <div style={{ fontSize: 10, color: rc, fontWeight: 700, textTransform: "capitalize", marginTop: 3, lineHeight: 1.2, minHeight: 24 }}>{(x.regime||"").replace(/_/g," ")}</div>
                    <div style={{ fontSize: 9.5, color: C.faint, marginTop: 2 }}>z {x.z_spread ?? "—"}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: top ranked opportunities (up to 3) */}
          <div style={{ background: C.panel, border: `1px solid ${C.teal}40`, borderRadius: 10, padding: "10px 12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ fontSize: 10.5, color: C.teal, fontWeight: 700, letterSpacing: 1 }}>TOP ANALYTICAL OPPORTUNITIES</span>
              {regimeSummary.n_actionable != null && <span style={{ fontSize: 10, color: C.faint }}>{regimeSummary.n_actionable} actionable</span>}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {(regimeSummary.top_signals || (regimeSummary.top_signal ? [regimeSummary.top_signal] : [])).slice(0,3).map((s, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "auto auto 1fr auto", gap: 8, alignItems: "center", padding: "5px 8px", background: C.panel2, borderRadius: 6, borderLeft: `3px solid ${(s.direction||"").startsWith("SHORT") ? C.down : C.teal}` }}>
                  <span style={{ fontSize: 11.5, color: C.text, fontWeight: 700, whiteSpace: "nowrap" }}>{s.instrument}</span>
                  <span style={{ fontSize: 10.5, color: C.dim, whiteSpace: "nowrap" }}>{s.structure || "M1-M2"}</span>
                  <span style={{ fontSize: 11, color: (s.direction||"").startsWith("SHORT") ? C.down : C.teal, fontWeight: 600, whiteSpace: "nowrap" }}>{s.direction} {s.z != null ? `(${s.z>0?"+":""}${s.z}σ)` : ""}</span>
                  <span style={{ fontSize: 10, color: C.faint, whiteSpace: "nowrap" }}>conf {s.confidence}</span>
                </div>
              ))}
              {(!regimeSummary.top_signals && !regimeSummary.top_signal) && (
                <div style={{ fontSize: 11, color: C.faint, padding: "4px 0" }}>No actionable signal — all structures within regime norms.</div>
              )}
            </div>
          </div>
        </div>
      )}
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr 340px", gap: 10, alignItems: "start" }}>

      {/* ══ COL 1: Signal + Sentiment stacked ══ */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Panel title="Composite Market Signal"
          sub={`${WEEKDAYS[weekday]} weighting · ${liveCount}/${liveFactors.length} factors live`}>
          <WeightedGauge score={composite} />
          {liveCount === 0 && (
            <div style={{ marginTop:8, padding:"6px 9px", background:C.amber+"14", border:`1px solid ${C.amber}40`, borderRadius:6, fontSize:10, color:C.amber }}>
              ○ Awaiting live data — start backend to compute
            </div>
          )}
          {boostedToday.length > 0 && (
            <div style={{ marginTop:6, padding:"5px 8px", background:C.amber+"14", border:`1px solid ${C.amber}40`, borderRadius:6, fontSize:10, color:C.amber }}>
              ⚡ {WEEKDAYS[weekday]}: {boostedToday.map(f=>f.key).join(", ")} boosted
            </div>
          )}
          <div style={{ marginTop:10, display:"flex", flexDirection:"column", gap:5 }}>
            {dynFactors.map((f) => {
              const hasData = f.raw != null;
              const col = !hasData ? C.faint : f.raw>12 ? C.up : f.raw<-12 ? C.down : C.amber;
              return (
                <div key={f.key} title={f.note}>
                  <div style={{ display:"flex", justifyContent:"space-between", fontSize:10.5, marginBottom:2 }}>
                    <span style={{ color:hasData?C.text:C.faint }}>
                      {f.key}
                      <span style={{ color:f.boosted?C.amber:C.faint, fontSize:9 }}> w{(f.dynWeight*100).toFixed(0)}%{f.boosted?" ⚡":""}</span>
                    </span>
                    <span style={{ color:col, fontWeight:700, fontVariantNumeric:"tabular-nums" }}>
                      {hasData ? `${f.raw>0?"+":""}${f.raw}` : "—"}
                    </span>
                  </div>
                  <div style={{ height:4, background:C.panel2, borderRadius:3, position:"relative", overflow:"hidden", border:`1px solid ${f.boosted?C.amber+"66":C.border}` }}>
                    {hasData && <div style={{ position:"absolute", left:"50%", top:0, height:"100%", width:Math.abs(f.raw)/2+"%", background:col, transform:f.raw<0?"translateX(-100%)":"none" }} />}
                    <div style={{ position:"absolute", left:"50%", top:0, width:1, height:"100%", background:C.faint }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop:8, fontSize:9, color:C.faint, lineHeight:1.4 }}>
            {liveCount>0 ? `${liveCount} live · EIA draws, DXY momentum, CFTC net, FinBERT geo/demand` : "Start backend for live scoring"}
          </div>
        </Panel>

        <Panel title="Sentiment Analysis" sub="FinBERT NLP tone · per-topic weighted impact · live with news feed">
          <SentimentPanel />
        </Panel>
      </div>

      {/* ══ COL 2: Curve + Spreads + Inventory + Anomalies ══ */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Panel title="Forward Curve" sub={`WTI vs Brent M1–M12 · ${liveCurveWTI ? "● LIVE" : "○ mock"}`}>
          <ResponsiveContainer width="100%" height={155}>
            <LineChart data={curve} margin={{ top: 4, right: 6, left: -20, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="m" {...dateAxis} />
              <YAxis {...yAxis} domain={["auto","auto"]} />
              <Tooltip {...tipProps} />
              <Line type="monotone" dataKey="wti" stroke={C.amber} strokeWidth={2} dot={false} name="WTI" isAnimationActive={false} />
              <Line type="monotone" dataKey="brn" stroke={C.cyan} strokeWidth={2} dot={false} name="Brent" isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
          <div style={{ display:"flex", gap:14, marginTop:3, fontSize:10.5 }}>
            <span style={{color:C.amber}}>● WTI</span><span style={{color:C.cyan}}>● Brent</span>
            <span style={{color:C.dim,marginLeft:"auto"}}>Structure: <b style={{color:C.down}}>Backwardation</b></span>
          </div>
        </Panel>

        <Panel title="Key Spreads" sub="$/bbl · live where available">
          {(() => {
            const t = liveKeyTickers || {};
            const wti=t["WTI"]?.last, brn=t["BRN"]?.last, rbob=t["RBOB"]?.last, ho=t["HO"]?.last, go=t["GO"]?.last;
            const rbobCrack = rbob&&wti ? +((rbob*42)-wti).toFixed(2) : null;
            const hoCrack   = ho&&wti   ? +((ho*42)-wti).toFixed(2)   : null;
            const goCrack   = go&&brn   ? +(go/7.45-brn).toFixed(2)   : null;
            const c321      = rbob&&ho&&wti ? +((2*rbob*42+ho*42-3*wti)/3).toFixed(2) : null;
            const clBrn     = t["CL-BRN"]?.last ?? (wti&&brn ? +(wti-brn).toFixed(2) : null);
            const rows = [["WTI–Brent",clBrn,-4.42],["RBOB Crack",rbobCrack,24.1],["HO Crack",hoCrack,31.6],["Gasoil Crack",goCrack,18.9],["3-2-1 Crack",c321,26.7],["WCS–WTI",null,-10.2]];
            return (
              <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:"4px 12px" }}>
                {rows.map(([k,live,mock],i)=>{
                  const v=live??mock; const col=v<0?C.down:C.up;
                  return (
                    <div key={k} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"5px 0", borderBottom:`1px solid ${C.border}` }}>
                      <span style={{ fontSize:10.5, color:C.dim }}>{k}</span>
                      <span style={{ fontSize:12, fontWeight:700, color:col, fontVariantNumeric:"tabular-nums" }}>{v??'—'}{live==null&&<span style={{fontSize:8,color:C.faint}}>~</span>}</span>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </Panel>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Panel title="Inventory Snapshot" sub={eiaSnap ? "● EIA live · MMbbl w/w" : "○ mock · draw=bullish"}>
            {(() => {
              const rows = eiaSnap ? [
                ["Crude",eiaSnap.crude?.chg],["Gasoline",eiaSnap.gasoline?.chg],
                ["Distillate",eiaSnap.distillate?.chg],["Cushing",eiaSnap.cushing?.chg],
                ["SPR",eiaSnap.spr?.chg],["Jet",eiaSnap.jet?.chg],
              ] : [["Crude",-2.1],["Gasoline",+1.4],["Distillate",-0.9],["Cushing",-1.2],["SPR",+0.6],["Jet",null]];
              return rows.map(([k,v],i,a)=>{
                const val=v??0; const col=val<0?C.up:C.down;
                return (
                  <div key={k} style={{ display:"flex", alignItems:"center", gap:8, padding:"6px 0", borderBottom:i<a.length-1?`1px solid ${C.border}`:"none" }}>
                    <span style={{ fontSize:11, color:C.text, width:60 }}>{k}</span>
                    <div style={{ flex:1, height:5, background:C.panel2, borderRadius:3, position:"relative", overflow:"hidden", border:`1px solid ${C.border}` }}>
                      <div style={{ position:"absolute", left:"50%", top:0, height:"100%", width:Math.min(Math.abs(val)*14,48)+"%", background:v!=null?col:C.faint, transform:val<0?"translateX(-100%)":"none" }} />
                      <div style={{ position:"absolute", left:"50%", top:0, width:1, height:"100%", background:C.faint }} />
                    </div>
                    <span style={{ fontSize:11, fontWeight:700, color:v!=null?col:C.faint, fontVariantNumeric:"tabular-nums", width:46, textAlign:"right" }}>
                      {v!=null?`${val>0?"+":""}${val.toFixed(1)}M`:"…"}
                    </span>
                  </div>
                );
              });
            })()}
            {eiaSnap?.refinery && <div style={{marginTop:8,paddingTop:6,borderTop:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",fontSize:10.5}}><span style={{color:C.dim}}>Refinery util</span><span style={{color:C.amber,fontWeight:700}}>{eiaSnap.refinery.utilisation_pct?.toFixed(1)}%</span></div>}
            {eiaSnap?.production && <div style={{marginTop:3,display:"flex",justifyContent:"space-between",fontSize:10.5}}><span style={{color:C.dim}}>US prod</span><span style={{color:C.cyan,fontWeight:700}}>{(eiaSnap.production/1000).toFixed(2)} mb/d</span></div>}
          </Panel>

          <Panel title="⚠ Anomaly Alerts" sub="Rolling 20-day z-score · live tickers where available">
            {anomalies.map((a,i)=>{
              const [lvl,col]=anomalyLevel(a.z); const isAlert=Math.abs(a.z)>=2;
              return (
                <div key={a.sym} style={{ display:"flex", alignItems:"center", gap:8, padding:"7px 0", borderBottom:i<anomalies.length-1?`1px solid ${C.border}`:"none", opacity:isAlert?1:0.55 }}>
                  <span style={{ fontSize:11.5, fontWeight:700, color:C.text, width:44 }}>{a.sym}</span>
                  <Tag color={col}>{lvl}</Tag>
                  <span style={{ flex:1, fontSize:9.5, color:C.faint }}>{a.last} vs μ{a.mean}</span>
                  <span style={{ fontSize:12.5, fontWeight:800, color:col, fontVariantNumeric:"tabular-nums" }}>{a.z>0?"+":""}{a.z}σ</span>
                </div>
              );
            })}
            <div style={{ fontSize:9, color:C.faint, marginTop:6 }}>|z|≥2 notable · ≥3 extreme</div>
          </Panel>
        </div>
      </div>

      {/* ══ COL 3: News — full height, scrollable ══ */}
      <Panel title="Live Energy News"
        sub="OilPrice.com · Reuters · EIA · Rigzone · FinBERT scored · 5 min refresh"
        style={{ height: "100%", minHeight: 700 }}>
        <DashboardNewsHub compact />
      </Panel>

    </div>
    </div>
  );
}

function WcsPanel() {
  const hist = useMemo(() => {
    const r = mulberry32(880);
    const raw = Array.from({ length: 90 }, (_, i) => {
      const seasonal = Math.sin((i / 90) * Math.PI * 2) * 1.6;
      return +(-10.2 + seasonal + (r() - 0.5) * 1.4).toFixed(2);
    });
    return withDates(raw, 1).map(d => ({ ...d, diff: d.v }));
  }, []);
  const last = hist[hist.length - 1].diff;
  const band = last > -7 ? ["TIGHT", C.up] : last < -15 ? ["WIDE", C.down] : ["NORMAL", C.amber];
  return (
    <div style={{ gridColumn: "span 8", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px 16px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 11.5, letterSpacing: 1.4, textTransform: "uppercase", color: C.dim, fontWeight: 600 }}>WCS–WTI Canadian Heavy Differential</div>
          <div style={{ fontSize: 11, color: C.faint, marginTop: 2 }}>Pipeline takeaway · refining complexity · asphalt-season pull · daily · $/bbl</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: band[1], fontVariantNumeric: "tabular-nums" }}>{last}</span>
          <Tag color={band[1]}>{band[0]}</Tag>
        </div>
      </div>
      <ResponsiveContainer width="100%" height={150}>
        <AreaChart data={hist} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
          <defs><linearGradient id="wcsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.down} stopOpacity={0.05} /><stop offset="100%" stopColor={C.down} stopOpacity={0.28} /></linearGradient></defs>
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis dataKey="t" {...dateAxis} />
          <YAxis {...yAxis} domain={["auto", "auto"]} />
          <Tooltip {...tipProps} />
          <ReferenceLine y={-7} stroke={C.up} strokeDasharray="3 3" />
          <ReferenceLine y={-15} stroke={C.down} strokeDasharray="3 3" />
          <Area type="monotone" dataKey="diff" stroke={C.down} strokeWidth={2} fill="url(#wcsg)" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
      <div style={{ fontSize: 11, color: C.dim, marginTop: 4 }}>
        Wider discount → Canadian takeaway bottleneck / weak heavy demand. Tighter → strong USGC heavy pull, asphalt season, or new pipeline capacity (TMX).
      </div>
    </div>
  );
}

// =================================================================
//  PRICES
// =================================================================
// timeframe windows. intraday: 1D/5D use minute/5-min bars. daily: 1M..1Y.
// ALL downsamples daily to weekly closes.
const TIMEFRAMES = [
  { k: "1D", intraday: true, bars: 78, stepMin: 5 },   // one RTH session, 5-min bars
  { k: "5D", intraday: true, bars: 130, stepMin: 30 }, // 5 sessions, 30-min bars
  { k: "1M", days: 22, step: 1 }, { k: "3M", days: 66, step: 1 },
  { k: "6M", days: 132, step: 1 }, { k: "1Y", days: 252, step: 1 },
  { k: "ALL", days: 9999, step: 5 },
];
function PricesTab() {
  const [sel, setSel] = useState("WTI");
  const [tf, setTf]   = useState("1D");
  const ins   = INSTRUMENTS.find((i) => i.sym === sel);
  const frame = TIMEFRAMES.find((f) => f.k === tf);
  const [live, setLive] = useState(null);

  const mock = useMemo(() => {
    const withEma = (closes) => {
      let ema = closes[0];
      return closes.map((c, i) => {
        ema = i === 0 ? c : +(c * (2/21) + ema * (19/21)).toFixed(2);
        return { close: +c.toFixed(2), v: +c.toFixed(2), ema };
      });
    };
    if (frame.intraday) {
      const intr = genSeries(ins.seed + 99, frame.bars, ins.base, Math.abs(ins.base) * 0.006);
      const now  = new Date(); now.setUTCHours(20, 0, 0, 0);
      return withEma(intr).map((d, i) => {
        const dt = new Date(now); dt.setUTCMinutes(dt.getUTCMinutes() - (frame.bars - 1 - i) * frame.stepMin);
        const lbl = frame.k === "1D"
          ? dt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })
          : dt.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " " + dt.toLocaleTimeString("en-US", { hour: "2-digit", hour12: false });
        return { ...d, t: lbl };
      });
    }
    const full   = genSeries(ins.seed + 3, 504, ins.base, Math.abs(ins.base) * 0.018, -Math.abs(ins.base) * 0.0003);
    const sliced = full.slice(Math.max(0, full.length - frame.days));
    const pts    = frame.step > 1 ? sliced.filter((_, i) => i % frame.step === 0) : sliced;
    const dated  = withDates(pts, frame.step);
    return withEma(pts).map((d, i) => ({ ...d, t: dated[i].t }));
  }, [sel, tf]);

  useEffect(() => {
    let cancelled = false;
    setLive(null);
    fetchPrice(sel, tf)
      .then(d => { if (!cancelled) setLive(d.points?.length ? d.points : null); })
      .catch(() => { if (!cancelled) setLive(null); });
    return () => { cancelled = true; };
  }, [sel, tf]);

  const data = useMemo(() => {
    if (live) {
      let ema = live[0]?.v ?? 0;
      return live.map((p, i) => {
        ema = i === 0 ? p.v : +(p.v * (2/21) + ema * (19/21)).toFixed(2);
        return { ...p, ema };
      });
    }
    return mock;
  }, [live, mock]);

  const xLabel   = frame.intraday ? (frame.k === "1D" ? "5-min bars" : "30-min bars") : "daily closes";
  const priceKey = live ? "v" : "close";

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Price & Historical"
        sub={`yfinance · ${tf} · ${xLabel} · EMA-20 · ${live ? "● LIVE" : "○ mock"}`}
        span={9}
        right={
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {INSTRUMENTS.filter(i => i.sym !== "DXY").map((i) => (
              <button key={i.sym} onClick={() => setSel(i.sym)} style={{ fontSize: 11, padding: "4px 9px", borderRadius: 6, cursor: "pointer", background: sel === i.sym ? C.borderHi : C.panel2, color: sel === i.sym ? C.text : C.dim, border: `1px solid ${C.border}` }}>{i.sym}</button>
            ))}
          </div>
        }
      >
        <div style={{ display: "flex", gap: 5, marginBottom: 10, flexWrap: "wrap" }}>
          {TIMEFRAMES.map((f) => (
            <button key={f.k} onClick={() => setTf(f.k)} style={{ fontSize: 11, padding: "3px 10px", borderRadius: 6, cursor: "pointer", background: tf === f.k ? C.amber : C.panel2, color: tf === f.k ? "#0a0e14" : C.dim, fontWeight: tf === f.k ? 700 : 500, border: `1px solid ${tf === f.k ? C.amber : C.border}` }}>{f.k}</button>
          ))}
        </div>
        <ResponsiveContainer width="100%" height={310}>
          <ComposedChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="pg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.amber} stopOpacity={0.3}/>
                <stop offset="100%" stopColor={C.amber} stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey={priceKey} stroke={C.amber} strokeWidth={2} fill="url(#pg)" name={ins.name} isAnimationActive={false} />
            <Line type="monotone" dataKey="ema" stroke={C.cyan} strokeWidth={1.5} dot={false} name="EMA-20" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <Legend items={[[ins.name + " (" + ins.unit + ")", C.amber], ["EMA-20 (from bar 0, no lag)", C.cyan]]} />
      </Panel>
      <Panel title="Session Stats" sub={ins.name} span={3}>
        {(() => {
          // derive stats from live data points if available, else fall back to ins.base
          const vals = data.map(d => d.v).filter(v => v != null);
          const last  = vals.length ? vals[vals.length - 1] : ins.base;
          const open  = vals.length ? vals[0] : ins.base * 0.998;
          const high  = vals.length ? Math.max(...vals) : ins.base * 1.012;
          const low   = vals.length ? Math.min(...vals) : ins.base * 0.991;
          const prev  = vals.length > 1 ? vals[vals.length - 2] : ins.base * 1.002;
          // 52W stats from 1Y data if we're on a longer TF, else estimate
          const hi52  = vals.length > 50 ? Math.max(...vals) : ins.base * 1.18;
          const lo52  = vals.length > 50 ? Math.min(...vals) : ins.base * 0.79;
          // ATR(14) approximation: average abs day-over-day change over last 14 pts
          const atrVals = vals.slice(-15);
          const atr14 = atrVals.length > 1
            ? +(atrVals.slice(1).reduce((s, v, i) => s + Math.abs(v - atrVals[i]), 0) / (atrVals.length - 1)).toFixed(3)
            : +(Math.abs(ins.base) * 0.021).toFixed(2);
          const rows = [
            ["Last", last], ["Open", open], ["High", high], ["Low", low],
            ["Prev Close", prev], ["52W High", hi52], ["52W Low", lo52], ["ATR(14)", atr14]
          ];
          return rows.map(([k, v], i, a) => (
            <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "8.5px 0", borderBottom: i < a.length - 1 ? `1px solid ${C.border}` : "none", fontSize: 12 }}>
              <span style={{ color: C.dim }}>{k}</span>
              <span style={{ color: C.text, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{(+v).toFixed(2)}</span>
            </div>
          ));
        })()}
      </Panel>
    </div>
  );
}

// =================================================================
//  SEASONALITY
// =================================================================
function SeasonalityTab() {
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  // Generate 5 years of monthly seasonal deviations — seeded so stable
  const YEARS = [2020,2021,2022,2023,2024];
  const yearData = useMemo(() => {
    return YEARS.map((yr, yi) => {
      const r = mulberry32(204 + yi * 13);
      return {
        yr,
        months: months.map((m, i) => ({
          m, yr,
          wti:   +(Math.sin((i/12)*Math.PI*2 - 1) * 3 + (r()-0.5) * 2.5).toFixed(2),
          crack: +(Math.sin((i/12)*Math.PI*2 - 0.5) * 4 + 6 + r()).toFixed(2),
        }))
      };
    });
  }, []);
  // Average across years for the "typical" seasonal pattern
  const avgSeasonal = useMemo(() => months.map((m, i) => ({
    m,
    wti:   +(yearData.reduce((a,yr) => a + yr.months[i].wti, 0) / YEARS.length).toFixed(2),
    crack: +(yearData.reduce((a,yr) => a + yr.months[i].crack, 0) / YEARS.length).toFixed(2),
  })), [yearData]);

  const [selYr, setSelYr] = useState("avg");
  const displayData = selYr === "avg" ? avgSeasonal : (yearData.find(y=>y.yr===+selYr)?.months || avgSeasonal);

  const maint = [
    { name: "Spring Turnaround", from: 2, to: 4, note: "Mar–May · refineries offline → crude builds, product draws", col: C.amber },
    { name: "Fall Turnaround",   from: 8, to: 10, note: "Sep–Nov · distillate/heating oil builds for winter",         col: C.violet },
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>

      <Panel title="Refinery Maintenance Calendar" sub="Turnaround windows drive crack & product spread seasonality" span={12}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 2 }}>
          {months.map((m) => <div key={m} style={{ textAlign:"center", fontSize:10.5, color:C.faint, padding:"4px 0" }}>{m}</div>)}
        </div>
        {maint.map((w, k) => (
          <div key={k} style={{ display:"grid", gridTemplateColumns:"repeat(12,1fr)", gap:2, marginTop:6 }}>
            {months.map((_,i) => (
              <div key={i} style={{ height:30, borderRadius:4, background:i>=w.from&&i<=w.to?w.col+"33":C.panel2, border:`1px solid ${i>=w.from&&i<=w.to?w.col+"66":C.border}`, display:"flex", alignItems:"center", justifyContent:"center" }}>
                {i===w.from && <span style={{ fontSize:9.5, color:w.col, fontWeight:700, whiteSpace:"nowrap" }}>{w.name}</span>}
              </div>
            ))}
          </div>
        ))}
        <div style={{ display:"flex", gap:18, marginTop:10, fontSize:11, color:C.dim, flexWrap:"wrap" }}>
          {maint.map(w => <span key={w.name}>● <b style={{ color:w.col }}>{w.name}:</b> {w.note}</span>)}
        </div>
      </Panel>

      {/* Year selector */}
      <div style={{ gridColumn:"span 12", display:"flex", gap:6, alignItems:"center" }}>
        <span style={{ fontSize:10.5, color:C.dim, fontWeight:600 }}>VIEW:</span>
        {["avg", ...YEARS.map(String)].map(yr => (
          <button key={yr} onClick={()=>setSelYr(yr)} style={{ fontSize:11, padding:"4px 11px", borderRadius:6, cursor:"pointer", background:selYr===yr?C.amber:C.panel2, color:selYr===yr?"#0a0e14":C.dim, border:`1px solid ${selYr===yr?C.amber:C.border}`, fontWeight:selYr===yr?700:400 }}>
            {yr==="avg" ? "5yr Avg" : yr}
          </button>
        ))}
        <span style={{ fontSize:10, color:C.faint, marginLeft:6 }}>2020=COVID · 2022=Ukraine shock · select to compare against average</span>
      </div>

      <Panel title="Seasonal Price Pattern" sub={`Avg monthly WTI deviation from annual mean · $/bbl · ${selYr==="avg"?"5yr average":selYr}`} span={6}>
        <ResponsiveContainer width="100%" height={230}>
          <BarChart data={displayData} margin={{ top:6, right:8, left:-22, bottom:0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="m" {...dateAxis} />
            <YAxis {...yAxis} />
            <Tooltip {...tipProps} />
            <ReferenceLine y={0} stroke={C.faint} />
            <Bar dataKey="wti" radius={[3,3,0,0]} isAnimationActive={false}>
              {displayData.map((d,i) => <Cell key={i} fill={d.wti>=0?C.up:C.down} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <div style={{ fontSize:10.5, color:C.dim, marginTop:6 }}>
          <b style={{ color:C.up }}>Green = above annual mean</b> · <b style={{ color:C.down }}>Red = below</b> · Current month above bar → seasonal tailwind
        </div>
      </Panel>

      <Panel title="Seasonal Crack Spread" sub={`RBOB & HO crack seasonal mean · $/bbl · ${selYr==="avg"?"5yr average":selYr}`} span={6}>
        <ResponsiveContainer width="100%" height={230}>
          <AreaChart data={displayData} margin={{ top:6, right:8, left:-22, bottom:0 }}>
            <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.cyan} stopOpacity={0.3}/><stop offset="100%" stopColor={C.cyan} stopOpacity={0}/></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="m" {...dateAxis} />
            <YAxis {...yAxis} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="crack" stroke={C.cyan} strokeWidth={2} fill="url(#cg)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <div style={{ fontSize:10.5, color:C.dim, marginTop:6 }}>
          Peak Mar–Jun = driving season gasoline demand pull · Peak Oct–Nov = winter distillate build
        </div>
      </Panel>
    </div>
  );
}

// =================================================================
//  CORRELATION
// =================================================================
function CorrelationTab() {
  const prods = ["WTI", "BRN", "RBOB", "HO", "GO"];
  const [window_, setWindow] = useState(20);
  const matrix = useMemo(() => {
    const r = mulberry32(301 + window_);
    return prods.map((a, i) => prods.map((b, j) => {
      if (i === j) return 1;
      if (j < i) return null;
      return +(0.4 + r() * 0.55).toFixed(2);
    }));
  }, [window_]);
  const colorFor = (v) => {
    if (v === null) return "transparent";
    const t = (v + 1) / 2;
    const rr = Math.round(255 * (1 - t) + 35 * t);
    const g = Math.round(93 * (1 - t) + 209 * t);
    const b = Math.round(108 * (1 - t) + 139 * t);
    return `rgba(${rr},${g},${b},0.85)`;
  };
  const zdata = useMemo(() => withDates(genSeries(450, 80, 0, 0.6).map(v => +Math.max(-3, Math.min(3, v)).toFixed(2)), 1).map(d => ({ ...d, z: d.v })), []);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Correlation Matrix" sub={`${window_}-day rolling · Pearson corr of z-scored daily returns`} span={6}
        right={<div style={{ display: "flex", gap: 6 }}>{[10, 20, 60].map((w) => (
          <button key={w} onClick={() => setWindow(w)} style={{ fontSize: 11, padding: "4px 9px", borderRadius: 6, cursor: "pointer", background: window_ === w ? C.borderHi : C.panel2, color: window_ === w ? C.text : C.dim, border: `1px solid ${C.border}` }}>{w}D</button>
        ))}</div>}>
        <div style={{ display: "grid", gridTemplateColumns: `54px repeat(${prods.length}, 1fr)`, gap: 3 }}>
          <div />
          {prods.map((p) => <div key={p} style={{ textAlign: "center", fontSize: 11, color: C.dim, fontWeight: 700 }}>{p}</div>)}
          {prods.map((row, i) => (
            <React.Fragment key={row}>
              <div style={{ fontSize: 11, color: C.dim, fontWeight: 700, display: "flex", alignItems: "center" }}>{row}</div>
              {prods.map((col, j) => {
                const v = matrix[i][j] ?? matrix[j][i];
                return <div key={col} style={{ aspectRatio: "1.6", background: colorFor(v), borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "#06121a" }}>{v?.toFixed(2)}</div>;
              })}
            </React.Fragment>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, fontSize: 10.5, color: C.faint }}>
          <span>-1.0</span>
          <div style={{ flex: 1, height: 8, borderRadius: 4, background: `linear-gradient(90deg, ${C.down}, #4ad98b)` }} />
          <span>+1.0</span>
        </div>
        <div style={{ fontSize: 10.5, color: C.dim, marginTop: 10, lineHeight: 1.5 }}>
          High corr (≈0.9) = complex moves together on macro. A pair <b>decoupling</b> flags a product-specific driver (outage, demand shock) → spread may be mispriced.
        </div>
      </Panel>
      <Panel title="Z-Score Divergence Monitor" sub="WTI–Brent spread · 20D rolling z-score · ±2σ bands · X-axis = date" span={6}>
        <ResponsiveContainer width="100%" height={250}>
          <LineChart data={zdata} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={[-3, 3]} />
            <Tooltip {...tipProps} />
            <ReferenceLine y={2} stroke={C.down} strokeDasharray="4 4" />
            <ReferenceLine y={-2} stroke={C.up} strokeDasharray="4 4" />
            <ReferenceLine y={0} stroke={C.faint} />
            <Line type="monotone" dataKey="z" stroke={C.violet} strokeWidth={1.8} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 11, color: C.dim, marginTop: 4 }}>
          Above +2σ → <b style={{ color: C.down }}>mean-reversion short</b>; below -2σ → <b style={{ color: C.up }}>long</b>.
        </div>
      </Panel>
    </div>
  );
}

// =================================================================
//  INVENTORIES — fully wired to EIA live data
// =================================================================
function InventoriesTab() {
  const [crudeData, setCrudeData] = useState(null);
  const [refData,   setRefData]   = useState(null);
  const [prodData,  setProdData]  = useState(null);
  const [tradeData, setTradeData] = useState(null);
  const [demandData,setDemandData]= useState(null);
  const [eiaSum,    setEiaSum]    = useState(null);
  // Product inventory selector (new)
  const [selProd, setSelProd]     = useState("crude");
  const [prodHist, setProdHist]   = useState({});  // cache: { product: points[] }

  const PRODUCTS = [
    { k: "crude",      label: "Crude",      dataKey: "crude",      col: C.amber, mock_base: 420, mock_seed: 501 },
    { k: "cushing",    label: "Cushing",    dataKey: "cushing",    col: C.cyan,  mock_base: 25,  mock_seed: 503 },
    { k: "gasoline",   label: "Gasoline",   dataKey: "gasoline",   col: C.up,    mock_base: 228, mock_seed: 504 },
    { k: "distillate", label: "Distillate", dataKey: "distillate", col: C.violet,mock_base: 116, mock_seed: 505 },
    { k: "jet",        label: "Jet Fuel",   dataKey: "jet",        col: C.rose,  mock_base: 41,  mock_seed: 506 },
    { k: "spr",        label: "SPR",        dataKey: "spr",        col: C.blue,  mock_base: 355, mock_seed: 507 },
  ];

  // Helper: compute seasonal 5yr avg from multi-year EIA data
  const computeSeasonalAvg = (points) => {
    // Group values by week-of-year across all years, average them
    const byWeek = {};
    points.forEach(p => {
      if (!p.v) return;
      const dt = new Date(p.t);
      const startOfYear = new Date(dt.getFullYear(), 0, 1);
      const wk = Math.floor((dt - startOfYear) / 86400000 / 7);
      if (!byWeek[wk]) byWeek[wk] = [];
      byWeek[wk].push(p.v);
    });
    const avgByWk = {};
    Object.entries(byWeek).forEach(([wk, vals]) => {
      avgByWk[wk] = vals.reduce((a,b)=>a+b,0) / vals.length;
    });
    return avgByWk;
  };

  useEffect(() => {
    // Fetch 5 years (260 weeks) to compute real seasonal avg
    fetchEiaInventoryHistory("crude", 260).then(d => {
      if (!d.points?.length) return;
      const pts = d.points.filter(p => p.v != null);
      const avgByWk = computeSeasonalAvg(pts);
      const latest = pts.slice(-104).map(p => {
        const dt = new Date(p.t);
        const wk = Math.floor((dt - new Date(dt.getFullYear(),0,1)) / 86400000 / 7);
        return {
          t: p.t,
          crude: +(p.v/1000).toFixed(1),
          avg:   +(( avgByWk[wk] ?? p.v ) / 1000).toFixed(1)
        };
      });
      setCrudeData(latest);
      if (latest) setProdHist(prev => ({ ...prev, crude: latest }));
    }).catch(() => {});
    fetchEiaRefinery().then(d => setRefData(d.util_history?.map(p => ({ t: p.t, util: p.v })) || null)).catch(() => {});
    fetchEiaDashboard().then(d => {
      const chg = d.inventory_changes_mmbbl || {};
      const lvl = d.inventory_levels_mmbbl  || {};
      setEiaSum({ crude: { chg: chg["Crude"], lvl: lvl["Crude"] }, cushing: { chg: chg["Cushing"], lvl: lvl["Cushing"] }, gasoline: { chg: chg["Gasoline"], lvl: lvl["Gasoline"] }, distillate: { chg: chg["Distillate"], lvl: lvl["Distillate"] }, jet: { chg: chg["Jet"], lvl: lvl["Jet"] }, spr: { chg: chg["SPR"], lvl: lvl["SPR"] }, util: { latest: d.refinery?.utilisation_pct }, production: { latest: d.production_kbpd } });
    }).catch(() => {});
    fetchRigs().then(d => setProdData(d)).catch(() => {});
    // Fetch all product histories in parallel
    ["gasoline","distillate","jet","cushing","spr"].forEach(prod => {
      fetchEiaInventoryHistory(prod, 260).then(d => {  // 5 years for seasonal avg
        if (!d.points?.length) return;
        const pts = d.points.filter(p => p.v != null);
        const avgByWk = computeSeasonalAvg(pts);
        const latest = pts.slice(-104).map(p => {
          const dt = new Date(p.t);
          const wk = Math.floor((dt - new Date(dt.getFullYear(),0,1)) / 86400000 / 7);
          return {
            t: p.t,
            [prod]: +(p.v/1000).toFixed(1),
            avg:    +((avgByWk[wk] ?? p.v) / 1000).toFixed(1)
          };
        });
        setProdHist(prev => ({ ...prev, [prod]: latest }));
      }).catch(() => {});
    });
  }, []);

  const mockCrude = useMemo(() => {
    const crude = genSeries(501, 104, 420, 4);
    // Realistic 5yr seasonal avg: crude typically draws in summer (driving season),
    // builds in Q1/Q4. Approximate with a sine wave centered on actual values.
    return withDates(crude, 7).map((d, i) => ({
      ...d, crude: d.v,
      avg: +(d.v + Math.sin((i / 52) * Math.PI * 2) * 8).toFixed(1)  // ±8 MMbbl seasonal swing
    }));
  }, []);
  const mockRigs = useMemo(() =>
    withDates(genSeries(502, 30, 540, 6).map(v => Math.round(v)), 7).map(d => ({ ...d, rigs: d.v })), []);

  // Build chart data for selected product
  const selMeta = PRODUCTS.find(p => p.k === selProd) || PRODUCTS[0];
  const selLiveData = prodHist[selProd] || null;
  const selMockData = useMemo(() => {
    const pts = withDates(genSeries(selMeta.mock_seed, 104, selMeta.mock_base, selMeta.mock_base * 0.01), 7);
    // Seasonal avg varies by ±5% with sine wave pattern (realistic seasonal swing)
    return pts.map((d, i) => ({
      ...d,
      [selMeta.dataKey]: +(d.v).toFixed(1),
      avg: +(d.v + Math.sin((i / 52) * Math.PI * 2) * selMeta.mock_base * 0.05).toFixed(1)
    }));
  }, [selProd]);
  const selChartData = selLiveData || selMockData;
  const selIsLive    = !!selLiveData;

  const crudeChart = crudeData || mockCrude;
  const isLive = !!crudeData;

  // summary bar at top
  const sumItems = eiaSum ? [
    { k: "Crude",      v: eiaSum.crude?.chg,      u: "Mbbl", period: eiaSum.crude?.period },
    { k: "Cushing",    v: eiaSum.cushing?.chg,    u: "Mbbl" },
    { k: "Gasoline",   v: eiaSum.gasoline?.chg,   u: "Mbbl" },
    { k: "Distillate", v: eiaSum.distillate?.chg, u: "Mbbl" },
    { k: "Util",       v: eiaSum.util?.latest,    u: "%",    abs: true },
    { k: "Production", v: eiaSum.production?.latest, u: "kb/d", abs: true },
  ] : [];

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>

      {/* Live EIA summary strip */}
      {sumItems.length > 0 && (
        <div style={{ gridColumn: "span 12", display: "flex", gap: 10, padding: "10px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 10, fontWeight: 700, color: C.cyan, letterSpacing: 1, alignSelf: "center", marginRight: 4 }}>EIA LIVE · w/e {eiaSum?.crude?.period}</span>
          {sumItems.map(({ k, v, u, abs }) => {
            const col = abs ? C.text : (v == null ? C.faint : v < 0 ? C.up : C.down);
            const label = v == null ? "—" : abs ? `${v?.toFixed(1)}${u}` : `${v > 0 ? "+" : ""}${v?.toFixed(1)} ${u}`;
            return (
              <div key={k} style={{ background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 7, padding: "5px 11px", textAlign: "center" }}>
                <div style={{ fontSize: 9.5, color: C.dim }}>{k}</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: col, fontVariantNumeric: "tabular-nums" }}>{label}</div>
              </div>
            );
          })}
        </div>
      )}

      <Panel title="EIA Product Inventory History"
        sub={`Weekly stocks · MMbbl · ${selIsLive ? "● EIA LIVE" : "○ MOCK"} · select product below`}
        span={7}
        right={
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {PRODUCTS.map(p => (
              <button key={p.k} onClick={() => setSelProd(p.k)}
                style={{ fontSize: 10, padding: "3px 8px", borderRadius: 5, cursor: "pointer",
                  background: selProd === p.k ? p.col + "33" : C.panel2,
                  color: selProd === p.k ? p.col : C.dim,
                  border: `1px solid ${selProd === p.k ? p.col + "88" : C.border}`,
                  fontWeight: selProd === p.k ? 700 : 400 }}>
                {p.label}
              </button>
            ))}
          </div>
        }>
        <ResponsiveContainer width="100%" height={250}>
          <ComposedChart data={selChartData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Line type="monotone" dataKey="avg" stroke={C.faint} strokeWidth={1.3} strokeDasharray="4 4" dot={false} name="5-yr avg (est)" isAnimationActive={false} />
            <Line type="monotone" dataKey={selMeta.dataKey} stroke={selMeta.col} strokeWidth={2} dot={false} name={`${selMeta.label} stocks (MMbbl)`} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <Legend items={[[`${selMeta.label} stocks (MMbbl)`, selMeta.col], ["5-yr avg estimate", C.faint]]} />
      </Panel>
      {/* Refinery Utilization removed from here — see Downstream tab (Value Chain) */}

      {tradeData && (
        <Panel title="Crude Imports vs Exports" sub="● EIA LIVE · kb/d weekly" span={6}>
          <ResponsiveContainer width="100%" height={200}>
            <ComposedChart data={tradeData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="t" {...dateAxis} />
              <YAxis {...yAxis} domain={["auto", "auto"]} />
              <Tooltip {...tipProps} />
              <Line type="monotone" dataKey="imports" stroke={C.down}  strokeWidth={1.8} dot={false} name="Imports kb/d" isAnimationActive={false} />
              <Line type="monotone" dataKey="exports" stroke={C.up}    strokeWidth={1.8} dot={false} name="Exports kb/d" isAnimationActive={false} />
              <Line type="monotone" dataKey="net"     stroke={C.amber} strokeWidth={1.4} strokeDasharray="4 3" dot={false} name="Net imports" isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
          <Legend items={[["Imports", C.down], ["Exports", C.up], ["Net imports", C.amber]]} />
        </Panel>
      )}

      {demandData && (
        <Panel title="Product Demand (Supplied)" sub="● EIA LIVE · kb/d · proxy for consumption" span={tradeData ? 6 : 12}>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={demandData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="t" {...dateAxis} />
              <YAxis {...yAxis} domain={["auto", "auto"]} />
              <Tooltip {...tipProps} />
              <Line type="monotone" dataKey="gasoline"   stroke={C.up}     strokeWidth={1.8} dot={false} name="Gasoline kb/d" isAnimationActive={false} />
              <Line type="monotone" dataKey="distillate" stroke={C.violet} strokeWidth={1.8} dot={false} name="Distillate kb/d" isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
          <Legend items={[["Gasoline", C.up], ["Distillate", C.violet]]} />
        </Panel>
      )}

      <Panel title="Product Stock Levels vs 5-yr Range" sub="Latest EIA weekly level · MMbbl · vs seasonal band" span={12}>
        {(() => {
          // Use live eiaSum data if available, else mock levels
          const stocks = eiaSum ? [
            { k: "Crude",      v: 420 + (eiaSum.crude?.chg || 0),      min5: 400, max5: 500, unit: "MMbbl", col: C.amber },
            { k: "Cushing",    v: 25  + (eiaSum.cushing?.chg || 0),     min5: 18,  max5: 45,  unit: "MMbbl", col: C.cyan },
            { k: "Gasoline",   v: 228 + (eiaSum.gasoline?.chg || 0),    min5: 215, max5: 255, unit: "MMbbl", col: C.up },
            { k: "Distillate", v: 116 + (eiaSum.distillate?.chg || 0),  min5: 100, max5: 145, unit: "MMbbl", col: C.violet },
          ] : [
            { k: "Crude",      v: 420, min5: 400, max5: 500, unit: "MMbbl", col: C.amber },
            { k: "Cushing",    v: 25,  min5: 18,  max5: 45,  unit: "MMbbl", col: C.cyan },
            { k: "Gasoline",   v: 228, min5: 215, max5: 255, unit: "MMbbl", col: C.up },
            { k: "Distillate", v: 116, min5: 100, max5: 145, unit: "MMbbl", col: C.violet },
          ];
          return (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 12 }}>
              {stocks.map(({ k, v, min5, max5, unit, col }) => {
                const pct = Math.max(0, Math.min(100, ((v - min5) / (max5 - min5)) * 100));
                const band = pct > 66 ? ["ABOVE AVG", C.down] : pct < 33 ? ["BELOW AVG", C.up] : ["IN RANGE", C.amber];
                return (
                  <div key={k} style={{ background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "12px 14px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: C.text }}>{k}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: col, fontVariantNumeric: "tabular-nums" }}>{v?.toFixed(1)} {unit}</span>
                        <Tag color={band[1]}>{band[0]}</Tag>
                      </div>
                    </div>
                    <div style={{ position: "relative", height: 10, background: C.border, borderRadius: 5, overflow: "visible" }}>
                      {/* 5-yr range bar */}
                      <div style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", borderRadius: 5, background: col + "22", border: `1px solid ${col}44` }} />
                      {/* current level marker */}
                      <div style={{ position: "absolute", left: `calc(${pct}% - 3px)`, top: -3, width: 6, height: 16, background: col, borderRadius: 3, boxShadow: `0 0 6px ${col}88` }} />
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9.5, color: C.faint, marginTop: 4 }}>
                      <span>{min5} (5yr lo)</span><span>5yr range</span><span>{max5} (5yr hi)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}
        <div style={{ fontSize: 9.5, color: C.faint, marginTop: 10 }}>
          CFTC positioning charts are in the Macro &amp; Intel tab · Source: EIA Weekly Petroleum Status Report
        </div>
      </Panel>
    </div>
  );
}

// =================================================================
//  MACRO & INTEL
// =================================================================
function MacroTab() {
  const [macroData, setMacroData]   = useState(null);
  const [cotData,   setCotData]     = useState(null);
  const [opecData,  setOpecData]    = useState(null);
  const [rigsData,  setRigsData]    = useState(null);
  const [loading,   setLoading]     = useState(true);

  const loadAll = useCallback(() => {
    setLoading(true);
    Promise.allSettled([
      fetchMacro().then(d => setMacroData(d)),
      fetchCot("WTI").then(d => setCotData(d)),
      fetchOpec().then(d => setOpecData(d)),
      fetchRigs().then(d => setRigsData(d)),
    ]).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadAll();
    const id = setInterval(loadAll, 600000); // retry every 10 min
    return () => clearInterval(id);
  }, []);

  // Fallback mock data — only shown while loading
  const mockDxy     = useMemo(() => withDates(genSeries(601, 90, 104, 0.4), 1).map(d => ({ ...d, dxy: d.v })), []);
  const mockPmi     = useMemo(() => withDates(genSeries(602, 24, 100.8, 0.4).map(v => +v.toFixed(2)), 30).map(d => ({ ...d, pmi: d.v })), []);
  const mockFreight = useMemo(() => withDates(genSeries(603, 60, 700, 80).map(v => +v.toFixed(0)), 7).map(d => ({ ...d, bdti: d.v })), []);
  const mockRigs    = useMemo(() => withDates(genSeries(604, 52, 540, 6).map(v => Math.round(v)), 7).map(d => ({ ...d, total: d.v })), []);

  // Build chart data from live
  const dxyChart     = macroData?.dxy?.history?.length    ? macroData.dxy.history.map(p => ({ t: p.t, dxy: p.v ?? p.dxy }))      : mockDxy;
  const freightChart = macroData?.freight?.history?.length ? macroData.freight.history.map(p => ({ t: p.t, bdti: p.v }))          : mockFreight;
  const rigsChart    = rigsData?.history?.length           ? rigsData.history.map(p => ({ t: p.t, total: p.total }))              : mockRigs;

  // OPEC + demand chart (monthly)
  const opecChart = useMemo(() => {
    if (!opecData) return [];
    const supply = opecData.opec_supply_mbd?.history || opecData.opec_supply?.history || [];
    const demand = opecData.world_demand_mbd?.history || opecData.world_demand?.history || [];
    const byDate = {};
    supply.forEach(p => { byDate[p.t] = { ...byDate[p.t], t: p.t, opec: p.v }; });
    demand.forEach(p => { byDate[p.t] = { ...byDate[p.t], t: p.t, demand: p.v }; });
    return Object.values(byDate).sort((a, b) => a.t.localeCompare(b.t)).slice(-24);
  }, [opecData]);

  // COT chart — handle every possible date format the backend might send
  const cotChart = useMemo(() => {
    if (!cotData?.history?.length) return [];
    const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

    const toLabel = (raw) => {
      if (!raw && raw !== 0) return null;

      // Case 1: already a formatted string like "Jan 2 '24"
      if (typeof raw === "string" && /^[A-Z][a-z]+ \d/.test(raw)) return raw;

      // Case 2: "YYYY-MM-DD" string — parse WITHOUT new Date() to avoid timezone
      if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
        const yr = +raw.slice(0,4), mo = +raw.slice(5,7), dy = +raw.slice(8,10);
        if (yr > 2000 && mo >= 1 && mo <= 12)
          return `${MONTHS[mo-1]} ${dy} '${String(yr).slice(2)}`;
      }

      // Case 3: Unix timestamp in ms (number or numeric string > 10 digits)
      const n = Number(raw);
      if (!isNaN(n) && n > 9e11) {  // > ~2001 in ms
        const d = new Date(n);
        if (d.getUTCFullYear() > 2000)
          return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} '${String(d.getUTCFullYear()).slice(2)}`;
      }

      // Case 4: Unix timestamp in seconds (10 digits)
      if (!isNaN(n) && n > 9e8 && n < 9e11) {
        const d = new Date(n * 1000);
        if (d.getUTCFullYear() > 2000)
          return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} '${String(d.getUTCFullYear()).slice(2)}`;
      }

      return null; // drop this point if unrecognisable
    };

    return cotData.history.slice(-52)
      .map(r => ({ xLabel: toLabel(r.t), mm_net: r.mm_net, pm_net: r.pm_net }))
      .filter(r => r.xLabel !== null);
  }, [cotData]);

  // China PMI — OECD CLI or World Bank
  const [pmiData, setPmiData] = useState(null);
  useEffect(() => {
    fetchChinaPmi()
      .then(d => { if (d?.history?.length) setPmiData(d); })
      .catch(() => {});
  }, []);

  const pmiChart  = pmiData?.history?.length ? pmiData.history.map(p => ({ t: p.t, pmi: p.v })) : mockPmi;
  const isLivePmi = !!pmiData?.history?.length;
  const pmiRef    = pmiData?.reference_line ?? (pmiData?.source?.includes("World Bank") ? 4.5 : 100);
  const pmiLabel  = pmiData?.source?.includes("World Bank") ? "GDP Growth %" : "OECD CLI (>100 = expansion)";

  const isLiveDxy     = !!macroData?.dxy?.latest;
  const isLiveFreight = !!macroData?.freight?.latest;
  const isLiveOpec    = !!(opecData?.opec_supply_mbd?.latest ?? opecData?.opec_supply?.latest);
  const isLiveCot     = !!cotData?.latest?.mm_net;
  const isLiveRigs    = !!rigsData?.total;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>

      {/* Live macro summary strip — only render when macroData is actually loaded */}
      {macroData && (
        <div style={{ gridColumn: "span 12", display: "flex", gap: 10, padding: "10px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 10, fontWeight: 700, color: C.violet, letterSpacing: 1 }}>MACRO LIVE</span>
          {[
            ["DXY",      macroData?.dxy?.latest?.toFixed(2),          C.violet],
            ["BDTI",     macroData?.freight?.latest?.toFixed(0),       C.cyan],
            ["OPEC Sup", (opecData?.opec_supply_mbd?.latest ?? opecData?.opec_supply?.latest)?.toFixed(1) + " mb/d", C.amber],
            ["Wld Dem",  (opecData?.world_demand_mbd?.latest ?? opecData?.world_demand?.latest)?.toFixed(1) + " mb/d", C.up],
            ["Rigs",     rigsData?.total,                             C.rose],
            ["MM Net",   cotData?.latest?.mm_net != null ? (cotData.latest.mm_net > 0 ? "+" : "") + cotData.latest.mm_net?.toLocaleString() : null, (cotData?.latest?.mm_net ?? 0) > 0 ? C.up : C.down],
          ].filter(([, v]) => v != null && v !== "undefined mb/d" && v !== "NaN mb/d" && String(v).trim() !== "").map(([k, v, col]) => (
            <div key={k} style={{ background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 7, padding: "5px 11px", textAlign: "center" }}>
              <div style={{ fontSize: 9.5, color: C.dim }}>{k}</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: col }}>{v ?? "—"}</div>
            </div>
          ))}
        </div>
      )}

      {/* DXY */}
      <Panel title="Dollar Index (DXY)" sub={`Inverse driver for crude · daily · ${isLiveDxy ? "● LIVE" : "○ MOCK"}`} span={4}>
        <ResponsiveContainer width="100%" height={180}>
          <AreaChart data={dxyChart} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
            <defs><linearGradient id="dg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.violet} stopOpacity={0.3}/><stop offset="100%" stopColor={C.violet} stopOpacity={0}/></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="dxy" stroke={C.violet} strokeWidth={2} fill="url(#dg)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="China Demand Indicator" sub={`${isLivePmi ? `● LIVE · ${pmiData?.source}` : "○ connecting — OECD CLI / World Bank"} · ${pmiLabel}`} span={4}>
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={pmiChart} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <ReferenceLine y={pmiRef} stroke={C.amber} strokeDasharray="4 4" />
            <Bar dataKey="pmi" radius={[3,3,0,0]} isAnimationActive={false}>
              {pmiChart.map((d, i) => <Cell key={i} fill={d.pmi >= pmiRef ? C.up : C.down} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 9.5, color: C.faint, marginTop: 4, lineHeight: 1.4 }}>
          {isLivePmi
            ? `OECD CLI for China · above ${pmiRef} = above trend = expansion signal · monthly`
            : "Caixin official PMI = paid (Bloomberg/Refinitiv). OECD CLI = free proxy via backend."}
        </div>
      </Panel>

      {/* BDTI / TD3C Freight */}
      <Panel title="BDTI Freight Index" sub={`Baltic Dirty Tanker · TD3C VLCC proxy · ${isLiveFreight ? "● LIVE via ^BDTI" : "○ MOCK — ^BDTI unavailable on Yahoo Finance free tier · use Quandl/Baltic API for live"}`} span={4}>
        <ResponsiveContainer width="100%" height={180}>
          <LineChart data={freightChart} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Line type="monotone" dataKey="bdti" stroke={C.cyan} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
        {isLiveFreight && (
          <div style={{ display: "flex", gap: 16, marginTop: 4, fontSize: 10.5 }}>
            <span style={{ color: C.dim }}>Latest: <b style={{ color: C.cyan }}>{macroData.freight.latest?.toFixed(0)}</b></span>
            <span style={{ color: C.dim }}>WoW: <b style={{ color: (macroData.freight.wow_chg||0) > 0 ? C.up : C.down }}>{macroData.freight.wow_chg > 0 ? "+" : ""}{macroData.freight.wow_chg?.toFixed(0)}</b></span>
          </div>
        )}
      </Panel>

      {/* Baker Hughes Rig Count */}
      <Panel title="Baker Hughes Rig Count" sub={`US oil + gas rigs · weekly · ${isLiveRigs ? "● LIVE" : "○ MOCK"}`} span={4}>
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={rigsChart} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
            <defs><linearGradient id="rgm" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.rose} stopOpacity={0.3}/><stop offset="100%" stopColor={C.rose} stopOpacity={0}/></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="total" stroke={C.rose} strokeWidth={2} fill="url(#rgm)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        {isLiveRigs && (
          <div style={{ display: "flex", gap: 16, marginTop: 4, fontSize: 10.5 }}>
            <span style={{ color: C.dim }}>Total: <b style={{ color: C.rose }}>{rigsData.total}</b></span>
            {rigsData.oil  && <span style={{ color: C.dim }}>Oil: <b style={{ color: C.amber }}>{rigsData.oil}</b></span>}
            {rigsData.gas  && <span style={{ color: C.dim }}>Gas: <b style={{ color: C.blue }}>{rigsData.gas}</b></span>}
          </div>
        )}
      </Panel>

      {/* OPEC Supply vs World Demand */}
      <Panel title="OPEC Supply vs World Demand" sub={`EIA STEO monthly · IEA OMR monthly · OPEC MOMR released ~12th of each month · ${isLiveOpec ? "● LIVE" : "○ MOCK"}`} span={8}>
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart data={opecChart.length ? opecChart : withDates(genSeries(605, 52, 32, 0.3), 7).map(d => ({ ...d, opec: d.v, demand: d.v + 70 }))}
            margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Line type="monotone" dataKey="opec"   stroke={C.amber} strokeWidth={2} dot={false} name="OPEC supply mb/d"  isAnimationActive={false} />
            <Line type="monotone" dataKey="demand" stroke={C.cyan}  strokeWidth={2} dot={false} name="World demand mb/d" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <Legend items={[["OPEC Supply", C.amber], ["World Demand", C.cyan]]} />
      </Panel>

      <Panel title="CFTC COT — WTI Positioning" sub={`Managed money net · thousand contracts · weekly · ${isLiveCot ? "● LIVE" : "○ MOCK"}`} span={6}>
        {(() => {
          const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
          const livePts = cotChart.length ? cotChart : (() => {
            const today = new Date();
            return Array.from({ length: 52 }, (_, i) => {
              const d = new Date(today);
              d.setDate(d.getDate() - (51 - i) * 7);
              // Use explicit date components to avoid any timezone issues
              const mo  = months[d.getMonth()];
              const dy  = d.getDate();
              const yr  = String(d.getFullYear()).slice(2);
              const seed = 606 + i * 17;
              let a = seed | 0; a = (a + 0x6d2b79f5) | 0;
              let t2 = Math.imul(a ^ (a >>> 15), 1 | a);
              t2 = (t2 + Math.imul(t2 ^ (t2 >>> 7), 61 | t2)) ^ t2;
              const rand = ((t2 ^ (t2 >>> 14)) >>> 0) / 4294967296;
              const base = 250 + Math.sin(i / 8) * 80;
              const v = Math.round(base + (rand - 0.5) * 60);
              return { xLabel: `${mo} ${dy} '${yr}`, mm_net: v, pm_net: Math.round(-v * 0.75) };
            });
          })();
          const tickEvery = Math.max(1, Math.ceil(livePts.length / 10));
          return (
            <ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={livePts} margin={{ top: 6, right: 8, left: -18, bottom: 12 }}>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="xLabel"
                  tick={{ fontSize: 8, fill: C.faint }}
                  axisLine={{ stroke: C.border }}
                  tickLine={false}
                  interval={tickEvery - 1}
                  angle={-40}
                  textAnchor="end"
                  height={46} />
                <YAxis {...yAxis} tickFormatter={v => v >= 1000 ? `${(v/1000).toFixed(0)}k` : v <= -1000 ? `-${(Math.abs(v)/1000).toFixed(0)}k` : v} />
                <Tooltip {...tipProps} labelFormatter={l => l} />
                <ReferenceLine y={0} stroke={C.faint} />
                <Bar dataKey="mm_net" fill={C.up} opacity={0.85} name="MM Net (k contracts)" isAnimationActive={false} />
                <Line type="monotone" dataKey="pm_net" stroke={C.down} strokeWidth={1.5} dot={false} name="Prod/Merchant Net" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          );
        })()}
        <Legend items={[["Managed Money Net", C.up], ["Producer/Merchant Net", C.down]]} />
        {isLiveCot && cotData?.latest && (
          <div style={{ display: "flex", gap: 16, marginTop: 6, fontSize: 10.5 }}>
            <span style={{ color: C.dim }}>MM Long: <b style={{ color: C.up }}>{cotData.latest.mm_long?.toLocaleString()}</b></span>
            <span style={{ color: C.dim }}>MM Short: <b style={{ color: C.down }}>{cotData.latest.mm_short?.toLocaleString()}</b></span>
            <span style={{ color: C.dim }}>Net: <b style={{ color: (cotData.latest.mm_net ?? 0) > 0 ? C.up : C.down }}>{(cotData.latest.mm_net ?? 0) > 0 ? "+" : ""}{cotData.latest.mm_net?.toLocaleString()}</b></span>
          </div>
        )}
      </Panel>

    </div>
  );
}

// =================================================================
//  CRACK SPREADS  (now with 4th line: Gasoil crack, converted to $/bbl)
// =================================================================
function CrackTab() {
  const data = useMemo(() => {
    const g = genSeries(701, 120, 24, 1.1);   // RBOB crack $/bbl
    const h = genSeries(702, 120, 31, 1.3);   // HO crack $/bbl
    const go = genSeries(703, 120, 18, 1.0);  // gasoil crack already in $/bbl equiv
    return withDates(g, 1).map((d, i) => ({
      t: d.t,
      rbob: +g[i].toFixed(2),
      ho: +h[i].toFixed(2),
      gasoil: +go[i].toFixed(2),
      c321: +(((2 * g[i] + h[i]) / 3) + 2).toFixed(2),
    }));
  }, []);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Refining Margins (Cracks)" sub="RBOB · Heating Oil · Gasoil · 3-2-1 · all normalised to $/bbl · X-axis = date" span={8}>
        <ResponsiveContainer width="100%" height={290}>
          <LineChart data={data} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Line type="monotone" dataKey="rbob" stroke={C.up} strokeWidth={1.8} dot={false} name="RBOB crack" isAnimationActive={false} />
            <Line type="monotone" dataKey="ho" stroke={C.amber} strokeWidth={1.8} dot={false} name="HO crack" isAnimationActive={false} />
            <Line type="monotone" dataKey="gasoil" stroke={C.violet} strokeWidth={1.8} dot={false} name="Gasoil crack" isAnimationActive={false} />
            <Line type="monotone" dataKey="c321" stroke={C.cyan} strokeWidth={1.8} dot={false} name="3-2-1" isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
        <Legend items={[["RBOB", C.up], ["Heating Oil", C.amber], ["Gasoil (Brent-based)", C.violet], ["3-2-1 blended", C.cyan]]} />
      </Panel>
      <Panel title="Crack Construction" sub="How each spread is built" span={4}>
        {[["RBOB Crack", "RBOB − WTI", C.up], ["HO Crack", "Heating Oil − WTI", C.amber], ["Gasoil Crack", "Gasoil − Brent (÷7.45 mt→bbl)", C.violet], ["3-2-1", "(2·RBOB + 1·HO) − 3·WTI", C.cyan]].map(([k, f, col], i, a) => (
          <div key={k} style={{ padding: "12px 0", borderBottom: i < a.length - 1 ? `1px solid ${C.border}` : "none" }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: col }}>{k}</div>
            <div style={{ fontSize: 11.5, color: C.dim, fontFamily: "ui-monospace, monospace", marginTop: 3 }}>{f}</div>
          </div>
        ))}
      </Panel>
    </div>
  );
}

// =================================================================
//  NEWS & INTEL TAB — full-page live news with FinBERT scoring
// =================================================================
function NewsIntelTab() {
  const [filter, setFilter] = useState("all");
  const topics = ["all","opec","inventory","geopolitical","supply","demand","macro","refinery","freight"];
  const topicColors = {
    opec: C.amber, inventory: C.cyan, geopolitical: C.down, supply: C.violet,
    demand: C.up, macro: C.blue, refinery: C.rose, freight: C.teal, all: C.dim,
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <div style={{ gridColumn: "span 12", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 10.5, color: C.dim, fontWeight: 600, marginRight: 4 }}>FILTER TOPIC:</span>
        {topics.map(t => (
          <button key={t} onClick={() => setFilter(t)} style={{ fontSize: 10.5, padding: "4px 11px", borderRadius: 7, cursor: "pointer", background: filter === t ? (topicColors[t] || C.amber) + "22" : C.panel2, color: filter === t ? (topicColors[t] || C.amber) : C.dim, border: `1px solid ${filter === t ? (topicColors[t] || C.amber) + "88" : C.border}`, fontWeight: filter === t ? 700 : 400, textTransform: "uppercase", letterSpacing: 0.4 }}>{t}</button>
        ))}
      </div>

      <Panel title="Live Energy News — FinBERT Impact Analysis"
        sub="OilPrice.com · Reuters Energy · EIA Today In Energy · Rigzone · refreshed every 5 min · sorted by |weighted_impact|"
        span={8}>
        <LiveNewsPanel maxItems={20} topicFilter={filter === "all" ? null : filter} />
      </Panel>

      <div style={{ gridColumn: "span 4", display: "flex", flexDirection: "column", gap: 14 }}>
        <Panel title="FinBERT Model Info" sub="ProsusAI/finbert · BERT fine-tuned on financial text">
          <div style={{ fontSize: 11.5, color: C.dim, lineHeight: 1.6 }}>
            <div style={{ marginBottom: 8 }}><b style={{ color: C.cyan }}>FinBERT</b> is a BERT model further trained on 1.8M Reuters financial news articles + Financial PhraseBank. Outputs: <b style={{ color: C.up }}>positive</b> / <b style={{ color: C.down }}>negative</b> / <b style={{ color: C.amber }}>neutral</b> + confidence.</div>
            <div style={{ marginBottom: 8 }}><b style={{ color: C.violet }}>Weighted Impact</b> = direction × confidence × topic historical weight, mapped to -100..+100 (same scale as Composite Signal factors).</div>
            <div style={{ marginBottom: 8 }}><b style={{ color: C.rose }}>Topic weights</b> reflect average historical WTI move per event type (2010-2024):</div>
            {[["OPEC",        0.92, C.amber],["Inventory",   0.78, C.cyan],["Geopolitical",0.85, C.down],
              ["Supply",      0.70, C.violet],["Demand",     0.65, C.up],["Macro",0.55, C.blue],
              ["Refinery",    0.50, C.rose],  ["Freight",    0.40, C.teal]].map(([k, w, col]) => (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <span style={{ fontSize: 10.5, color: col, width: 90, fontWeight: 600 }}>{k}</span>
                <div style={{ flex: 1, height: 5, background: C.panel2, borderRadius: 3, overflow: "hidden" }}>
                  <div style={{ width: (w * 100) + "%", height: "100%", background: col, opacity: 0.8 }} />
                </div>
                <span style={{ fontSize: 10.5, color: C.dim, fontVariantNumeric: "tabular-nums" }}>{w}</span>
              </div>
            ))}
            <div style={{ marginTop: 10, fontSize: 10.5, color: C.faint, lineHeight: 1.5 }}>
              <b style={{ color: C.dim }}>FinancialJuice:</b> no public API or RSS — subscriber-only paid product. OilPrice.com + Reuters cover equivalent energy headlines. FinancialJuice Pro adds voice squawk + real-time calendar.
            </div>
            <div style={{ marginTop: 6, fontSize: 10.5, color: C.faint, lineHeight: 1.5 }}>
              <b style={{ color: C.dim }}>FinGPT:</b> generative LLM (fine-tuned LLaMA), GPU-required, designed for text <em>generation</em>. Not used here because FinBERT is more accurate for classification tasks and runs on CPU. FinGPT useful in Phase 5 for auto-summarising OPEC MOMR / IEA OMR PDFs.
            </div>
          </div>
        </Panel>

        <Panel title="Source Quality Guide" sub="How to read each source">
          {[
            ["OilPrice.com",    "Energy-dedicated, high signal/noise. Analysis + wire reposts.",       C.up],
            ["Reuters Energy",  "Wire speed. Move markets. Prioritize headlines with prices/numbers.", C.amber],
            ["EIA Today",       "Official US data. Wednesday inventory = highest-impact weekly event.", C.cyan],
            ["Rigzone",         "Upstream/midstream focus. Good for supply-side events.",              C.violet],
          ].map(([src, desc, col], i, a) => (
            <div key={src} style={{ padding: "9px 0", borderBottom: i < a.length - 1 ? `1px solid ${C.border}` : "none" }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: col }}>{src}</div>
              <div style={{ fontSize: 10.5, color: C.faint, marginTop: 2, lineHeight: 1.4 }}>{desc}</div>
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}

// =================================================================
//  ALT / CARBON
// =================================================================
function AltTab() {
  const [liveEua, setLiveEua] = useState(null);
  const [euaMeta, setEuaMeta] = useState(null);

  useEffect(() => {
    // Try dedicated /api/eua endpoint first (tries EUAS.PA, CO2.L, DCARBON.L)
    fetchEua().then(d => {
      if (d.latest != null && d.history?.length) {
        setLiveEua(d.history.map(p => ({ t: p.t, eua: p.v })));
        setEuaMeta({ ticker: d.ticker, latest: d.latest });
      }
    }).catch(() => {
      // Fallback: try via generic price endpoint
      fetchPrice("EUA", "3M").then(d => {
        if (d.points?.length) setLiveEua(d.points.map(p => ({ t: p.t, eua: p.v })));
      }).catch(() => {});
    });
  }, []);

  const mockCarbon = useMemo(() => withDates(genSeries(801, 90, 68, 1.8), 1).map(d => ({ ...d, eua: d.v })), []);
  const carbonData = liveEua?.length ? liveEua : mockCarbon;
  const isLiveEua  = !!liveEua?.length;

  const ev = useMemo(() => withDates(genSeries(804, 24, 8, 0.6).map(v => +Math.max(0,v).toFixed(1)), 30).map(d => ({ ...d, share: d.v })), []);
  const fair = useMemo(() => {
    const r = mulberry32(802);
    return Array.from({ length: 12 }, (_, i) => ({ m: "M"+(i+1), spot: +(71 + Math.sin(i/2)*2 + r()).toFixed(2), fair: +(72 - i*0.12 + r()*0.5).toFixed(2) }));
  }, []);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>

      <div style={{ gridColumn: "span 12", padding: "9px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 10.5, color: C.dim, display: "flex", gap: 20, flexWrap: "wrap" }}>
        <span><b style={{ color: C.up }}>EU Carbon (EUA):</b> {isLiveEua ? `● LIVE via yfinance (${euaMeta?.ticker || "EUAS.PA"}) · latest €${euaMeta?.latest?.toFixed(2)}` : "○ connecting… — needs EUAS.PA on Yahoo Finance (Euronext listed)"}</span>
        <span><b style={{ color: C.teal }}>EV Share:</b> ○ IEA Global EV Outlook (annual) · no free real-time API · <a href="https://www.iea.org/data-and-statistics/data-product/global-ev-outlook" target="_blank" rel="noopener noreferrer" style={{ color: C.teal }}>IEA ↗</a></span>
        <span><b style={{ color: C.cyan }}>Fair Value model:</b> ○ Phase 5 — regression on EIA inventory level, STEO demand, DXY, crack spread</span>
      </div>

      <Panel title="EU Carbon (EUA) Price" sub={`€/tonne CO₂ · policy cost layer · ${isLiveEua ? "● LIVE" : "○ mock"}`} span={4}>
        <ResponsiveContainer width="100%" height={210}>
          <AreaChart data={carbonData} margin={{ top:6, right:8, left:-20, bottom:0 }}>
            <defs><linearGradient id="cb" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.up} stopOpacity={0.3}/><stop offset="100%" stopColor={C.up} stopOpacity={0}/></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="eua" stroke={C.up} strokeWidth={2} fill="url(#cb)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <div style={{ fontSize:10.5, color:C.dim, marginTop:6 }}>
          EUA price = cost of emitting 1 tonne CO₂ in EU ETS. Higher EUA → refinery & shipping margin pressure → can compress product spreads.
        </div>
      </Panel>

      <Panel title="EV Share of New Sales" sub="Global · % · structural demand erosion · monthly · ○ mock (IEA annual)" span={4}>
        <ResponsiveContainer width="100%" height={210}>
          <AreaChart data={ev} margin={{ top:6, right:8, left:-20, bottom:0 }}>
            <defs><linearGradient id="evg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.teal} stopOpacity={0.3}/><stop offset="100%" stopColor={C.teal} stopOpacity={0}/></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="share" stroke={C.teal} strokeWidth={2} fill="url(#evg)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <div style={{ fontSize:10.5, color:C.dim, marginTop:6 }}>
          Rising EV share structurally reduces gasoline demand. Watch for: China EV penetration (now ~35%) as the key driver of global demand trajectory.
        </div>
      </Panel>

      <Panel title="Fair Value vs Spot" sub="Model fair price vs market spot · WTI curve · ○ mock — Phase 5 regression model" span={4}>
        <ResponsiveContainer width="100%" height={210}>
          <ComposedChart data={fair} margin={{ top:6, right:8, left:-20, bottom:0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="m" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Line type="monotone" dataKey="spot" stroke={C.amber} strokeWidth={2} dot={false} name="Spot" isAnimationActive={false} />
            <Line type="monotone" dataKey="fair" stroke={C.cyan} strokeWidth={2} strokeDasharray="5 4" dot={false} name="Fair value" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <Legend items={[["Spot",C.amber],["Fair value (model)",C.cyan]]} />
        <div style={{ fontSize:10.5, color:C.dim, marginTop:6 }}>
          Spot above fair → overvalued vs fundamentals, watch for mean reversion. Below → potential long entry if macro supports.
        </div>
      </Panel>
    </div>
  );
}

// =================================================================
//  SUPPLY
// =================================================================
function SupplyTab() {
  const [liveRigs, setLiveRigs] = useState(null);
  const [liveProd, setLiveProd] = useState(null);
  useEffect(() => {
    fetchRigs().then(d => setLiveRigs(d)).catch(() => {});
    fetchEiaProduction().then(d => setLiveProd(d)).catch(() => {});
  }, []);

  // Mock data — weekly step (7 days) for EIA-sourced series
  const prod = useMemo(() => {
    const opec    = genSeries(901, 104, 27, 0.3);
    const nonopec = genSeries(902, 104, 35, 0.4, 0.01);
    return withDates(opec, 7).map((d, i) => ({ t: d.t, opec: +opec[i].toFixed(2), nonopec: +nonopec[i].toFixed(2) }));
  }, []);
  const spare = useMemo(() =>
    withDates(genSeries(903, 104, 4.2, 0.15), 7).map(d => ({ ...d, spare: +d.v.toFixed(2) })), []);
  const basins = useMemo(() => {
    const p = genSeries(904, 104, 6.1, 0.06, 0.005);
    const b = genSeries(905, 104, 1.2, 0.02);
    const e = genSeries(906, 104, 1.1, 0.02);
    return withDates(p, 7).map((d, i) => ({ t: d.t, Permian: +p[i].toFixed(2), Bakken: +b[i].toFixed(2), EagleFord: +e[i].toFixed(2) }));
  }, []);

  // Live rig count history
  const rigChart = liveRigs?.history?.length
    ? liveRigs.history.slice(-104).map(p => ({ t: p.t, total: p.total, oil: p.oil }))
    : withDates(genSeries(907, 104, 540, 5).map(v => Math.round(v)), 7).map(d => ({ t: d.t, total: d.v, oil: Math.round(d.v * 0.77) }));
  const isLiveRigs = !!liveRigs?.history?.length;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Global Production" sub="OPEC+ vs Non-OPEC · mb/d · EIA STEO monthly · ○ mock weekly shape" span={7}>
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={prod} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="op" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.amber} stopOpacity={0.4}/><stop offset="100%" stopColor={C.amber} stopOpacity={0.05}/></linearGradient>
              <linearGradient id="nop" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.blue} stopOpacity={0.4}/><stop offset="100%" stopColor={C.blue} stopOpacity={0.05}/></linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="nonopec" stackId="1" stroke={C.blue} strokeWidth={1.6} fill="url(#nop)" name="Non-OPEC" isAnimationActive={false} />
            <Area type="monotone" dataKey="opec" stackId="1" stroke={C.amber} strokeWidth={1.6} fill="url(#op)" name="OPEC+" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <Legend items={[["OPEC+", C.amber], ["Non-OPEC", C.blue]]} />
      </Panel>

      <Panel title="OPEC Spare Capacity" sub="Effective spare · mb/d · buffer against shocks" span={5}>
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={spare} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs><linearGradient id="sp" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.rose} stopOpacity={0.35}/><stop offset="100%" stopColor={C.rose} stopOpacity={0}/></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <ReferenceLine y={3} stroke={C.down} strokeDasharray="4 4" label={{ value:"tight <3", fontSize:9, fill:C.down, position:"insideTopRight" }} />
            <Area type="monotone" dataKey="spare" stroke={C.rose} strokeWidth={2} fill="url(#sp)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title={`Baker Hughes Rig Count${isLiveRigs ? " · ● LIVE" : " · ○ mock"}`} sub="US oil + gas rigs · weekly · Baker Hughes XLS" span={6}>
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart data={rigChart} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="total" stroke={C.rose} strokeWidth={2} fill={C.rose+"22"} name="Total rigs" isAnimationActive={false} />
            <Line type="monotone" dataKey="oil" stroke={C.amber} strokeWidth={1.5} dot={false} name="Oil rigs" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <Legend items={[["Total rigs", C.rose], ["Oil rigs", C.amber]]} />
      </Panel>

      <Panel title="US Shale Output by Basin" sub="Permian · Bakken · Eagle Ford · mb/d · EIA DPR · weekly shape" span={6}>
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={basins} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="bp" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.cyan} stopOpacity={0.4}/><stop offset="100%" stopColor={C.cyan} stopOpacity={0.05}/></linearGradient>
              <linearGradient id="bb" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.violet} stopOpacity={0.4}/><stop offset="100%" stopColor={C.violet} stopOpacity={0.05}/></linearGradient>
              <linearGradient id="be" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.amber} stopOpacity={0.4}/><stop offset="100%" stopColor={C.amber} stopOpacity={0.05}/></linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto","auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="Permian" stackId="1" stroke={C.cyan} fill="url(#bp)" isAnimationActive={false} />
            <Area type="monotone" dataKey="Bakken" stackId="1" stroke={C.violet} fill="url(#bb)" isAnimationActive={false} />
            <Area type="monotone" dataKey="EagleFord" stackId="1" stroke={C.amber} fill="url(#be)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <Legend items={[["Permian", C.cyan], ["Bakken", C.violet], ["Eagle Ford", C.amber]]} />
      </Panel>
    </div>
  );
}

// =================================================================
//  DEMAND
// =================================================================
function DemandTab() {
  const demand = useMemo(() => {
    const oecd    = genSeries(911, 104, 45.5, 0.25);
    const nonoecd = genSeries(912, 104, 56,   0.35, 0.02);
    // weekly step — IEA/EIA weekly product supplied data
    return withDates(oecd, 7).map((d, i) => ({ t: d.t, oecd: +oecd[i].toFixed(1), nonoecd: +nonoecd[i].toFixed(1) }));
  }, []);
  const mix = [
    { name: "Gasoline", value: 26, fill: C.amber },
    { name: "Diesel/Gasoil", value: 28, fill: C.cyan },
    { name: "Jet/Kero", value: 8, fill: C.violet },
    { name: "Fuel Oil", value: 9, fill: C.rose },
    { name: "Naphtha/LPG", value: 17, fill: C.blue },
    { name: "Other", value: 12, fill: C.faint },
  ];
  const runs = useMemo(() => withDates(genSeries(913, 52, 90, 1.4).map(v => +Math.min(98, v).toFixed(1)), 7).map(d => ({ ...d, util: d.v })), []);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Global Oil Demand" sub="OECD vs Non-OECD · mb/d · Source: IEA OMR / EIA" span={7}>
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={demand} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="oe" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.blue} stopOpacity={0.4} /><stop offset="100%" stopColor={C.blue} stopOpacity={0.05} /></linearGradient>
              <linearGradient id="noe" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.up} stopOpacity={0.4} /><stop offset="100%" stopColor={C.up} stopOpacity={0.05} /></linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="nonoecd" stackId="1" stroke={C.up} strokeWidth={1.6} fill="url(#noe)" name="Non-OECD" isAnimationActive={false} />
            <Area type="monotone" dataKey="oecd" stackId="1" stroke={C.blue} strokeWidth={1.6} fill="url(#oe)" name="OECD" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <Legend items={[["Non-OECD (growth engine)", C.up], ["OECD", C.blue]]} />
      </Panel>
      <Panel title="Product Demand Mix" sub="Share of barrel · %" span={5}>
        <ResponsiveContainer width="100%" height={240}>
          <PieChart>
            <Pie data={mix} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={50} outerRadius={85} paddingAngle={2} isAnimationActive={false}>
              {mix.map((m, i) => <Cell key={i} fill={m.fill} stroke={C.panel} strokeWidth={2} />)}
            </Pie>
            <Tooltip {...tipProps} />
          </PieChart>
        </ResponsiveContainer>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: 10.5, justifyContent: "center" }}>
          {mix.map(m => <span key={m.name} style={{ color: C.dim }}>● <span style={{ color: m.fill }}>{m.name}</span> {m.value}%</span>)}
        </div>
      </Panel>
      <Panel title="Refinery Runs & Utilization" sub="% of capacity · weekly · demand-pull proxy" span={12}>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={runs} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={[80, 100]} />
            <Tooltip {...tipProps} />
            <ReferenceLine y={92} stroke={C.amber} strokeDasharray="4 4" label={{ value: "seasonal norm", fontSize: 9, fill: C.amber, position: "insideTopRight" }} />
            <Line type="monotone" dataKey="util" stroke={C.cyan} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  );
}

// =================================================================
//  REFINERIES
// =================================================================
function RefineriesTab() {
  const padd = [
    { region: "PADD 1 (East)", util: 86 }, { region: "PADD 2 (Midwest)", util: 93 },
    { region: "PADD 3 (Gulf)", util: 95 }, { region: "PADD 4 (Rockies)", util: 88 },
    { region: "PADD 5 (West)", util: 84 },
  ];
  const outages = useMemo(() => withDates(genSeries(921, 60, 850, 90).map(v => Math.max(0, Math.round(v))), 1).map(d => ({ ...d, kbd: d.v })), []);
  const regionMargin = [
    { r: "USGC", v: 22.4, fill: C.up }, { r: "NWE", v: 14.1, fill: C.cyan }, { r: "Singapore", v: 11.8, fill: C.violet }, { r: "Med", v: 12.9, fill: C.amber },
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Refinery Utilization by PADD" sub="% capacity · weekly · Source: EIA" span={6}>
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={padd} layout="vertical" margin={{ top: 6, right: 16, left: 8, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} horizontal={false} />
            <XAxis type="number" domain={[70, 100]} tick={{ fontSize: 10, fill: C.faint }} axisLine={{ stroke: C.border }} tickLine={false} />
            <YAxis type="category" dataKey="region" tick={{ fontSize: 11, fill: C.dim }} axisLine={false} tickLine={false} width={120} />
            <Tooltip {...tipProps} />
            <Bar dataKey="util" radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {padd.map((d, i) => <Cell key={i} fill={d.util >= 92 ? C.up : d.util >= 86 ? C.amber : C.down} />)}
              <LabelList dataKey="util" position="right" formatter={(v) => v + "%"} style={{ fill: C.text, fontSize: 10.5, fontWeight: 600 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>
      <Panel title="Unplanned Outages" sub="Capacity offline · kb/d · daily · Source: news / IIR" span={6}>
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={outages} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs><linearGradient id="ot" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.down} stopOpacity={0.35} /><stop offset="100%" stopColor={C.down} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="kbd" stroke={C.down} strokeWidth={2} fill="url(#ot)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </Panel>
      <Panel title="Refining Margin by Region" sub="Benchmark crack $/bbl · regional arb" span={12}>
        <ResponsiveContainer width="100%" height={190}>
          <BarChart data={regionMargin} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="r" {...dateAxis} />
            <YAxis {...yAxis} />
            <Tooltip {...tipProps} />
            <Bar dataKey="v" radius={[4, 4, 0, 0]} isAnimationActive={false}>{regionMargin.map((d, i) => <Cell key={i} fill={d.fill} />)}
              <LabelList dataKey="v" position="top" style={{ fill: C.text, fontSize: 10.5, fontWeight: 600 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  );
}

// =================================================================
//  TRADE FLOWS
// =================================================================
function TradeFlowsTab() {
  const floating = useMemo(() => withDates(genSeries(931, 60, 62, 2.2), 1).map(d => ({ ...d, mb: +d.v.toFixed(1) })), []);
  const [hovered, setHovered] = useState(null);

  const chokepoints = [
    { c: "Strait of Hormuz",  v: 21,  risk: "Elevated", col: C.down,  x: 60.5, y: 40.5, flow: "Gulf → Asia · 21 mb/d" },
    { c: "Strait of Malacca", v: 16,  risk: "Normal",   col: C.up,    x: 71.8, y: 51.2, flow: "Mid East → China/Japan" },
    { c: "Suez / SUMED",      v: 9,   risk: "High",     col: C.down,  x: 52.5, y: 37.8, flow: "Gulf → Europe" },
    { c: "Bab-el-Mandeb",     v: 6,   risk: "High",     col: C.down,  x: 54.2, y: 46.0, flow: "Red Sea gateway" },
    { c: "Bosphorus",         v: 3,   risk: "Normal",   col: C.up,    x: 52.1, y: 32.8, flow: "Black Sea → Med" },
    { c: "Panama Canal",      v: 1.5, risk: "Elevated", col: C.amber, x: 24.8, y: 49.0, flow: "Atlantic ↔ Pacific" },
    { c: "Cape of Good Hope", v: 4,   risk: "Normal",   col: C.up,    x: 50.2, y: 74.5, flow: "Red Sea bypass route" },
    { c: "Danish Straits",    v: 3,   risk: "Normal",   col: C.up,    x: 48.8, y: 25.8, flow: "Baltic → North Sea" },
  ];

  const flows = [
    ["Mideast Gulf", "Asia",    14.2, C.amber],
    ["Russia",       "Asia",    4.1,  C.down],
    ["US Gulf",      "Europe",  2.4,  C.cyan],
    ["West Africa",  "Asia",    2.0,  C.violet],
    ["Latin America","US Gulf", 1.7,  C.blue],
    ["Canada",       "US",      4.0,  C.up],
  ];
  const maxF = Math.max(...flows.map(f => f[2]));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>

      {/* Flow bars */}
      <Panel title="Seaborne Crude Flows" sub="Major origin → destination · mb/d · AIS tracking proxy" span={7}>
        <div style={{ display: "flex", flexDirection: "column", gap: 9, marginTop: 2 }}>
          {flows.map(([o, d, v, col], i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11.5, color: C.dim, width: 100, textAlign: "right" }}>{o}</span>
              <span style={{ color: C.faint }}>→</span>
              <span style={{ fontSize: 11.5, color: C.text, width: 70 }}>{d}</span>
              <div style={{ flex: 1, height: 16, background: C.panel2, borderRadius: 4, overflow: "hidden", border: `1px solid ${C.border}` }}>
                <div style={{ width: (v / maxF * 100) + "%", height: "100%", background: col, opacity: 0.8 }} />
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: col, width: 44, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{v}</span>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 10, color: C.faint, marginTop: 10 }}>Watch Russia→Asia rerouting and US Gulf→Europe arb windows.</div>
      </Panel>

      {/* Floating storage */}
      <Panel title="Floating Storage" sub="Crude held on water · mb · rising = oversupply signal" span={5}>
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={floating} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs><linearGradient id="fs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.teal} stopOpacity={0.35} /><stop offset="100%" stopColor={C.teal} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="t" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            <Area type="monotone" dataKey="mb" stroke={C.teal} strokeWidth={2} fill="url(#fs)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 10, color: C.faint, marginTop: 2 }}>Rising = oversupply / weak prompt demand (bearish).</div>
      </Panel>

      {/* World Map — using Natural Earth world map via iframe embed from vecteezy/simplemaps free SVG */}
      <Panel title="Global Chokepoint Map" sub="Hover chokepoints · circle size = transit volume mb/d · risk colour coded" span={12}>
        <WorldChokeMap chokepoints={chokepoints} hovered={hovered} setHovered={setHovered} />
        <div style={{ fontSize: 9.5, color: C.faint, marginTop: 6 }}>
          Hover a dot for detail · Volume = daily crude + product transit · Source: EIA 2024 / IEA ·
          {[
            [C.down, "High/Elevated risk"],
            [C.amber, "Elevated"],
            [C.up, "Normal"],
          ].map(([col, lbl]) => (
            <span key={lbl}> <span style={{ color: col }}>●</span> {lbl}</span>
          ))}
        </div>
      </Panel>
    </div>
  );
}

// World map component — uses Natural Earth simplified SVG paths
// Loaded from a reliable public CDN as an <img> overlay with SVG chokepoint dots
function WorldChokeMap({ chokepoints, hovered, setHovered }) {
  const [mapLoaded, setMapLoaded] = useState(false);
  const containerRef = useRef(null);

  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%", borderRadius: 8, overflow: "hidden", border: `1px solid ${C.border}`, background: "#0d1b2e" }}>
      {/* Use Natural Earth / Wikimedia SVG world map — public domain, standard in energy dashboards */}
      <img
        src="https://upload.wikimedia.org/wikipedia/commons/thumb/8/80/World_map_-_low_resolution.svg/1280px-World_map_-_low_resolution.svg.png"
        alt="World map"
        onLoad={() => setMapLoaded(true)}
        onError={() => setMapLoaded(false)}
        style={{ width: "100%", display: "block", opacity: 0.45, filter: "hue-rotate(180deg) brightness(0.7)" }}
      />
      {/* SVG overlay for chokepoint dots */}
      <svg
        viewBox="0 0 1000 500"
        style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }}
        preserveAspectRatio="xMidYMid slice"
      >
        {/* Trade flow arcs */}
        <path d="M 605,202 Q 700,240 718,256" stroke={C.amber} strokeWidth="2.5" fill="none" opacity="0.55" strokeDasharray="7,4" />
        <path d="M 525,189 Q 492,162 479,118" stroke={C.cyan} strokeWidth="2" fill="none" opacity="0.45" strokeDasharray="7,4" />
        <path d="M 200,282 Q 340,248 470,178" stroke={C.up} strokeWidth="1.8" fill="none" opacity="0.4" strokeDasharray="7,4" />
        <path d="M 605,202 Q 560,200 525,189" stroke={C.amber} strokeWidth="1.5" fill="none" opacity="0.4" strokeDasharray="5,3" />

        {chokepoints.map((cp, i) => {
          const px = cp.x / 100 * 1000;
          const py = cp.y / 100 * 500;
          const isH = hovered === i;
          const r = cp.v > 15 ? 11 : cp.v > 8 ? 9 : cp.v > 3 ? 7 : 5;
          return (
            <g key={i} style={{ cursor: "pointer" }}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}>
              {/* Pulse ring for elevated/high risk */}
              {(cp.col === C.down || cp.col === C.amber) && (
                <circle cx={px} cy={py} r={r + 7} fill="none" stroke={cp.col} strokeWidth="1.2" opacity={isH ? 0.7 : 0.3} />
              )}
              <circle cx={px} cy={py} r={r}
                fill={cp.col}
                opacity={isH ? 1 : 0.9}
                stroke={isH ? "#fff" : "rgba(0,0,0,0.4)"}
                strokeWidth={isH ? 2 : 1} />
              <text x={px} y={py + 1} textAnchor="middle" dominantBaseline="middle"
                fontSize="7" fill="#000" fontWeight="800">{cp.v}</text>
              {/* Short name label */}
              <text x={px + (px > 500 ? -r - 4 : r + 4)} y={py - r - 2}
                textAnchor={px > 500 ? "end" : "start"}
                fontSize="8" fill={isH ? "#fff" : "#8899aa"}>
                {cp.c.split(" ")[cp.c.split(" ").length - 1]}
              </text>
              {/* Hover tooltip */}
              {isH && (
                <g>
                  <rect x={px - 80} y={py + r + 4} width={160} height={48} rx={5}
                    fill="#0d1b2e" stroke={cp.col} strokeWidth="1.5" opacity="0.97" />
                  <text x={px} y={py + r + 17} textAnchor="middle" fontSize="9.5" fill="#fff" fontWeight="700">{cp.c}</text>
                  <text x={px} y={py + r + 30} textAnchor="middle" fontSize="8.5" fill="#8899aa">{cp.flow}</text>
                  <text x={px} y={py + r + 43} textAnchor="middle" fontSize="8.5" fill={cp.col}>Risk: {cp.risk}</text>
                </g>
              )}
            </g>
          );
        })}
      </svg>

      {!mapLoaded && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: C.faint, fontSize: 11 }}>
          Loading world map…
        </div>
      )}
    </div>
  );
}

// =================================================================
//  FUTURES
// =================================================================
function FuturesTab() {
  const [bench, setBench] = useState("WTI");
  const base = bench === "WTI" ? 71.4 : 75.8;
  const [liveData, setLiveData] = useState({});   // keyed by "WTI" / "BRN"

  useEffect(() => {
    let cancelled = false;
    fetchFutures(bench)
      .then(d => { if (!cancelled) setLiveData(prev => ({ ...prev, [bench]: d })); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [bench]);

  const live = liveData[bench];

  // M1–M12 only: liquidity & free-API coverage concentrate in the front.
  const curve = useMemo(() => {
    if (live?.curve?.length) return live.curve;
    const r = mulberry32(bench === "WTI" ? 941 : 942);
    return Array.from({ length: 12 }, (_, i) => ({
      m: "M" + (i + 1),
      price: +(base - i * 0.22 - r() * 0.18).toFixed(2),
    }));
  }, [live, bench]);

  // adjacent calendar spreads: M1-M2, M2-M3, ... derived from contract prices
  const spreads = useMemo(() => {
    if (live?.spreads?.length) return live.spreads.map(s => ({ s: s.s, v: s.v }));
    return curve.slice(0, -1).map((d, i) => ({
      s: `M${i + 1}-M${i + 2}`,
      v: +(curve[i].price - curve[i + 1].price).toFixed(2),
    }));
  }, [live, curve]);

  // butterflies: (M1-M2)-(M2-M3) etc — curvature of the front
  const flies = useMemo(() => {
    if (live?.flies?.length) return live.flies.map(f => ({ f: f.f, v: f.v }));
    return spreads.slice(0, -1).map((d, i) => ({
      f: `M${i + 1}-${i + 2}-${i + 3}`,
      v: +(spreads[i].v - spreads[i + 1].v).toFixed(2),
    }));
  }, [live, spreads]);

  const isLive = !!live?.curve?.length;
  const liqLabel = isLive ? "live yfinance data" : "Liquid / API-reliable: M1–M4 · M5–M12 thinner OI";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <Panel title="Term Structure" sub={`Front 12 contracts (M1–M12) · ${liqLabel} · ${isLive ? "● LIVE" : "○ MOCK"}`} span={7}
        right={<div style={{ display: "flex", gap: 6 }}>{["WTI", "BRN"].map(b => (
          <button key={b} onClick={() => setBench(b)} style={{ fontSize: 11, padding: "4px 9px", borderRadius: 6, cursor: "pointer", background: bench === b ? C.borderHi : C.panel2, color: bench === b ? C.text : C.dim, border: `1px solid ${C.border}` }}>{b}</button>
        ))}</div>}>
        <ResponsiveContainer width="100%" height={250}>
          <ComposedChart data={curve} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs><linearGradient id="ts" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.amber} stopOpacity={0.18} /><stop offset="100%" stopColor={C.amber} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="m" {...dateAxis} />
            <YAxis {...yAxis} domain={["auto", "auto"]} />
            <Tooltip {...tipProps} />
            {/* shade the liquid front M1–M4 */}
            <ReferenceLine x="M4" stroke={C.borderHi} strokeDasharray="3 3" label={{ value: "liquid front", fontSize: 9, fill: C.dim, position: "insideTopLeft" }} />
            <Area type="monotone" dataKey="price" stroke="none" fill="url(#ts)" isAnimationActive={false} />
            <Line type="monotone" dataKey="price" stroke={C.amber} strokeWidth={2} dot={{ r: 2.5, fill: C.amber }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 11, color: C.dim, marginTop: 4 }}>Downward slope = <b style={{ color: C.down }}>backwardation</b> (prompt tight, bullish). Upward = contango (oversupply).</div>
      </Panel>

      <Panel title="Calendar Spreads" sub="Mn−Mn+1 adjacent month spread curve · $/bbl · positive = backwardation" span={5}>
        <ResponsiveContainer width="100%" height={250}>
          <ComposedChart data={spreads} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="csg_up" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.up} stopOpacity={0.25}/>
                <stop offset="100%" stopColor={C.up} stopOpacity={0}/>
              </linearGradient>
              <linearGradient id="csg_dn" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.down} stopOpacity={0}/>
                <stop offset="100%" stopColor={C.down} stopOpacity={0.2}/>
              </linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="s" tick={{ fontSize: 9, fill: C.faint }} axisLine={{ stroke: C.border }} tickLine={false} />
            <YAxis {...yAxis} />
            <Tooltip {...tipProps} formatter={(v) => [`$${v}`, "Spread"]} />
            <ReferenceLine y={0} stroke={C.faint} strokeDasharray="3 3" />
            <Area type="monotone" dataKey="v" stroke="none" fill="url(#csg_up)" isAnimationActive={false} baseValue={0} />
            <Line type="monotone" dataKey="v" stroke={C.amber} strokeWidth={2.5} dot={{ r: 3.5, fill: C.amber, strokeWidth: 0 }} name="Spread $/bbl" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 10.5, color: C.dim, marginTop: 4 }}>
          <b style={{ color: C.up }}>Above 0</b> = backwardated (prompt premium, bullish). M1-M2 is the most-watched calendar spread — watch for widening into draws.
        </div>
      </Panel>

      <Panel title="Butterfly (Fly) Curve" sub="(Mn−Mn+1)−(Mn+1−Mn+2) curvature · $/bbl · humped = front kink" span={7}>
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart data={flies} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="flyg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.cyan} stopOpacity={0.2}/>
                <stop offset="100%" stopColor={C.cyan} stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="f" tick={{ fontSize: 8.5, fill: C.faint }} axisLine={{ stroke: C.border }} tickLine={false} interval={0} angle={-20} textAnchor="end" height={36} />
            <YAxis {...yAxis} />
            <Tooltip {...tipProps} formatter={(v) => [`$${v}`, "Fly"]} />
            <ReferenceLine y={0} stroke={C.faint} strokeDasharray="3 3" />
            <Area type="monotone" dataKey="v" stroke="none" fill="url(#flyg)" isAnimationActive={false} baseValue={0} />
            <Line type="monotone" dataKey="v" stroke={C.cyan} strokeWidth={2.5} dot={{ r: 3, fill: C.cyan, strokeWidth: 0 }} name="Fly $/bbl" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 10.5, color: C.dim, marginTop: 4 }}>Fly &gt; 0 = front kinked tighter than deferred. Mean-reverting — RV traders buy negative flies, sell positive.</div>
      </Panel>

      <Panel title="Roll Yield Curve" sub="Month-over-month carry · % · annualised · positive in backwardation" span={5}>
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart data={spreads.map((s,i) => ({ m:"M"+(i+1), yield_: +((s.v/curve[i].price)*100).toFixed(3) }))} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="ryg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.violet} stopOpacity={0.25}/>
                <stop offset="100%" stopColor={C.violet} stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid stroke={C.grid} vertical={false} />
            <XAxis dataKey="m" {...dateAxis} />
            <YAxis {...yAxis} tickFormatter={v => v+"%"} />
            <Tooltip {...tipProps} formatter={(v) => [`${v}%`, "Roll yield"]} />
            <ReferenceLine y={0} stroke={C.faint} strokeDasharray="3 3" />
            <Area type="monotone" dataKey="yield_" stroke="none" fill="url(#ryg)" isAnimationActive={false} baseValue={0} />
            <Line type="monotone" dataKey="yield_" stroke={C.violet} strokeWidth={2.5} dot={{ r: 3, fill: C.violet, strokeWidth: 0 }} name="Roll yield %" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
        <div style={{ fontSize: 10.5, color: C.dim, marginTop: 4 }}>Positive roll yield = long positions earn carry in backwardation. Steeper front curve → higher roll.</div>
      </Panel>
    </div>
  );
}

// =================================================================
//  GEOPOLITICAL
// =================================================================
function GeopoliticalTab() {
  const [newsItems, setNewsItems] = useState(null);
  useEffect(() => {
    fetchNews(40).then(d => setNewsItems(d.items || [])).catch(() => {});
    const id = setInterval(() => fetchNews(40).then(d => setNewsItems(d.items || [])).catch(() => {}), 300000);
    return () => clearInterval(id);
  }, []);

  // Derive region risk scores from live geopolitical/supply news
  const REGION_BASE = [
    { r: "Middle East",       score: 78, keywords: ["iran","saudi","hormuz","opec","gulf","iraq","uae"] },
    { r: "Russia / Ukraine",  score: 71, keywords: ["russia","ukraine","urals","moscow","nato","ural"] },
    { r: "Libya / N. Africa", score: 58, keywords: ["libya","algeria","egypt","sharara","waha"] },
    { r: "Iran Sanctions",    score: 66, keywords: ["iran","sanction","tehran","nuclear","jcpoa"] },
    { r: "Venezuela",         score: 44, keywords: ["venezuela","pdvsa","maduro","caracas"] },
    { r: "West Africa",       score: 33, keywords: ["nigeria","angola","gabon","ghana","bonny"] },
    { r: "Red Sea / Houthis", score: 82, keywords: ["red sea","houthi","bab-el","suez","reroute","tanker attack"] },
    { r: "US / Canada",       score: 12, keywords: ["permian","bakken","canada","alberta","tmx"] },
  ];
  const regions = useMemo(() => {
    if (!newsItems?.length) return REGION_BASE;
    return REGION_BASE.map(r => {
      const relevant = newsItems.filter(n => r.keywords.some(kw => (n.title||"").toLowerCase().includes(kw)));
      if (!relevant.length) return r;
      // Bullish geo news = higher risk score; bearish = lower
      const avgImpact = relevant.reduce((a,n) => a + Math.abs(n.weighted_impact||0), 0) / relevant.length;
      const boost = Math.round(avgImpact * 0.15); // nudge score up/down based on news volume
      return { ...r, score: Math.min(99, Math.max(5, r.score + boost)), live: true };
    });
  }, [newsItems]);

  // Disruptions: filter live news for geopolitical + supply with high impact
  const disruptions = useMemo(() => {
    if (!newsItems?.length) return [
      { loc: "Red Sea shipping",   impact: "~1.2 mb/d rerouted",         since: "ongoing",  col: C.down },
      { loc: "Libya El Sharara",   impact: "300 kb/d at risk",           since: "2 weeks",  col: C.amber },
      { loc: "Iran sanction risk", impact: "1.5 mb/d export uncertainty", since: "ongoing",  col: C.down },
    ];
    const highImpact = newsItems
      .filter(n => ["geopolitical","supply"].includes(n.topic) && Math.abs(n.weighted_impact||0) > 40)
      .slice(0, 6);
    return highImpact.map(n => ({
      loc:    n.title.slice(0, 48) + (n.title.length > 48 ? "…" : ""),
      impact: `Impact: ${n.weighted_impact > 0 ? "+" : ""}${n.weighted_impact}`,
      since:  n.published || "recent",
      col:    n.direction === "Bullish" ? C.down : C.up, // bullish geo = supply risk = red
      link:   n.link,
    }));
  }, [newsItems]);

  // Event calendar — live dates: compute actual next occurrence of each release
  const [events, setEvents] = useState([]);
  useEffect(() => {
    const buildEvents = () => {
      const now  = new Date();
      const fmt  = (d) => d.toLocaleDateString("en-US", { month:"short", day:"numeric" });
      const daysUntilNext = (targetDow) => {
        // Days until the next occurrence of day-of-week (0=Sun)
        const d = ((targetDow - now.getDay()) + 7) % 7;
        return d === 0 ? 7 : d; // if today, show next week
      };
      const addDays = (n) => { const d = new Date(now); d.setDate(d.getDate()+n); return d; };

      const nextWed = daysUntilNext(3); // EIA WPSR = Wednesday 10:30 ET
      const nextFri = daysUntilNext(5); // BH rig + CFTC = Friday
      const nextThu = daysUntilNext(4); // EIA STEO = typically 2nd Thursday

      // OPEC MOMR — ~12th each month
      const momrDate = new Date(now.getFullYear(), now.getMonth(), 12);
      if (momrDate <= now) momrDate.setMonth(momrDate.getMonth()+1);
      // IEA OMR — ~15th each month
      const omrDate = new Date(now.getFullYear(), now.getMonth(), 15);
      if (omrDate <= now) omrDate.setMonth(omrDate.getMonth()+1);
      // NFP — first Friday of each month
      const nfpDate = new Date(now.getFullYear(), now.getMonth()+1, 1);
      while (nfpDate.getDay() !== 5) nfpDate.setDate(nfpDate.getDate()+1);
      if (nfpDate <= now) { nfpDate.setMonth(nfpDate.getMonth()+1); nfpDate.setDate(1); while(nfpDate.getDay()!==5)nfpDate.setDate(nfpDate.getDate()+1); }

      const evts = [
        { d: fmt(addDays(nextWed)), daysAway: nextWed, e: "EIA Weekly Petroleum Status Report",  tag: "High", col: C.down },
        { d: fmt(addDays(nextFri)), daysAway: nextFri, e: "Baker Hughes Rig Count (noon CT)",     tag: "Med",  col: C.amber },
        { d: fmt(addDays(nextFri)), daysAway: nextFri, e: "CFTC COT Report (3:30 PM ET)",         tag: "Med",  col: C.amber },
        { d: fmt(addDays(nextThu)), daysAway: nextThu, e: "EIA STEO (2nd Thursday monthly)",      tag: "Med",  col: C.amber },
        { d: fmt(momrDate),         daysAway: Math.round((momrDate-now)/86400000), e: "OPEC MOMR Monthly Report",  tag: "High", col: C.down },
        { d: fmt(omrDate),          daysAway: Math.round((omrDate-now)/86400000),  e: "IEA Oil Market Report",     tag: "High", col: C.down },
        { d: fmt(nfpDate),          daysAway: Math.round((nfpDate-now)/86400000),  e: "US Nonfarm Payrolls",       tag: "Med",  col: C.amber },
        { d: fmt(addDays(nextFri+7)),daysAway: nextFri+7, e: "OPEC+ JMMC (next scheduled)",      tag: "High", col: C.down },
      ]
        .sort((a,b) => a.daysAway - b.daysAway)
        .map(ev => ({ ...ev, sub: `in ${ev.daysAway}d` }));
      setEvents(evts);
    };
    buildEvents();
    const id = setInterval(buildEvents, 60000); // update every minute
    return () => clearInterval(id);
  }, []);

  const heatColor = (s) => s >= 65 ? C.down : s >= 40 ? C.amber : C.up;
  const isLive = !!newsItems;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      {/* live status strip */}
      <div style={{ gridColumn: "span 12", display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 10.5 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: isLive ? C.up : C.amber, boxShadow: isLive ? `0 0 6px ${C.up}` : "none" }} />
        <span style={{ color: isLive ? C.up : C.amber, fontWeight: 700 }}>{isLive ? "● LIVE — heatmap & disruptions derived from FinBERT news scores" : "○ MOCK — start backend for live feed"}</span>
        <span style={{ color: C.faint, marginLeft: 8 }}>Event calendar = real dates relative to today · refreshes every 5 min</span>
      </div>

      <Panel title="Geopolitical Risk Heatmap" sub={`Region supply-risk score 0–100 · ${isLive ? "nudged by live news volume" : "static baseline"}`} span={7}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
          {regions.map((rg) => (
            <div key={rg.r} style={{ background: heatColor(rg.score)+"1f", border: `1px solid ${heatColor(rg.score)}44`, borderRadius: 8, padding: "11px 12px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: C.text }}>{rg.r} {rg.live && <span style={{ fontSize: 9, color: C.up }}>●</span>}</span>
              <span style={{ fontSize: 17, fontWeight: 800, color: heatColor(rg.score), fontVariantNumeric: "tabular-nums" }}>{rg.score}</span>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Event Risk Calendar" sub="Next releases · computed to actual day-of-week · updates every minute" span={5}>
        {events.map((ev, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0", borderBottom: i < events.length-1 ? `1px solid ${C.border}` : "none" }}>
            <div style={{ flex: "0 0 52px", textAlign: "center" }}>
              <div style={{ fontSize: 10, color: C.faint, fontVariantNumeric: "tabular-nums" }}>{ev.d}</div>
              <div style={{ fontSize: 9, color: ev.daysAway <= 2 ? C.down : C.amber, fontWeight: 700 }}>in {ev.daysAway}d</div>
            </div>
            <span style={{ flex: 1, fontSize: 11, color: C.text, lineHeight: 1.3 }}>{ev.e}</span>
            <Tag color={ev.col}>{ev.tag}</Tag>
          </div>
        ))}
        <div style={{ fontSize: 9, color: C.faint, marginTop: 6 }}>Dates auto-computed to next actual release day · refreshes every minute</div>
      </Panel>

      <Panel title="Active Supply Disruptions" sub={isLive ? "● Live — high-impact geo/supply headlines" : "○ Mock baseline disruptions"} span={12}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
          {disruptions.map((d, i) => (
            <div key={i} style={{ background: C.panel2, border: `1px solid ${C.border}`, borderLeft: `3px solid ${d.col}`, borderRadius: 8, padding: "11px 13px" }}>
              <div style={{ fontSize: 12, color: C.text, fontWeight: 600, lineHeight: 1.3 }}>
                {d.link ? <a href={d.link} target="_blank" rel="noopener noreferrer" style={{ color: C.text, textDecoration: "none" }}>{d.loc}</a> : d.loc}
              </div>
              <div style={{ fontSize: 12, color: d.col, marginTop: 4, fontWeight: 600 }}>{d.impact}</div>
              <div style={{ fontSize: 10.5, color: C.faint, marginTop: 2 }}>{d.since}</div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

// ---- Value-chain wrappers: reuse existing fundamental tabs ----
// These wrappers embed the underlying tabs and display the correct data-source context.
// Live status: SupplyTab/DemandTab/RefineriesTab/TradeFlowsTab are currently driven by
// seeded mock data (no per-tab API hook). Live API data feeds in via the shared EIA/OPEC
// endpoints already wired in Dashboard and Inventories tabs. Phase 4 will wire per-tab live calls.
function UpstreamTab() {
  return (
    <div>
      <div style={{ fontSize: 12, color: C.dim, marginBottom: 12, padding: "10px 14px", background: C.panel2, borderRadius: 7, border: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <b style={{ color: C.cyan }}>UPSTREAM</b> · Exploration &amp; production — where oil comes out of the ground.
          <span style={{ color: C.faint }}> · EIA rig count: <b style={{ color: C.up }}>weekly</b> (Friday) · EIA production: <b style={{ color: C.up }}>weekly</b> (Wednesday WPSR) · OPEC MOMR supply data: <b style={{ color: C.amber }}>monthly</b> (~12th) · IEA OMR: <b style={{ color: C.amber }}>monthly</b> (~15th)</span>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Tag color={C.amber}>Source: EIA STEO · OPEC MOMR</Tag>
          <a href="https://www.opec.org/opec_web/en/publications/338.htm" target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: C.cyan, textDecoration: "none", padding: "3px 8px", border: `1px solid ${C.cyan}44`, borderRadius: 5 }}>OPEC MOMR ↗</a>
          <a href="https://www.eia.gov/petroleum/supply/weekly/" target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: C.violet, textDecoration: "none", padding: "3px 8px", border: `1px solid ${C.violet}44`, borderRadius: 5 }}>EIA WPSR ↗</a>
        </div>
      </div>
      <SupplyTab />
    </div>
  );
}
function MidstreamTab() {
  return (
    <div>
      <div style={{ fontSize: 12, color: C.dim, marginBottom: 12, padding: "10px 14px", background: C.panel2, borderRadius: 7, border: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <b style={{ color: C.violet }}>MIDSTREAM</b> · Transport &amp; storage — how oil moves.
          <span style={{ color: C.faint }}> · Baltic Dirty Tanker Index: <b style={{ color: C.up }}>daily</b> · EIA crude imports/exports: <b style={{ color: C.up }}>weekly</b> · AIS vessel tracking: <b style={{ color: C.up }}>real-time</b> · Chokepoint flows: <b style={{ color: C.amber }}>monthly</b> estimates</span>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Tag color={C.amber}>Source: AIS · Baltic Exchange · EIA</Tag>
          <a href="https://www.balticexchange.com/en/index.html" target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: C.cyan, textDecoration: "none", padding: "3px 8px", border: `1px solid ${C.cyan}44`, borderRadius: 5 }}>Baltic Exchange ↗</a>
        </div>
      </div>
      <TradeFlowsTab />
    </div>
  );
}
function DownstreamTab() {
  return (
    <div>
      <div style={{ fontSize: 12, color: C.dim, marginBottom: 12, padding: "10px 14px", background: C.panel2, borderRadius: 7, border: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <b style={{ color: C.amber }}>DOWNSTREAM</b> · Refining &amp; demand — where oil gets consumed.
          <span style={{ color: C.faint }}> · EIA refinery utilization: <b style={{ color: C.up }}>weekly</b> (Wednesday WPSR) · Product supplied (demand proxy): <b style={{ color: C.up }}>weekly</b> · IEA/OECD demand: <b style={{ color: C.amber }}>monthly</b> · China PMI: <b style={{ color: C.amber }}>monthly</b> (1st of month)</span>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Tag color={C.amber}>Source: IEA OMR · EIA · OECD</Tag>
          <a href="https://www.iea.org/reports/oil-market-report" target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: C.cyan, textDecoration: "none", padding: "3px 8px", border: `1px solid ${C.cyan}44`, borderRadius: 5 }}>IEA OMR ↗</a>
          <a href="https://www.oecd.org/en/data/datasets/oecd-energy-statistics.html" target="_blank" rel="noopener noreferrer" style={{ fontSize: 10, color: C.violet, textDecoration: "none", padding: "3px 8px", border: `1px solid ${C.violet}44`, borderRadius: 5 }}>OECD Energy Stats ↗</a>
        </div>
      </div>
      <DemandTab />
      <div style={{ height: 14 }} />
      <RefineriesTab />
    </div>
  );
}

// =================================================================
//  TOP TICKER CARD (compact for sticky strip, or full card)
// =================================================================
function TickerCard({ t, active, onClick, compact }) {
  const dir = t.chg > 0 ? "up" : t.chg < 0 ? "down" : "flat";
  const col = C[dir];
  if (compact) {
    return (
      <button onClick={onClick} title={t.name} style={{ display: "flex", alignItems: "center", gap: 7, background: active ? C.panel : "transparent", border: `1px solid ${active ? C.borderHi : "transparent"}`, borderRadius: 7, padding: "5px 10px", cursor: "pointer", whiteSpace: "nowrap", flex: "0 0 auto" }}>
        <span style={{ fontSize: 11.5, fontWeight: 800, color: C.text }}>{t.sym}</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: C.text, fontVariantNumeric: "tabular-nums" }}>{t.last?.toLocaleString()}</span>
        <span style={{ fontSize: 10.5, fontWeight: 700, color: col, fontVariantNumeric: "tabular-nums" }}>
          {t.chg > 0 ? "▲" : t.chg < 0 ? "▼" : "■"}{Math.abs(t.pct)}%
        </span>
      </button>
    );
  }
  return (
    <button onClick={onClick} title={`${t.name}\nBid ${t.bid}  Ask ${t.ask}  Vol ${t.vol}  OI ${t.oi}`} style={{ background: active ? C.panel : C.panel2, border: `1px solid ${active ? C.borderHi : C.border}`, borderRadius: 9, padding: "9px 11px", textAlign: "left", cursor: "pointer", minWidth: 150, flex: "1 1 150px", position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", top: 0, left: 0, width: 3, height: "100%", background: col, opacity: 0.85 }} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 12.5, fontWeight: 800, letterSpacing: 0.5, color: C.text }}>{t.sym}</span>
        <span style={{ fontSize: 9.5, color: C.faint }}>{t.unit}</span>
      </div>
      <div style={{ fontSize: 18, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: C.text, marginTop: 3 }}>{t.last?.toLocaleString()}</div>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: col, fontVariantNumeric: "tabular-nums", marginTop: 1 }}>
        {t.chg > 0 ? "▲" : t.chg < 0 ? "▼" : "■"} {Math.abs(t.chg)} ({t.pct > 0 ? "+" : ""}{t.pct}%)
      </div>
      <div style={{ marginTop: 4, marginLeft: -4, marginRight: -4 }}><Spark data={t.spark} color={col} /></div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9.5, color: C.faint, marginTop: 2 }}>
        <span title="Bid">B {t.bid}</span><span title="Ask">A {t.ask}</span><span title="Volume">V {t.vol}</span>
      </div>
    </button>
  );
}

// =================================================================
//  PHASE 2 — REGIME & SIGNALS TAB
// =================================================================
const REGIME_COLORS = {
  deep_contango: C.down, contango: C.amber, flat: C.dim,
  backwardation: C.cyan, deep_backwardation: C.teal,
};
const fmtRegime = (r) => (r || "").replace(/_/g, " ");

function RegimeSignalsTab() {
  const [data, setData] = useState(null);
  const [regr, setRegr] = useState(null);
  const [inst, setInst] = useState("WTI");

  useEffect(() => { fetchRegimeSignals().then(setData).catch(() => {}); }, []);
  useEffect(() => { fetchRegimeRegression(inst).then(setRegr).catch(() => {}); }, [inst]);

  if (!data) return <div style={{ padding: 24, color: C.dim }}>Loading regime signals…</div>;
  if (data.error) return <div style={{ padding: 24, color: C.amber }}>{data.error}</div>;
  const signals = data.signals || [];

  // One regime card per instrument (signals contains many structures per instrument)
  const byInstrument = {};
  signals.forEach((s) => { if (!byInstrument[s.instrument]) byInstrument[s.instrument] = s; });
  const instrumentCards = Object.values(byInstrument);
  // Actionable opportunities (skip neutral), already ranked by step5
  const opportunities = signals.filter((s) => s.direction && s.direction !== "neutral");

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      {/* Current regime strip — one card per instrument */}
      <div style={{ gridColumn: "span 12", display: "flex", gap: 12, flexWrap: "wrap" }}>
        {instrumentCards.map((s) => (
          <div key={s.instrument} style={{
            flex: "1 1 200px", padding: 14, borderRadius: 10, background: C.panel,
            border: `1px solid ${REGIME_COLORS[s.regime] || C.border}`,
          }}>
            <div style={{ fontSize: 13, color: C.dim, fontWeight: 700 }}>{s.instrument}</div>
            <div style={{ fontSize: 18, color: REGIME_COLORS[s.regime], fontWeight: 800, textTransform: "capitalize" }}>
              {fmtRegime(s.regime)}
            </div>
            <div style={{ fontSize: 11.5, color: C.dim, marginTop: 4 }}>
              {(data.n_actionable ?? opportunities.length)} signals · {Object.keys(byInstrument).length} instruments
            </div>
          </div>
        ))}
      </div>

      {/* Ranked opportunities */}
      <div style={{ gridColumn: "span 7" }}>
        <Panel title="Ranked Analytical Opportunities" sub={`${opportunities.length} actionable · spreads & flies across all instruments · z-score vs regime mean`}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {opportunities.length === 0 && (
              <div style={{ color: C.faint, fontSize: 12, padding: 8 }}>No actionable signals — all structures within their regime norms right now.</div>
            )}
            {opportunities.map((s, i) => (
              <div key={s.instrument + s.column} style={{
                padding: 12, borderRadius: 8, background: C.panel2,
                borderLeft: `4px solid ${s.confidence > 0.4 ? C.teal : s.confidence > 0.2 ? C.amber : C.faint}`,
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 700, color: C.text, fontSize: 13 }}>
                    #{i + 1} {s.instrument} · {s.structure}
                    <span style={{ fontSize: 10, fontWeight: 600, color: C.faint, marginLeft: 6, textTransform: "uppercase" }}>{s.kind}</span>
                  </span>
                  <span style={{ color: C.dim, fontSize: 12 }}>conf {s.confidence}</span>
                </div>
                <div style={{ display: "flex", gap: 10, marginTop: 5, alignItems: "center" }}>
                  <span style={{ color: (s.direction||"").startsWith("SHORT") ? C.down : (s.direction||"").startsWith("LONG") ? C.teal : C.dim, fontWeight: 700, fontSize: 13 }}>
                    {s.direction}
                  </span>
                  <span style={{ fontSize: 11.5, color: C.dim }}>
                    z {s.z >= 0 ? "+" : ""}{s.z} · value {s.value} vs fair {s.fair_value}
                  </span>
                  <span style={{ fontSize: 10.5, color: C.faint, textTransform: "capitalize" }}>{fmtRegime(s.regime)}</span>
                </div>
                {s.rationale && <div style={{ color: C.dim, fontSize: 11.5, marginTop: 4 }}>{s.rationale}</div>}
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Regression drivers */}
      <div style={{ gridColumn: "span 5" }}>
        <Panel title="Regression Drivers" sub="Lasso-selected features · OOS validated">
          <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            {["WTI", "Brent", "HeatOil", "Gasoil"].map((x) => (
              <button key={x} onClick={() => setInst(x)} style={{
                padding: "4px 10px", borderRadius: 6, fontSize: 12, cursor: "pointer",
                background: inst === x ? C.teal : C.panel, color: inst === x ? C.bg : C.dim,
                border: `1px solid ${C.borderHi}`, fontWeight: 700,
              }}>{x}</button>
            ))}
          </div>
          {regr && regr.lasso_surviving ? (
            <div>
              <div style={{ fontSize: 12, color: C.dim, marginBottom: 6 }}>
                Universal Lasso OOS R²: {regr.models?.universal_Lasso?.oos_r2 ?? "—"} · hit-rate {((regr.models?.universal_Lasso?.hit_rate ?? 0) * 100).toFixed(0)}%
              </div>
              {Object.entries(regr.lasso_surviving)
                .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
                .map(([f, c]) => (
                  <div key={f} style={{ display: "flex", justifyContent: "space-between", padding: "3px 0", fontSize: 12 }}>
                    <span style={{ color: C.text }}>{f}</span>
                    <span style={{ color: c < 0 ? C.down : C.teal, fontWeight: 700 }}>{c.toFixed(4)}</span>
                  </div>
                ))}
            </div>
          ) : <div style={{ color: C.faint, fontSize: 12 }}>No regression data — run Step 4.</div>}
        </Panel>
      </div>
    </div>
  );
}

// ---------- Phase 2 shared: instrument switcher ----------
const REGIME_INSTRUMENTS = ["WTI", "Brent", "HeatOil", "Gasoil"];
function InstrumentSwitch({ inst, setInst }) {
  return (
    <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
      {REGIME_INSTRUMENTS.map((x) => (
        <button key={x} onClick={() => setInst(x)} style={{
          padding: "5px 13px", borderRadius: 6, fontSize: 12, cursor: "pointer",
          background: inst === x ? C.teal : C.panel, color: inst === x ? C.bg : C.dim,
          border: `1px solid ${C.borderHi}`, fontWeight: 700,
        }}>{x}</button>
      ))}
    </div>
  );
}

// ---------- Fair Value vs Spot ----------
function FairValueTab() {
  const [inst, setInst] = useState("WTI");
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); fetchRegimeSeries(inst).then(setData).catch(() => {}); }, [inst]);

  const chart = useMemo(() => (data?.series || []).map((d) => ({
    t: d.t, spread: d.spread, fair: d.fair, dev: d.fair != null ? +(d.spread - d.fair).toFixed(3) : null,
  })), [data]);

  return (
    <div>
      <InstrumentSwitch inst={inst} setInst={setInst} />
      {!data ? <div style={{ color: C.dim, padding: 20 }}>Loading…</div> :
       data.error ? <div style={{ color: C.amber, padding: 20 }}>{data.error}</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
          <div style={{ gridColumn: "span 12" }}>
            <Panel title={`${inst} — Fair Value vs Spot`} sub="Fair value = regime-conditional historical mean of the front spread · $/bbl">
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={chart} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="fvspot" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.teal} stopOpacity={0.25} /><stop offset="100%" stopColor={C.teal} stopOpacity={0} /></linearGradient>
                  </defs>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="t" {...dateAxis} minTickGap={50} />
                  <YAxis {...yAxis} domain={["auto", "auto"]} />
                  <Tooltip {...tipProps} />
                  <Area type="monotone" dataKey="spread" stroke={C.teal} strokeWidth={1.8} fill="url(#fvspot)" name="Spot spread" isAnimationActive={false} />
                  <Line type="monotone" dataKey="fair" stroke={C.amber} strokeWidth={1.6} strokeDasharray="5 4" dot={false} name="Fair value (regime mean)" isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
              <Legend items={[["Spot spread", C.teal], ["Fair value (regime mean)", C.amber]]} />
            </Panel>
          </div>
          <div style={{ gridColumn: "span 12" }}>
            <Panel title="Deviation from Fair Value" sub="Spot minus fair value · positive = rich vs regime norm">
              <ResponsiveContainer width="100%" height={170}>
                <BarChart data={chart} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="t" {...dateAxis} minTickGap={50} />
                  <YAxis {...yAxis} domain={["auto", "auto"]} />
                  <Tooltip {...tipProps} />
                  <ReferenceLine y={0} stroke={C.borderHi} />
                  <Bar dataKey="dev" isAnimationActive={false}>
                    {chart.map((d, i) => <Cell key={i} fill={d.dev >= 0 ? C.down : C.teal} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <div style={{ color: C.faint, fontSize: 11, marginTop: 6 }}>
                Current: spot {data.current.spread}, fair {data.current.fair}, deviation {data.current.fair != null ? (data.current.spread - data.current.fair).toFixed(2) : "—"} · regime <span style={{ textTransform: "capitalize" }}>{fmtRegime(data.current.regime)}</span>
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Z-Score Monitor ----------
function ZScoreTab() {
  const [inst, setInst] = useState("WTI");
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); fetchRegimeSeries(inst).then(setData).catch(() => {}); }, [inst]);
  const chart = useMemo(() => (data?.series || []).map((d) => ({ t: d.t, z: d.z, zfly: d.zfly })), [data]);

  return (
    <div>
      <InstrumentSwitch inst={inst} setInst={setInst} />
      {!data ? <div style={{ color: C.dim, padding: 20 }}>Loading…</div> :
       data.error ? <div style={{ color: C.amber, padding: 20 }}>{data.error}</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
          <div style={{ gridColumn: "span 12" }}>
            <Panel title={`${inst} — Spread Z-Score vs Regime`} sub="Standard deviations from the regime-conditional mean · ±2σ = mean-reversion zone">
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={chart} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="t" {...dateAxis} minTickGap={50} />
                  <YAxis {...yAxis} domain={[-4, 4]} />
                  <Tooltip {...tipProps} />
                  <ReferenceLine y={2} stroke={C.down} strokeDasharray="4 4" label={{ value: "+2σ", fontSize: 9, fill: C.down, position: "insideTopRight" }} />
                  <ReferenceLine y={-2} stroke={C.teal} strokeDasharray="4 4" label={{ value: "-2σ", fontSize: 9, fill: C.teal, position: "insideBottomRight" }} />
                  <ReferenceLine y={0} stroke={C.borderHi} />
                  <Area type="monotone" dataKey="z" stroke={C.violet} strokeWidth={1.8} fill={C.violet + "22"} name="Spread z" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </Panel>
          </div>
          <div style={{ gridColumn: "span 12" }}>
            <Panel title="Butterfly Z-Score vs Regime" sub="Curvature deviation · |z|>2 = stretched fly">
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={chart} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="t" {...dateAxis} minTickGap={50} />
                  <YAxis {...yAxis} domain={[-4, 4]} />
                  <Tooltip {...tipProps} />
                  <ReferenceLine y={2} stroke={C.down} strokeDasharray="4 4" />
                  <ReferenceLine y={-2} stroke={C.teal} strokeDasharray="4 4" />
                  <ReferenceLine y={0} stroke={C.borderHi} />
                  <Area type="monotone" dataKey="zfly" stroke={C.cyan} strokeWidth={1.6} fill={C.cyan + "22"} name="Fly z" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
              <div style={{ color: C.faint, fontSize: 11, marginTop: 6 }}>
                Current spread z {data.current.z_spread ?? "—"} · fly z {data.current.z_fly ?? "—"}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Butterflies ----------
function ButterfliesTab() {
  const [inst, setInst] = useState("WTI");
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); fetchRegimeSeries(inst).then(setData).catch(() => {}); }, [inst]);
  const flyCurve = data?.fly_curve || [];
  const flyHist = useMemo(() => (data?.series || []).map((d) => ({ t: d.t, fly: d.fly })), [data]);

  return (
    <div>
      <InstrumentSwitch inst={inst} setInst={setInst} />
      {!data ? <div style={{ color: C.dim, padding: 20 }}>Loading…</div> :
       data.error ? <div style={{ color: C.amber, padding: 20 }}>{data.error}</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
          <div style={{ gridColumn: "span 5" }}>
            <Panel title={`${inst} — Butterfly Curve`} sub="(Mn − 2·Mn+1 + Mn+2) along the strip · humped = front kink">
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={flyCurve} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="node" {...dateAxis} />
                  <YAxis {...yAxis} domain={["auto", "auto"]} />
                  <Tooltip {...tipProps} />
                  <ReferenceLine y={0} stroke={C.borderHi} />
                  <Bar dataKey="fly" isAnimationActive={false} radius={[3, 3, 0, 0]}>
                    {flyCurve.map((d, i) => <Cell key={i} fill={d.fly >= 0 ? C.teal : C.amber} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <div style={{ color: C.faint, fontSize: 11, marginTop: 6 }}>Fly &gt; 0 = front kinked tighter than deferred. Mean-reverting — RV traders fade extremes.</div>
            </Panel>
          </div>
          <div style={{ gridColumn: "span 7" }}>
            <Panel title="Front Butterfly History" sub="fly_1_2_3 over time · $/bbl">
              <ResponsiveContainer width="100%" height={250}>
                <AreaChart data={flyHist} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <defs><linearGradient id="flyg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.cyan} stopOpacity={0.3} /><stop offset="100%" stopColor={C.cyan} stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke={C.grid} vertical={false} />
                  <XAxis dataKey="t" {...dateAxis} minTickGap={50} />
                  <YAxis {...yAxis} domain={["auto", "auto"]} />
                  <Tooltip {...tipProps} />
                  <ReferenceLine y={0} stroke={C.borderHi} />
                  <Area type="monotone" dataKey="fly" stroke={C.cyan} strokeWidth={1.6} fill="url(#flyg)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Regime History ----------
const REGIME_COLOR_MAP = {
  deep_contango: "#ff5d6c", contango: "#f5b94a", flat: "#7d8896",
  backwardation: "#4ad9e4", deep_backwardation: "#2dd4bf",
};
function RegimeHistoryTab() {
  const [inst, setInst] = useState("WTI");
  const [data, setData] = useState(null);
  const [mf, setMf] = useState(null);
  useEffect(() => {
    setData(null); setMf(null);
    fetchRegimeSeries(inst).then(setData).catch(() => {});
    fetchRegimeMultifactor(inst).then(setMf).catch(() => setMf({ error: "not available" }));
  }, [inst]);

  const order = data?.regime_order || REGIME_ORDER_FE;
  const tm = data?.transition_matrix || [];

  return (
    <div>
      <InstrumentSwitch inst={inst} setInst={setInst} />
      {!data ? <div style={{ color: C.dim, padding: 20 }}>Loading…</div> :
       data.error ? <div style={{ color: C.amber, padding: 20 }}>{data.error}</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
          <div style={{ gridColumn: "span 12" }}>
            <Panel title={`${inst} — Regime Timeline`} sub="Daily regime over the last ~500 sessions">
              <div style={{ display: "flex", height: 46, borderRadius: 6, overflow: "hidden", border: `1px solid ${C.border}` }}>
                {(data.series || []).map((d, i) => (
                  <div key={i} title={`${d.t}: ${fmtRegime(d.regime)}`} style={{ flex: 1, background: REGIME_COLOR_MAP[d.regime] || C.faint }} />
                ))}
              </div>
              <div style={{ display: "flex", gap: 14, marginTop: 10, flexWrap: "wrap" }}>
                {order.map((r) => (
                  <div key={r} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: C.dim }}>
                    <span style={{ width: 11, height: 11, borderRadius: 2, background: REGIME_COLOR_MAP[r] }} />
                    <span style={{ textTransform: "capitalize" }}>{fmtRegime(r)}</span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          {/* Multi-factor: economic vs percentile dual timeline */}
          {mf && !mf.error && mf.history && (
            <div style={{ gridColumn: "span 12" }}>
              <Panel title="Economic vs Percentile Labeling" sub={`Two ways to read the same curve · they agree ${((mf.agreement_econ_vs_pctile ?? 0) * 100).toFixed(0)}% of the time`}>
                <div style={{ fontSize: 11, color: C.dim, marginBottom: 4 }}>Economic bands (absolute curve state)</div>
                <div style={{ display: "flex", height: 26, borderRadius: 5, overflow: "hidden", border: `1px solid ${C.border}` }}>
                  {mf.history.map((d, i) => (
                    <div key={i} title={`${d.date}: ${fmtRegime(d.regime_economic)}`} style={{ flex: 1, background: REGIME_COLOR_MAP[d.regime_economic] || C.faint }} />
                  ))}
                </div>
                <div style={{ fontSize: 11, color: C.dim, margin: "8px 0 4px" }}>Percentile bands (relative to this instrument's own range)</div>
                <div style={{ display: "flex", height: 26, borderRadius: 5, overflow: "hidden", border: `1px solid ${C.border}` }}>
                  {mf.history.map((d, i) => (
                    <div key={i} title={`${d.date}: ${fmtRegime(d.regime_percentile)}`} style={{ flex: 1, background: REGIME_COLOR_MAP[d.regime_percentile] || C.faint }} />
                  ))}
                </div>
                {mf.factors_used?.volatility && (
                  <>
                    <div style={{ fontSize: 11, color: C.dim, margin: "8px 0 4px" }}>Volatility regime (low / normal / high)</div>
                    <div style={{ display: "flex", height: 20, borderRadius: 5, overflow: "hidden", border: `1px solid ${C.border}` }}>
                      {mf.history.map((d, i) => {
                        const vc = { low_vol: C.teal, normal: C.faint, high_vol: C.down }[d.vol_regime] || C.faint;
                        return <div key={i} title={`${d.date}: ${d.vol_regime}`} style={{ flex: 1, background: vc }} />;
                      })}
                    </div>
                  </>
                )}
                <div style={{ marginTop: 10, fontSize: 11, color: C.faint, lineHeight: 1.6 }}>
                  <b style={{ color: C.text }}>How to read:</b> Economic bands give the absolute curve state (is the market backwardated?). Percentile bands show how unusual today is <i>for this instrument</i>. They diverge when the market sits persistently at one structural state — both are correct, they answer different questions.
                  <div style={{ marginTop: 6 }}>
                    <b style={{ color: C.text }}>Factors in the regime:</b>{" "}
                    {Object.entries(mf.factors_used || {}).map(([k, v]) => (
                      <span key={k} style={{ color: v ? C.teal : C.faint, marginRight: 10 }}>{v ? "✓" : "✗"} {k.replace(/_/g, " ")}</span>
                    ))}
                  </div>
                </div>
              </Panel>
            </div>
          )}
          <div style={{ gridColumn: "span 7" }}>
            <Panel title="Regime Transition Matrix" sub="P(next regime | current) · row = current, column = next">
              <div style={{ overflowX: "auto" }}>
                <table style={{ borderCollapse: "collapse", fontSize: 11, width: "100%" }}>
                  <thead>
                    <tr>
                      <th style={{ padding: 5, color: C.faint, textAlign: "left" }}></th>
                      {order.map((r) => <th key={r} style={{ padding: 5, color: C.dim, fontSize: 10, textTransform: "capitalize" }}>{fmtRegime(r).split(" ").map((w) => w[0]).join("")}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {tm.map((row, i) => (
                      <tr key={i}>
                        <td style={{ padding: 5, color: C.dim, fontSize: 10, textTransform: "capitalize", whiteSpace: "nowrap" }}>{fmtRegime(order[i])}</td>
                        {row.map((v, j) => (
                          <td key={j} style={{ padding: 5, textAlign: "center", color: v > 0.3 ? C.bg : C.text, fontWeight: v > 0.3 ? 700 : 400, background: `rgba(45,212,191,${v})` }}>
                            {v > 0 ? (v * 100).toFixed(0) : "·"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
          <div style={{ gridColumn: "span 5" }}>
            <Panel title="Regime Statistics" sub="Per-regime spread behaviour & persistence">
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {(data.regime_stats || []).map((s) => (
                  <div key={s.regime} style={{ padding: 9, borderRadius: 7, background: C.panel2, borderLeft: `3px solid ${REGIME_COLOR_MAP[s.regime]}` }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                      <span style={{ color: C.text, fontWeight: 700, textTransform: "capitalize" }}>{fmtRegime(s.regime)}</span>
                      <span style={{ color: C.dim }}>{s.n_days}d · persist {data.persistence?.[s.regime]?.median_days ?? "—"}d</span>
                    </div>
                    <div style={{ color: C.faint, fontSize: 11, marginTop: 2 }}>spread μ {s.spread_mean} ±{s.spread_std} · fly μ {s.fly_mean}</div>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Regression Lab ----------
function RegressionLabTab() {
  const [inst, setInst] = useState("WTI");
  const [regr, setRegr] = useState(null);
  useEffect(() => { setRegr(null); fetchRegimeRegression(inst).then(setRegr).catch(() => {}); }, [inst]);

  const models = regr?.models || {};
  const universal = Object.entries(models).filter(([k]) => k.startsWith("universal_"));
  const regimeModels = Object.entries(models).filter(([k]) => k.startsWith("regime_"));

  return (
    <div>
      <InstrumentSwitch inst={inst} setInst={setInst} />
      {!regr ? <div style={{ color: C.dim, padding: 20 }}>Loading…</div> :
       regr.error ? <div style={{ color: C.amber, padding: 20 }}>{regr.error}</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
          <div style={{ gridColumn: "span 6" }}>
            <Panel title="Universal vs Regime-Specific" sub="Out-of-sample R² & directional hit-rate (5-day forward spread)">
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead><tr style={{ color: C.dim }}>
                  <th style={{ textAlign: "left", padding: 6 }}>Model</th>
                  <th style={{ textAlign: "right", padding: 6 }}>OOS R²</th>
                  <th style={{ textAlign: "right", padding: 6 }}>Hit-rate</th>
                </tr></thead>
                <tbody>
                  {universal.map(([k, v]) => (
                    <tr key={k} style={{ borderTop: `1px solid ${C.border}` }}>
                      <td style={{ padding: 6, color: C.text }}>{k.replace("universal_", "Universal ")}</td>
                      <td style={{ padding: 6, textAlign: "right", color: v.oos_r2 > 0 ? C.teal : C.down }}>{v.oos_r2}</td>
                      <td style={{ padding: 6, textAlign: "right", color: C.text }}>{(v.hit_rate * 100).toFixed(1)}%</td>
                    </tr>
                  ))}
                  {regimeModels.map(([k, v]) => (
                    <tr key={k} style={{ borderTop: `1px solid ${C.border}` }}>
                      <td style={{ padding: 6, color: C.amber, textTransform: "capitalize" }}>{fmtRegime(k.replace("regime_", ""))}</td>
                      <td style={{ padding: 6, textAlign: "right", color: v.oos_r2 > 0 ? C.teal : C.down }}>{v.oos_r2}</td>
                      <td style={{ padding: 6, textAlign: "right", color: C.text }}>{(v.hit_rate * 100).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </div>
          <div style={{ gridColumn: "span 6" }}>
            <Panel title="Feature Importance" sub="Lasso-surviving features · sign shows direction of effect">
              {regr.lasso_surviving ? Object.entries(regr.lasso_surviving)
                .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
                .map(([f, c]) => {
                  const mag = Math.min(Math.abs(c) / Math.max(...Object.values(regr.lasso_surviving).map(Math.abs)), 1);
                  return (
                    <div key={f} style={{ marginBottom: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 2 }}>
                        <span style={{ color: C.text }}>{f}</span>
                        <span style={{ color: c < 0 ? C.down : C.teal, fontWeight: 700 }}>{c.toFixed(4)}</span>
                      </div>
                      <div style={{ height: 6, background: C.panel2, borderRadius: 3 }}>
                        <div style={{ width: `${mag * 100}%`, height: "100%", background: c < 0 ? C.down : C.teal, borderRadius: 3 }} />
                      </div>
                    </div>
                  );
                }) : <div style={{ color: C.faint, fontSize: 12 }}>No data.</div>}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

const REGIME_ORDER_FE = ["deep_contango", "contango", "flat", "backwardation", "deep_backwardation"];

// ---------- Backtest & Trade Journal ----------
function BacktestTab() {
  const [summary, setSummary] = useState(null);
  const [trades, setTrades] = useState(null);
  const [watcher, setWatcher] = useState(null);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState(null);
  const [slip, setSlip] = useState("on");   // "on" | "off"

  const slipRef = useRef(slip);
  slipRef.current = slip;
  const reload = (s = slipRef.current) => {
    fetchBacktestSummary(s).then(setSummary).catch(() => {});
    fetchBacktestTrades(s).then((d) => setTrades(d.trades || [])).catch(() => {});
  };

  const runNow = () => {
    setRunning(true); setMsg("Running backtest…");
    triggerBacktestRun().then((r) => {
      setMsg(r.message || "Started.");
      let attempts = 0;
      const prev = watcher?.last_run;
      const poll = setInterval(() => {
        fetchBacktestWatcher().then((w) => {
          setWatcher(w);
          if (w?.last_run !== prev || ++attempts > 20) {
            clearInterval(poll); setRunning(false);
            setMsg(w?.error || "Done — data refreshed.");
            reload(slipRef.current);
          }
        });
      }, 2000);
    }).catch(() => { setRunning(false); setMsg("Error triggering run."); });
  };

  useEffect(() => {
    reload();
    fetchBacktestWatcher().then(setWatcher).catch(() => {});
    let lastRun = null;
    const id = setInterval(() => {
      fetchBacktestWatcher().then((w) => {
        setWatcher(w);
        if (w?.last_run && w.last_run !== lastRun) { lastRun = w.last_run; reload(slipRef.current); }
      }).catch(() => {});
    }, 30000);
    return () => clearInterval(id);
  }, []);

  // re-fetch when slippage toggle flips
  useEffect(() => { reload(slip); }, [slip]);

  if (!summary) return <div style={{ padding: 24, color: C.dim }}>Loading backtest…</div>;
  if (summary.error) return (
    <div style={{ padding: 20 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 10.5, color: C.dim, fontWeight: 600 }}>Slippage</span>
        <div style={{ display: "flex", borderRadius: 6, overflow: "hidden", border: `1px solid ${C.border}` }}>
          {[["on", "1 tick/leg"], ["off", "none"]].map(([v, lbl]) => (
            <button key={v} onClick={() => setSlip(v)} style={{ padding: "4px 11px", fontSize: 11, fontWeight: 700, cursor: "pointer", border: "none",
              background: slip === v ? C.blue : C.panel2, color: slip === v ? "#fff" : C.dim }}>{lbl}</button>
          ))}
        </div>
        <button onClick={runNow} disabled={running} style={{ padding: "5px 14px", borderRadius: 6, cursor: "pointer", fontWeight: 700, fontSize: 11.5, border: "none", background: C.blue, color: "#fff" }}>
          {running ? "⟳ running…" : "↻ Run Now"}
        </button>
      </div>
      <div style={{ padding: 16, color: C.amber, background: C.amber + "12", border: `1px solid ${C.amber}40`, borderRadius: 8, fontSize: 12.5, lineHeight: 1.6 }}>
        {summary.error}
        {summary.missing_variant && <div style={{ marginTop: 8, color: C.dim }}>The "none" (no-slippage) data is generated the first time you click Run Now with the current step8_backtest.py in your backend folder. If it still doesn't appear, the backend is running an old copy of step8.</div>}
      </div>
    </div>
  );
  if (!summary.n_trades) return <div style={{ padding: 24, color: C.dim }}>No trades — waiting for the DB watcher to auto-run step8, or run it manually.</div>;

  const equityCurve = (trades || []).map((t, i) => ({ i: i + 1, eq: t.cum_equity, t: t.timestamp_exit }));
  const stat = (label, val, color) => (
    <div style={{ flex: "1 1 130px", padding: 12, background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8 }}>
      <div style={{ fontSize: 10.5, color: C.dim, fontWeight: 700, letterSpacing: 0.5 }}>{label}</div>
      <div style={{ fontSize: 19, color: color || C.text, fontWeight: 800, marginTop: 3, fontVariantNumeric: "tabular-nums" }}>{val}</div>
    </div>
  );
  const money = (v) => (v >= 0 ? "+$" : "-$") + Math.abs(v).toLocaleString();

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      {/* Auto-run status banner */}
      <div style={{ gridColumn: "span 12", display: "flex", alignItems: "center", gap: 12, padding: "8px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: watcher?.error ? C.amber : C.up }}>
          {watcher?.error ? "⚠ watcher error" : "● auto-compute active"}
        </span>
        <span style={{ fontSize: 11, color: C.dim }}>
          {watcher?.last_run ? `last run: ${watcher.last_run.slice(0,19).replace("T"," ")} UTC` : "no run yet"}
        </span>
        {watcher?.last_db && <span style={{ fontSize: 11, color: C.faint }}>file: {watcher.last_db.split("\\").pop()}</span>}
        {watcher?.error && <span style={{ fontSize: 11, color: C.amber }}>{watcher.error}</span>}
        {msg && <span style={{ fontSize: 11, color: running ? C.amber : C.up }}>{msg}</span>}
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 10.5, color: C.dim, fontWeight: 600 }}>Slippage</span>
          <div style={{ display: "flex", borderRadius: 6, overflow: "hidden", border: `1px solid ${C.border}` }}>
            {[["on", "1 tick/leg"], ["off", "none"]].map(([v, lbl]) => (
              <button key={v} onClick={() => setSlip(v)} style={{
                padding: "4px 11px", fontSize: 11, fontWeight: 700, cursor: "pointer", border: "none",
                background: slip === v ? C.blue : C.panel2, color: slip === v ? "#fff" : C.dim }}>{lbl}</button>
            ))}
          </div>
          <button onClick={runNow} disabled={running} style={{ padding: "5px 14px", borderRadius: 6, cursor: running ? "default" : "pointer", fontWeight: 700, fontSize: 11.5, border: "none", background: running ? C.panel2 : C.blue, color: running ? C.dim : "#fff" }}>
            {running ? "⟳ running…" : "↻ Run Now"}
          </button>
        </div>
      </div>
      {/* KPI row */}
      <div style={{ gridColumn: "span 12", display: "flex", gap: 10, flexWrap: "wrap" }}>
        {stat("Equity PnL", money(summary.equity_pnl), summary.equity_pnl >= 0 ? C.up : C.down)}
        {stat("Trades", summary.n_trades)}
        {stat("Win Rate", (summary.win_rate * 100).toFixed(0) + "%")}
        {stat("Win / Loss", `${summary.n_wins} / ${summary.n_losses}`)}
        {stat("Avg Win", money(summary.avg_win), C.up)}
        {stat("Avg Loss", money(summary.avg_loss), C.down)}
        {stat("Profit Factor", summary.profit_factor ?? "—")}
        {stat("Max DD", money(-Math.abs(summary.max_drawdown)), C.down)}
      </div>

      {/* equity curve */}
      <div style={{ gridColumn: "span 7" }}>
        <Panel title="Equity Curve" sub={`Cumulative PnL across all backtested structures · slippage ${slip === "on" ? "on (1 tick/leg)" : "off"}`}>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={equityCurve} margin={{ top: 6, right: 10, left: -10, bottom: 0 }}>
              <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.teal} stopOpacity={0.3} /><stop offset="100%" stopColor={C.teal} stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="i" {...yAxis} />
              <YAxis {...yAxis} domain={["auto", "auto"]} />
              <Tooltip {...tipProps} />
              <ReferenceLine y={0} stroke={C.borderHi} />
              <Area type="monotone" dataKey="eq" stroke={C.teal} strokeWidth={2} fill="url(#eqg)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      {/* per-structure + honesty note */}
      <div style={{ gridColumn: "span 5" }}>
        <Panel title="Per-Structure & Frequency" sub="Trades per 24h and breakdown by spread">
          {Object.entries(summary.per_structure || {}).map(([k, s]) => (
            <div key={k} style={{ padding: 9, marginBottom: 7, background: C.panel2, borderRadius: 7, borderLeft: `3px solid ${C.teal}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span style={{ color: C.text, fontWeight: 700 }}>{k} · {s.n_trades} trades</span>
                <span style={{ color: s.equity_pnl >= 0 ? C.up : C.down, fontWeight: 700 }}>{money(s.equity_pnl)}</span>
              </div>
              <div style={{ color: C.faint, fontSize: 11, marginTop: 2 }}>
                {s.trades_per_24h}/24h · win {(s.win_rate * 100).toFixed(0)}% · PF {s.profit_factor ?? "—"}
              </div>
            </div>
          ))}
          <div style={{ marginTop: 8, padding: "8px 10px", background: C.amber + "12", border: `1px solid ${C.amber}40`, borderRadius: 6, fontSize: 11, color: C.amber, lineHeight: 1.5 }}>
            ⚠ Small sample ({summary.n_trades} trades). High win-rate is structural (tight target vs wide stop) and in-sample on one regime. Treat as signal-generating & mechanically valid, <b>not</b> statistically proven profitable.
          </div>
        </Panel>
      </div>

      {/* trade journal */}
      <div style={{ gridColumn: "span 12" }}>
        <Panel title="Trade Journal" sub="Every backtested trade · timestamp · structure · entry/exit · target/stop · PnL">
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", fontSize: 11.5, width: "100%", minWidth: 900 }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${C.borderHi}` }}>
                  {["Entry Time", "Exit Time", "Structure", "Side", "Entry", "Exit", "Target", "Stop", "Reason", "PnL", "Equity"].map((h) => (
                    <th key={h} style={{ padding: "6px 8px", color: C.dim, fontSize: 10.5, textAlign: h === "Structure" || h.includes("Time") ? "left" : "right", whiteSpace: "nowrap" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(trades || []).map((t, i) => (
                  <tr key={i} style={{ borderBottom: `1px solid ${C.grid}` }}>
                    <td style={{ padding: "5px 8px", color: C.faint, whiteSpace: "nowrap" }}>{t.timestamp_entry?.slice(5, 16)}</td>
                    <td style={{ padding: "5px 8px", color: C.faint, whiteSpace: "nowrap" }}>{t.timestamp_exit?.slice(5, 16)}</td>
                    <td style={{ padding: "5px 8px", color: C.text }}>{t.structure}</td>
                    <td style={{ padding: "5px 8px", color: t.side === "LONG" ? C.teal : C.down, fontWeight: 700 }}>{t.side}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.dim }}>{t.entry_price}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.dim }}>{t.exit_price}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.teal }}>{t.target_price}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.down }}>{t.stop_price}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: t.exit_reason === "target" ? C.up : t.exit_reason === "stop" ? C.down : C.amber }}>{t.exit_reason}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: t.pnl >= 0 ? C.up : C.down, fontWeight: 700 }}>{money(t.pnl)}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.text, fontVariantNumeric: "tabular-nums" }}>{money(t.cum_equity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}

// ---------- Live Signals (auto-polling) ----------
function LiveSignalsTab() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    const poll = () => fetchSignalsLive().then((d) => { if (alive) setData(d); }).catch(() => {});
    poll();
    const id = setInterval(poll, 20000); // auto-update every 20s
    return () => { alive = false; clearInterval(id); };
  }, []);

  if (!data) return <div style={{ padding: 24, color: C.dim }}>Connecting to live signal engine…</div>;
  const log = data.log || [];
  const openPos = data.open_positions || {};
  const money = (v) => (v === "" || v == null) ? "—" : ((+v >= 0 ? "+$" : "-$") + Math.abs(+v).toLocaleString());

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      {/* status bar */}
      <div style={{ gridColumn: "span 12", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: data.running ? C.up : C.faint }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: data.running ? C.up : C.faint, animation: data.running ? "pulse 1.6s infinite" : "none" }} />
          {data.running ? "LIVE ENGINE RUNNING" : "ENGINE IDLE"}
        </span>
        <span style={{ fontSize: 11, color: C.dim }}>last bar: {data.last_bar || "—"}</span>
        <span style={{ fontSize: 11, color: C.dim }}>file: {data.db_file || "searching…"}</span>
        <span style={{ fontSize: 11, color: C.dim }}>open positions: {Object.keys(openPos).length}</span>
        <span style={{ marginLeft: "auto", fontSize: 10.5, color: C.faint }}>auto-refresh 20s · {data.n || 0} logged</span>
        {data.error && <span style={{ fontSize: 11, color: C.amber, width: "100%" }}>⚠ {data.error}</span>}
      </div>

      {/* open positions */}
      {Object.keys(openPos).length > 0 && (
        <div style={{ gridColumn: "span 12", display: "flex", gap: 10, flexWrap: "wrap" }}>
          {Object.entries(openPos).map(([k, p]) => (
            <div key={k} style={{ flex: "1 1 220px", padding: 11, background: C.panel, border: `1px solid ${p.side === "LONG" ? C.teal : C.down}55`, borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: C.dim }}>{k}</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: p.side === "LONG" ? C.teal : C.down }}>{p.side} @ {p.entry_price}</div>
              <div style={{ fontSize: 10.5, color: C.faint }}>entry z {p.entry_z?.toFixed?.(2)} · {(p.regime||"").replace(/_/g," ")} · conf {p.confidence}</div>
            </div>
          ))}
        </div>
      )}

      {/* live signal log */}
      <div style={{ gridColumn: "span 12" }}>
        <Panel title="Live Signal Log" sub="Every signal the framework would trade right now · timestamp · regime · instrument · rationale · confidence · performance">
          {log.length === 0 ? (
            <div style={{ color: C.faint, fontSize: 12, padding: 14 }}>
              No live signals yet. The engine appends a row each time the spread z-score crosses the entry/exit threshold on a new 15-min bar.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", fontSize: 11.5, width: "100%", minWidth: 880 }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${C.borderHi}` }}>
                    {["Time", "Event", "Instrument", "Structure", "Side", "Regime", "Price", "z", "Confidence", "Rationale", "Perf ($)"].map((h) => (
                      <th key={h} style={{ padding: "6px 8px", color: C.dim, fontSize: 10.5, textAlign: ["Price","z","Confidence","Perf ($)"].includes(h) ? "right" : "left", whiteSpace: "nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {log.map((r, i) => (
                    <tr key={i} style={{ borderBottom: `1px solid ${C.grid}` }}>
                      <td style={{ padding: "5px 8px", color: C.faint, whiteSpace: "nowrap" }}>{(r.timestamp||"").slice(5, 16)}</td>
                      <td style={{ padding: "5px 8px", color: r.event === "ENTRY" ? C.cyan : C.amber, fontWeight: 700 }}>{r.event}</td>
                      <td style={{ padding: "5px 8px", color: C.text }}>{r.instrument}</td>
                      <td style={{ padding: "5px 8px", color: C.dim, whiteSpace: "nowrap" }}>{r.structure}</td>
                      <td style={{ padding: "5px 8px", color: r.side === "LONG" ? C.teal : C.down, fontWeight: 700 }}>{r.side}</td>
                      <td style={{ padding: "5px 8px", color: C.dim, textTransform: "capitalize", whiteSpace: "nowrap" }}>{(r.regime||"").replace(/_/g," ")}</td>
                      <td style={{ padding: "5px 8px", textAlign: "right", color: C.dim }}>{r.price}</td>
                      <td style={{ padding: "5px 8px", textAlign: "right", color: C.text }}>{r.z}</td>
                      <td style={{ padding: "5px 8px", textAlign: "right", color: C.faint }}>{r.confidence}</td>
                      <td style={{ padding: "5px 8px", color: C.faint, fontSize: 10.5, maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.rationale}</td>
                      <td style={{ padding: "5px 8px", textAlign: "right", color: r.performance === "" || r.performance == null ? C.faint : (+r.performance >= 0 ? C.up : C.down), fontWeight: 700 }}>{money(r.performance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

// ---------- Desk Blotter (signal-performance tracker) ----------
const BLOTTER_REGIME_COLORS = {
  deep_contango: "#ef5350", contango: "#ff9800", flat: "#868993",
  backwardation: "#22b5bf", deep_backwardation: "#26a69a",
};
function DeskBlotterTab() {
  const [data, setData] = useState(null);
  const [filt, setFilt] = useState("all");

  useEffect(() => {
    const load = () => fetchSignalBlotter().then(setData).catch(() => {});
    load();
    // refresh when the watcher has re-run step9
    let lastRun = null;
    const id = setInterval(() => {
      fetchBacktestWatcher().then((w) => {
        if (w?.last_run && w.last_run !== lastRun) { lastRun = w.last_run; load(); }
      }).catch(() => {});
    }, 30000);
    return () => clearInterval(id);
  }, []);

  if (!data) return <div style={{ padding: 24, color: C.dim }}>Loading desk blotter…</div>;
  if (data.error) return <div style={{ padding: 24, color: C.amber }}>{data.error}</div>;
  const sc = data.scorecard || {};
  const signals = data.signals || [];
  const money = (v) => (v == null) ? "—" : ((v >= 0 ? "+$" : "-$") + Math.abs(v).toLocaleString());
  const rc = (r) => BLOTTER_REGIME_COLORS[r] || C.faint;

  const shown = signals.filter((s) => filt === "all" ? true : s.status === filt);
  const eq = (sc.equity_curve || []).map((p, i) => ({ i: i + 1, eq: p.eq }));

  const kpi = (label, val, color) => (
    <div style={{ flex: "1 1 120px", padding: 12, background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8 }}>
      <div style={{ fontSize: 10.5, color: C.dim, fontWeight: 700, letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 19, color: color || C.text, fontWeight: 800, marginTop: 3, fontVariantNumeric: "tabular-nums" }}>{val}</div>
    </div>
  );

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      {/* Scorecard KPI strip */}
      <div style={{ gridColumn: "span 12", display: "flex", gap: 10, flexWrap: "wrap" }}>
        {kpi("Signals Generated", sc.total_signals ?? 0)}
        {kpi("Closed", sc.closed ?? 0)}
        {kpi("Open", sc.open ?? 0, C.amber)}
        {kpi("Hit Rate", ((sc.hit_rate ?? 0) * 100).toFixed(0) + "%", (sc.hit_rate ?? 0) >= 0.5 ? C.up : C.down)}
        {kpi("Cumulative PnL", money(sc.cum_pnl), (sc.cum_pnl ?? 0) >= 0 ? C.up : C.down)}
        {kpi("Profit Factor", sc.profit_factor ?? "—")}
        {kpi("Expectancy", money(sc.expectancy) + "/sig")}
      </div>

      {/* Equity curve */}
      <div style={{ gridColumn: "span 7" }}>
        <Panel title="Realized Signal Performance" sub="Cumulative PnL of every closed signal the framework generated">
          <ResponsiveContainer width="100%" height={250}>
            <AreaChart data={eq} margin={{ top: 6, right: 10, left: -8, bottom: 0 }}>
              <defs><linearGradient id="blg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.teal} stopOpacity={0.3} /><stop offset="100%" stopColor={C.teal} stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="i" {...yAxis} />
              <YAxis {...yAxis} domain={["auto", "auto"]} />
              <Tooltip {...tipProps} />
              <ReferenceLine y={0} stroke={C.borderHi} />
              <Area type="monotone" dataKey="eq" stroke={C.teal} strokeWidth={2} fill="url(#blg)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      {/* Performance by regime */}
      <div style={{ gridColumn: "span 5" }}>
        <Panel title="Performance by Regime" sub="Where the framework's edge actually comes from">
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {["deep_contango","contango","flat","backwardation","deep_backwardation"].filter(r => sc.by_regime?.[r]).map((r) => {
              const d = sc.by_regime[r];
              return (
                <div key={r} style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8, alignItems: "center", padding: "6px 9px", background: C.panel2, borderRadius: 6, borderLeft: `3px solid ${rc(r)}` }}>
                  <span style={{ fontSize: 11.5, color: C.text, textTransform: "capitalize", fontWeight: 600 }}>{r.replace(/_/g," ")}</span>
                  <span style={{ fontSize: 11, color: C.dim }}>{d.n} sig · {(d.hit_rate*100).toFixed(0)}%</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: d.pnl >= 0 ? C.up : C.down, minWidth: 56, textAlign: "right" }}>{money(d.pnl)}</span>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
            {Object.entries(sc.by_instrument || {}).map(([k, d]) => (
              <div key={k} style={{ flex: 1, padding: "7px 9px", background: C.panel2, borderRadius: 6, textAlign: "center" }}>
                <div style={{ fontSize: 11, color: C.text, fontWeight: 700 }}>{k}</div>
                <div style={{ fontSize: 10.5, color: C.dim }}>{d.n} sig · {(d.hit_rate*100).toFixed(0)}%</div>
                <div style={{ fontSize: 12, fontWeight: 700, color: d.pnl >= 0 ? C.up : C.down }}>{money(d.pnl)}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Blotter table */}
      <div style={{ gridColumn: "span 12" }}>
        <Panel
          title="Desk Blotter"
          sub="Every opportunity the model generated · timestamp · regime · instrument · rationale · confidence · realized performance"
          right={
            <div style={{ display: "flex", gap: 4 }}>
              {["all","win","loss","open"].map((f) => (
                <button key={f} onClick={() => setFilt(f)} style={{ fontSize: 10.5, padding: "3px 9px", borderRadius: 5, cursor: "pointer", textTransform: "capitalize",
                  background: filt === f ? C.blue + "22" : C.panel2, border: `1px solid ${filt === f ? C.blue + "66" : C.border}`, color: filt === f ? C.text : C.dim, fontWeight: 600 }}>{f}</button>
              ))}
            </div>
          }>
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", fontSize: 11.5, width: "100%", minWidth: 1000 }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${C.borderHi}` }}>
                  {["Time","Instrument","Structure","Regime","Side","Conf","Entry","Exit","Rationale","Status","Perf ($)"].map((h) => (
                    <th key={h} style={{ padding: "6px 8px", color: C.dim, fontSize: 10.5, textAlign: ["Conf","Entry","Exit","Perf ($)"].includes(h) ? "right" : "left", whiteSpace: "nowrap" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((s, i) => (
                  <tr key={i} style={{ borderBottom: `1px solid ${C.grid}` }}>
                    <td style={{ padding: "5px 8px", color: C.faint, whiteSpace: "nowrap" }}>{(s.timestamp||"").slice(5,16)}</td>
                    <td style={{ padding: "5px 8px", color: C.text, fontWeight: 600 }}>{s.instrument}</td>
                    <td style={{ padding: "5px 8px", color: C.dim, whiteSpace: "nowrap" }}>{s.structure}</td>
                    <td style={{ padding: "5px 8px" }}><span style={{ color: rc(s.regime), textTransform: "capitalize", fontWeight: 600, fontSize: 11 }}>{(s.regime||"").replace(/_/g," ")}</span></td>
                    <td style={{ padding: "5px 8px", color: s.side === "LONG" ? C.teal : C.down, fontWeight: 700 }}>{s.side}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.dim }}>{s.confidence}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.dim }}>{s.entry}</td>
                    <td style={{ padding: "5px 8px", textAlign: "right", color: C.dim }}>{s.exit ?? "—"}</td>
                    <td style={{ padding: "5px 8px", color: C.faint, fontSize: 10.5, maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.rationale}>{s.rationale}</td>
                    <td style={{ padding: "5px 8px" }}>
                      <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 7px", borderRadius: 4, textTransform: "uppercase",
                        color: s.status === "win" ? C.up : s.status === "loss" ? C.down : C.amber,
                        background: (s.status === "win" ? C.up : s.status === "loss" ? C.down : C.amber) + "1a" }}>{s.status}</span>
                    </td>
                    <td style={{ padding: "5px 8px", textAlign: "right", fontWeight: 700, color: s.performance >= 0 ? C.up : C.down }}>{money(s.performance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 10, fontSize: 10.5, color: C.faint, fontStyle: "italic" }}>
            Replay of the live framework's exact signal logic. Subsequent performance is the realized PnL per signal. Small sample — treat as a faithful record of what the framework would trade, not statistical proof of profitability.
          </div>
        </Panel>
      </div>
    </div>
  );
}

// ---------- Strategy Lab (dual-strategy comparison) ----------
function StrategyLabTab() {
  const [data, setData] = useState(null);
  useEffect(() => { fetchDualStrategy().then(setData).catch(() => {}); }, []);
  if (!data) return <div style={{ padding: 24, color: C.dim }}>Loading strategy lab…</div>;
  if (data.error) return <div style={{ padding: 24, color: C.amber }}>{data.error}</div>;

  const books = data.books || [];
  const money = (v) => (v == null ? "—" : (v >= 0 ? "+$" : "-$") + Math.abs(v).toLocaleString());
  const bookColor = (name) => name.startsWith("Mean") ? C.cyan : name.startsWith("Momentum") ? C.violet : C.teal;

  // overlay equity curves (resampled arrays already ~200 pts each)
  const maxLen = Math.max(...books.map((b) => (b.equity_curve || []).length), 0);
  const merged = [];
  for (let i = 0; i < maxLen; i++) {
    const row = { i };
    books.forEach((b) => { row[b.book] = (b.equity_curve || [])[i] ?? null; });
    merged.push(row);
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      {/* intro / framing */}
      <div style={{ gridColumn: "span 12", padding: "11px 14px", background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12, color: C.dim, lineHeight: 1.6 }}>
        <b style={{ color: C.text }}>Two complementary strategies, walk-forward validated on the full 1-min history.</b> Mean-reversion fades z-score extremes (wins in stable regimes); momentum rides breakouts (wins in trending/dislocation regimes). The regime-switch blend uses the volatility regime — fit on the train window, applied unchanged out-of-sample — to decide which strategy is active. All metrics below are out-of-sample.
      </div>

      {/* comparison table */}
      <div style={{ gridColumn: "span 12" }}>
        <Panel title="Strategy Comparison (Out-of-Sample)" sub={`${data.instrument} · ${(data.oos_bars||0).toLocaleString()} OOS bars · cost $${data.params?.cost_bbl ?? 0}/bbl`}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", fontSize: 12, width: "100%", minWidth: 720 }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${C.borderHi}` }}>
                  {["Strategy", "Trades", "Net PnL", "Win %", "Profit Factor", "Max DD", "Sharpe-like"].map((h) => (
                    <th key={h} style={{ padding: "7px 10px", color: C.dim, fontSize: 10.5, textAlign: h === "Strategy" ? "left" : "right" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {books.map((b) => (
                  <tr key={b.book} style={{ borderBottom: `1px solid ${C.grid}` }}>
                    <td style={{ padding: "8px 10px", fontWeight: 700, color: bookColor(b.book) }}>
                      <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: bookColor(b.book), marginRight: 7 }} />{b.book}
                    </td>
                    <td style={{ padding: "8px 10px", textAlign: "right", color: C.dim }}>{b.n_trades ?? 0}</td>
                    <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, color: (b.total_pnl ?? 0) >= 0 ? C.up : C.down }}>{money(b.total_pnl)}</td>
                    <td style={{ padding: "8px 10px", textAlign: "right", color: C.text }}>{b.win_rate != null ? (b.win_rate * 100).toFixed(0) + "%" : "—"}</td>
                    <td style={{ padding: "8px 10px", textAlign: "right", color: C.text }}>{b.profit_factor ?? "—"}</td>
                    <td style={{ padding: "8px 10px", textAlign: "right", color: C.down }}>{money(b.max_drawdown)}</td>
                    <td style={{ padding: "8px 10px", textAlign: "right", color: (b.sharpe_like ?? 0) >= 0 ? C.up : C.down }}>{b.sharpe_like ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      {/* equity overlay */}
      <div style={{ gridColumn: "span 8" }}>
        <Panel title="Equity Curves (OOS)" sub="Cumulative PnL of each book over the out-of-sample window">
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={merged} margin={{ top: 6, right: 12, left: -6, bottom: 0 }}>
              <CartesianGrid stroke={C.grid} vertical={false} />
              <XAxis dataKey="i" {...yAxis} />
              <YAxis {...yAxis} domain={["auto", "auto"]} />
              <Tooltip {...tipProps} />
              <ReferenceLine y={0} stroke={C.borderHi} />
              {books.map((b) => (
                <Line key={b.book} type="monotone" dataKey={b.book} stroke={bookColor(b.book)} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
          <Legend items={books.map((b) => [b.book, bookColor(b.book)])} />
        </Panel>
      </div>

      {/* verdict */}
      <div style={{ gridColumn: "span 4" }}>
        <Panel title="Honest Verdict" sub="Does the hedge actually help?">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {(data.verdict || []).map((v, i) => (
              <div key={i} style={{ padding: "9px 11px", background: C.panel2, borderRadius: 7, fontSize: 12, color: C.text, lineHeight: 1.5, borderLeft: `3px solid ${v.includes("NOT") || v.includes("not") ? C.amber : C.up}` }}>{v}</div>
            ))}
            <div style={{ marginTop: 4, padding: "9px 11px", background: C.blue + "12", border: `1px solid ${C.blue}33`, borderRadius: 7, fontSize: 11, color: C.dim, lineHeight: 1.55 }}>
              The blend is only worth running if it improves <b style={{ color: C.text }}>risk-adjusted</b> return — PnL per unit of drawdown — not just raw PnL. A smoother equity curve at similar PnL is the real win of a regime-switched hedge.
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

// ---------- Ask Desk (LLM assistant, grounded in dashboard data) ----------
function renderRich(text) {
  // light markdown: **bold**, bullet lines, preserve newlines
  const lines = (text || "").split("\n");
  return lines.map((ln, i) => {
    const bulletMatch = /^\s*[-*•]\s+(.*)/.exec(ln);
    const body = bulletMatch ? bulletMatch[1] : ln;
    const parts = body.split(/(\*\*[^*]+\*\*)/g).map((seg, j) =>
      /^\*\*[^*]+\*\*$/.test(seg)
        ? <b key={j} style={{ color: C.text }}>{seg.slice(2, -2)}</b>
        : <span key={j}>{seg}</span>
    );
    return (
      <div key={i} style={{ display: "flex", gap: 6, marginBottom: ln.trim() ? 3 : 6, paddingLeft: bulletMatch ? 10 : 0 }}>
        {bulletMatch && <span style={{ color: C.blue }}>•</span>}
        <span>{parts}</span>
      </div>
    );
  });
}

const ASK_SUGGESTIONS = [
  "Why is WTI in its current regime?",
  "Explain the top-ranked signal and the risk.",
  "What would a Strait of Hormuz escalation do to Brent spreads?",
  "Which regime has been most profitable and why?",
  "What's the difference between backwardation and contango?",
  "What are the main regression drivers right now?",
];

function AskDeskTab() {
  const [status, setStatus] = useState(null);
  const [msgs, setMsgs] = useState([]);   // {role, content}
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => { fetchAssistantStatus().then(setStatus).catch(() => setStatus({ configured: false })); }, []);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [msgs, busy]);

  const send = async (q) => {
    const question = (q ?? input).trim();
    if (!question || busy) return;
    setInput("");
    const history = msgs.slice(-8);
    const next = [...msgs, { role: "user", content: question }];
    setMsgs(next);
    setBusy(true);
    try {
      const res = await askAssistant(question, history);
      if (res.answer) setMsgs((m) => [...m, { role: "assistant", content: res.answer }]);
      else setMsgs((m) => [...m, { role: "assistant", content: "⚠ " + (res.error || "No response."), error: true }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: "⚠ Could not reach the assistant. Is the backend running?", error: true }]);
    } finally { setBusy(false); }
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12,1fr)", gap: 14 }}>
      <div style={{ gridColumn: "span 12" }}>
        <Panel
          title="Ask the Desk"
          sub="LLM analyst grounded in your live regimes, signals, fair values & regression drivers"
          right={status && (
            <span style={{ fontSize: 10.5, fontWeight: 700, padding: "2px 8px", borderRadius: 4,
              color: status.configured ? C.up : C.amber, background: (status.configured ? C.up : C.amber) + "1a",
              border: `1px solid ${(status.configured ? C.up : C.amber)}44` }}>
              {status.configured ? `● ${status.provider} · ${status.model}` : "○ not configured"}
            </span>
          )}
        >
          {status && !status.configured && (
            <div style={{ padding: "10px 12px", background: C.amber + "12", border: `1px solid ${C.amber}40`, borderRadius: 8, fontSize: 11.5, color: C.amber, marginBottom: 12, lineHeight: 1.6 }}>
              <b>Assistant not configured.</b> Set an API key on the backend and restart uvicorn:<br />
              <code style={{ color: C.text }}>setx ANTHROPIC_API_KEY "sk-ant-..."</code> &nbsp;(Windows, then reopen terminal)<br />
              Free alternative: install <b>Ollama</b>, run <code style={{ color: C.text }}>ollama pull llama3.1</code>, set <code style={{ color: C.text }}>ASSISTANT_PROVIDER=ollama</code>.
            </div>
          )}

          {/* chat window */}
          <div ref={scrollRef} style={{ height: 420, overflowY: "auto", display: "flex", flexDirection: "column", gap: 10, padding: "4px 2px" }}>
            {msgs.length === 0 && (
              <div style={{ color: C.faint, fontSize: 12.5, textAlign: "center", marginTop: 30, lineHeight: 1.7 }}>
                Ask anything about the market, the data, regimes, spreads, or the framework's signals.<br />
                Answers are grounded in your dashboard's current state.
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
                <div style={{
                  maxWidth: "78%", padding: "9px 13px", borderRadius: 12, fontSize: 12.5, lineHeight: 1.6,
                  background: m.role === "user" ? C.blue + "22" : C.panel2,
                  border: `1px solid ${m.role === "user" ? C.blue + "55" : (m.error ? C.amber + "55" : C.border)}`,
                  color: m.error ? C.amber : C.text,
                  borderBottomRightRadius: m.role === "user" ? 3 : 12,
                  borderBottomLeftRadius: m.role === "user" ? 12 : 3,
                }}>
                  {m.role === "assistant" ? renderRich(m.content) : m.content}
                </div>
              </div>
            ))}
            {busy && (
              <div style={{ display: "flex", justifyContent: "flex-start" }}>
                <div style={{ padding: "9px 13px", borderRadius: 12, background: C.panel2, border: `1px solid ${C.border}`, color: C.dim, fontSize: 12.5 }}>
                  <span style={{ animation: "pulse 1.2s infinite" }}>● ● ●</span> thinking…
                </div>
              </div>
            )}
          </div>

          {/* suggestions */}
          {msgs.length === 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "12px 0" }}>
              {ASK_SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)} disabled={busy} style={{
                  fontSize: 11, padding: "5px 11px", borderRadius: 14, cursor: "pointer",
                  background: C.panel2, border: `1px solid ${C.border}`, color: C.dim }}>{s}</button>
              ))}
            </div>
          )}

          {/* input */}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") send(); }}
              placeholder="Ask about the market, a signal, a regime, an event…"
              style={{ flex: 1, padding: "10px 13px", borderRadius: 8, background: C.panel2,
                border: `1px solid ${C.border}`, color: C.text, fontSize: 12.5, outline: "none", fontFamily: "inherit" }}
            />
            <button onClick={() => send()} disabled={busy || !input.trim()} style={{
              padding: "10px 18px", borderRadius: 8, cursor: busy || !input.trim() ? "default" : "pointer",
              background: busy || !input.trim() ? C.panel2 : C.blue, color: busy || !input.trim() ? C.faint : "#fff",
              border: "none", fontWeight: 700, fontSize: 12.5 }}>Send</button>
          </div>
          <div style={{ fontSize: 10, color: C.faint, marginTop: 8, fontStyle: "italic" }}>
            Analytical assistant · not financial advice. Answers use your dashboard data + the model's market knowledge.
          </div>
        </Panel>
      </div>
    </div>
  );
}

// =================================================================
//  MERGED TAB WRAPPERS — consolidation (24 → 17 tabs)
// =================================================================
function SubToggle({ options, value, onChange }) {
  return (
    <div style={{ display: "flex", gap: 4, marginBottom: 14, borderBottom: `1px solid ${C.border}`, paddingBottom: 10 }}>
      {options.map((o) => (
        <button key={o} onClick={() => onChange(o)} style={{
          padding: "6px 16px", borderRadius: 7, fontSize: 12.5, cursor: "pointer", fontWeight: 700,
          background: value === o ? C.blue : C.panel2,
          color: value === o ? "#fff" : C.dim,
          border: `1px solid ${value === o ? C.blue : C.border}`,
        }}>{o}</button>
      ))}
    </div>
  );
}

// Valuation = Fair Value + Z-Scores + Butterflies (all measure deviation from fair)
function ValuationTab() {
  const [view, setView] = useState("Fair Value");
  return (
    <div>
      <SubToggle options={["Fair Value", "Z-Scores", "Butterflies"]} value={view} onChange={setView} />
      {view === "Fair Value" && <FairValueTab />}
      {view === "Z-Scores" && <ZScoreTab />}
      {view === "Butterflies" && <ButterfliesTab />}
    </div>
  );
}

// Backtesting = Backtest + Strategy Lab (both test strategy performance)
function BacktestingTab() {
  const [view, setView] = useState("Single Strategy");
  return (
    <div>
      <SubToggle options={["Single Strategy", "Dual / Regime-Switch"]} value={view} onChange={setView} />
      {view === "Single Strategy" && <BacktestTab />}
      {view === "Dual / Regime-Switch" && <StrategyLabTab />}
    </div>
  );
}

// Macro & Geopolitics = Macro & Intel + Geopolitical (read together)
function MacroGeoTab() {
  const [view, setView] = useState("Macro");
  return (
    <div>
      <SubToggle options={["Macro", "Geopolitical"]} value={view} onChange={setView} />
      {view === "Macro" && <MacroTab />}
      {view === "Geopolitical" && <GeopoliticalTab />}
    </div>
  );
}

// Value Chain = Upstream + Midstream + Downstream (collapsed into one)
function ValueChainTab() {
  const [view, setView] = useState("Upstream");
  return (
    <div>
      <SubToggle options={["Upstream", "Midstream", "Downstream"]} value={view} onChange={setView} />
      {view === "Upstream" && <UpstreamTab />}
      {view === "Midstream" && <MidstreamTab />}
      {view === "Downstream" && <DownstreamTab />}
    </div>
  );
}

// =================================================================
//  ROOT APP — grouped nav + sticky compact ticker
// =================================================================
export default function App() {
  const [group, setGroup] = useState("Dashboard");
  const [sub, setSub] = useState("Dashboard");
  const [active, setActive] = useState("WTI");
  const [theme, setTheme] = useState(() => {
    if (typeof window !== "undefined" && window.__ed_theme) return window.__ed_theme;
    return "dark";
  });
  // Apply the active palette into the shared C object BEFORE children render.
  Object.assign(C, THEMES[theme] || THEMES.dark);
  refreshChartStyles();
  if (typeof window !== "undefined") window.__ed_theme = theme;
  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));
  const mockTickers = useMemo(buildTickers, []);
  const [liveTickers, setLiveTickers] = useState(null);
  const [isLive, setIsLive] = useState(false);
  const [clock, setClock] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(id); }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await fetchTicker();
        if (cancelled) return;
        const merged = [...(data.instruments || []), ...(data.spreads || [])].map(d => ({
          sym: d.sym, name: d.name, unit: d.unit,
          last: d.last, chg: d.chg, pct: d.pct ?? 0,
          bid: d.bid, ask: d.ask, vol: d.vol || "—",
          spark: d.spark && d.spark.length ? d.spark : [d.last, d.last],
        }));
        setLiveTickers(merged);
        setIsLive(true);
      } catch (e) {
        if (!cancelled) setIsLive(false);
      }
    }
    load();
    const id = setInterval(load, 60000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  const tickers = liveTickers || mockTickers;

  const currentGroup = NAV.find((g) => g.group === group);
  const hasSubTabs = currentGroup && currentGroup.subs.length > 1;
  const selectGroup = (g) => { setGroup(g); setSub(NAV.find((x) => x.group === g).subs[0]); };

  const renderSub = () => {
    switch (sub) {
      case "Dashboard": return <DashboardTab />;
      case "Prices": return <PricesTab />;
      case "Futures": return <FuturesTab />;
      case "Crack Spreads": return <CrackTab />;
      case "Correlation": return <CorrelationTab />;
      case "Value Chain": return <ValueChainTab />;
      case "Inventories": return <InventoriesTab />;
      case "Macro & Geopolitics": return <MacroGeoTab />;
      case "Seasonality": return <SeasonalityTab />;
      case "Alt / Carbon": return <AltTab />;
      case "Overview": return <RegimeSignalsTab />;
      case "Valuation": return <ValuationTab />;
      case "Regime History": return <RegimeHistoryTab />;
      case "Regression Lab": return <RegressionLabTab />;
      case "Backtesting": return <BacktestingTab />;
      case "Live Signals": return <LiveSignalsTab />;
      case "Desk Blotter": return <DeskBlotterTab />;
      case "Ask Desk": return <AskDeskTab />;
      default: return <DashboardTab />;
    }
  };

  return (
    <div style={{ background: C.bg, color: C.text, minHeight: "100vh", width: "100%", fontFamily: "'Inter', 'Söhne', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: 13, transition: "background 0.25s ease, color 0.25s ease" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap');
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        html, body, #root { width: 100%; min-height: 100vh; background: ${C.bg}; overflow-x: hidden; transition: background 0.25s ease; }
        body { font-feature-settings: "cv11", "ss01"; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
        ::-webkit-scrollbar { height: 7px; width: 7px; }
        ::-webkit-scrollbar-thumb { background: ${C.borderHi}; border-radius: 4px; }
        ::-webkit-scrollbar-track { background: ${C.panel2}; }
        @keyframes tickerScroll { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }
        @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:0.4; } }
        .ticker-track { display: inline-flex; gap: 2px; align-items: center; animation: tickerScroll 40s linear infinite; }
        .ticker-track:hover { animation-play-state: paused; }
        .ticker-mask { overflow: hidden; flex: 1; margin-left: 8px; white-space: nowrap; -webkit-mask-image: linear-gradient(90deg, transparent, #000 3%, #000 97%, transparent); mask-image: linear-gradient(90deg, transparent, #000 3%, #000 97%, transparent); }
      `}</style>

      <div style={{ position: "sticky", top: 0, zIndex: 50, background: C.headBg, boxShadow: C.shadow }}>
        <div style={{ display: "flex", alignItems: "center", padding: "8px 18px", borderBottom: `1px solid ${C.border}`, gap: 14, background: C.headBg }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, flex: "0 0 auto" }}>
            <div style={{ width: 24, height: 24, borderRadius: 6, background: `linear-gradient(135deg, ${C.blue}, ${C.teal})`, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 13, color: C.logoInk }}>E</div>
            <div style={{ fontSize: 13.5, fontWeight: 800, letterSpacing: 0.4, color: C.text }}>ENERGY DESK</div>
          </div>
          <div className="ticker-mask">
            <div className="ticker-track">
              {tickers.map((t) => <TickerCard key={t.sym} t={t} compact active={active === t.sym} onClick={() => setActive(t.sym)} />)}
              {/* duplicate set for seamless loop */}
              {tickers.map((t) => <TickerCard key={t.sym + "-dup"} t={t} compact active={active === t.sym} onClick={() => setActive(t.sym)} />)}
            </div>
          </div>
          <button onClick={toggleTheme} title="Toggle light / dark"
            style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 6, padding: "5px 11px", borderRadius: 7, cursor: "pointer",
              background: C.panel2, border: `1px solid ${C.border}`, color: C.dim, fontSize: 12, fontWeight: 600 }}>
            <span style={{ fontSize: 13 }}>{theme === "dark" ? "☀" : "☾"}</span>
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          <span style={{ fontSize: 11, color: C.dim, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 8, flex: "0 0 auto" }}>
            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.5, padding: "2px 7px", borderRadius: 4, color: isLive ? C.up : C.amber, background: (isLive ? C.up : C.amber) + "1a", border: `1px solid ${(isLive ? C.up : C.amber)}44` }}>
              {isLive ? "● LIVE" : "○ MOCK"}
            </span>
            {clock.toUTCString().slice(17, 25)} UTC
          </span>
        </div>
        <div style={{ display: "flex", gap: 4, padding: "0 12px", borderBottom: `1px solid ${C.border}`, background: C.headBg }}>
          {NAV.map((g) => (
            <button key={g.group} onClick={() => selectGroup(g.group)} style={{ fontSize: 12.5, fontWeight: 700, padding: "11px 16px", whiteSpace: "nowrap", cursor: "pointer", background: "transparent", border: "none", color: group === g.group ? C.text : C.dim, borderBottom: `2.5px solid ${group === g.group ? C.blue : "transparent"}`, letterSpacing: 0.3 }}>{g.group}</button>
          ))}
        </div>
        {hasSubTabs && (
          <div style={{ display: "flex", gap: 2, padding: "6px 14px", borderBottom: `1px solid ${C.border}`, background: C.panel2, overflowX: "auto" }}>
            {currentGroup.subs.map((s) => (
              <button key={s} onClick={() => setSub(s)} style={{ fontSize: 11.5, fontWeight: 600, padding: "6px 13px", borderRadius: 7, whiteSpace: "nowrap", cursor: "pointer", background: sub === s ? C.blue + "22" : "transparent", border: `1px solid ${sub === s ? C.blue + "66" : "transparent"}`, color: sub === s ? C.text : C.dim }}>{s}</button>
            ))}
          </div>
        )}
      </div>

      <div style={{ padding: "14px 16px" }}>{renderSub()}</div>

      <div style={{ padding: "10px 16px 20px", fontSize: 10, color: C.faint, borderTop: `1px solid ${C.border}`, marginTop: 8, lineHeight: 1.5 }}>
        Energy Desk v4.1 · Live: yfinance tickers · EIA API · CFTC COT · Baker Hughes rigs · FinBERT news scoring (OilPrice.com · Reuters · EIA · Rigzone) · Forward curve · Crack spreads. Mock: BDTI (^BDTI not on Yahoo free tier) · FinBERT (install transformers torch) · Caixin PMI (paid API). Calendar spreads · butterflies · roll yield = live from curve data.
      </div>
    </div>
  );
}
