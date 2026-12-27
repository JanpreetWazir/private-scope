// Runs in the page. Remembers the program and invitation JSON the page itself loads, and hands it
// over only when the popup is opened.
// YesWeHack's API needs the page's own Authorization header, so program reads are made
// from here with that header. It stays in this closure and only goes to api.yeswehack.com.
(() => {
  const API = 'https://api.yeswehack.com/';
  const once = Symbol.for('private-scope');
  if (window[once]) return;
  Object.defineProperty(window, once, { value: true });
  let auth = null;
  const kept = []; // newest first

  const wanted = (url, t) => typeof t === 'string' &&
    (/"(assetsCollection|bountyTierId|scopes)"/.test(t) || /invit|\/user\/members(\?|$)/i.test(url));
  const pass = (url, text) => {
    if (!wanted(String(url), text)) return;
    kept.unshift({ url: String(url), text });
    kept.length = Math.min(kept.length, 20);
  };
  window.addEventListener('message', (e) => {
    if (e.source === window && typeof e.data?.privateScopeAsk === 'number') {
      window.postMessage({ privateScopeKept: e.data.privateScopeAsk, kept }, location.origin);
    }
  });
  const note = (url, name, value) => {
    if (String(name).toLowerCase() === 'authorization' && value && new URL(url, location.href).href.startsWith(API)) auth = value;
  };

  const realFetch = window.fetch;
  window.fetch = async function (...args) {
    try {
      const req = args[0] instanceof Request ? args[0] : null;
      new Headers(args[1]?.headers || req?.headers).forEach((v, k) => note(req ? req.url : args[0], k, v));
    } catch {}
    const res = await realFetch.apply(this, args);
    if ((res.headers.get('content-type') || '').includes('json')) {
      res.clone().text().then((t) => pass(res.url, t)).catch(() => {});
    }
    return res;
  };

  const X = XMLHttpRequest.prototype;
  const { open, send, setRequestHeader } = X;
  const urls = new WeakMap();
  X.open = function (...args) { urls.set(this, args[1]); return open.apply(this, args); };
  X.setRequestHeader = function (k, v) {
    try { note(urls.get(this), k, v); } catch {}
    return setRequestHeader.call(this, k, v);
  };
  X.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        if (this.responseType === '' || this.responseType === 'text') pass(this.responseURL, this.responseText);
        else if (this.responseType === 'json') pass(this.responseURL, JSON.stringify(this.response));
      } catch {}
    });
    return send.apply(this, args);
  };

  // Read-only: the only request this can make is GET /programs/<slug>.
  if (location.hostname === 'yeswehack.com') window.addEventListener('message', async (e) => {
    if (e.source !== window || typeof e.data?.privateScopeGet !== 'string') return;
    const reply = { privateScopeReply: e.data.n };
    try {
      const r = await realFetch(API + 'programs/' + encodeURIComponent(e.data.privateScopeGet), {
        headers: auth ? { authorization: auth } : {}, signal: AbortSignal.timeout(20000),
      });
      reply.status = r.status;
      if (r.ok) reply.text = await r.text();
    } catch { reply.status = 0; }
    window.postMessage(reply, location.origin);
  });
})();
