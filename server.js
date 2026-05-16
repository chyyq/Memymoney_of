const http = require("http");
const fs = require("fs/promises");
const path = require("path");
const { URL } = require("url");

const root = __dirname;
const publicDir = path.join(root, "public");
const dataDir = path.join(root, "data");
const statePath = path.join(dataDir, "state.json");

loadEnv(path.join(root, ".env"));

const PORT = Number(process.env.PORT || 5177);
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const WATCHLIST = splitEnv("WATCHLIST", ["SPY", "QQQ", "NVDA", "TSLA", "AAPL", "MSFT"]);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/dashboard" && req.method === "GET") {
      return sendJson(res, await buildDashboard());
    }

    if (url.pathname === "/api/trades" && req.method === "POST") {
      const input = await readJson(req);
      const state = await readState();
      const trade = normalizeTrade(input);
      state.trades.unshift(trade);
      state.account = updateAccountFromTrade(state.account, trade);
      await writeState(state);
      return sendJson(res, { ok: true, trade, account: state.account });
    }

    if (url.pathname === "/api/account" && req.method === "PUT") {
      const input = await readJson(req);
      const state = await readState();
      state.account = {
        ...state.account,
        ...pick(input, ["cash", "equity", "dayPnl", "totalPnl", "riskPerTrade"]),
        updatedAt: new Date().toISOString()
      };
      await writeState(state);
      return sendJson(res, { ok: true, account: state.account });
    }

    if (url.pathname === "/api/settings" && req.method === "GET") {
      return sendJson(res, {
        providers: {
          alphaVantage: Boolean(process.env.ALPHA_VANTAGE_API_KEY),
          twelveData: Boolean(process.env.TWELVE_DATA_API_KEY),
          x: Boolean(process.env.X_BEARER_TOKEN),
          youtube: Boolean(process.env.YOUTUBE_API_KEY)
        },
        watchlist: WATCHLIST,
        xAccounts: splitEnv("X_ACCOUNTS", []),
        youtubeQueries: splitEnv("YOUTUBE_QUERIES", [])
      });
    }

    if (req.method === "GET") return serveStatic(url.pathname, res);
    sendJson(res, { error: "Not found" }, 404);
  } catch (error) {
    console.error(error);
    sendJson(res, { error: error.message || "Server error" }, 500);
  }
});

server.listen(PORT, () => {
  console.log(`Memymoney dashboard: http://localhost:${PORT}`);
});

async function buildDashboard() {
  const [state, quotes, news, social, videos] = await Promise.all([
    readState(),
    fetchQuotes(WATCHLIST),
    fetchNews(WATCHLIST),
    fetchXSignals(),
    fetchYoutubeSignals()
  ]);
  const sources = [...news, ...social, ...videos];
  const strategy = scoreStrategy({ account: state.account, trades: state.trades, quotes, sources });
  return {
    asOf: new Date().toISOString(),
    account: state.account,
    trades: state.trades.slice(0, 20),
    quotes,
    sources,
    strategy,
    providers: {
      alphaVantage: Boolean(process.env.ALPHA_VANTAGE_API_KEY),
      twelveData: Boolean(process.env.TWELVE_DATA_API_KEY),
      x: Boolean(process.env.X_BEARER_TOKEN),
      youtube: Boolean(process.env.YOUTUBE_API_KEY)
    }
  };
}

function scoreStrategy({ account, trades, quotes, sources }) {
  const symbols = quotes.length ? quotes.map((item) => item.symbol) : WATCHLIST;
  const recentTrades = trades.slice(0, 30);
  const hitRate = recentTrades.length
    ? recentTrades.filter((trade) => Number(trade.pnl) > 0).length / recentTrades.length
    : 0.56;

  const candidates = symbols.map((symbol) => {
    const quote = quotes.find((item) => item.symbol === symbol) || {};
    const sourceHits = sources.filter((item) =>
      `${item.title} ${item.summary}`.toUpperCase().includes(symbol.toUpperCase())
    );
    const sentiment = sourceHits.reduce((sum, item) => sum + (item.sentiment || 0), 0);
    const momentum = Number(quote.changePercent || 0);
    const score = 52 + sentiment * 4 + Math.max(Math.min(momentum, 4), -4) * 3 + hitRate * 12;
    const direction = score >= 58 ? "BUY" : score <= 48 ? "SELL" : "WAIT";
    return {
      symbol,
      direction,
      score: clamp(Math.round(score), 5, 94),
      entry: quote.price ? round(quote.price * (direction === "BUY" ? 1.002 : 0.998)) : null,
      stop: quote.price ? round(quote.price * (direction === "BUY" ? 0.985 : 1.015)) : null,
      target: quote.price ? round(quote.price * (direction === "BUY" ? 1.032 : 0.968)) : null,
      sourceCount: sourceHits.length,
      reason: buildReason(direction, momentum, sourceHits.length, hitRate)
    };
  });

  candidates.sort((a, b) => b.score - a.score);
  const primary = candidates[0] || {
    symbol: "SPY",
    direction: "WAIT",
    score: 50,
    entry: null,
    stop: null,
    target: null,
    sourceCount: 0,
    reason: "等待更多新闻、价格和社媒信号确认。"
  };

  const maxRisk = round(Math.max(Number(account.equity || 0) * Number(account.riskPerTrade || 1) / 100, 0));
  return {
    primary,
    candidates,
    confidence: primary.score,
    riskBudget: round(maxRisk),
    conclusion: conclusionText(primary, maxRisk)
  };
}

function conclusionText(primary, riskBudget) {
  if (primary.direction === "WAIT") {
    return `今日主结论：暂不追单，等待 ${primary.symbol} 出现更清晰的成交量和新闻共振。`;
  }
  const action = primary.direction === "BUY" ? "买入" : "卖出/做空";
  const risk = riskBudget ? `，单笔最大亏损控制在 $${riskBudget}` : "";
  return `今日主结论：优先观察 ${primary.symbol} 的${action}机会，胜率评分 ${primary.score}/100${risk}。`;
}

function buildReason(direction, momentum, sourceCount, hitRate) {
  const side = direction === "BUY" ? "多头" : direction === "SELL" ? "空头" : "中性";
  const momentumText = momentum > 0 ? "价格动能偏强" : momentum < 0 ? "价格动能偏弱" : "价格动能尚不明显";
  return `${side}信号；${momentumText}；相关来源 ${sourceCount} 条；近期执行命中率约 ${Math.round(hitRate * 100)}%。`;
}

async function fetchQuotes(symbols) {
  if (!process.env.TWELVE_DATA_API_KEY) return sampleQuotes(symbols);
  const results = await Promise.allSettled(symbols.map(async (symbol) => {
    const url = new URL("https://api.twelvedata.com/quote");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("apikey", process.env.TWELVE_DATA_API_KEY);
    const data = await fetchJson(url);
    return {
      symbol,
      price: Number(data.close || data.price || 0),
      change: Number(data.change || 0),
      changePercent: Number(String(data.percent_change || "0").replace("%", "")),
      source: "Twelve Data"
    };
  }));
  return results.filter((item) => item.status === "fulfilled" && item.value.price).map((item) => item.value);
}

async function fetchNews(symbols) {
  if (!process.env.ALPHA_VANTAGE_API_KEY) return sampleNews();
  const url = new URL("https://www.alphavantage.co/query");
  url.searchParams.set("function", "NEWS_SENTIMENT");
  url.searchParams.set("tickers", symbols.join(","));
  url.searchParams.set("limit", "20");
  url.searchParams.set("apikey", process.env.ALPHA_VANTAGE_API_KEY);
  const data = await fetchJson(url);
  return (data.feed || []).slice(0, 12).map((item) => ({
    type: "news",
    provider: "Alpha Vantage",
    title: item.title,
    summary: item.summary || item.source || "",
    url: item.url,
    publishedAt: item.time_published,
    sentiment: sentimentToNumber(item.overall_sentiment_label, item.overall_sentiment_score)
  }));
}

async function fetchXSignals() {
  const accounts = splitEnv("X_ACCOUNTS", []);
  if (!process.env.X_BEARER_TOKEN || !accounts.length) return sampleSocial();
  const query = accounts.map((account) => `from:${account.replace(/^@/, "")}`).join(" OR ");
  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.searchParams.set("query", `(${query}) (stock OR stocks OR market OR earnings OR $SPY OR $QQQ) -is:retweet`);
  url.searchParams.set("max_results", "20");
  url.searchParams.set("tweet.fields", "created_at,public_metrics");
  const data = await fetchJson(url, {
    headers: { authorization: `Bearer ${process.env.X_BEARER_TOKEN}` }
  });
  return (data.data || []).map((tweet) => ({
    type: "x",
    provider: "X",
    title: tweet.text.slice(0, 120),
    summary: tweet.text,
    url: `https://x.com/i/web/status/${tweet.id}`,
    publishedAt: tweet.created_at,
    sentiment: keywordSentiment(tweet.text)
  }));
}

async function fetchYoutubeSignals() {
  const queries = splitEnv("YOUTUBE_QUERIES", []);
  if (!process.env.YOUTUBE_API_KEY || !queries.length) return sampleVideos();
  const results = await Promise.allSettled(queries.map(async (query) => {
    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("type", "video");
    url.searchParams.set("maxResults", "5");
    url.searchParams.set("order", "date");
    url.searchParams.set("q", query);
    url.searchParams.set("key", process.env.YOUTUBE_API_KEY);
    const data = await fetchJson(url);
    return (data.items || []).map((item) => ({
      type: "youtube",
      provider: "YouTube",
      title: item.snippet.title,
      summary: item.snippet.description || item.snippet.channelTitle,
      url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
      publishedAt: item.snippet.publishedAt,
      sentiment: keywordSentiment(`${item.snippet.title} ${item.snippet.description}`)
    }));
  }));
  return results.flatMap((item) => (item.status === "fulfilled" ? item.value : []));
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`API request failed: ${response.status}`);
  return response.json();
}

async function serveStatic(pathname, res) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(publicDir, cleanPath));
  if (!filePath.startsWith(publicDir)) return sendJson(res, { error: "Forbidden" }, 403);
  try {
    const body = await fs.readFile(filePath);
    res.writeHead(200, { "content-type": contentType(filePath) });
    res.end(body);
  } catch {
    sendJson(res, { error: "Not found" }, 404);
  }
}

async function readState() {
  await fs.mkdir(dataDir, { recursive: true });
  try {
    return JSON.parse(await fs.readFile(statePath, "utf8"));
  } catch {
    const state = {
      account: {
        cash: 25000,
        equity: 25000,
        dayPnl: 0,
        totalPnl: 0,
        riskPerTrade: 1.2,
        updatedAt: new Date().toISOString()
      },
      trades: [],
      watchlist: WATCHLIST
    };
    await writeState(state);
    return state;
  }
}

function writeState(state) {
  return fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

function updateAccountFromTrade(account, trade) {
  const delta = Number(trade.pnl || 0) - Number(trade.fees || 0);
  return {
    ...account,
    cash: round(Number(account.cash || 0) + delta),
    equity: round(Number(account.equity || 0) + delta),
    dayPnl: round(Number(account.dayPnl || 0) + delta),
    totalPnl: round(Number(account.totalPnl || 0) + delta),
    updatedAt: new Date().toISOString()
  };
}

function normalizeTrade(input) {
  const side = String(input.side || "BUY").toUpperCase();
  return {
    id: crypto.randomUUID(),
    date: input.date || new Date().toISOString().slice(0, 10),
    symbol: String(input.symbol || "SPY").toUpperCase(),
    side: side === "SELL" ? "SELL" : "BUY",
    entry: Number(input.entry || 0),
    exit: Number(input.exit || 0),
    size: Number(input.size || 0),
    pnl: Number(input.pnl || 0),
    fees: Number(input.fees || 0),
    notes: String(input.notes || "").trim(),
    createdAt: new Date().toISOString()
  };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, body, status = 200) {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(body));
}

function contentType(filePath) {
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml"
  }[path.extname(filePath)] || "application/octet-stream";
}

function loadEnv(filePath) {
  try {
    const text = require("fs").readFileSync(filePath, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const index = trimmed.indexOf("=");
      const key = trimmed.slice(0, index).trim();
      const value = trimmed.slice(index + 1).trim();
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // .env is optional; sample data keeps the app usable.
  }
}

function splitEnv(key, fallback) {
  const value = process.env[key];
  if (!value) return fallback;
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function pick(input, keys) {
  return keys.reduce((result, key) => {
    if (input[key] !== undefined && input[key] !== "") result[key] = Number(input[key]);
    return result;
  }, {});
}

function sentimentToNumber(label, score) {
  if (score !== undefined) return clamp(Number(score) * 2, -2, 2);
  const normalized = String(label || "").toLowerCase();
  if (normalized.includes("bull") || normalized.includes("positive")) return 1;
  if (normalized.includes("bear") || normalized.includes("negative")) return -1;
  return 0;
}

function keywordSentiment(text) {
  const normalized = String(text || "").toLowerCase();
  const bullish = ["beat", "surge", "rally", "upgrade", "breakout", "bull", "strong"];
  const bearish = ["miss", "drop", "selloff", "downgrade", "risk", "bear", "weak"];
  return bullish.reduce((sum, word) => sum + Number(normalized.includes(word)), 0)
    - bearish.reduce((sum, word) => sum + Number(normalized.includes(word)), 0);
}

function sampleQuotes(symbols) {
  const base = {
    SPY: [634.21, 0.44],
    QQQ: [547.88, 0.72],
    NVDA: [143.62, 1.28],
    TSLA: [182.14, -0.82],
    AAPL: [204.39, 0.18],
    MSFT: [487.12, 0.31]
  };
  return symbols.map((symbol) => {
    const [price, changePercent] = base[symbol] || [100, 0];
    return { symbol, price, change: round(price * changePercent / 100), changePercent, source: "Sample" };
  });
}

function sampleNews() {
  return [
    {
      type: "news",
      provider: "Sample News",
      title: "NVDA and QQQ show stronger pre-market momentum as AI capex stays in focus",
      summary: "Large-cap technology names lead the early watchlist while traders wait for fresh macro data.",
      url: "#",
      publishedAt: new Date().toISOString(),
      sentiment: 1
    },
    {
      type: "news",
      provider: "Sample News",
      title: "TSLA remains volatile after mixed analyst commentary",
      summary: "Options flow points to a wider intraday range and higher risk of false breakouts.",
      url: "#",
      publishedAt: new Date().toISOString(),
      sentiment: -0.5
    }
  ];
}

function sampleSocial() {
  return [{
    type: "x",
    provider: "Sample X",
    title: "Several watched accounts are discussing QQQ call flow and NVDA relative strength.",
    summary: "Mock social signal. Add X_BEARER_TOKEN and X_ACCOUNTS in .env to activate live recent search.",
    url: "#",
    publishedAt: new Date().toISOString(),
    sentiment: 1
  }];
}

function sampleVideos() {
  return [{
    type: "youtube",
    provider: "Sample YouTube",
    title: "Morning market setup: index levels, earnings risk, and AI leaders",
    summary: "Mock video signal. Add YOUTUBE_API_KEY and YOUTUBE_QUERIES in .env to activate live search.",
    url: "#",
    publishedAt: new Date().toISOString(),
    sentiment: 0.5
  }];
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function round(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}
