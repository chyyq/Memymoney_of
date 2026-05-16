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

async function loadDashboard() {
  $("#refreshButton").disabled = true;
  try {
    const data = await api("/api/dashboard");
    state.dashboard = data;
    renderDashboard(data);
  } catch (error) {
    toast(`加载失败：${error.message}`);
  } finally {
    $("#refreshButton").disabled = false;
  }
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
  if (!sources.length) {
    $("#sources").innerHTML = `<div class="source"><p>暂无来源。填入 API key 后会展示实时新闻、X 与 YouTube 输入。</p></div>`;
    return;
  }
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
  const labels = [
    ["财经新闻", providers.alphaVantage],
    ["行情", providers.twelveData],
    ["X", providers.x],
    ["YouTube", providers.youtube]
  ];
  $("#providerStatus").innerHTML = labels.map(([name, enabled]) =>
    `<span>${name}: ${enabled ? "已接入" : "示例数据"}</span>`
  ).join("");
}

async function saveTrade(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = Object.fromEntries(new FormData(form).entries());
  try {
    await api("/api/trades", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    $("#recordDialog").close();
    form.reset();
    $("#tradeForm [name='date']").value = new Date().toISOString().slice(0, 10);
    toast("执行结果已记录，策略评分已更新。");
    loadDashboard();
  } catch (error) {
    toast(`保存失败：${error.message}`);
  }
}

async function saveAccount(event) {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await api("/api/account", {
      method: "PUT",
      body: JSON.stringify(payload)
    });
    toast("账户已更新。");
    loadDashboard();
  } catch (error) {
    toast(`更新失败：${error.message}`);
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: { "content-type": "application/json" },
    ...options
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "请求失败");
  return data;
}

function actionText(value) {
  return {
    BUY: "买入",
    SELL: "卖出",
    WAIT: "等待"
  }[value] || value;
}

function formatPrice(value) {
  return Number(value) ? money.format(Number(value)) : "--";
}

function formatDate(value) {
  if (!value) return "--";
  const normalized = /^\d{8}T/.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:00Z`
    : value;
  const date = new Date(normalized);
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

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2600);
}
