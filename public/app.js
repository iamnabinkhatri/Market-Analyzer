const byId = (id) => document.getElementById(id);
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const formatTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York'
});
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const percent = (value) => (value * 100).toFixed(1) + '%';
const scoreText = (value) => (value > 0 ? '+' : '') + value.toFixed(1);
const chart = byId('chart');
let selected;

function drawChart() {
  if (!selected) return;
  const { width, height } = chart.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  const scale = window.devicePixelRatio || 1;
  chart.width = Math.round(width * scale);
  chart.height = Math.round(height * scale);
  const context = chart.getContext('2d');
  context.scale(scale, scale);
  const prices = selected.prices;
  const values = prices.map((price) => price.adjusted);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = Math.max((max - min) * .08, max * .001);
  const bottom = height - 29;
  const left = 56;
  const right = width - 12;
  const top = 12;
  const low = min - padding;
  const high = max + padding;
  const x = (index) => left + index / (values.length - 1) * (right - left);
  const y = (value) => bottom - (bottom - top) * (value - low) / (high - low);
  context.font = '11px monospace';
  context.strokeStyle = '#29384d';
  context.fillStyle = '#a0adc1';
  for (let step = 0; step <= 3; step++) {
    const value = low + (high - low) * step / 3;
    const level = y(value);
    context.beginPath();
    context.moveTo(left, level);
    context.lineTo(right, level);
    context.stroke();
    context.fillText('$' + value.toFixed(value >= 1000 ? 0 : 1), 6, level + 4);
  }
  context.fillText(prices[0].date, left, height - 9);
  context.textAlign = 'right';
  context.fillText(prices.at(-1).date, right, height - 9);
  const gradient = context.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, '#5de2ba55');
  gradient.addColorStop(1, '#5de2ba02');
  const line = new Path2D();
  line.moveTo(x(0), y(values[0]));
  values.slice(1).forEach((value, index) => line.lineTo(x(index + 1), y(value)));
  const area = new Path2D(line);
  area.lineTo(right, bottom);
  area.lineTo(left, bottom);
  area.closePath();
  context.fillStyle = gradient;
  context.fill(area);
  context.strokeStyle = '#5de2ba';
  context.lineWidth = 2;
  context.stroke(line);
  chart.setAttribute('aria-label', selected.symbol + ' adjusted close from ' + dollars.format(values[0]) +
    ' on ' + prices[0].date + ' to ' + dollars.format(values.at(-1)) + ' on ' + prices.at(-1).date +
    '. Range ' + dollars.format(min) + ' to ' + dollars.format(max) + '.');
}
new ResizeObserver(drawChart).observe(byId('chart-shell'));

function showStock(stock) {
  selected = stock;
  document.querySelectorAll('[data-symbol]').forEach((button) =>
    button.setAttribute('aria-pressed', String(button.dataset.symbol === stock?.symbol)));
  byId('detail-symbol').textContent = stock ? stock.symbol + ' · PRICE & EVIDENCE' : 'PRICE & EVIDENCE';
  byId('detail-bias').textContent = stock?.bias.toUpperCase() ?? '61 SESSIONS';
  chart.hidden = !stock;
  byId('chart-empty').hidden = Boolean(stock);
  byId('evidence').hidden = !stock;
  byId('metrics').replaceChildren();
  byId('news').replaceChildren();
  if (!stock) return;
  const metrics = [
    ['Latest close', dollars.format(stock.close)],
    ['5-session return', percent(stock.change)],
    ['20-session excess vs. SPY', percent(stock.relative)],
    ['Annualized volatility', percent(stock.volatility)],
    ['Quarterly revenue YoY', percent(stock.growth)],
    ['Profit margin', percent(stock.margin)],
    ['Latest fiscal quarter', stock.quarter],
    ['Sector', stock.sector || 'Unavailable'],
    ['News sentiment', scoreText(stock.news.sentiment)]
  ];
  for (const [label, value] of metrics) {
    const card = element('div');
    card.append(element('dt', label), element('dd', value));
    byId('metrics').append(card);
  }
  byId('news-caption').textContent = stock.news.count + ' qualifying articles from the past seven days. Showing up to six.';
  for (const item of stock.news.articles) {
    const row = element('li');
    const link = element('a', item.title);
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    row.append(link, element('span', item.publisher + ' · ' + formatTime.format(new Date(item.published)) + ' ET'));
    byId('news').append(row);
  }
  drawChart();
}

function stockButton(stock, position) {
  const row = element('button', undefined, position === undefined ? 'candidate' : 'rank');
  row.type = 'button';
  row.dataset.symbol = stock.symbol;
  row.setAttribute('aria-pressed', 'false');
  const company = element('span', undefined, 'company');
  company.append(element('strong', stock.symbol, 'ticker'), element('span', stock.name + ' · ' + stock.bias, 'company-name'));
  if (position !== undefined) row.append(element('span', String(position).padStart(2, '0'), 'position'));
  row.append(company, element('span', scoreText(stock.score), 'score ' + stock.bias.toLowerCase()));
  row.addEventListener('click', () => showStock(stock));
  return row;
}

function render(report = {}) {
  const ranked = report.ranked ?? [];
  const top = ranked.slice(0, 5);
  const discovery = ranked.slice(5).find((stock) => stock.bias === 'Bullish');
  byId('as-of').textContent = report.scannedAt ? formatTime.format(new Date(report.scannedAt)) : '—';
  byId('price-date').textContent = report.priceDate ?? '—';
  byId('coverage').textContent = report.symbols ? ranked.length + ' / ' + report.symbols.length + ' eligible' : '—';
  const ranks = byId('ranks');
  ranks.replaceChildren();
  for (let index = 0; index < 5; index++) {
    if (top[index]) {
      ranks.append(stockButton(top[index], index + 1));
      continue;
    }
    const row = element('div', undefined, 'rank empty');
    row.append(element('span', String(index + 1).padStart(2, '0'), 'position'),
      element('span', report.scannedAt ? 'Insufficient evidence' : 'Awaiting report'), element('span', '—', 'score neutral'));
    ranks.append(row);
  }
  byId('discovery').replaceChildren(discovery ? stockButton(discovery) :
    element('p', report.scannedAt ? 'No eligible additional bullish candidate.' : 'Awaiting report.', 'empty'));
  byId('exceptions').hidden = !report.skipped?.length;
  byId('skipped').replaceChildren(...(report.skipped ?? []).map(({ symbol, reason }) => element('li', symbol + ' — ' + reason)));
  showStock(ranked.find((stock) => stock.symbol === selected?.symbol) ?? top[0]);
}

const form = byId('access');
const password = byId('password');
const refreshButton = byId('refresh');
const status = byId('status');

async function loadReport(event) {
  event.preventDefault();
  refreshButton.disabled = true;
  status.classList.remove('problem');
  status.textContent = 'Loading report…';
  try {
    const bytes = new TextEncoder().encode('owner:' + password.value);
    const authorization = 'Basic ' + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
    const response = await fetch('/api/scan', { headers: { Authorization: authorization }, cache: 'no-store' });
    const report = await response.json();
    if (!response.ok) throw new Error(report.error || 'The report could not be loaded.');
    render(report);
    password.value = '';
    status.classList.toggle('problem', Boolean(report.error));
    status.textContent = report.error ?? (report.scannedAt ?
      (report.ranked.length < 5 ? 'Fewer than five symbols met the evidence requirements.' : 'Latest report loaded.') :
      'Waiting for the first scheduled report.');
  } catch (error) {
    render();
    status.classList.add('problem');
    status.textContent = error.message;
  } finally {
    refreshButton.disabled = false;
  }
}

form.addEventListener('submit', loadReport);
render();
