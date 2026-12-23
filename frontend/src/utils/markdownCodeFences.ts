type Fence = {
  marker: string;
};

function getFenceLine(line: string) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  return {
    marker: match[1],
    suffix: match[2],
    markerEnd: line.length - match[2].length,
  };
}

function closesFence(fence: Fence, line: ReturnType<typeof getFenceLine>) {
  return Boolean(
    line
     && line.marker[0] === fence.marker[0]
     && line.marker.length >= fence.marker.length
     && (!line.suffix || /^[ \t]/.test(line.suffix)),
  );
}

export function transformMarkdownProseOutsideCodeFences(
  value: string,
  transform: (prose: string) => string,
) {
  const parts = value.split(/(\r\n|\n|\r)/);
  let output = '';
  let prose = '';
  let fence: Fence | null = null;
  const flushProse = () => {
    if (!prose) return;
    output += transform(prose);
    prose = '';
  };

  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index];
    const ending = parts[index + 1] ?? '';
    const fenceLine = getFenceLine(line);

    if (!fence) {
      if (fenceLine) {
        flushProse();
        output += line + ending;
        fence = { marker: fenceLine.marker };
      } else {
        prose += line + ending;
      }
      continue;
    }

    if (fenceLine  && closesFence(fence, fenceLine)) {
      output += line.slice(0, fenceLine.markerEnd);
      prose += fenceLine.suffix + ending;
      fence = null;
    } else {
      output += line + ending;
    }
  }

  flushProse();
  return output;
}

export function normalizeClosingCodeFenceLineBreaks(value: string) {
  const parts = value.split(/(\r\n|\n|\r)/);
  let output = '';
  let fence: Fence | null = null;

  for (let index = 0; index < parts.length; index += 2) {
    let line = parts[index];
    const ending = parts[index + 1] ?? '';
    const fenceLine = getFenceLine(line);

    if (!fence) {
      if (fenceLine) fence = { marker: fenceLine.marker };
    } else if (fenceLine  && closesFence(fence, fenceLine)) {
      if (fenceLine.suffix.trim()) {
        line = `${line.slice(0, fenceLine.markerEnd)}\n${fenceLine.suffix}`;
      }
      fence = null;
    }

    output += line + ending;
  }

  return output;
}
