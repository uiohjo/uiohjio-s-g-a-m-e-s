/*
 * BYOG batch 5: basic .zip support for plain multi-file HTML games.
 *
 * A .zip is unpacked in the browser (stored or deflate entries, via
 * DecompressionStream), the entry HTML is found, and static references to the
 * game's own files (script src, stylesheet links, img/audio/video/source/track
 * src and poster, srcset, inline style url(), <style> blocks and CSS files,
 * including url() and @import) are inlined as data: URLs. data: URLs work
 * inside the sandboxed opaque-origin frame, so the sandbox is unchanged.
 *
 * The result is a single self-contained HTML document, which script.js then
 * loads through the normal path. Saves are still keyed by the original file's
 * bytes (the zip), so they follow the zip's contents.
 *
 * Plain JS, no build step. Exposes window.BYOGZip.
 */
(function () {
  'use strict';

  var LIMITS = {
    maxZipBytes: 60 * 1024 * 1024,
    maxTotalBytes: 200 * 1024 * 1024,
    maxEntries: 5000
  };

  function ZipError(msg) { var e = new Error(msg); e.byogZip = true; e.userMessage = msg; return e; }

  function findEOCD(view) {
    var len = view.byteLength;
    var min = Math.max(0, len - 22 - 65535);
    for (var i = len - 22; i >= min; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  function normalizePath(p) {
    p = String(p).replace(/\\/g, '/');
    if (/^([a-zA-Z]:)?\//.test(p)) return null;
    var out = [];
    var parts = p.split('/');
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i];
      if (s === '' || s === '.') continue;
      if (s === '..') return null;
      out.push(s);
    }
    return out.join('/');
  }

  var CRC = null;
  function crc32(b) {
    if (!CRC) { CRC = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c; } }
    var x = -1; for (var i = 0; i < b.length; i++) x = CRC[(x ^ b[i]) & 255] ^ (x >>> 8);
    return (x ^ -1) >>> 0;
  }
  // `max`: stop as soon as more than that comes out, whatever the archive says about itself.
  async function inflateRaw(bytes, max) {
    if (typeof DecompressionStream !== 'function') throw ZipError('This browser cannot unpack .zip files. Please load the game as a single .html file.');
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    if (max == null) return new Uint8Array(await new Response(stream).arrayBuffer());
    var out = new Uint8Array(max), at = 0, r = stream.getReader(), x;
    while (!(x = await r.read()).done) { if (at + x.value.length > max) { r.cancel().catch(function () {}); throw ZipError('This .zip archive is damaged.'); } out.set(x.value, at); at += x.value.length; }
    if (at !== max) throw ZipError('This .zip archive is damaged.');
    return out;
  }

  // `own` (read() below): the caller's limits, every file kept whatever its name, and sizes and checksums verified.
  async function readZip(buffer, own) {
    var LIMITS = own || window.BYOGZip.LIMITS;
    var view = new DataView(buffer);
    var u8 = new Uint8Array(buffer);
    if (buffer.byteLength > LIMITS.maxZipBytes) throw ZipError('This .zip is too large (limit ' + Math.round(LIMITS.maxZipBytes / 1048576) + ' MB).');
    if (buffer.byteLength < 22) throw ZipError('This file is not a valid .zip archive.');
    var eocd = findEOCD(view);
    if (eocd < 0) throw ZipError('This file is not a valid .zip archive.');
    var count = view.getUint16(eocd + 10, true);
    var cdSize = view.getUint32(eocd + 12, true);
    var cdOffset = view.getUint32(eocd + 16, true);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw ZipError('Zip64 archives are not supported.');
    if (cdOffset + cdSize > buffer.byteLength) throw ZipError('This .zip archive is damaged.');
    if (count > LIMITS.maxEntries) throw ZipError('This .zip has too many files (limit ' + LIMITS.maxEntries + ').');

    var files = new Map();
    var total = 0;
    var p = cdOffset;
    var dec = new TextDecoder('utf-8');
    for (var n = 0; n < count; n++) {
      if (p + 46 > buffer.byteLength || view.getUint32(p, true) !== 0x02014b50) throw ZipError('This .zip archive is damaged.');
      var cd = p, flags = view.getUint16(p + 8, true);
      var method = view.getUint16(p + 10, true);
      var csize = view.getUint32(p + 20, true);
      var usize = view.getUint32(p + 24, true);
      var nameLen = view.getUint16(p + 28, true);
      var extraLen = view.getUint16(p + 30, true);
      var commentLen = view.getUint16(p + 32, true);
      var localOff = view.getUint32(p + 42, true);
      var rawName = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;

      if (flags & 0x1 || flags & 0x40) throw ZipError('Encrypted .zip files are not supported.');
      if (rawName.endsWith('/')) { var fold = own && normalizePath(rawName); if (fold) (files.folders = files.folders || []).push(fold); continue; }
      var name = normalizePath(rawName);
      if (name === null || name === '') continue;
      if (!own && /(^|\/)__MACOSX\//.test(name) || !own && /(^|\/)\.DS_Store$/.test(name)) continue;
      if (method !== 0 && method !== 8) throw ZipError('This .zip uses an unsupported compression method.');
      if (csize === 0xffffffff || usize === 0xffffffff || localOff === 0xffffffff) throw ZipError('Zip64 archives are not supported.');
      total += usize;
      if (total > LIMITS.maxTotalBytes) throw ZipError('The unpacked .zip is too large (limit ' + Math.round(LIMITS.maxTotalBytes / 1048576) + ' MB).');

      if (localOff + 30 > buffer.byteLength || view.getUint32(localOff, true) !== 0x04034b50) throw ZipError('This .zip archive is damaged.');
      var lNameLen = view.getUint16(localOff + 26, true);
      var lExtraLen = view.getUint16(localOff + 28, true);
      var start = localOff + 30 + lNameLen + lExtraLen;
      if (start + csize > buffer.byteLength) throw ZipError('This .zip archive is damaged.');
      var data = u8.subarray(start, start + csize);
      var out;
      if (method === 0) out = data.slice();
      else {
        try { out = await inflateRaw(data, own ? usize : null); } catch (e) { if (e && e.byogZip) throw e; throw ZipError('This .zip archive is damaged.'); }
      }
      if (own && (out.length !== usize || crc32(out) !== view.getUint32(cd + 16, true) || files.has(name))) throw ZipError('This .zip archive is damaged.');
      files.set(name, out);
    }
    return files;
  }

  // Makes a .zip of [{ name, data: Uint8Array, store: true when it is packed already }]. Gives its bytes.
  async function write(entries) {
    var parts = [], dir = [], at = 0, enc = new TextEncoder(), d = new Date();
    var time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    if (entries.length > 65000) throw ZipError('There are too many files for one .zip.');
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i], name = enc.encode(e.name), body = e.data, method = 0;
      if (!e.store && body.length > 200 && typeof CompressionStream === 'function') {
        var small = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
        if (small.length < body.length) { body = small; method = 8; }
      }
      var h = new DataView(new ArrayBuffer(46)); // the record in the directory; bytes 4 to 30 are the same in the local header
      h.setUint32(0, 0x02014b50, true); h.setUint16(4, 20, true); h.setUint16(6, 20, true); h.setUint16(8, 0x800, true); h.setUint16(10, method, true); h.setUint16(12, time, true); h.setUint16(14, day, true);
      h.setUint32(16, crc32(e.data), true); h.setUint32(20, body.length, true); h.setUint32(24, e.data.length, true); h.setUint16(28, name.length, true); h.setUint32(42, at, true);
      var l = new Uint8Array(30); l.set([0x50, 0x4b, 3, 4]); l.set(new Uint8Array(h.buffer, 6, 24), 4);
      parts.push(l, name, body); dir.push(new Uint8Array(h.buffer), name);
      at += 30 + name.length + body.length;
      if (at > 0xf0000000) throw ZipError('That is too much for one .zip.');
    }
    var size = dir.reduce(function (n, x) { return n + x.length; }, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
    var out = new Uint8Array(at + size + 22), p = 0;
    parts.concat(dir, [new Uint8Array(end.buffer)]).forEach(function (x) { out.set(x, p); p += x.length; });
    return out;
  }

  var isHtml = function (n) { return /\.html?$/i.test(n); };

  function findEntry(files) {
    var names = Array.from(files.keys());
    var rootIndex = names.filter(function (n) { return /^index\.html?$/i.test(n); });
    if (rootIndex.length) return rootIndex.sort()[0];
    var htmls = names.filter(isHtml);
    if (htmls.length === 1) return htmls[0];
    var tops = new Set(names.map(function (n) { return n.split('/')[0]; }));
    if (tops.size === 1 && names.every(function (n) { return n.indexOf('/') > 0; })) {
      var top = Array.from(tops)[0] + '/';
      var inner = names.filter(function (n) { return n.indexOf(top) === 0; }).map(function (n) { return n.slice(top.length); });
      var innerIndex = inner.filter(function (n) { return /^index\.html?$/i.test(n); });
      if (innerIndex.length) return top + innerIndex.sort()[0];
      var innerHtml = inner.filter(isHtml);
      if (innerHtml.length === 1) return top + innerHtml[0];
    }
    if (!htmls.length) throw ZipError('No .html game file was found in this .zip.');
    throw ZipError('This .zip has several .html files and no index.html, so the game file is unclear.');
  }

  var MIME = {
    js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', htm: 'text/html', json: 'application/json',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
    mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg',
    mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', txt: 'text/plain'
  };
  function mimeFor(path) { var m = /\.([a-z0-9]+)$/i.exec(path); return (m && MIME[m[1].toLowerCase()]) || 'application/octet-stream'; }

  function toBase64(bytes) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }
  function dataUrl(path, bytes) { return 'data:' + mimeFor(path) + ';base64,' + toBase64(bytes); }
  function dirOf(path) { var i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i + 1); }

  function resolveRef(baseDir, ref) {
    ref = String(ref || '').trim();
    if (!ref || ref.charAt(0) === '#') return null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ref) || ref.indexOf('//') === 0) return null;
    ref = ref.split('#')[0].split('?')[0];
    try { ref = decodeURIComponent(ref); } catch (e) {}
    var parts = ref.charAt(0) === '/' ? [] : baseDir.split('/').filter(Boolean);
    ref.split('/').forEach(function (s) {
      if (s === '' || s === '.') return;
      if (s === '..') { parts.pop(); return; }
      parts.push(s);
    });
    return parts.join('/');
  }

  function rewriteCss(css, baseDir, files, depth) {
    if (depth > 8) return css;
    css = css.replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?[^;]*;/gi, function (m, q, ref) {
      var path = resolveRef(baseDir, ref);
      if (path == null || !files.has(path)) return m;
      var inner = rewriteCss(new TextDecoder('utf-8').decode(files.get(path)), dirOf(path), files, depth + 1);
      return '@import url("data:text/css;base64,' + toBase64(new TextEncoder().encode(inner)) + '");';
    });
    return css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, function (m, q, ref) {
      var path = resolveRef(baseDir, ref);
      if (path == null || !files.has(path)) return m;
      return 'url("' + dataUrl(path, files.get(path)) + '")';
    });
  }

  function escapeScript(text) { return text.replace(/<\/(script)/gi, '<\\/$1'); }

  function rewriteSrcset(value, baseDir, files) {
    return value.split(',').map(function (part) {
      var bits = part.trim().split(/\s+/);
      var path = resolveRef(baseDir, bits[0]);
      if (path != null && files.has(path)) bits[0] = dataUrl(path, files.get(path));
      return bits.join(' ');
    }).join(', ');
  }

  function buildHtml(files, entry) {
    var htmlText = new TextDecoder('utf-8').decode(files.get(entry));
    var baseDir = dirOf(entry);
    var allNames = Array.from(files.keys()).join(' ');
    if (/\b(createUnityInstance|UnityLoader|unityFramework)\b/.test(htmlText) || /\bEngine\b|Godot/.test(htmlText) && /\.pck\b/.test(allNames) ||
        (/\.pck(\s|$)/i.test(allNames)) || (/(^|\s)[^\s]*\.wasm(\s|$)/i.test(allNames) && /unity|godot/i.test(allNames + htmlText))) {
      throw ZipError('This .zip looks like an engine build (Unity/Godot) that loads its files while running. Only plain multi-file HTML games are supported from .zip.');
    }
    var doc = new DOMParser().parseFromString(htmlText, 'text/html');

    Array.from(doc.querySelectorAll('link[href]')).forEach(function (link) {
      var rel = (link.getAttribute('rel') || '').toLowerCase();
      var path = resolveRef(baseDir, link.getAttribute('href'));
      if (path == null || !files.has(path)) return;
      if (/\bstylesheet\b/.test(rel)) {
        var css = rewriteCss(new TextDecoder('utf-8').decode(files.get(path)), dirOf(path), files, 0);
        var style = doc.createElement('style');
        if (link.getAttribute('media')) style.setAttribute('media', link.getAttribute('media'));
        style.textContent = css;
        link.parentNode.replaceChild(style, link);
      } else if (/\bicon\b/.test(rel)) {
        link.setAttribute('href', dataUrl(path, files.get(path)));
      }
    });

    // Batch 7: ES module support (needs the runtime shim, see buildRuntimeShim).
    // Specifiers inside the zip's scripts are rewritten to byogzip:/ URLs that
    // the shim's import map resolves; files are rewritten in place (in memory).
    var modules = null;
    if (runtimeAllowed(files)) {
      var used = [];
      var anyModule = false;
      var enc = new TextEncoder();
      files.forEach(function (b, path) {
        if (!/\.m?js$/i.test(path)) return;
        var text = new TextDecoder('utf-8').decode(b);
        var next = rewriteSpecifiers(text, dirOf(path), files, used, baseDir);
        if (next !== text) { files.set(path, enc.encode(next)); anyModule = true; }
      });
      Array.from(doc.querySelectorAll('script')).forEach(function (sc) {
        var isModule = (sc.getAttribute('type') || '').trim().toLowerCase() === 'module';
        if (isModule) anyModule = true;
        if (isModule && sc.hasAttribute('src')) {
          var mpath = resolveRef(baseDir, sc.getAttribute('src'));
          if (mpath != null && files.has(mpath)) {
            sc.removeAttribute('src');
            sc.removeAttribute('integrity');
            sc.textContent = 'import ' + JSON.stringify(zipModuleUrl(mpath)) + ';';
            if (used.indexOf(mpath) < 0) used.push(mpath);
          }
        } else if (!sc.hasAttribute('src')) {
          var t = sc.textContent;
          var n2 = rewriteSpecifiers(t, baseDir, files, used, baseDir);
          if (n2 !== t) sc.textContent = n2;
        }
      });
      if (anyModule && used.length) modules = used;
    }

    Array.from(doc.querySelectorAll('script[src]')).forEach(function (s) {
      var path = resolveRef(baseDir, s.getAttribute('src'));
      if (path == null || !files.has(path)) return;
      s.removeAttribute('src');
      s.removeAttribute('integrity');
      s.textContent = escapeScript(new TextDecoder('utf-8').decode(files.get(path)));
    });

    var attrs = [['img', 'src'], ['audio', 'src'], ['video', 'src'], ['video', 'poster'], ['source', 'src'], ['track', 'src'], ['input', 'src'], ['embed', 'src']];
    attrs.forEach(function (pair) {
      Array.from(doc.querySelectorAll(pair[0] + '[' + pair[1] + ']')).forEach(function (elm) {
        var path = resolveRef(baseDir, elm.getAttribute(pair[1]));
        if (path != null && files.has(path)) elm.setAttribute(pair[1], dataUrl(path, files.get(path)));
      });
    });
    Array.from(doc.querySelectorAll('[srcset]')).forEach(function (elm) {
      elm.setAttribute('srcset', rewriteSrcset(elm.getAttribute('srcset'), baseDir, files));
    });

    Array.from(doc.querySelectorAll('[style]')).forEach(function (elm) {
      elm.setAttribute('style', rewriteCss(elm.getAttribute('style'), baseDir, files, 0));
    });
    Array.from(doc.querySelectorAll('style')).forEach(function (st) {
      st.textContent = rewriteCss(st.textContent, baseDir, files, 0);
    });

    // Batch 6: give the game runtime access to its own files (fetch/XHR/src from code).
    var runtime = buildRuntimeShim(files, baseDir, modules);
    if (runtime) {
      var head = doc.head || doc.documentElement;
      var rs = doc.createElement('script');
      rs.textContent = runtime;
      head.insertBefore(rs, head.firstChild);
    }

    var dt = /<!doctype[^>]*>/i.exec(htmlText);
    return (dt ? dt[0] : '<!DOCTYPE html>') + '\n' + doc.documentElement.outerHTML;
  }

  /* ---------------------------------------------------------------
     Batch 6: runtime file access for zip games.
     This function is stringified and injected (first in <head>) into the
     unpacked game, so it must be self-contained and must not contain a
     closing script tag. It maps relative URLs to the zip's own files:
       - fetch() and XMLHttpRequest
       - src/href/poster set from code (property setters and setAttribute)
         on img, audio, video, source, track, script, link, input, embed
       - elements inserted later with such attributes (MutationObserver)
       - new Audio(url) and new Worker(url) (the worker itself gets no shim)
     Anything it does not recognise is passed through unchanged.
  ---------------------------------------------------------------- */
  function zipRuntimeShim(cfg) {
    try {
      var BASE = 'https://byog-zip.invalid/';
      var ORIGIN = 'https://byog-zip.invalid';
      var files = cfg.files;
      var hasOwn = Object.prototype.hasOwnProperty;
      var blobUrls = {};
      var lookup = function (u) {
        if (u == null) return null;
        try {
          if (typeof Request !== 'undefined' && u instanceof Request) u = u.url;
        } catch (e) {}
        u = String(u);
        if (!u || /^(blob|data|javascript|about|mailto):/i.test(u)) return null;
        var url;
        try { url = new URL(u, BASE + cfg.base); } catch (e) { return null; }
        if (url.origin !== ORIGIN) return null;
        var p = url.pathname.slice(1);
        try { p = decodeURIComponent(p); } catch (e) {}
        return hasOwn.call(files, p) ? p : null;
      };
      var bytes = function (p) {
        var b = atob(files[p][1]);
        var out = new Uint8Array(b.length);
        for (var i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
        return out;
      };
      var blobUrl = function (p) {
        if (!blobUrls[p]) blobUrls[p] = URL.createObjectURL(new Blob([bytes(p)], { type: files[p][0] }));
        return blobUrls[p];
      };
      var mapUrl = function (u) { var p = lookup(u); return p ? blobUrl(p) : null; };

      // fetch
      var nativeFetch = window.fetch;
      if (typeof nativeFetch === 'function') {
        window.fetch = function (input) {
          var p = lookup(input);
          if (p) {
            try {
              return Promise.resolve(new Response(new Blob([bytes(p)], { type: files[p][0] }), {
                status: 200, statusText: 'OK', headers: { 'Content-Type': files[p][0] }
              }));
            } catch (e) { return Promise.reject(e); }
          }
          return nativeFetch.apply(this, arguments);
        };
      }

      // XMLHttpRequest
      if (window.XMLHttpRequest) {
        var nativeOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function (method, url) {
          var m = mapUrl(url);
          if (m) {
            var args = Array.prototype.slice.call(arguments);
            args[1] = m;
            return nativeOpen.apply(this, args);
          }
          return nativeOpen.apply(this, arguments);
        };
      }

      // property setters
      var patchProp = function (ctor, prop) {
        if (!ctor || !ctor.prototype) return;
        var d = Object.getOwnPropertyDescriptor(ctor.prototype, prop);
        if (!d || !d.set || !d.configurable) return;
        Object.defineProperty(ctor.prototype, prop, {
          configurable: true,
          enumerable: d.enumerable,
          get: d.get,
          set: function (v) { var m = mapUrl(v); return d.set.call(this, m || v); }
        });
      };
      patchProp(window.HTMLImageElement, 'src');
      patchProp(window.HTMLMediaElement, 'src');
      patchProp(window.HTMLSourceElement, 'src');
      patchProp(window.HTMLTrackElement, 'src');
      patchProp(window.HTMLScriptElement, 'src');
      patchProp(window.HTMLLinkElement, 'href');
      patchProp(window.HTMLVideoElement, 'poster');
      patchProp(window.HTMLInputElement, 'src');
      patchProp(window.HTMLEmbedElement, 'src');

      // setAttribute
      var TAGS = { img: 1, audio: 1, video: 1, source: 1, track: 1, script: 1, link: 1, input: 1, embed: 1 };
      var ATTRS = { src: 1, href: 1, poster: 1 };
      var nativeSetAttribute = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (name, value) {
        var n = String(name).toLowerCase();
        if (ATTRS[n] === 1 && TAGS[this.localName] === 1) {
          var m = mapUrl(value);
          if (m) return nativeSetAttribute.call(this, name, m);
        }
        return nativeSetAttribute.apply(this, arguments);
      };

      // elements inserted later (innerHTML, insertAdjacentHTML, ...)
      var fixTree = function (node) {
        if (!node || node.nodeType !== 1) return;
        var list = [node];
        if (node.querySelectorAll) list = list.concat(Array.prototype.slice.call(node.querySelectorAll('img,audio,video,source,track,script,link,input,embed')));
        list.forEach(function (el) {
          if (TAGS[el.localName] !== 1) return;
          ['src', 'href', 'poster'].forEach(function (a) {
            var v = el.getAttribute(a);
            if (v == null) return;
            var m = mapUrl(v);
            if (m) nativeSetAttribute.call(el, a, m);
          });
        });
      };
      if (window.MutationObserver) {
        new MutationObserver(function (records) {
          records.forEach(function (r) { Array.prototype.forEach.call(r.addedNodes, fixTree); });
        }).observe(document, { childList: true, subtree: true });
      }

      // new Audio(url)
      var NativeAudio = window.Audio;
      if (typeof NativeAudio === 'function') {
        var Audio2 = function Audio(src) {
          return arguments.length ? new NativeAudio(mapUrl(src) || src) : new NativeAudio();
        };
        Audio2.prototype = NativeAudio.prototype;
        window.Audio = Audio2;
      }

      // new Worker(url) (classic workers only; the worker's own requests are not mapped)
      var NativeWorker = window.Worker;
      if (typeof NativeWorker === 'function') {
        var Worker2 = function Worker(url, opts) {
          var p = lookup(url);
          var isModule = opts && typeof opts === 'object' && opts.type === 'module';
          if (p && !isModule) {
            // Batch 8: classic workers from the zip get a small prelude so their
            // own importScripts(), fetch() and XMLHttpRequest can load zip files.
            try {
              var src = new TextDecoder('utf-8').decode(bytes(p));
              var dir = p.indexOf('/') < 0 ? '' : p.slice(0, p.lastIndexOf('/') + 1);
              var prelude = '(' + zipWorkerPrelude.toString() + ')(' + JSON.stringify({ base: dir, files: files }) + ');\n';
              var wurl = URL.createObjectURL(new Blob([prelude + src], { type: 'text/javascript' }));
              return opts === undefined ? new NativeWorker(wurl) : new NativeWorker(wurl, opts);
            } catch (e) { /* fall through to the plain mapping */ }
          }
          var m = p ? blobUrl(p) : null;
          return opts === undefined ? new NativeWorker(m || url) : new NativeWorker(m || url, opts);
        };
        Worker2.prototype = NativeWorker.prototype;
        window.Worker = Worker2;
      }

      // Batch 7: ES modules. Relative specifiers can't resolve against blob:
      // URLs, so the zip's import/export specifiers were rewritten (in the parent)
      // to absolute "byogzip:/path" URLs. This import map, inserted before any
      // module script runs, points each of those at a blob URL of the file.
      if (cfg.modules) {
        var imports = {};
        cfg.modules.forEach(function (p) {
          if (hasOwn.call(files, p)) imports['byogzip:/' + p.split('/').map(encodeURIComponent).join('/')] = blobUrl(p);
        });
        var im = document.createElement('script');
        im.type = 'importmap';
        im.textContent = JSON.stringify({ imports: imports });
        (document.head || document.documentElement).appendChild(im);
      }

      // Batch 8: CSS url() set from code (style properties, cssText, setAttribute,
      // inserted <style> blocks). Relative url()s that match a zip file become blob URLs.
      var fixCss = function (css) {
        if (css == null) return css;
        css = String(css);
        if (css.indexOf('url(') < 0) return css;
        return css.replace(/url\(\s*(["']?)([^"')]*)\1\s*\)/gi, function (m, q, ref) {
          var mm = mapUrl(ref.trim());
          return mm ? 'url("' + mm + '")' : m;
        });
      };
      if (window.CSSStyleDeclaration) {
        var proto = CSSStyleDeclaration.prototype;
        var dSet = Object.getOwnPropertyDescriptor(proto, 'setProperty');
        if (dSet && typeof dSet.value === 'function') {
          var nativeSetProperty = dSet.value;
          proto.setProperty = function (name, value, priority) {
            return nativeSetProperty.call(this, name, value == null ? value : fixCss(value), priority);
          };
        }
        var dCss = Object.getOwnPropertyDescriptor(proto, 'cssText');
        if (dCss && dCss.set && dCss.configurable) {
          Object.defineProperty(proto, 'cssText', {
            configurable: true, enumerable: dCss.enumerable, get: dCss.get,
            set: function (v) { return dCss.set.call(this, fixCss(v)); }
          });
        }
        Object.getOwnPropertyNames(proto).forEach(function (prop) {
          if (prop === 'cssText') return;
          var d = Object.getOwnPropertyDescriptor(proto, prop);
          if (!d || !d.set || !d.configurable) return;
          Object.defineProperty(proto, prop, {
            configurable: true, enumerable: d.enumerable, get: d.get,
            set: function (v) { return d.set.call(this, typeof v === 'string' && v.indexOf('url(') >= 0 ? fixCss(v) : v); }
          });
        });
      }
      var STYLE_TAGS = { style: 1 };
      var nativeSetAttributeStyle = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (name, value) {
        var n = String(name).toLowerCase();
        if (n === 'style' && typeof value === 'string' && value.indexOf('url(') >= 0) {
          return nativeSetAttributeStyle.call(this, name, fixCss(value));
        }
        return nativeSetAttributeStyle.apply(this, arguments);
      };
      var fixStyles = function (root) {
        if (!root || root.nodeType !== 1) return;
        var els = [root];
        if (root.querySelectorAll) els = els.concat(Array.prototype.slice.call(root.querySelectorAll('[style],style')));
        els.forEach(function (el) {
          var v = el.getAttribute && el.getAttribute('style');
          if (v && v.indexOf('url(') >= 0) {
            var f = fixCss(v);
            if (f !== v) nativeSetAttributeStyle.call(el, 'style', f);
          }
          if (el.localName === 'style' && el.textContent.indexOf('url(') >= 0) {
            var t = fixCss(el.textContent);
            if (t !== el.textContent) el.textContent = t;
          }
        });
      };
      if (window.MutationObserver) {
        new MutationObserver(function (records) {
          records.forEach(function (r) {
            if (r.type === 'attributes') fixStyles(r.target);
            else Array.prototype.forEach.call(r.addedNodes, function (n) {
              if (n.nodeType === 1) fixStyles(n);
              else if (n.parentNode && n.parentNode.localName === 'style') fixStyles(n.parentNode);
            });
          });
        }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
      }
    } catch (err) { /* the shim must never take the game down */ }
  }


  // Batch 8: runs at the top of a classic worker created from a zip file.
  // Maps importScripts(), fetch() and XMLHttpRequest to the zip's own files.
  // Self-contained; must not contain a closing script tag.
  function zipWorkerPrelude(cfg) {
    try {
      var files = cfg.files;
      var hasOwn = Object.prototype.hasOwnProperty;
      var lookup = function (u) {
        if (u == null) return null;
        u = String(u);
        if (!u || /^(blob|data|javascript|about):/i.test(u)) return null;
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u) || u.indexOf('//') === 0) return null;
        u = u.split('#')[0].split('?')[0];
        try { u = decodeURIComponent(u); } catch (e) {}
        var parts = u.charAt(0) === '/' ? [] : cfg.base.split('/').filter(Boolean);
        var segs = u.split('/');
        for (var i = 0; i < segs.length; i++) {
          var s = segs[i];
          if (s === '' || s === '.') continue;
          if (s === '..') { parts.pop(); continue; }
          parts.push(s);
        }
        var p = parts.join('/');
        return hasOwn.call(files, p) ? p : null;
      };
      var text = function (p) { return new TextDecoder('utf-8').decode(bytes(p)); };
      var bytes = function (p) {
        var b = atob(files[p][1]);
        var out = new Uint8Array(b.length);
        for (var i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
        return out;
      };
      var nativeImport = self.importScripts;
      if (typeof nativeImport === 'function') {
        self.importScripts = function () {
          for (var i = 0; i < arguments.length; i++) {
            var p = lookup(arguments[i]);
            if (p) (0, eval)(text(p) + '\n//# sourceURL=byogzip-' + p);
            else nativeImport.call(self, arguments[i]);
          }
        };
      }
      var nativeFetch = self.fetch;
      if (typeof nativeFetch === 'function') {
        self.fetch = function (input) {
          var u = input;
          try { if (typeof Request !== 'undefined' && input instanceof Request) u = input.url; } catch (e) {}
          var p = lookup(u);
          if (p) {
            return Promise.resolve(new Response(bytes(p), { status: 200, statusText: 'OK', headers: { 'Content-Type': files[p][0] } }));
          }
          return nativeFetch.apply(this, arguments);
        };
      }
      if (self.XMLHttpRequest) {
        var nativeOpen = XMLHttpRequest.prototype.open;
        var origOpen = nativeOpen;
        XMLHttpRequest.prototype.open = function (method, url) {
          var p = lookup(url);
          if (p) {
            var blob = URL.createObjectURL(new Blob([bytes(p)], { type: files[p][0] }));
            var args = Array.prototype.slice.call(arguments);
            args[1] = blob;
            return origOpen.apply(this, args);
          }
          return origOpen.apply(this, arguments);
        };
      }
    } catch (err) { /* never break the worker */ }
  }

  function escapeInline(json) {
    return json
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  // Runtime map is skipped for very large games (it holds a second copy of every file).
  var RUNTIME_MAP_MAX_BYTES = 60 * 1024 * 1024;

  // Batch 7: ES module support helpers.
  // Matches string specifiers in: import ... from "x", export ... from "x",
  // import "x" and import("x") (literal only). Only relative/root specifiers.
  var SPEC_RE = /(?<![.\w$])(\bfrom\s*|\bimport\s*\(?\s*)(["'])((?:\.{1,2}\/|\/)[^"'\n]*)\2/g;
  function zipModuleUrl(path) { return 'byogzip:/' + path.split('/').map(encodeURIComponent).join('/'); }
  function rewriteSpecifiers(text, dir, files, used, rootDir) {
    return text.replace(SPEC_RE, function (m, lead, q, spec) {
      var path = resolveRef(dir, spec);
      // A root-relative "/x.js" in a zip with one top-level folder means that folder's x.js.
      if ((path == null || !files.has(path)) && spec.charAt(0) === '/' && rootDir) path = resolveRef(rootDir, spec.slice(1));
      if (path == null || !files.has(path)) return m;
      if (used.indexOf(path) < 0) used.push(path);
      return lead + q + zipModuleUrl(path) + q;
    });
  }
  function runtimeAllowed(files) {
    var total = 0;
    files.forEach(function (b) { total += b.length; });
    return total <= RUNTIME_MAP_MAX_BYTES;
  }

  function buildRuntimeShim(files, baseDir, modules) {
    var total = 0;
    files.forEach(function (b) { total += b.length; });
    if (total > RUNTIME_MAP_MAX_BYTES) return null;
    var map = {};
    files.forEach(function (b, path) { map[path] = [mimeFor(path), toBase64(b)]; });
    return '(' + zipRuntimeShim.toString().replace('zipWorkerPrelude.toString()', function () { return JSON.stringify(zipWorkerPrelude.toString()); }) + ')(' + escapeInline(JSON.stringify({ base: baseDir, files: map, modules: modules || null })) + ');';
  }

  async function unpack(buffer) {
    var files = await readZip(buffer);
    if (!files.size) throw ZipError('This .zip is empty.');
    var entry = findEntry(files);
    return buildHtml(files, entry);
  }

  window.BYOGZip = Object.freeze({ unpack: unpack, LIMITS: LIMITS, read: readZip, write: write, mimeFor: mimeFor });
})();
