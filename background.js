// Off: nothing runs in any page. On: the two sites that need it get capture.js, which only
// listens to what the page loads. Scopes are read only when the popup is opened.
async function apply(on) {
  const ids = (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);
  if (on && !ids.includes('capture')) {
    await chrome.scripting.registerContentScripts([{
      id: 'capture', js: ['capture.js'], runAt: 'document_start', world: 'MAIN',
      matches: ['https://app.intigriti.com/*', 'https://yeswehack.com/*'],
    }]);
  }
  if (!on && ids.length) await chrome.scripting.unregisterContentScripts();
  await chrome.action.setBadgeBackgroundColor({ color: '#0f766e' });
  await chrome.action.setBadgeText({ text: on ? 'ON' : '' });
}
// The popup saves the setting itself; this only brings the browser in line with it.
// One at a time, so two quick changes cannot collide.
let queue = Promise.resolve();
const sync = () => (queue = queue.then(async () => apply((await chrome.storage.local.get('on')).on === true)).catch(console.error));
chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg !== 'sync') return;
  sync().then(() => reply(true));
  return true;
});
