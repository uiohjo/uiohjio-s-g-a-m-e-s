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

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') throw ZipError('This browser cannot unpack .zip files. Please load the game as a single .html file.');
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function readZip(buffer) {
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
      var flags = view.getUint16(p + 8, true);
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
      if (rawName.endsWith('/')) continue;
      var name = normalizePath(rawName);
      if (name === null || name === '') continue;
      if (/(^|\/)__MACOSX\//.test(name) || /(^|\/)\.DS_Store$/.test(name)) continue;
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
        try { out = await inflateRaw(data); } catch (e) { if (e && e.byogZip) throw e; throw ZipError('This .zip archive is damaged.'); }
      }
      files.set(name, out);
    }
    return files;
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

    var dt = /<!doctype[^>]*>/i.exec(htmlText);
    return (dt ? dt[0] : '<!DOCTYPE html>') + '\n' + doc.documentElement.outerHTML;
  }

  async function unpack(buffer) {
    var files = await readZip(buffer);
    if (!files.size) throw ZipError('This .zip is empty.');
    var entry = findEntry(files);
    return buildHtml(files, entry);
  }

  window.BYOGZip = Object.freeze({ unpack: unpack, LIMITS: LIMITS });
})();
