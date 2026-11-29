import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, universe } from '../lib/market.js';

const now = Date.parse('2026-11-24T00:30:00Z');
const day = 86_400_000;

function fixture() {
  const benchmark = Array.from({ length: 61 }, (_, index) => ({
    date: new Date(Date.parse('2026-11-23T00:00:00Z') - (60 - index) * day).toISOString().slice(0, 10),
    adjusted: 100
  }));
  const prices = {
    'Meta Data': { '2. Symbol': 'ABC' },
    'Time Series (Daily)': Object.fromEntries(benchmark.map(({ date }) =>
      [date, { '4. close': '105', '5. adjusted close': '100' }]))
  };
  const company = {
    Symbol: 'ABC', Currency: 'USD', AssetType: 'Common Stock', Name: 'Fixture',
    LatestQuarter: '2026-09-30', ProfitMargin: '0', QuarterlyRevenueGrowthYOY: '0'
  };
  const news = { feed: [{
    time_published: '20261123T120000', title: 'Fixture headline', source: 'Fixture publisher',
    url: 'https://example.test/article', ticker_sentiment: [{ ticker: 'ABC', relevance_score: '0.8', ticker_sentiment_score: '0' }]
  }] };
  return { benchmark, raw: { prices, company, news } };
}

test('universe normalizes valid symbols and rejects duplicate-only, oversized, malformed and benchmark lists', () => {
  assert.deepEqual(universe('a, B, C,D,E,F, a'), ['A', 'B', 'C', 'D', 'E', 'F']);
  for (const value of ['A,A,B,C,D,E', 'A,B,C,D,E,F,G,H,I', 'A,B,C,D,E,SPY', 'A,B,C,D,E,X?']) {
    assert.throws(() => universe(value), /6–8 distinct/);
  }
});

test('flat series scores zero, keeps the as-traded close and accepts New York session dates', () => {
  const { raw, benchmark } = fixture();
  const score = evaluate('ABC', raw, benchmark, now);
  assert.equal(score.score, 0);
  assert.equal(score.bias, 'Neutral');
  assert.equal(score.close, 105);
  assert.equal(score.date, '2026-11-23');
  assert.equal(score.volatility, 0);
});

test('weighted recent sentiment and fundamentals produce reproducible bullish and bearish signals', () => {
  const { raw, benchmark } = fixture();
  raw.company.ProfitMargin = '0.125';
  const first = raw.news.feed[0];
  first.time_published = '20261124T003000';
  first.ticker_sentiment[0].ticker_sentiment_score = '0.3';
  raw.news.feed.push({ ...first, time_published: '20261121T003000', url: 'https://example.test/older',
    ticker_sentiment: [{ ticker: 'ABC', relevance_score: '0.8', ticker_sentiment_score: '-0.3' }] });
  const bullish = evaluate('ABC', raw, benchmark, now);
  assert.ok(Math.abs(bullish.news.sentiment - 0.1) < 1e-10);
  assert.ok(Math.abs(bullish.score - (7.5 + 25 * 0.1 / 0.35)) < 1e-10);
  raw.company.QuarterlyRevenueGrowthYOY = '0.25';
  assert.equal(evaluate('ABC', raw, benchmark, now).bias, 'Bullish');
  raw.company.QuarterlyRevenueGrowthYOY = '-0.25';
  raw.company.ProfitMargin = '-0.25';
  assert.equal(evaluate('ABC', raw, benchmark, now).bias, 'Bearish');
});

for (const [label, modify, expected, scanTime = now] of [
  ['missing required prices', ({ raw }) => delete raw.prices['Time Series (Daily)']['2026-11-23'], /Insufficient valid adjusted prices/],
  ['stale prices', () => {}, /Price series is stale/, now + 6 * day],
  ['benchmark misalignment', ({ benchmark }) => { benchmark.at(-2).date = '2026-11-01'; }, /do not align/],
  ['missing fundamentals', ({ raw }) => { raw.company.ProfitMargin = ''; }, /fundamentals/],
  ['stale fundamentals', ({ raw }) => { raw.company.LatestQuarter = '2025-01-01'; }, /fundamentals/],
  ['invalid news links', ({ raw }) => { raw.news.feed[0].url = 'javascript:void(0)'; }, /No qualifying news/],
  ['stale news', ({ raw }) => { raw.news.feed[0].time_published = '20261101T120000'; }, /No qualifying news/],
  ['future news', ({ raw }) => { raw.news.feed[0].time_published = '20261124T003100'; }, /No qualifying news/],
  ['irrelevant news', ({ raw }) => { raw.news.feed[0].ticker_sentiment[0].relevance_score = '0.1'; }, /No qualifying news/]
]) {
  test('excludes a symbol with ' + label, () => {
    const data = fixture();
    modify(data);
    assert.throws(() => evaluate('ABC', data.raw, data.benchmark, scanTime), expected);
  });
}
