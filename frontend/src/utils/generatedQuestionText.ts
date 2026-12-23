function renderIncompleteLatexArrayAsMarkdown(value: string) {
  const begin = /\\begin\{array\}\{[^}]+\}/.exec(value);
  const start = begin ? begin.index : value.indexOf('\\hline');
  if (start < 0) return value;

  const contentStart = begin ? begin.index + begin[0].length : start;
  const endToken = '\\end{array}';
  const end = value.indexOf(endToken, contentStart);
  if (end < 0) return value;

  const rows = value.slice(contentStart, end)
    .replace(/\\hline/g, '')
    .split(String.raw`\\`)
    .map((row) => row.trim().replace(/^\$+|\$+$/g, '').trim())
    .filter(Boolean)
    .map((row) => row.split(' &').map((cell) => cell.trim()));
  if (rows.length < 2 || rows[0].length < 2
    || rows.some((row) => row.length !== rows[0].length)) return value;

  const markdownRows = rows.map((row) => `| ${row.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`);
  const separator = `| ${rows[0].map(() => '---').join(' | ')} |`;
  const prefix = value.slice(0, start).replace(/\$\$\s*$/, '').trimEnd();
  const suffix = value.slice(end + endToken.length).replace(/^\s*\$\$?/, '').trimStart();
  return [
    prefix,
    [markdownRows[0], separator, ...markdownRows.slice(1)].join('\n'),
    suffix,
  ].filter(Boolean).join('\n\n');
}

function renderBareLatexTextRowsAsMarkdown(value: string) {
  const lines = value.split('\n');
  const output: string[] = [];

  for (let index = 0; index < lines.length;) {
    const first = parseBareLatexTextRow(lines[index]);
    if (!first) {
      output.push(lines[index]);
      index += 1;
      continue;
    }

    const rows = [first];
    let nextIndex = index + 1;
    while (nextIndex < lines.length) {
      const row = parseBareLatexTextRow(lines[nextIndex]);
      if (!row) break;
      rows.push(row);
      nextIndex += 1;
    }

    if (
      rows.length >= 2
       && rows[0].cells.length >= 3
       && rows.some((row) => row.kind === 'intervals')
       && rows.some((row) => row.kind === 'numbers')
       && rows.every((row) => row.cells.length === rows[0].cells.length)
    ) {
      const markdownRows = rows.map((row) => `| ${row.cells.map(escapeMarkdownCell).join(' | ')} |`);
      const separator = `| ${rows[0].cells.map(() => '---').join(' | ')} |`;
      output.push(markdownRows[0], separator, ...markdownRows.slice(1));
      index = nextIndex;
    } else {
      output.push(lines[index]);
      index += 1;
    }
  }

  return output.join('\n');
}

function parseBareLatexTextRow(line: string) {
  const intervalPattern = /\[[^\]]+?\)|\[[^\]]+?\]|\([^)]+?\]|\([^)]+?\)/g;
  const latexRow = /^\s*\\text\{([^{}]+)\}\s*(.*?)\s*$/.exec(line);
  let label = '';
  let values = '';

  if (latexRow) {
    label = latexRow[1].trim();
    values = latexRow[2];
  } else {
    const intervals = [...line.matchAll(intervalPattern)].filter(([interval]) => /[;,]/.test(interval));
    const firstInterval = intervals[0];
    const lastInterval = intervals[intervals.length - 1];
    if (
      intervals.length >= 2
       && firstInterval?.index !== undefined
       && lastInterval.index !== undefined
       && !line.slice(lastInterval.index + lastInterval[0].length).trim()
    ) {
      label = line.slice(0, firstInterval.index).trim();
      values = line.slice(firstInterval.index);
    } else {
      const numberRow = /^\s*(.+?)\s+((?:[-+]?\d+(?:[.,]\d+)?\s+){1,}[-+]?\d+(?:[.,]\d+)?)\s*$/.exec(line);
      if (!numberRow) return null;
      label = numberRow[1].trim();
      values = numberRow[2];
    }
  }

  const intervals = [...values.matchAll(intervalPattern)].filter(([interval]) => /[;,]/.test(interval));
  const intervalRemainder = values.replace(intervalPattern, (interval) => /[;,]/.test(interval) ? '' : interval).trim();
  if (intervals.length >= 2  && !intervalRemainder) {
    return {
      cells: [label, ...intervals.map(([interval]) => interval)],
      kind: 'intervals' as const,
    };
  }

  const cells = values.split(/\s+/).filter(Boolean);
  if (cells.length < 2 || !cells.every((cell) => /^[-+]?\d+(?:[.,]\d+)?$/.test(cell))) return null;
  return { cells: [label, ...cells], kind: 'numbers' as const };
}

function escapeMarkdownCell(value: string) {
  return value.replace(/\|/g, '\\|');
}

function normalizeMathDelimiters(value: string) {
  return value
    .replace(/\\\$/g, '$')
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula: string) => `$${formula}$`)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula: string) => `$$${formula}$$`);
}

function normalizeBareLatex(value: string) {
  const parts = value.split(/(\$\$[\s\S]*?\$\$|\$(?!\$)[\s\S]*?\$)/g);
  return parts.map((part, index) => {
    if (index % 2 === 1) return part;

    return part.split('\n').map((line) => {
      const trimmed = line.trim();
      const isBareFormula = /^(?:[A-Za-z]\s*=\s*)?\\(?:mathbb|frac|dfrac|tfrac|sqrt|bar|overline|underline|hat|vec|tilde|left|right|setminus|in|notin|cdot|times|pi|sin|cos|tan|sum|prod|int|lim|log|ln|alpha|beta|gamma|theta|mu|sigma|leq|geq|neq|ne|approx|equiv)\b/.test(trimmed);
      if (isBareFormula) return `$${trimmed}$`;

      const withoutTextCommands = line.replace(/\\text\{([^{}]*)\}/g, '$1');
      const withLatexCommands = withoutTextCommands.replace(
        /\\(?:bar|overline|underline|hat|vec|tilde|sqrt|mathbb|pi|alpha|beta|gamma|theta|mu|sigma)\s*(?:\{[^{}]*\})?/g,
        (command) => `$${command}$`,
      );
      return withLatexCommands.replace(
        /([A-Za-z](?:_\{[^}]+\}|_[A-Za-z0-9]+)?\s*(?:\\(?:neq|ne|leq|geq|le|ge|lt|gt|approx|equiv|in|notin)|!==?|<=|>=|=|<|>)\s*(?:\\[A-Za-z]+|[A-Za-z0-9]+(?:_\{[^}]+\}|_[A-Za-z0-9]+)?(?:\^\{[^}]+\}|\^[A-Za-z0-9]+)?))/g,
        (relation) => `$${relation.replace(/!=/g, String.raw`\ne`)}$`,
      );
    }).join('\n');
  }).join('');
}

export function normalizeGeneratedQuestionText(value: string) {
  const normalized = normalizeMathDelimiters(
    renderBareLatexTextRowsAsMarkdown(renderIncompleteLatexArrayAsMarkdown(value)),
  );
  return normalizeBareLatex(normalized);
}

export function containsUndefinedPlaceholder(value: string) {
  return /\bundefined\b/i.test(value);
}
