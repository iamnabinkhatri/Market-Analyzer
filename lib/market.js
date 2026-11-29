const DAY = 86_400_000;
const DEFAULT_SYMBOLS = 'AAPL,MSFT,NVDA,GOOGL,AMZN,JPM,LLY,XOM';
const SYMBOL = /^[A-Z][A-Z0-9-]{0,9}$/;
export const source = 'https://www.alphavantage.co/documentation/';
const dateOnly = (date) => new Date(date).toISOString().slice(0, 10);
const clamp = (value) => Math.max(-1, Math.min(1, value));
const number = (value) => {
  if (typeof value !== 'string' && typeof value !== 'number') return NaN;
  return String(value).trim() ? Number(value) : NaN;
};
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function universe(setting = DEFAULT_SYMBOLS) {
  const symbols = [...new Set(setting.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean))];
  if (symbols.length < 6 || symbols.length > 8 || symbols.some((symbol) => !SYMBOL.test(symbol) || symbol === 'SPY')) {
    throw new Error('Set MARKET_SYMBOLS to 6–8 distinct U.S. stock tickers excluding SPY.');
  }
  return symbols;
}

function parsePrices(data, symbol, now) {
  if (data?.['Meta Data']?.['2. Symbol'] !== symbol) throw new Error('Missing or mismatched price series');
  const rows = Object.entries(data['Time Series (Daily)'] ?? {}).sort(([a], [b]) => a.localeCompare(b)).slice(-61);
  const prices = rows.map(([date, values]) => ({
    date,
    close: number(values['4. close']),
    adjusted: number(values['5. adjusted close'])
  }));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = Object.fromEntries(today.formatToParts(now).map(({ type, value }) => [type, value]));
  const tradingDate = [parts.year, parts.month, parts.day].join('-');
  if (prices.length < 61 || prices.some(({ date, close, adjusted }) =>
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
    date > tradingDate || !Number.isFinite(close) || close <= 0 ||
    !Number.isFinite(adjusted) || adjusted <= 0)) {
    throw new Error('Insufficient valid adjusted prices');
  }
  if (Date.parse(tradingDate) - Date.parse(prices.at(-1).date) > 5 * DAY) throw new Error('Price series is stale');
  return prices;
}

function parseNews(data, symbol, now) {
  if (!Array.isArray(data?.feed)) throw new Error('News feed unavailable');
  const articles = new Map();
  for (const item of data.feed) {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(item.time_published ?? '');
    if (!match) continue;
    const [, year, month, day, hour, minute, second] = match;
    const published = year + '-' + month + '-' + day + 'T' + hour + ':' + minute + ':' + second + 'Z';
    const age = now - Date.parse(published);
    if (!Number.isFinite(age) || age < 0 || age > 7 * DAY) continue;
    const tag = item.ticker_sentiment?.find((entry) => entry.ticker === symbol);
    const relevance = number(tag?.relevance_score);
    const sentiment = number(tag?.ticker_sentiment_score);
    if (!Number.isFinite(relevance) || relevance < 0.35 || relevance > 1 ||
        !Number.isFinite(sentiment) || Math.abs(sentiment) > 1 ||
        typeof item.title !== 'string' || !item.title.trim() ||
        typeof item.source !== 'string' || !item.source.trim()) continue;
    let url;
    try { url = new URL(item.url); } catch { continue; }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
    url.search = '';
    url.hash = '';
    if (!articles.has(url.href)) {
      articles.set(url.href, { title: item.title, publisher: item.source, url: item.url, published, relevance, sentiment });
    }
  }
  const recent = [...articles.values()].sort((a, b) => b.published.localeCompare(a.published));
  if (!recent.length) throw new Error('No qualifying news in the last seven days');
  const weights = recent.map((item) => item.relevance * 2 ** (-(now - Date.parse(item.published)) / (3 * DAY)));
  const sentiment = recent.reduce((sum, item, index) => sum + item.sentiment * weights[index], 0) /
    weights.reduce((sum, weight) => sum + weight, 0);
  return { sentiment, count: recent.length, articles: recent.slice(0, 6) };
}

function parseCompany(data, symbol, now) {
  const margin = number(data?.ProfitMargin);
  const growth = number(data?.QuarterlyRevenueGrowthYOY);
  const quarter = data?.LatestQuarter;
  const quarterTime = Date.parse(quarter);
  if (data?.Symbol !== symbol || data?.Currency !== 'USD' || data?.AssetType !== 'Common Stock' ||
      typeof data?.Name !== 'string' || !data.Name.trim() ||
      !Number.isFinite(margin) || !Number.isFinite(growth) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(quarter ?? '') ||
      !Number.isFinite(quarterTime) || quarterTime > now || now - quarterTime > 180 * DAY) {
    throw new Error('Missing or stale U.S. common-stock fundamentals');
  }
  return { name: data.Name, sector: data.Sector, quarter, margin, growth };
}

export function evaluate(symbol, raw, benchmark, now) {
  const prices = parsePrices(raw.prices, symbol, now);
  const company = parseCompany(raw.company, symbol, now);
  const news = parseNews(raw.news, symbol, now);
  const latest = prices.at(-1);
  const benchmarkWindow = benchmark.slice(-21);
  if (!prices.slice(-21).every(({ date }, index) => date === benchmarkWindow[index].date)) {
    throw new Error('Price dates do not align with SPY');
  }
  const change = (sessions) => latest.adjusted / prices.at(-1 - sessions).adjusted - 1;
  const relative = change(20) - (benchmark.at(-1).adjusted / benchmarkWindow[0].adjusted - 1);
  const daily = prices.slice(-21).slice(1).map((row, index) => row.adjusted / prices.at(-21 + index).adjusted - 1);
  const average = mean(daily);
  const volatility = Math.sqrt(daily.reduce((sum, value) => sum + (value - average) ** 2, 0) / (daily.length - 1)) * Math.sqrt(252);
  if (![change(5), relative, volatility].every(Number.isFinite)) throw new Error('Invalid computed price statistics');
  const components = {
    momentum: 25 * clamp(relative / 0.12) + 20 * clamp(change(5) / 0.06),
    news: 25 * clamp(news.sentiment / 0.35),
    fundamentals: 15 * clamp(company.growth / 0.25) + 15 * clamp(company.margin / 0.25),
    risk: -10 * Math.min(1, volatility / 0.60)
  };
  const score = Object.values(components).reduce((sum, value) => sum + value, 0);
  const bias = score >= 15 ? 'Bullish' : score <= -15 ? 'Bearish' : 'Neutral';
  return { symbol, ...company, news, close: latest.close, date: latest.date, change: change(5), relative, volatility, components, score, bias, prices };
}

async function query(apiKey, params) {
  const url = new URL('https://www.alphavantage.co/query');
  url.search = new URLSearchParams({ ...params, apikey: apiKey });
  let response;
  try { response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' }); }
  catch { throw new Error('Provider network request failed or timed out'); }
  if (!response.ok) throw new Error('Provider HTTP ' + response.status);
  let data;
  try { data = await response.json(); } catch { throw new Error('Provider returned invalid JSON'); }
  if (!data || data.Note || data.Information || data['Error Message']) {
    throw new Error('Provider declined the request. Check API entitlement, quota and symbols.');
  }
  return data;
}

export async function scan(apiKey, symbols, now = Date.now()) {
  const prices = (symbol) => query(apiKey, { function: 'TIME_SERIES_DAILY_ADJUSTED', symbol });
  const benchmark = parsePrices(await prices('SPY'), 'SPY', now);
  const since = dateOnly(now - 7 * DAY).replaceAll('-', '') + 'T0000';
  const outcomes = await Promise.allSettled(symbols.map(async (symbol) => {
    const sources = await Promise.allSettled([
      prices(symbol),
      query(apiKey, { function: 'OVERVIEW', symbol }),
      query(apiKey, { function: 'NEWS_SENTIMENT', tickers: symbol, time_from: since, sort: 'LATEST', limit: '50' })
    ]);
    const labels = ['Prices', 'Company overview', 'News'];
    const issues = sources.flatMap((result, index) => result.status === 'rejected' ? [labels[index] + ' — ' + result.reason.message] : []);
    if (issues.length) throw new Error(issues.join(' | '));
    const [priceData, company, news] = sources.map((result) => result.value);
    return evaluate(symbol, { prices: priceData, company, news }, benchmark, now);
  }));
  const ranked = outcomes.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    .sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
  const skipped = outcomes.flatMap((result, index) =>
    result.status === 'rejected' ? [{ symbol: symbols[index], reason: result.reason.message }] : []);
  return { scannedAt: new Date(now).toISOString(), priceDate: benchmark.at(-1).date, symbols, ranked, skipped, source };
}
