// Pure functions: platform JSON in, clean scope lists out.
(() => {
  const HOST = /^(?=.*\.)[\p{L}\p{N}_*](?:[\p{L}\p{N}_*.-]*[\p{L}\p{N}*])?$/u;
  const IP = /^\d{1,3}(\.\d{1,3}){3}$/;
  const FILE_EXT = /\.(js|ts|py|md|json|html?|php|exe|dll|apk|ipa|zip|jar|sol|rb|pdf|txt|xml|ya?ml)$/i;
  // Links to a store, code host or shared document describe the target; they are not a host to test.
  const NOT_WEB_HOST = /^((play|docs|drive|sheets)\.google\.com|(apps|itunes)\.apple\.com|testflight\.apple\.com|appgallery\.huawei\.com|chromewebstore\.google\.com|addons\.mozilla\.org)$/;
  const CODE_HOST = /^(www\.)?(github|gitlab)\.com$/; // only with a path: github.com itself can be a target
  const NOT_WEB_TYPE = /android|ios|apple|google_play|mobile|testflight|windows_app|microsoft|executable|hardware|iot|source_code|smart_contract|cidr|ip.?range|ai_model|other_/i;
  const IP_RANGE = /\d{1,3}(\.\d{1,3}){3}\s*[-–]\s*\d/;
  const PUBLIC_SUFFIX = /^(co|com|net|org|gov|edu|ac)\.[a-z]{2}$/; // "co.uk" alone is never a target
  const REFERENCE = /\b(full list|please (visit|see|refer)|refer to|more (info|details))\b/i;
  const NEGATIVE = /\b(except|excluding|exclude[sd]?|other than|not|out of scope|without)\b/i;

  // "[it | fr].x.com", "(a|b).x.com", "{a,b}.x.com" -> one string per option
  function expand(text) {
    const m = text.match(/(?:(?<=[.-])[[({]([^[\](){}]*[|,][^[\](){}]*)[\])}]|[[({]([^[\](){}]*[|,][^[\](){}]*)[\])}](?=[.\w-]))/);
    if (!m) return { list: [text], partial: false };
    const all = (m[1] ?? m[2]).split(/[|,]/).map((s) => s.trim());
    const options = all.filter((s) => /^[\w*-]+(\.[\w*-]+)*$/.test(s));
    if (!options.length) return { list: [text], partial: false };
    const rest = options.map((o) => expand(text.replace(m[0], () => o)));
    return {
      list: rest.flatMap((r) => r.list),
      partial: options.length < all.length || rest.some((r) => r.partial),
    };
  }

  function token(raw) {
    let t = raw.replace(/^[("'`<[]+/, '').replace(/[)"'`>\],;:]+$/, '').replace(/\.+$/, '').replace(/\\\*/g, '*');
    const scheme = (t.match(/^([a-z][a-z0-9+.-]*):\/\//i) || [])[1]?.toLowerCase();
    if (scheme && !/^(https?|\*)$/.test(scheme)) return null;
    t = t.replace(/^(https?|\*):\/\//i, '');
    if (/^\.[\p{L}\p{N}]/u.test(t)) t = '*' + t;
    const m = t.match(/^([^/:?#]+)(:\d+)?([/?#].*)?$/u);
    if (!m) return null;
    const host = m[1].toLowerCase();
    const port = m[2] || '';
    let path = m[3] || '';
    if (!HOST.test(host) || host.includes('..')) return null;
    if (IP.test(host)) {
      if (/^\/\d{1,2}$/.test(path)) return { kind: 'other', value: host + path }; // CIDR range
    } else {
      const tld = host.split('.').pop();
      if (!/^(\*|\p{L}{2,}|xn--[a-z0-9-]+)$/u.test(tld)) return null;
      if (!scheme && !path && FILE_EXT.test(host)) return null;
    }
    if (NOT_WEB_HOST.test(host) || PUBLIC_SUFFIX.test(host)) return null;
    if (CODE_HOST.test(host) && path.length > 1) return null;
    path = path.replace(/\/?\*+$/, '').replace(/^\/$/, '');
    if (host.includes('*')) return { kind: 'wildcard', value: host + port + path };
    const http = scheme === 'http' && port; // an explicit http port will not speak https
    return { kind: 'url', value: (http ? 'http://' : 'https://') + host + port + path };
  }

  function parseAsset(text, type = '') {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) return [];
    const other = { kind: 'other', value: text };
    if (NOT_WEB_TYPE.test(type) || NEGATIVE.test(text) || REFERENCE.test(text) || IP_RANGE.test(text)) return [other];
    const { list, partial } = expand(text);
    const found = list.flatMap((s) => s.split(/[\s,;|]+/)).map(token).filter(Boolean);
    if (!found.length) return [other];
    return partial ? [...found, other] : found;
  }

  const bare = (v) => v.replace(/^https?:\/\//, '').toLowerCase();
  const hostOf = (v) => bare(v).replace(/[/?#:].*$/, '');
  const covers = (wild, host) =>
    new RegExp('^' + hostOf(wild).split('*').map((s) => s.replace(/[.]/g, '\\.')).join('.*') + '$').test(host);

  function build(platform, program, items) {
    const out = { platform, program, wildcards: [], urls: [], other: [], outOfScope: [], insideWildcards: [], hidden: 0 };
    const seen = new Set();
    for (const { text, type, inScope } of items) {
      if (/█/.test(text)) { out.hidden++; continue; } // blacked out until you join the program
      for (const e of parseAsset(text, type)) {
        const key = inScope ? { wildcard: 'wildcards', url: 'urls', other: 'other' }[e.kind] : 'outOfScope';
        const id = key + '\n' + e.value;
        if (!seen.has(id)) { seen.add(id); out[key].push(e.value); }
      }
    }
    // Listed both ways: treat as out. A broad excluded wildcard does not remove a more
    // specific in-scope target, because programs use that to mean "everything else".
    const excluded = new Set(out.outOfScope.map(bare));
    for (const k of ['wildcards', 'urls', 'other']) out[k] = out[k].filter((v) => !excluded.has(bare(v)));
    out.insideWildcards = out.outOfScope.filter((v) =>
      /^(https?:\/\/|[^\s/]*\*)/.test(v) && out.wildcards.some((w) => covers(w, hostOf(v))));
    return out;
  }

  const hackerone = (name, nodes) => build('HackerOne', name, nodes.map((n) => ({
    text: n.asset_identifier, type: n.asset_type, inScope: n.eligible_for_submission !== false,
  })));

  function bugcrowd(doc) {
    const items = [];
    for (const g of doc.data?.scope || []) for (const t of g.targets || []) {
      // The name holds the wildcard; the link is often just its root domain.
      const nameIsWild = parseAsset(t.name, t.category).some((e) => e.kind === 'wildcard');
      const uriIsWeb = t.uri && parseAsset(t.uri, t.category).some((e) => e.kind !== 'other');
      items.push({ text: !nameIsWild && uriIsWeb ? t.uri : t.name || t.uri, type: t.category, inScope: g.inScope !== false });
    }
    return build('Bugcrowd', doc.data?.brief?.name, items);
  }

  const INTIGRITI_TYPES = { 2: 'android', 3: 'ios', 4: 'ip_range', 5: 'hardware', 8: 'source_code', 9: 'ai_model' };
  const latest = (list) => (list || []).reduce((a, b) => (!a || (b.createdAt || 0) >= (a.createdAt || 0) ? b : a), null);
  function intigriti(p) {
    const versions = p.assetsCollection || p.domains || [];
    const newest = latest(versions);
    const items = [];
    (function walk(n) {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      const tier = n.bountyTierId ?? n.bountyTier?.id;
      const type = n.typeId ?? n.type?.id ?? n.type;
      if (tier !== undefined && (n.name || n.endpoint)) {
        items.push({ text: n.endpoint || n.name, type: INTIGRITI_TYPES[type] || '', inScope: tier !== 5 });
      } else if (Array.isArray(n.assets) && /^\s*out.?of.?scope/i.test(n.name || '')) {
        const from = items.length;
        walk(n.assets);
        for (const i of items.slice(from)) i.inScope = false;
      } else Object.values(n).forEach(walk);
    })(newest?.content);
    // Some programs list excluded domains only in the written section. Take lines that are just a domain.
    const text = latest(p.outOfScopes)?.content?.content;
    for (const line of typeof text === 'string' ? text.split('\n') : []) {
      const m = line.match(/^\s*(?:[-*+•]\s+|\d+[.)]\s+)?[`*_]{0,3}((?:https?:\/\/)?(?:\\?\*\\?\.)?[\w.-]+\.[a-z]{2,}(?:\/[^\s`]*)?)[`*_]{0,3}\s*(?:\([^)]*\))?[.,;]?\s*$/i);
      if (m && parseAsset(m[1])[0]?.kind !== 'other' && !/(^|\.|\/)intigriti\.com\/./i.test(m[1])) items.push({ text: m[1].replace(/\\/g, ''), inScope: false });
    }
    return build('Intigriti', p.name, items);
  }

  const yeswehack = (p) => build('YesWeHack', p.title || p.slug, [
    ...(p.scopes || []).map((s) => ({ text: s.scope, type: s.scope_type, inScope: true })),
    ...(Array.isArray(p.out_of_scope) ? p.out_of_scope : []).map((s) => ({ text: typeof s === 'string' ? s : s?.scope, inScope: false })),
  ]);

  function merge(scopes) {
    const out = { program: `${scopes.length} programs`, platform: scopes[0]?.platform || '', hidden: 0 };
    for (const k of ['wildcards', 'urls', 'other', 'outOfScope', 'insideWildcards']) out[k] = [...new Set(scopes.flatMap((s) => s[k]))];
    for (const s of scopes) out.hidden += s.hidden;
    return out;
  }

  globalThis.PrivateScope = { merge, parseAsset, hackerone, bugcrowd, intigriti, yeswehack };
})();
