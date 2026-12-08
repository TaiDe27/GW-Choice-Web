// backend/scripts/build-lives.js
// 把 lives/lives.json 里的示例人生生成静态页面（供搜索引擎收录），并更新 sitemap.xml 和 robots.txt。
// 用法：node scripts/build-lives.js（在 backend 目录运行）；新增人生后重新运行即可
const fs = require('fs');
const path = require('path');
const { escapeHtml, renderMarkdown } = require('../../markdown');

const ROOT = path.join(__dirname, '../..');
const SITE = 'https://gw.starseateam.com';
const LIVES_DIR = path.join(ROOT, 'lives');
const lives = JSON.parse(fs.readFileSync(path.join(LIVES_DIR, 'lives.json'), 'utf8'));
const today = new Date().toISOString().slice(0, 10);
// 示例页面不加载 app.js，统计代码直接写进页面；ID 和首页一样取自 config.js
const GA_ID = (fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8').match(/GA_MEASUREMENT_ID:\s*'([^']*)'/) || [])[1] || '';
const analytics = GA_ID
  ? `
  <script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${GA_ID}');</script>`
  : '';

const plain = line => line.replace(/^#+\s*|\*\*|__|`/g, '').trim();
const lines = text => text.split('\n').map(plain).filter(Boolean);

function nodeTitle(text) {
  const all = lines(text);
  const at = Math.max(0, all.findIndex(l => l.includes('∞')));
  return all[at + 1] || 'A life in another universe';
}

function universeOf(text) {
  const m = text.match(/Universe\s+([^\s·|]+)/);
  return m ? m[1] : '';
}

// 选项标题："A · Open the seed" 这类行
function optionTitle(text, key) {
  const re = new RegExp('^\\W*' + key + '\\s*[·.:：\\-–—]\\s*(.+)$');
  const line = lines(text).find(l => re.test(l));
  return line ? line.match(re)[1].replace(/\*+/g, '').trim() : '';
}

// 页面描述和列表摘要：取 Narrative / Story 小节开头的几段正文，凑到 max 个字符
function excerpt(text, max) {
  const raw = text.split('\n').map(l => l.trim());
  const at = raw.findIndex(l => /^(narrative|story|plot)\b/i.test(plain(l).replace(/[:：]\s*$/, '')));
  const body = [];
  for (const line of raw.slice(at + 1)) {
    if (/^#|^\|/.test(line)) break;
    const t = plain(line);
    if (t && !/^[-*]\s/.test(t)) body.push(t);
    if (body.join(' ').length >= max) break;
  }
  const joined = (at >= 0 && body.length ? body : lines(text).filter(l => l.length > 80)).join(' ');
  if (joined.length <= max) return joined;
  const cut = joined.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,.;:]$/, '') + '…';
}

// 最长 60 个字符，超长时在单词边界截断
function slugify(title) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug.length <= 60 ? slug : slug.slice(0, 60).replace(/-[^-]*$/, '');
}

// 每段人生选一个和其他页面不重复的标题：优先第 2、第 3 个节点（开局标题容易雷同）
const used = new Set();
const pages = lives.map((life, i) => {
  const titles = [1, 2, 0].map(n => life.nodes[n] && nodeTitle(life.nodes[n].text)).filter(Boolean);
  let title = titles.find(t => !used.has(slugify(t))) || titles[0] + ' ' + (i + 1);
  let slug = slugify(title);
  while (used.has(slug)) slug += '-' + (i + 1);
  used.add(slug);
  const first = life.nodes[0].text;
  return { life, title, slug, universe: universeOf(first), description: excerpt(first, 155), summary: excerpt(first, 240) };
});

function head({ title, description, url, type }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${url}" />
  <meta property="og:type" content="${type}" />
  <meta property="og:site_name" content="GW: Choice" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${url}" />
  <meta property="og:image" content="${SITE}/og-image.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" href="../favicon.ico" sizes="any">
  <link rel="apple-touch-icon" href="../apple-touch-icon.png">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;1,400&display=swap" />
  <link rel="stylesheet" href="../style.css" />
  <link rel="stylesheet" href="lives.css" />${analytics}`;
}

const cta = `
    <aside class="sample-cta cosmos">
      <p class="sample-cta-title">This life belonged to someone else.</p>
      <p>Somewhere among countless parallel universes, a version of you is about to open its eyes. No account needed to begin.</p>
      <a class="continue-btn sample-cta-btn" href="../">Begin your own life</a>
    </aside>`;

function lifePage(page, index) {
  const url = `${SITE}/lives/${page.slug}.html`;
  const pageTitle = `${page.title} — A Life in Universe ${page.universe || 'Unknown'} | GW: Choice`;
  const nodes = page.life.nodes
    .map((node, n) => {
      const chose = node.choice
        ? `<p class="sample-choice">You chose <strong>${node.choice}</strong>${optionTitle(node.text, node.choice) ? ' · ' + escapeHtml(optionTitle(node.text, node.choice)) : ''}</p>`
        : '';
      return `      <article class="node-text sample-node" id="node-${n + 1}">${renderMarkdown(node.text)}</article>\n      ${chose}`;
    })
    .join('\n');
  // 每页推荐 5 个别的人生，按位置轮换，让每个页面都有内链
  const others = pages.filter(p => p !== page);
  const start = others.length ? index % others.length : 0;
  const more = others
    .slice(start)
    .concat(others.slice(0, start))
    .slice(0, 5)
    .map(p => `<li><a href="${p.slug}.html">${escapeHtml(p.title)}</a></li>`)
    .join('');
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    name: page.title,
    headline: page.title,
    description: page.description,
    url,
    inLanguage: 'en',
    genre: ['Interactive fiction', 'Science fiction', 'Fantasy'],
    datePublished: (page.life.createdAt || today).slice(0, 10),
    publisher: { '@type': 'Organization', name: 'GW: Choice', url: SITE + '/' },
    isPartOf: { '@type': 'WebApplication', name: 'GW: Choice', url: SITE + '/' }
  };
  return `${head({ title: pageTitle, description: page.description, url, type: 'article' })}
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body class="sample-body">
  <main class="sample">
    <nav class="sample-nav"><a href="../">∞ GW: Choice</a><a href="./">All sample lives</a></nav>
    <header class="sample-header">
      <p class="sample-kicker">A sample life · Universe ${escapeHtml(page.universe || 'unknown')}</p>
      <h1>${escapeHtml(page.title)}</h1>
      <p class="sample-intro">One of countless lives in GW: Choice, an AI life simulator. Every chapter below was written by AI from the choices made in this life. Yours will be different.</p>
    </header>
${nodes}
${cta}
    <section class="sample-more">
      <h2>More lives from the multiverse</h2>
      <ul>${more}</ul>
    </section>
    <footer class="sample-footer"><a href="../terms.html">Terms</a> · <a href="../privacy.html">Privacy</a></footer>
  </main>
</body>
</html>
`;
}

function indexPage() {
  const url = `${SITE}/lives/`;
  const items = pages
    .map(p => `      <li class="sample-item"><a href="${p.slug}.html"><span class="sample-item-title">${escapeHtml(p.title)}</span><span class="sample-item-meta">Universe ${escapeHtml(p.universe || 'unknown')}</span><span class="sample-item-text">${escapeHtml(p.summary)}</span></a></li>`)
    .join('\n');
  return `${head({
    title: 'Sample Lives from the Multiverse — AI Life Simulator Stories | GW: Choice',
    description: 'Read lives lived in GW: Choice, an AI life simulator: children born beneath dead stars, sentient oceans, cities that sell tomorrow. Then begin your own.',
    url,
    type: 'website'
  })}
</head>
<body class="sample-body">
  <main class="sample">
    <nav class="sample-nav"><a href="../">∞ GW: Choice</a></nav>
    <header class="sample-header">
      <p class="sample-kicker">Sample lives</p>
      <h1>Lives from the multiverse</h1>
      <p class="sample-intro">Each of these lives began the same way yours would: born at seven, somewhere among countless parallel universes, with two choices at every step. Every word was written by AI from the choices that were made.</p>
    </header>
    <ul class="sample-list">
${items}
    </ul>
${cta}
    <footer class="sample-footer"><a href="../terms.html">Terms</a> · <a href="../privacy.html">Privacy</a></footer>
  </main>
</body>
</html>
`;
}

// 只删除本脚本生成过的页面，lives.json 和 lives.css 保留
for (const file of fs.readdirSync(LIVES_DIR)) {
  if (file.endsWith('.html')) fs.unlinkSync(path.join(LIVES_DIR, file));
}
pages.forEach((page, i) => fs.writeFileSync(path.join(LIVES_DIR, page.slug + '.html'), lifePage(page, i)));
fs.writeFileSync(path.join(LIVES_DIR, 'index.html'), indexPage());

const urls = [`${SITE}/`, `${SITE}/lives/`]
  .concat(pages.map(p => `${SITE}/lives/${p.slug}.html`))
  .concat([`${SITE}/terms.html`, `${SITE}/privacy.html`]);
fs.writeFileSync(
  path.join(ROOT, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => `  <url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join('\n') +
    '\n</urlset>\n'
);
fs.writeFileSync(path.join(ROOT, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /backend/\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(pages.map(p => p.slug).join('\n'));
console.log(pages.length + ' pages, sitemap with ' + urls.length + ' URLs');
