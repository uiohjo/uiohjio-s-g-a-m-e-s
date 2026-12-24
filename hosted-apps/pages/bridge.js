// How our own pages talk to the window they run in. Only Uiohjo OS itself is listened to and answered.
// In: open { name, bytes, dark }, get. Out: ready, busy, dirty { on }, save, text { text, rev }.
window.bridge = (function () {
  var SITES = ['https://sueur.info', 'https://www.sueur.info', 'https://preview.sueur.info'], on = {}, home = '';
  try { var o = new URL(document.referrer).origin; if (SITES.indexOf(o) !== -1) home = o; } catch (e) {}
  window.addEventListener('message', function (e) {
    if (!home || e.source !== window.parent || e.origin !== home || !e.data || e.data.uiohjo !== 1) return;
    var f = Object.prototype.hasOwnProperty.call(on, e.data.do) && on[e.data.do]; if (f) f(e.data);
  });
  function send(what, more) { if (home && window.parent !== window) window.parent.postMessage(Object.assign({}, more, { uiohjo: 1, do: what }), home); }
  // What is inside a .zip, from its list at the end.
  function entries(b) {
    var v = new DataView(b.buffer, b.byteOffset, b.byteLength), i = b.length - 22, out = [];
    while (i >= 0 && i > b.length - 65600 && v.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0 || v.getUint32(i, true) !== 0x06054b50) return out;
    var n = v.getUint16(i + 10, true), p = v.getUint32(i + 16, true);
    while (n-- > 0 && p + 46 <= b.length && v.getUint32(p, true) === 0x02014b50) {
      var len = v.getUint16(p + 28, true); out.push({ name: new TextDecoder().decode(b.subarray(p + 46, p + 46 + len)), how: v.getUint16(p + 10, true), locked: v.getUint16(p + 8, true) & 1, size: v.getUint32(p + 20, true), full: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) });
      p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return out;
  }
  function names(b) { return entries(b).map(function (e) { return e.name; }); }
  // Every file with its bytes: [{ path, contents }].
  function unzip(b) {
    var v = new DataView(b.buffer, b.byteOffset, b.byteLength), list = entries(b).filter(function (e) { return !/\/$/.test(e.name); });
    if (list.some(function (e) { return e.locked || (e.how !== 0 && e.how !== 8); })) return Promise.reject(new Error('That .zip has a password or uses a kind of compression this app can\u2019t read.'));
    if (list.reduce(function (n, e) { return n + e.full; }, 0) > 700e6) return Promise.reject(new Error('That .zip is too big.'));
    return Promise.all(list.map(function (e) {
      var from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true), raw = b.slice(from, from + e.size);
      return (e.how ? new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer() : Promise.resolve(raw.buffer)).then(function (d) { return { path: e.name, contents: new Uint8Array(d) }; });
    }));
  }
  // The start page: a button that picks a file from the device.
  function picker(accept, open) {
    var i = document.querySelector('input[type=file]'); i.accept = accept;
    function take() { var f = i.files[0]; if (f) f.arrayBuffer().then(function (b) { open(f.name, new Uint8Array(b)); }); i.value = ''; }
    i.addEventListener('change', take); take(); // a file may have been picked while the page was still loading
  }
  function say(t) { document.getElementById('say').textContent = t; }
  return { on: on, send: send, names: names, unzip: unzip, picker: picker, say: say };
})();
