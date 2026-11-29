# Market Analyzer

A U.S. equity dashboard with twice-daily reports. It screens 6–8 configured stocks, lists up to five eligible candidates, and surfaces the highest-ranked additional bullish candidate when one qualifies. The discovery candidate comes from the configured universe. It need not be a new listing or IPO.

## Deploy on Vercel

1. Import this repository into Vercel with **Other** as the framework preset. The checked-in configuration serves the dashboard from `public` and runs the scan API as a Node.js function.
2. Add these Production environment variables from [.env.example](.env.example):

   | Variables | Purpose |
   | --- | --- |
   | `ALPHA_VANTAGE_API_KEY` | Alpha Vantage key with access to adjusted daily closes, Company Overview, and News Sentiment. Use a plan with at least 50 requests per day for the default eight-stock universe. |
   | `APP_PASSWORD` | A strong, unique password for reading the dashboard report. |
   | `CRON_SECRET` | A separate random secret. Vercel supplies it to scheduled requests. |
   | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis credentials for storing the latest report and coordinating scheduled requests. |
   | `MARKET_SYMBOLS` | Optional comma-separated list of 6–8 U.S. common-stock tickers. SPY is benchmarked separately. |

3. Deploy to **Production**. The schedule runs daily at **12:00 UTC** and **00:00 UTC**, corresponding to **7 a.m. and 7 p.m. EST** or **8 a.m. and 8 p.m. EDT** in New York. On Hobby, Vercel can invoke each job any time within its scheduled hour. The dashboard shows the latest stored report after the first run. The Vercel project’s Cron Jobs view has invocation logs, including provider and storage errors.
4. Open the deployment URL and enter `APP_PASSWORD` to load reports. The dashboard shell is publicly reachable. Reading reports requires the dashboard password, and running scheduled scans requires the separate cron secret.

Each scheduled scan requests one SPY price series and three datasets per stock. Alpha Vantage offers news aggregated from multiple outlets. Coverage is limited to its feed and the configured stocks. Prices use the latest available completed daily session, so morning and weekend reports can share a price date. News is pulled at every scan.

- [Vercel Cron Jobs](https://vercel.com/docs/schedules/cron-jobs)
- [Alpha Vantage endpoint documentation](https://www.alphavantage.co/documentation/)
- [Upstash Redis REST API](https://upstash.com/docs/redis/features/restapi)

## Local development

With Node.js 22, run `npm run dev` and open `http://127.0.0.1:3000`. For a local on-demand scan, copy `.env.example` to `.env`, set `ALPHA_VANTAGE_API_KEY` and `APP_PASSWORD`, and leave the Redis settings blank. Without credentials, the interface displays empty ranking slots. Run `npm test` for the simulated provider and cron integration test.

## Data and ranking

The screen targets direction over five trading sessions. The score is deterministic and the model has not been backtested. Let `clip(x)` limit a value to the range −1 to +1. Returns, growth, margin, and volatility in this formula are decimal fractions.

| Signal | Contribution |
| --- | --- |
| Price | 25 × clip(20-session excess return over SPY ÷ 0.12) + 20 × clip(5-session return ÷ 0.06) |
| News | 25 × clip(weighted ticker sentiment ÷ 0.35) |
| Financials | 15 × clip(quarterly YoY revenue growth ÷ 0.25) + 15 × clip(profit margin ÷ 0.25) |
| Risk | −10 × min(1, annualized sample volatility of the last 20 daily returns ÷ 0.60) |

News weight is ticker relevance multiplied by exponential time decay with a three-day half-life. Articles must be at most seven days old, have ticker relevance of at least 0.35, and provide a publisher link. The price screen requires 61 adjusted closes, a last price date within five calendar days, and an exact match to the last 21 SPY price dates. Company financials require a fiscal quarter within 180 days. Missing information leaves ranking slots empty when fewer than five qualify. Scores of +15 or higher are bullish, scores of −15 or lower are bearish, and scores in between are neutral.
# Market-Analyzer
