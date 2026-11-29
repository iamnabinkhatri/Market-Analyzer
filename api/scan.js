import { createHash, timingSafeEqual } from 'node:crypto';
import { scan, universe } from '../lib/market.js';
import { redis, storageEnabled } from '../lib/reports.js';

let cache;
let active;
const latestKey = 'market-analyzer:latest:v1';

function equal(left, right) {
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

async function createReport(key, symbols) {
  try { return await scan(key, symbols); }
  catch (error) {
    return { scannedAt: new Date().toISOString(), symbols, ranked: [], skipped: [], error: error.message };
  }
}

async function scheduledReport(key, symbols, period) {
  if (!storageEnabled()) throw new Error('Scheduled reports require Upstash Redis.');
  const slot = new Date().toISOString().slice(0, 10) + '-' + period;
  const existing = await redis('GET', latestKey);
  if (existing && JSON.parse(existing).slot === slot) return { saved: true, slot };
  if (await redis('SET', 'market-analyzer:lock:' + slot, 'running', 'NX', 'EX', 60) !== 'OK') {
    return { running: true, slot };
  }
  const report = { ...await createReport(key, symbols), slot };
  await redis('SET', latestKey, JSON.stringify(report));
  return { saved: true, slot, ranked: report.ranked.length };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Authorization, X-Vercel-Cron-Schedule');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET for this endpoint.' });
  }
  const { APP_PASSWORD, ALPHA_VANTAGE_API_KEY, MARKET_SYMBOLS, CRON_SECRET } = process.env;
  const header = req.headers.authorization ?? '';
  const schedule = req.headers['x-vercel-cron-schedule'];
  const period = schedule === '0 12 * * *' ? 'morning' : schedule === '0 0 * * *' ? 'evening' : null;
  if (schedule) {
    if (!period || !CRON_SECRET || !equal(header, 'Bearer ' + CRON_SECRET)) {
      return res.status(401).json({ error: 'Scheduled authorization failed.' });
    }
  } else {
    if (!APP_PASSWORD) return res.status(503).json({ error: 'Set APP_PASSWORD on the server to enable dashboard access.' });
    const credentials = /^Basic /i.test(header) ? Buffer.from(header.slice(6), 'base64').toString('utf8') : '';
    if (!equal(credentials, 'owner:' + APP_PASSWORD)) {
      return res.status(401).json({ error: 'Enter the correct dashboard password.' });
    }
  }
  try {
    const symbols = universe(MARKET_SYMBOLS);
    if ((period || !storageEnabled()) && !ALPHA_VANTAGE_API_KEY) {
      return res.status(503).json({ error: 'Set ALPHA_VANTAGE_API_KEY on the server to enable scans.' });
    }
    if (period) return res.status(200).json(await scheduledReport(ALPHA_VANTAGE_API_KEY, symbols, period));
    if (storageEnabled()) {
      const latest = await redis('GET', latestKey);
      if (!latest) return res.status(200).json({ symbols, ranked: [], skipped: [] });
      const { slot, emailAccepted, ...report } = JSON.parse(latest);
      if (Date.now() - Date.parse(report.scannedAt) > 18 * 60 * 60 * 1000) {
        return res.status(200).json({ ...report, ranked: [], error: 'The latest scheduled report is over 18 hours old.' });
      }
      return res.status(200).json(report);
    }
    if (process.env.VERCEL) return res.status(503).json({ error: 'Configure Upstash Redis to read scheduled reports on Vercel.' });
    if (cache && Date.now() < cache.expiresAt) return res.status(200).json(cache.data);
    active ??= createReport(ALPHA_VANTAGE_API_KEY, symbols)
      .then((data) => {
        cache = { data, expiresAt: Date.now() + 30 * 60 * 1000 };
        return data;
      })
      .finally(() => { active = undefined; });
    return res.status(200).json(await active);
  } catch (error) {
    return res.status(503).json({ error: error.message });
  }
}
