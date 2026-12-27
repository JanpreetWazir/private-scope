(() => {
  const P = globalThis.PrivateScope;
  let captured = []; // what the page has loaded, newest first
  const waiting = new Map();
  let nextId = 0;

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const n = e.data?.privateScopeReply ?? e.data?.privateScopeKept;
    if (waiting.has(n)) { waiting.get(n)(e.data); waiting.delete(n); }
  });

  function readCaptured() {
    return new Promise((resolve) => {
      const n = ++nextId;
      const finish = (list) => { waiting.delete(n); captured = list; resolve(); };
      setTimeout(() => waiting.has(n) && finish([]), 500);
      waiting.set(n, ({ kept }) => finish((kept || []).flatMap(({ url, text }) => {
        try { return [{ url: String(url).toLowerCase(), json: JSON.parse(text) }]; } catch { return []; }
      })));
      window.postMessage({ privateScopeAsk: n }, location.origin);
    });
  }

  async function getJson(url, opts) {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), ...opts });
    if (!r.ok) throw new Error(`${new URL(url, location.href).host} answered ${r.status}`);
    return r.json();
  }

  function yeswehackProgram(slug) {
    return new Promise((resolve, reject) => {
      const n = ++nextId;
      const timer = setTimeout(() => { waiting.delete(n); reject(new Error('api.yeswehack.com did not answer')); }, 22000);
      waiting.set(n, (r) => {
        clearTimeout(timer);
        if (r.text) resolve(JSON.parse(r.text));
        else reject(new Error(r.status ? `api.yeswehack.com answered ${r.status}` : 'api.yeswehack.com did not answer'));
      });
      window.postMessage({ privateScopeGet: slug, n }, location.origin);
    });
  }

  const toUrl = (href) => { try { return new URL(href, location.href); } catch { return null; } };

  // Programs linked on the page: [{ id, name }]
  function linked(idOf) {
    const found = new Map();
    for (const a of document.querySelectorAll('a[href]')) {
      const url = toUrl(a.getAttribute('href'));
      const id = url?.hostname === location.hostname && idOf(url.pathname);
      if (!id) continue;
      const name = a.textContent.replace(/\s+/g, ' ').trim();
      if (!found.get(id)?.name) found.set(id, { id, name: name.length < 80 ? name : '' });
    }
    return [...found.values()];
  }

  const NOTHING = 'no scope visible';

  // Every visible element, including inside web components.
  function* visible(root = document.body) {
    for (const el of root.querySelectorAll('*')) {
      if (el.checkVisibility()) yield el;
      // Icons (SVG) and the like cannot hold a shadow root, and Chrome throws if asked.
      const shadow = el instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(el);
      if (shadow) yield* visible(shadow);
    }
  }

  const H1_PAGES = new Set(('opportunities directory hacktivity reports bugs users settings leaderboard inbox dashboard ' +
    'programs organizations hackers graphql sign_in notifications invitations payments pentests search blog company ' +
    'product resources security-at teams assets engagements hacker_dashboard current_user invitations').split(' '));
  const H1_QUERY = `query($h:String!,$c:String){team(handle:$h){name structured_scopes(first:100,after:$c,archived:false){
    pageInfo{hasNextPage endCursor} edges{node{asset_type asset_identifier eligible_for_submission}}}}}`;

  const H1_TEAM = `handle name state structured_scopes(first:100,archived:false){
    pageInfo{hasNextPage} edges{node{asset_type asset_identifier eligible_for_submission}}}`;
  const H1_INVITES = `query($c:String){me{list:soft_launch_invitations(first:25,after:$c,state:[open,pending_requirements]){
    pageInfo{hasNextPage endCursor} edges{node{team{${H1_TEAM}}}}}}}`;
  const H1_MINE = `query($c:String){me{list:whitelisted_teams(first:25,after:$c){
    pageInfo{hasNextPage endCursor} edges{node{${H1_TEAM}}}}}}`;

  async function h1Teams(query) {
    const teams = new Map();
    let c = null;
    do {
      const r = await h1Graphql(query, { c });
      if (!r.data?.me) throw new Error(r.errors?.[0]?.message || 'HackerOne says you are not logged in');
      if (!r.data.me.list) throw new Error(r.errors?.[0]?.message || 'HackerOne returned no list');
      const { edges, pageInfo } = r.data.me.list;
      for (const e of edges) {
        const team = e.node && ('team' in e.node ? e.node.team : e.node);
        if (team) teams.set(team.handle, team);
      }
      c = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    } while (c);
    return [...teams.values()].map((t) => ({
      id: t.handle, name: t.name, state: t.state,
      scope: t.structured_scopes && !t.structured_scopes.pageInfo.hasNextPage
        ? P.hackerone(t.name, t.structured_scopes.edges.map((e) => e.node)) : undefined,
    }));
  }

  function h1Graphql(query, variables) {
    const headers = { 'content-type': 'application/json' };
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
    if (csrf) headers['x-csrf-token'] = csrf;
    return getJson('/graphql', { method: 'POST', headers, body: JSON.stringify({ query, variables }) });
  }

  // Each platform: which program is this page, and how to load it.
  const PLATFORMS = {
    'hackerone.com': {
      id(path) {
        const h = path.match(/^\/([\w-]+)(?:\/|$)/)?.[1];
        return h && !H1_PAGES.has(h.toLowerCase()) ? h : null;
      },
      async load(h) {
        const nodes = [];
        let c = null, name = h;
        do {
          const r = await h1Graphql(H1_QUERY, { h, c });
          const team = r.data?.team;
          if (!team) {
            if (nodes.length) throw new Error('HackerOne stopped part way through the list');
            return null;
          }
          name = team.name;
          nodes.push(...team.structured_scopes.edges.map((e) => e.node));
          const page = team.structured_scopes.pageInfo;
          c = page.hasNextPage ? page.endCursor : null;
        } while (c);
        return P.hackerone(name, nodes);
      },
      auto: (url) => /invit|\/my_programs/i.test(url.pathname),
      offers: [['page', 'Get scopes from programs on this page'], ['mine', 'Get scopes from my private programs'], ['invites', 'Get scopes from my invitations']],
      async list(mode) {
        const path = location.pathname;
        mode ||= /invit/i.test(path) ? 'invites' : 'mine';
        if (mode === 'invites') return { programs: await h1Teams(H1_INVITES) };
        // Links can also be people, so ones that turn out not to be programs are dropped quietly.
        const onPage = linked((p) => /^\/[\w-]+\/?$/.test(p) && this.id(p)).map((p) => ({ ...p, quiet: true }));
        if (mode === 'page') return { programs: onPage };
        const mine = await h1Teams(H1_MINE);
        const privateOnly = !/\/my_programs/.test(path) || new URLSearchParams(location.search).get('private') === 'true';
        if (privateOnly) return { programs: mine.filter((t) => t.state !== 'public_mode') };
        return { programs: [...mine, ...onPage.filter((p) => !mine.some((t) => t.id.toLowerCase() === p.id.toLowerCase()))] };
      },
    },
    'bugcrowd.com': {
      id: (path) => path.match(/^\/engagements\/(?!invit)([\w-]+)/)?.[1],
      auto: (url) => /^\/engagements\/invites/.test(url.pathname) || /access[^&]*=invite_only/.test(url.search),
      offers: [['page', 'Get scopes from programs on this page'], ['mine', 'Get scopes from my private programs'], ['invites', 'Get scopes from my invitations']],
      async pages(url, key) {
        const all = [];
        for (let page = 1; page <= 40; page++) {
          const r = await getJson(`${url}&page=${page}`);
          all.push(...(r[key] || []));
          if (!r[key]?.length || all.length >= (r.paginationMeta?.totalCount || 0)) break;
        }
        return all;
      },
      // An invite carries its own copy of the scope, so nothing has to be accepted.
      async invite(id) {
        const { invite } = await getJson(`/engagements/invites/${encodeURIComponent(id)}.json`);
        const brief = invite?.engagementBriefDetails;
        if (!brief?.scope?.length) {
          const code = brief?.briefUrl && this.id(new URL(brief.briefUrl, location.href).pathname);
          if (code) return this.load(code);
          throw new Error(invite?.ndaRequired ? 'you must sign its NDA first' : NOTHING);
        }
        return P.bugcrowd({ data: { brief: { name: invite.teaserTitle }, scope: brief.scope } });
      },
      async list(mode) {
        const path = location.pathname;
        const one = !mode && path.match(/^\/engagements\/invites\/([\w-]+)/)?.[1];
        if (one) {
          const scope = await this.invite(one);
          return { programs: [{ id: `invite:${one}`, name: scope.program, scope }] };
        }
        mode ||= /^\/engagements\/invites/.test(path) ? 'invites' : 'mine';
        if (mode === 'page') return { programs: linked(this.id).map((p) => ({ ...p, quiet: true })) };
        if (mode === 'mine') {
          // An empty category means every kind; leaving it out means bug bounties only.
          const mine = await this.pages('/engagements.json?category=&access=invite_only', 'engagements');
          return { programs: mine.map((e) => ({ id: this.id(e.briefUrl || ''), name: e.name })).filter((p) => p.id) };
        }
        const status = path.match(/^\/engagements\/invites_(accepted|not_accepted)/)?.[1] || 'pending';
        const invites = await this.pages(`/engagements/invites.json?status=${status}`, 'invites');
        return { programs: invites.map((i) => ({ id: `invite:${i.id}`, name: i.teaserTitle })) };
      },
      async load(code) {
        if (code.startsWith('invite:')) return this.invite(code.slice(7));
        const log = await getJson(`/engagements/${code}/changelog.json`).catch(() => null);
        const latest = log?.changelogs?.find((c) => c.changelogState === 'Latest')?.changelogShowUrl;
        if (latest) return P.bugcrowd(await getJson(`${latest}.json`));
        const r = await fetch(`/engagements/${code}`, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(`bugcrowd.com answered ${r.status}`);
        const dom = new DOMParser().parseFromString(await r.text(), 'text/html');
        for (const el of dom.querySelectorAll('[data-api-endpoints]')) {
          const url = JSON.parse(el.dataset.apiEndpoints || '{}').engagementBriefApi?.getBriefVersionDocument;
          if (url) return P.bugcrowd(await getJson(url.replace(/(\.json)?$/, '.json')));
        }
        return null;
      },
    },
    'app.intigriti.com': {
      id(path) {
        const m = path.match(/\/programs\/([^/]+)\/([^/]+)/);
        return m && `${m[1]}/${m[2]}`;
      },
      async load(id) {
        const [company, handle] = id.toLowerCase().split('/').map(decodeURIComponent);
        const hit = captured.find(({ url, json }) => (json.assetsCollection || json.domains) &&
          (json.handle ? json.handle.toLowerCase() === handle && (!json.companyHandle || json.companyHandle.toLowerCase() === company)
            : url.includes(`/${handle}`)));
        if (hit) return P.intigriti(hit.json);
        try { return P.intigriti(await getJson(`/api/core/researcher/programs/${id}`)); } catch (e) {
          // Logged out, or not readable that way: try the public copy, but report the first reason.
          try { return P.intigriti(await getJson(`/api/core/public/programs/${id}`)); } catch (e2) { throw / 401$/.test(e.message) ? e2 : e; }
        }
      },
      auto: () => true,
      offers: [['mine', 'Get scopes from all my private programs'], ['invites', 'Get scopes from my invitations']],
      // Programs the page is showing right now, so its filters decide what is read.
      async shown() {
        const texts = new Set();
        const found = new Map();
        for (const el of visible()) {
          for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) texts.add(n.data.replace(/\s+/g, ' ').trim().toLowerCase());
          const href = el.localName === 'a' && el.getAttribute('href');
          const url = href && toUrl(href);
          const id = url && url.hostname === location.hostname && this.id(url.pathname);
          if (id) found.set(id.toLowerCase(), { id });
        }
        // Cards are not always links, so also match the names on screen with the account's list.
        const all = await getJson('/api/core/researcher/programs').then((j) => this.find(j), () => []);
        const has = (t) => texts.has(String(t || '').replace(/\s+/g, ' ').trim().toLowerCase());
        for (const p of all) {
          const key = p.id.toLowerCase();
          const twins = all.filter((q) => q.name === p.name).length > 1;
          if (found.has(key) || (has(p.name) && (!twins || has(p.company)))) found.set(key, p);
        }
        return [...found.values()].map((p) => ({ id: p.id, name: p.name }));
      },
      find(json) {
        const found = [];
        (function walk(n) {
          if (!n || typeof n !== 'object') return;
          const company = n.companyHandle || n.company?.handle || n.program?.companyHandle;
          const handle = n.programHandle || n.handle || n.program?.handle;
          if (company && handle) {
            const level = n.confidentialityLevel ?? n.confidentialityLevelId ?? n.program?.confidentialityLevel;
            found.push({ id: `${company}/${handle}`, name: n.programName || n.program?.name || n.name, company: n.companyName || n.company?.name, level: level?.id ?? level });
          } else Object.values(n).forEach(walk);
        })(json);
        return found;
      },
      async list(mode) {
        mode ||= /\/invit/i.test(location.pathname) ? 'invites' : 'page';
        if (mode === 'page') return { programs: await this.shown(), note: 'Only programs showing on the page are included. Scroll or change page for more.' };
        if (mode === 'mine') {
          // 1 invite only, 2 application, 3 registered, 4 public. Levels 2 and 3 are also listed to people who have not joined.
          const all = this.find(await getJson('/api/core/researcher/programs'));
          return { programs: all.filter((p) => p.level !== 4).map((p) => ({ ...p, quiet: p.level !== 1 })) };
        }
        const seen = captured.filter(({ url }) => /invit/.test(url)).flatMap((x) => this.find(x.json));
        let failed;
        try { seen.push(...this.find(await getJson('/api/core/researcher/invites'))); } catch (e) { failed = e; }
        if (seen.length) return { programs: seen };
        const page = await this.shown();
        if (!page.length && failed) throw failed;
        return { programs: page };
      },
    },
    'yeswehack.com': {
      id: (path) => path.match(/^\/programs\/([^/]+)/)?.[1],
      async load(slug) {
        const hit = captured.find(({ json }) => json.slug === slug && Array.isArray(json.scopes));
        return P.yeswehack(hit ? hit.json : await yeswehackProgram(slug));
      },
      list() {
        // The page loads pending invitations and accepted ones separately.
        const from = (re) => captured.find(({ url, json }) => re.test(url) && Array.isArray(json.items))?.json;
        const read = (json) => (json?.items || []).filter((i) => i.program?.slug).map((i) => ({ id: i.program.slug, name: i.program.title }));
        const pending = from(/\/user\/invitations(\?|$)/);
        const programs = read(pending);
        const json = programs.length ? pending : from(/\/user\/members(\?|$)/);
        const more = json?.pagination?.nb_pages > 1 ? `Only page ${json.pagination.page} of ${json.pagination.nb_pages} is included.` : '';
        if (programs.length) return { programs, note: more };
        const accepted = read(json);
        if (accepted.length) return { programs: accepted, note: `No pending invitations, so these are the ones you accepted. ${more}`.trim() };
        return { programs: linked(this.id) };
      },
    },
  };

  const platform = PLATFORMS[location.hostname];
  const size = (r) => (r ? r.wildcards.length + r.urls.length + r.other.length + r.outOfScope.length + r.hidden : 0);

  async function readProgram(id) {
    try {
      const scope = await platform.load(id);
      return size(scope) ? { scope } : { error: 'No scope listed here. If it is a private program, check that you are logged in and have joined it.' };
    } catch (e) {
      return { error: `Could not read the scope: ${e.message}.` };
    }
  }

  const MOST = 100;
  async function readList(mode) {
    const auto = platform.auto ? platform.auto(location) : /invit/i.test(location.pathname);
    if (platform.offers && !auto && !mode) return { offers: platform.offers };
    let found;
    try { found = await platform.list(mode); } catch (e) { return { error: `Could not read your programs: ${e.message}.` }; }
    const unique = [...new Map(found.programs.map((p) => [p.id, p])).values()];
    let toLoad = 0; // programs whose scope already came with the list cost nothing
    let programs = unique.filter((p) => p.scope || ++toLoad <= MOST);
    if (!programs.length) {
      if (!mode && location.hostname === 'app.intigriti.com' && !/\/invit/i.test(location.pathname)) return { offers: platform.offers, message: 'No programs are showing on this page.' };
      return { error: auto || mode ? 'No programs found here.' : 'Open a program or your invitations page first.' };
    }
    if (!auto && !mode) return { offers: [['page', `Get scopes from ${programs.length} programs on this page`]] };
    const queue = programs.filter((p) => !p.scope);
    const total = queue.length;
    let done = 0;
    const worker = async () => {
      for (let p; (p = queue.shift());) {
        try {
          p.scope ||= await platform.load(p.id);
          if (p.scope && size(p.scope)) p.scope.program = p.name || p.scope.program || p.id;
          else { p.scope = null; p.error = NOTHING; }
        } catch (e) { p.error = e.message; }
        done++;
        try { chrome.runtime.sendMessage({ progress: `${done} of ${total}` }).catch(() => {}); } catch {}
      }
    };
    for (const p of programs) {
      if (!p.scope) continue;
      if (size(p.scope)) p.scope.program = p.name || p.scope.program || p.id;
      else { p.scope = null; p.error = NOTHING; }
    }
    await Promise.all(Array.from({ length: 5 }, worker));
    const skipped = unique.length - programs.length;
    programs = programs.filter((p) => p.scope || !p.quiet || (p.error && p.error !== NOTHING && !/ 40[134]$/.test(p.error)));
    if (!programs.length) return { error: 'No programs with a readable scope found on this page.' };
    const notes = [found.note, skipped && `${skipped} more programs on this page were not read (limit ${MOST}).`].filter(Boolean);
    return { list: programs.map((p) => ({ name: p.name || p.scope?.program || p.id, scope: p.scope, error: p.error })), note: notes.join(' ') };
  }

  // After a refresh these sites keep drawing for a while. Wait until the page has been still for a moment.
  function settled() {
    return new Promise((resolve) => {
      let quiet = setTimeout(end, 800);
      const limit = setTimeout(end, 5000);
      const watch = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(end, 800); });
      watch.observe(document.documentElement, { childList: true, subtree: true });
      function end() { clearTimeout(quiet); clearTimeout(limit); watch.disconnect(); resolve(); }
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg !== 'getScope' && msg !== 'getFresh' && !msg?.list) return;
    (async () => {
      if (msg === 'getFresh') await settled();
      await readCaptured();
      const id = platform.id(location.pathname);
      return id ? readProgram(id) : readList(msg.list);
    })().then(reply, (e) => reply({ error: `Something went wrong: ${e.message}.` }));
    return true;
  });
})();
