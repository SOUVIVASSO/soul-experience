/* VIDA: entrada suave ao rolar. Tudo aqui é opcional: sem JS, o site aparece normal. */
(function () {
  var reduz = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var html = document.documentElement;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  if (reduz) return;
  html.classList.add('js-vida');

  /* ---------- barra de progresso ---------- */
  var barra = document.createElement('div');
  barra.className = 'vv-progress';
  barra.setAttribute('aria-hidden', 'true');
  document.body.appendChild(barra);
  var pend = false;
  function atualiza() {
    pend = false;
    var max = document.documentElement.scrollHeight - innerHeight;
    barra.style.transform = 'scaleX(' + (max > 0 ? Math.min(scrollY / max, 1) : 0) + ')';
  }
  addEventListener('scroll', function () { if (!pend) { pend = true; requestAnimationFrame(atualiza); } }, { passive: true });
  addEventListener('resize', atualiza);
  atualiza();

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
    if (el.closest('#ed2Modal')) return;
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
