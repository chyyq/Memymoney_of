const STORAGE_KEY = "me-my-money-static-state";
const WATCHLIST = ["SPY", "QQQ", "NVDA", "TSLA", "AAPL", "MSFT"];

const state = {
  dashboard: null
};

const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const signedMoney = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  signDisplay: "always"
});

document.addEventListener("DOMContentLoaded", () => {
  const today = new Date().toISOString().slice(0, 10);
  $("#tradeForm [name='date']").value = today;
  $("#recordButton").addEventListener("click", () => $("#recordDialog").showModal());
  $("#refreshButton").addEventListener("click", loadDashboard);
  $("#tradeForm").addEventListener("submit", saveTrade);
  $("#accountForm").addEventListener("submit", saveAccount);
  loadDashboard();
});

function loadDashboard() {
  $("#refreshButton").disabled = true;
  const savedState = readState();
  const quotes = sampleQuotes(WATCHLIST);
  const sources = [...sampleNews(), ...sampleSocial(), ...sampleVideos()];
  const strategy = scoreStrategy({
    account: savedState.account,
    trades: savedState.trades,
    quotes,
    sources
  });

  const data = {
    asOf: new Date().toISOString(),
    account: savedState.account,
    trades: savedState.trades.slice(0, 20),
    quotes,
    sources,
    strategy,
    providers: {
      market: "示例行情",
      news: "示例新闻",
      storage: "浏览器本地保存"
    }
  };

  state.dashboard = data;
  renderDashboard(data);
  $("#refreshButton").disabled = false;
}

function renderDashboard(data) {
  const { account, strategy, trades, sources, providers } = data;
  const primary = strategy.primary;

  $("#conclusionText").textContent = strategy.conclusion;
  $("#primarySymbol").textContent = primary.symbol;
  $("#primaryAction").textContent = actionText(primary.direction);
  $("#confidence").textContent = `${strategy.confidence}/100`;
  $("#primaryReason").textContent = primary.reason;
  $("#entryPrice").textContent = formatPrice(primary.entry);
  $("#stopPrice").textContent = formatPrice(primary.stop);
  $("#targetPrice").textContent = formatPrice(primary.target);
  $("#riskBudget").textContent = money.format(strategy.riskBudget || 0);

  $("#equityValue").textContent = money.format(account.equity || 0);
  $("#dayPnl").textContent = `日内 ${signedMoney.format(account.dayPnl || 0)}`;
  $("#totalPnl").textContent = `累计 ${signedMoney.format(account.totalPnl || 0)}`;
  $("#dayPnl").className = Number(account.dayPnl) >= 0 ? "profit" : "loss";
  $("#totalPnl").className = Number(account.totalPnl) >= 0 ? "profit" : "loss";

  $("#accountForm [name='equity']").value = account.equity ?? "";
  $("#accountForm [name='cash']").value = account.cash ?? "";
  $("#accountForm [name='riskPerTrade']").value = account.riskPerTrade ?? "";

  renderCandidates(strategy.candidates);
  renderTrades(trades);
  renderSources(sources);
  renderProviders(providers);
}

function renderCandidates(candidates) {
  $("#candidates").innerHTML = candidates.map((item) => `
    <article class="candidate">
      <div class="symbol-chip">${escapeHtml(item.symbol)}</div>
      <div>
        <h3>${actionText(item.direction)} · ${escapeHtml(item.symbol)}</h3>
        <p>${escapeHtml(item.reason)}</p>
        <p class="muted">入场 ${formatPrice(item.entry)} · 止损 ${formatPrice(item.stop)} · 目标 ${formatPrice(item.target)}</p>
      </div>
      <div class="score-ring">${item.score}</div>
    </article>
  `).join("");
}

function renderTrades(trades) {
  if (!trades.length) {
    $("#tradeList").innerHTML = `<div class="trade"><p>还没有执行记录。点击右上角“记录执行”开始积累自己的策略反馈。</p></div>`;
    return;
  }
  $("#tradeList").innerHTML = trades.map((trade) => {
    const pnlClass = Number(trade.pnl) >= 0 ? "profit" : "loss";
    return `
      <article class="trade">
        <div>
          <h3>${escapeHtml(trade.symbol)} · ${trade.side === "BUY" ? "买入" : "卖出/做空"}</h3>
          <p>${escapeHtml(trade.date)} · 数量 ${trade.size} · 入场 ${formatPrice(trade.entry)} · 出场 ${formatPrice(trade.exit)}</p>
          ${trade.notes ? `<p class="muted">${escapeHtml(trade.notes)}</p>` : ""}
        </div>
        <strong class="${pnlClass}">${signedMoney.format(Number(trade.pnl || 0) - Number(trade.fees || 0))}</strong>
      </article>
    `;
  }).join("");
}

function renderSources(sources) {
  $("#sources").innerHTML = sources.slice(0, 18).map((item) => `
    <article class="source">
      <div>
        <h3>${escapeHtml(item.title || "未命名来源")}</h3>
        <p>${escapeHtml(item.summary || "")}</p>
        <p class="muted">${escapeHtml(item.provider || item.type)} · ${formatDate(item.publishedAt)}</p>
      </div>
      <a href="${safeUrl(item.url)}" target="_blank" rel="noreferrer">查看</a>
    </article>
  `).join("");
}

function renderProviders(providers) {
  $("#providerStatus").innerHTML = Object.entries(providers).map(([name, value]) =>
    `<span>${escapeHtml(name)}: ${escapeHtml(value)}</span>`
  ).join("");
}

function saveTrade(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = Object.fromEntries(new FormData(form).entries());
  const savedState = readState();
  const trade = normalizeTrade(payload);
  savedState.trades.unshift(trade);
  savedState.account = updateAccountFromTrade(savedState.account, trade);
  writeState(savedState);
  $("#recordDialog").close();
  form.reset();
  $("#tradeForm [name='date']").value = new Date().toISOString().slice(0, 10);
  toast("执行结果已保存在浏览器本地。");
  loadDashboard();
}

function saveAccount(event) {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  const savedState = readState();
  savedState.account = {
    ...savedState.account,
    ...pickNumbers(payload, ["cash", "equity", "riskPerTrade"]),
    updatedAt: new Date().toISOString()
  };
  writeState(savedState);
  toast("账户已更新。");
  loadDashboard();
}

function readState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (parsed && parsed.account && Array.isArray(parsed.trades)) return parsed;
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
  return defaultState();
}

function writeState(nextState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
}

function defaultState() {
  return {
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
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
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

function scoreStrategy({ account, trades, quotes, sources }) {
  const recentTrades = trades.slice(0, 30);
  const hitRate = recentTrades.length
    ? recentTrades.filter((trade) => Number(trade.pnl) > 0).length / recentTrades.length
    : 0.56;

  const candidates = quotes.map((quote) => {
    const sourceHits = sources.filter((item) =>
      `${item.title} ${item.summary}`.toUpperCase().includes(quote.symbol.toUpperCase())
    );
    const sentiment = sourceHits.reduce((sum, item) => sum + (item.sentiment || 0), 0);
    const momentum = Number(quote.changePercent || 0);
    const score = 52 + sentiment * 4 + Math.max(Math.min(momentum, 4), -4) * 3 + hitRate * 12;
    const direction = score >= 58 ? "BUY" : score <= 48 ? "SELL" : "WAIT";
    return {
      symbol: quote.symbol,
      direction,
      score: clamp(Math.round(score), 5, 94),
      entry: round(quote.price * (direction === "BUY" ? 1.002 : 0.998)),
      stop: round(quote.price * (direction === "BUY" ? 0.985 : 1.015)),
      target: round(quote.price * (direction === "BUY" ? 1.032 : 0.968)),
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
    riskBudget: maxRisk,
    conclusion: conclusionText(primary, maxRisk)
  };
}

function conclusionText(primary, riskBudget) {
  if (primary.direction === "WAIT") {
    return `今日主结论：暂不追单，等待 ${primary.symbol} 出现更清晰的成交量和消息共振。`;
  }
  const action = primary.direction === "BUY" ? "买入" : "卖出/做空";
  const risk = riskBudget ? `，单笔最大亏损控制在 ${money.format(riskBudget)}` : "";
  return `今日主结论：优先观察 ${primary.symbol} 的${action}机会，胜率评分 ${primary.score}/100${risk}。`;
}

function buildReason(direction, momentum, sourceCount, hitRate) {
  const side = direction === "BUY" ? "多头" : direction === "SELL" ? "空头" : "中性";
  const momentumText = momentum > 0 ? "价格动能偏强" : momentum < 0 ? "价格动能偏弱" : "价格动能尚不明显";
  return `${side}信号；${momentumText}；相关来源 ${sourceCount} 条；近期执行命中率约 ${Math.round(hitRate * 100)}%。`;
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
    summary: "Mock social signal for the static GitHub Pages version.",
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
    summary: "Mock video signal for the static GitHub Pages version.",
    url: "#",
    publishedAt: new Date().toISOString(),
    sentiment: 0.5
  }];
}

function actionText(value) {
  return {
    BUY: "买入",
    SELL: "卖出",
    WAIT: "等待"
  }[value] || value;
}

function pickNumbers(input, keys) {
  return keys.reduce((result, key) => {
    if (input[key] !== undefined && input[key] !== "") result[key] = Number(input[key]);
    return result;
  }, {});
}

function formatPrice(value) {
  return Number(value) ? money.format(Number(value)) : "--";
}

function formatDate(value) {
  if (!value) return "--";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN");
}

function safeUrl(value) {
  if (!value || value === "#") return "#";
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "#";
  } catch {
    return "#";
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#039;"
  }[char]));
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function round(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2600);
}
