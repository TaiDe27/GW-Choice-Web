// markdown.js
// 节点原文的 Markdown 渲染，浏览器（app.js）和生成示例人生页面的脚本（backend/scripts/build-lives.js）共用
function escapeHtml(text) {
  return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function renderInline(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}

const TABLE_ROW = /^\|.*\|$/;
const TABLE_DIVIDER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
const LIST_ITEM = /^([-*+]|\d+[.)])\s+(.*)$/;

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

// 模型原文按 Markdown 渲染：标题、表格、列表、分隔线、引用、粗体/斜体；先转义再加标签，模型输出里的 HTML 不会生效
function renderMarkdown(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let para = [];
  const flush = () => {
    if (para.length) html.push('<p>' + para.map(renderInline).join('<br>') + '</p>');
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    let m;
    if (!line) {
      flush();
    } else if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1].trim())) {
      flush();
      const head = tableCells(line);
      const rows = [];
      i++;
      while (i + 1 < lines.length && TABLE_ROW.test(lines[i + 1].trim())) rows.push(tableCells(lines[++i]));
      html.push(
        '<table><thead><tr>' +
          head.map(c => '<th>' + renderInline(c) + '</th>').join('') +
          '</tr></thead><tbody>' +
          rows.map(r => '<tr>' + r.map(c => '<td>' + renderInline(c) + '</td>').join('') + '</tr>').join('') +
          '</tbody></table>'
      );
    } else if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      html.push(`<h${m[1].length}>${renderInline(m[2])}</h${m[1].length}>`);
    } else if (/^(-{3,}|\*{3,}|_{3,}|—{2,})$/.test(line)) {
      flush();
      html.push('<hr>');
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      flush();
      html.push('<blockquote>' + renderInline(m[1]) + '</blockquote>');
    } else if (LIST_ITEM.test(line)) {
      flush();
      const tag = /^\d/.test(line) ? 'ol' : 'ul';
      const items = [line.match(LIST_ITEM)[2]];
      while (i + 1 < lines.length && LIST_ITEM.test(lines[i + 1].trim())) items.push(lines[++i].trim().match(LIST_ITEM)[2]);
      html.push(`<${tag}>` + items.map(it => '<li>' + renderInline(it) + '</li>').join('') + `</${tag}>`);
    } else {
      para.push(line);
    }
  }
  flush();
  return html.join('');
}

// 显示前清理节点原文：去掉单独一行的 "Story" / "Narrative" 之类的小标题（正文保留），
// 模型自己加的 "Simulation note" / "Continuity note" 之类的说明（可能有好几段，到页脚、选项、分隔线、表格或标题为止），
// 以及 "…Remaining Possibilities: ∞" 页脚之后除 "Choose A or B" 以外的内容
const NODE_LABEL = /^(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:story|story text|narrative|plot|剧情正文|剧情)\s*(?:\*\*|__)?\s*[:：]?\s*(?:\*\*|__)?\s*$/i;
const NODE_LABEL_PREFIX = /^(?:\*\*|__)?\s*(?:story|story text|narrative|plot|剧情正文)\s*(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*(?=\S)/i;
const SIMULATION_NOTE = /^(?:#{1,6}\s*)?(?:\*\*|__|\*|_)?\s*(?:simulation|system|continuity|world[- ]generation|generation|narrative)\s+(?:note|notes|rules|settings|mechanics|continuity)\b/i;
const FOOTER = /remaining\s+possibilit(?:y|ies)\s*(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*∞/i;
const NOTE_END = /^(?:#|---|\||(?:\*\*|__)?\s*[AB]\s*[·•])/;
const CHOOSE_LINE = /^(?:\*\*|__|\*|_)?\s*choose\s+(?:\*\*)?a(?:\*\*)?\s+or\s+(?:\*\*)?b\b/i;

function cleanNodeText(text) {
  const out = [];
  let skipping = false;
  let afterFooter = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (afterFooter) {
      if (!trimmed || CHOOSE_LINE.test(trimmed)) out.push(line);
      continue;
    }
    if (SIMULATION_NOTE.test(trimmed)) {
      skipping = true;
      continue;
    }
    if (skipping) {
      if (!(NOTE_END.test(trimmed) || FOOTER.test(trimmed) || CHOOSE_LINE.test(trimmed))) continue;
      skipping = false;
    }
    if (NODE_LABEL.test(trimmed)) continue;
    if (FOOTER.test(trimmed)) afterFooter = true;
    out.push(line.replace(NODE_LABEL_PREFIX, ''));
  }
  return out.join('\n').trimEnd();
}

function renderNode(text) {
  return renderMarkdown(cleanNodeText(text));
}

if (typeof module !== 'undefined') module.exports = { escapeHtml, renderMarkdown, cleanNodeText, renderNode };
