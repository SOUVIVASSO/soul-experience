/* Cartoes das modalidades da AllWell: ao clicar abre mais informacoes + botao "Ver planos" (site deles) */
(function () {
  var t = document.getElementById('awTrilho');
  if (!t) return;
  var PLANOS = 'https://www.allwellstudio.com.br/#agendamento';
  var m = document.createElement('div');
  m.className = 'aw-modal'; m.hidden = true;
  m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'awm-t');
  m.innerHTML = '<div class="aw-modal-box"><button type="button" class="aw-modal-x" aria-label="Fechar"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg></button><img class="aw-modal-img" alt=""><div class="aw-modal-body"><h3 id="awm-t"></h3><p class="aw-modal-sub"></p><p class="aw-modal-tag"></p><p class="aw-modal-txt"></p><a class="aw-modal-btn" target="_blank" rel="noopener" href="' + PLANOS + '">Ver planos</a></div></div>';
  document.body.appendChild(m);
  var last = null;
  function abre(f) {
    var img = f.querySelector('img');
    m.querySelector('.aw-modal-img').src = img.currentSrc || img.src;
    m.querySelector('.aw-modal-img').style.objectPosition = f.getAttribute('data-pos') || '50% 50%';
    m.querySelector('#awm-t').textContent = f.querySelector('b').textContent;
    m.querySelector('.aw-modal-sub').textContent = f.querySelector('span').textContent;
    m.querySelector('.aw-modal-tag').textContent = f.getAttribute('data-tag') || '';
    m.querySelector('.aw-modal-txt').textContent = f.getAttribute('data-text') || '';
    last = f; m.hidden = false; document.body.style.overflow = 'hidden';
    m.querySelector('.aw-modal-x').focus();
  }
  function fecha() { m.hidden = true; document.body.style.overflow = ''; if (last) last.focus(); }
  [].forEach.call(t.querySelectorAll('.aw-slide'), function (f) {
    f.setAttribute('role', 'button'); f.setAttribute('tabindex', '0');
    f.setAttribute('aria-label', 'Saiba mais sobre ' + f.querySelector('b').textContent);
    f.addEventListener('click', function () { abre(f); });
    f.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abre(f); } });
  });
  m.querySelector('.aw-modal-x').onclick = fecha;
  m.addEventListener('click', function (e) { if (e.target === m) fecha(); });
  document.addEventListener('keydown', function (e) { if (!m.hidden && e.key === 'Escape') fecha(); });
})();
