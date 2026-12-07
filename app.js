/* ==========================================================================
   AURELLA CROCHET — app.js
   Loads live products + settings from the Google Sheet (via Apps Script),
   renders the shop, search, product page, cart and checkout.
   ========================================================================== */
(function () {
  'use strict';

  var CFG = window.AURELLA_CONFIG || {};
  var API = String(CFG.API_URL || '').trim();
  var API_OK = /^https:\/\/script\.google(usercontent)?\.com\//.test(API);
  var CACHE_KEY = 'aurella_shop_v1';
  var CART_KEY = 'aurella_cart_v2';
  var PAGE = document.body.getAttribute('data-page');

  var state = {
    products: [], byId: {}, categories: [], loaded: false, content: null,
    settings: { shipping_charge: 70, free_shipping_min: 500, upi_id: '', upi_name: 'Aurella Crochet', whatsapp: '917259309613' }
  };

  var PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#F4ECDD"/>' +
    '<text x="50" y="58" font-size="30" text-anchor="middle">🧶</text></svg>');

  /* ---------------- small helpers ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN'); }
  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
  function safeUrl(u) { u = String(u || '').trim(); return /^(https:\/\/|images\/)/.test(u) ? u : ''; }
  function imgs(p) { var a = (p.images || []).map(safeUrl).filter(Boolean); return a.length ? a : [PLACEHOLDER]; }
  function firstImg(p) { return imgs(p)[0]; }
  function link(p) { return 'product.html?id=' + encodeURIComponent(p.id); }
  function waUrl(text) { return 'https://wa.me/' + String(state.settings.whatsapp || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(text); }
  function shippingFor(sub) {
    var s = state.settings;
    return sub >= Number(s.free_shipping_min) ? 0 : Number(s.shipping_charge) || 0;
  }

  /* ---------------- data loading ---------------- */
  function apply(data) {
    if (!data || !Array.isArray(data.products)) return;
    state.products = data.products;
    state.byId = {};
    state.categories = [];
    data.products.forEach(function (p) {
      state.byId[p.id] = p;
      if (state.categories.indexOf(p.category) < 0) state.categories.push(p.category);
    });
    if (data.content) state.content = data.content;
    if (data.settings) Object.keys(data.settings).forEach(function (k) {
      if (data.settings[k] !== '' && data.settings[k] != null) state.settings[k] = data.settings[k];
    });
  }

  function load() {
    var cached = store(CACHE_KEY);
    if (cached) { apply(cached); state.loaded = true; renderAll(); }

    if (!API_OK) {
      state.loaded = true;
      renderAll('The shop is being set up — please message us on WhatsApp to order.');
      return;
    }
    var ctrl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
    fetch(API + '?action=shop', ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { return r.json(); })
      .then(function (data) {
        clearTimeout(t);
        if (!data.ok) throw new Error(data.error || 'Could not load products');
        apply(data);
        state.loaded = true;
        store(CACHE_KEY, { products: data.products, settings: data.settings, content: data.content });
        renderAll();
      })
      .catch(function () {
        clearTimeout(t);
        state.loaded = true;
        if (!cached) renderAll('Couldn\'t load products right now. Please refresh, or order on WhatsApp.');
      });
  }

  /* ---------------- cart ---------------- */
  function getCart() { var c = store(CART_KEY); return Array.isArray(c) ? c : []; }
  function setCart(c) { store(CART_KEY, c.filter(function (i) { return i.qty > 0; })); refreshCartUI(); }
  function qtyOf(id) { var i = getCart().filter(function (x) { return x.id === id; })[0]; return i ? i.qty : 0; }
  function setQty(id, q) {
    var c = getCart(), found = false;
    q = Math.max(0, Math.min(50, q));
    c.forEach(function (i) { if (i.id === id) { i.qty = q; found = true; } });
    if (!found && q > 0) c.push({ id: id, qty: q });
    setCart(c);
  }
  function cartLines() {
    return getCart().map(function (i) {
      var p = state.byId[i.id];
      return p ? { id: i.id, qty: i.qty, p: p, line: (Number(p.price) || 0) * i.qty } : null;
    }).filter(Boolean);
  }
  function cartTotals() {
    var lines = cartLines();
    var sub = lines.reduce(function (a, l) { return a + l.line; }, 0);
    var ship = lines.length ? shippingFor(sub) : 0;
    return { lines: lines, sub: sub, ship: ship, total: sub + ship };
  }

  function atcHTML(id) {
    var q = qtyOf(id);
    if (!q) return '<button type="button" class="btn-add-to-cart" data-add="' + esc(id) + '">🛒 Add to Cart</button>';
    return '<div class="atc-stepper"><button type="button" class="atc-qty-btn" data-dec="' + esc(id) + '" aria-label="Decrease">−</button>' +
      '<span class="atc-qty-val">' + q + '</span>' +
      '<button type="button" class="atc-qty-btn" data-inc="' + esc(id) + '" aria-label="Increase">+</button></div>' +
      '<a class="atc-go" href="cart.html">Cart →</a>';
  }

  var lastCount = null;
  function floatingCart() {
    var f = $('#floating-cart');
    if (!f && PAGE !== 'cart') {
      f = document.createElement('a');
      f.id = 'floating-cart'; f.className = 'floating-cart'; f.href = 'cart.html'; f.hidden = true;
      f.setAttribute('aria-label', 'View cart');
      f.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0"/></svg><span class="cart-badge">0</span>';
      document.body.appendChild(f);
    }
    return f;
  }

  function refreshCartUI() {
    var n = getCart().reduce(function (a, i) { return a + i.qty; }, 0);
    var f = floatingCart();
    if (f) {
      f.hidden = !n;
      if (lastCount !== null && n > lastCount) { f.classList.remove('bump'); void f.offsetWidth; f.classList.add('bump'); }
    }
    lastCount = n;
    $$('.cart-badge').forEach(function (b) { b.textContent = n; b.hidden = !n; });
    $$('.atc-control[data-id]').forEach(function (el) { el.innerHTML = atcHTML(el.getAttribute('data-id')); });
    if (PAGE === 'cart') renderCart();
  }

  function toast(html) {
    var old = $('#cart-toast'); if (old) old.remove();
    var t = document.createElement('div');
    t.id = 'cart-toast'; t.className = 'cart-toast'; t.innerHTML = html;
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('cart-toast-show'); }, 10);
    setTimeout(function () { t.classList.remove('cart-toast-show'); setTimeout(function () { t.remove(); }, 400); }, 2600);
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-add],[data-inc],[data-dec]');
    if (!b) return;
    e.preventDefault();
    var id = b.getAttribute('data-add') || b.getAttribute('data-inc') || b.getAttribute('data-dec');
    if (b.hasAttribute('data-add')) {
      setQty(id, 1);
      var p = state.byId[id];
      toast('🧶 <strong>' + esc(p ? p.name : 'Item') + '</strong> added! <a href="cart.html">View cart →</a>');
    } else if (b.hasAttribute('data-inc')) setQty(id, qtyOf(id) + 1);
    else setQty(id, qtyOf(id) - 1);
  });

  /* ---------------- product cards ---------------- */
  function cardHTML(p) {
    var list = imgs(p), n = list.length;
    return '<article class="product-card" id="p-' + esc(p.id) + '">' +
      '<a class="product-img" href="' + link(p) + '"' + (n > 1 ? ' data-imgs="' + esc(JSON.stringify(list.slice(0, 6))) + '"' : '') + '>' +
        '<img src="' + esc(list[0]) + '" alt="' + esc(p.name) + '" loading="lazy" decoding="async" width="600" height="800">' +
        (n > 1 ? '<span class="card-dots">' + list.slice(0, 6).map(function (_, i) { return '<i' + (i ? '' : ' class="on"') + '></i>'; }).join('') + '</span>' : '') +
      '</a>' +
      '<a href="' + link(p) + '" class="product-card-link"><h4>' + esc(p.name) + '</h4></a>' +
      '<span class="price">' + (p.price ? money(p.price) : 'Price on request') + '</span>' +
      '<div class="product-card-actions"><div class="atc-control" data-id="' + esc(p.id) + '">' + atcHTML(p.id) + '</div></div>' +
    '</article>';
  }

  /* ---------------- auto-rotating card photos ---------------- */
  var cycleSeen = typeof WeakSet !== 'undefined' ? new WeakSet() : null, visible = [], cycleIO = null, cycleTimer = null;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function initCycles() {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    if (!cycleIO) cycleIO = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var i = visible.indexOf(e.target);
        if (e.isIntersecting && i < 0) visible.push(e.target);
        if (!e.isIntersecting && i >= 0) visible.splice(i, 1);
      });
    }, { threshold: 0.5 });
    visible = visible.filter(function (el) { return document.body.contains(el); });
    $$('[data-imgs]').forEach(function (el) {
      if (cycleSeen && cycleSeen.has(el)) return;
      if (cycleSeen) cycleSeen.add(el);
      el.addEventListener('mouseenter', function () { el._pause = true; });
      el.addEventListener('mouseleave', function () { el._pause = false; });
      cycleIO.observe(el);
    });
    if (!cycleTimer) cycleTimer = setInterval(function () {
      if (document.hidden) return;
      visible.forEach(function (el, k) {
        if (el._pause || el._busy) return;
        // stagger so cards don't all change at the same moment
        setTimeout(function () { stepCard(el); }, k * 350);
      });
    }, 3200);
  }
  function stepCard(el) {
    var list; try { list = JSON.parse(el.getAttribute('data-imgs')); } catch (e) { return; }
    var img = el.querySelector('img'), i = ((el._i || 0) + 1) % list.length, pre = new Image();
    el._busy = true;
    pre.onload = pre.onerror = function () {
      img.style.opacity = 0;
      setTimeout(function () {
        img.src = list[i]; img.style.opacity = 1; el._i = i; el._busy = false;
        $$('.card-dots i', el).forEach(function (d, j) { d.classList.toggle('on', j === i); });
      }, 300);
    };
    pre.src = list[i];
  }

  /* ---------------- home page ---------------- */
  var activeTab = 'all';
  function renderHome(msg) {
    var grid = $('#gallery-grid'), tabs = $('#gallery-tabs');
    if (!grid) return;
    if (!state.products.length) {
      grid.innerHTML = '<p class="loading-note">' + esc(msg || (state.loaded ? 'New designs coming soon!' : 'Loading products…')) + '</p>';
      tabs.innerHTML = ''; $('#featured-grid').innerHTML = '';
      return;
    }
    if (activeTab !== 'all' && state.categories.indexOf(activeTab) < 0) activeTab = 'all';
    tabs.innerHTML = ['all'].concat(state.categories).map(function (c) {
      return '<button class="tab-btn' + (c === activeTab ? ' active' : '') + '" role="tab" aria-selected="' + (c === activeTab) + '" data-tab="' + esc(c) + '">' + (c === 'all' ? 'All' : esc(c)) + '</button>';
    }).join('');
    grid.innerHTML = state.categories.map(function (c) {
      var items = state.products.filter(function (p) { return p.category === c; });
      return '<div class="gallery-category" data-category="' + esc(c) + '"' + (activeTab !== 'all' && activeTab !== c ? ' hidden' : '') + '>' +
        '<h3 class="category-title">' + esc(c) + '</h3><div class="product-grid">' + items.map(cardHTML).join('') + '</div></div>';
    }).join('');

    // Featured: one card per category
    $('#featured-grid').innerHTML = state.categories.slice(0, 6).map(function (c) {
      var items = state.products.filter(function (p) { return p.category === c; });
      var withImg = items.filter(function (p) { return (p.images || []).length; })[0] || items[0];
      return '<article class="featured-card">' +
        '<a class="featured-img" href="#gallery" data-goto-tab="' + esc(c) + '"><img src="' + esc(firstImg(withImg)) + '" alt="' + esc(c) + '" loading="lazy" decoding="async" width="600" height="600"></a>' +
        '<h3>' + esc(c) + '</h3><p>' + items.length + ' design' + (items.length > 1 ? 's' : '') + ' · from ' + money(Math.min.apply(null, items.map(function (p) { return Number(p.price) || 0; }))) + '</p>' +
        '<a href="#gallery" class="btn btn-outline btn-small" data-goto-tab="' + esc(c) + '">View Collection</a></article>';
    }).join('');

    // Instagram strip from real product photos
    var photos = state.products.filter(function (p) { return (p.images || []).length; }).slice(0, 5);
    var ig = $('#insta-grid');
    if (ig) {
      var cta = ig.querySelector('.insta-cta');
      $$('.insta-item:not(.insta-cta)', ig).forEach(function (n) { n.remove(); });
      photos.forEach(function (p) {
        var a = document.createElement('a');
        a.className = 'insta-item'; a.href = link(p);
        a.innerHTML = '<img src="' + esc(firstImg(p)) + '" alt="' + esc(p.name) + '" loading="lazy" width="400" height="400">';
        ig.insertBefore(a, cta);
      });
      ig.classList.toggle('insta-grid--solo', !photos.length);
    }
    startHero();
    initCycles();
  }

  function showTab(c) {
    activeTab = c;
    $$('.tab-btn').forEach(function (b) { var on = b.getAttribute('data-tab') === c; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    $$('.gallery-category').forEach(function (g) { g.hidden = !(c === 'all' || g.getAttribute('data-category') === c); });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-tab]');
    if (t) { showTab(t.getAttribute('data-tab')); return; }
    var g = e.target.closest('[data-goto-tab]');
    if (g) { e.preventDefault(); showTab(g.getAttribute('data-goto-tab')); $('#gallery').scrollIntoView({ behavior: 'smooth' }); }
  });

  var heroTimer = null;
  function startHero() {
    var img = $('#hero-img');
    if (!img || heroTimer) return;
    var list = state.products.filter(function (p) { return (p.images || []).length; }).map(function (p) { return { src: firstImg(p), p: p }; }).slice(0, 8);
    if (list.length < 2) return;
    var i = -1;
    heroTimer = setInterval(function () {
      i = (i + 1) % list.length;
      var pre = new Image();
      pre.onload = function () {
        img.style.opacity = 0;
        setTimeout(function () { img.src = list[i].src; img.alt = list[i].p.name; $('#hero-frame').href = link(list[i].p); img.style.opacity = 1; }, 350);
      };
      pre.src = list[i].src;
    }, 4500);
  }

  /* ---------------- product page ---------------- */
  function renderProduct(msg) {
    var id = new URLSearchParams(location.search).get('id');
    var p = state.byId[id];
    if (!p) {
      if (state.loaded) $('#pdp').innerHTML = '<div class="container empty-state"><h2>' + esc(msg || 'Product not found') + '</h2><a href="index.html#gallery" class="btn btn-primary">← Back to shop</a></div>';
      return;
    }
    document.title = p.name + ' | Aurella Crochet';
    var md = $('meta[name="description"]');
    if (md) md.setAttribute('content', (p.description || p.name + ' — handmade crochet by Aurella Crochet.').slice(0, 155));
    $('#bc-name').textContent = p.name;
    $('#bc-cat').textContent = p.category;
    $('#pdp-category').textContent = p.category;
    $('#pdp-title').textContent = p.name;
    $('#pdp-price').textContent = p.price ? money(p.price) : 'Price on request';
    $('#pdp-description').textContent = p.description || '';
    var d = p.details || {};
    var rows = [['Material', d.material], ['Sizes', d.sizes], ['Dimensions', d.dimensions], ['Care', d.care], ['Delivery time', d.deliveryTime], ['Customisable', d.customizable]]
      .filter(function (r) { return r[1]; });
    $('#pdp-details').innerHTML = rows.length ? '<table class="details-table"><tbody>' + rows.map(function (r) {
      return '<tr><th>' + r[0] + '</th><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</tbody></table>' : '';
    var atc = $('#pdp-atc'); atc.setAttribute('data-id', p.id); atc.innerHTML = atcHTML(p.id);
    $('#pdp-wa').href = waUrl('Hi Aurella Crochet! I\'m interested in "' + p.name + '" (' + money(p.price) + ').\n' + location.href);

    // gallery
    var list = imgs(p), cur = 0, main = $('#pdp-main-img');
    clearInterval(renderProduct.timer);
    function user(i) { clearInterval(renderProduct.timer); go(i); }
    function go(i) {
      cur = (i + list.length) % list.length;
      main.src = list[cur]; main.alt = p.name + ' — photo ' + (cur + 1);
      $$('.pdp-thumb').forEach(function (t, k) { t.classList.toggle('active', k === cur); });
    }
    $('#pdp-thumbs').innerHTML = list.length > 1 ? list.map(function (s, k) {
      return '<button class="pdp-thumb" data-k="' + k + '" aria-label="Photo ' + (k + 1) + '"><img src="' + esc(s) + '" alt="" loading="lazy"></button>'; }).join('') : '';
    $$('.pdp-thumb').forEach(function (t) { t.onclick = function () { user(Number(t.getAttribute('data-k'))); }; });
    $('#pdp-prev').hidden = $('#pdp-next').hidden = list.length < 2;
    $('#pdp-prev').onclick = function () { user(cur - 1); };
    $('#pdp-next').onclick = function () { user(cur + 1); };
    var sx = 0, wrap = main.parentElement;
    wrap.ontouchstart = function (e) { sx = e.changedTouches[0].clientX; };
    wrap.ontouchend = function (e) { var dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) user(cur + (dx < 0 ? 1 : -1)); };
    go(0);
    if (list.length > 1 && !reduceMotion) renderProduct.timer = setInterval(function () { if (!document.hidden) go(cur + 1); }, 3500);

    // SEO structured data
    var ld = $('#product-ld') || document.head.appendChild(Object.assign(document.createElement('script'), { id: 'product-ld', type: 'application/ld+json' }));
    ld.textContent = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: p.name, image: list.filter(function (s) { return s !== PLACEHOLDER; }),
      description: p.description || p.name, brand: { '@type': 'Brand', name: 'Aurella Crochet' }, category: p.category,
      offers: { '@type': 'Offer', priceCurrency: 'INR', price: p.price, availability: 'https://schema.org/InStock', url: location.href } });

    // more products, same category first
    var more = state.products.filter(function (x) { return x.id !== p.id; })
      .sort(function (a, b) { return (b.category === p.category) - (a.category === p.category); }).slice(0, 12);
    $('#browse-carousel').innerHTML = more.map(function (x) {
      return '<a class="browse-card" href="' + link(x) + '"><div class="browse-card-img"><img src="' + esc(firstImg(x)) + '" alt="' + esc(x.name) + '" loading="lazy"></div>' +
        '<div class="browse-card-info"><p class="browse-card-name">' + esc(x.name) + '</p><p class="browse-card-price">' + money(x.price) + '</p></div></a>';
    }).join('');
  }

  /* ---------------- search ---------------- */
  var fuse = null, fuseFor = null;
  function search(q, limit) {
    q = String(q || '').trim(); if (!q) return [];
    if (window.Fuse) {
      if (fuseFor !== state.products) {
        fuse = new Fuse(state.products, { threshold: 0.4, ignoreLocation: true,
          keys: [{ name: 'name', weight: 0.55 }, { name: 'category', weight: 0.2 }, { name: 'keywords', weight: 0.15 }, { name: 'description', weight: 0.1 }] });
        fuseFor = state.products;
      }
      return fuse.search(q, { limit: limit || 24 }).map(function (r) { return r.item; });
    }
    var s = q.toLowerCase();
    return state.products.filter(function (p) {
      return (p.name + ' ' + p.category + ' ' + (p.keywords || []).join(' ') + ' ' + p.description).toLowerCase().indexOf(s) >= 0;
    }).slice(0, limit || 24);
  }

  function initSearchBox() {
    var toggle = $('#search-toggle'), box = $('#search-box'), input = $('#search-input'), sug = $('#search-suggestions');
    if (!toggle) return;
    function open(v) { box.classList.toggle('open', v); toggle.setAttribute('aria-expanded', v); if (v) setTimeout(function () { input.focus(); }, 50); }
    toggle.onclick = function () { open(!box.classList.contains('open')); };
    document.addEventListener('click', function (e) { if (!$('#nav-search').contains(e.target)) open(false); });
    input.addEventListener('input', function () {
      var res = search(input.value, 6);
      sug.innerHTML = res.map(function (p) {
        return '<a class="search-suggestion" href="' + link(p) + '"><span class="search-suggestion-thumb"><img src="' + esc(firstImg(p)) + '" alt=""></span>' +
          '<span class="search-suggestion-info"><span class="search-suggestion-name">' + esc(p.name) + '</span><span class="search-suggestion-price">' + money(p.price) + '</span></span></a>';
      }).join('');
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Escape') open(false); });
  }

  function renderSearch() {
    var q = new URLSearchParams(location.search).get('q') || '';
    var grid = $('#results-grid'); if (!grid) return;
    $('#search-input').value = q;
    if (!q) { $('#results-title').textContent = 'Search products'; grid.innerHTML = ''; return; }
    $('#results-title').textContent = 'Results for “' + q + '”';
    var res = search(q, 24), note = $('#results-note');
    note.hidden = !!res.length || !state.loaded;
    if (!res.length && state.loaded) { note.textContent = 'No exact match — here are some favourites'; res = state.products.slice(0, 8); }
    grid.innerHTML = res.map(cardHTML).join('');
    initCycles();
  }

  /* ---------------- cart + checkout ---------------- */
  var payMethod = 'UPI';
  function renderCart() {
    var t = cartTotals();
    if (!$('#cart-step-2').hidden || !$('#cart-step-3').hidden) { renderCheckoutSummary(t); return; }
    $('#cart-empty').hidden = !!t.lines.length || !state.loaded;
    $('#cart-summary').hidden = $('#cart-proceed').hidden = !t.lines.length;
    $('#cart-items').innerHTML = t.lines.map(function (l) {
      return '<div class="cart-item"><a class="cart-item-img" href="' + link(l.p) + '"><img src="' + esc(firstImg(l.p)) + '" alt=""></a>' +
        '<div class="cart-item-info"><p class="cart-item-name">' + esc(l.p.name) + '</p><p class="cart-item-price">' + money(l.p.price) + ' each</p></div>' +
        '<div class="cart-item-qty"><button class="cart-qty-btn" data-dec="' + esc(l.id) + '" aria-label="Decrease">−</button><span class="cart-qty-val">' + l.qty + '</span>' +
        '<button class="cart-qty-btn" data-inc="' + esc(l.id) + '" aria-label="Increase">+</button></div>' +
        '<div class="cart-item-total">' + money(l.line) + '</div></div>';
    }).join('');
    $('#cart-summary').innerHTML = summaryHTML(t, true);
  }

  function summaryHTML(t, withNote) {
    var s = state.settings, h = '';
    h += '<div class="cart-summary-row"><span>Subtotal</span><span>' + money(t.sub) + '</span></div>';
    h += '<div class="cart-summary-row"><span>Shipping</span><span>' + (t.ship ? money(t.ship) : 'Free') + '</span></div>';
    h += '<div class="cart-summary-row cart-summary-total"><span>Total</span><span>' + money(t.total) + '</span></div>';
    if (withNote && t.ship && Number(s.free_shipping_min) > 0)
      h += '<p class="cart-free-shipping-note">Add ' + money(Number(s.free_shipping_min) - t.sub) + ' more for free shipping!</p>';
    return h;
  }
  function renderCheckoutSummary(t) {
    $('#checkout-summary').innerHTML = '<p class="checkout-summary-title">Order Summary</p>' +
      t.lines.map(function (l) { return '<div class="checkout-summary-row"><span>' + esc(l.p.name) + ' × ' + l.qty + '</span><span>' + money(l.line) + '</span></div>'; }).join('') +
      summaryHTML(t, false);
  }

  function step(n) {
    [1, 2, 3].forEach(function (i) { $('#cart-step-' + i).hidden = i !== n; });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (n === 1) renderCart();
    if (n === 2) renderCheckoutSummary(cartTotals());
  }

  function initCart() {
    var saved = store('aurella_customer') || {};
    ['name', 'phone', 'email', 'address', 'landmark', 'city', 'pincode'].forEach(function (k) { if (saved[k]) $('#co-' + k).value = saved[k]; });
    $('#cart-proceed').onclick = function () { if (cartLines().length) step(2); };
    $('#cart-back').onclick = function () { step(1); };
    $$('.payment-opt-btn').forEach(function (b) {
      b.onclick = function () {
        payMethod = b.getAttribute('data-pay');
        $$('.payment-opt-btn').forEach(function (x) { var on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-checked', on); });
        $('#pay-note').textContent = payMethod === 'UPI'
          ? 'After placing the order you\'ll get a button to pay with GPay / PhonePe / Paytm — the amount is filled in for you.'
          : 'Pay in cash when your order is delivered.';
      };
    });
    $('#checkout-form').addEventListener('submit', function (e) { e.preventDefault(); submitOrder(); });
  }

  function formError(msg) {
    var el = $('#checkout-error');
    el.innerHTML = msg; el.hidden = !msg;
    if (msg) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  var submitting = false;
  function submitOrder() {
    if (submitting) return;
    var v = function (k) { return $('#co-' + k).value.trim(); };
    var c = { customerName: v('name'), phone: v('phone').replace(/\D/g, '').slice(-10), email: v('email'),
              address: v('address'), landmark: v('landmark'), city: v('city'), pincode: v('pincode').replace(/\D/g, '') };
    if (!c.customerName) return formError('Please enter your name.');
    if (!/^[6-9]\d{9}$/.test(c.phone)) return formError('Please enter a valid 10-digit mobile number.');
    if (!c.address || !c.city) return formError('Please enter your full address and city.');
    if (!/^\d{6}$/.test(c.pincode)) return formError('Please enter a valid 6-digit pincode.');
    var t = cartTotals();
    if (!t.lines.length) return step(1);
    formError('');
    store('aurella_customer', { name: c.customerName, phone: c.phone, email: c.email, address: c.address, landmark: c.landmark, city: c.city, pincode: c.pincode });

    var body = Object.assign({ action: 'createOrder', paymentMethod: payMethod, website: $('#co-website').value,
      items: t.lines.map(function (l) { return { id: l.id, qty: l.qty }; }) }, c);
    var btn = $('#checkout-submit');
    submitting = true; btn.disabled = true; btn.textContent = 'Placing order…';

    fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.ok) throw new Error(d.error || 'Order failed');
        setCart([]);
        showSuccess(d, c, t);
      })
      .catch(function (err) {
        var wa = waUrl('Hi Aurella Crochet! I\'d like to order:\n' + t.lines.map(function (l) { return '• ' + l.p.name + ' x' + l.qty; }).join('\n') +
          '\nTotal: ' + money(t.total) + '\n\nName: ' + c.customerName + '\nAddress: ' + c.address + ', ' + c.city + ' - ' + c.pincode);
        formError(esc(err.message || 'Something went wrong') + '. <a href="' + esc(wa) + '" target="_blank" rel="noopener">Send this order on WhatsApp instead →</a>');
      })
      .then(function () { submitting = false; btn.disabled = false; btn.textContent = 'Place Order →'; });
  }

  function showSuccess(d, c, t) {
    step(3);
    $('#success-id').textContent = d.orderId;
    var s = state.settings, upi = String(s.upi_id || '').trim();
    var isUPI = payMethod === 'UPI' && upi;
    $('#upi-pay-box').hidden = !isUPI;
    if (isUPI) {
      var uri = 'upi://pay?pa=' + encodeURIComponent(upi) + '&pn=' + encodeURIComponent(s.upi_name || 'Aurella Crochet') +
        '&am=' + Number(d.total).toFixed(2) + '&cu=INR&tn=' + encodeURIComponent('Order ' + d.orderId);
      $('#upi-amount').textContent = money(d.total);
      $('#upi-pay-btn').href = uri;
      $('#upi-id').textContent = upi;
      $('#upi-copy').onclick = function () {
        var b = this; (navigator.clipboard ? navigator.clipboard.writeText(upi) : Promise.reject()).then(function () { b.textContent = 'Copied!'; }, function () { b.textContent = upi; });
      };
      var qr = $('#upi-qr'); qr.innerHTML = '';
      (function draw(tries) {
        if (window.QRCode) new QRCode(qr, { text: uri, width: 180, height: 180, colorDark: '#4A3B2F', colorLight: '#FFFEFB' });
        else if (tries < 20) setTimeout(function () { draw(tries + 1); }, 250);
      })(0);
      $('#success-sub').textContent = 'After paying, tap below to send us the order on WhatsApp so we can confirm it.';
    }
    var msg = ['Hi Aurella Crochet! 🧶 I just placed an order.', '', 'Order ID: ' + d.orderId, 'Name: ' + c.customerName,
      'Items: ' + t.lines.map(function (l) { return l.p.name + ' x' + l.qty; }).join(', '),
      'Total: ' + money(d.total), 'Payment: ' + (payMethod === 'UPI' ? 'UPI (paid)' : 'Cash on Delivery'), '', 'Please confirm!'].join('\n');
    $('#success-wa').href = waUrl(msg);
  }

  /* ---------------- page chrome ---------------- */
  function initChrome() {
    var y = $('#year'); if (y) y.textContent = new Date().getFullYear();
    var tog = $('#menu-toggle'), nav = $('#main-nav');
    if (tog) {
      tog.onclick = function () { var o = nav.classList.toggle('open'); tog.setAttribute('aria-expanded', o); };
      $$('a', nav).forEach(function (a) { a.addEventListener('click', function () { nav.classList.remove('open'); tog.setAttribute('aria-expanded', false); }); });
    }
    var header = $('#site-header');
    window.addEventListener('scroll', function () { header.classList.toggle('scrolled', window.scrollY > 8); }, { passive: true });
    document.addEventListener('click', function (e) {
      var q = e.target.closest('.faq-question'); if (!q) return;
      var item = q.closest('.faq-item'), open = item.classList.contains('open');
      $$('.faq-item').forEach(function (o) { o.classList.remove('open'); $('.faq-question', o).setAttribute('aria-expanded', false); });
      if (!open) { item.classList.add('open'); q.setAttribute('aria-expanded', true); }
    });
    $$('.browse-carousel-wrap').forEach(function (w) {
      var c = $('.browse-carousel', w);
      $('.browse-prev', w).onclick = function () { c.scrollBy({ left: -260, behavior: 'smooth' }); };
      $('.browse-next', w).onclick = function () { c.scrollBy({ left: 260, behavior: 'smooth' }); };
    });
    var targets = $$('.why-card, .custom-text, .custom-visual, .about-text, .about-visual, .faq-item, .contact-card');
    if ('IntersectionObserver' in window) {
      targets.forEach(function (el) { el.classList.add('reveal'); });
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in-view'); io.unobserve(en.target); } });
      }, { threshold: 0.1 });
      targets.forEach(function (el) { io.observe(el); });
    }
  }

  /* ---------------- editable website content (from the OMS) ---------------- */
  function shippingNote() {
    var s = state.settings;
    return Number(s.free_shipping_min) > 0
      ? 'Shipping is ' + money(s.shipping_charge) + ', and free on orders above ' + money(s.free_shipping_min) + '.' : 'Shipping is free.';
  }
  function parseList(v) { if (Array.isArray(v)) return v; try { var a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function on(v) { return !(v === false || String(v).toLowerCase() === 'false'); }

  function applyContent() {
    var c = state.content;
    if (!c) return;
    // announcement bar (all pages)
    var an = $('#announce');
    if (an) { an.textContent = c.announcement || ''; an.hidden = !String(c.announcement || '').trim(); }
    // simple text fields
    $$('[data-c]').forEach(function (el) { var v = c[el.getAttribute('data-c')]; if (v != null && String(v).trim()) el.textContent = v; });
    // contact links
    var ig = String(c.instagram || '').replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/.*$/, '');
    if (ig) {
      $$('[data-ig]').forEach(function (a) { a.href = 'https://instagram.com/' + ig; });
      $$('[data-ig-text]').forEach(function (el) { el.textContent = '@' + ig; });
    }
    if (c.email) {
      $$('[data-email]').forEach(function (a) { a.href = 'mailto:' + c.email; });
      $$('[data-email-text]').forEach(function (el) { el.textContent = c.email; });
    }
    if (PAGE !== 'home') return;
    // images
    var hi = safeUrl(c.hero_image); if (hi && !applyContent.heroSet) { $('#hero-img').src = hi; applyContent.heroSet = true; }
    var ci = safeUrl(c.custom_image); if (ci) $('#custom-img').src = ci;
    var ai = safeUrl(c.about_image);
    if (ai) $('#about-visual').innerHTML = '<img src="' + esc(ai) + '" alt="' + esc(c.about_title || 'About us') + '" loading="lazy">';
    // custom order bullet points
    var pts = String(c.custom_points || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    if (pts.length) $('#custom-list').innerHTML = pts.map(function (x) {
      var m = x.match(/^(\p{Extended_Pictographic}\uFE0F?)\s*(.*)$/u);
      return '<li>' + (m ? '<span aria-hidden="true">' + m[1] + '</span> ' + esc(m[2]) : esc(x)) + '</li>';
    }).join('');
    // about paragraphs
    if (String(c.about_text || '').trim()) $('#about-body').innerHTML = String(c.about_text).split(/\n\s*\n/).map(function (para) {
      return '<p>' + esc(para.trim()).replace(/\n/g, '<br>') + '</p>'; }).join('');
    // FAQ
    var faq = parseList(c.faq).filter(function (f) { return f && f.q; });
    if (faq.length) $('#faq-list').innerHTML = faq.map(function (f) {
      return '<div class="faq-item"><button class="faq-question" aria-expanded="false">' + esc(f.q) + '<span class="faq-icon" aria-hidden="true">+</span></button>' +
        '<div class="faq-answer"><p>' + esc(f.a || '').replace('{shipping}', esc(shippingNote())).replace(/\n/g, '<br>') + '</p></div></div>';
    }).join('');
    // reviews (only real ones; hidden when empty)
    var rv = parseList(c.reviews).filter(function (r) { return r && r.text; });
    $('#reviews-grid').innerHTML = rv.map(function (r) {
      var n = Math.max(1, Math.min(5, Number(r.stars) || 5));
      return '<article class="review-card"><div class="stars" aria-label="' + n + ' out of 5 stars">' + '★★★★★'.slice(0, n) + '</div>' +
        '<p>“' + esc(r.text) + '”</p><span class="reviewer">— ' + esc(r.name || 'Customer') + (r.city ? ', ' + esc(r.city) : '') + '</span></article>';
    }).join('');
    // section on/off
    var map = { featured: 'show_featured', custom: 'show_custom', why: 'show_why', about: 'show_about', reviews: 'show_reviews', faq: 'show_faq', instagram: 'show_instagram', contact: 'show_contact' };
    $$('[data-section]').forEach(function (sec) {
      var k = sec.getAttribute('data-section');
      var show = on(c[map[k]]) && (k !== 'reviews' || rv.length > 0);
      sec.hidden = !show;
      $$('a[href="#' + sec.id + '"], a[href="index.html#' + sec.id + '"]').forEach(function (a) { var li = a.closest('li'); if (li) li.hidden = !show; });
    });
  }

  function renderAll(msg) {
    // WhatsApp links follow the number saved in the OMS settings
    $$('[data-wa]').forEach(function (a) {
      a.href = waUrl(a.getAttribute('data-wa') || 'Hello Aurella Crochet,\nI am interested in your crochet products.');
    });
    var sn = $('[data-shipping-note]');
    if (sn) sn.textContent = shippingNote();
    applyContent();
    if (PAGE === 'home') renderHome(msg);
    if (PAGE === 'product') renderProduct(msg);
    if (PAGE === 'search') renderSearch();
    refreshCartUI();
  }

  document.addEventListener('DOMContentLoaded', function () {
    initChrome();
    initSearchBox();
    if (PAGE === 'cart') initCart();
    load();
    // Fuse loads deferred; re-run search once it's there
    if (PAGE === 'search') window.addEventListener('load', renderSearch);
  });
})();
