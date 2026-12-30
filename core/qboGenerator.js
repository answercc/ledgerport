/**
 * OFX 1.02 & Web Connect (.qbo / .ofx) Generator + Independent Structural Validator
 * - Pure JS SHA-256 (works 100% offline in Browser and Node.js)
 * - Strict XML/SGML escaping (&amp;, &lt;, &gt;), ASCII normalization, mandatory Windows CRLF
 * - Full 14-digit OFX noon timestamps (YYYYMMDD120000) to avoid timezone day-shifts
 * - Strict BANKMSGSRSV1 vs CREDITCARDMSGSRSV1 routing + user-overridable Account Type & INTU.BID
 * - Auto-uses extracted statement ending balance for LEDGERBAL when present (or explicit override)
 * - Deterministic <=32-char FITID (native ID or content-hash + occurrence sequence)
 */

import { formatCents } from './bankProfiles.js';

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

export function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str));
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

export function sanitizeOfxText(raw, maxLen) {
  let s = String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (s.length > maxLen) s = s.slice(0, maxLen).trim();

  const escapeSgml = (str) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  let escaped = escapeSgml(s);
  while (escaped.length > maxLen && s.length > 0) {
    s = s.slice(0, -1).trim();
    escaped = escapeSgml(s);
  }
  return escaped;
}

export function buildDeterministicFitId(tx, profileId, accountLast4, occurrenceIndex) {
  if (tx.nativeId) {
    const cleanNative = String(tx.nativeId).replace(/[^A-Za-z0-9_-]/g, '');
    if (cleanNative.length >= 6 && cleanNative.length <= 32) {
      return cleanNative;
    }
    if (cleanNative.length > 32) {
      return sha256Hex(`${profileId}|${cleanNative}`).slice(0, 32).toUpperCase();
    }
  }
  const canonicalDesc = String(tx.description || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const key = `${profileId}|${accountLast4}|${tx.dtPosted}|${tx.amountCents}|${canonicalDesc}|${occurrenceIndex}`;
  return `${tx.dtPosted}${sha256Hex(key).slice(0, 20).toUpperCase()}`;
}

export function generateQBO(precheckResult, config = {}) {
  if (!precheckResult || !precheckResult.supported) {
    throw new Error('Cannot generate QBO/OFX from an unsupported or failed precheck result.');
  }

  const format = config.format === 'ofx' ? 'ofx' : 'qbo';
  const profile = precheckResult.profile;
  const maxRows = config.maxRows && config.maxRows > 0 ? config.maxRows : precheckResult.transactions.length;
  const txs = precheckResult.transactions.slice(0, maxRows);

  const accountId = String(config.accountId || '00001234').replace(/[^A-Za-z0-9]/g, '').slice(0, 22) || '00001234';
  const bankRoutingId = String(config.bankRoutingId || '121000248').replace(/[^0-9]/g, '').slice(0, 9) || '121000248';
  const intuBid = String(config.intuBid || profile.defaultIntuBid || '3000').replace(/[^0-9]/g, '') || '3000';
  const rawCurrency = String(config.currency || precheckResult.currency || 'USD').trim().toUpperCase();
  const currency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : 'USD';

  const resolvedAccountType = config.accountType || (config.isCreditCard === true ? 'CREDITCARD' : config.isCreditCard === false ? 'CHECKING' : profile.accountType || 'CHECKING');
  const isCreditCard = resolvedAccountType === 'CREDITCARD';

  const now = config.serverDate || precheckResult.summary.maxDate;
  const dtServer = `${now}120000`;

  let minDate = txs[0].dtPosted;
  let maxDate = txs[0].dtPosted;
  let netCents = 0;
  for (const t of txs) {
    if (t.dtPosted < minDate) minDate = t.dtPosted;
    if (t.dtPosted > maxDate) maxDate = t.dtPosted;
    netCents += t.amountCents;
  }

  const trnUid = sha256Hex(`${profile.id}|${accountId}|${minDate}|${maxDate}|${txs.length}`).slice(0, 16).toUpperCase();

  const lines = [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'SECURITY:NONE',
    'ENCODING:USASCII',
    'CHARSET:1252',
    'COMPRESSION:NONE',
    'OLDFILEUID:NONE',
    'NEWFILEUID:NONE',
    '',
    '<OFX>',
    '<SIGNONMSGSRSV1>',
    '<SONRS>',
    '<STATUS>',
    '<CODE>0',
    '<SEVERITY>INFO',
    '</STATUS>',
    `<DTSERVER>${dtServer}`,
    '<LANGUAGE>ENG'
  ];

  if (format === 'qbo') {
    lines.push(`<INTU.BID>${intuBid}`);
  }

  lines.push('</SONRS>', '</SIGNONMSGSRSV1>');

  if (isCreditCard) {
    lines.push(
      '<CREDITCARDMSGSRSV1>',
      '<CCSTMTTRNRS>',
      `<TRNUID>${trnUid}`,
      '<STATUS>',
      '<CODE>0',
      '<SEVERITY>INFO',
      '</STATUS>',
      '<CCSTMTRS>',
      `<CURDEF>${currency}`,
      '<CCACCTFROM>',
      `<ACCTID>${accountId}`,
      '</CCACCTFROM>',
      '<BANKTRANLIST>',
      `<DTSTART>${minDate}120000`,
      `<DTEND>${maxDate}120000`
    );
  } else {
    lines.push(
      '<BANKMSGSRSV1>',
      '<STMTTRNRS>',
      `<TRNUID>${trnUid}`,
      '<STATUS>',
      '<CODE>0',
      '<SEVERITY>INFO',
      '</STATUS>',
      '<STMTRS>',
      `<CURDEF>${currency}`,
      '<BANKACCTFROM>',
      `<BANKID>${bankRoutingId}`,
      `<ACCTID>${accountId}`,
      `<ACCTTYPE>${resolvedAccountType}`,
      '</BANKACCTFROM>',
      '<BANKTRANLIST>',
      `<DTSTART>${minDate}120000`,
      `<DTEND>${maxDate}120000`
    );
  }

  const dupCounter = new Map();
  const usedFitIds = new Set();

  for (const tx of txs) {
    const baseKey = `${tx.dtPosted}|${tx.amountCents}|${String(tx.description).trim().toLowerCase()}`;
    const seq = (dupCounter.get(baseKey) || 0) + 1;
    dupCounter.set(baseKey, seq);

    let fitId = buildDeterministicFitId(tx, profile.id, accountId.slice(-4), seq);
    let collision = 1;
    while (usedFitIds.has(fitId)) {
      fitId = sha256Hex(`${fitId}|${collision++}`).slice(0, 32).toUpperCase();
    }
    usedFitIds.add(fitId);

    const trnType = tx.checkNum
      ? 'CHECK'
      : tx.amountCents >= 0
        ? 'CREDIT'
        : 'DEBIT';

    const name = sanitizeOfxText(tx.description, 32) || 'TRANSACTION';
    const memoSource = tx.memo && tx.memo !== tx.description
      ? tx.memo
      : tx.description.length > 32
        ? tx.description
        : '';
    const memo = memoSource ? sanitizeOfxText(memoSource, 255) : '';

    lines.push(
      '<STMTTRN>',
      `<TRNTYPE>${trnType}`,
      `<DTPOSTED>${tx.dtPosted}120000`,
      `<TRNAMT>${formatCents(tx.amountCents)}`,
      `<FITID>${fitId}`,
      `<NAME>${name}`
    );
    if (tx.checkNum) {
      const cleanCheck = String(tx.checkNum).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
      if (cleanCheck) lines.push(`<CHECKNUM>${cleanCheck}`);
    }
    if (memo) {
      lines.push(`<MEMO>${memo}`);
    }
    lines.push('</STMTTRN>');
  }

  const isTruncated = txs.length < precheckResult.transactions.length;
  const ledgerBalCents = Number.isInteger(config.ledgerBalanceCents)
    ? config.ledgerBalanceCents
    : !isTruncated && Number.isInteger(precheckResult.detectedEndingBalanceCents)
      ? precheckResult.detectedEndingBalanceCents
      : 0;

  lines.push(
    '</BANKTRANLIST>',
    '<LEDGERBAL>',
    `<BALAMT>${formatCents(ledgerBalCents)}`,
    `<DTASOF>${maxDate}120000`,
    '</LEDGERBAL>'
  );

  if (isCreditCard) {
    lines.push('</CCSTMTRS>', '</CCSTMTTRNRS>', '</CREDITCARDMSGSRSV1>');
  } else {
    lines.push('</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>');
  }

  lines.push('</OFX>', '');

  return {
    content: lines.join('\r\n'),
    exportedCount: txs.length,
    totalCount: precheckResult.transactions.length,
    truncated: txs.length < precheckResult.transactions.length,
    format,
    isCreditCard,
    accountType: resolvedAccountType,
    intuBid,
    ledgerBalanceCents: ledgerBalCents
  };
}

export function validateQBO(content, expected = {}) {
  const errors = [];
  if (!content || typeof content !== 'string') {
    return { valid: false, errors: ['Empty QBO/OFX output'] };
  }

  if (!content.includes('\r\n') || /(^|[^\r])\n/.test(content)) {
    errors.push('Non-CRLF line endings detected (causes OL-222 error).');
  }

  if (/[^\x0A\x0D\x20-\x7E]/.test(content)) {
    errors.push('Non-ASCII or control characters detected (causes OL-222 error).');
  }

  for (const h of ['OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'ENCODING:USASCII', 'CHARSET:1252']) {
    if (!content.includes(h)) {
      errors.push(`Missing mandatory header: ${h}`);
    }
  }

  if (/&(?!amp;|lt;|gt;|quot;|apos;)/.test(content)) {
    errors.push('Unescaped "&" character found (causes OL-222 error).');
  }

  if (expected.format !== 'ofx') {
    const bidMatch = content.match(/<INTU\.BID>(\d+)\r\n/);
    if (!bidMatch || bidMatch[1] === '0' || bidMatch[1] === '0000') {
      errors.push('Missing or invalid <INTU.BID> tag (causes OL-221 error).');
    }
  }

  if (!/<CURDEF>[A-Z]{3}\r\n/.test(content)) {
    errors.push('Missing or invalid 3-letter ISO-4217 <CURDEF> tag.');
  }

  if (expected.isCreditCard === true) {
    if (!content.includes('<CREDITCARDMSGSRSV1>') || !content.includes('</CREDITCARDMSGSRSV1>')) {
      errors.push('Credit card file must use <CREDITCARDMSGSRSV1> container.');
    }
  } else if (expected.isCreditCard === false) {
    if (!content.includes('<BANKMSGSRSV1>') || !content.includes('</BANKMSGSRSV1>')) {
      errors.push('Bank account file must use <BANKMSGSRSV1> container.');
    }
  }

  const txBlocks = content.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/g) || [];
  if (expected.count !== undefined && txBlocks.length !== expected.count) {
    errors.push(`Transaction count mismatch: expected ${expected.count}, found ${txBlocks.length}`);
  }

  const fitIds = new Set();
  let sumCents = 0;

  for (let i = 0; i < txBlocks.length; i++) {
    const block = txBlocks[i];
    const dt = block.match(/<DTPOSTED>(\d{14})\r\n/);
    const amt = block.match(/<TRNAMT>(-?\d+\.\d{2})\r\n/);
    const fid = block.match(/<FITID>([^\r\n]+)\r\n/);
    const name = block.match(/<NAME>([^\r\n]+)\r\n/);
    const memo = block.match(/<MEMO>([^\r\n]+)\r\n/);

    if (!dt) errors.push(`Tx #${i + 1}: invalid 14-digit <DTPOSTED>`);
    if (!amt) {
      errors.push(`Tx #${i + 1}: invalid <TRNAMT>`);
    } else {
      const [w, f] = amt[1].split('.');
      const neg = amt[1].startsWith('-');
      const absCents = Math.abs(parseInt(w, 10)) * 100 + parseInt(f, 10);
      sumCents += neg ? -absCents : absCents;
    }
    if (!fid || fid[1].length > 32) {
      errors.push(`Tx #${i + 1}: missing or >32-char <FITID>`);
    } else if (fitIds.has(fid[1])) {
      errors.push(`Tx #${i + 1}: duplicate <FITID> ${fid[1]}`);
    } else {
      fitIds.add(fid[1]);
    }
    if (!name || name[1].length > 32) {
      errors.push(`Tx #${i + 1}: missing or >32-char <NAME>`);
    }
    if (memo && memo[1].length > 255) {
      errors.push(`Tx #${i + 1}: >255-char <MEMO>`);
    }
  }

  if (expected.netCents !== undefined && sumCents !== expected.netCents) {
    errors.push(`Exact cents sum mismatch: expected ${expected.netCents}, got ${sumCents}`);
  }

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      transactionCount: txBlocks.length,
      uniqueFitIds: fitIds.size,
      sumCents
    }
  };
}
