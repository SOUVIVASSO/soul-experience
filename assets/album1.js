/* Album da 1a edicao: feed dentro de um celular + visualizador com download. As fotos ja vem com a marca d'agua do Soul. */
(function () {
  var D = window.FOTOS_1ED || [];
  var feed = document.getElementById('foneFeed');
  var total = document.getElementById('foneTotal');
  if (!feed || !D.length) return;
  if (total) total.textContent = D.length;

  var DIR = 'assets/fotos1/';
  function pad(n) { return ('00' + n).slice(-3); }
  function grande(n) { return DIR + 'e1-' + pad(n) + '.jpg?v=1'; }
  function pequena(n) { return DIR + 'e1-' + pad(n) + '-s.jpg?v=1'; }
  function nomeArquivo(n) { return 'soul-experience-1a-edicao-' + pad(n) + '.jpg'; }

  var ICON_DL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 11l5 5 5-5M5 20h14"/></svg>';

  /* ---------- feed ---------- */
  var html = '';
  D.forEach(function (f, i) {
    var n = f[0], cat = f[1], w = f[2], h = f[3];
    html += '<article class="post">' +
      '<div class="post-head"><span class="post-av"><img src="assets/logo-soul-white.png" alt="" width="24" height="16"></span>' +
      '<div><b>soulexperience</b><span>' + cat + '</span></div></div>' +
      '<button type="button" class="post-foto" data-i="' + i + '" aria-label="Ampliar foto ' + (i + 1) + ' de ' + D.length + '">' +
      '<img src="' + pequena(n) + '" width="' + w + '" height="' + h + '" loading="lazy" decoding="async" alt="Foto da 1ª edição: ' + cat + '"></button>' +
      '<div class="post-foot"><span>' + (i + 1) + ' de ' + D.length + '</span>' +
      '<a class="post-baixar" href="' + grande(n) + '" download="' + nomeArquivo(n) + '" aria-label="Baixar foto ' + (i + 1) + '">' + ICON_DL + '<span>Baixar</span></a></div>' +
      '</article>';
  });
  feed.innerHTML = html;

  /* ---------- visualizador ---------- */
  var v = document.createElement('div');
  v.className = 'fv'; v.id = 'fotoViewer'; v.hidden = true;
  v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', 'Foto ampliada');
  v.innerHTML =
    '<div class="fv-topo"><span class="fv-cont" id="fvCont"></span>' +
    '<a class="fv-baixar btn btn-primary btn-sm" id="fvBaixar" href="#" download>' + ICON_DL + ' Baixar foto</a>' +
    '<button type="button" class="fv-fechar" id="fvFechar" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M1 1l14 14M15 1L1 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<button type="button" class="fv-seta fv-ant" id="fvAnt" aria-label="Foto anterior"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    '<div class="fv-palco"><img id="fvImg" alt="" draggable="false"></div>' +
    '<button type="button" class="fv-seta fv-prox" id="fvProx" aria-label="Próxima foto"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></button>' +
    '<p class="fv-dica">No computador, clique com o botão direito na foto e escolha “Salvar imagem como”. No celular, segure o dedo sobre a foto.</p>';
  document.body.appendChild(v);

  var img = document.getElementById('fvImg');
  var cont = document.getElementById('fvCont');
  var baixar = document.getElementById('fvBaixar');
  var atual = 0, origem = null;

  function mostra(i) {
    atual = (i + D.length) % D.length;
    var n = D[atual][0];
    img.src = grande(n);
    img.alt = 'Foto da 1ª edição: ' + D[atual][1];
    cont.textContent = (atual + 1) + ' / ' + D.length + ' · ' + D[atual][1];
    baixar.href = grande(n);
    baixar.setAttribute('download', nomeArquivo(n));
    // pre-carrega a proxima
    var p = new Image(); p.src = grande(D[(atual + 1) % D.length][0]);
  }
  function abre(i, o) {
    origem = o || null;
    v.hidden = false;
    document.body.style.overflow = 'hidden';
    mostra(i);
    document.getElementById('fvFechar').focus();
  }
  function fecha() {
    v.hidden = true;
    document.body.style.overflow = '';
    img.removeAttribute('src');
    if (origem && origem.focus) { try { origem.focus({ preventScroll: true }); } catch (e) {} }
  }

  feed.addEventListener('click', function (e) {
    var b = e.target.closest('.post-foto');
    if (b) abre(+b.getAttribute('data-i'), b);
  });
  document.getElementById('fvFechar').addEventListener('click', fecha);
  document.getElementById('fvAnt').addEventListener('click', function () { mostra(atual - 1); });
  document.getElementById('fvProx').addEventListener('click', function () { mostra(atual + 1); });
  v.addEventListener('click', function (e) { if (e.target === v || e.target.classList.contains('fv-palco')) fecha(); });
  document.addEventListener('keydown', function (e) {
    if (v.hidden) return;
    if (e.key === 'Escape') fecha();
    else if (e.key === 'ArrowLeft') mostra(atual - 1);
    else if (e.key === 'ArrowRight') mostra(atual + 1);
  });
  // deslizar no celular
  var x0 = null;
  v.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
  v.addEventListener('touchend', function (e) {
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 60) mostra(atual + (dx < 0 ? 1 : -1));
  }, { passive: true });
})();
