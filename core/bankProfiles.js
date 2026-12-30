/**
 * LedgerPort Bank & Payment Processor CSV Profiles + Audited Manual Column Mapper
 * - 9 whitelisted North American auto-detect profiles + universal Manual Column Mapper fallback
 * - Exact integer-cent money parsing (zero floating-point drift)
 * - Auto-extracts real ending statement balance when Balance / Running Bal. column exists
 * - Explicit Account Type override (CHECKING / SAVINGS / CREDITCARD) including Wells Fargo Credit Cards
 * - Fail-closed mixed-currency rejection & strict ISO-4217 CURDEF validation
 */

export const SUPPORTED_PROFILES = [
  {
    id: 'chase_checking',
    institution: 'Chase',
    label: 'Chase Checking / Savings',
    accountType: 'CHECKING',
    isCreditCard: false,
    defaultIntuBid: '10898',
    defaultInvertSign: false,
    requiredHeaders: ['details', 'posting date', 'description', 'amount'],
    dateCol: 'posting date',
    descCol: 'description',
    amountCol: 'amount',
    balanceCol: 'balance',
    typeCol: 'type',
    checkNumCol: 'check or slip #'
  },
  {
    id: 'chase_credit',
    institution: 'Chase',
    label: 'Chase Credit Card',
    accountType: 'CREDITCARD',
    isCreditCard: true,
    defaultIntuBid: '10898',
    defaultInvertSign: false,
    requiredHeaders: ['transaction date', 'post date', 'description', 'amount'],
    dateCol: 'post date',
    fallbackDateCol: 'transaction date',
    descCol: 'description',
    memoCol: 'category',
    amountCol: 'amount',
    typeCol: 'type'
  },
  {
    id: 'bofa_checking',
    institution: 'Bank of America',
    label: 'Bank of America Checking / Savings',
    accountType: 'CHECKING',
    isCreditCard: false,
    defaultIntuBid: '2430',
    defaultInvertSign: false,
    requiredHeaders: ['date', 'description', 'amount', 'running bal.'],
    dateCol: 'date',
    descCol: 'description',
    amountCol: 'amount',
    balanceCol: 'running bal.',
    skipDescriptions: ['beginning balance']
  },
  {
    id: 'bofa_credit',
    institution: 'Bank of America',
    label: 'Bank of America Credit Card',
    accountType: 'CREDITCARD',
    isCreditCard: true,
    defaultIntuBid: '2430',
    defaultInvertSign: false,
    requiredHeaders: ['posted date', 'reference number', 'payee', 'amount'],
    dateCol: 'posted date',
    descCol: 'payee',
    memoCol: 'address',
    amountCol: 'amount',
    nativeIdCol: 'reference number'
  },
  {
    id: 'wells_fargo_bare',
    institution: 'Wells Fargo',
    label: 'Wells Fargo Checking / Credit (Headerless CSV)',
    accountType: 'CHECKING',
    isCreditCard: false,
    ambiguousAccountType: true,
    defaultIntuBid: '3000',
    defaultInvertSign: false,
    isHeaderless: true
  },
  {
    id: 'capital_one_credit',
    institution: 'Capital One',
    label: 'Capital One Credit Card',
    accountType: 'CREDITCARD',
    isCreditCard: true,
    defaultIntuBid: '10095',
    defaultInvertSign: false,
    requiredHeaders: ['transaction date', 'posted date', 'card no.', 'description', 'debit', 'credit'],
    dateCol: 'posted date',
    fallbackDateCol: 'transaction date',
    descCol: 'description',
    memoCol: 'category',
    debitCol: 'debit',
    creditCol: 'credit'
  },
  {
    id: 'amex_credit',
    institution: 'American Express',
    label: 'American Express (Amex) Credit / Charge Card',
    accountType: 'CREDITCARD',
    isCreditCard: true,
    defaultIntuBid: '3101',
    defaultInvertSign: true,
    requiredHeaders: ['date', 'description', 'amount'],
    optionalSignals: ['card member', 'account #', 'extended details', 'appears on your statement as', 'reference'],
    dateCol: 'date',
    descCol: 'description',
    memoCol: 'extended details',
    amountCol: 'amount',
    nativeIdCol: 'reference'
  },
  {
    id: 'paypal_activity',
    institution: 'PayPal',
    label: 'PayPal Activity CSV',
    accountType: 'CHECKING',
    isCreditCard: false,
    defaultIntuBid: '3000',
    defaultInvertSign: false,
    requiredHeaders: ['date', 'name', 'type', 'status', 'gross', 'fee', 'net', 'transaction id'],
    dateCol: 'date',
    descCol: 'name',
    fallbackDescCol: 'type',
    memoCol: 'type',
    amountCol: 'net',
    grossCol: 'gross',
    balanceCol: 'balance',
    statusCol: 'status',
    currencyCol: 'currency',
    nativeIdCol: 'transaction id',
    allowedStatuses: ['completed']
  },
  {
    id: 'stripe_balance',
    institution: 'Stripe',
    label: 'Stripe Balance Transactions CSV',
    accountType: 'CHECKING',
    isCreditCard: false,
    defaultIntuBid: '3000',
    defaultInvertSign: false,
    requiredHeaders: ['id', 'created (utc)', 'amount', 'fee', 'net', 'currency'],
    dateCol: 'created (utc)',
    descCol: 'description',
    fallbackDescCol: 'reporting_category',
    memoCol: 'reporting_category',
    amountCol: 'net',
    grossCol: 'amount',
    currencyCol: 'currency',
    nativeIdCol: 'id'
  }
];

function normalizeHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseMoneyToCents(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s || s === '-' || s === '--') return null;

  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  // Strip currency symbols and spaces (including non-breaking space U+00A0)
  s = s.replace(/[$£€¥\u00a0\s]/g, '');

  // Handle leading or trailing signs (e.g. "-123.45" or "123.45-")
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  if (s.endsWith('-')) {
    negative = !negative;
    s = s.slice(0, -1);
  } else if (s.endsWith('+')) {
    s = s.slice(0, -1);
  }

  // Detect European decimal comma format (e.g. "1.234,56" or "45,90") vs US format ("1,234.56")
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      // European: dots are thousands separators, last comma is decimal separator
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US/UK: commas are thousands separators, dot is decimal separator
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaParts = s.split(',');
    if (commaParts.length === 2 && commaParts[1].length >= 1 && commaParts[1].length <= 2) {
      // Unambiguous decimal comma (e.g. "45,90" or "120,5")
      s = `${commaParts[0]}.${commaParts[1]}`;
    } else {
      // Thousands grouping commas (e.g. "1,234" or "1,000,000")
      s = s.replace(/,/g, '');
    }
  }

  if (!/^\d+(\.\d+)?$/.test(s)) return null;

  const [wholePart, fracRaw = ''] = s.split('.');
  const wholeNum = parseInt(wholePart, 10);
  if (!Number.isSafeInteger(wholeNum) || wholeNum > 90000000000000) return null;
  const fracPadded = (fracRaw + '00').slice(0, 2);
  const thirdDigit = fracRaw.length > 2 ? parseInt(fracRaw[2], 10) : 0;
  let cents = wholeNum * 100 + parseInt(fracPadded, 10);
  if (thirdDigit >= 5) cents += 1;
  if (!Number.isSafeInteger(cents)) return null;

  return negative && cents !== 0 ? -cents : cents;
}

export function formatCents(cents) {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/**
 * Parse US/ISO (and optional DMY for manual international CSVs) date strings strictly.
 */
export function parseDateStrict(raw, preferDMY = false) {
  const s = String(raw || '').trim();
  if (!s) return null;

  // ISO: YYYY-MM-DD or YYYY-MM-DD HH:MM:SS or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (m) {
    return buildValidatedDate(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
  }

  // Slash/Dash: MM/DD/YYYY or DD/MM/YYYY
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})(?:\s.*)?$/);
  if (m) {
    let year = parseInt(m[3], 10);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    return preferDMY
      ? buildValidatedDate(year, p2, p1)
      : buildValidatedDate(year, p1, p2);
  }

  return null;
}

function buildValidatedDate(year, month, day) {
  if (year < 1990 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    yyyymmdd: `${year}${mm}${dd}`,
    iso: `${year}-${mm}-${dd}`
  };
}

function isWellsFargoBareRow(row) {
  if (!row || row.length < 5) return false;
  return (
    parseDateStrict(row[0]) !== null &&
    parseMoneyToCents(row[1]) !== null &&
    row[2] === '*' &&
    row[4].length > 0
  );
}

export function detectBankProfile(rows) {
  if (!rows || rows.length === 0) {
    return { supported: false, reason: 'The CSV file is empty.', rawHeaders: [] };
  }

  const sampleCount = Math.min(rows.length, 5);
  let wfMatches = 0;
  for (let i = 0; i < sampleCount; i++) {
    if (isWellsFargoBareRow(rows[i])) wfMatches++;
  }
  if (wfMatches > 0 && wfMatches === sampleCount) {
    const profile = SUPPORTED_PROFILES.find((p) => p.id === 'wells_fargo_bare');
    return {
      supported: true,
      profile,
      headerRowIndex: -1,
      headers: ['date', 'amount', 'marker', 'check_number', 'description'],
      rawHeaders: ['Date', 'Amount', 'Marker', 'Check #', 'Description']
    };
  }

  const headerProfiles = SUPPORTED_PROFILES.filter((p) => !p.isHeaderless);
  const maxScan = Math.min(rows.length, 12);

  for (let r = 0; r < maxScan; r++) {
    const normHeaders = rows[r].map(normalizeHeader);
    const headerSet = new Set(normHeaders);

    for (const profile of headerProfiles) {
      if (profile.id === 'amex_credit') continue;
      if (profile.requiredHeaders.every((req) => headerSet.has(req))) {
        return {
          supported: true,
          profile,
          headerRowIndex: r,
          headers: normHeaders,
          rawHeaders: rows[r]
        };
      }
    }

    const amex = headerProfiles.find((p) => p.id === 'amex_credit');
    if (amex && amex.requiredHeaders.every((req) => headerSet.has(req))) {
      const hasAmexSignal = amex.optionalSignals.some((sig) => headerSet.has(sig));
      const isExactAmex3Col = normHeaders.length === 3 &&
        normHeaders[0] === 'date' &&
        normHeaders[1] === 'description' &&
        normHeaders[2] === 'amount';
      if (hasAmexSignal || isExactAmex3Col) {
        return {
          supported: true,
          profile: amex,
          headerRowIndex: r,
          headers: normHeaders,
          rawHeaders: rows[r]
        };
      }
    }
  }

  const previewHeaders = rows[0].slice(0, 8).join(', ');
  return {
    supported: false,
    detectedHeaders: rows[0],
    rawHeaders: rows[0],
    reason: `No built-in template matched (first row: "${previewHeaders}"). Use Manual Column Mapping below to map Date, Description, and Amount columns safely.`
  };
}

export function precheckAndNormalize(rows, options = {}) {
  if (options.manualMapping) {
    return precheckWithManualMapping(rows, options.manualMapping, options);
  }

  const detection = detectBankProfile(rows);
  if (!detection.supported) {
    return {
      supported: false,
      canUseManualMapper: Boolean(rows && rows.length >= 2),
      reason: detection.reason,
      detectedHeaders: detection.detectedHeaders || [],
      transactions: [],
      skippedRows: [],
      warnings: []
    };
  }

  const { profile, headerRowIndex, headers } = detection;
  const invertSign = options.invertSign !== undefined ? Boolean(options.invertSign) : profile.defaultInvertSign;
  const useGross = Boolean(options.useGross);
  const colIndex = {};
  headers.forEach((h, idx) => {
    if (colIndex[h] === undefined) colIndex[h] = idx;
  });

  const startIdx = profile.isHeaderless ? 0 : headerRowIndex + 1;
  const transactions = [];
  const skippedRows = [];
  const warnings = [];
  const currencies = new Set();
  let endingBalanceCents = null;
  let endingBalanceDate = '';

  if (profile.defaultInvertSign) {
    warnings.push(
      invertSign
        ? 'Charge Sign Flip is ON (positive card charges converted to negative expenses).'
        : 'Charge Sign Flip is OFF — verify purchases are negative before importing.'
    );
  }
  if (profile.ambiguousAccountType) {
    warnings.push('Wells Fargo headerless CSVs look identical for Checking and Credit Cards — verify the Account Type selector (Checking vs Credit Card) before exporting.');
  }
  if (headerRowIndex > 0) {
    warnings.push(`Automatically skipped ${headerRowIndex} bank summary preamble row(s) above the header.`);
  }

  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    const lineNum = i + 1;

    if (profile.isHeaderless) {
      if (!isWellsFargoBareRow(row)) {
        skippedRows.push({ line: lineNum, reason: 'Malformed Wells Fargo row', raw: row.join(',') });
        continue;
      }
      const dateObj = parseDateStrict(row[0]);
      let cents = parseMoneyToCents(row[1]);
      if (invertSign && cents !== 0) cents = -cents;
      transactions.push({
        line: lineNum,
        date: dateObj.iso,
        dtPosted: dateObj.yyyymmdd,
        amountCents: cents,
        description: row[4] || '',
        memo: '',
        checkNum: row[3] || '',
        nativeId: '',
        currency: 'USD'
      });
      currencies.add('USD');
      continue;
    }

    const getCell = (colName) => {
      if (!colName) return '';
      const idx = colIndex[colName];
      return idx !== undefined && idx < row.length ? row[idx] : '';
    };

    const rawDesc = getCell(profile.descCol) || getCell(profile.fallbackDescCol) || '';
    const lowerDesc = rawDesc.toLowerCase();

    if (profile.skipDescriptions && profile.skipDescriptions.some((s) => lowerDesc.includes(s))) {
      skippedRows.push({ line: lineNum, reason: 'Bank summary row skipped', raw: rawDesc });
      continue;
    }

    if (profile.allowedStatuses && profile.statusCol) {
      const status = getCell(profile.statusCol).trim().toLowerCase();
      if (status && !profile.allowedStatuses.includes(status)) {
        skippedRows.push({ line: lineNum, reason: `Non-completed status (${status})`, raw: rawDesc });
        continue;
      }
    }

    const rawDate = getCell(profile.dateCol) || getCell(profile.fallbackDateCol);
    const dateObj = parseDateStrict(rawDate);
    if (!dateObj) {
      skippedRows.push({ line: lineNum, reason: `Invalid or missing date ("${rawDate}")`, raw: rawDesc });
      continue;
    }

    let cents = null;
    if (profile.debitCol && profile.creditCol) {
      const debitCents = parseMoneyToCents(getCell(profile.debitCol));
      const creditCents = parseMoneyToCents(getCell(profile.creditCol));
      if (debitCents !== null && debitCents !== 0) {
        cents = -Math.abs(debitCents);
      } else if (creditCents !== null && creditCents !== 0) {
        cents = Math.abs(creditCents);
      } else if (debitCents === 0 || creditCents === 0) {
        cents = 0;
      }
    } else {
      const targetAmtCol = useGross && profile.grossCol ? profile.grossCol : profile.amountCol;
      cents = parseMoneyToCents(getCell(targetAmtCol));
    }

    if (cents === null) {
      skippedRows.push({ line: lineNum, reason: 'Missing or unparseable amount', raw: rawDesc });
      continue;
    }

    if (invertSign && cents !== 0) {
      cents = -cents;
    }

    if (profile.balanceCol) {
      const balCents = parseMoneyToCents(getCell(profile.balanceCol));
      if (balCents !== null && dateObj.yyyymmdd >= endingBalanceDate) {
        endingBalanceDate = dateObj.yyyymmdd;
        endingBalanceCents = balCents;
      }
    }

    const rawCurrCell = profile.currencyCol ? String(getCell(profile.currencyCol) || '').trim().toUpperCase() : '';
    let currency = 'USD';
    if (profile.currencyCol && rawCurrCell !== '') {
      if (!/^[A-Z]{3}$/.test(rawCurrCell)) {
        return {
          supported: false,
          canUseManualMapper: false,
          reason: `Invalid ISO-4217 currency code "${rawCurrCell}" on line ${lineNum}. Export blocked fail-closed to prevent mislabeling currency.`,
          profile,
          detectedHeaders: detection.rawHeaders,
          transactions: [],
          skippedRows,
          warnings
        };
      }
      currency = rawCurrCell;
    }
    currencies.add(currency);

    transactions.push({
      line: lineNum,
      date: dateObj.iso,
      dtPosted: dateObj.yyyymmdd,
      amountCents: cents,
      description: rawDesc || 'Bank Transaction',
      memo: getCell(profile.memoCol) || '',
      checkNum: getCell(profile.checkNumCol) || '',
      nativeId: getCell(profile.nativeIdCol) || '',
      currency
    });
  }

  return finalizePrecheck(profile, invertSign, useGross, transactions, skippedRows, warnings, currencies, endingBalanceCents, detection.rawHeaders);
}

/**
 * Universal Manual Column Mapping fallback for ANY regional/custom bank CSV.
 * Still enforces exact Int64 cents, strict date parsing, and fail-closed validation.
 */
export function precheckWithManualMapping(rows, mapping, options = {}) {
  if (!rows || rows.length < 2) {
    return {
      supported: false,
      canUseManualMapper: false,
      reason: 'CSV must contain at least a header row and one transaction row.',
      detectedHeaders: rows?.[0] || [],
      transactions: [],
      skippedRows: [],
      warnings: []
    };
  }

  const headerRowIndex = Math.max(0, Math.min(rows.length - 1, mapping.headerRowIndex ?? 0));
  const rawHeaders = rows[headerRowIndex];
  const accountType = ['CHECKING', 'SAVINGS', 'CREDITCARD'].includes(mapping.accountType)
    ? mapping.accountType
    : 'CHECKING';
  const isCreditCard = accountType === 'CREDITCARD';
  const rawCurr = String(mapping.currency || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(rawCurr)) {
    return {
      supported: false,
      canUseManualMapper: true,
      reason: `Invalid ISO-4217 currency code "${rawCurr}". Select a valid 3-letter currency (USD, CAD, GBP, AUD, EUR).`,
      detectedHeaders: rawHeaders,
      transactions: [],
      skippedRows: [],
      warnings: []
    };
  }
  const currency = rawCurr;
  const invertSign = options.invertSign !== undefined ? Boolean(options.invertSign) : Boolean(mapping.invertSign);
  const preferDMY = Boolean(mapping.preferDMY);

  const profile = {
    id: 'custom_manual',
    institution: 'Custom CSV',
    label: `Custom Mapped (${accountType})`,
    accountType,
    isCreditCard,
    defaultIntuBid: '3000',
    defaultInvertSign: false
  };

  const transactions = [];
  const skippedRows = [];
  const warnings = ['Using Manual Column Mapping — verify Date, Amount sign, and Account Type in the preview table before importing.'];
  const currencies = new Set([currency]);
  let endingBalanceCents = null;
  let endingBalanceDate = '';

  const getIdx = (row, idx) => (idx !== null && idx !== undefined && idx >= 0 && idx < row.length ? row[idx] : '');

  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    const lineNum = i + 1;
    const rawDate = getIdx(row, mapping.dateColIndex);
    const rawDesc = getIdx(row, mapping.descColIndex);
    const rawMemo = getIdx(row, mapping.memoColIndex);

    const dateObj = parseDateStrict(rawDate, preferDMY);
    if (!dateObj) {
      skippedRows.push({ line: lineNum, reason: `Invalid date ("${rawDate}")`, raw: rawDesc });
      continue;
    }

    let cents = null;
    if (mapping.useSplitDebitCredit) {
      const d = parseMoneyToCents(getIdx(row, mapping.debitColIndex));
      const c = parseMoneyToCents(getIdx(row, mapping.creditColIndex));
      if (d !== null && d !== 0) cents = -Math.abs(d);
      else if (c !== null && c !== 0) cents = Math.abs(c);
      else if (d === 0 || c === 0) cents = 0;
    } else {
      cents = parseMoneyToCents(getIdx(row, mapping.amountColIndex));
    }

    if (cents === null) {
      skippedRows.push({ line: lineNum, reason: 'Missing or unparseable amount', raw: rawDesc });
      continue;
    }
    if (invertSign && cents !== 0) cents = -cents;

    if (mapping.balanceColIndex !== null && mapping.balanceColIndex !== undefined && mapping.balanceColIndex >= 0) {
      const balCents = parseMoneyToCents(getIdx(row, mapping.balanceColIndex));
      if (balCents !== null && dateObj.yyyymmdd >= endingBalanceDate) {
        endingBalanceDate = dateObj.yyyymmdd;
        endingBalanceCents = balCents;
      }
    }

    transactions.push({
      line: lineNum,
      date: dateObj.iso,
      dtPosted: dateObj.yyyymmdd,
      amountCents: cents,
      description: rawDesc || 'Bank Transaction',
      memo: rawMemo || '',
      checkNum: '',
      nativeId: '',
      currency
    });
  }

  return finalizePrecheck(profile, invertSign, false, transactions, skippedRows, warnings, currencies, endingBalanceCents, rawHeaders);
}

function finalizePrecheck(profile, invertSign, useGross, transactions, skippedRows, warnings, currencies, endingBalanceCents, detectedHeaders) {
  if (transactions.length === 0) {
    return {
      supported: false,
      canUseManualMapper: true,
      reason: `Matched ${profile.label}, but found 0 valid transaction rows (${skippedRows.length} rows skipped). Check your Date/Amount columns.`,
      profile,
      detectedHeaders: detectedHeaders || [],
      transactions: [],
      skippedRows,
      warnings
    };
  }

  if (currencies.size > 1) {
    const list = Array.from(currencies).join(', ');
    return {
      supported: false,
      canUseManualMapper: false,
      reason: `Mixed currencies detected (${list}). OFX/QBO requires a single currency per file. Filter your export to one currency before converting.`,
      profile,
      detectedHeaders: detectedHeaders || [],
      transactions: [],
      skippedRows,
      warnings
    };
  }

  let totalCreditsCents = 0;
  let totalDebitsCents = 0;
  let minDate = transactions[0].dtPosted;
  let maxDate = transactions[0].dtPosted;

  for (const tx of transactions) {
    if (tx.amountCents >= 0) totalCreditsCents += tx.amountCents;
    else totalDebitsCents += tx.amountCents;
    if (tx.dtPosted < minDate) minDate = tx.dtPosted;
    if (tx.dtPosted > maxDate) maxDate = tx.dtPosted;
  }

  return {
    supported: true,
    canUseManualMapper: true,
    profile,
    invertSign,
    useGross,
    currency: Array.from(currencies)[0] || 'USD',
    detectedEndingBalanceCents: endingBalanceCents,
    detectedHeaders: detectedHeaders || [],
    transactions,
    skippedRows,
    warnings,
    summary: {
      count: transactions.length,
      skippedCount: skippedRows.length,
      minDate,
      maxDate,
      totalCreditsCents,
      totalDebitsCents,
      netCents: totalCreditsCents + totalDebitsCents,
      totalCredits: formatCents(totalCreditsCents),
      totalDebits: formatCents(totalDebitsCents),
      net: formatCents(totalCreditsCents + totalDebitsCents)
    }
  };
}
