import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/scan.js';
import { universe } from '../lib/market.js';

async function request(headers = {}, method = 'GET') {
  const response = {
    code: 0,
    setHeader() {},
    status(code) { this.code = code; return this; },
    json(body) { return { status: this.code, body }; }
  };
  return handler({ method, headers }, response);
}

test('scheduled scan ranks verified inputs, protects the report and deduplicates reports', async (context) => {
  const symbols = universe();
  const config = {
    APP_PASSWORD: 'test-password-ä', CRON_SECRET: 'test-cron-secret',
    ALPHA_VANTAGE_API_KEY: 'test-key', MARKET_SYMBOLS: symbols.join(','),
    UPSTASH_REDIS_REST_URL: 'https://redis.example.test', UPSTASH_REDIS_REST_TOKEN: 'test-token'
  };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const stored = new Map();
  const now = Date.now();
  let providerRequests = 0;
  let providerUnavailable = false;
  let storageUnavailable = false;
  context.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'redis.example.test') {
      if (storageUnavailable) return new Response(null, { status: 503 });
      const [command, key, value, mode] = JSON.parse(options.body);
      if (command === 'GET') return Response.json({ result: stored.get(key) ?? null });
      if (mode === 'NX' && stored.has(key)) return Response.json({ result: null });
      stored.set(key, value);
      return Response.json({ result: 'OK' });
    }
    assert.equal(url.hostname, 'www.alphavantage.co');
    providerRequests++;
    if (providerUnavailable) return Response.json({ Information: 'simulated provider limit' });
    const fn = url.searchParams.get('function');
    const symbol = url.searchParams.get('symbol') ?? url.searchParams.get('tickers');
    if (fn === 'TIME_SERIES_DAILY_ADJUSTED') {
      const rows = {};
      for (let index = 0; index <= 60; index++) {
        const date = new Date(now - (62 - index) * 86_400_000).toISOString().slice(0, 10);
        const price = 100 + index * (symbol === 'SPY' ? 0.15 : 1 + symbols.indexOf(symbol) / 10);
        rows[date] = { '4. close': String(price), '5. adjusted close': String(price) };
      }
      return Response.json({ 'Meta Data': { '2. Symbol': symbol }, 'Time Series (Daily)': rows });
    }
    if (fn === 'OVERVIEW') return Response.json({
      Symbol: symbol, Name: symbol + ' Fixture', AssetType: 'Common Stock', Currency: 'USD',
      LatestQuarter: new Date(now - 20 * 86_400_000).toISOString().slice(0, 10),
      ProfitMargin: '0.22', QuarterlyRevenueGrowthYOY: '0.25'
    });
    assert.equal(fn, 'NEWS_SENTIMENT');
    if (symbol === symbols[0]) return Response.json({ feed: [] });
    const timestamp = new Date(now - 3_600_000).toISOString().slice(0, 19).replace(/[-:]/g, '');
    const article = {
      time_published: timestamp, title: 'Fixture headline', source: 'Fixture publisher',
      url: 'https://news.example.test/' + symbol,
      ticker_sentiment: [{ ticker: symbol, relevance_score: '0.9', ticker_sentiment_score: '0.35' }]
    };
    return Response.json({ feed: [article, { ...article, url: article.url + '?track=1' }] });
  });

  assert.equal((await request({}, 'POST')).status, 405);
  const schedule = { 'x-vercel-cron-schedule': '0 12 * * *' };
  assert.equal((await request(schedule)).status, 401);
  assert.equal((await request({ ...schedule, authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await request()).status, 401);
  assert.equal((await request({ authorization: 'Basic invalid' })).status, 401);
  assert.equal((await request({ authorization: 'Bearer ' + config.CRON_SECRET })).status, 401);
  const browser = { authorization: 'Basic ' + Buffer.from('owner:' + config.APP_PASSWORD).toString('base64') };
  assert.equal((await request(browser)).status, 200);
  assert.equal((await request(browser)).body.ranked.length, 0);
  assert.equal(providerRequests, 0);

  const cron = { ...schedule, authorization: 'Bearer ' + config.CRON_SECRET };
  const run = await request(cron);
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.saved, true);
  assert.equal(providerRequests, 25);
  const report = (await request(browser)).body;
  assert.equal(report.ranked.length, 7);
  assert.deepEqual(report.skipped, [{ symbol: symbols[0], reason: 'No qualifying news in the last seven days' }]);
  assert.ok(report.ranked.every((stock) => stock.news.count === 1 && stock.prices.length === 61));
  assert.equal(report.ranked[0].symbol, symbols.at(-1));
  assert.equal((await request(cron)).body.saved, true);
  assert.equal(providerRequests, 25);

  const evening = await request({ ...cron, 'x-vercel-cron-schedule': '0 0 * * *' });
  assert.equal(evening.status, 200);
  assert.match(evening.body.slot, /evening$/);
  assert.equal(providerRequests, 50);
  const latest = (await request(browser)).body;
  assert.equal(latest.ranked.length, 7);
  assert.equal(latest.slot, undefined);
  assert.equal(latest.emailAccepted, undefined);
  assert.equal(providerRequests, 50);

  const [reportKey, storedReport] = [...stored].find(([key]) => key.includes(':latest:'));
  const stale = { ...JSON.parse(storedReport), scannedAt: new Date(now - 19 * 3_600_000).toISOString() };
  stored.set(reportKey, JSON.stringify(stale));
  const expired = (await request(browser)).body;
  assert.equal(expired.ranked.length, 0);
  assert.match(expired.error, /over 18 hours old/);
  assert.equal(providerRequests, 50);

  storageUnavailable = true;
  assert.equal((await request(browser)).status, 503);
  assert.equal((await request(cron)).status, 503);
  assert.equal(providerRequests, 50);
  storageUnavailable = false;

  stored.clear();
  providerUnavailable = true;
  const runs = await Promise.all([request(cron), request(cron)]);
  assert.deepEqual(runs.map(({ status }) => status), [200, 200]);
  assert.ok(runs.some(({ body }) => body.running));
  assert.ok(runs.some(({ body }) => body.saved));
  assert.equal(providerRequests, 51);
  const failed = (await request(browser)).body;
  assert.equal(failed.ranked.length, 0);
  assert.match(failed.error, /Provider declined/);
  assert.equal((await request(cron)).body.saved, true);
  assert.equal(providerRequests, 51);
});
