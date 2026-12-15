/* Acessibilidade: botao "Aa" que aumenta o tamanho do texto (sem precisar de zoom). A escolha fica salva neste aparelho. */
(function () {
  var NIVEIS = [1, 1.12, 1.25];
  var ROTULOS = ['Aa', 'A+', 'A++'];
  var NOMES = ['tamanho normal', 'texto um pouco maior', 'texto maior'];
  var n = 0;
  try { n = parseInt(localStorage.getItem('se_texto') || '0', 10) || 0; } catch (e) {}
  if (n < 0 || n >= NIVEIS.length) n = 0;

  function aplica() {
    document.body.style.zoom = NIVEIS[n] === 1 ? '' : String(NIVEIS[n]);
    document.documentElement.setAttribute('data-texto', String(n));
    if (btn) {
      btn.textContent = ROTULOS[n];
      btn.setAttribute('aria-label', 'Tamanho do texto: ' + NOMES[n] + '. Toque para mudar.');
      btn.title = 'Tamanho do texto';
    }
  }

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'a11y-fab';
  btn.addEventListener('click', function () {
    n = (n + 1) % NIVEIS.length;
    try { localStorage.setItem('se_texto', String(n)); } catch (e) {}
    aplica();
  });
  document.body.appendChild(btn);
  aplica();

  // sobe o botao enquanto o aviso de cookies estiver na tela
  var aviso = document.getElementById('cookie-notice');
  function posiciona() {
    if (aviso && aviso.style.display !== 'none' && getComputedStyle(aviso).display !== 'none') {
      btn.style.bottom = (aviso.offsetHeight + 34) + 'px';
    } else btn.style.bottom = '';
  }
  if (aviso) {
    posiciona();
    new MutationObserver(posiciona).observe(aviso, { attributes: true, attributeFilter: ['style'] });
    addEventListener('resize', posiciona);
  }
})();
