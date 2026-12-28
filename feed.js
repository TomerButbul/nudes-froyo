// nudes — live Instagram feed, "now showing".
// Fetches the Behold JSON feed through our cached /api/feed proxy (keeps us under
// Behold's free monthly limit) and shows the 5 newest posts one at a time:
//   • the newest post plays big (reels play muted, photos sit on a blurred copy of
//     themselves so nothing is cropped), then the show moves on by itself;
//   • progress bars on top show where we are; the list beside it lets you jump;
//   • the big post links to the actual post on Instagram;
//   • the show waits while you hover it, while the tab is in the background and
//     while it is scrolled out of view;
//   • every 10 minutes the feed is asked again, and a new post goes to the front.
// With "reduce motion" on, nothing moves by itself: pick posts from the list.
// If the fetch fails, the static fallback tiles already in the markup stay put.
(function () {
  var track = document.querySelector('[data-feed]');
  if (!track) return;

  var COUNT = 5;                 // posts in the show
  var PHOTO_MS = 5000;           // how long a photo stays up
  var REEL_MS = 9000;            // how long a reel stays up
  var NEW_MS = 3 * 86400000;     // "new" tag for posts younger than 3 days
  var REFRESH_MS = 10 * 60000;   // ask for new posts this often
  var PROFILE = 'https://instagram.com/nudesyogurt';
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var posts = [], current = 0, signature = '';   // posts: [{ post, src, tall }]
  var root = null, bars = null, stage = null, list = null, video = null;
  var hovering = false, offscreen = false;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function isVideo(p) { return p.mediaType === 'VIDEO' || !!p.isReel; }
  function square(p) {
    var s = p.sizes || {};
    return (s.large && s.large.mediaUrl) || (s.medium && s.medium.mediaUrl) || (s.full && s.full.mediaUrl) || '';
  }
  // reels: the native 9:16 frame; photos and albums: Behold's permanent copy
  function poster(p) { return isVideo(p) ? (p.thumbnailUrl || square(p)) : (square(p) || p.mediaUrl || ''); }
  function small(p) { var s = p.sizes || {}; return (s.small && s.small.mediaUrl) || square(p) || p.thumbnailUrl || ''; }
  function caption(p) { return String(p.prunedCaption || p.caption || '').replace(/\s+/g, ' ').trim(); }
  function when(p) {
    // Instagram writes "+0000"; Safari only reads "+00:00"
    var t = Date.parse(String(p.timestamp || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return isNaN(t) ? 0 : t;
  }
  function ago(p) {
    var t = when(p); if (!t) return '';
    var m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.round(m / 60) + ' h ago';
    if (m < 43200) return Math.round(m / 1440) + ' d ago';
    if (m < 525600) return Math.round(m / 43200) + ' mo ago';
    return Math.round(m / 525600) + ' y ago';
  }
  function isNew(p) { var t = when(p); return !!t && Date.now() - t < NEW_MS; }
  // Picture links can die (Instagram's are temporary, Behold's can fail), so every post is
  // test-loaded first: the reel's 9:16 frame, then Behold's square. A post with no picture
  // that loads is left out of the show instead of leaving an empty frame.
  function tryImage(url) {
    return new Promise(function (resolve) {
      if (!url) return resolve(false);
      var im = new Image(), timer = setTimeout(function () { resolve(false); }, 8000);
      im.onload = function () { clearTimeout(timer); resolve(true); };
      im.onerror = function () { clearTimeout(timer); resolve(false); };
      im.src = url;
    });
  }
  function ready(p) {
    var first = poster(p), second = square(p);
    return tryImage(first).then(function (ok) {
      if (ok) return { post: p, src: first, tall: isVideo(p) && first === p.thumbnailUrl };
      if (!second || second === first) return null;
      return tryImage(second).then(function (ok2) { return ok2 ? { post: p, src: second, tall: false } : null; });
    });
  }

  function paused() { return hovering || offscreen || document.hidden; }
  function applyPause() {
    if (!root) return;
    var p = paused();
    root.classList.toggle('is-paused', p);
    if (video) { if (p) video.pause(); else play(video); }
  }
  function play(v) { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); }

  function build() {
    root = el('div', 'show');
    var main = el('div', 'show__main');
    bars = el('div', 'show__bars'); bars.setAttribute('aria-hidden', 'true');
    stage = el('a', 'show__stage'); stage.target = '_blank'; stage.rel = 'noopener';
    main.appendChild(bars); main.appendChild(stage);
    list = el('div', 'show__list');
    root.appendChild(main); root.appendChild(list);

    // the bar finishing is what moves the show on, so a paused bar is a paused show
    bars.addEventListener('animationend', function () { show((current + 1) % posts.length); });
    list.addEventListener('click', function (e) {
      var row = e.target.closest && e.target.closest('[data-i]');
      if (row) show(+row.getAttribute('data-i'));
    });
    stage.addEventListener('mouseenter', function () { hovering = true; applyPause(); });
    stage.addEventListener('mouseleave', function () { hovering = false; applyPause(); });
    document.addEventListener('visibilitychange', applyPause);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        offscreen = !entries[entries.length - 1].isIntersecting; applyPause();
      }, { threshold: 0.25 }).observe(stage);
    }

    track.hidden = true;
    track.parentNode.insertBefore(root, track.nextSibling);
  }

  function renderList() {
    list.textContent = '';
    list.appendChild(el('span', 'show__label', 'latest posts'));
    posts.forEach(function (item, i) {
      var p = item.post;
      var row = el('button', 'show__row'); row.type = 'button'; row.setAttribute('data-i', i);
      var img = el('img', 'show__thumb'); img.src = small(p) || item.src; img.alt = ''; img.decoding = 'async';
      img.addEventListener('error', function () { if (img.src !== item.src) img.src = item.src; });
      var text = el('span', 'show__text');
      text.appendChild(el('strong', '', caption(p) || 'nudes on instagram'));
      text.appendChild(el('span', '', (isVideo(p) ? 'reel · ' : '') + ago(p)));
      row.appendChild(img); row.appendChild(text);
      if (isNew(p)) row.appendChild(el('span', 'show__new', 'new'));
      list.appendChild(row);
    });
  }

  function show(i) {
    current = i;
    var item = posts[i], p = item.post, src = item.src, text = caption(p);

    bars.textContent = '';
    posts.forEach(function (_item, n) {
      var bar = el('span', n < i ? 'is-done' : (n === i ? 'is-now' : ''));
      var fill = el('i');
      if (n === i) fill.style.animationDuration = (isVideo(p) ? REEL_MS : PHOTO_MS) + 'ms';
      bar.appendChild(fill); bars.appendChild(bar);
    });

    stage.textContent = ''; video = null;
    stage.href = p.permalink || PROFILE;
    stage.setAttribute('aria-label', (text || 'nudes on Instagram').slice(0, 90) + ' (opens Instagram)');
    var bg = el('img', 'show__bg'); bg.src = src; bg.alt = ''; bg.setAttribute('aria-hidden', 'true');
    var img = el('img', 'show__img' + (item.tall ? ' show__img--fill' : '')); img.src = src; img.alt = text || 'nudes on Instagram'; img.decoding = 'async';
    stage.appendChild(bg); stage.appendChild(img);

    if (isVideo(p) && p.mediaUrl && !reduceMotion) {
      video = el('video', 'show__vid');
      video.muted = true; video.loop = true; video.playsInline = true;
      video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
      video.preload = 'auto'; video.src = p.mediaUrl;
      var v = video;
      v.addEventListener('playing', function () { v.classList.add('is-playing'); });
      stage.appendChild(v);
    }
    if (isNew(p)) stage.appendChild(el('span', 'show__new', 'new'));
    var cap = el('span', 'show__cap');
    if (text) cap.appendChild(el('span', 'show__cap-text', text));
    cap.appendChild(el('span', 'show__cap-meta', [ago(p), 'see it on instagram →'].filter(Boolean).join(' · ')));
    stage.appendChild(cap);

    [].forEach.call(list.querySelectorAll('[data-i]'), function (row) {
      var on = +row.getAttribute('data-i') === i;
      row.classList.toggle('is-on', on);
      if (on) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
    });
    applyPause();
  }

  function load() {
    return fetch('/api/feed')
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (data) {
        var all = (data && data.posts) || [];
        var sig = all.map(function (p) { return p.id || p.permalink; }).join('|');
        if (!all.length || sig === signature) return;    // nothing new: keep what is on screen
        return Promise.all(all.map(ready)).then(function (checked) {
          var fresh = checked.filter(Boolean).slice(0, COUNT);
          if (!fresh.length) return;                     // no picture loads: keep what is on screen
          signature = sig; posts = fresh;
          if (!root) build();
          renderList();
          show(0);
        });
      });
  }

  load().catch(function () { /* leave the static fallback tiles in place */ });
  setInterval(function () {
    if (!document.hidden) load().catch(function () { /* keep showing what we have */ });
  }, REFRESH_MS);
})();
