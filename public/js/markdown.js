/**
 * 零依赖安全 Markdown 渲染器（严格先转义 HTML，杜绝 XSS）
 */
function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderSafeMarkdown(raw = '') {
  const escaped = escapeHtml(raw);

  // 代码块 ```...```
  const blocks = [];
  let text = escaped.replace(/```([\s\S]*?)```/g, (_, code) => {
    const idx = blocks.length;
    blocks.push(`<pre><code>${code.trim()}</code></pre>`);
    return `@@BLOCK_${idx}@@`;
  });

  // 行内格式
  text = text
    .replace(/^### (.+)$/gm, '<h4 style="margin:8px 0 4px;">$1</h4>')
    .replace(/^## (.+)$/gm, '<h3 style="margin:10px 0 6px;">$1</h3>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^&gt; (.+)$/gm, '<blockquote style="margin:6px 0;padding:6px 10px;border-left:3px solid #48b5f9;background:rgba(72,181,249,0.08);">$1</blockquote>')
    .replace(/^- (.+)$/gm, '<li>$1</li>');

  text = text.replace(/(<li>[\s\S]*?<\/li>)/g, '<ul style="margin:6px 0;padding-left:20px;">$1</ul>');
  text = text.replace(/<\/ul>\s*<ul[^>]*>/g, '');
  text = text.replace(/\n{2,}/g, '</p><p style="margin:6px 0;">');
  text = `<p style="margin:4px 0;">${text}</p>`;
  text = text.replace(/@@BLOCK_(\d+)@@/g, (_, i) => blocks[Number(i)] || '');
  return text;
}
