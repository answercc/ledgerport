import { parseCSV } from './core/csvParser.js';
import { precheckAndNormalize, formatCents } from './core/bankProfiles.js';
import { generateQBO, validateQBO, sanitizeOfxText } from './core/qboGenerator.js';

const FREE_TRIAL_LIMIT = 10;

const SAMPLES = {
  chase_credit: `Transaction Date,Post Date,Description,Category,Type,Amount,Memo
12/01/2026,12/02/2026,"AT&T Mobility & Fiber — AutoPay",Bills & Utilities,Sale,-142.55,
12/02/2026,12/03/2026,"AMAZON MKTPL*2X99 & CO",Office,Sale,-84.99,Office supplies
12/03/2026,12/04/2026,"STARBUCKS STORE 0412",Food & Drink,Sale,-6.75,
12/03/2026,12/04/2026,"STARBUCKS STORE 0412",Food & Drink,Sale,-6.75,
12/05/2026,12/05/2026,"HOME DEPOT & GARDEN #0511",Supplies,Sale,-219.40,
12/06/2026,12/07/2026,"DELTA AIR LINES",Travel,Sale,-412.80,
12/07/2026,12/08/2026,"ADOBE CREATIVE CLOUD",Software,Sale,-59.99,
12/08/2026,12/09/2026,"USPS PO BOX RENEWAL",Shipping,Sale,-32.00,
12/09/2026,12/10/2026,"WHOLE FOODS & MARKET",Groceries,Sale,-118.25,
12/10/2026,12/11/2026,"ZOOM VIDEO COMM",Software,Sale,-15.99,
12/11/2026,12/12/2026,"AUTOMATIC PAYMENT - THANK YOU",,Payment,1200.00,
12/12/2026,12/13/2026,"FEDEX OFFICE PRINT",Supplies,Sale,-44.10,`,

  amex_credit: `Date,Description,Card Member,Account #,Amount,Extended Details,Reference
12/10/2026,"DELTA AIR LINES & CARGO",JANE DOE,-51001,412.80,"Flight ATL to SFO",320263480112233445
12/11/2026,"OFFICE DEPOT #2210",JANE DOE,-51001,89.45,"Printer toner",320263480112233446
12/12/2026,"AUTOPAY PAYMENT - THANK YOU",JANE DOE,-51001,-502.25,"Payment received",320263490112233447`,

  bofa_checking: `Description,,Summary Amt.
Beginning balance as of 12/01/2026,,"$4,000.00"
Total credits,,"$1,500.00"
Total debits,,"-$245.50"

Date,Description,Amount,Running Bal.
12/01/2026,Beginning balance as of 12/01/2026,,"4,000.00"
12/03/2026,"WHOLE FOODS & MARKET #102","-145.50","3,854.50"
12/04/2026,"STRIPE PAYOUT","1,500.00","5,354.50"
12/05/2026,"VERIZON WIRELESS","($100.00)","5,254.50"`,

  wells_fargo_bare: `"12/01/2026","-64.25","*","","TRADER JOE'S & WINE #18"
"12/02/2026","3200.00","*","","DIRECT DEPOSIT PAYROLL"
"12/03/2026","-450.00","*","1088","CHECK #1088"`,

  paypal_activity: `"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","From Email Address","To Email Address","Transaction ID"
"12/10/2026","09:12:00","PST","Acme Design & Print","Express Checkout Payment","Completed","USD","200.00","-6.28","193.72","buyer@acme.com","me@shop.com","9XY12345AB678901C"
"12/11/2026","11:00:00","PST","Pending Buyer","General Payment","Pending","USD","50.00","-1.75","48.25","wait@acme.com","me@shop.com","9XY99999ZZ000000P"
"12/12/2026","14:22:00","PST","DigitalOcean LLC","PreApproved Payment","Completed","USD","-24.00","0.00","-24.00","me@shop.com","billing@do.com","8AB54321CD987654E"`,

  unsupported: `Fecha,Concepto,Importe,Saldo
2026-12-01,Supermercado Central,-35.20,1000.00
2026-12-02,Transferencia Recibida,450.00,1450.00`
};

const state = {
  rawCsv: '',
  fileName: 'statement.csv',
  parsedRows: [],
  precheck: null,
  customInvert: undefined,
  useGross: false,
  accountTypeOverride: undefined,
  useManualMapper: false
};

const el = (id) => document.getElementById(id);

function moneyDisplay(cents, currency = 'USD') {
  const neg = cents < 0;
  const formatted = formatCents(Math.abs(cents));
  const [w, f] = formatted.split('.');
  const withCommas = w.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sym = currency === 'GBP' ? '£' : currency === 'EUR' ? '€' : '$';
  return `${neg ? '-' : ''}${sym}${withCommas}.${f}`;
}

function makeCell(text, className) {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function populateManualSelects(headers) {
  const ids = ['mapDateCol', 'mapDescCol', 'mapAmtCol', 'mapDebitCol', 'mapCreditCol'];
  ids.forEach((id, idx) => {
    const sel = el(id);
    if (!sel) return;
    sel.textContent = '';
    headers.forEach((h, colIdx) => {
      const opt = document.createElement('option');
      opt.value = String(colIdx);
      opt.textContent = `${colIdx + 1}: ${h || `Column ${colIdx + 1}`}`;
      sel.appendChild(opt);
    });
    const defIdx = Math.min(idx < 3 ? idx : Math.min(idx, headers.length - 1), Math.max(0, headers.length - 1));
    sel.value = String(defIdx);
  });
}

function getManualMapping() {
  return {
    headerRowIndex: 0,
    dateColIndex: parseInt(el('mapDateCol').value, 10) || 0,
    descColIndex: parseInt(el('mapDescCol').value, 10) || 1,
    amountColIndex: parseInt(el('mapAmtCol').value, 10) || 2,
    debitColIndex: parseInt(el('mapDebitCol').value, 10) || 2,
    creditColIndex: parseInt(el('mapCreditCol').value, 10) || 3,
    useSplitDebitCredit: Boolean(el('mapSplitCheck').checked),
    preferDMY: Boolean(el('mapDmyCheck').checked),
    currency: el('mapCurrency').value || 'USD',
    accountType: state.accountTypeOverride || 'CHECKING'
  };
}

function runPipeline() {
  if (!state.rawCsv) return;
  const rows = state.parsedRows;
  const pre = precheckAndNormalize(rows, {
    invertSign: state.customInvert,
    useGross: state.useGross,
    manualMapping: state.useManualMapper ? getManualMapping() : undefined
  });
  state.precheck = pre;

  if (!pre.supported) {
    el('auditPanel').classList.add('hidden');
    el('unsupportedBanner').classList.remove('hidden');
    el('unsupportedReason').textContent = pre.reason;
    const openBtn = el('openManualMapperBtn');
    if (openBtn) {
      openBtn.classList.toggle('hidden', !pre.canUseManualMapper || state.useManualMapper);
    }
    return;
  }

  el('unsupportedBanner').classList.add('hidden');
  el('auditPanel').classList.remove('hidden');

  const resolvedAccountType = state.accountTypeOverride || pre.profile.accountType || 'CHECKING';
  const isCreditCard = resolvedAccountType === 'CREDITCARD';

  el('accountTypeSelect').value = resolvedAccountType;
  el('invertSignToggle').checked = pre.invertSign;

  const grossWrap = el('grossToggleWrap');
  if (grossWrap) {
    if (pre.profile.grossCol) {
      grossWrap.classList.remove('hidden');
      el('useGrossToggle').checked = state.useGross;
    } else {
      grossWrap.classList.add('hidden');
    }
  }

  el('detectedBadge').textContent = `Verified: ${pre.profile.label}`;
  el('containerBadge').textContent = isCreditCard ? 'CREDITCARDMSGSRSV1' : `BANKMSGSRSV1 (${resolvedAccountType})`;
  const balTag = Number.isInteger(pre.detectedEndingBalanceCents)
    ? ` · Ending Bal ${moneyDisplay(pre.detectedEndingBalanceCents, pre.currency)}`
    : '';
  el('bidBadge').textContent = `INTU.BID ${pre.profile.defaultIntuBid}${balTag}`;

  if (pre.warnings.length > 0 || pre.skippedRows.length > 0) {
    const msgs = [...pre.warnings];
    if (pre.skippedRows.length > 0) {
      msgs.push(`Skipped ${pre.skippedRows.length} non-transaction row(s): ${pre.skippedRows.slice(0, 3).map((s) => `Line ${s.line} (${s.reason})`).join('; ')}`);
    }
    el('warningsBox').textContent = msgs.join(' | ');
    el('warningsBox').classList.remove('hidden');
  } else {
    el('warningsBox').classList.add('hidden');
  }

  el('kpiCount').textContent = String(pre.summary.count);
  el('kpiDates').textContent = `${pre.summary.minDate} → ${pre.summary.maxDate}`;
  el('kpiCredits').textContent = moneyDisplay(pre.summary.totalCreditsCents, pre.currency);
  el('kpiDebits').textContent = moneyDisplay(pre.summary.totalDebitsCents, pre.currency);
  el('kpiNet').textContent = moneyDisplay(pre.summary.netCents, pre.currency);

  const format = el('formatSelect').value;
  const acct = el('acctLast4Input').value.trim() || '1234';
  const gen = generateQBO(pre, {
    format,
    accountId: acct,
    accountType: resolvedAccountType,
    maxRows: FREE_TRIAL_LIMIT
  });
  const trialNet = pre.transactions.slice(0, gen.exportedCount).reduce((acc, t) => acc + t.amountCents, 0);
  const val = validateQBO(gen.content, {
    format,
    isCreditCard,
    count: gen.exportedCount,
    netCents: trialNet
  });

  el('validatorBar').textContent = val.valid
    ? `✅ Pre-Export Validator PASSED (${format.toUpperCase()}): Windows CRLF · 14-Digit Timestamps · SGML Escaped · ${val.stats.uniqueFitIds} Unique SHA-256 FITIDs · Exact Cents Verified`
    : `❌ Validator caught issues: ${val.errors.join('; ')}`;

  const tbody = el('txTableBody');
  tbody.textContent = '';
  const previewRows = pre.transactions.slice(0, 15);
  previewRows.forEach((tx, idx) => {
    const tr = document.createElement('tr');
    const amtClass = tx.amountCents >= 0 ? 'num pos' : 'num neg';
    tr.appendChild(makeCell(String(idx + 1)));
    tr.appendChild(makeCell(tx.date));
    tr.appendChild(makeCell(sanitizeOfxText(tx.description, 32)));
    tr.appendChild(makeCell(tx.memo ? sanitizeOfxText(tx.memo, 48) : '—', 'muted'));
    tr.appendChild(makeCell(moneyDisplay(tx.amountCents, pre.currency), amtClass));
    tbody.appendChild(tr);
  });

  el('tableFoot').textContent = pre.transactions.length > 15
    ? `Showing first 15 of ${pre.transactions.length} transactions.`
    : `Showing all ${pre.transactions.length} verified transactions.`;

  const ext = format.toUpperCase();
  const exportCount = Math.min(pre.transactions.length, FREE_TRIAL_LIMIT);
  el('exportTrialBtn').textContent = pre.transactions.length > FREE_TRIAL_LIMIT
    ? `Download Free ${exportCount}-Row Trial (.${ext})`
    : `Download All ${exportCount} Rows Free (.${ext})`;

  if (pre.transactions.length > FREE_TRIAL_LIMIT) {
    el('upgradeBox').classList.remove('hidden');
    el('exportNote').textContent = `Your file has ${pre.transactions.length} rows. Free web trial exports first ${FREE_TRIAL_LIMIT} rows so you can verify import first.`;
  } else {
    el('upgradeBox').classList.add('hidden');
    el('exportNote').textContent = '100% local download — test directly in your desktop or cloud accounting software.';
  }
}

function loadCsvText(text, name) {
  state.rawCsv = text;
  state.fileName = name;
  state.parsedRows = parseCSV(text);
  state.customInvert = undefined;
  state.useGross = false;
  state.accountTypeOverride = undefined;
  state.useManualMapper = false;
  el('manualMapperPanel').classList.add('hidden');
  if (state.parsedRows.length > 0) {
    populateManualSelects(state.parsedRows[0]);
  }
  runPipeline();
}

const dz = el('dropzone');
const fileInput = el('csvFileInput');

fileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => loadCsvText(String(reader.result || ''), file.name);
  reader.readAsText(file);
});

dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
dz.addEventListener('drop', (e) => {
  e.preventDefault();
  dz.classList.remove('dragover');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => loadCsvText(String(reader.result || ''), file.name);
  reader.readAsText(file);
});

document.querySelectorAll('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-sample');
    loadCsvText(SAMPLES[key], `${key}_sample.csv`);
  });
});

el('openManualMapperBtn').addEventListener('click', () => {
  state.useManualMapper = true;
  el('manualMapperPanel').classList.remove('hidden');
  runPipeline();
});

el('closeManualMapperBtn').addEventListener('click', () => {
  state.useManualMapper = false;
  el('manualMapperPanel').classList.add('hidden');
  runPipeline();
});

el('mapSplitCheck').addEventListener('change', (e) => {
  const split = e.target.checked;
  el('mapSingleAmtWrap').classList.toggle('hidden', split);
  el('mapDebitWrap').classList.toggle('hidden', !split);
  el('mapCreditWrap').classList.toggle('hidden', !split);
  runPipeline();
});

['mapDateCol', 'mapDescCol', 'mapAmtCol', 'mapDebitCol', 'mapCreditCol', 'mapCurrency', 'mapDmyCheck'].forEach((id) => {
  el(id).addEventListener('change', () => runPipeline());
});

el('accountTypeSelect').addEventListener('change', (e) => {
  state.accountTypeOverride = e.target.value;
  runPipeline();
});

el('invertSignToggle').addEventListener('change', (e) => {
  state.customInvert = e.target.checked;
  runPipeline();
});

if (el('useGrossToggle')) {
  el('useGrossToggle').addEventListener('change', (e) => {
    state.useGross = e.target.checked;
    runPipeline();
  });
}

el('formatSelect').addEventListener('change', () => runPipeline());
el('acctLast4Input').addEventListener('input', () => runPipeline());

el('exportTrialBtn').addEventListener('click', () => {
  if (!state.precheck || !state.precheck.supported) return;
  const format = el('formatSelect').value;
  const acct = el('acctLast4Input').value.trim() || '1234';
  const resolvedAccountType = state.accountTypeOverride || state.precheck.profile.accountType || 'CHECKING';
  const gen = generateQBO(state.precheck, {
    format,
    accountId: acct,
    accountType: resolvedAccountType,
    maxRows: FREE_TRIAL_LIMIT
  });
  const blob = new Blob([gen.content], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const base = state.fileName.replace(/\.csv$/i, '');
  a.href = url;
  a.download = `${base}_trial.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

el('notifyBtn').addEventListener('click', () => {
  const msg = el('notifyMsg');
  msg.textContent = 'LedgerPort v1.0 for macOS is currently in Mac App Store review. Use the free 10-row local browser precheck above anytime and bookmark this page for the App Store release link.';
  msg.classList.remove('hidden');
});

const params = new URLSearchParams(window.location.search);
const initSample = params.get('sample');
if (initSample && SAMPLES[initSample]) {
  loadCsvText(SAMPLES[initSample], `${initSample}_sample.csv`);
}
