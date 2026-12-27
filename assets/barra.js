/* Celular: os botoes flutuantes viram uma barra fixa embaixo, para nao cobrir os textos. No computador continuam como estavam. */
(function () {
  var wa = document.querySelector('.wa-fab'), ig = document.querySelector('.ig-fab'), sh = document.getElementById('shareFab');
  if (!wa || !ig || !sh) return;
  var S = function (d) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var n = document.createElement('nav');
  n.className = 'barra-cel';
  n.setAttribute('aria-label', 'Atalhos');
  function item(tag, txt, svg) { var e = document.createElement(tag); e.innerHTML = svg + '<span>' + txt + '</span>'; if (tag === 'button') e.type = 'button'; n.appendChild(e); return e; }
  var svgWa = wa.querySelector('svg');
  var a = item('a', 'WhatsApp', svgWa ? svgWa.outerHTML : ''); a.href = wa.href; a.target = '_blank'; a.rel = 'noopener'; a.className = 'bc-wa';
  var b = item('a', 'Instagram', S('<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".6" fill="currentColor"/>')); b.href = ig.href; b.target = '_blank'; b.rel = 'noopener';
  var c = item('button', 'Compartilhar', S('<circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="M8.3 10.7l7.4-4.3M8.3 13.3l7.4 4.3"/>'));
  c.addEventListener('click', function (e) { e.stopPropagation(); sh.click(); });
  var d = item('button', 'Letra maior', '<b aria-hidden="true">Aa</b>');
  d.addEventListener('click', function () { var f = document.querySelector('.a11y-fab'); if (f) f.click(); });
  document.body.appendChild(n);
  document.documentElement.classList.add('tem-barra');
})();
