# Berix Ledger

A simple offline money tracker for business accounts, personal accounts and cash, styled in the Berix Systems brand.
It's plain HTML, CSS and JavaScript, with no build step. All data stays on the phone (browser storage). Nothing is sent anywhere.

## Files
| File | What it is |
|---|---|
| `index.html` | The page |
| `styles.css` | Berix brand styling (dark and light themes) |
| `app.js` | Core: accounts, transactions, Home, History, Reports, Settings |
| `plan.js` | Bills tab: recurring bills/income, debts & loans |
| `docs.js` | Docs tab: invoices & receipts, year-end pack, full backup/restore |
| `import.js` | Import scanned bills (.zip) and the Accept / Reject review screen |
| `security.js` | PIN lock, start-up |
| `db.js` | Document storage (IndexedDB), zip, image compression |
| `sw.js` | Service worker that makes the app work offline |
| `manifest.webmanifest` | App name, icons and colours, used for "Install" and the APK |
| `icons/` | App icons (cube-B mark) |
| `tools/make-icons.html` | Regenerates the PNG icons from `icons/logo.svg` |
| `tools/make_import_pack.py` | Turns a folder of scanned bills + `bills_summary.csv` into `berix-import.zip` |

## 1. Put it online (GitHub Pages, free)
1. On github.com, click **New repository**, name it `berix-ledger`, choose **Public**, then click **Create**.
2. Click **uploading an existing file** and drag in everything in this folder (including `icons/`, `tools/` and `.nojekyll`). Click **Commit**.
3. Open **Settings → Pages**. Under *Branch*, pick `main` and `/ (root)`, then click **Save**.
4. After about a minute the app is live at `https://<your-username>.github.io/berix-ledger/`.

## 2. Install on the Samsung
**Quickest way (no APK):** open the link in **Chrome** on the phone, tap **⋮**, then **Add to Home screen** and **Install**. It runs full-screen and works offline.

**As a real APK:**
1. Go to **https://www.pwabuilder.com** on your computer, paste the GitHub Pages link and click **Start**.
2. Click **Package for stores**, then **Android**, then **Generate package**. Download the zip.
3. Copy the `.apk` from the zip to your phone (USB, Google Drive or email).
4. On the phone, go to Settings → Apps → ⋮ → **Special access** → **Install unknown apps**. Allow **My Files** (or Drive or Chrome).
5. Tap the `.apk` and choose **Install**.
6. Keep the `signing.keystore` and `signing-key-info.txt` from the zip somewhere safe. You need them to build future versions.

## 3. Updating the app later
1. Edit the files on GitHub.
2. In `sw.js`, change `VERSION` (for example `v1.1.0` to `v1.1.1`). In `app.js`, change `APP_VERSION`.
3. Open the app twice. The first open downloads the update and the second open shows it.

You don't need to rebuild the APK for normal updates. The APK just opens the website.

## 4. Backups (important)
Your data lives only on the phone. In **Settings** (gear icon, top right), tap **Back up now** and save the .zip to Google Drive. It includes all documents. The app reminds you every 7 days by default.
**Restore backup** loads a backup file (.zip with documents, or older .json) onto a new phone.

## Year-end pack and Export everything (v1.3.1)

- **Year-end pack** (Docs or Reports → Year): every document of that year, filed by the date of the
  transaction it is linked to. Files you added but did not sort yet go in "4 Not sorted yet", so
  nothing is left out silently. Includes `Documents <year>.csv`, a list of which file belongs to
  which transaction.
- **Export everything** (Docs, bottom, or Settings → Backup): all years, every transaction, every
  document (also unsorted, waiting for review and rejected ones), balances, debts and recurring
  bills, in readable files. For checking everything on a computer. This is not a backup: to restore
  the app use the normal backup.

## Paying yourself a salary (v1.3)

Add → Transfer → from a business account to your personal account → pick **Salary**.
It is one entry: the money moves once, and reports count it as a business expense (Salaries)
and as your personal income (Salary). Pick **Owner draw** instead for money that is not salary
(it then counts as neither). Tap ↻ Monthly to get it in Bills every month.

## Importing scanned bills (v1.2)
1. On the PC, in the folder with `bills_summary.csv` and the `bills` folder:
   `pip install pypdf` (once), then `python make_import_pack.py --own "Your Company"`.
   It writes `berix-import.zip`: the PDFs, plus a title, short description, euro amount (ECB rate of the bill's date) and duplicate flags for each bill. Everything is read on the PC; only dates and currency codes go to the ECB rates service (`--no-rates` skips it).
2. Copy the zip to the phone. In the app: **Docs → Import bills**, choose which account each Gmail address belongs to, and check the **Balances start on** date.
3. **Review**: each bill has **Accept** (adds the expense or income with the PDF attached; offers to link to a matching transaction you already typed) and **Reject**. Likely duplicates (invoice + receipt of the same payment) are marked, and can be rejected in one tap. Importing the same zip again skips bills already imported.

**Balances start on** (Settings → Accounts): transactions dated before it count in Reports and profit but do not change balances, because your starting balances already include them. They show a REPORT ONLY tag.

## What's new in v1.1
- **Bills tab**: recurring bills and income (rent, salaries, subscriptions, loan payments). Due ones show on Home; paying one opens the add sheet pre-filled so you confirm the real amount with one tap. To make any expense repeat, tap **↻ Once** in the add sheet.
- **Debts & loans** (Bills tab): bank loans and personal debts, in both directions. Payments move money out of an account but are not counted as expenses. Home shows **You owe** and **Net worth**.
- **Docs tab**: one place for every invoice and receipt (PDFs and photos). You can add files, take a photo, or share from Gmail/Drive ("Share → Berix Ledger"). Each document can be linked to a transaction or turned into one.
- **Receipt on a transaction**: tap the paperclip in the add sheet.
- **Year-end pack**: one zip per year with all documents sorted into folders, a CSV of transactions and a summary listing which business transactions still lack a receipt.
- **Taxes paid**: log tax payments as an expense with category *Taxes* or *VAT* (or any category you mark as tax). They show as "Taxes paid" and "after tax", not as business expenses.
- **Client / vendor** and **original currency** on each transaction (tap **+ Details**). Reports → Year shows income by client.
- **PIN lock** (Settings) and **full backups including documents** (.zip). The reminder interval is your choice.
- **Long-press the app icon** for shortcuts: Add expense, Add income, Documents.

Note: "Share → Berix Ledger" from other apps appears once the app is installed. If you built the APK before v1.1, generate it again on PWABuilder to get it.

## How the money logic works
- **Income / Expense**: adds money to or takes money from one account.
- **Transfer (⇄)**: moves money between your own accounts (bank to cash, to Revolut, business to personal). It is **not** counted as income or expense. A transfer from a business account to a personal account or cash is labelled **Owner draw**.
- **Adjust**: open an account, tap **Adjust** and type the real balance from your bank app. The difference is recorded as an adjustment.
- **Business profit** = business income − business expenses for the selected month.
- Amounts are stored as whole cents, so there are no rounding errors.

## Quick phone test
1. Set starting balances.
2. Add an expense (for example 4,50 Food from Cash).
3. Do a transfer (Business 1 → Cash, 100). Check that the total doesn't change and Cash goes up.
4. Back up, delete all data, then restore the backup. Everything should come back.
5. Turn on airplane mode and open the app. It should still work.
