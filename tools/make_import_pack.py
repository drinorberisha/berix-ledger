"""Build a Berix Ledger import pack (berix-import.zip) from scanned bills.

Input: a folder with bills_summary.csv (columns: account, date, vendor, amount, currency,
invoice_number, saved_file, subject, sender, gmail_link) and the files it points to.

Everything runs on this PC. The only network call is to the European Central Bank rates
service (api.frankfurter.dev) for currency conversion, and it sends only date ranges and
currency codes. Use --no-rates to skip it.

    python make_import_pack.py --folder C:\\path\\to\\Berix-Scanner --own "Your Company"

Needs: pip install pypdf   (optional: without it, paid/unpaid and line items are skipped)
"""
import argparse, csv, datetime as dt, hashlib, json, logging, os, re, sys, urllib.request, zipfile

logging.disable(logging.CRITICAL)
try:
    import pypdf
except ImportError:
    pypdf = None

SYM = {'USD': '$', 'EUR': '€', 'GBP': '£', 'SEK': 'SEK ', 'CHF': 'CHF '}
MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
SUFFIX = re.compile(r'[\s,]+(pte\.?\s*ltd\.?|ltd\.?|limited|gmbh|l\.?l\.?c\.?|inc\.?|shpk|sh\.p\.k\.?|s\.?a\.?|b\.?v\.?|ag|plc|co\.?|emea|ireland|europe)\b\.?', re.I)
CATS = [
    ('Software', r'supabase|anthropic|claude|openai|spline|midjourney|chatgpt|perplexity|framer|webflow|tms media|google cloud|google workspace|vercel|github|cursor|notion|figma|aws|amazon web|digitalocean|hetzner|cloudflare|namecheap|godaddy|adobe|microsoft|jetbrains|netlify|render\.com|heroku|zoom|slack|canva|apple|icloud|hostinger|resend|twilio|sentry|gjirafa'),
    ('Food', r'eatery|restaurant|food|pizza|burger|caf[eé]|wolt|glovo|yourdelivery|lieferando|bakery|kitchen|grill|sushi|bistro|kfc|mcdonald|taco|north wing|sach\b'),
    ('Fuel / Transport', r'eurowings|ryanair|wizz|airline|airways|lufthansa|austrian|easyjet|uber|bolt|taxi|flixbus|bahn|train|petrol|fuel|shell|parking'),
    ('Marketing', r'meta platforms|facebook|linkedin|google ads|tiktok|ads\b'),
    ('Bank fees / interest', r'bank fee|revolut|stripe fee|paypal fee'),
]


def money(x):
    try:
        return float(str(x).replace(',', '').strip())
    except ValueError:
        return None


def short_vendor(v):
    v = re.sub(r'\s+', ' ', v or '').strip()
    prev = None
    while prev != v:
        prev, v = v, SUFFIX.sub('', v).strip(' ,.')
    return v or 'Unknown'


def fmt_amt(a, cur):
    if a is None:
        return 'amount unknown'
    s = SYM.get(cur, (cur + ' ') if cur else '')
    return f'{s}{a:,.2f}'


def pdf_text(path):
    if not pypdf or not path.lower().endswith('.pdf'):
        return ''
    try:
        return '\n'.join((p.extract_text() or '') for p in pypdf.PdfReader(path).pages[:3])
    except Exception:
        return ''


def line_item(text):
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    for i, l in enumerate(lines):
        if re.match(r'^(description|items?|products?|services?)\b', l, re.I):
            for nx in lines[i + 1:i + 4]:
                if 3 < len(nx) < 90 and not re.match(r'^(qty|quantity|unit|amount|price|total)\b', nx, re.I):
                    nx = re.sub(r'(\s+(x\s?)?[-−]?[$€£]?\s?[\d.,]+%?(\s*[A-Z]{1,3})?)+$', '', nx).strip(' -–·')
                    nx = re.sub(r'\s*\b\d+%\s*[A-Z]?$', '', nx).strip()
                    return nx.replace('\ufffd', '–')[:70] or None
            break
    return None


def doc_kind(text, subject, name):
    t = (text + ' ' + subject + ' ' + name).lower()
    if re.search(r'credit note|refund|gutschrift', t): return 'Credit note'
    if re.search(r'\breceipt\b|amount paid|payment (received|successful)', t): return 'Receipt'
    if re.search(r'\binvoice\b|rechnung|fatur', t): return 'Invoice'
    if re.search(r'booking|reservation|itinerary|ticket', t): return 'Booking'
    if re.search(r'order', t): return 'Order'
    return 'Document'


def paid_status(text):
    t = text.lower()
    if re.search(r'amount paid|\bpaid on\b|payment (received|successful)|\bpaid\b(?! by)|bezahlt', t): return 'paid'
    if re.search(r'amount due|due (date|on|by)|\bunpaid\b|outstanding|pay by', t): return 'due'
    return 'unknown'


def guess_cat(vendor, subject):
    s = (vendor + ' ' + subject).lower()
    for cat, pat in CATS:
        if re.search(pat, s):
            return cat
    return 'Other'


def fetch_rates(cur, start, end):
    url = f'https://api.frankfurter.dev/v1/{start}..{end}?base={cur}&symbols=EUR'
    req = urllib.request.Request(url, headers={'User-Agent': 'berix-ledger-import'})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = json.load(r)
    return {d: v['EUR'] for d, v in data.get('rates', {}).items()}


def rate_on(rates, day):
    best = None
    for d in sorted(rates):
        if d <= day: best = d
        else: break
    return (rates[best], best) if best else (None, None)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--folder', default='.', help='folder holding bills_summary.csv')
    ap.add_argument('--csv', default='bills_summary.csv')
    ap.add_argument('--out', default='berix-import.zip')
    ap.add_argument('--own', action='append', default=[], help='your own company name(s): its invoices are suggested as income')
    ap.add_argument('--no-rates', action='store_true', help='do not fetch ECB exchange rates')
    a = ap.parse_args()
    os.chdir(a.folder)
    rows = list(csv.DictReader(open(a.csv, encoding='utf-8-sig')))
    accounts = {r['account'].strip().lower() for r in rows}
    own = [o.lower() for o in a.own]

    # one item per file (the same attachment can appear several times in an email)
    items, by_file = [], {}
    for r in rows:
        f = r['saved_file'].strip().replace('\\', '/')
        if f in by_file:
            by_file[f]['rows'] += 1
            continue
        if not os.path.isfile(f):
            print('  missing file, skipped:', f)
            continue
        date = r['date'].strip() if re.match(r'^\d{4}-\d{2}-\d{2}$', r['date'].strip()) else ''
        amount = money(r['amount'])
        cur = r['currency'].strip().upper()
        if amount is not None and not cur: cur = 'EUR'
        text = pdf_text(f)
        vendor = re.sub(r'\s+', ' ', r['vendor']).strip()
        subject = re.sub(r'\s+', ' ', r['subject']).strip().replace('\ufffd', '')
        sender = r['sender']
        sender_dom = (re.search(r'@([\w.-]+)', sender) or [None, ''])[1].lower()
        sender_addr = (re.search(r'[\w.+-]+@[\w.-]+', sender) or [''])[0].lower()
        kind_doc = doc_kind(text, subject, os.path.basename(f))
        is_own = any(o in vendor.lower() for o in own)
        issued = is_own and (sender_dom == 'gmail.com' or sender_addr in accounts)
        if is_own and not issued:  # you were the buyer: name the seller instead
            vendor = re.sub(r'\s*<.*?>', '', sender).strip().strip('"') or sender_dom or vendor
        kind = 'income' if issued or kind_doc == 'Credit note' or (amount is not None and amount < 0) else 'expense'
        cat = ('Client payment' if issued else 'Refund') if kind == 'income' else guess_cat(vendor, subject)
        item = {
            'id': hashlib.sha1(f.lower().encode()).hexdigest()[:12],
            'file': 'files/' + os.path.basename(f), 'name': os.path.basename(f),
            'account': r['account'].strip().lower(), 'date': date,
            'vendor': vendor, 'short': short_vendor(vendor),
            'amount': abs(amount) if amount is not None else None, 'currency': cur,
            'invNo': r['invoice_number'].strip(), 'subject': subject,
            'sender': re.sub(r'\s*<.*?>', '', sender).strip().strip('"') or sender_addr,
            'docKind': kind_doc, 'paid': paid_status(text) if kind_doc != 'Receipt' else 'paid',
            'item': line_item(text), 'kind': kind, 'issued': issued, 'cat': cat,
            'eur': None, 'rate': None, 'rateDate': None, 'rows': 1, 'dupOf': None, 'dupWhy': None,
        }
        by_file[f] = item
        items.append(item)

    # exchange rates (ECB via frankfurter.dev)
    for cur in sorted({i['currency'] for i in items if i['currency'] not in ('', 'EUR') and i['amount'] is not None and i['date']}):
        ds = sorted(i['date'] for i in items if i['currency'] == cur and i['date'])
        rates = {}
        if not a.no_rates:
            start = (dt.date.fromisoformat(ds[0]) - dt.timedelta(days=7)).isoformat()
            try:
                rates = fetch_rates(cur, start, ds[-1])
            except Exception as e:
                print(f'  could not fetch {cur} rates ({e}); enter euro amounts in the app')
        for i in items:
            if i['currency'] == cur and i['date'] and i['amount'] is not None:
                rate, rd = rate_on(rates, i['date'])
                if rate:
                    i.update(rate=rate, rateDate=rd, eur=round(i['amount'] * rate * 100))
    for i in items:
        if i['currency'] == 'EUR' and i['amount'] is not None:
            i['eur'] = round(i['amount'] * 100)

    # likely duplicates: same direction and amount, plus same vendor + date or same invoice number
    norm_inv = lambda v: re.sub(r'[^a-z0-9]', '', v.lower())
    parent = {i['id']: i['id'] for i in items}
    def find(x):
        while parent[x] != x: x = parent[x]
        return x
    groups = {}
    for i in items:
        for key in [('vad', i['kind'], i['short'].lower(), i['amount'], i['date'])] + ([('inv', i['kind'], norm_inv(i['invNo']), i['amount'])] if norm_inv(i['invNo']) else []):
            if None in key or '' in key[1:]: continue
            if key in groups: parent[find(i['id'])] = find(groups[key])
            else: groups[key] = i['id']
    clusters = {}
    for i in items: clusters.setdefault(find(i['id']), []).append(i)
    for members in clusters.values():
        if len(members) < 2: continue
        members.sort(key=lambda m: (m['docKind'] != 'Receipt', m['paid'] != 'paid', m['name']))
        p = members[0]
        for m in members[1:]:
            same_inv = m['invNo'] and norm_inv(m['invNo']) == norm_inv(p['invNo'])
            m['dupOf'] = p['id']
            m['dupWhy'] = 'same invoice number' if same_inv else 'same vendor, amount and date'

    # title + description
    for i in items:
        d = dt.date.fromisoformat(i['date']) if i['date'] else None
        when = f"{MONTHS[d.month - 1]} {d.year}" if d else 'no date'
        i['title'] = f"{i['short']} – {when} – {fmt_amt(i['amount'], i['currency'])}"
        what = (i['item'] or i['subject'] or '').rstrip(' .!:,')
        parts = [f"{i['docKind']} from {i['vendor']}" + (f" for {what}." if what else '.')]
        when_full = f"{d.day} {MONTHS[d.month - 1]} {d.year}" if d else 'an unknown date'
        if i['amount'] is None and not d:
            parts.append('Amount and date not found: check the PDF' + (f" (no. {i['invNo']})." if i['invNo'] else '.'))
        else:
            parts.append(f"{fmt_amt(i['amount'], i['currency'])} dated {when_full}" + (f", no. {i['invNo']}." if i['invNo'] else '.'))
        if i['issued']:
            parts.append('Invoice you issued: accept it when the client has paid.')
        elif i['docKind'] == 'Credit note':
            parts.append('Credit or refund: money back to you.')
        else:
            parts.append({'paid': 'Marked as paid.', 'due': 'Shows an amount due: check it was paid.', 'unknown': 'Payment status not shown.'}[i['paid']])
        if i['docKind'] in ('Booking', 'Order', 'Document') and i['amount'] is None:
            parts.append('Might not be a bill.')
        i['desc'] = ' '.join(parts)

    paths = {v['id']: k for k, v in by_file.items()}
    out = os.path.abspath(a.out)
    index = {'format': 'berix-bills', 'version': 1, 'createdAt': dt.datetime.now().isoformat(timespec='seconds'), 'items': items}
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED) as z:
        z.writestr('berix-import.json', json.dumps(index, ensure_ascii=False, indent=1))
        for i in items:
            z.write(paths[i['id']], i['file'])
    dups = sum(1 for i in items if i['dupOf'])
    noeur = sum(1 for i in items if i['eur'] is None)
    print(f"Wrote {out}\n  {len(rows)} rows -> {len(items)} documents ({len(rows) - len(items)} repeated attachments merged)")
    print(f"  {sum(1 for i in items if i['kind'] == 'income')} suggested as income, {dups} marked as likely duplicates, {noeur} need a euro amount typed in")
    print(f"  {os.path.getsize(out) / 1e6:.1f} MB. Copy it to your phone, then in Berix Ledger: Docs -> Import bills.")


if __name__ == '__main__':
    sys.exit(main())
