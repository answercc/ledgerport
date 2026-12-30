/**
 * Pure RFC-4180 CSV parser (Zero external dependencies, runs identically in Browser & Node.js)
 * - Auto-detects comma (,), semicolon (;), or tab (\t) delimiters for US/EU/AU bank statements
 * - Handles UTF-8 BOM, UTF-16 LE/BE, Windows-1252 fallback, quoted delimiters, escaped quotes (""), and CRLF/LF/CR
 */

export function stripBOM(text) {
  if (!text) return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Decode raw File ArrayBuffer cleanly across UTF-16 LE/BE, UTF-8 (with or without BOM), and Windows-1252.
 */
export function decodeCsvBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return stripBOM(new TextDecoder('utf-16le').decode(bytes));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return stripBOM(new TextDecoder('utf-16be').decode(bytes));
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return stripBOM(new TextDecoder('utf-8').decode(bytes));
  }
  try {
    return stripBOM(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return stripBOM(new TextDecoder('windows-1252').decode(bytes));
  }
}

export function detectDelimiter(text) {
  const sampleLines = String(text || '')
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);
  if (sampleLines.length === 0) return ',';

  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') i++;
          else inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delim) {
          count++;
        }
      }
      return count;
    });
    const nonZero = counts.filter((c) => c > 0);
    if (nonZero.length === 0) continue;
    const total = nonZero.reduce((a, b) => a + b, 0);
    // Prefer delimiters that appear consistently across lines
    const first = nonZero[0];
    const consistent = nonZero.filter((c) => c === first).length;
    const score = total + consistent * 3 + (delim === ',' ? 0.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

export function parseCSV(rawText, forcedDelimiter) {
  const text = stripBOM(String(rawText || ''));
  const delimiter = forcedDelimiter || detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i++;
      }
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) {
      rows.push(row);
    }
  }

  return rows;
}
