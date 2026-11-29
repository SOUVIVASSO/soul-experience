/* VIDA: movimento do site. Tudo aqui é opcional: sem JS, o site aparece normal. */
(function () {
  var reduz = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var html = document.documentElement;
  var temHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  /* ---------- formas flutuantes ---------- */
  function blobs(host, lista) {
    if (!host) return;
    host.classList.add('vv-host');
    lista.forEach(function (b) {
      var d = document.createElement('span');
      d.className = 'vv-blob ' + b.c;
      d.setAttribute('aria-hidden', 'true');
      d.style.width = d.style.height = b.s + 'px';
      d.style.opacity = b.o;
      ['top', 'bottom', 'left', 'right'].forEach(function (p) { if (b[p] !== undefined) d.style[p] = b[p]; });
      d.style.setProperty('--dur', b.d + 's');
      d.style.setProperty('--k', b.k || 20);
      host.insertBefore(d, host.firstChild);
    });
  }
  var hero = $('#heroSection');
  blobs(hero, [
    { c: 'vv-b-orange', s: 380, o: .42, top: '6%', right: '-90px', d: 14, k: 26 },
    { c: 'vv-b-terra', s: 270, o: .34, bottom: '8%', left: '-80px', d: 11, k: -22 },
    { c: 'vv-b-green', s: 150, o: .30, top: '20%', left: '10%', d: 13, k: 38 },
    { c: 'vv-b-gold', s: 110, o: .30, bottom: '22%', right: '14%', d: 9, k: -34 }
  ]);
  blobs($('#evento'), [
    { c: 'vv-b-orange', s: 330, o: .22, top: '-60px', right: '-80px', d: 15 },
    { c: 'vv-b-gold', s: 200, o: .18, bottom: '-40px', left: '-50px', d: 12 }
  ]);
  blobs($('#terceira-edicao'), [
    { c: 'vv-b-orange', s: 300, o: .28, top: '-70px', left: '-90px', d: 13 },
    { c: 'vv-b-green', s: 190, o: .30, bottom: '-30px', right: '-40px', d: 11 },
    { c: 'vv-b-gold', s: 120, o: .38, top: '30%', right: '9%', d: 9 }
  ]);

  /* ---------- letrao ---------- */
  function letrao(host, texto, claro) {
    if (!host) return null;
    host.classList.add('vv-host');
    var el = document.createElement('div');
    el.className = 'vv-letrao' + (claro ? ' claro' : '');
    el.setAttribute('aria-hidden', 'true');
    el.textContent = texto;
    host.insertBefore(el, host.firstChild);
    return { el: el, host: host };
  }
  var letroes = [
    letrao($('#evento'), 'Soul Experience · Soul Experience', false),
    letrao($('#terceira-edicao'), 'Em breve · Em breve · Em breve', true)
  ].filter(Boolean);

  if (reduz) return;
  html.classList.add('js-vida');

  /* ---------- barra de progresso ---------- */
  var barra = document.createElement('div');
  barra.className = 'vv-progress';
  barra.setAttribute('aria-hidden', 'true');
  document.body.appendChild(barra);

  /* ---------- rolagem (uma passada por frame) ---------- */
  var pend = false;
  function atualiza() {
    pend = false;
    var max = document.documentElement.scrollHeight - innerHeight;
    barra.style.transform = 'scaleX(' + (max > 0 ? Math.min(scrollY / max, 1) : 0) + ')';
    letroes.forEach(function (l) {
      var r = l.host.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      l.el.style.setProperty('--lx', (-(innerHeight - r.top) * 0.28) + 'px');
    });
  }
  addEventListener('scroll', function () { if (!pend) { pend = true; requestAnimationFrame(atualiza); } }, { passive: true });
  addEventListener('resize', atualiza);
  atualiza();

  /* ---------- mouse mexe as formas do hero ---------- */
  if (hero && temHover) {
    hero.addEventListener('mousemove', function (e) {
      var r = hero.getBoundingClientRect();
      hero.style.setProperty('--mx', ((e.clientX - r.left) / r.width - .5) * 2);
      hero.style.setProperty('--my', ((e.clientY - r.top) / r.height - .5) * 2);
    });
    hero.addEventListener('mouseleave', function () { hero.style.setProperty('--mx', 0); hero.style.setProperty('--my', 0); });
  }

  /* ---------- titulos palavra por palavra ---------- */
  function palavras(el) {
    if (!el || el.children.length || el.hasAttribute('data-palavras')) return;
    var txt = el.textContent.trim();
    if (!txt) return;
    el.setAttribute('aria-label', txt);
    el.textContent = '';
    txt.split(/\s+/).forEach(function (w, i, a) {
      var s = document.createElement('span');
      s.className = 'pal'; s.setAttribute('aria-hidden', 'true');
      s.style.transitionDelay = (i * 70) + 'ms';
      s.textContent = w;
      el.appendChild(s);
      if (i < a.length - 1) el.appendChild(document.createTextNode(' '));
    });
    el.setAttribute('data-palavras', '');
  }
  var tagline = $('.hero-tagline');
  palavras(tagline);
  if (tagline) setTimeout(function () { tagline.classList.add('in'); }, 250);
  $$('main h2.section-title').forEach(function (h) { if (!h.closest('#ed2Modal')) palavras(h); });

  /* ---------- aparecer ao rolar ---------- */
  var alvos = [];
  var seletores = '.section-head, .grao-head, .about-more > *, #sobre .vivasso-logo, .edicoes-card, .testi-card, .saimos-card, .fotos-card, .coord-feature, .benefit-highlight, .faq-item, .perola-gallery > *, .perola-actions, #terceira-edicao .wrap > *';
  $$(seletores).forEach(function (el) {
    if (el.closest('#ed2Modal') || el.closest('.vv-faixas')) return;
    if (alvos.indexOf(el) === -1) alvos.push(el);
  });
  alvos.forEach(function (el) {
    var irmaos = alvos.filter(function (o) { return o.parentNode === el.parentNode; });
    var i = Math.min(irmaos.indexOf(el), 5);
    el.style.setProperty('--d', (i * 90) + 'ms');
    el.classList.add('rv');
  });
  function fim(el) { // devolve o elemento ao CSS original depois da entrada
    setTimeout(function () { el.classList.remove('rv', 'in'); el.style.removeProperty('--d'); }, 1500);
  }
  function mostra(el) {
    el.classList.add('in');
    if (el.classList.contains('rv')) fim(el);
  }
  if (!('IntersectionObserver' in window)) { alvos.forEach(mostra); }
  else {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { mostra(e.target); io.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    alvos.forEach(function (a) { io.observe(a); });
    var io2 = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io2.unobserve(e.target); } });
    }, { threshold: 0.4 });
    $$('main h2.section-title[data-palavras]').forEach(function (h) { if (!h.closest('#ed2Modal')) io2.observe(h); });
  }
  // rede de seguranca: nada fica escondido se o observador falhar
  setTimeout(function () { alvos.forEach(function (a) { if (a.classList.contains('rv') && !a.classList.contains('in')) { var r = a.getBoundingClientRect(); if (r.top < innerHeight) mostra(a); } }); }, 2500);
})();
