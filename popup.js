const $ = (id) => document.getElementById(id);

function show(scope, extra = []) {
  $('tabs').replaceChildren();
  const tabs = {
    All: [...scope.wildcards, ...scope.urls],
    Wildcards: scope.wildcards,
    URLs: scope.urls,
    Other: scope.other,
    'Out of scope': scope.outOfScope,
  };
  let name;
  const select = (n) => {
    name = n;
    for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.name === n));
    $('list').textContent = tabs[n].join('\n') || 'Nothing here.';
    $('list').scrollTop = 0;
    $('copy').disabled = $('save').disabled = !tabs[n].length;
    $('copy').textContent = `Copy ${tabs[n].length}`;
  };
  for (const n of Object.keys(tabs)) {
    const b = document.createElement('button');
    b.dataset.name = n;
    b.role = 'tab';
    b.textContent = `${n} ${tabs[n].length}`;
    b.onclick = () => select(n);
    $('tabs').append(b);
  }
  $('copy').onclick = async () => {
    await navigator.clipboard.writeText(tabs[name].join('\n') + '\n');
    $('copy').textContent = 'Copied';
  };
  $('save').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([tabs[name].join('\n') + '\n'], { type: 'text/plain' }));
    a.download = `${scope.program}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.txt';
    a.click();
  };
  const n = scope.insideWildcards.length;
  const notes = [...extra];
  if (n) notes.push(`${n} out-of-scope ${n === 1 ? 'target falls' : 'targets fall'} inside these wildcards. Filter them out before testing.`);
  if (scope.hidden) notes.push(`${scope.hidden} targets are hidden by ${scope.platform} until you join.`);
  $('note').textContent = notes.join(' ');
  $('note').hidden = !notes.length;
  $('program').textContent = scope.program;
  $('platform').textContent = scope.platform;
  $('message').hidden = true;
  $('main').hidden = false;
  select(tabs.All.length || !scope.other.length ? 'All' : 'Other');
}

function showList({ list, note }) {
  const good = list.filter((p) => p.scope);
  const bad = list.filter((p) => !p.scope);
  const extra = note ? [note] : [];
  if (bad.length) {
    const some = bad.slice(0, 3).map((p) => `${p.name} (${p.error})`).join(', ');
    extra.push(`Could not read ${some}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}.`);
  }
  if (!good.length) return fail(bad.length ? extra.at(-1) : extra.join(' '));
  const all = globalThis.PrivateScope.merge(good.map((p) => p.scope));
  all.program = good.length === 1 ? good[0].name : `${good.length} programs`;
  $('pick').replaceChildren(...[`All programs (${good.length})`, ...good.map((p) => p.name)].map((t, i) => new Option(t, i)));
  $('pick').hidden = good.length < 2;
  $('pick').onchange = () => { const i = Number($('pick').value); show(i ? good[i - 1].scope : all, i ? [] : extra); };
  show(all, extra);
}

function handle(r, id) {
  if (!$('on').checked) return; // switched off while reading
  $('offer').hidden = true;
  if (r.scope) return show(r.scope);
  if (r.list) return showList(r);
  if (r.offers) {
    $('message').textContent = r.message || 'This is not a program page.';
    $('offer').replaceChildren(...r.offers.map(([mode, label]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = async () => {
        $('offer').hidden = true;
        $('message').textContent = 'Reading scopes…';
        try { handle(await chrome.tabs.sendMessage(id, { list: mode }), id); } catch { $('message').textContent = 'The page changed. Close this and open it again.'; }
      };
      return b;
    }));
    $('offer').hidden = false;
    return;
  }
  fail(r.error);
}

function fail(text) {
  $('message').textContent = `${text} If this looks wrong, reload the page.`;
  $('reload').hidden = false;
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.progress && !$('message').hidden) $('message').textContent = `Reading scopes… ${msg.progress}`;
});

const SITES = /^https:\/\/(hackerone\.com|bugcrowd\.com|app\.intigriti\.com|yeswehack\.com)\//;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function currentTab() {
  // ?tab= lets the tests open this page as a normal tab.
  const forced = Number(new URLSearchParams(location.search).get('tab'));
  return forced ? chrome.tabs.get(forced) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

async function ask(tab, msg) {
  try { return await chrome.tabs.sendMessage(tab.id, msg); } catch {
    // First use in this page: add the reader now.
    const target = { tabId: tab.id };
    if (/intigriti|yeswehack/.test(tab.url)) await chrome.scripting.executeScript({ target, files: ['capture.js'], world: 'MAIN' });
    await chrome.scripting.executeScript({ target, files: ['parse.js', 'content.js'] });
    return chrome.tabs.sendMessage(tab.id, msg);
  }
}

function reloadTab(id) {
  return new Promise((resolve) => {
    const end = () => { clearTimeout(limit); chrome.tabs.onUpdated.removeListener(seen); resolve(); };
    const seen = (tabId, change) => { if (tabId === id && change.status === 'complete') end(); };
    const limit = setTimeout(end, 15000);
    chrome.tabs.onUpdated.addListener(seen);
    chrome.tabs.reload(id);
  });
}

let run = 0;
async function read(refresh) {
  const mine = ++run; // a newer read, or switching off, cancels this one
  $('main').hidden = $('offer').hidden = $('reload').hidden = true;
  $('message').hidden = false;
  try {
    const tab = await currentTab();
    if (!SITES.test(tab?.url || '')) {
      $('message').textContent = 'Open a program or a program list on HackerOne, Bugcrowd, Intigriti or YesWeHack.';
      return;
    }
    let r;
    if (refresh) {
      $('message').textContent = 'Refreshing the page…';
      await reloadTab(tab.id);
    }
    $('message').textContent = 'Reading scope…';
    for (let tries = refresh ? 4 : 1; tries > 0 && mine === run; tries--) {
      r = await ask(tab, refresh ? 'getFresh' : 'getScope').catch(() => null);
      // Right after a refresh the page may not have its data yet, so try again before giving up.
      if (r && !r.error && !(r.offers && r.message)) break;
      if (tries > 1) await wait(1500);
    }
    if (mine !== run) return;
    if (r) handle(r, tab.id); else fail('Could not read this page.');
  } catch { if (mine === run) fail('Could not read this page.'); }
}
$('reload').onclick = () => read(true);

function setState(on, refresh) {
  $('on').checked = on;
  $('state').textContent = on ? 'On' : 'Off';
  if (on) return read(refresh);
  run++;
  $('main').hidden = $('offer').hidden = $('reload').hidden = true;
  $('program').textContent = 'Private Scope';
  $('platform').textContent = '';
  $('message').hidden = false;
  $('message').textContent = 'Switched off. Nothing runs on any site. Turn it on to read scopes.';
}

if (!chrome.storage || !chrome.scripting) {
  // The files were updated but Chrome is still using the old version of the extension.
  $('on').disabled = true;
  $('message').textContent = 'Private Scope was updated. Click below, then open it again.';
  $('reload').textContent = 'Finish update';
  $('reload').hidden = false;
  $('reload').onclick = () => chrome.runtime.reload();
} else {
  $('on').onchange = async () => {
    const on = $('on').checked;
    await chrome.storage.local.set({ on });
    await chrome.runtime.sendMessage('sync').catch(() => {});
    setState(on, true);
  };
  chrome.storage.local.get('on').then(({ on }) => setState(on === true));
}
