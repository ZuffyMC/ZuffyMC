// Only aggregate public activity. Never include private repository names or tokens in the graphic.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const day = 86400000;
const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const palette = ['#253259', '#235e85', '#168e9b', '#37c9b5', '#94ffcf'];
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('GitHub returned ' + response.status);
  return response;
}

async function queryCalendar(token) {
  const response = await request('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: `query {
      user(login: "ZuffyMC") {
        contributionsCollection {
          contributionCalendar {
            weeks { contributionDays { date contributionCount contributionLevel } }
          }
        }
      }
    }` })
  });
  const { data, errors } = await response.json();
  if (errors?.length) throw new Error('Calendar not available through GraphQL');
  return data.user.contributionsCollection.contributionCalendar.weeks.flatMap(week =>
    week.contributionDays.map(d => ({
      date: d.date, count: d.contributionCount, level: levels.indexOf(d.contributionLevel)
    })));
}

// Public profile fallback if the Actions token has limited GraphQL access.
export function parseCalendar(html) {
  const counts = new Map();
  for (const match of html.matchAll(/<tool-tip\b[^>]*\bfor="(contribution-day-component-[^"]+)"[^>]*>\s*(No|[\d,]+) contributions? on /gi)) {
    counts.set(match[1], match[2] === 'No' ? 0 : Number(match[2].replaceAll(',', '')));
  }
  const days = [];
  for (const [tag] of html.matchAll(/<td\b[^>]+data-date="[^"]+"[^>]*>/g)) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
    days.push({ date: attrs['data-date'], count: counts.get(attrs.id), level: Number(attrs['data-level']) });
  }
  return days;
}

export function validate(days, now = Date.now()) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date)).slice(-365);
  assert.equal(sorted.length, 365, 'Missing calendar data');
  const first = Date.parse(sorted[0].date);
  sorted.forEach(({date, count, level}, i) => {
    assert.equal(date, new Date(first + i * day).toISOString().slice(0, 10), 'Calendar gap or duplicate');
    assert(Number.isSafeInteger(count) && count >= 0 && Number.isInteger(level) && palette[level]);
    assert.equal(count === 0, level === 0);
  });
  assert(Math.abs(Date.parse(sorted.at(-1).date) - now) < 2 * day, 'Stale calendar');
  return sorted;
}

async function fetchDays() {
  if (process.env.GH_TOKEN) {
    try { return validate(await queryCalendar(process.env.GH_TOKEN)); }
    catch { console.error('Retrying with the public GitHub calendar.'); }
  }
  const response = await request('https://github.com/users/ZuffyMC/contributions', {
    headers: { 'Accept-Language': 'en-US' }
  });
  return validate(parseCalendar(await response.text()));
}

export function render(days) {
  const total = days.reduce((sum, d) => sum + d.count, 0);
  const active = days.filter(d => d.count > 0).length;
  const offset = new Date(days[0].date).getUTCDay();
  const cells = [];
  let previousLabel = -100;
  days.forEach(({date, count, level}, i) => {
    const x = 55 + Math.floor((offset + i) / 7) * 15;
    const y = 86 + ((offset + i) % 7) * 15;
    if (date.endsWith('-01') && x - previousLabel >= 46 && x < 832) {
      previousLabel = x;
      cells.push(`<text x="${x}" y="74">${months[Number(date.slice(5, 7)) - 1]}</text>`);
    }
    cells.push(`<rect x="${x}" y="${y}" width="12" height="12" rx="2" fill="${palette[level]}"><title>${date} · ${count}</title></rect>`);
  });
  const last = days.at(-1).date;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="238" viewBox="0 0 900 238" role="img" aria-labelledby="title">
<title id="title">ZuffyMC · ${total} contributions on ${active} active days in the 365 days through ${last}</title>
<defs>
  <linearGradient id="sky" x2="1" y2="1"><stop stop-color="#0d1936"/><stop offset="1" stop-color="#251b4a"/></linearGradient>
  <path id="star" d="M-6 0H6M0-6V6" stroke="#a0ffed" stroke-width="2"/>
</defs>
<style>
  text{font-family:Consolas,monospace;font-size:16px;fill:#c5d2f4}
  .stat{font-family:Arial,sans-serif;font-weight:700;font-size:25px;fill:#85ffe1}
  .spark{animation:twinkle 3s ease-in-out infinite alternate}
  @keyframes twinkle{from{opacity:.3}to{opacity:1}}
  @media (prefers-reduced-motion:reduce){.spark{animation:none}}
</style>
<rect width="900" height="238" rx="10" fill="url(#sky)"/>
<g class="spark"><use href="#star" x="29" y="32"/><use href="#star" x="870" y="185"/><use href="#star" x="555" y="29"/></g>
<text class="stat" x="55" y="40">${total} contributions</text>
<text class="stat" x="335" y="40">${active} active days</text>
<text x="845" y="39" text-anchor="end">Last 365 days</text>
<text x="24" y="113">M</text><text x="24" y="143">W</text><text x="24" y="173">F</text>
${cells.join('\n')}
<text x="55" y="219">Through ${last}</text>
<text x="669" y="219">Less</text>
${palette.map((c,i) => `<rect x="${718 + i*16}" y="207" width="12" height="12" rx="2" fill="${c}"/>`).join('')}
<text x="807" y="219">More</text>
</svg>\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const days = process.argv[2]
    ? validate(parseCalendar(await readFile(process.argv[2], 'utf8')))
    : await fetchDays();
  process.stdout.write(render(days));
}
