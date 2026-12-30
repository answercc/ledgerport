# LedgerPort — Offline Bank CSV to QuickBooks `.QBO` & `.OFX` Converter

**Live Offline App (Windows, Mac, Linux & Chromebook):** https://answercc.github.io/ledgerport/

Convert Chase, Bank of America, Wells Fargo, Capital One, American Express, PayPal, Stripe, and regional/international CSV statements (including European `;` semicolon delimiters, `1.234,56` comma decimals, and UTF-16/Windows-1252 files) into strictly validated `.QBO` (Web Connect) and `.OFX` 1.02 files — **100% locally in your browser with zero bank statement uploads**.

## Why LedgerPort?
- **Zero Cloud Uploads:** Disconnect Wi-Fi and test it — your CSV never leaves local browser memory.
- **9 Auto-Detected Templates + Universal Manual Column Mapper:** Handles BofA preamble rows, Wells Fargo headerless CSVs (with explicit Checking vs Credit Card container routing), Amex automatic sign flips, Capital One split Debit/Credit, and PayPal/Stripe Net vs Gross toggles.
- **Prevents QuickBooks OL-222 & OL-221 Errors:** Enforces Windows `CRLF`, SGML escaping (`&amp;`, `&lt;`, `&gt;`), `NAME` ≤32 chars, 14-digit noon timestamps (`YYYYMMDD120000`), strict ISO-4217 currency validation (fail-closed on mixed/invalid currencies), and deterministic SHA-256 `<FITID>` hashes.
- **Exact Integer-Cent Math:** Zero floating-point drift across full-year statements.
- **Free 20-Row Trial + Full-File Audit:** Inspect every transaction and test importing before unlocking unlimited rows ($29 one-time vs $199.99/year subscriptions).

*Independent file conversion utility — not affiliated with Intuit Inc., QuickBooks®, Quicken, Xero, or any bank.*
