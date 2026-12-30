#!/usr/bin/env python3
"""Build the dictionary data the app ships with.

    python3 tools/build_data.py GCIDE_CHECKOUT WORDNET_CHECKOUT

Reads GCIDE (Webster's 1913 plus later additions, which are dropped) and Open
English WordNet (used only for words the 1913 dictionary does not have), and
writes site/data/<version>/ plus site/data/index.bin. See README.md for where
to get the sources. Needs PyYAML.
"""
import collections, glob, gzip, hashlib, html, itertools, json, multiprocessing, os, re, shutil, sys, unicodedata

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'data')
SHARD_BYTES = 220_000   # uncompressed; roughly 60 KB each on the wire

# ---------------------------------------------------------------- characters

COMBINING = {
    'acute': '\u0301', 'grave': '\u0300', 'cir': '\u0302', 'circ': '\u0302',
    'um': '\u0308', 'mac': '\u0304', 'cr': '\u0306', 'til': '\u0303',
    'dot': '\u0307', 'sdot': '\u0323', 'dd': '\u0324', 'ring': '\u030a',
    'car': '\u030c', 'caron': '\u030c', 'ced': '\u0327', 'sl': '\u0304\u030d',
    'sm': '\u0331', 'smac': '\u0304', 'rev': '\u0306',
}
SYMBOLS = {
    'br': '\n', 'colbreak': ' ', 'colret': '\n', '?': '\ufffd', 'ldquo': '“', 'rdquo': '”',
    'ldqo': '“', 'rdqo': '”', 'lsquo': '‘', 'rsquo': '’', 'hand': '☞ ', 'ae': 'æ', 'AE': 'Æ',
    'oe': 'œ', 'OE': 'Œ', 'edh': 'ð', 'EDH': 'Ð', 'thorn': 'þ', 'yogh': 'ȝ', 'root': '√',
    'cuberoot': '∛', 'or': 'or', 'and': 'and', 'th': 't̶h', 'deg': '°', 'sect': '§', 'para': '¶',
    'prime': '′', 'min': '′', 'bprime': '′', 'Prime': '″', 'sec': '″', 'pound': '£', 'bar': '|',
    'flat': '♭', 'sharp': '♯', 'natural': '♮', 'cre': '˘', 'ssmile': '˘', 'breve': '˘',
    'times': '×', 'div': '÷', 'divide': '÷', 'divby': '÷', 'rarr': '→', 'middot': '·', 'mdot': '·',
    'nbsp': ' ', 'mdash': '—', 'dagger': '†', 'Dagger': '‡', 'gt': '>', 'lt': '<', 'schwa': 'ə',
    'als': 'ʼ', 'asper': '῾', 'spasp': '῾', 'umlaut': '¨', 'digamma': 'ϝ', 'sigmat': 'ς',
    'nabla': '∇', 'dele': '₰', 'asterism': '⁂', 'iques': '¿', 'ounceap': '℥', 'male': '♂',
    'mercury': '☿', 'Jupiter': '♃', 'Sun': '☉', 'filig': 'fi', 'fllig': 'fl', 'ffllig': 'ffl',
    'lbrace2': '{', 'rbrace2': '}', 'integral2l': '∫', 'pause': '𝄐', 'libra': '♎', 'taurus': '♉',
    'pisces': '♓', 'sagittarius': '♐', 'scorpio': '♏', 'Aries': '♈', 'Taurus': '♉', 'Cancer': '♋',
    'Leo': '♌', 'Virgo': '♍', 'Libra': '♎', 'Scorpio': '♏', 'Sagittarius': '♐', 'Capricorn': '♑',
    'Aquarius': '♒', 'Pisces': '♓', 'ait': 'a', 'eit': 'e', 'iit': 'i', 'oit': 'o', 'uit': 'u',
    'isl': 'ī̍', 'astascending': '☊', '8star': '✴', 'dot': '˙', 'sb': '', 'ect': '', 'tsdo': 'ṭ', 'ai': 'ai',
}
GREEK_NAMES = {n: chr(0x3b1 + i) for i, n in enumerate(
    'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho '
    'finalsigma sigma tau upsilon phi chi psi omega'.split())}
GREEK_NAMES.update({n.upper(): c.upper() for n, c in list(GREEK_NAMES.items())})

unknown = collections.Counter()

def entity(name):
    if name in SYMBOLS:
        return SYMBOLS[name]
    if name in GREEK_NAMES:
        return GREEK_NAMES[name]
    m = re.fullmatch(r'frac(\d+)x(\d+)|frac(\d)(\d+)', name)
    if m:
        a, b = (m[1], m[2]) if m[1] else (m[3], m[4])
        return f'{a}⁄{b}'
    m = re.fullmatch(r'(ae|oe|oo|[A-Za-z])([a-z]+)', name)
    if m and m[2] in COMBINING:
        base = {'ae': 'æ', 'oe': 'œ'}.get(m[1], m[1])
        mark = COMBINING[m[2]]
        if base == 'oo':                       # one mark spanning both letters
            wide = {'\u0304': '\u035e', '\u0306': '\u035d'}.get(mark, mark)
            return 'o' + wide + 'o'
        return unicodedata.normalize('NFC', base + mark)
    unknown[name] += 1
    return ''

ROMAN = dict(zip('abgdezhqiklmnxoprstyfwu', 'αβγδεζηθικλμνξοπρστυφωυ'))
ROMAN['j'] = 'ι'; ROMAN['v'] = 'υ'

def greek(s):
    """Turn GCIDE's romanised Greek ('a`bax) back into Greek letters (ἄβαξ)."""
    out, pending, i = [], '', 0
    after = {'`': '\u0301', '~': '\u0300', '^': '\u0342', ',': '\u0345', ':': '\u0308'}
    while i < len(s):
        c, two = s[i], s[i:i + 2].lower()
        if c in '\'"':
            pending = '\u0313' if c == "'" else '\u0314'
        elif c in after and out and out[-1][-1:].isalpha() | (out[-1][-1:] > '\u0300'):
            out[-1] += after[c]
        elif two in ('ch', 'ps', 'th'):
            g = {'ch': 'χ', 'ps': 'ψ', 'th': 'θ'}[two]
            out.append((g.upper() if c.isupper() else g) + pending)
            pending = ''; i += 1
        elif c.lower() in ROMAN:
            # A breathing on a diphthong is typed before it but sits on the second vowel.
            g = ROMAN[c.lower()]
            out.append((g.upper() if c.isupper() else g) + pending)
            pending = ''
        else:
            out.append(c)
        i += 1
    text = ''.join(out)
    text = re.sub(r'([αεοηυωΑΕΟ])([\u0313\u0314])([ιυ])(?!\u0308)', r'\1\3\2', text)
    text = unicodedata.normalize('NFC', text)
    return re.sub(r'σ(?![\w\u0300-\u036f-])', 'ς', text)

def greek_words(s):
    # A few words mix named letters (<digamma/) into the romanised text.
    return ''.join(entity(x[1:-1]) if x.startswith('<') else greek(x) for x in re.split(r'(<[^<>/]+/)', s))

# --------------------------------------------------------------- 1913 markup

# GCIDE tag -> (html tag, class). Anything else is dropped and its text kept.
TAGS = {
    'def': ('span', 'd'), 'cd': ('span', 'd'), 'pos': ('i', 'pos'), 'ets': ('i', ''),
    'fld': ('i', 'fld'), 'mark': ('span', 'mark'), 'sn': ('b', 'sn'), 'sd': ('i', 'sd'),
    'ety': ('div', 'ety'), 'q': ('div', 'q'), 'qau': ('cite', ''), 'au': ('cite', ''),
    'b': ('b', ''), 'col': ('b', ''), 'mcol': ('b', ''), 'wf': ('b', ''), 'conjf': ('b', ''), 'adjf': ('b', ''),
    'plw': ('b', ''), 'decf': ('b', ''), 'singw': ('b', ''), 'asp': ('b', ''), 'cs': ('div', 'cs'),
    'note': ('div', 'note'), 'syn': ('div', 'syn'), 'usage': ('div', 'syn'), 'er': ('a', ''),
    'cref': ('a', ''), 'ex': ('i', ''), 'xex': ('i', ''), 'qex': ('i', ''), 'it': ('i', ''),
    'i': ('i', ''), 'spn': ('i', ''), 'altname': ('i', ''), 'stype': ('i', ''), 'sig': ('i', ''),
    'contr': ('i', ''), 'ant': ('i', ''), 'universbold': ('b', ''), 'bold': ('b', ''),
    'sub': ('sub', ''), 'subs': ('sub', ''), 'sup': ('sup', ''), 'sups': ('sup', ''),
    'supr': ('sup', ''), 'pr': ('span', 'pr'), 'hw': ('b', 'hw'), 'chform': ('span', 'chem'),
    'tr': ('div', ''), 'row': ('div', ''), 'item': ('div', ''),
}
TOKEN = re.compile(r'<(/?)([A-Za-z0-9*]+)>|<([^<>\s/]{1,14})/|([^<]+)|(<)')

def plain(s):
    """Markup to bare text, for index terms."""
    s = re.sub(r'<([^<>\s/]{1,14})/', lambda m: entity(m[1]), s)
    s = re.sub(r'</?[A-Za-z0-9*]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip()

def headword(s):
    """Syllables and stress: Sub*lime" -> Sub·lime′ (bold prime = main stress)."""
    return (s.replace('*', '·').replace('"', '<b class="st">′</b>').replace('`', '<span class="st">′</span>'))

def render(src):
    src = re.sub(r'<root/\s*\d+(<it>\w</it>)?\.?', '', src)          # refs to an absent appendix
    src = re.sub(r'<grk>(.*?)</grk>', lambda m: greek_words(m[1]), src)
    src = re.sub(r'\[?\s*(<source>.*?</source>[\s+]*)+\]?', '', src, flags=re.S)
    # Unreadable pronunciations were typed as "?"; showing them helps nobody.
    src = re.sub(r'<pr>((?!</pr>).)*\?((?!</pr>).)*</pr>\s*', '', src, flags=re.S)
    src = re.sub(r'<rj>|</rj>', ' ', src)
    src = re.sub(r'<[A-Za-z]+\s[^<>]*=[^<>]*>', '', src)               # stray HTML links and tables
    src = src.replace('</rdquo/', '<rdquo/')
    out, stack = [], []
    for m in TOKEN.finditer(src):
        close, tag, ent, text, lt = m.groups()
        if tag:
            if tag not in TAGS:
                continue
            el, cls = TAGS[tag]
            if not close:
                stack.append(tag)
                out.append(f'<{el} class="{cls}">' if cls else f'<{el}>')
            elif tag in stack:
                while True:                    # also closes anything left open inside
                    t = stack.pop()
                    out.append(f'</{TAGS[t][0]}>')
                    if t == tag:
                        break
        else:
            s = html.escape(entity(ent) if ent else text or lt, quote=False)
            if 'hw' in stack or 'pr' in stack:
                s = headword(s)
            elif 'chform' in stack:
                s = re.sub(r'(?<=[A-Za-z)])(\d+)', r'<sub>\1</sub>', s)
            else:
                s = s.replace(' -- ', ' — ').replace('--', '—')
            if 'q' not in stack:
                s = s.replace('\n', ' ')
            out.append(s)
    while stack:
        out.append(f'</{TAGS[stack.pop()][0]}>')
    h = re.sub('\ufffd+', '…', ''.join(out))       # letters the transcribers could not read
    h = h.replace('||', '‖ ').replace('<b><b>', '<b>').replace('</b></b>', '</b>') if 'class="hw"' not in h \
        else h.replace('||', '‖ ')
    h = re.sub(r'[ \t]+', ' ', h)
    h = re.sub(r'\s*\n\s*', '\n', h)
    h = re.sub(r'\s+(</div>)', r'\1', h).strip()
    h = re.sub(r'(<div class="q">)\s+', r'\1', h)
    h = re.sub(r'(<div class="q">(?:(?!</?div).)*)</div>\s*(<cite>.*?</cite>)', r'\1 \2</div>', h, flags=re.S)
    h = re.sub(r'(</b>|</span>|</i>) ([,;.])', r'\1\2', h)
    return h.replace('\n', '<br>')

def split_head(p):
    """Separate the headword line and etymology from the first definition."""
    m = re.search(r'(?:(?:<fld>(?:(?!</fld>).)*</fld>|<mark>(?:(?!</mark>).)*</mark>|<sd>(?:(?!</sd>).)*</sd>)'
                  r'[\s,.;:]*)*<(?:sn|def|cd)>', p, re.S)
    return (p[:m.start()], p[m.start():]) if m else (p, '')

def key(s):
    """Search key. site/js/search.js has the same function: keep them in step."""
    s = s.replace('æ', 'ae').replace('Æ', 'ae').replace('œ', 'oe').replace('Œ', 'oe').replace('’', "'")
    s = unicodedata.normalize('NFD', s)
    s = re.sub(r'[\u0300-\u036f]', '', s).lower()
    return re.sub(r'[\s\-_]+', ' ', s).strip()

BOOK = {'1913 Webster', 'Webster 1913 Suppl.'}
FORM_TAGS = re.compile(r'<(plw|conjf|adjf|decf|singw|asp|wf|col|mcol)>(.*?)</\1>', re.S)

def split_word_list(p):
    """The book lists some 2,000 self-explanatory un- words in a few huge paragraphs."""
    if p.count('<hw>') <= 20:
        return [p]
    return [f'<ent>{w}</ent><br/{LISTED}<hw>{w}</hw> {d} [<source>1913 Webster</source>]'
            for w, d in re.findall(r'<hw>(.*?)</hw>\s*(<def>.*?</def>)', p, re.S)]

LISTED = '<listed>'   # marks an entry that only points elsewhere, e.g. "Undeniable: See deniable."

def read_webster(root):
    entries = collections.OrderedDict()   # key -> {'d': display, 'h': [html]}
    forms = collections.defaultdict(dict) # key -> {target display: 1}
    form_names = {}
    dropped = kept = 0
    for path in sorted(glob.glob(os.path.join(root, 'cide', 'cide.?'))):
        text = open(path, encoding='latin-1').read()
        text = re.sub(r'<--(?:(?!<--).)*?-->', '', text, flags=re.S)
        current, head_missing = None, None
        for p in itertools.chain.from_iterable(map(split_word_list, re.findall(r'<p>(.*?)</p>', text, re.S))):
            if '<centered>' in p or not p.strip():
                continue
            sources = set(re.findall(r'<source>(.*?)</source>', p))
            ents = [plain(e) for e in re.findall(r'<ent>(.*?)</ent>', p, re.S)]
            hws = re.findall(r'<hw>(.*?)</hw>', p, re.S)
            # Unsourced paragraphs under a headword typeset the 1913 way are from the book.
            from_book = bool(sources & BOOK) or (not sources and (
                any(re.search(r'[*"`]', h) for h in hws) if ents else current is not None))
            listed = LISTED in p
            p = re.sub(r'<ent>.*?</ent>(<br/)?', '', p, flags=re.S).strip()
            if ents:
                current = None
                head_missing = None if from_book else (ents, p)
            if not from_book:
                dropped += 1
                continue
            kept += 1
            if not ents and current is None:
                if not head_missing:
                    continue
                # The entry's opening paragraph was a later addition: keep only its headword.
                ents, first = head_missing
                head_missing = None
                m = re.match(r'(.*?</hw>.*?(?:</pos>|$))', first, re.S)
                block = {'head': render(m[1] if m else first[:0]), 'body': []}
                start = True
            elif ents:
                head, rest = split_head(p)
                block = {'head': render(head), 'body': []}
                p, start = rest, True
            else:
                start = False
            if start:
                current = (block, ents)
                k = key(ents[0])
                e = entries.setdefault(k, {'d': ents[0], 'b': [], 'listed': True})
                e['b'].append(block)
                e['listed'] &= listed
                for e in ents[1:]:
                    if key(e) != k:
                        forms[key(e)][ents[0]] = 1
                        form_names.setdefault(key(e), e)
            block, names = current
            # Senses sharing a paragraph each get their own line.
            for part in re.split(r'(?=<sn>)', p):
                h = render(part)
                if re.sub(r'<[^>]+>|[\s.,;]', '', h):
                    block['body'].append(h)
            for _, f in FORM_TAGS.findall(p):
                add_form(forms, form_names, f, names[0])
            for f in re.findall(r'<b>(.*?)</b>', block['head']) if ents else ():
                add_form(forms, form_names, html.unescape(f), names[0])
    print(f'1913: kept {kept} paragraphs, dropped {dropped} later additions')
    return entries, forms, form_names

def add_form(forms, names, f, target):
    f = plain(f).strip(' .,;')
    k = key(f)
    if 1 < len(k) < 50 and k != key(target) and re.fullmatch(r"[\w' .&]+", k):
        forms[k][target] = 1
        names.setdefault(k, f)

def webster_html(e):
    out = []
    for b in e['b']:
        body = ''.join(f'<div class="s">{h}</div>' if not h.startswith('<div') else h for h in b['body'])
        out.append(f'<section><header>{b["head"]}</header>{body}</section>')
    return ''.join(out)

# ------------------------------------------------------------------- WordNet

POS = {'n': 'noun', 'v': 'verb', 'a': 'adjective', 's': 'adjective', 'r': 'adverb'}

def load_yaml(path):
    import yaml
    with open(path, encoding='utf-8') as f:
        return yaml.load(f, Loader=getattr(yaml, 'CSafeLoader', yaml.SafeLoader))

def read_wordnet(root):
    src = os.path.join(root, 'src', 'yaml')
    synsets, lemmas = {}, []
    paths = sorted(glob.glob(os.path.join(src, '*.yaml')))
    with multiprocessing.Pool() as pool:
        for path, data in zip(paths, pool.imap(load_yaml, paths)):
            base = os.path.basename(path)
            if base.startswith('entries-'):
                lemmas += data.items()
            elif re.match(r'(noun|verb|adj|adv)\.', base):
                synsets.update(data)
    out = {}
    senses = collections.Counter()
    for lemma, by_pos in lemmas:
        lemma = str(lemma)
        groups = []
        for pos, info in by_pos.items():
            rows = []
            for s in info.get('sense', []):
                syn = synsets.get(s['synset'])
                if not syn:
                    continue
                h = '; '.join(html.escape(d, quote=False) for d in syn.get('definition', []))
                h = f'<span class="d">{h}</span>'
                for ex in syn.get('example', []):
                    ex = ex.get('text', '') if isinstance(ex, dict) else str(ex)
                    h += f'<div class="q">{html.escape(ex.strip(chr(34)), quote=False)}</div>'
                also = [str(w) for w in syn.get('members', []) if str(w) != lemma]
                if also:
                    h += '<div class="syn"><b>Syn.</b> — ' + ', '.join(
                        f'<a>{html.escape(w, quote=False)}</a>' for w in also) + '</div>'
                rows.append(h)
            if not rows:
                continue
            senses[key(lemma)] += len(rows)
            ipa = next((p['value'] for p in info.get('pronunciation', []) if p.get('value')), '')
            ipa = f' <span class="pr">/{html.escape(ipa, quote=False)}/</span>' if ipa else ''
            body = ''.join(f'<div class="s">{f"<b class=sn>{i}.</b> " if len(rows) > 1 else ""}{r}</div>'
                           for i, r in enumerate(rows, 1))
            name = html.escape(lemma, quote=False)
            groups.append(f'<section><header><b class="hw">{name}</b>{ipa} <i class="pos">{POS.get(pos[0], pos)}</i></header>{body}</section>')
        if groups:
            e = out.setdefault(key(lemma), {'d': lemma, 'h': ''})
            e['h'] += ''.join(groups)
    return out, senses

# -------------------------------------------------------------------- output

def pack(data):
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
    return gzip.compress(raw, 9, mtime=0)

def shards(items, prefix):
    """items: sorted [(key, html)] -> ({file name: bytes}, [index of each shard's first word])"""
    files, starts, chunk, size = {}, [], [], 0
    def flush():
        if chunk:
            files[f'{prefix}{len(starts) - 1:03d}.bin'] = pack(chunk)
    for i, (_, h) in enumerate(items):
        if not chunk or size > SHARD_BYTES:
            flush()
            chunk, size = [], 0
            starts.append(i)
        chunk.append(h)
        size += len(h)
    flush()
    return files, starts

def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    webster, forms, form_names = read_webster(sys.argv[1])
    wordnet, senses = read_wordnet(sys.argv[2])
    w = sorted((k, e['d'], webster_html(e)) for k, e in webster.items() if k)
    # A phrase explained inside a 1913 entry counts as being in the 1913 dictionary.
    phrases = {k for k in forms if ' ' in k}
    m = sorted((k, e['d'], e['h']) for k, e in wordnet.items() 
               if k not in phrases and (k not in webster or webster[k]['listed']))
    f = sorted((k, form_names[k], list(t)) for k, t in forms.items() if k)
    files, wstarts = shards([(k, h) for k, _, h in w], 'w')
    more, mstarts = shards([(k, h) for k, _, h in m], 'm')
    files.update(more)
    index = {
        'webster': {'words': '\n'.join(d for _, d, _ in w), 'shards': wstarts,
                    # How many senses the word has today: a stand-in for how common it is.
                    'common': ''.join(str(min(9, senses[k])) for k, _, _ in w)},
        'modern': {'words': '\n'.join(d for _, d, _ in m), 'shards': mstarts},
        'forms': '\n'.join('\t'.join([name, *targets]) for _, name, targets in f),
    }
    digest = hashlib.sha256(pack(index))
    for name in sorted(files):
        digest.update(files[name])
    index['version'] = digest.hexdigest()[:12]
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(os.path.join(OUT, index['version']))
    for name, data in files.items():
        open(os.path.join(OUT, index['version'], name), 'wb').write(data)
    open(os.path.join(OUT, 'index.bin'), 'wb').write(pack(index))
    total = sum(map(len, files.values()))
    print(f'{len(w)} words from 1913, {len(m)} modern, {len(f)} forms and phrases')
    print(f'{len(files)} files, {total / 1e6:.1f} MB; version {index["version"]}')
    if unknown:
        print('symbols with no equivalent:', dict(unknown))

if __name__ == '__main__':
    main()
