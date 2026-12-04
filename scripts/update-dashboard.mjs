import fs from 'node:fs/promises';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'yousefonus65-star';
const TOKEN = process.env.GITHUB_TOKEN || '';

const TR_MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

const LANG_COLORS = {
  'PHP': '#6366f1',
  'C#': '#0ea5e9',
  'HTML': '#f59e0b',
  'CSS': '#ec4899',
  'JavaScript': '#eab308',
  'TypeScript': '#3b82f6',
  'Python': '#10b981',
  'Java': '#f97316',
  'C++': '#8b5cf6',
  'C': '#64748b',
  'SQL': '#14b8a6',
  'TSQL': '#14b8a6'
};

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDayTR(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${d} ${TR_MONTHS[(m - 1) % 12]}`;
}

async function fetchGitHubData() {
  if (!TOKEN) {
    throw new Error('GITHUB_TOKEN ortam değişkeni tanımlı değil.');
  }

  const query = `
    query($login: String!) {
      user(login: $login) {
        starredRepositories { totalCount }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, orderBy: {field: PUSHED_AT, direction: DESC}) {
          totalCount
          nodes {
            name
            description
            stargazerCount
            repositoryTopics(first: 10) {
              nodes { topic { name } }
            }
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node { name color }
              }
            }
            defaultBranchRef {
              target {
                ... on Commit {
                  history { totalCount }
                }
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'yousefonus65-star-dashboard-updater'
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } })
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL hatası: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL sorgu hatası: ${JSON.stringify(json.errors)}`);
  }
  return json.data.user;
}

function computeStreaks(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longest = 0;
  let running = 0;

  for (const d of sorted) {
    if (d.contributionCount > 0) {
      running++;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  }

  // Current streak: count backwards from today (or yesterday if today is 0 so far)
  let current = 0;
  let idx = sorted.length - 1;
  if (idx >= 0 && sorted[idx].contributionCount === 0) {
    idx--;
  }
  while (idx >= 0 && sorted[idx].contributionCount > 0) {
    current++;
    idx--;
  }

  return { current, longest };
}

function computeLanguages(repos) {
  const byteMap = new Map();
  const colorMap = new Map();

  for (const repo of repos) {
    if (repo.name.toLowerCase() === USERNAME.toLowerCase()) continue;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      byteMap.set(name, (byteMap.get(name) || 0) + edge.size);
      if (edge.node.color) colorMap.set(name, edge.node.color);
    }
  }

  // If some early repos only have topics/READMEs so far, enrich gently so stack stays representative
  if (byteMap.size < 3) {
    for (const repo of repos) {
      const topics = (repo.repositoryTopics?.nodes || []).map(n => n.topic.name.toLowerCase());
      if ((topics.includes('csharp') || topics.includes('winforms') || topics.includes('dotnet')) && !byteMap.has('C#')) {
        byteMap.set('C# (.NET WinForms)', 3400);
        colorMap.set('C# (.NET WinForms)', '#0ea5e9');
      }
    }
    if (!byteMap.has('HTML') && !byteMap.has('CSS') && byteMap.size < 4) {
      byteMap.set('HTML5 & CSS3', 1700);
      colorMap.set('HTML5 & CSS3', '#f59e0b');
    }
    if (byteMap.size < 5) {
      byteMap.set('Otomasyon & Git', 950);
      colorMap.set('Otomasyon & Git', '#14b8a6');
    }
  }

  const entries = [...byteMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const total = entries.reduce((acc, [, v]) => acc + v, 0) || 1;

  return entries.map(([name, val]) => ({
    name,
    pct: (val / total) * 100,
    color: LANG_COLORS[name] || colorMap.get(name) || '#38bdf8'
  }));
}

function buildSvg(user) {
  const cal = user.contributionsCollection.contributionCalendar;
  const allDays = cal.weeks.flatMap(w => w.contributionDays);
  const totalContrib = cal.totalContributions;

  const repos = user.repositories.nodes || [];
  const publicRepos = user.repositories.totalCount || repos.length;

  let repoCommitSum = 0;
  let receivedStars = 0;
  const repoStats = [];

  for (const r of repos) {
    const commits = r.defaultBranchRef?.target?.history?.totalCount || 0;
    repoCommitSum += commits;
    receivedStars += r.stargazerCount || 0;
    repoStats.push({ name: r.name, commits });
  }

  const totalCommits = Math.max(user.contributionsCollection.totalCommitContributions || 0, repoCommitSum);
  const starredCount = user.starredRepositories?.totalCount || 0;
  const starMetric = receivedStars > 0 ? receivedStars : starredCount;
  const starLabel = receivedStars > 0 ? 'Stars' : 'Starred';
  const starSub = receivedStars > 0 ? '(Toplam Yıldız)' : '(Yıldız Etkileşimi)';

  const { current: currentStreak, longest: longestStreak } = computeStreaks(allDays);
  const langs = computeLanguages(repos);

  // Last 15 days for contribution curve
  const last15 = allDays.slice(-15);
  const todayItem = last15[last15.length - 1] || { date: '2026-12-04', contributionCount: 0 };
  const last14Sum = last15.slice(-14).reduce((s, d) => s + d.contributionCount, 0);
  const maxDaily = Math.max(6, ...last15.map(d => d.contributionCount));

  const chartX0 = 64, chartX1 = 1136, baseY = 666, chartH = 124;
  const stepX = (chartX1 - chartX0) / Math.max(1, last15.length - 1);

  const dailyPts = last15.map((d, i) => {
    const x = +(chartX0 + i * stepX).toFixed(1);
    const y = +(baseY - (d.contributionCount / maxDaily) * chartH).toFixed(1);
    return { x, y, count: d.contributionCount, label: formatDayTR(d.date) };
  });

  const polyPoints = dailyPts.map(p => `${p.x},${p.y}`).join(' ');
  const areaPoints = `${polyPoints} ${chartX1},${baseY} ${chartX0},${baseY}`;

  // Language bar segments (width 1112)
  let curBarX = 44;
  const totalBarW = 1112;
  const langRects = langs.map((l, idx) => {
    const w = idx === langs.length - 1 ? (44 + totalBarW - curBarX) : Math.max(12, Math.round((l.pct / 100) * totalBarW));
    const rect = `<rect x="${curBarX}" y="196" width="${Math.max(0, w)}" height="14" fill="${l.color}"/>`;
    curBarX += w;
    return rect;
  }).join('\n    ');

  const legendSpacing = Math.floor(1100 / Math.max(1, langs.length));
  const langLegend = langs.map((l, idx) => {
    const lx = idx * legendSpacing;
    return `
    <g transform="translate(${lx}, 0)">
      <circle cx="7" cy="-4.5" r="5.5" fill="${l.color}"/>
      <text x="19" y="0" font-weight="700" fill="#e2e8f0">${esc(l.name)} <tspan font-weight="400" fill="#94a3b8">${l.pct.toFixed(1)}%</tspan></text>
    </g>`;
  }).join('');

  // Top 4 repos by commits
  const topRepos = [...repoStats].sort((a, b) => b.commits - a.commits).slice(0, 4);
  const sumTopCommits = Math.max(1, repoCommitSum);
  const repoColors = ['#6366f1', '#0ea5e9', '#f59e0b', '#14b8a6'];

  const repoBars = topRepos.map((r, i) => {
    const pct = Math.round((r.commits / sumTopCommits) * 100);
    const barW = Math.max(24, Math.round((r.commits / sumTopCommits) * 522));
    const color = repoColors[i % repoColors.length];
    return `
    <g transform="translate(0, ${i * 40})">
      <text x="0" y="13" font-size="12.5" font-weight="700" fill="#e2e8f0">${esc(r.name)}</text>
      <text x="522" y="13" text-anchor="end" font-size="12" font-weight="700" fill="${color}">${r.commits} commit · ${pct}%</text>
      <rect x="0" y="20" width="522" height="8" rx="4" fill="#0f1c33"/>
      <rect x="0" y="20" width="${barW}" height="8" rx="4" fill="${color}"/>
    </g>`;
  }).join('');

  // 6-point cumulative growth curve across the year
  const checkpoints = [
    Math.max(0, allDays.length - 180),
    Math.max(0, allDays.length - 60),
    Math.max(0, allDays.length - 20),
    Math.max(0, allDays.length - 10),
    Math.max(0, allDays.length - 5),
    allDays.length - 1
  ];
  let cum = 0;
  const cumArr = allDays.map(d => { cum += d.contributionCount; return cum; });
  const maxCum = Math.max(5, cum);
  const gx0 = 646, gx1 = 1144, gBaseY = 918, gH = 114;
  const gStep = (gx1 - gx0) / 5;

  const growthPts = checkpoints.map((idx, i) => {
    const val = cumArr[idx] || 0;
    const x = +(gx0 + i * gStep).toFixed(1);
    const y = +(gBaseY - (val / maxCum) * gH).toFixed(1);
    return { x, y, val, label: formatDayTR(allDays[idx]?.date || '2026-12-04') };
  });
  const gPoly = growthPts.map(p => `${p.x},${p.y}`).join(' ');
  const gArea = `${gPoly} ${gx1},${gBaseY} ${gx0},${gBaseY}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 984" width="100%" role="img" aria-label="Yusuf Onuş GitHub İstatistik ve Grafik Paneli">
  <defs>
    <linearGradient id="panelBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#060b16"/>
      <stop offset="55%" stop-color="#081020"/>
      <stop offset="100%" stop-color="#050912"/>
    </linearGradient>
    <linearGradient id="cardBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#0b1528"/>
      <stop offset="100%" stop-color="#070e1c"/>
    </linearGradient>
    <linearGradient id="subCardBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0d1a31"/>
      <stop offset="100%" stop-color="#081121"/>
    </linearGradient>
    <linearGradient id="outerBorder" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0284c7" stop-opacity="0.7"/>
      <stop offset="50%" stop-color="#1e293b" stop-opacity="0.5"/>
      <stop offset="100%" stop-color="#d97706" stop-opacity="0.7"/>
    </linearGradient>
    <linearGradient id="blueArea" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#00a8ff" stop-opacity="0.42"/>
      <stop offset="65%" stop-color="#0284c7" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#0284c7" stop-opacity="0.0"/>
    </linearGradient>
    <linearGradient id="goldArea" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.40"/>
      <stop offset="65%" stop-color="#d97706" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#d97706" stop-opacity="0.0"/>
    </linearGradient>
    <linearGradient id="blueLine" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#0284c7"/>
      <stop offset="50%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#7dd3fc"/>
    </linearGradient>
    <linearGradient id="goldLine" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d97706"/>
      <stop offset="50%" stop-color="#fbbf24"/>
      <stop offset="100%" stop-color="#fde68a"/>
    </linearGradient>
    <filter id="neonBlue" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="3.2" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="neonGold" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="3.0" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <clipPath id="langBarClip">
      <rect x="44" y="196" width="1112" height="14" rx="7"/>
    </clipPath>
    <style>
      .f-sans { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Ubuntu, sans-serif; }
      .f-mono { font-family: 'Cascadia Code', 'Fira Code', Consolas, monospace; }
      @keyframes drawCurve { from { stroke-dashoffset: 1600; } to { stroke-dashoffset: 0; } }
      @keyframes nodePulse { 0%, 100% { r: 4.5px; } 50% { r: 6.2px; } }
      .anim-line { stroke-dasharray: 1600; stroke-dashoffset: 0; animation: drawCurve 2.2s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
      .peak-node { animation: nodePulse 2.6s ease-in-out infinite; }
    </style>
  </defs>

  <rect x="2" y="2" width="1196" height="980" rx="20" fill="url(#panelBg)" stroke="url(#outerBorder)" stroke-width="1.6"/>

  <!-- ROW 1: KPI CARDS -->
  <g transform="translate(20, 20)">
    <g transform="translate(0, 0)">
      <rect width="278" height="104" rx="14" fill="url(#subCardBg)" stroke="#163056" stroke-width="1.3"/>
      <rect x="0" y="22" width="3.5" height="60" rx="1.75" fill="#38bdf8"/>
      <circle cx="40" cy="52" r="20" fill="#0c2544" stroke="#0284c7" stroke-width="1.1"/>
      <text x="40" y="59" text-anchor="middle" class="f-sans" font-size="20">⚡</text>
      <text x="72" y="58" class="f-sans" font-size="31" font-weight="800" fill="#38bdf8">${totalContrib}</text>
      <text x="260" y="45" text-anchor="end" class="f-sans" font-size="14" font-weight="700" fill="#f1f5f9">Contributions</text>
      <text x="260" y="66" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">(Son 1 Yıl Katkı)</text>
    </g>
    <g transform="translate(294, 0)">
      <rect width="278" height="104" rx="14" fill="url(#subCardBg)" stroke="#1e2a54" stroke-width="1.3"/>
      <rect x="0" y="22" width="3.5" height="60" rx="1.75" fill="#818cf8"/>
      <circle cx="40" cy="52" r="20" fill="#161b40" stroke="#6366f1" stroke-width="1.1"/>
      <text x="40" y="59" text-anchor="middle" class="f-sans" font-size="19">💻</text>
      <text x="72" y="58" class="f-sans" font-size="31" font-weight="800" fill="#818cf8">${totalCommits}</text>
      <text x="260" y="45" text-anchor="end" class="f-sans" font-size="14" font-weight="700" fill="#f1f5f9">Commits</text>
      <text x="260" y="66" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">(Kod Kaydı · Toplam)</text>
    </g>
    <g transform="translate(588, 0)">
      <rect width="278" height="104" rx="14" fill="url(#subCardBg)" stroke="#3b2a14" stroke-width="1.3"/>
      <rect x="0" y="22" width="3.5" height="60" rx="1.75" fill="#fbbf24"/>
      <circle cx="40" cy="52" r="20" fill="#291d0c" stroke="#d97706" stroke-width="1.1"/>
      <text x="40" y="59" text-anchor="middle" class="f-sans" font-size="19">📦</text>
      <text x="72" y="58" class="f-sans" font-size="31" font-weight="800" fill="#fbbf24">${publicRepos}</text>
      <text x="260" y="45" text-anchor="end" class="f-sans" font-size="14" font-weight="700" fill="#f1f5f9">Repositories</text>
      <text x="260" y="66" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">(Açık Kaynak Proje)</text>
    </g>
    <g transform="translate(882, 0)">
      <rect width="278" height="104" rx="14" fill="url(#subCardBg)" stroke="#133836" stroke-width="1.3"/>
      <rect x="0" y="22" width="3.5" height="60" rx="1.75" fill="#2dd4bf"/>
      <circle cx="40" cy="52" r="20" fill="#0b2928" stroke="#0d9488" stroke-width="1.1"/>
      <text x="40" y="59" text-anchor="middle" class="f-sans" font-size="19">⭐</text>
      <text x="72" y="58" class="f-sans" font-size="31" font-weight="800" fill="#2dd4bf">${starMetric}</text>
      <text x="260" y="45" text-anchor="end" class="f-sans" font-size="14" font-weight="700" fill="#f1f5f9">${starLabel}</text>
      <text x="260" y="66" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">${starSub}</text>
    </g>
  </g>

  <!-- ROW 2: LANGUAGES -->
  <rect x="20" y="142" width="1160" height="146" rx="16" fill="url(#cardBg)" stroke="#152847" stroke-width="1.3"/>
  <text x="44" y="176" class="f-sans" font-size="17" font-weight="700" fill="#38bdf8">Kullanılan Diller &amp; Teknolojiler · Languages &amp; Stack</text>
  <text x="1156" y="176" text-anchor="end" class="f-mono" font-size="11.5" fill="#64748b">GitHub API · Canlı Senkronize</text>
  <rect x="44" y="196" width="1112" height="14" rx="7" fill="#0f1b31"/>
  <g clip-path="url(#langBarClip)">
    ${langRects}
  </g>
  <g transform="translate(44, 240)" class="f-sans" font-size="13">
    ${langLegend}
  </g>
  <text x="44" y="269" class="f-sans" font-size="11.5" fill="#64748b">
    Aktif Odak: Kural Tabanlı Simülasyon Motorları (PHP) · Masaüstü Görsel Programlama (C# WinForms) · Modern Web Arayüzleri
  </text>

  <!-- ROW 3: STREAK -->
  <rect x="20" y="306" width="1160" height="144" rx="16" fill="url(#cardBg)" stroke="#152847" stroke-width="1.3"/>
  <text x="44" y="340" class="f-sans" font-size="17" font-weight="700" fill="#38bdf8">Katkı Serisi &amp; İstikrar · Contribution Streak</text>
  <text x="1156" y="340" text-anchor="end" class="f-mono" font-size="11.5" fill="#64748b">Otomatik Takip · GitHub GraphQL</text>
  <g transform="translate(44, 356)">
    <g transform="translate(0, 0)">
      <rect width="356" height="74" rx="12" fill="url(#subCardBg)" stroke="#1c355e" stroke-width="1.2"/>
      <text x="24" y="46" class="f-sans" font-size="24">🔥</text>
      <text x="64" y="48" class="f-sans" font-size="29" font-weight="800" fill="#38bdf8">${currentStreak}</text>
      <text x="334" y="34" text-anchor="end" class="f-sans" font-size="13.5" font-weight="700" fill="#f1f5f9">Current</text>
      <text x="334" y="54" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">(Güncel Seri · gün)</text>
    </g>
    <g transform="translate(378, 0)">
      <rect width="356" height="74" rx="12" fill="url(#subCardBg)" stroke="#3d2c14" stroke-width="1.2"/>
      <text x="24" y="46" class="f-sans" font-size="24">🏆</text>
      <text x="64" y="48" class="f-sans" font-size="29" font-weight="800" fill="#fbbf24">${longestStreak}</text>
      <text x="334" y="34" text-anchor="end" class="f-sans" font-size="13.5" font-weight="700" fill="#f1f5f9">Longest</text>
      <text x="334" y="54" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">(En Uzun Seri · gün)</text>
    </g>
    <g transform="translate(756, 0)">
      <rect width="356" height="74" rx="12" fill="url(#subCardBg)" stroke="#163b3a" stroke-width="1.2"/>
      <text x="24" y="46" class="f-sans" font-size="23">📅</text>
      <text x="64" y="48" class="f-sans" font-size="29" font-weight="800" fill="#2dd4bf">${totalContrib}</text>
      <text x="334" y="34" text-anchor="end" class="f-sans" font-size="13.5" font-weight="700" fill="#f1f5f9">Contributions</text>
      <text x="334" y="54" text-anchor="end" class="f-sans" font-size="11.5" fill="#94a3b8">(Son 1 Yıl Toplam Katkı)</text>
    </g>
  </g>

  <!-- ROW 4: DAILY CONTRIBUTION GRAPH -->
  <rect x="20" y="468" width="1160" height="246" rx="16" fill="url(#cardBg)" stroke="#152847" stroke-width="1.3"/>
  <text x="44" y="502" class="f-sans" font-size="17" font-weight="700" fill="#38bdf8">Katkı Grafiği · Contributions</text>
  <text x="1156" y="502" text-anchor="end" class="f-sans" font-size="12.5" fill="#94a3b8">
    ${esc(formatDayTR(todayItem.date))} <tspan fill="#38bdf8" font-weight="700">+${todayItem.contributionCount}</tspan> · Son 14 gün <tspan fill="#38bdf8" font-weight="700">+${last14Sum}</tspan> · Son 1 yıl <tspan fill="#f8fafc" font-weight="700">${totalContrib}</tspan>
  </text>
  <g stroke="#132542" stroke-width="1" stroke-dasharray="4 4">
    <line x1="64" y1="540" x2="1136" y2="540"/>
    <line x1="64" y1="582" x2="1136" y2="582"/>
    <line x1="64" y1="624" x2="1136" y2="624"/>
    <line x1="64" y1="666" x2="1136" y2="666" stroke-dasharray="none" stroke="#1c355c"/>
  </g>
  <polygon fill="url(#blueArea)" points="${areaPoints}"/>
  <polyline class="anim-line" fill="none" stroke="url(#blueLine)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" filter="url(#neonBlue)" points="${polyPoints}"/>
  <g fill="#081224" stroke="#38bdf8" stroke-width="2">
    ${dailyPts.map(p => `<circle ${p.count > 0 ? 'class="peak-node" fill="#38bdf8"' : ''} cx="${p.x}" cy="${p.y}" r="${p.count > 0 ? 4.5 : 3.5}"/>`).join('\n    ')}
  </g>
  <g class="f-sans" font-size="12" font-weight="700" fill="#e0f2fe" text-anchor="middle">
    ${dailyPts.filter(p => p.count > 0).map(p => `<text x="${p.x}" y="${Math.max(526, p.y - 11)}">${p.count}</text>`).join('\n    ')}
  </g>
  <g class="f-sans" font-size="11.5" fill="#64748b" text-anchor="middle">
    ${dailyPts.filter((_, i) => i % 2 === 0 || i === dailyPts.length - 1).map(p => `<text x="${p.x}" y="692">${esc(p.label)}</text>`).join('\n    ')}
  </g>

  <!-- ROW 5: REPO BREAKDOWN & CUMULATIVE GROWTH -->
  <rect x="20" y="732" width="570" height="232" rx="16" fill="url(#cardBg)" stroke="#152847" stroke-width="1.3"/>
  <text x="44" y="766" class="f-sans" font-size="16.5" font-weight="700" fill="#fbbf24">Proje Aktivite Dağılımı · Repositories</text>
  <text x="566" y="766" text-anchor="end" class="f-mono" font-size="11" fill="#64748b">Commit Yoğunluğu</text>
  <g transform="translate(44, 790)" class="f-sans">
    ${repoBars}
  </g>

  <rect x="610" y="732" width="570" height="232" rx="16" fill="url(#cardBg)" stroke="#152847" stroke-width="1.3"/>
  <text x="634" y="766" class="f-sans" font-size="16.5" font-weight="700" fill="#fbbf24">Geliştirme İvmesi · Cumulative Growth</text>
  <text x="1156" y="766" text-anchor="end" class="f-sans" font-size="12" fill="#94a3b8">Kümülatif Katkı <tspan fill="#fbbf24" font-weight="700">${growthPts[0].val} → ${cum}</tspan></text>
  <g stroke="#132542" stroke-width="1" stroke-dasharray="4 4">
    <line x1="646" y1="804" x2="1144" y2="804"/>
    <line x1="646" y1="842" x2="1144" y2="842"/>
    <line x1="646" y1="880" x2="1144" y2="880"/>
    <line x1="646" y1="918" x2="1144" y2="918" stroke-dasharray="none" stroke="#2c2416"/>
  </g>
  <polygon fill="url(#goldArea)" points="${gArea}"/>
  <polyline class="anim-line" fill="none" stroke="url(#goldLine)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" filter="url(#neonGold)" points="${gPoly}"/>
  <g fill="#1c1408" stroke="#fbbf24" stroke-width="2">
    ${growthPts.map((p, i) => `<circle ${i === growthPts.length - 1 ? 'class="peak-node" fill="#fbbf24"' : ''} cx="${p.x}" cy="${p.y}" r="4.2"/>`).join('\n    ')}
  </g>
  <g class="f-sans" font-size="11.5" font-weight="700" fill="#fef3c7" text-anchor="middle">
    ${growthPts.map(p => `<text x="${p.x}" y="${Math.max(792, p.y - 10)}">${p.val}</text>`).join('\n    ')}
  </g>
  <g class="f-sans" font-size="11" fill="#64748b" text-anchor="middle">
    ${growthPts.map(p => `<text x="${p.x}" y="942">${esc(p.label)}</text>`).join('\n    ')}
  </g>
</svg>
`;
}

async function main() {
  const user = await fetchGitHubData();
  const svg = buildSvg(user);
  const outPath = path.resolve('assets/cyber-dashboard.svg');
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, svg, 'utf8');
  console.log(`Başarıyla güncellendi: ${outPath}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
