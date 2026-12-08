// share-card.js
// 把一个节点画成 1080×1350 的分享图片：星空背景、∞、宇宙编号、标题、地点、剧情片段、网站
const SHARE_W = 1080;
const SHARE_H = 1350;
const SHARE_FONT = '"Cormorant Garamond", Georgia, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", serif';

function cleanLine(line) {
  return line.replace(/^#+\s*|^>\s*|\*\*|__|`/g, '').trim();
}

// 从节点原文里取出：第一行（宇宙编号 · 节点）、标题、地点、最长的一段剧情
function nodeSummary(text) {
  const lines = (typeof cleanNodeText === 'function' ? cleanNodeText(text) : text).split('\n').map(cleanLine).filter(Boolean);
  const headerAt = Math.max(0, lines.findIndex(l => l.includes('∞')));
  const header = lines[headerAt] || 'GW: Choice';
  const title = (lines[headerAt + 1] || '').replace(/^(本节点的剧情标题|title)[:：]\s*/i, '');
  const placeLine = lines.find(l => /^(地点|location|place)\s*[:：]/i.test(l));
  const tableAt = lines.findIndex(l => l.startsWith('|'));
  const pool = lines.slice(headerAt + 2, tableAt > 0 ? tableAt : lines.length);
  const story = pool
    .map(l => l.replace(/^(剧情正文|story( text)?)\s*[:：]\s*/i, ''))
    .reduce((a, b) => (b.length > a.length ? b : a), '');
  return { header, title, place: placeLine ? placeLine.replace(/^[^:：]+[:：]\s*/, '') : '', story };
}

// 按宽度换行：英文按单词，中文按字；超过 maxLines 时截断，最后一行加省略号
function wrapText(ctx, text, width, maxLines) {
  const tokens = text.match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+\s*|\s+/g) || [];
  const lines = [];
  let line = '';
  for (const token of tokens) {
    if (line && ctx.measureText(line + token).width > width) {
      lines.push(line.trim());
      line = token.trimStart();
      if (lines.length === maxLines) break; // 后面还有内容
    } else {
      line += token;
    }
  }
  if (lines.length < maxLines) {
    if (line.trim()) lines.push(line.trim());
    return lines;
  }
  let last = lines[maxLines - 1];
  while (last && ctx.measureText(last + '…').width > width) last = last.slice(0, -1);
  // 英文不把单词切断：退到最后一个空格
  if (/[a-z]$/i.test(last) && last.includes(' ')) last = last.slice(0, last.lastIndexOf(' '));
  lines[maxLines - 1] = last.replace(/[\s,.;:，。；：、]+$/, '') + '…';
  return lines;
}

// 二维码：白底圆角方块，右下角；需要先加载 qrcode.js（qrcode-generator，MIT）
const QR_SIZE = 240;

function drawQr(ctx, url, x, y) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const pad = 18;
  const cell = (QR_SIZE - pad * 2) / count;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, QR_SIZE, QR_SIZE, 18);
  else ctx.rect(x, y, QR_SIZE, QR_SIZE);
  ctx.fill();
  ctx.fillStyle = '#0b0b24';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(x + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
}

// 画好的 canvas；页面上的分享按钮和示例人生页面的配图（backend/scripts/build-lives.js）共用。
// qrUrl：底部右侧二维码的地址（已登录用户是自己的邀请链接）；不传时底部只有文字
async function drawShareCanvas(text, qrUrl) {
  const withQr = !!qrUrl && typeof qrcode === 'function';
  await document.fonts.load('48px "Cormorant Garamond"').catch(() => {});
  const { header, title, place, story } = nodeSummary(text);
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, SHARE_W, SHARE_H);
  bg.addColorStop(0, '#070716');
  bg.addColorStop(0.6, '#14123a');
  bg.addColorStop(1, '#241a46');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = 'rgba(233, 237, 247, ' + (0.15 + Math.random() * 0.6) + ')';
    ctx.beginPath();
    ctx.arc(Math.random() * SHARE_W, Math.random() * SHARE_H, Math.random() * 1.8 + 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  const x = 96;
  const width = SHARE_W - x * 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#d9c58f';
  ctx.font = '150px ' + SHARE_FONT;
  ctx.fillText('∞', SHARE_W / 2, 230);

  ctx.font = '500 34px ' + SHARE_FONT;
  ctx.fillStyle = 'rgba(233, 237, 247, 0.75)';
  wrapText(ctx, header.replace(/^∞\s*/, ''), width, 1).forEach((l, i) => ctx.fillText(l, SHARE_W / 2, 310 + i * 44));

  ctx.fillStyle = '#e9edf7';
  ctx.font = '500 62px ' + SHARE_FONT;
  let y = 410;
  wrapText(ctx, title, width, 2).forEach(l => {
    ctx.fillText(l, SHARE_W / 2, y);
    y += 74;
  });
  if (place) {
    ctx.font = 'italic 32px ' + SHARE_FONT;
    ctx.fillStyle = 'rgba(217, 197, 143, 0.9)';
    wrapText(ctx, place, width, 2).forEach(l => {
      ctx.fillText(l, SHARE_W / 2, y + 6);
      y += 42;
    });
  }

  ctx.textAlign = 'left';
  ctx.font = '38px ' + SHARE_FONT;
  ctx.fillStyle = 'rgba(233, 237, 247, 0.92)';
  y += 50;
  const maxLines = Math.max(3, Math.floor((SHARE_H - (withQr ? 380 : 260) - y) / 54));
  wrapText(ctx, story, width, maxLines).forEach(l => {
    ctx.fillText(l, x, y);
    y += 54;
  });

  // 底部：文字在左，二维码在右
  if (withQr) {
    const qrX = SHARE_W - x - QR_SIZE;
    const qrY = SHARE_H - 80 - QR_SIZE;
    drawQr(ctx, qrUrl, qrX, qrY);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(217, 197, 143, 0.5)';
    ctx.fillRect(x, qrY + 20, 120, 2);
    ctx.fillStyle = '#e9edf7';
    ctx.font = '500 52px ' + SHARE_FONT;
    ctx.fillText('GW: Choice', x, qrY + 92);
    ctx.font = 'italic 34px ' + SHARE_FONT;
    ctx.fillStyle = 'rgba(217, 197, 143, 0.95)';
    ctx.fillText('Scan to begin your own life', x, qrY + 148);
    ctx.font = '30px ' + SHARE_FONT;
    ctx.fillStyle = 'rgba(233, 237, 247, 0.7)';
    ctx.fillText('gw.starseateam.com', x, qrY + 196);
    return canvas;
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(217, 197, 143, 0.5)';
  ctx.fillRect(SHARE_W / 2 - 60, SHARE_H - 190, 120, 2);
  ctx.fillStyle = '#e9edf7';
  ctx.font = '500 44px ' + SHARE_FONT;
  ctx.fillText('GW: Choice', SHARE_W / 2, SHARE_H - 120);
  ctx.font = '30px ' + SHARE_FONT;
  ctx.fillStyle = 'rgba(233, 237, 247, 0.7)';
  ctx.fillText('What life would you live?  ·  gw.starseateam.com', SHARE_W / 2, SHARE_H - 72);

  return canvas;
}

async function drawShareImage(life, qrUrl) {
  const canvas = await drawShareCanvas(life.text, qrUrl);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
