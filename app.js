import { parseCSV, decodeCsvBuffer } from './core/csvParser.js';
import { precheckAndNormalize, formatCents } from './core/bankProfiles.js';
import { generateQBO, validateQBO, sanitizeOfxText } from './core/qboGenerator.js';

const FREE_TRIAL_LIMIT = 20;
const LICENSE_STORAGE_KEY = 'ledgerport_license_v2';
const REVALIDATE_INTERVAL_MS = 24 * 60 * 60 * 1000; // Silent re-check once every 24h when online

// Populated once custom domain + Creem.io Checkout + Cloudflare Worker are bound:
const CREEM_PERSONAL_CHECKOUT_URL = '';
const CREEM_TEAM_CHECKOUT_URL = '';
const LICENSE_API_URL = '';

function loadSavedLicense() {
  try {
    const raw = localStorage.getItem(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.key || !parsed.instanceId || !parsed.maskedKey) return null;
    // Require either a server-issued signed token or valid activation metadata
    if (parsed.valid !== true) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveLicense(obj) {
  activeLicense = obj;
  try {
    if (obj) localStorage.setItem(LICENSE_STORAGE_KEY, JSON.stringify(obj));
    else localStorage.removeItem(LICENSE_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors in restricted private tabs
  }
}

let activeLicense = loadSavedLicense();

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
12/12/2026,12/13/2026,"FEDEX OFFICE PRINT",Supplies,Sale,-44.10,
12/13/2026,12/14/2026,"COSTCO WHOLESALE #041",Supplies,Sale,-186.40,
12/14/2026,12/15/2026,"CLOUDFLARE REGISTRAR",Software,Sale,-10.44,
12/15/2026,12/16/2026,"UBER TRIP BUSINESS",Travel,Sale,-29.85,
12/16/2026,12/17/2026,"OFFICE DEPOT #2210",Office,Sale,-63.20,
12/17/2026,12/18/2026,"APPLE.COM/BILL",Software,Sale,-19.99,
12/18/2026,12/19/2026,"SHELL OIL 57442",Fuel,Sale,-52.10,
12/19/2026,12/20/2026,"LINKEDIN PREM",Marketing,Sale,-39.99,
12/20/2026,12/21/2026,"MAILCHIMP MONTHLY",Marketing,Sale,-45.00,
12/21/2026,12/22/2026,"VERIZON BUSINESS",Bills & Utilities,Sale,-98.50,
12/22/2026,12/23/2026,"STAPLES DIRECT",Office,Sale,-71.30,`,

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

  eu_semicolon: `Exported by EuroBank Online
Datum;Beschreibung;Betrag;Saldo
01/12/2026;REWE Supermarkt;-42,80;2.457,20
02/12/2026;Kundenrechnung #104;1.250,00;3.707,20`
};

const state = {
  rawCsv: '',
  fileName: 'statement.csv',
  parsedRows: [],
  precheck: null,
  customInvert: undefined,
  useGross: false,
  accountTypeOverride: undefined,
  useManualMapper: false,
  showAllRows: false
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

function populateHeaderRowSelect(rows) {
  const hdrSel = el('mapHeaderRow');
  if (!hdrSel) return;
  hdrSel.textContent = '';
  const maxCheck = Math.min(rows.length - 1, 15);
  let guessed = 0;
  for (let i = 0; i <= Math.max(0, maxCheck); i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    const preview = (rows[i] || []).slice(0, 4).join(' | ').slice(0, 42);
    opt.textContent = `Row ${i + 1}: ${preview || '(empty)'}`;
    hdrSel.appendChild(opt);
    if (guessed === 0 && (rows[i] || []).length >= 3) {
      guessed = i;
    }
  }
  hdrSel.value = String(guessed);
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

  const balSel = el('mapBalCol');
  if (balSel) {
    balSel.textContent = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '-1';
    noneOpt.textContent = '(None)';
    balSel.appendChild(noneOpt);
    headers.forEach((h, colIdx) => {
      const opt = document.createElement('option');
      opt.value = String(colIdx);
      opt.textContent = `${colIdx + 1}: ${h || `Column ${colIdx + 1}`}`;
      balSel.appendChild(opt);
    });
    // Auto-select obvious balance column if present
    const balIdx = headers.findIndex((h) => /bal|saldo|solde/i.test(String(h || '')));
    balSel.value = balIdx >= 0 ? String(balIdx) : '-1';
  }
}

function getManualMapping() {
  const headerRowIndex = parseInt(el('mapHeaderRow')?.value || '0', 10) || 0;
  const balVal = parseInt(el('mapBalCol')?.value || '-1', 10);
  return {
    headerRowIndex,
    dateColIndex: parseInt(el('mapDateCol').value, 10) || 0,
    descColIndex: parseInt(el('mapDescCol').value, 10) || 1,
    amountColIndex: parseInt(el('mapAmtCol').value, 10) || 2,
    debitColIndex: parseInt(el('mapDebitCol').value, 10) || 2,
    creditColIndex: parseInt(el('mapCreditCol').value, 10) || 3,
    balanceColIndex: balVal >= 0 ? balVal : undefined,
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

  const isUnlocked = Boolean(activeLicense && activeLicense.valid);
  const maxRows = isUnlocked ? 0 : FREE_TRIAL_LIMIT;

  const format = el('formatSelect').value;
  const acct = el('acctLast4Input').value.trim() || '1234';
  const gen = generateQBO(pre, {
    format,
    accountId: acct,
    accountType: resolvedAccountType,
    maxRows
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
  const visibleLimit = state.showAllRows ? Math.min(pre.transactions.length, 500) : 15;
  const previewRows = pre.transactions.slice(0, visibleLimit);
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

  const toggleAllBtn = el('toggleAllRowsBtn');
  if (pre.transactions.length > 15) {
    el('tableFoot').textContent = state.showAllRows
      ? `Showing ${previewRows.length} of ${pre.transactions.length} verified transactions.`
      : `Showing first 15 of ${pre.transactions.length} verified transactions.`;
    if (toggleAllBtn) {
      toggleAllBtn.classList.remove('hidden');
      toggleAllBtn.textContent = state.showAllRows
        ? 'Collapse Preview'
        : `Inspect All ${Math.min(pre.transactions.length, 500)} Rows`;
    }
  } else {
    el('tableFoot').textContent = `Showing all ${pre.transactions.length} verified transactions.`;
    if (toggleAllBtn) toggleAllBtn.classList.add('hidden');
  }

  const ext = format.toUpperCase();
  const exportCount = isUnlocked ? pre.transactions.length : Math.min(pre.transactions.length, FREE_TRIAL_LIMIT);
  el('exportTrialBtn').textContent = (!isUnlocked && pre.transactions.length > FREE_TRIAL_LIMIT)
    ? `Download Free ${exportCount}-Row Trial (.${ext})`
    : `Download All ${exportCount} Rows (.${ext})`;

  if (!isUnlocked && pre.transactions.length > FREE_TRIAL_LIMIT) {
    el('upgradeBox').classList.remove('hidden');
    el('exportNote').textContent = `Your file has ${pre.transactions.length} rows. Free trial exports first ${FREE_TRIAL_LIMIT} rows (balance set to 0.00 for safe format testing).`;
  } else {
    el('upgradeBox').classList.add('hidden');
    el('exportNote').textContent = isUnlocked
      ? `Lifetime License Active (${activeLicense.maskedKey}) — Unlimited rows unlocked 100% locally.`
      : '100% local download — test directly in QuickBooks, Quicken, or Xero.';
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
  state.showAllRows = false;
  el('manualMapperPanel').classList.add('hidden');
  if (state.parsedRows.length > 0) {
    populateHeaderRowSelect(state.parsedRows);
    const hdrIdx = parseInt(el('mapHeaderRow')?.value || '0', 10) || 0;
    populateManualSelects(state.parsedRows[hdrIdx] || state.parsedRows[0]);
  }
  runPipeline();
}

function handleSelectedFile(file) {
  if (!file) return;
  if (typeof file.arrayBuffer === 'function') {
    file.arrayBuffer().then((buf) => {
      loadCsvText(decodeCsvBuffer(buf), file.name);
    }).catch(() => {
      const reader = new FileReader();
      reader.onload = () => loadCsvText(String(reader.result || ''), file.name);
      reader.readAsText(file);
    });
  } else {
    const reader = new FileReader();
    reader.onload = () => loadCsvText(String(reader.result || ''), file.name);
    reader.readAsText(file);
  }
}

const dz = el('dropzone');
const fileInput = el('csvFileInput');

fileInput.addEventListener('change', (e) => {
  handleSelectedFile(e.target.files && e.target.files[0]);
});

dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
dz.addEventListener('drop', (e) => {
  e.preventDefault();
  dz.classList.remove('dragover');
  handleSelectedFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
});

document.querySelectorAll('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-sample');
    loadCsvText(SAMPLES[key], `${key}_sample.csv`);
  });
});

if (el('toggleAllRowsBtn')) {
  el('toggleAllRowsBtn').addEventListener('click', () => {
    state.showAllRows = !state.showAllRows;
    runPipeline();
  });
}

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

if (el('mapHeaderRow')) {
  el('mapHeaderRow').addEventListener('change', () => {
    const hdrIdx = parseInt(el('mapHeaderRow').value, 10) || 0;
    if (state.parsedRows[hdrIdx]) {
      populateManualSelects(state.parsedRows[hdrIdx]);
    }
    runPipeline();
  });
}

el('mapSplitCheck').addEventListener('change', (e) => {
  const split = e.target.checked;
  el('mapSingleAmtWrap').classList.toggle('hidden', split);
  el('mapDebitWrap').classList.toggle('hidden', !split);
  el('mapCreditWrap').classList.toggle('hidden', !split);
  runPipeline();
});

['mapDateCol', 'mapDescCol', 'mapAmtCol', 'mapDebitCol', 'mapCreditCol', 'mapBalCol', 'mapCurrency', 'mapDmyCheck'].forEach((id) => {
  const node = el(id);
  if (node) node.addEventListener('change', () => runPipeline());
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
  const isUnlocked = Boolean(activeLicense && activeLicense.valid);
  const gen = generateQBO(state.precheck, {
    format,
    accountId: acct,
    accountType: resolvedAccountType,
    maxRows: isUnlocked ? 0 : FREE_TRIAL_LIMIT
  });
  const blob = new Blob([gen.content], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const base = state.fileName.replace(/\.(csv|tsv|txt)$/i, '');
  a.href = url;
  a.download = `${base}${gen.truncated ? `_trial${FREE_TRIAL_LIMIT}` : '_converted'}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

function refreshLicenseUI() {
  const statusEl = el('licenseStatusMsg');
  const tagEl = el('licenseBadgeTag');
  const deactBtn = el('deactivateKeyBtn');
  if (activeLicense && activeLicense.valid) {
    if (tagEl) tagEl.textContent = `Lifetime Unlocked (${activeLicense.maskedKey})`;
    if (statusEl) {
      statusEl.textContent = `Active License (${activeLicense.maskedKey}) — Unlimited conversions unlocked locally on this browser.`;
      statusEl.classList.remove('hidden');
    }
    if (deactBtn) deactBtn.classList.remove('hidden');
  } else {
    if (tagEl) tagEl.textContent = 'Personal Lifetime · Up to 3 Devices';
    if (deactBtn) deactBtn.classList.add('hidden');
  }
}

async function silentRevalidateIfDue() {
  if (!activeLicense || !activeLicense.valid || !LICENSE_API_URL || !navigator.onLine) return;
  const last = Number(activeLicense.lastValidatedAt || 0);
  if (Date.now() - last < REVALIDATE_INTERVAL_MS) return;
  try {
    const res = await fetch(`${LICENSE_API_URL}/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: activeLicense.key, instance_id: activeLicense.instanceId })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.valid) {
      saveLicense({
        ...activeLicense,
        signedToken: data.signedToken || activeLicense.signedToken,
        lastValidatedAt: Date.now()
      });
    } else if (res.status === 400 || res.status === 404) {
      // License refunded or deactivated upstream
      saveLicense(null);
      refreshLicenseUI();
      runPipeline();
    }
  } catch {
    // Offline grace: do not lock out legitimate offline users when network is down
  }
}

function handleCheckoutClick(checkoutUrl, tierLabel) {
  if (checkoutUrl) {
    window.open(checkoutUrl, '_blank', 'noopener');
  } else {
    const msg = el('notifyMsg');
    msg.textContent = `${tierLabel} checkout is being connected to Creem.io now. Use the free ${FREE_TRIAL_LIMIT}-row offline converter above to verify your bank CSVs today!`;
    msg.classList.remove('hidden');
  }
}

if (el('buyLicenseBtn')) {
  el('buyLicenseBtn').addEventListener('click', () => handleCheckoutClick(CREEM_PERSONAL_CHECKOUT_URL, 'Personal Lifetime ($29)'));
}
if (el('buyTeamLicenseBtn')) {
  el('buyTeamLicenseBtn').addEventListener('click', () => handleCheckoutClick(CREEM_TEAM_CHECKOUT_URL, 'Bookkeeper Pro ($59)'));
}

if (el('activateKeyBtn')) {
  el('activateKeyBtn').addEventListener('click', async () => {
    const key = (el('licenseKeyInput')?.value || '').trim();
    const statusEl = el('licenseStatusMsg');
    if (key.length < 8) {
      statusEl.textContent = 'Please enter a valid Lifetime License Key.';
      statusEl.classList.remove('hidden');
      return;
    }
    if (!LICENSE_API_URL) {
      statusEl.textContent = 'Online license activation endpoint is being connected — check back shortly.';
      statusEl.classList.remove('hidden');
      return;
    }
    statusEl.textContent = 'Verifying license key…';
    statusEl.classList.remove('hidden');
    try {
      const res = await fetch(`${LICENSE_API_URL}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, instance_name: 'LedgerPort Browser' })
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        saveLicense({
          valid: true,
          key,
          maskedKey: data.maskedKey || `${key.slice(0, 4)}••••`,
          instanceId: data.instanceId || '',
          signedToken: data.signedToken || null,
          lastValidatedAt: Date.now()
        });
        if (el('licenseKeyInput')) el('licenseKeyInput').value = '';
        refreshLicenseUI();
        runPipeline();
      } else {
        statusEl.textContent = data.error || 'License key could not be verified.';
      }
    } catch {
      statusEl.textContent = 'Could not reach license server. Please check your connection and try again.';
    }
  });
}

if (el('deactivateKeyBtn')) {
  el('deactivateKeyBtn').addEventListener('click', async () => {
    if (!activeLicense) return;
    const statusEl = el('licenseStatusMsg');
    if (LICENSE_API_URL && activeLicense.key && activeLicense.instanceId) {
      statusEl.textContent = 'Releasing device slot…';
      statusEl.classList.remove('hidden');
      try {
        await fetch(`${LICENSE_API_URL}/deactivate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: activeLicense.key, instance_id: activeLicense.instanceId })
        });
      } catch {
        // Still clear local state even if offline
      }
    }
    saveLicense(null);
    refreshLicenseUI();
    statusEl.textContent = 'License deactivated on this browser. You can now activate it on another device.';
    statusEl.classList.remove('hidden');
    runPipeline();
  });
}

refreshLicenseUI();
silentRevalidateIfDue();

const params = new URLSearchParams(window.location.search);
const initSample = params.get('sample');
if (initSample && SAMPLES[initSample]) {
  loadCsvText(SAMPLES[initSample], `${initSample}_sample.csv`);
}
