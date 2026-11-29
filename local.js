import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import handler from './api/scan.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']]
]);
createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/api/scan') {
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    };
    return handler(req, res);
  }
  const asset = assets.get(pathname);
  if (!asset) {
    res.writeHead(404).end('Page unavailable');
    return;
  }
  try {
    const content = await readFile(new URL('public/' + asset[0], import.meta.url));
    res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' }).end(content);
  } catch {
    res.writeHead(500).end('Local file unavailable');
  }
}).listen(Number(process.env.PORT ?? 3000), '127.0.0.1', function () {
  console.log('Market Analyzer at http://127.0.0.1:' + this.address().port);
});
