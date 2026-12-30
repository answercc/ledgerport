# LedgerPort — Offline Bank CSV to OFX 1.02 & QBO Converter

Live Zero-Upload Precheck Tool: **https://answercc.github.io/ledgerport/**

- **100% Local Processing**: Disconnect Wi-Fi to verify — zero bytes of your bank statement are ever uploaded.
- **9 Auto-Detected North American Bank & Processor Templates**: Chase (Checking & Credit), Bank of America (Checking with preamble skipping & Credit), Wells Fargo (Headerless 5-col CSV with explicit Checking/Credit Card routing), Capital One (Split Debit/Credit), American Express (Auto Sign Flip), PayPal (Pending filter + Net/Gross), Stripe (UTC dates + Net/Gross).
- **Universal Manual Column Mapper**: Works with any regional or custom CSV worldwide (including `DD/MM/YYYY` dates, split Debit/Credit columns, and `USD/CAD/GBP/AUD/EUR`).
- **Strict OFX 1.02 / Web Connect Output**: Windows `CRLF`, SGML entity escaping (`&amp;`, `&lt;`, `&gt;`), 14-digit noon timestamps (`YYYYMMDD120000`), ISO-4217 `<CURDEF>`, auto-extracted `<LEDGERBAL>`, exact integer-cent math, and deterministic SHA-256 `<FITID>` deduplication.

### Legal & Support
- [Privacy Policy (Data Not Collected)](https://answercc.github.io/ledgerport/privacy.html)
- [Support & Import Troubleshooting FAQ](https://answercc.github.io/ledgerport/support.html)
