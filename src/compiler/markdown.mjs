import { attr, children, text, elements, esc, warn, visible } from './policy.mjs';
export function markdown(ctx) {
  const image = n => {
    let src = n.tagName === 'svg' ? `data:image/svg+xml;base64,${Buffer.from(ctx.svg(n)).toString('base64')}` : attr(n, 'src');
    return src ? `![${(attr(n, 'alt') || '').replace(/\]/g, '\\]')}](${src})` : '';
  };
  function inline(n) {
    if (n.nodeName === '#text') return n.value.replace(/\s+/g, ' ').replace(/([\\`*_[\]])/g, '\\$1');
    if (!n.tagName || !visible(n, 'md')) return '';
    const content = children(n).map(inline).join('');
    switch (n.tagName) {
      case 'strong':
      case 'b':
        return `**${content}**`;
      case 'em':
      case 'i':
        return `*${content}*`;
      case 's':
      case 'del':
      case 'strike':
        return `~~${content}~~`;
      case 'code':
        {
          const t = text(n),
            f = '`'.repeat(Math.max(1, ...(t.match(/`+/g) || []).map(v => v.length + 1)));
          return `${f} ${t} ${f}`;
        }
      case 'a':
        return attr(n, 'href') ? `[${content}](${attr(n, 'href').replace(/\)/g, '%29')})` : content;
      case 'img':
      case 'svg':
        return image(n);
      case 'br':
        return '  \n';
      default:
        return content;
    }
  }
  function block(n, depth = 0) {
    if (!n.tagName) return inline(n);
    if (!visible(n, 'md') || ['style', 'script', 'head'].includes(n.tagName)) return '';
    const content = children(n).map(inline).join('').trim();
    if (/^h[1-6]$/.test(n.tagName)) return '#'.repeat(+n.tagName[1]) + ' ' + content + '\n\n';
    switch (n.tagName) {
      case 'p':
        return content + '\n\n';
      case 'hr':
        return '---\n\n';
      case 'img':
      case 'svg':
        return image(n) + '\n\n';
      case 'pre':
        {
          const value = text(n).replace(/\n$/, ''),
            f = '`'.repeat(Math.max(3, ...(value.match(/`+/g) || []).map(v => v.length + 1)));
          return `${f}${attr(n, 'data-language') || ''}\n${value}\n${f}\n\n`;
        }
      case 'blockquote':
        return (children(n).some(c => ['p', 'div', 'ul', 'ol', 'pre', 'blockquote'].includes(c.tagName)) ? children(n).map(c => block(c, depth)).join('') : children(n).map(inline).join('')).trim().split('\n').map(v => '> ' + v).join('\n') + '\n\n';
      case 'ul':
      case 'ol':
        {
          let number = Number(attr(n, 'start')) || 1;
          return children(n).filter(v => v.tagName === 'li').map(li => {
            const simple = children(li).filter(v => !['ul', 'ol'].includes(v.tagName)).map(inline).join('').trim();
            const nested = children(li).filter(v => ['ul', 'ol'].includes(v.tagName)).map(v => block(v, depth + 1)).join('');
            return '    '.repeat(depth) + (n.tagName === 'ol' ? `${number++}. ` : '- ') + simple + '\n' + nested;
          }).join('') + (depth ? '' : '\n');
        }
      case 'table':
        {
          const rows = elements(n, 'tr').filter(r => {
            let p = r.parentNode;
            while (p && p !== n) {
              if (p.tagName === 'table') return false;
              p = p.parentNode;
            }
            return true;
          });
          const grid = [];
          rows.forEach((r, y) => {
            grid[y] ??= [];
            let x = 0;
            for (const c of children(r).filter(n => ['td', 'th'].includes(n.tagName))) {
              while (grid[y][x] !== undefined) x++;
              const cs = Math.max(1, Math.min(256, +attr(c, 'colspan') || 1)),
                rs = Math.max(1, Math.min(10000, +attr(c, 'rowspan') || 1));
              if (cs > 1 || rs > 1) warn(ctx, 'TABLE_MERGE_FLATTENED', 'Markdown has no merged cells; covered cells are empty', c, 'md');
              grid[y][x] = children(c).map(inline).join('').replace(/\n/g, '<br>').replace(/\|/g, '\\|').trim();
              for (let yy = y; yy < y + rs; yy++) {
                grid[yy] ??= [];
                for (let xx = x; xx < x + cs; xx++) if (yy !== y || xx !== x) grid[yy][xx] = '';
              }
              x += cs;
            }
          });
          const cols = Math.max(0, ...grid.map(r => r.length));
          if (!cols) return '';
          const line = r => '| ' + Array.from({
            length: cols
          }, (_, i) => r[i] || '').join(' | ') + ' |';
          return line(grid[0]) + '\n' + line(Array(cols).fill('---')) + '\n' + grid.slice(1).map(line).join('\n') + '\n\n';
        }
      default:
        return ['strong', 'b', 'em', 'i', 's', 'del', 'strike', 'code', 'a', 'span', 'br'].includes(n.tagName) ? inline(n) : children(n).map(c => block(c, depth)).join('');
    }
  }
  return block(ctx.body).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
