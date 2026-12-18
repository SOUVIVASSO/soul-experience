import EVENTO_JS from './evento-client.txt';
/* Soul Experience: comentarios com aprovacao + medicao de acessos + painel de admin.
   Cloudflare Worker + D1. Segredo: ADMIN_PASSWORD (wrangler secret put ADMIN_PASSWORD). */

const ORIGENS = [
  'https://soulexperience.vivasso.com.br',
  'http://localhost:8765',
];
const EDICOES = ['1ª edição · Pérola Tropical', '2ª edição · Circuito das Estações', 'Nas duas edições', 'Ainda não participei'];
const DIA = 86400000;

const enc = new TextEncoder();

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ORIGENS.includes(o);
  return {
    'Access-Control-Allow-Origin': ok ? o : ORIGENS[0],
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}
function json(req, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(req), ...extra },
  });
}

async function sha(txt) {
  const b = await crypto.subtle.digest('SHA-256', enc.encode(txt));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function hmac(chave, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  return [...new Uint8Array(s)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function igual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
// @ do Instagram: aceita @nome, link do perfil ou so o nome; devolve so o usuario ('' se vazio/invalido)
function insta(v) {
  let t = String(v == null ? '' : v).trim();
  t = t.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0];
  return /^[A-Za-z0-9._]{1,30}$/.test(t) ? t : '';
}
// colunas extras do comentario de marca (cargo, marca, empresa): criadas sozinhas se ainda nao existirem
let colsComOk = false;
async function colsCom(env) {
  if (colsComOk) return;
  const r = await env.DB.prepare('PRAGMA table_info(comentarios)').all();
  const tem = new Set((r.results || []).map((c) => c.name));
  for (const c of ['cargo', 'marca', 'empresa']) {
    if (!tem.has(c)) await env.DB.prepare('ALTER TABLE comentarios ADD COLUMN ' + c + ' TEXT').run();
  }
  colsComOk = true;
}
function limpa(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
// WhatsApp brasileiro: DDD valido + celular de 9 digitos (aceita +55)
const DDDS = new Set('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' '));
function whatsValido(v) {
  let d = String(v || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 11 || !DDDS.has(d.slice(0, 2)) || d[2] !== '9') return '';
  return d;
}
// CNPJ: 14 digitos com os dois digitos verificadores corretos
function cnpjValido(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return '';
  const dv = (n) => { let soma = 0, pos = n - 7; for (let i = n; i >= 1; i--) { soma += Number(d[n - i]) * pos--; if (pos < 2) pos = 9; } const r = soma % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]) ? d : '';
}
// confere na Receita (BrasilAPI, dado publico de empresa). Se o servico estiver fora do ar, nao bloqueia.
async function consultaCnpj(d) {
  try {
    const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + d, { signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' } });
    if (r.status === 404) return { existe: false };
    if (!r.ok) return { existe: null };
    const j = await r.json();
    return { existe: true, razao: String(j.razao_social || '').slice(0, 100), situacao: String(j.descricao_situacao_cadastral || '').slice(0, 30) };
  } catch (e) { return { existe: null }; }
}
function ipDe(req) { return req.headers.get('CF-Connecting-IP') || '0'; }

async function limite(env, chave, max, janelaMs) {
  const agora = Date.now();
  await env.DB.prepare('DELETE FROM limites WHERE ts < ?').bind(agora - 2 * DIA).run();
  const r = await env.DB.prepare('SELECT COUNT(*) n FROM limites WHERE chave=? AND ts>?').bind(chave, agora - janelaMs).first();
  if (r && r.n >= max) return false;
  await env.DB.prepare('INSERT INTO limites (chave, ts) VALUES (?,?)').bind(chave, agora).run();
  return true;
}


/* ---------- convite por e-mail (Resend) ---------- */
const ROTULO_ABAS = { pai: 'Painel', ven: 'Vendas', acc: 'Acessos', gra: 'Gravações', utm: 'Links (UTM)' };
const ROTULO_PAPEL = {
  admin: 'Administrador: acesso a tudo, inclusive criar outros acessos',
  gestor: 'Gestor: pode ver e alterar o que estiver liberado para você',
  leitor: 'Leitor: pode apenas consultar, sem alterar nada',
};
const BASE_ADMIN = 'https://soul-comentarios.souvivasso.workers.dev';
const escH = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function emiteConvite(env, id) {
  const token = aleatorioHex(32);
  await env.DB.prepare('UPDATE usuarios SET convite=?, convite_exp=? WHERE id=?').bind(await sha(token), Date.now() + 7 * 86400000, id).run();
  return token;
}
async function enviaConvite(env, u, token) {
  if (!env.RESEND_KEY) return { ok: false, erro: 'O envio de e-mail ainda não está ligado.' };
  const link = BASE_ADMIN + '/admin/convite?t=' + token;
  const nome = String(u.nome || '').split(' ')[0] || 'olá';
  const areas = u.papel === 'admin' ? 'todas as áreas' : (abasDe(u.abas).map((a) => ROTULO_ABAS[a]).join(', ') || 'as áreas liberadas');
  const papelTxt = ROTULO_PAPEL[u.papel] || u.papel;
  const texto = 'Olá, ' + nome + '!\n\nVocê foi convidado pela Vivasso para fazer parte do painel de administração do site do Soul Experience.\n\nSeu acesso: ' + papelTxt + '.\nÁreas que você poderá ver: ' + areas + '.\n\nPara aceitar o convite e criar a sua senha, abra o link abaixo (vale por 7 dias e só pode ser usado uma vez):\n' + link + '\n\nSe você não esperava este convite, pode ignorar este e-mail.\n\nVivasso';
  const html = '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#2A0C14">' +
    '<div style="background:linear-gradient(120deg,#2E0610,#7A1A38);color:#fff;border-radius:16px 16px 0 0;padding:22px 24px"><div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.8">Vivasso · Soul Experience</div><div style="font-size:21px;font-weight:700;margin-top:6px">Você foi convidado para o painel</div></div>' +
    '<div style="background:#fff;border:1px solid #ecdcd5;border-top:0;border-radius:0 0 16px 16px;padding:24px;line-height:1.55;font-size:15px">' +
    '<p style="margin:0 0 12px">Olá, ' + escH(nome) + '!</p>' +
    '<p style="margin:0 0 12px">A <b>Vivasso</b> convidou você para fazer parte do painel de administração do site do <b>Soul Experience</b>.</p>' +
    '<p style="margin:0 0 6px"><b>Seu acesso:</b> ' + escH(papelTxt) + '.</p>' +
    '<p style="margin:0 0 18px"><b>Você poderá ver:</b> ' + escH(areas) + '.</p>' +
    '<p style="margin:0 0 20px"><a href="' + link + '" style="background:#7A1A38;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;display:inline-block">Aceitar convite</a></p>' +
    '<p style="margin:0 0 6px;font-size:13px;color:#7A5A60">O botão leva você a uma página para criar a sua senha. O link vale por 7 dias e só pode ser usado uma vez.</p>' +
    '<p style="margin:0;font-size:13px;color:#7A5A60">Se você não esperava este convite, pode ignorar este e-mail.</p></div></div>';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Soul Experience <painel@vivasso.com.br>', to: [u.email], subject: (u.teste ? '[TESTE] ' : '') + 'Convite para o painel do Soul Experience', html, text: texto }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); return { ok: false, erro: 'O serviço de e-mail respondeu ' + r.status + (j && j.message ? ': ' + String(j.message).slice(0, 140) : '') }; }
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: 'Não consegui falar com o serviço de e-mail.' };
  }
}
const PAGINA_CONVITE = (msg, token) => '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Convite · Soul Experience</title><link rel="icon" type="image/png" href="https://soulexperience.vivasso.com.br/assets/favicon.png?v=8"><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(120% 90% at 50% 0%,#7A1A38,#2E0610);font-family:Segoe UI,system-ui,Arial,sans-serif;color:#2A0C14}.c{background:#fff;border-radius:20px;padding:28px 26px;max-width:420px;width:100%;box-shadow:0 30px 70px -30px rgba(0,0,0,.6)}h1{font-size:21px;margin:0 0 6px}p{margin:0 0 14px;color:#5a3a42;font-size:14.5px;line-height:1.5}input{width:100%;font:inherit;padding:12px;border:1px solid #d9c4bd;border-radius:10px;margin:0 0 10px}button{width:100%;border:0;border-radius:999px;padding:13px;font:inherit;font-weight:700;background:#7A1A38;color:#fff;cursor:pointer}#m{color:#a1262b;font-size:13.5px;min-height:20px;margin-top:10px}</style></head><body><div class="c"><h1>Bem-vinda(o) ao painel</h1>' +
  (token ? '<p>Crie a sua senha para entrar. Use pelo menos 10 caracteres.</p><input id="s1" type="password" placeholder="Nova senha" autocomplete="new-password"><input id="s2" type="password" placeholder="Repita a senha" autocomplete="new-password"><button id="go">Criar senha e entrar</button><div id="m"></div><script>var T=' + JSON.stringify(token) + ';document.getElementById("go").onclick=async function(){var a=document.getElementById("s1").value,b=document.getElementById("s2").value,m=document.getElementById("m");if(a.length<10){m.textContent="A senha precisa ter pelo menos 10 caracteres.";return;}if(a!==b){m.textContent="As duas senhas não são iguais.";return;}m.textContent="Salvando...";try{var r=await fetch("/admin/convite",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({t:T,senha:a})});var j=await r.json();if(j.ok){location.href="/admin";}else m.textContent=j.erro||"Erro";}catch(e){m.textContent="Erro de conexão. Tente de novo.";}};</script>' : '<p>' + escH(msg) + '</p>') +
  '</div></body></html>';

/* ---------- painel do evento: receitas, despesas, equipe e anexos (so administrador) ---------- */
let tabEv = false;
async function tabelasEvento(env) {
  if (tabEv) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS ev_receitas (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT, tipo TEXT, cota TEXT, descricao TEXT, valor INTEGER NOT NULL DEFAULT 0, venc TEXT, status TEXT NOT NULL DEFAULT 'negociando', recebido_em TEXT, forma TEXT, contato TEXT, obs TEXT, criado INTEGER, atualizado INTEGER)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS ev_despesas (id INTEGER PRIMARY KEY AUTOINCREMENT, descricao TEXT, fornecedor TEXT, categoria TEXT, valor INTEGER NOT NULL DEFAULT 0, venc TEXT, status TEXT NOT NULL DEFAULT 'a pagar', pago_em TEXT, forma TEXT, obs TEXT, criado INTEGER, atualizado INTEGER)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS ev_equipe (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT, funcao TEXT, tipo TEXT, contato TEXT, valor INTEGER NOT NULL DEFAULT 0, venc TEXT, status TEXT NOT NULL DEFAULT 'a pagar', pago_em TEXT, obs TEXT, criado INTEGER, atualizado INTEGER)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS ev_anexos (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL, ref_id INTEGER NOT NULL, doc TEXT, nome TEXT, mime TEXT, tam INTEGER, dados TEXT NOT NULL, ts INTEGER)"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_ev_anexos ON ev_anexos(ref, ref_id)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS ev_config (k TEXT PRIMARY KEY, v TEXT)'),
  ]);
  tabEv = true;
}
const EV_TAB = {
  receitas: { tabela: 'ev_receitas', txt: ['nome', 'tipo', 'cota', 'descricao', 'forma', 'contato', 'obs'], dat: ['venc', 'recebido_em'], status: ['negociando', 'confirmado', 'recebido', 'cancelado'] },
  despesas: { tabela: 'ev_despesas', txt: ['descricao', 'fornecedor', 'categoria', 'forma', 'obs'], dat: ['venc', 'pago_em'], status: ['a pagar', 'pago', 'cancelado'] },
  equipe: { tabela: 'ev_equipe', txt: ['nome', 'funcao', 'tipo', 'contato', 'obs'], dat: ['venc', 'pago_em'], status: ['a pagar', 'pago', 'sem custo'] },
};
const EV_MIME = { 'application/pdf': 'JVBERi', 'image/png': 'iVBORw', 'image/jpeg': '/9j/', 'image/webp': 'UklGR' };
const DATA_OK = /^\d{4}-\d{2}-\d{2}$/;
async function resumoIngressos(env) {
  const ev = (await lerSympla(env)).find((e) => e.atual) || {};
  const it = (ev.itens || []).filter((x) => !/cancel/i.test(x.s || ''));
  const pagos = it.filter((x) => x.p > 0);
  return { pagos: pagos.length, cortesias: it.length - pagos.length, receita: Math.round(pagos.reduce((a, x) => a + x.p, 0) * 100), vagas: ev.vagas || 0, atualizado: ev.criado || 0 };
}
async function rotasEvento(req, env, p) {
  await tabelasEvento(env);
  const m = req.method;
  if (p === '/admin/api/evento' && m === 'GET') {
    const [r, d, e, a, c] = await Promise.all([
      env.DB.prepare("SELECT * FROM ev_receitas ORDER BY COALESCE(venc, '9999') ASC, id ASC").all(),
      env.DB.prepare("SELECT * FROM ev_despesas ORDER BY COALESCE(venc, '9999') ASC, id ASC").all(),
      env.DB.prepare('SELECT * FROM ev_equipe ORDER BY nome ASC').all(),
      env.DB.prepare('SELECT id, ref, ref_id, doc, nome, mime, tam, ts FROM ev_anexos ORDER BY id ASC').all(),
      env.DB.prepare('SELECT k, v FROM ev_config').all(),
    ]);
    const cfg = {}; (c.results || []).forEach((x) => { cfg[x.k] = x.v; });
    return json(req, { receitas: r.results || [], despesas: d.results || [], equipe: e.results || [], anexos: a.results || [], config: cfg, ingressos: await resumoIngressos(env) });
  }
  if (p === '/admin/api/evento/salvar' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const def = EV_TAB[b.t];
    if (!def) return json(req, { erro: 'Tipo inválido.' }, 400);
    const it = b.item || {};
    const campos = [], vals = [];
    for (const k of def.txt) { campos.push(k); vals.push(limpa(it[k], k === 'obs' ? 1000 : 160)); }
    for (const k of def.dat) { const v = String(it[k] || '').slice(0, 10); campos.push(k); vals.push(DATA_OK.test(v) ? v : null); }
    campos.push('valor'); vals.push(Math.max(0, Math.min(1e11, Math.round((Number(it.valor) || 0) * 100))));
    campos.push('status'); vals.push(def.status.includes(it.status) ? it.status : def.status[0]);
    const agora = Date.now();
    const id = Number(it.id) || 0;
    if (id) {
      const ex = await env.DB.prepare('SELECT id FROM ' + def.tabela + ' WHERE id=?').bind(id).first();
      if (!ex) return json(req, { erro: 'Item não encontrado.' }, 404);
      await env.DB.prepare('UPDATE ' + def.tabela + ' SET ' + campos.map((k) => k + '=?').join(',') + ', atualizado=? WHERE id=?').bind(...vals, agora, id).run();
      return json(req, { ok: true, id });
    }
    const r = await env.DB.prepare('INSERT INTO ' + def.tabela + ' (' + campos.join(',') + ',criado,atualizado) VALUES (' + campos.map(() => '?').join(',') + ',?,?)').bind(...vals, agora, agora).run();
    return json(req, { ok: true, id: r.meta.last_row_id });
  }
  if (p === '/admin/api/evento/apagar' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const def = EV_TAB[b.t]; const id = Number(b.id) || 0;
    if (!def || !id) return json(req, { erro: 'Pedido inválido.' }, 400);
    await env.DB.batch([env.DB.prepare('DELETE FROM ' + def.tabela + ' WHERE id=?').bind(id), env.DB.prepare('DELETE FROM ev_anexos WHERE ref=? AND ref_id=?').bind(b.t, id)]);
    return json(req, { ok: true });
  }
  if (p === '/admin/api/evento/config' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    for (const k of ['orcamento', 'meta_receita']) {
      if (b[k] === undefined) continue;
      const v = Math.max(0, Math.min(1e11, Math.round((Number(b[k]) || 0) * 100)));
      await env.DB.prepare('INSERT INTO ev_config (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, String(v)).run();
    }
    return json(req, { ok: true });
  }
  if (p === '/admin/api/evento/anexo' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const def = EV_TAB[b.ref]; const rid = Number(b.ref_id) || 0;
    if (!def || !rid) return json(req, { erro: 'Pedido inválido.' }, 400);
    const mime = String(b.mime || '');
    const dados = String(b.dados || '');
    if (!EV_MIME[mime] || !dados.startsWith(EV_MIME[mime]) || !/^[A-Za-z0-9+/=]+$/.test(dados)) return json(req, { erro: 'Envie um PDF ou uma imagem (PNG, JPG ou WebP).' }, 400);
    const bytes = Math.floor(dados.length * 3 / 4);
    if (bytes > 1000000) return json(req, { erro: 'Arquivo grande demais. O limite é 1 MB: comprima o PDF ou envie uma foto.' }, 413);
    const ex = await env.DB.prepare('SELECT id FROM ' + def.tabela + ' WHERE id=?').bind(rid).first();
    if (!ex) return json(req, { erro: 'Item não encontrado.' }, 404);
    const n = await env.DB.prepare('SELECT COUNT(*) n FROM ev_anexos WHERE ref=? AND ref_id=?').bind(b.ref, rid).first();
    if (n && n.n >= 10) return json(req, { erro: 'Máximo de 10 anexos por item.' }, 400);
    const nome = limpa(b.nome, 120).replace(/[^\w .()\-À-ÿ]/g, '_') || 'arquivo';
    const r = await env.DB.prepare('INSERT INTO ev_anexos (ref, ref_id, doc, nome, mime, tam, dados, ts) VALUES (?,?,?,?,?,?,?,?)').bind(b.ref, rid, limpa(b.doc, 40) || 'Outro', nome, mime, bytes, dados, Date.now()).run();
    return json(req, { ok: true, id: r.meta.last_row_id });
  }
  const ma = p.match(/^\/admin\/api\/evento\/anexo\/(\d+)$/);
  if (ma && m === 'GET') {
    const x = await env.DB.prepare('SELECT nome, mime, dados FROM ev_anexos WHERE id=?').bind(Number(ma[1])).first();
    if (!x) return new Response('Não encontrado', { status: 404 });
    const bin = atob(x.dados); const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Response(u, { headers: { 'Content-Type': x.mime, 'Content-Disposition': 'inline; filename="' + encodeURIComponent(x.nome) + '"', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox', 'Cache-Control': 'private, no-store' } });
  }
  if (p === '/admin/api/evento/anexo/apagar' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    await env.DB.prepare('DELETE FROM ev_anexos WHERE id=?').bind(Number(b.id) || 0).run();
    return json(req, { ok: true });
  }
  return null;
}

/* ---------- usuarios do admin (e-mail + senha, com papeis) ---------- */
let tabUsu = false;
async function tabelasUsu(env) {
  if (tabUsu) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, nome TEXT, papel TEXT NOT NULL, hash TEXT NOT NULL, salt TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 1, deve_trocar INTEGER NOT NULL DEFAULT 0, criado INTEGER NOT NULL, ultimo INTEGER)').run();
  try { await env.DB.prepare('ALTER TABLE usuarios ADD COLUMN abas TEXT').run(); } catch (e) {}
  try { await env.DB.prepare('ALTER TABLE usuarios ADD COLUMN foto TEXT').run(); } catch (e) {}
  try { await env.DB.prepare('ALTER TABLE usuarios ADD COLUMN convite TEXT').run(); } catch (e) {}
  try { await env.DB.prepare('ALTER TABLE usuarios ADD COLUMN convite_exp INTEGER').run(); } catch (e) {}
  tabUsu = true;
}
const PAPEIS = ['admin', 'gestor', 'leitor'];
function hexDe(u) { return [...new Uint8Array(u)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
function bytesDe(h) { const u = new Uint8Array(h.length / 2); for (let i = 0; i < u.length; i++) u[i] = parseInt(h.substr(i * 2, 2), 16); return u; }
function aleatorioHex(n) { return hexDe(crypto.getRandomValues(new Uint8Array(n))); }
async function hashSenha(senha, saltHex) {
  const k = await crypto.subtle.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveBits']);
  return hexDe(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: bytesDe(saltHex), iterations: 100000, hash: 'SHA-256' }, k, 256));
}
function senhaTemporaria() {
  const al = 'abcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(12));
  let s = ''; for (const x of r) s += al[x % al.length];
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
}
async function criaTokenUsuario(env, u) {
  const exp = Date.now() + 12 * 3600 * 1000;
  const sig = await hmac(env.ADMIN_PASSWORD + '|sessao', exp + '.' + u.id + '.' + String(u.hash).slice(0, 16));
  return exp + '.' + u.id + '.' + sig;
}
function cookieSessao(t) { return 'adm=' + t + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200'; }
async function usuarioDe(req, env) {
  if (!env.ADMIN_PASSWORD) return null;
  const m = (req.headers.get('Cookie') || '').match(/(?:^|;\s*)adm=([^;]+)/);
  if (!m) return null;
  const [exp, uid, sig] = m[1].split('.');
  if (!exp || !uid || !sig || Number(exp) < Date.now()) return null;
  await tabelasUsu(env);
  const u = await env.DB.prepare('SELECT id, email, nome, papel, hash, deve_trocar, abas, foto FROM usuarios WHERE id=? AND ativo=1').bind(Number(uid)).first();
  if (!u) return null;
  const esperado = await hmac(env.ADMIN_PASSWORD + '|sessao', exp + '.' + u.id + '.' + String(u.hash).slice(0, 16));
  return igual(esperado, sig) ? u : null;
}
const ABAS_OK = ['pai', 'ven', 'acc', 'gra', 'utm'];
function abasDe(txt) { return String(txt || '').split(',').filter((x) => ABAS_OK.includes(x)); }
function abaDoCaminho(p) {
  if (p === '/admin/api/painel') return ['pai'];
  if (['/admin/api/stats', '/admin/api/clarity', '/admin/api/ga', '/admin/api/aovivo'].includes(p)) return ['pai', 'acc'];
  if (p.indexOf('/admin/api/vendas') === 0) return ['ven'];
  if (p.indexOf('/admin/api/gravacoes') === 0) return ['gra'];
  return [];
}
function permite(usr, method, p) {
  const papel = usr.papel;
  if (p === '/admin/api/eu' || p === '/admin/api/senha' || p === '/admin/api/perfil') return true;
  if (p.indexOf('/admin/api/evento') === 0) return papel === 'admin';
  if (papel === 'admin') return true;
  if (p.indexOf('/admin/api/usuarios') === 0) return false;
  if (usr.abas !== null && usr.abas !== undefined && usr.abas !== '') {
    // acesso por areas: so o que foi marcado (cadastros, comentarios e links ficam so para o administrador)
    const ab = abasDe(usr.abas);
    if (!abaDoCaminho(p).some((x) => ab.includes(x))) return false;
    if (papel === 'gestor') return true;
    return method === 'GET';
  }
  if (papel === 'gestor') return true;
  if (method !== 'GET') return false;
  return ['/admin/api/painel', '/admin/api/stats', '/admin/api/clarity', '/admin/api/ga', '/admin/api/aovivo'].includes(p);
}
const EMAIL_OK = /^[^@ ]+@[^@ ]+[.][^@ ]+$/;

/* ---------- Microsoft Clarity (Data Export API) ---------- */
async function buscaClarity(env) {
  if (!env.CLARITY_TOKEN) return { ok: false, erro: 'Token do Clarity não configurado.' };
  const r = await fetch('https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1', {
    headers: { Authorization: 'Bearer ' + env.CLARITY_TOKEN, 'Content-Type': 'application/json' },
  });
  if (!r.ok) return { ok: false, erro: 'Clarity respondeu ' + r.status + (r.status === 429 ? ' (limite diário de consultas)' : '') };
  const dados = await r.json();
  try {
    const pa = (dados.find((x) => x.metricName === 'Country') || {}).information || [];
    const totp = pa.reduce((a, x) => a + (Number(x.sessionsCount) || 0), 0);
    const es = pa.filter((x) => x.name === 'Spain').reduce((a, x) => a + (Number(x.sessionsCount) || 0), 0);
    if (totp && es / totp > 0.5) return { ok: false, erro: 'Os dados do Clarity são quase todos da Espanha (testes técnicos) e foram ignorados.' };
  } catch (e) {}
  const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  await env.DB.prepare('INSERT INTO clarity (dia, json, criado) VALUES (?,?,?) ON CONFLICT(dia) DO UPDATE SET json=excluded.json, criado=excluded.criado').bind(dia, JSON.stringify(dados), Date.now()).run();
  return { ok: true, dia };
}

/* ---------- Google Analytics 4 (Data API, conta de servico) ---------- */
const GA_PROP = '556224019';
function b64u(x) {
  const s = typeof x === 'string' ? btoa(unescape(encodeURIComponent(x))) : paraB64(x);
  return s.replace(/=+$/, '').replace(/[+]/g, '-').replace(/[/]/g, '_');
}
async function gaToken(env) {
  const c = JSON.parse(env.GA_SERVICE_ACCOUNT);
  const agora = Math.floor(Date.now() / 1000);
  const cab = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const corpo = b64u(JSON.stringify({ iss: c.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3000 }));
  const pem = String(c.private_key).split('-----BEGIN PRIVATE KEY-----').join('').split('-----END PRIVATE KEY-----').join('').split('\n').join('').split('\r').join('').split(' ').join('');
  const chave = await crypto.subtle.importKey('pkcs8', deB64(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, enc.encode(cab + '.' + corpo));
  const jwt = cab + '.' + corpo + '.' + b64u(sig);
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt });
  const j = await r.json();
  if (!j.access_token) throw new Error('token: ' + (j.error_description || j.error || r.status));
  return j.access_token;
}
function linhasGa(rep) {
  const dh = (rep.dimensionHeaders || []).map((x) => x.name), mh = (rep.metricHeaders || []).map((x) => x.name);
  return (rep.rows || []).map((r) => {
    const o = {};
    dh.forEach((n, i) => (o[n] = r.dimensionValues[i].value));
    mh.forEach((n, i) => (o[n] = Number(r.metricValues[i].value)));
    return o;
  });
}
async function buscaGa(env) {
  if (!env.GA_SERVICE_ACCOUNT) return { ok: false, erro: 'Analytics ainda não configurado no servidor.' };
  let tok;
  try { tok = await gaToken(env); } catch (e) { return { ok: false, erro: 'Não consegui entrar no Google: ' + String(e.message || e).slice(0, 160) }; }
  const dr = [{ startDate: '30daysAgo', endDate: 'today' }];
  const req = {
    requests: [
      { dateRanges: dr, dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'keyEvents' }], orderBys: [{ dimension: { dimensionName: 'date' } }], limit: 40 },
      { dateRanges: dr, dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }], metrics: [{ name: 'sessions' }, { name: 'engagementRate' }, { name: 'averageSessionDuration' }, { name: 'keyEvents' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 15 },
      { dateRanges: dr, dimensions: [{ name: 'deviceCategory' }], metrics: [{ name: 'sessions' }, { name: 'engagementRate' }, { name: 'keyEvents' }] },
      { dateRanges: dr, dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 25 },
      { dateRanges: dr, dimensions: [{ name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }, { name: 'averageSessionDuration' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 10 },
    ],
  };
  const r = await fetch('https://analyticsdata.googleapis.com/v1beta/properties/' + GA_PROP + ':batchRunReports', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
  const j = await r.json();
  if (!r.ok) return { ok: false, erro: 'Analytics respondeu ' + r.status + ': ' + String((j.error && j.error.message) || '').slice(0, 160) };
  const [dia, origem, aparelho, eventos, paginas] = (j.reports || []).map(linhasGa);
  const dados = { dia, origem, aparelho, eventos, paginas };
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ga (id INTEGER PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
  await env.DB.prepare('INSERT INTO ga (id, json, criado) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json, criado=excluded.criado').bind(JSON.stringify(dados), Date.now()).run();
  return { ok: true };
}


/* ---------- Sympla (vendas) ---------- */
const SYMPLA_EVENTOS = [
  { id: 3676287, nome: '3ª edição · Soul × Clube Delas', data: '2027-02-20', vagas: 50, atual: true },
  { id: 3587190, nome: '2ª edição · Circuito das Estações', data: '2026-11-28', vagas: 0 },
  { id: 3468643, nome: '1ª edição', data: '2026-08-21', vagas: 0 },
];
async function tabelaSympla(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS sympla (ev INTEGER PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
}
async function buscaSympla(env, todos) {
  if (!env.SYMPLA_KEY) return { ok: false, erro: 'A chave do Sympla ainda não foi configurada no servidor.' };
  await tabelaSympla(env);
  const agora = Date.now();
  let falhas = [];
  for (const e of SYMPLA_EVENTOS) {
    if (!e.atual && !todos) {
      const c = await env.DB.prepare('SELECT criado FROM sympla WHERE ev=?').bind(e.id).first();
      if (c && agora - c.criado < 86400000) continue;
    }
    try {
      const itens = [];
      for (let pg = 1; pg <= 25; pg++) {
        const r = await fetch('https://api.sympla.com.br/public/v3/events/' + e.id + '/participants?page_size=200&page=' + pg, { headers: { s_token: env.SYMPLA_KEY, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error('Sympla respondeu ' + r.status);
        const j = await r.json();
        for (const x of (j.data || [])) {
          const cupom = x.order_discount ? String(x.order_discount).replace(/^[0-9.,]+% - /, '').trim() : '';
          itens.push({
            o: x.order_id || '', d: String(x.order_date || '').slice(0, 19), n: (String(x.first_name || '') + ' ' + String(x.last_name || '')).trim(),
            e: String(x.email || '').toLowerCase(), t: String(x.ticket_name || ''), p: Number(x.ticket_sale_price) || 0, c: cupom,
            s: String(x.order_status || ''), ck: x.checkin && (Array.isArray(x.checkin) ? x.checkin.length > 0 : !!x.checkin) ? 1 : 0,
          });
        }
        if (!(j.pagination && j.pagination.has_next)) break;
      }
      await env.DB.prepare('INSERT INTO sympla (ev, json, criado) VALUES (?,?,?) ON CONFLICT(ev) DO UPDATE SET json=excluded.json, criado=excluded.criado').bind(e.id, JSON.stringify(itens), agora).run();
    } catch (err) {
      falhas.push(e.nome + ': ' + String(err && err.message || err).slice(0, 120));
    }
  }
  return falhas.length ? { ok: false, erro: falhas.join(' | ') } : { ok: true };
}
async function lerSympla(env) {
  await tabelaSympla(env);
  const r = await env.DB.prepare('SELECT ev, json, criado FROM sympla').all();
  const m = {};
  (r.results || []).forEach((x) => { m[x.ev] = x; });
  return SYMPLA_EVENTOS.map((e) => ({ id: e.id, nome: e.nome, data: e.data, vagas: e.vagas, atual: !!e.atual, criado: m[e.id] ? m[e.id].criado : 0, itens: m[e.id] ? JSON.parse(m[e.id].json) : [] }));
}

/* ---------- cadastros (lista de espera, newsletter, marcas) ---------- */
let tabCad = false;
async function tabelasCad(env) {
  if (tabCad) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS cadastros (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, tipo TEXT NOT NULL, nome TEXT, email TEXT, whats TEXT, extra TEXT, origem TEXT, utm TEXT, disp TEXT, pais TEXT, cidade TEXT, caminho TEXT)"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_cad ON cadastros(tipo, ts)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS proposta_tokens (token TEXT PRIMARY KEY, exp INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS proposta_arq (ordem INTEGER PRIMARY KEY, dados TEXT NOT NULL)'),
  ]);
  tabCad = true;
}
const TIPOS_CAD = ['espera', 'newsletter', 'marca'];
// Valores das cotas: só são enviados à marca depois que ela deixa os dados (CNPJ validado na Receita).
// Ficam no banco (tabela ev_config, chave precos_cotas), nunca no HTML do site nem no código.
async function precosCotas(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ev_config (k TEXT PRIMARY KEY, v TEXT)').run();
  const r = await env.DB.prepare("SELECT v FROM ev_config WHERE k='precos_cotas'").first();
  try { const o = r && JSON.parse(r.v); return o && o.Apoio && o.Master ? o : null; } catch (e) { return null; }
}

/* ---------- gravacoes de sessao (replay) ---------- */
let tabGrav = false;
async function tabelasGrav(env) {
  if (tabGrav) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS gravacoes (gid TEXT PRIMARY KEY, sid TEXT, ts INTEGER NOT NULL, fim INTEGER NOT NULL, disp TEXT, caminho TEXT, ref TEXT, pais TEXT, cidade TEXT, dur INTEGER, rage INTEGER, morto INTEGER, scroll INTEGER, larg INTEGER, alt INTEGER, bytes INTEGER NOT NULL DEFAULT 0, partes INTEGER NOT NULL DEFAULT 0)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_grav_ts ON gravacoes(ts)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS gravacoes_partes (gid TEXT NOT NULL, seq INTEGER NOT NULL, dados TEXT NOT NULL, PRIMARY KEY (gid, seq))'),
  ]);
  tabGrav = true;
}
function paraB64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function deB64(t) {
  const s = atob(t); const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function descomprime(u) {
  const st = new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(st).text();
}
async function limpaGravacoes(env) {
  await tabelasGrav(env);
  const corte = Date.now() - 15 * DIA;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM gravacoes_partes WHERE gid IN (SELECT gid FROM gravacoes WHERE ts < ?)').bind(corte),
    env.DB.prepare('DELETE FROM gravacoes WHERE ts < ?').bind(corte),
  ]);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(buscaClarity(env).catch(() => {}));
    ctx.waitUntil(limpaGravacoes(env).catch(() => {}));
    ctx.waitUntil(buscaGa(env).catch(() => {}));
    ctx.waitUntil(buscaSympla(env, true).catch(() => {}));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    try {
      /* ======== publico ======== */
      if (p === '/api/proposta' && req.method === 'GET') {
        await tabelasCad(env);
        const t = (url.searchParams.get('t') || '').replace(/[^a-f0-9]/g, '').slice(0, 64);
        const ok = t && (await env.DB.prepare('SELECT token FROM proposta_tokens WHERE token=? AND exp>?').bind(t, Date.now()).first());
        if (!ok) return new Response('Link expirado. Preencha o formulário em soulexperience.vivasso.com.br/patrocinio/ para receber a proposta.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        const r = await env.DB.prepare('SELECT dados FROM proposta_arq ORDER BY ordem').all();
        const b64 = (r.results || []).map((x) => x.dados).join('');
        if (!b64) return new Response('Proposta indisponível no momento.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        const bin = atob(b64); const buf = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
        return new Response(buf, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="Proposta-patrocinio-Soul-Experience-com-valores.pdf"', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } });
      }

      if (p === '/api/comentarios' && req.method === 'GET') {
        await colsCom(env);
        const r = await env.DB.prepare("SELECT nome, edicao, texto, instagram, cargo, marca, empresa FROM comentarios WHERE status='aprovado' ORDER BY criado DESC LIMIT 60").all();
        return json(req, { itens: r.results || [] }, 200, { 'Cache-Control': 'public, max-age=60' });
      }

      if (p === '/api/comentario' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (b.site) return json(req, { ok: true }); // isca anti-robo
        const nome = limpa(b.nome, 60);
        const edicao = limpa(b.edicao, 60);
        const texto = limpa(b.texto, 600);
        const instagram = insta(b.instagram);
        if (String(b.instagram || '').trim() && !instagram) return json(req, { erro: 'Digite o seu Instagram, por exemplo @seunome.' }, 400);
        if (nome.length < 2) return json(req, { erro: 'Digite seu nome.' }, 400);
        if (!EDICOES.includes(edicao)) return json(req, { erro: 'Escolha a edição.' }, 400);
        if (texto.length < 10) return json(req, { erro: 'Escreva um pouco mais no comentário.' }, 400);
        const pat = b.tipo === 'marca'; // comentario de marca patrocinadora (pagina de patrocinio)
        const cargo = limpa(b.cargo, 60), marca = limpa(b.marca, 60), empresa = limpa(b.empresa, 60);
        if (pat) {
          if (cargo.length < 2) return json(req, { erro: 'Digite o seu cargo na empresa.' }, 400);
          if (marca.length < 2) return json(req, { erro: 'Digite o nome da marca.' }, 400);
          if (edicao === 'Ainda não participei') return json(req, { erro: 'Escolha a edição em que a sua marca participou.' }, 400);
        }
        await colsCom(env);
        const chave = 'c:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 3, 3600000))) return json(req, { erro: 'Muitos envios. Tente de novo mais tarde.' }, 429);
        await env.DB.prepare("INSERT INTO comentarios (nome, edicao, texto, instagram, cargo, marca, empresa, status, criado) VALUES (?,?,?,?,?,?,?, 'pendente', ?)").bind(nome, edicao, texto, instagram, cargo, marca, empresa, Date.now()).run();
        return json(req, { ok: true });
      }

      if (p === '/api/e' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        const itens = Array.isArray(b.e) ? b.e.slice(0, 20) : [];
        const sid = limpa(b.sid, 40);
        if (!sid || !itens.length) return json(req, { ok: true });
        const chave = 'e:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 400, 3600000))) return json(req, { ok: true });
        const pais = (req.cf && req.cf.country) || '';
        if (pais === 'ES') return json(req, { ok: true }); // testes tecnicos, nao contam
        const cidade = (req.cf && req.cf.city) || '';
        const disp = limpa(b.d, 10);
        const ref = limpa(b.ref, 80);
        const stmts = itens
          .map((e) => ({ tipo: limpa(e.t, 10), rotulo: limpa(e.r, 60), caminho: limpa(e.c, 80), dur: Math.min(Math.max(parseInt(e.d, 10) || 0, 0), 1800000) }))
          .filter((e) => ['pv', 'secao', 'clique', 'tempo', 'form'].includes(e.tipo))
          .map((e) => env.DB.prepare('INSERT INTO eventos (ts, sid, tipo, rotulo, caminho, ref, disp, pais, cidade, dur) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(Date.now(), sid, e.tipo, e.rotulo, e.caminho, ref, disp, pais, cidade, e.dur));
        if (stmts.length) await env.DB.batch(stmts);
        return json(req, { ok: true });
      }

      if (p === '/api/g' && req.method === 'POST') {
        const q = url.searchParams;
        const gid = limpa(q.get('g'), 40);
        const seq = parseInt(q.get('q'), 10);
        if (!/^[a-z0-9]{8,40}$/.test(gid) || !(seq >= 0 && seq < 200)) return json(req, { ok: true });
        const buf = await req.arrayBuffer();
        if (!buf.byteLength || buf.byteLength > 900000) return json(req, { ok: true });
        if (req.cf && req.cf.country === 'ES') return json(req, { ok: true });
        await tabelasGrav(env);
        const ex = await env.DB.prepare('SELECT bytes, partes FROM gravacoes WHERE gid=?').bind(gid).first();
        const n = (v, max) => Math.min(Math.max(parseInt(v, 10) || 0, 0), max);
        const agora = Date.now();
        if (!ex) {
          if (seq !== 0) return json(req, { ok: true });
          if (!(await limite(env, 'g:' + (await sha(ipDe(req))), 12, 3600000))) return json(req, { ok: true });
          const hoje = await env.DB.prepare('SELECT COUNT(*) n FROM gravacoes WHERE ts>?').bind(agora - DIA).first();
          if (hoje && hoje.n >= 400) return json(req, { ok: true });
          await env.DB.prepare('INSERT INTO gravacoes (gid, sid, ts, fim, disp, caminho, ref, pais, cidade, dur, rage, morto, scroll, larg, alt, bytes, partes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0)')
            .bind(gid, limpa(q.get('s'), 40), agora, agora, limpa(q.get('d'), 10), limpa(q.get('c'), 80), limpa(q.get('r'), 80), (req.cf && req.cf.country) || '', (req.cf && req.cf.city) || '', 0, 0, 0, 0, n(q.get('w'), 5000), n(q.get('h'), 5000)).run();
        } else if (ex.bytes > 3000000 || ex.partes >= 60) return json(req, { ok: true });
        await env.DB.batch([
          env.DB.prepare('INSERT OR REPLACE INTO gravacoes_partes (gid, seq, dados) VALUES (?,?,?)').bind(gid, seq, paraB64(buf)),
          env.DB.prepare('UPDATE gravacoes SET fim=?, dur=MAX(dur,?), rage=MAX(rage,?), morto=MAX(morto,?), scroll=MAX(scroll,?), bytes=bytes+?, partes=partes+1 WHERE gid=?')
            .bind(agora, n(q.get('du'), 1800000), n(q.get('rc'), 999), n(q.get('dc'), 999), n(q.get('sc'), 100), buf.byteLength, gid),
        ]);
        return json(req, { ok: true });
      }

      if (p === '/api/cadastro' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (b.site) return json(req, { ok: true }); // isca anti-robo
        const tipo = limpa(b.tipo, 12);
        if (!TIPOS_CAD.includes(tipo)) return json(req, { erro: 'Pedido inválido.' }, 400);
        const nome = limpa(b.nome, 80);
        const email = limpa(b.email, 120).toLowerCase();
        const whats = limpa(b.whats, 25);
        if (nome.length < 2) return json(req, { erro: 'Digite seu nome.' }, 400);
        if (!/^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(email)) return json(req, { erro: 'Confira o e-mail.', campo: 'email' }, 400);
        if (whats && whats.replace(/[^0-9]/g, '').length < 10) return json(req, { erro: 'Confira o WhatsApp (com DDD).', campo: 'whats' }, 400);
        let cnpjInfo = null, cnpjNum = '';
        if (tipo === 'marca') {
          if (!whatsValido(whats)) return json(req, { erro: 'Confira o WhatsApp: DDD + número de celular com 9 dígitos.', campo: 'whats' }, 400);
          cnpjNum = cnpjValido(b.extra && b.extra.cnpj);
          if (!cnpjNum) return json(req, { erro: 'Confira o CNPJ: ele precisa ter 14 números válidos.', campo: 'cnpj' }, 400);
        }
        if (!(await limite(env, 'w:' + (await sha(ipDe(req))), 8, 3600000))) return json(req, { erro: 'Muitos envios. Tente de novo mais tarde.' }, 429);
        if (tipo === 'marca') {
          cnpjInfo = await consultaCnpj(cnpjNum);
          if (cnpjInfo.existe === false) return json(req, { erro: 'Não encontramos esse CNPJ na Receita Federal. Confira o número.', campo: 'cnpj' }, 400);
          if (cnpjInfo.existe && cnpjInfo.situacao && cnpjInfo.situacao.toUpperCase() !== 'ATIVA') return json(req, { erro: 'Esse CNPJ consta como ' + cnpjInfo.situacao.toLowerCase() + ' na Receita. Confira o número ou fale com a gente pelo WhatsApp.', campo: 'cnpj' }, 400);
        }
        await tabelasCad(env);
        const u = b.utm || {};
        const origem = limpa(u.s || b.ref, 60).toLowerCase();
        const utm = [limpa(u.s, 40), limpa(u.m, 40), limpa(u.c, 60), limpa(u.t, 60)].join('|');
        const extra = b.extra && typeof b.extra === 'object' ? JSON.stringify({ marca: limpa(b.extra.marca, 80), cnpj: cnpjNum || limpa(b.extra.cnpj, 30), cota: limpa(b.extra.cota, 40), razao: cnpjInfo && cnpjInfo.razao || '', situacao: cnpjInfo && cnpjInfo.situacao || '', verificado: cnpjInfo ? (cnpjInfo.existe ? 'sim' : 'nao') : '' }) : '';
        const disp = limpa(b.d, 10), caminho = limpa(b.c, 80);
        const pais = (req.cf && req.cf.country) || '', cidade = (req.cf && req.cf.city) || '';
        if (tipo !== 'marca') {
          const ex = await env.DB.prepare('SELECT id FROM cadastros WHERE tipo=? AND email=?').bind(tipo, email).first();
          if (ex) {
            await env.DB.prepare('UPDATE cadastros SET nome=?, whats=CASE WHEN ?<>\'\' THEN ? ELSE whats END WHERE id=?').bind(nome, whats, whats, ex.id).run();
            return json(req, { ok: true, repetido: true });
          }
        }
        await env.DB.prepare('INSERT INTO cadastros (ts, tipo, nome, email, whats, extra, origem, utm, disp, pais, cidade, caminho) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(Date.now(), tipo, nome, email, whats, extra, origem, utm, disp, pais, cidade, caminho).run();
        if (tipo === 'marca' && b.extra && b.extra.preco === true) {
          // link do PDF com valores: token aleatorio, vale 30 dias, so existe depois do cadastro
          const bytes = crypto.getRandomValues(new Uint8Array(24));
          const token = Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
          await env.DB.prepare('DELETE FROM proposta_tokens WHERE exp < ?').bind(Date.now()).run();
          await env.DB.prepare('INSERT INTO proposta_tokens (token, exp) VALUES (?,?)').bind(token, Date.now() + 30 * 86400000).run();
          const precos = await precosCotas(env);
          if (!precos) return json(req, { ok: true });
          return json(req, { ok: true, precos, pdf: token });
        }
        return json(req, { ok: true });
      }

      /* ======== convite (publico, com link de uso unico) ======== */
      if (p === '/admin/convite' && req.method === 'GET') {
        const t = String(url.searchParams.get('t') || '').replace(/[^a-f0-9]/g, '').slice(0, 80);
        await tabelasUsu(env);
        const ok = t ? await env.DB.prepare('SELECT id FROM usuarios WHERE convite=? AND convite_exp>? AND ativo=1').bind(await sha(t), Date.now()).first() : null;
        return new Response(ok ? PAGINA_CONVITE('', t) : PAGINA_CONVITE('Este convite não é mais válido. Ele pode ter expirado ou já ter sido usado. Peça um novo convite a quem administra o painel.', ''), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }
      if (p === '/admin/convite' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (!(await limite(env, 'cv:' + (await sha(ipDe(req))), 15, 900000))) return json(req, { erro: 'Muitas tentativas. Espere alguns minutos.' }, 429);
        const t = String(b.t || '').replace(/[^a-f0-9]/g, '').slice(0, 80);
        const senha = String(b.senha || '');
        if (senha.length < 10) return json(req, { erro: 'A senha precisa ter pelo menos 10 caracteres.' }, 400);
        await tabelasUsu(env);
        const u = t ? await env.DB.prepare('SELECT id, email, papel FROM usuarios WHERE convite=? AND convite_exp>? AND ativo=1').bind(await sha(t), Date.now()).first() : null;
        if (!u) return json(req, { erro: 'Este convite não é mais válido. Peça um novo.' }, 400);
        const salt = aleatorioHex(16), hash = await hashSenha(senha, salt);
        await env.DB.prepare('UPDATE usuarios SET hash=?, salt=?, deve_trocar=0, convite=NULL, convite_exp=NULL, ultimo=? WHERE id=?').bind(hash, salt, Date.now(), u.id).run();
        return json(req, { ok: true }, 200, { 'Set-Cookie': cookieSessao(await criaTokenUsuario(env, { id: u.id, hash })) });
      }

      /* ======== admin ======== */
      if (p === '/admin' || p === '/admin/') {
        return new Response(PAINEL.replace('/*EVENTO_JS*/', () => EVENTO_JS), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' } });
      }

      if (p === '/admin/estado' && req.method === 'GET') {
        await tabelasUsu(env);
        const n = await env.DB.prepare('SELECT COUNT(*) n FROM usuarios').first();
        return json(req, { primeiroAcesso: !n || n.n === 0 });
      }

      if (p === '/admin/login' && req.method === 'POST') {
        if (!env.ADMIN_PASSWORD) return json(req, { erro: 'Senha de admin não configurada.' }, 500);
        const b = await req.json().catch(() => ({}));
        const email = limpa(b.email, 120).toLowerCase();
        const senha = String(b.senha || '').slice(0, 200);
        if (!(await limite(env, 'l:' + (await sha(ipDe(req))), 10, 900000))) return json(req, { erro: 'Muitas tentativas. Espere alguns minutos.' }, 429);
        if (!(await limite(env, 'le:' + (await sha(email)), 6, 900000))) return json(req, { erro: 'Muitas tentativas para este e-mail. Espere alguns minutos.' }, 429);
        if (!EMAIL_OK.test(email) || !senha) return json(req, { erro: 'Digite o e-mail e a senha.' }, 400);
        await tabelasUsu(env);
        const cont = await env.DB.prepare('SELECT COUNT(*) n FROM usuarios').first();
        if (!cont || cont.n === 0) {
          // primeiro acesso: a senha atual do painel cria o primeiro administrador com o e-mail informado
          if (!igual(await sha(senha), await sha(env.ADMIN_PASSWORD))) return json(req, { erro: 'E-mail ou senha incorretos.' }, 401);
          const salt = aleatorioHex(16);
          await env.DB.prepare("INSERT INTO usuarios (email, nome, papel, hash, salt, ativo, deve_trocar, criado, ultimo) VALUES (?,?,?,?,?,1,0,?,?)").bind(email, email.split('@')[0], 'admin', await hashSenha(senha, salt), salt, Date.now(), Date.now()).run();
        }
        const u = await env.DB.prepare('SELECT id, email, papel, hash, salt, deve_trocar FROM usuarios WHERE email=? AND ativo=1').bind(email).first();
        const calc = await hashSenha(senha, u ? u.salt : aleatorioHex(16));
        if (!u || !igual(calc, u.hash)) return json(req, { erro: 'E-mail ou senha incorretos.' }, 401);
        await env.DB.prepare('UPDATE usuarios SET ultimo=? WHERE id=?').bind(Date.now(), u.id).run();
        return json(req, { ok: true, deve_trocar: !!u.deve_trocar }, 200, { 'Set-Cookie': cookieSessao(await criaTokenUsuario(env, u)) });
      }
      if (p === '/admin/sair' && req.method === 'POST') {
        return json(req, { ok: true }, 200, { 'Set-Cookie': 'adm=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
      }

      if (p.startsWith('/admin/api/')) {
        const usr = await usuarioDe(req, env);
        if (!usr) return json(req, { erro: 'Não autorizado.' }, 401);
        if (!permite(usr, req.method, p)) return json(req, { erro: 'Seu acesso não permite esta área.' }, 403);
        if (p === '/admin/api/eu' && req.method === 'GET') {
          return json(req, { email: usr.email, nome: usr.nome, papel: usr.papel, deve_trocar: !!usr.deve_trocar, foto: usr.foto || '', abas: usr.papel === 'admin' ? null : (usr.abas ? abasDe(usr.abas) : null) });
        }
        if (p === '/admin/api/perfil' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const nome = limpa(b.nome, 80);
          const email = limpa(b.email, 120).toLowerCase();
          if (nome.length < 2) return json(req, { erro: 'Digite o seu nome.' }, 400);
          if (!EMAIL_OK.test(email)) return json(req, { erro: 'Confira o e-mail.' }, 400);
          let foto = usr.foto || '';
          if (typeof b.foto === 'string') {
            if (b.foto === '') foto = '';
            else if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.foto) && b.foto.length <= 90000) foto = b.foto;
            else return json(req, { erro: 'A foto não é válida. Use uma imagem menor.' }, 400);
          }
          if (email !== String(usr.email).toLowerCase()) {
            const cheio = await env.DB.prepare('SELECT hash, salt FROM usuarios WHERE id=?').bind(usr.id).first();
            if (!cheio || !igual(await hashSenha(String(b.senha || ''), cheio.salt), cheio.hash)) return json(req, { erro: 'Para trocar o e-mail, digite a sua senha atual.', campo: 'senha' }, 400);
            const ja = await env.DB.prepare('SELECT id FROM usuarios WHERE email=? AND id<>?').bind(email, usr.id).first();
            if (ja) return json(req, { erro: 'Já existe um acesso com este e-mail.' }, 400);
          }
          await env.DB.prepare('UPDATE usuarios SET nome=?, email=?, foto=? WHERE id=?').bind(nome, email, foto, usr.id).run();
          return json(req, { ok: true, nome, email, foto });
        }
        if (p === '/admin/api/senha' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const cheio = await env.DB.prepare('SELECT hash, salt FROM usuarios WHERE id=?').bind(usr.id).first();
          if (!cheio || !igual(await hashSenha(String(b.atual || ''), cheio.salt), cheio.hash)) return json(req, { erro: 'A senha atual está incorreta.' }, 400);
          const nova = String(b.nova || '');
          if (nova.length < 10) return json(req, { erro: 'A nova senha precisa ter pelo menos 10 caracteres.' }, 400);
          if (nova === String(b.atual || '')) return json(req, { erro: 'Escolha uma senha diferente da atual.' }, 400);
          const salt = aleatorioHex(16);
          const hash = await hashSenha(nova, salt);
          await env.DB.prepare('UPDATE usuarios SET hash=?, salt=?, deve_trocar=0 WHERE id=?').bind(hash, salt, usr.id).run();
          return json(req, { ok: true }, 200, { 'Set-Cookie': cookieSessao(await criaTokenUsuario(env, { id: usr.id, hash })) });
        }
        if (p === '/admin/api/usuarios' && req.method === 'GET') {
          const r = await env.DB.prepare('SELECT id, email, nome, papel, ativo, deve_trocar, criado, ultimo, abas FROM usuarios ORDER BY id').all();
          return json(req, { itens: r.results || [], eu: usr.id });
        }
        if (p === '/admin/api/usuarios' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const email = limpa(b.email, 120).toLowerCase(), nome = limpa(b.nome, 80), papel = limpa(b.papel, 10);
          if (!EMAIL_OK.test(email)) return json(req, { erro: 'Confira o e-mail.' }, 400);
          if (!PAPEIS.includes(papel)) return json(req, { erro: 'Escolha o tipo de acesso.' }, 400);
          const ja = await env.DB.prepare('SELECT id FROM usuarios WHERE email=?').bind(email).first();
          if (ja) return json(req, { erro: 'Já existe um acesso com este e-mail.' }, 400);
          const abasNovo = papel === 'admin' ? '' : abasDe(Array.isArray(b.abas) ? b.abas.join(',') : '').join(',');
          if (papel !== 'admin' && !abasNovo) return json(req, { erro: 'Marque pelo menos uma área que a pessoa pode ver.' }, 400);
          const temp = senhaTemporaria(), salt = aleatorioHex(16);
          await env.DB.prepare('INSERT INTO usuarios (email, nome, papel, hash, salt, ativo, deve_trocar, criado, abas) VALUES (?,?,?,?,?,1,1,?,?)').bind(email, nome || email.split('@')[0], papel, await hashSenha(temp, salt), salt, Date.now(), abasNovo).run();
          const novo = await env.DB.prepare('SELECT id, email, nome, papel, abas FROM usuarios WHERE email=?').bind(email).first();
          if (env.RESEND_KEY && novo && b.convidar !== false) {
            const env1 = await enviaConvite(env, novo, await emiteConvite(env, novo.id));
            if (env1.ok) return json(req, { ok: true, convite: 'enviado', email });
            return json(req, { ok: true, convite: 'falhou', erro_envio: env1.erro, senha_temporaria: temp });
          }
          return json(req, { ok: true, senha_temporaria: temp });
        }
        if (p === '/admin/api/usuarios/teste' && req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          const para = limpa(b.para, 120).toLowerCase();
          if (!EMAIL_OK.test(para)) return json(req, { erro: 'Confira o e-mail.' }, 400);
          if (!(await limite(env, 'tm:' + usr.id, 10, 3600000))) return json(req, { erro: 'Muitos testes seguidos. Tente mais tarde.' }, 429);
          const r = await enviaConvite(env, { email: para, nome: usr.nome || 'você', papel: 'gestor', abas: 'pai,ven,acc', teste: true }, 'convite-de-teste');
          return json(req, r.ok ? { ok: true } : { erro: r.erro }, r.ok ? 200 : 502);
        }
        const mu = p.match(/^\/admin\/api\/usuarios\/(\d+)$/);
        if (mu && req.method === 'POST') {
          const id = Number(mu[1]);
          const b = await req.json().catch(() => ({}));
          const alvo = await env.DB.prepare('SELECT id, papel, ativo FROM usuarios WHERE id=?').bind(id).first();
          if (!alvo) return json(req, { erro: 'Usuário não encontrado.' }, 404);
          const admins = await env.DB.prepare("SELECT COUNT(*) n FROM usuarios WHERE papel='admin' AND ativo=1").first();
          const ultimoAdmin = alvo.papel === 'admin' && alvo.ativo && admins.n <= 1;
          if (b.acao === 'resetar') {
            const temp = senhaTemporaria(), salt = aleatorioHex(16);
            await env.DB.prepare('UPDATE usuarios SET hash=?, salt=?, deve_trocar=1 WHERE id=?').bind(await hashSenha(temp, salt), salt, id).run();
            return json(req, { ok: true, senha_temporaria: temp });
          }
          if (['papel', 'desativar', 'apagar'].includes(b.acao) && id === usr.id) return json(req, { erro: 'Você não pode alterar o seu próprio acesso por aqui.' }, 400);
          if (['desativar', 'apagar'].includes(b.acao) && ultimoAdmin) return json(req, { erro: 'Precisa sobrar pelo menos um administrador ativo.' }, 400);
          if (b.acao === 'papel') {
            if (!PAPEIS.includes(b.papel)) return json(req, { erro: 'Tipo de acesso inválido.' }, 400);
            if (alvo.papel === 'admin' && b.papel !== 'admin' && ultimoAdmin) return json(req, { erro: 'Precisa sobrar pelo menos um administrador ativo.' }, 400);
            await env.DB.prepare('UPDATE usuarios SET papel=? WHERE id=?').bind(b.papel, id).run();
          } else if (b.acao === 'convite') {
            const alvo2 = await env.DB.prepare('SELECT id, email, nome, papel, abas, deve_trocar FROM usuarios WHERE id=?').bind(id).first();
            if (!alvo2 || !alvo2.deve_trocar) return json(req, { erro: 'Esta pessoa já criou a senha. Use "Nova senha" se ela esqueceu.' }, 400);
            const e2 = await enviaConvite(env, alvo2, await emiteConvite(env, id));
            if (!e2.ok) return json(req, { erro: e2.erro }, 502);
          } else if (b.acao === 'abas') {
            const ab = abasDe(Array.isArray(b.abas) ? b.abas.join(',') : '').join(',');
            if (!ab) return json(req, { erro: 'Marque pelo menos uma área.' }, 400);
            await env.DB.prepare('UPDATE usuarios SET abas=? WHERE id=?').bind(ab, id).run();
          } else if (b.acao === 'desativar') await env.DB.prepare('UPDATE usuarios SET ativo=0 WHERE id=?').bind(id).run();
          else if (b.acao === 'ativar') await env.DB.prepare('UPDATE usuarios SET ativo=1 WHERE id=?').bind(id).run();
          else if (b.acao === 'apagar') await env.DB.prepare('DELETE FROM usuarios WHERE id=?').bind(id).run();
          else return json(req, { erro: 'Ação inválida.' }, 400);
          return json(req, { ok: true });
        }


        if (p === '/admin/api/comentarios' && req.method === 'GET') {
          const st = ['pendente', 'aprovado', 'rejeitado'].includes(url.searchParams.get('s')) ? url.searchParams.get('s') : 'pendente';
          await colsCom(env);
          const g = url.searchParams.get('g');
          const fg = g === 'marca' ? " AND (COALESCE(cargo,'')<>'' OR COALESCE(marca,'')<>'')" : g === 'part' ? " AND COALESCE(cargo,'')='' AND COALESCE(marca,'')=''" : '';
          const r = await env.DB.prepare('SELECT id, nome, edicao, texto, instagram, cargo, marca, empresa, status, criado FROM comentarios WHERE status=?' + fg + ' ORDER BY criado DESC LIMIT 200').bind(st).all();
          const c = await env.DB.prepare('SELECT status, COUNT(*) n FROM comentarios WHERE 1=1' + fg + ' GROUP BY status').all();
          const pm = await env.DB.prepare("SELECT SUM(CASE WHEN COALESCE(cargo,'')<>'' OR COALESCE(marca,'')<>'' THEN 1 ELSE 0 END) m, SUM(CASE WHEN COALESCE(cargo,'')='' AND COALESCE(marca,'')='' THEN 1 ELSE 0 END) p FROM comentarios WHERE status='pendente'").first();
          return json(req, { itens: r.results || [], contagem: c.results || [], pend: { marca: (pm && pm.m) || 0, part: (pm && pm.p) || 0 } });
        }

        const m = p.match(/^\/admin\/api\/comentarios\/(\d+)$/);
        if (m && req.method === 'POST') {
          const id = Number(m[1]);
          const b = await req.json().catch(() => ({}));
          if (b.acao === 'aprovar') await env.DB.prepare("UPDATE comentarios SET status='aprovado' WHERE id=?").bind(id).run();
          else if (b.acao === 'rejeitar') await env.DB.prepare("UPDATE comentarios SET status='rejeitado' WHERE id=?").bind(id).run();
          else if (b.acao === 'pendente') await env.DB.prepare("UPDATE comentarios SET status='pendente' WHERE id=?").bind(id).run();
          else if (b.acao === 'apagar') await env.DB.prepare('DELETE FROM comentarios WHERE id=?').bind(id).run();
          else if (b.acao === 'editar') {
            const nome = limpa(b.nome, 60), texto = limpa(b.texto, 600);
            if (nome.length < 2 || texto.length < 3) return json(req, { erro: 'Texto muito curto.' }, 400);
            await env.DB.prepare('UPDATE comentarios SET nome=?, texto=? WHERE id=?').bind(nome, texto, id).run();
          } else return json(req, { erro: 'Ação inválida.' }, 400);
          return json(req, { ok: true });
        }

        if (p === '/admin/api/clarity' && req.method === 'GET') {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS clarity (dia TEXT PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
          const r = await env.DB.prepare('SELECT dia, json, criado FROM clarity ORDER BY dia DESC LIMIT 30').all();
          return json(req, { configurado: !!env.CLARITY_TOKEN, itens: (r.results || []).map((x) => ({ dia: x.dia, criado: x.criado, dados: JSON.parse(x.json) })) });
        }
        if (p === '/admin/api/clarity/atualizar' && req.method === 'POST') {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS clarity (dia TEXT PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
          const r = await buscaClarity(env);
          return json(req, r, r.ok ? 200 : 502);
        }

        if (p === '/admin/api/cadastros' && req.method === 'GET') {
          await tabelasCad(env);
          const tp = TIPOS_CAD.includes(url.searchParams.get('t')) ? url.searchParams.get('t') : 'espera';
          const r = await env.DB.prepare('SELECT id, ts, tipo, nome, email, whats, extra, origem, utm, disp, cidade FROM cadastros WHERE tipo=? ORDER BY ts DESC LIMIT 2000').bind(tp).all();
          const c = await env.DB.prepare("SELECT tipo, COUNT(*) n, SUM(CASE WHEN ts>? THEN 1 ELSE 0 END) hoje, SUM(CASE WHEN ts>? THEN 1 ELSE 0 END) sete FROM cadastros GROUP BY tipo").bind(Date.now() - DIA, Date.now() - 7 * DIA).all();
          return json(req, { itens: r.results || [], contagem: c.results || [] });
        }
        const mc = p.match(/^\/admin\/api\/cadastros\/(\d+)$/);
        if (mc && req.method === 'POST') {
          await tabelasCad(env);
          await env.DB.prepare('DELETE FROM cadastros WHERE id=?').bind(Number(mc[1])).run();
          return json(req, { ok: true });
        }

        if (p === '/admin/api/painel' && req.method === 'GET') {
          await tabelasCad(env);
          const d = [1, 7, 30, 90].includes(Number(url.searchParams.get('d'))) ? Number(url.searchParams.get('d')) : 7;
          const dispF = ['celular', 'desktop'].includes(url.searchParams.get('disp')) ? url.searchParams.get('disp') : '';
          const fim = Date.now(), ini = fim - d * DIA, ant = ini - d * DIA;
          const wd = dispF ? ' AND disp=?' : '';
          const q1 = (sql, a, b) => env.DB.prepare(sql).bind(a, b, ...(dispF ? [dispF] : [])).first().then((r) => (r && r.n) || 0);
          const PART = " AND caminho NOT LIKE '/patrocinio%'";
          const periodo = async (a, b) => {
            const [vis, ing, cli, ini2, env2, err, cad, pat, wapat, prop, cadm] = await Promise.all([
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? AND ts<?" + PART + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='secao' AND rotulo='ingressos' AND ts>=? AND ts<?" + PART + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='clique' AND rotulo='lista de espera' AND ts>=? AND ts<?" + PART + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='form' AND rotulo='lista_inicio' AND ts>=? AND ts<?" + PART + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='form' AND rotulo='lista_envio' AND ts>=? AND ts<?" + PART + wd, a, b),
              q1("SELECT COUNT(*) n FROM eventos WHERE tipo='form' AND rotulo='lista_erro' AND ts>=? AND ts<?" + PART + wd, a, b),
              q1("SELECT COUNT(*) n FROM cadastros WHERE tipo='espera' AND ts>=? AND ts<?" + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND caminho LIKE '/patrocinio%' AND ts>=? AND ts<?" + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='clique' AND rotulo='whatsapp comercial' AND ts>=? AND ts<?" + wd, a, b),
              q1("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE tipo='form' AND rotulo='proposta_envio' AND ts>=? AND ts<?" + wd, a, b),
              q1("SELECT COUNT(*) n FROM cadastros WHERE tipo='marca' AND ts>=? AND ts<?" + wd, a, b),
            ]);
            return { visitantes: vis, viram: ing, cliques: cli, comecaram: ini2, concluiram: env2, erros: err, cadastros: cad, patVisitas: pat, patWhats: wapat, patPropostas: prop, patCadastros: cadm };
          };
          const [atual, anterior] = await Promise.all([periodo(ini, fim), periodo(ant, ini)]);
          const bind = (sql) => env.DB.prepare(sql).bind(ini, fim, ...(dispF ? [dispF] : [])).all().then((r) => r.results || []);
          const [porDia, visOrig, cadOrig, patOrig, tot, sinais] = await Promise.all([
            bind("SELECT strftime('%Y-%m-%d', ts/1000, 'unixepoch', '-3 hours') dia, COUNT(*) n FROM cadastros WHERE tipo='espera' AND ts>=? AND ts<?" + wd + ' GROUP BY dia ORDER BY dia'),
            bind("SELECT CASE WHEN ref='' OR ref IS NULL THEN 'direto' ELSE ref END r, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? AND ts<?" + PART + wd + ' GROUP BY r'),
            bind("SELECT CASE WHEN origem='' OR origem IS NULL THEN 'direto' ELSE origem END r, COUNT(*) n FROM cadastros WHERE tipo='espera' AND ts>=? AND ts<?" + wd + ' GROUP BY r'),
            bind("SELECT CASE WHEN ref='' OR ref IS NULL THEN 'direto' ELSE ref END r, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND caminho LIKE '/patrocinio%' AND ts>=? AND ts<?" + wd + ' GROUP BY r ORDER BY n DESC LIMIT 8'),
            env.DB.prepare('SELECT tipo, COUNT(*) n FROM cadastros GROUP BY tipo').all().then((r) => r.results || []),
            bind("SELECT rotulo, COUNT(*) n FROM eventos WHERE tipo='form' AND rotulo='lista_erro' AND ts>=? AND ts<?" + wd + ' GROUP BY rotulo'),
          ]);
          const mp = {};
          visOrig.forEach((x) => (mp[x.r] = { origem: x.r, visitantes: x.n, cadastros: 0 }));
          cadOrig.forEach((x) => { (mp[x.r] = mp[x.r] || { origem: x.r, visitantes: 0, cadastros: 0 }).cadastros = x.n; });
          const origens = Object.values(mp).sort((a, b) => b.cadastros - a.cadastros || b.visitantes - a.visitantes).slice(0, 12);
          return json(req, { d, disp: dispF, atual, anterior, porDia, origens, patOrig, totais: tot, sinais });
        }

        if (p === '/admin/api/ga' && req.method === 'GET') {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS ga (id INTEGER PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
          const r = await env.DB.prepare('SELECT json, criado FROM ga WHERE id=1').first();
          return json(req, { configurado: !!env.GA_SERVICE_ACCOUNT, dados: r ? JSON.parse(r.json) : null, criado: r ? r.criado : 0 });
        }
        if (p === '/admin/api/aovivo' && req.method === 'GET') {
          const agoraTs = Date.now();
          const r = await env.DB.prepare("SELECT ts, sid, tipo, rotulo, caminho, ref, disp, pais, cidade FROM eventos WHERE ts>=? ORDER BY ts ASC LIMIT 1500").bind(agoraTs - 30 * 60000).all();
          const m = {};
          for (const e of (r.results || [])) {
            const v = m[e.sid] || (m[e.sid] = { sid: e.sid, gid: '', ini: e.ts, fim: e.ts, pagina: '', disp: '', ref: '', cidade: '', pais: '', secoes: [], cliques: [] });
            v.fim = e.ts; v.disp = e.disp || v.disp; v.ref = v.ref || e.ref || ''; v.cidade = e.cidade || v.cidade; v.pais = e.pais || v.pais;
            if (e.caminho) v.pagina = e.caminho;
            if (e.tipo === 'secao' && e.rotulo && !v.secoes.includes(e.rotulo)) v.secoes.push(e.rotulo);
            if (e.tipo === 'clique' && e.rotulo && !v.cliques.includes(e.rotulo)) v.cliques.push(e.rotulo);
          }
          const lista = Object.values(m).sort((a, b) => b.fim - a.fim).slice(0, 60);
          if (lista.length) {
            await tabelasGrav(env);
            const ph = lista.map(() => '?').join(',');
            const gr = await env.DB.prepare('SELECT gid, sid, fim FROM gravacoes WHERE sid IN (' + ph + ') AND partes>0 ORDER BY fim DESC').bind(...lista.map((v) => v.sid)).all();
            for (const g of (gr.results || [])) { const v = lista.find((x) => x.sid === g.sid); if (v && !v.gid) v.gid = g.gid; }
          }
          const ativos = lista.filter((v) => agoraTs - v.fim <= 5 * 60000).length;
          return json(req, { agora: agoraTs, ativos, visitantes: lista });
        }
        if (p.indexOf('/admin/api/evento') === 0) {
          const re = await rotasEvento(req, env, p);
          if (re) return re;
        }
        if (p === '/admin/api/vendas' && req.method === 'GET') {
          let aviso = '';
          if (env.SYMPLA_KEY) {
            await tabelaSympla(env);
            const c = await env.DB.prepare('SELECT criado FROM sympla WHERE ev=?').bind(SYMPLA_EVENTOS[0].id).first();
            if (!c || Date.now() - c.criado > 600000) {
              const r = await buscaSympla(env, false);
              if (!r.ok) aviso = r.erro;
            }
          }
          return json(req, { configurado: !!env.SYMPLA_KEY, aviso, eventos: await lerSympla(env) });
        }
        if (p === '/admin/api/vendas/atualizar' && req.method === 'POST') {
          const r = await buscaSympla(env, true);
          return json(req, r, r.ok ? 200 : 502);
        }
        if (p === '/admin/api/ga/atualizar' && req.method === 'POST') {
          const r = await buscaGa(env);
          return json(req, r, r.ok ? 200 : 502);
        }
        if (p === '/admin/api/gravacoes' && req.method === 'GET') {
          await tabelasGrav(env);
          const r = await env.DB.prepare('SELECT gid, ts, disp, caminho, ref, pais, cidade, dur, rage, morto, scroll, larg, alt, partes FROM gravacoes WHERE partes>0 ORDER BY ts DESC LIMIT 100').all();
          return json(req, { itens: r.results || [] });
        }
        const mg = p.match(/^\/admin\/api\/gravacoes\/([a-z0-9]+)$/);
        if (mg && req.method === 'GET') {
          await tabelasGrav(env);
          const apos = Number(url.searchParams.get('apos'));
          const r = await env.DB.prepare('SELECT seq, dados FROM gravacoes_partes WHERE gid=? AND seq>? ORDER BY seq').bind(mg[1], Number.isFinite(apos) && url.searchParams.has('apos') ? apos : -1).all();
          const eventos = [];
          let ultimo = url.searchParams.has('apos') ? apos : -1;
          for (const x of r.results || []) {
            if (x.seq > ultimo) ultimo = x.seq;
            try { for (const e of JSON.parse(await descomprime(deB64(x.dados)))) eventos.push(e); } catch (e) {}
          }
          eventos.sort((a, b) => a.timestamp - b.timestamp);
          const g0 = await env.DB.prepare('SELECT fim FROM gravacoes WHERE gid=?').bind(mg[1]).first();
          return json(req, { eventos, ultimo, fim: g0 ? g0.fim : 0, agora: Date.now() });
        }
        if (mg && req.method === 'POST') {
          await tabelasGrav(env);
          await env.DB.batch([env.DB.prepare('DELETE FROM gravacoes_partes WHERE gid=?').bind(mg[1]), env.DB.prepare('DELETE FROM gravacoes WHERE gid=?').bind(mg[1])]);
          return json(req, { ok: true });
        }

        if (p === '/admin/api/stats' && req.method === 'GET') {
          const dias = [1, 7, 30, 90].includes(Number(url.searchParams.get('d'))) ? Number(url.searchParams.get('d')) : 7;
          const desde = Date.now() - dias * DIA;
          const q = (sql, ...a) => env.DB.prepare(sql).bind(desde, ...a).all().then((r) => r.results || []);
          const [tot, porDia, secoes, cliques, origens, disp, cidades, tempo, paginas] = await Promise.all([
            q("SELECT COUNT(*) pv, COUNT(DISTINCT sid) visitantes FROM eventos WHERE tipo='pv' AND ts>=?"),
            q("SELECT strftime('%Y-%m-%d', ts/1000, 'unixepoch', '-3 hours') dia, COUNT(*) pv, COUNT(DISTINCT sid) visitantes FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY dia ORDER BY dia"),
            q("SELECT rotulo, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='secao' AND ts>=? GROUP BY rotulo ORDER BY n DESC LIMIT 20"),
            q("SELECT rotulo, COUNT(*) n FROM eventos WHERE tipo='clique' AND ts>=? GROUP BY rotulo ORDER BY n DESC LIMIT 20"),
            q("SELECT CASE WHEN ref='' OR ref IS NULL THEN 'direto' ELSE ref END r, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY r ORDER BY n DESC LIMIT 12"),
            q("SELECT disp, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY disp ORDER BY n DESC"),
            q("SELECT TRIM(COALESCE(cidade,'') || ' ' || COALESCE(pais,'')) lugar, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY lugar ORDER BY n DESC LIMIT 12"),
            q("SELECT AVG(dur) media FROM eventos WHERE tipo='tempo' AND dur>3000 AND ts>=?"),
            q("SELECT caminho, COUNT(*) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY caminho ORDER BY n DESC LIMIT 8"),
          ]);
          const agora = await env.DB.prepare("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE ts>=?").bind(Date.now() - 5 * 60000).first();
          return json(req, { dias, total: tot[0] || {}, porDia, secoes, cliques, origens, disp, cidades, tempoMedioMs: (tempo[0] && tempo[0].media) || 0, paginas, agora: (agora && agora.n) || 0 });
        }
        return json(req, { erro: 'Não encontrado.' }, 404);
      }

      return new Response('Soul Experience', { status: 200 });
    } catch (e) {
      return json(req, { erro: 'Erro interno.' }, 500);
    }
  },
};

/* ---------- painel de admin (pagina unica) ---------- */
const PAINEL = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Admin · Soul Experience</title><link rel="icon" type="image/png" href="https://soulexperience.vivasso.com.br/assets/favicon.png?v=8"><link rel="apple-touch-icon" href="https://soulexperience.vivasso.com.br/assets/favicon.png?v=8">
<style>
*{box-sizing:border-box}body{margin:0;background:#FBF3EC;color:#2A0C14;font:15px/1.5 system-ui,Segoe UI,Arial,sans-serif}
header{background:#3D0816;color:#fff;padding:14px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header h1{font-size:17px;margin:0;flex:1}
header button,.btn{border:0;border-radius:999px;padding:9px 16px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;background:#7A1A38;color:#fff}
.btn.sec{background:#F1E1DC;color:#2A0C14}.btn.ruim{background:#a1262b}
main{max-width:1080px;margin:0 auto;padding:20px}
.tabs{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap}
.tabs button{border:1px solid #d9c4bd;background:#fff;border-radius:999px;padding:9px 16px;font:inherit;font-size:14px;cursor:pointer}
.tabs button.on{background:#7A1A38;color:#fff;border-color:#7A1A38}
.card{background:#fff;border:1px solid #ecdcd5;border-radius:16px;padding:16px 18px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px}
.kpi b{display:block;font-size:28px;color:#7A1A38}.kpi span{font-size:13px;color:#7A5A60}
h2{font-size:16px;margin:0 0 10px}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 4px;border-bottom:1px solid #f1e6e0;text-align:left}
.bar{height:8px;background:#C23A5E;border-radius:4px;min-width:2px}
.col2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.com{border-left:4px solid #C23A5E}.com small{color:#7A5A60}.com textarea,.com input{width:100%;font:inherit;padding:8px;border:1px solid #d9c4bd;border-radius:8px;margin:4px 0}
.acoes{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
#t-usu,#t-eu{font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#323130;max-width:760px}#t-usu table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}#t-usu th,#t-usu td{padding:8px 10px;border-bottom:1px solid #e1dfdd;text-align:left;vertical-align:middle}#t-usu input,#t-usu select,#t-eu input{padding:8px 10px;border:1px solid #8a8886;border-radius:2px;font:inherit;font-size:14px}#t-eu input{display:block;margin:8px 0;width:100%;max-width:320px}.ub{border:1px solid #8a8886;background:#fff;border-radius:2px;padding:5px 10px;font:inherit;font-size:13px;cursor:pointer;margin:2px}.ub.pri{background:#0078d4;border-color:#0078d4;color:#fff}.ub.pe{color:#a1262b;border-color:#a1262b}.umsg{padding:10px 12px;border-radius:4px;margin:10px 0;background:#e6f2fb;border:1px solid #b3d6f2}.umsg b{font-family:Consolas,monospace;font-size:16px}#login{max-width:340px;margin:12vh auto;text-align:center}#login input{width:100%;padding:12px;border:1px solid #d9c4bd;border-radius:10px;font:inherit;margin:10px 0}
#erro{color:#a1262b;min-height:20px;font-size:14px}.vazio{color:#7A5A60;padding:10px 0}
select{font:inherit;padding:8px;border-radius:8px;border:1px solid #d9c4bd}
#t-cla{font-family:"Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;color:#323130;background:#faf9f8;margin:-4px -8px;padding:18px 16px 24px;border-radius:6px}
#t-cla .cl-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}
#t-cla .cl-top h1{font-size:20px;font-weight:600;margin:0;flex:1;color:#201f1e}
#t-cla .cl-btn{border:1px solid #8a8886;background:#fff;color:#323130;border-radius:2px;padding:6px 14px;font:inherit;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}
#t-cla .cl-btn.pri{background:#0078d4;border-color:#0078d4;color:#fff;font-weight:600}
#t-cla .cl-btn:hover{filter:brightness(.95)}
#t-cla .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}
#t-cla h3{font-size:14px;font-weight:600;margin:20px 0 10px;color:#201f1e}
#t-cla .cl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
#t-cla .cl-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:12px}
#t-cla .cl-card{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
#t-cla .cl-card .l{font-size:13px;color:#605e5c;margin-bottom:6px}
#t-cla .cl-card .v{font-size:30px;font-weight:600;color:#201f1e;line-height:1.1}
#t-cla .cl-card .s{font-size:12px;color:#605e5c;margin-top:4px}
#t-cla .cl-ins .v{color:#0078d4}
#t-cla .cl-trilho{height:6px;background:#edebe9;border-radius:3px;margin-top:10px;overflow:hidden}
#t-cla .cl-trilho i{display:block;height:100%;background:#0078d4}
#t-cla .cl-card h4{font-size:14px;font-weight:600;margin:0 0 10px;color:#201f1e}
#t-cla .cl-row{display:grid;grid-template-columns:minmax(0,1fr) 38% 38px;gap:10px;align-items:center;padding:5px 0;font-size:13.5px;border-top:1px solid #f3f2f1}
#t-cla .cl-row:first-of-type{border-top:0}
#t-cla .cl-row span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#t-cla .cl-row .b{height:8px;background:#edebe9;border-radius:2px;overflow:hidden}
#t-cla .cl-row .b i{display:block;height:100%;background:#0078d4}
#t-cla .cl-row b{text-align:right;font-weight:600}
#t-bal{font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#323130}#t-bal .cl-top{display:flex;gap:10px;align-items:center;margin-bottom:6px}#t-bal h1{font-size:20px;font-weight:600;margin:0;flex:1;color:#201f1e}#t-bal .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}#t-bal h3{font-size:14px;margin:20px 0 10px}#t-bal th{text-align:left;font-size:12px;color:#605e5c}
#t-bal .cl-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}
#t-bal .cl-top h1{font-size:20px;font-weight:600;margin:0;flex:1;color:#201f1e}
#t-bal .cl-btn{border:1px solid #8a8886;background:#fff;color:#323130;border-radius:2px;padding:6px 14px;font:inherit;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}
#t-bal .cl-btn.pri{background:#0078d4;border-color:#0078d4;color:#fff;font-weight:600}
#t-bal .cl-btn:hover{filter:brightness(.95)}
#t-bal .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}
#t-bal .cl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
#t-bal .cl-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:12px}
#t-bal .cl-card{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
#t-bal .cl-card .l{font-size:13px;color:#605e5c;margin-bottom:6px}
#t-bal .cl-card .v{font-size:30px;font-weight:600;color:#201f1e;line-height:1.1}
#t-bal .cl-card .s{font-size:12px;color:#605e5c;margin-top:4px}
#t-bal .cl-ins .v{color:#0078d4}
#t-bal .cl-trilho{height:6px;background:#edebe9;border-radius:3px;margin-top:10px;overflow:hidden}
#t-bal .cl-trilho i{display:block;height:100%;background:#0078d4}
#t-bal .cl-card h4{font-size:14px;font-weight:600;margin:0 0 10px;color:#201f1e}
#t-bal .cl-row{display:grid;grid-template-columns:minmax(0,1fr) 38% 38px;gap:10px;align-items:center;padding:5px 0;font-size:13.5px;border-top:1px solid #f3f2f1}
#t-bal .cl-row:first-of-type{border-top:0}
#t-bal .cl-row span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#t-bal .cl-row .b{height:8px;background:#edebe9;border-radius:2px;overflow:hidden}
#t-bal .cl-row .b i{display:block;height:100%;background:#0078d4}
#t-bal .cl-row b{text-align:right;font-weight:600}
#t-bal .cl-vazio{padding:14px;background:#fff;border:1px solid #e1dfdd;border-radius:4px;color:#605e5c}
#t-pai,#t-cad,#t-utm{font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#323130}#t-pai .cl-top h1,#t-cad .cl-top h1,#t-utm .cl-top h1{font-size:20px;font-weight:600;margin:0 0 6px;color:#201f1e}#t-pai .cl-sub,#t-cad .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 14px}#t-pai h3{font-size:14px;margin:22px 0 10px}#t-pai th,#t-cad th{text-align:left;font-size:12px;color:#605e5c}#t-pai td{padding:6px 4px;border-top:1px solid #f3f2f1}
.pfil{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px}.pfil select,.pfil input{font:inherit;padding:8px;border:1px solid #d9c4bd;border-radius:8px}.pfil label{font-size:12.5px;color:#605e5c}
.var{display:block;font-size:12px;margin-top:4px;color:#605e5c}.var.up{color:#107c10}.var.down{color:#a4262c}
#t-pai .cl-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}
#t-pai .cl-top h1{font-size:20px;font-weight:600;margin:0;flex:1;color:#201f1e}
#t-pai .cl-btn{border:1px solid #8a8886;background:#fff;color:#323130;border-radius:2px;padding:6px 14px;font:inherit;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}
#t-pai .cl-btn.pri{background:#0078d4;border-color:#0078d4;color:#fff;font-weight:600}
#t-pai .cl-btn:hover{filter:brightness(.95)}
#t-pai .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}
#t-pai .cl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
#t-pai .cl-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:12px}
#t-pai .cl-card{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
#t-pai .cl-card .l{font-size:13px;color:#605e5c;margin-bottom:6px}
#t-pai .cl-card .v{font-size:30px;font-weight:600;color:#201f1e;line-height:1.1}
#t-pai .cl-card .s{font-size:12px;color:#605e5c;margin-top:4px}
#t-pai .cl-ins .v{color:#0078d4}
#t-pai .cl-trilho{height:6px;background:#edebe9;border-radius:3px;margin-top:10px;overflow:hidden}
#t-pai .cl-trilho i{display:block;height:100%;background:#0078d4}
#t-pai .cl-card h4{font-size:14px;font-weight:600;margin:0 0 10px;color:#201f1e}
#t-pai .cl-row{display:grid;grid-template-columns:minmax(0,1fr) 38% 38px;gap:10px;align-items:center;padding:5px 0;font-size:13.5px;border-top:1px solid #f3f2f1}
#t-pai .cl-row:first-of-type{border-top:0}
#t-pai .cl-row span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#t-pai .cl-row .b{height:8px;background:#edebe9;border-radius:2px;overflow:hidden}
#t-pai .cl-row .b i{display:block;height:100%;background:#0078d4}
#t-pai .cl-row b{text-align:right;font-weight:600}
#t-pai .cl-vazio{padding:14px;background:#fff;border:1px solid #e1dfdd;border-radius:4px;color:#605e5c}
#t-cad .cl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}#t-cad .cl-card,#t-utm .cl-card{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:14px 16px}#t-cad .cl-card .v{font-size:30px;font-weight:600}#t-cad .cl-btn,#t-pai .cl-btn{border:1px solid #8a8886;background:#fff;color:#323130;border-radius:2px;padding:6px 14px;font:inherit;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}#t-cad .cl-btn.pri{background:#0078d4;border-color:#0078d4;color:#fff}
#t-dic,#t-gra{font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#323130}
#t-dic .cl-top,#t-gra .cl-top{display:flex;margin-bottom:6px}#t-dic h1,#t-gra h1{font-size:20px;font-weight:600;margin:0;color:#201f1e}
#t-dic .cl-sub,#t-gra .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}
.dica{background:#fff;border:1px solid #e1dfdd;border-left:5px solid #8a8886;border-radius:4px;padding:12px 16px;margin-bottom:12px}.dica.alto{border-left-color:#d13438}.dica.medio{border-left-color:#f7630c}.dica.baixo{border-left-color:#0078d4}.dica h4{margin:4px 0 6px;font-size:15px}.dica p{margin:4px 0;font-size:13.5px}.dica .d{color:#605e5c}.dica .tag{font-size:11px;font-weight:700;text-transform:uppercase;color:#605e5c}
.gr-t th{font-size:12px;color:#605e5c;padding:8px}.gr-t td{padding:8px;font-size:13px;vertical-align:middle}.gr-t .btn{padding:6px 12px}
.selo{display:inline-block;font-size:11px;border-radius:10px;padding:2px 8px;margin:0 4px 2px 0;background:#edebe9}.selo.r{background:#fde7e9;color:#a4262c}.selo.m{background:#fff4ce;color:#835b00}
.gr-box{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:12px;margin-bottom:14px;overflow:auto}.gr-top{display:flex;gap:8px;align-items:center;margin-bottom:10px}.gr-top b{flex:1;font-size:14px}#grPl{display:flex;justify-content:center}
#t-cla .cl-vazio{padding:14px;background:#fff;border:1px solid #e1dfdd;border-radius:4px;color:#605e5c}

/* ===== visual novo do admin ===== */
body{background:radial-gradient(1200px 500px at 90% -10%,#F6DCE3 0%,transparent 60%),#FBF3EC;font-family:'Segoe UI',system-ui,-apple-system,Roboto,Arial,sans-serif}
header{background:linear-gradient(120deg,#2E0610 0%,#5C0B20 55%,#7A1A38 100%);padding:18px 26px;gap:16px;box-shadow:0 10px 30px -14px rgba(42,12,20,.55)}
.hd-id{display:flex;align-items:center;gap:14px;flex:1;min-width:0}
.hd-foto{width:58px;height:58px;border-radius:50%;object-fit:cover;border:3px solid rgba(255,255,255,.9);box-shadow:0 6px 18px -6px rgba(0,0,0,.5);background:#7A1A38;flex:none}
.hd-ini{width:58px;height:58px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:22px;color:#fff;background:linear-gradient(135deg,#C23A5E,#7A1A38);border:3px solid rgba(255,255,255,.9);flex:none}
.hd-id h1{font-size:21px;margin:0;font-weight:700;letter-spacing:-.01em;flex:none}
.hd-id small{display:block;font-size:12.5px;color:#F4C9D3;margin-top:2px}
#agora{font-size:12.5px;background:rgba(255,255,255,.12);padding:6px 12px;border-radius:999px}
#agora:empty{display:none}
header button{background:rgba(255,255,255,.16);backdrop-filter:blur(4px)}
header button:hover{background:rgba(255,255,255,.28)}
main{max-width:1180px;padding:22px 22px 40px}
.tabs{position:sticky;top:0;z-index:20;background:rgba(251,243,236,.92);backdrop-filter:blur(8px);padding:10px 0;margin:0 0 18px;gap:6px}
.tabs button{border:0;background:#fff;color:#5a3a42;box-shadow:0 1px 3px rgba(42,12,20,.1);border-radius:12px;padding:10px 16px;font-weight:600;transition:all .15s}
.tabs button:hover{background:#F6E4E8;color:#7A1A38}
.tabs button.on{background:linear-gradient(135deg,#7A1A38,#A3264A);color:#fff;box-shadow:0 8px 18px -8px rgba(122,26,56,.7)}
#app section .cl-card,#app section .card,.card{border-radius:18px;border:1px solid #f0dfd8;box-shadow:0 8px 24px -16px rgba(42,12,20,.35);background:#fff}
#app section .cl-card .v{color:#7A1A38}
#app section .cl-ins .v{color:#7A1A38}
#app section .cl-card .l{text-transform:uppercase;letter-spacing:.05em;font-size:11.5px;font-weight:700}
#app section .cl-trilho{background:#f3e4e4;border-radius:6px;height:8px}
#app section .cl-trilho i,#app section .cl-row .b i{background:linear-gradient(90deg,#C23A5E,#7A1A38)}
#app section .cl-row .b{border-radius:6px;background:#f3e4e4}
#app section .cl-btn{border-radius:10px;border:1px solid #d9c4bd}
#app section .cl-btn.pri{background:linear-gradient(135deg,#7A1A38,#A3264A);border-color:#7A1A38}
#app section h1{color:#2A0C14;letter-spacing:-.01em}
#app section .gr-box,#app section .dica,#app section .cl-vazio{border-radius:16px;border-color:#f0dfd8}
#app section table th{color:#7A5A60;text-transform:uppercase;font-size:11px;letter-spacing:.05em}
.vn-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:6px}
.vn-top h1{font-size:22px;margin:0;flex:1;min-width:200px;font-weight:700}
.vn-sub{font-size:12.5px;color:#7A5A60;margin:0 0 16px}
.vn-eds{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 16px}
.vn-eds button{border:1px solid #e3cfc8;background:#fff;border-radius:999px;padding:7px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;color:#5a3a42}
.vn-eds button.on{background:#2A0C14;color:#fff;border-color:#2A0C14}
.vn-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:16px}
.vn-k{background:#fff;border:1px solid #f0dfd8;border-radius:18px;padding:16px 18px;box-shadow:0 8px 24px -16px rgba(42,12,20,.35);position:relative;overflow:hidden}
.vn-k:before{content:'';position:absolute;left:0;top:0;bottom:0;width:5px;background:linear-gradient(#C23A5E,#7A1A38)}
.vn-k span{display:block;font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#7A5A60}
.vn-k b{display:block;font-size:30px;line-height:1.15;color:#2A0C14;margin-top:4px}
.vn-k small{display:block;font-size:12px;color:#7A5A60;margin-top:3px}
.vn-box{background:#fff;border:1px solid #f0dfd8;border-radius:18px;padding:16px 18px;margin-bottom:16px;box-shadow:0 8px 24px -16px rgba(42,12,20,.35);overflow:auto}
.vn-box h2{font-size:15px;margin:0 0 12px}
.vn-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px;margin-bottom:16px}
.vn-2 .vn-box{margin:0}
.vn-chart{display:flex;align-items:flex-end;gap:4px;height:150px;padding-top:10px}
.vn-col{flex:1;min-width:8px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;position:relative}
.vn-col i{display:block;width:100%;background:linear-gradient(#C23A5E,#7A1A38);border-radius:5px 5px 2px 2px;min-height:3px}
.vn-col em{font-style:normal;font-size:10px;color:#7A5A60;margin-top:4px;white-space:nowrap}
.vn-col u{text-decoration:none;font-size:11px;font-weight:700;color:#2A0C14;margin-bottom:2px}
.vn-t{width:100%;border-collapse:collapse;font-size:13.5px}
.vn-t td,.vn-t th{padding:8px 6px;border-bottom:1px solid #f5ebe6;text-align:left;vertical-align:middle}
.vn-t td.r,.vn-t th.r{text-align:right}
.vn-pill{display:inline-block;font-size:11px;font-weight:700;border-radius:999px;padding:2px 9px;background:#F6E4E8;color:#7A1A38}
.vn-pill.g{background:#e3f3e6;color:#1d6b2e}.vn-pill.c{background:#fff1cf;color:#8a5a00}
.vn-busca{font:inherit;padding:9px 12px;border:1px solid #e3cfc8;border-radius:10px;min-width:220px}
.vn-aviso{background:#FFF4D6;border:1px solid #f0d58a;color:#6b4b00;border-radius:14px;padding:12px 16px;margin-bottom:14px;font-size:13.5px}
.vn-setup{background:#fff;border:1px dashed #C23A5E;border-radius:18px;padding:20px 22px;max-width:760px}
.vn-setup code{display:block;background:#2A0C14;color:#fff;border-radius:10px;padding:12px 14px;margin:10px 0;font-size:13px;overflow:auto;white-space:pre}
@media (max-width:640px){header{padding:14px 16px}.hd-foto,.hd-ini{width:46px;height:46px}.hd-id h1{font-size:18px}main{padding:16px 12px 30px}.vn-k b{font-size:26px}}

.av-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:6px}
.av-top h1{font-size:22px;margin:0;font-weight:700}
.av-dot{display:inline-block;width:11px;height:11px;border-radius:50%;background:#1faa4b;box-shadow:0 0 0 0 rgba(31,170,75,.6);animation:avp 1.6s infinite;margin-right:8px;vertical-align:middle}
.av-dot.off{background:#b9a9ad;animation:none}
@keyframes avp{0%{box-shadow:0 0 0 0 rgba(31,170,75,.55)}70%{box-shadow:0 0 0 12px rgba(31,170,75,0)}100%{box-shadow:0 0 0 0 rgba(31,170,75,0)}}
.av-n{font-size:44px;font-weight:800;color:#7A1A38;line-height:1}
.av-box{background:#fff;border:1px solid #f0dfd8;border-radius:18px;padding:16px 18px;margin-bottom:16px;box-shadow:0 8px 24px -16px rgba(42,12,20,.35)}
.av-head{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.av-head p{margin:0;font-size:13px;color:#7A5A60;flex:1;min-width:220px}
.av-lista{margin-top:14px;display:grid;gap:8px}
.av-v{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;padding:10px 12px;border-radius:12px;background:#FBF3EC}
.av-v.sai{opacity:.55}
.av-v b{font-size:14px}.av-v small{display:block;color:#7A5A60;font-size:12px;margin-top:2px}
.av-t{font-size:12px;color:#7A5A60;text-align:right;white-space:nowrap}
#agora{cursor:pointer}

</style></head><body>
<div id="login" class="card" hidden><h2>Admin · Soul Experience</h2><input id="email" type="email" placeholder="E-mail" autocomplete="username"><input id="senha" type="password" placeholder="Senha" autocomplete="current-password"><div id="erro"></div><button class="btn" id="entrar">Entrar</button></div>
<div id="app" hidden>
<header><div class="hd-id"><span id="hdAvatar"><span class="hd-ini">S</span></span><div><h1 id="hdOla">Admin</h1><small>Painel de gestão · Soul Experience</small></div></div><span id="agora"></span><button id="sair">Sair</button></header>
<main>
<div class="tabs" id="mtabs"><button data-t="pai" class="on">Painel</button><button data-t="ven">Vendas</button><button data-t="cad">Cadastros <span id="nPend"></span></button><button data-t="utm">Links (UTM)</button><button data-t="acc">Acessos</button><button data-t="dic">Dicas</button><button data-t="gra">Gravações</button><button data-t="usu" id="abaUsu" hidden>Usuários</button><button data-t="eu">Minha conta</button></div>
<section id="t-pai"></section><section id="t-ven" hidden></section><section id="t-cad" hidden></section><section id="t-utm" hidden></section><section id="t-vivo" hidden></section><section id="t-acc" hidden></section><section id="t-cla" hidden></section><section id="t-dic" hidden></section><section id="t-gra" hidden></section><section id="t-bal" hidden></section><section id="t-usu" hidden></section><section id="t-eu" hidden></section>
</main></div>
<script>
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(u,o){const r=await fetch(u,Object.assign({credentials:'same-origin'},o||{}));if(r.status===401){mostraLogin();throw new Error('401');}return r.json();}
function mostraLogin(){$('#app').hidden=true;$('#login').hidden=false;}
$('#entrar').onclick=async()=>{const r=await fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:$('#email').value,senha:$('#senha').value})});const j=await r.json();if(j.ok){location.reload();}else $('#erro').textContent=j.erro||'Erro';};
$('#senha').onkeydown=e=>{if(e.key==='Enter')$('#entrar').click();};$('#email').onkeydown=e=>{if(e.key==='Enter')$('#senha').focus();};
$('#agora').onclick=()=>document.querySelector('#mtabs button[data-t="acc"]').click();
$('#sair').onclick=async()=>{await fetch('/admin/sair',{method:'POST'});location.reload();};

let EU=null;
const AREAS_OPC=[['pai','Painel'],['ven','Vendas'],['acc','Acessos'],['gra','Gravações'],['utm','Links (UTM)']];
const PAPEL_NOME={admin:'Administrador (tudo)',gestor:'Gestor (vê e edita, sem usuários)',leitor:'Leitor (só vê números)'};
function fotoDe(u){return (u&&u.foto)||(u&&u.papel==='admin'?'https://soulexperience.vivasso.com.br/assets/admin/joao.webp?v=1':'');}
function pintaCabecalho(){
  const nome=(EU.nome||'').trim().split(' ')[0]||'';const h=new Date().getHours();const sd=h<12?'Bom dia':h<18?'Boa tarde':'Boa noite';$('#hdOla').textContent=sd+(nome?', '+nome:'');
  const ini=(nome||EU.email||'S').charAt(0).toUpperCase();const f=fotoDe(EU);
  if(f){$('#hdAvatar').innerHTML='<img class="hd-foto" alt="" src="'+esc(f)+'">';$('#hdAvatar img').onerror=()=>{$('#hdAvatar').innerHTML='<span class="hd-ini">'+esc(ini)+'</span>';};}
  else $('#hdAvatar').innerHTML='<span class="hd-ini">'+esc(ini)+'</span>';
}
function reduzFoto(file){
  return new Promise((ok,no)=>{
    const img=new Image();const url=URL.createObjectURL(file);
    img.onload=()=>{const L=240;const c=document.createElement('canvas');c.width=L;c.height=L;const x=c.getContext('2d');const m=Math.min(img.width,img.height);x.drawImage(img,(img.width-m)/2,(img.height-m)/2,m,m,0,0,L,L);URL.revokeObjectURL(url);let d=c.toDataURL('image/webp',0.82);if(d.indexOf('data:image/webp')!==0)d=c.toDataURL('image/jpeg',0.82);ok(d);};
    img.onerror=()=>{URL.revokeObjectURL(url);no(new Error('img'));};
    img.src=url;
  });
}
async function minhaConta(){
  const el=$('#t-eu');
  let fotoNova=null;
  const f0=fotoDe(EU);
  el.innerHTML='<h2 style="font-size:20px;font-weight:600;margin:0 0 6px">Minha conta</h2><p style="color:#605e5c;font-size:13px;margin:0 0 14px">'+esc(PAPEL_NOME[EU.papel]||EU.papel)+'</p>'+(EU.deve_trocar?'<div class="umsg">Por segurança, defina agora uma senha só sua.</div>':'')+
  '<h3 style="font-size:15px;margin:16px 0 8px">Meus dados</h3><div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><span id="pfFoto">'+(f0?'<img class="hd-foto" style="border-color:#e3cfc8" src="'+esc(f0)+'" alt="">':'<span class="hd-ini">'+esc((EU.nome||EU.email||'S').charAt(0).toUpperCase())+'</span>')+'</span><div><input type="file" id="pfArq" accept="image/*" hidden><button class="ub" id="pfTroca" type="button">Trocar foto</button> <button class="ub" id="pfTira" type="button">Remover foto</button><div style="font-size:12px;color:#605e5c;margin-top:4px">Uma foto quadrada funciona melhor.</div></div></div>'+
  '<input id="pfNome" placeholder="Nome" value="'+esc(EU.nome||'')+'" autocomplete="name"><input id="pfEmail" type="email" placeholder="E-mail" value="'+esc(EU.email||'')+'" autocomplete="username"><input id="pfSenha" type="password" placeholder="Senha atual (só preencha se for trocar o e-mail)" autocomplete="current-password"><button class="ub pri" id="pfGo">Salvar meus dados</button><div id="pfMsg" class="umsg" hidden></div>'+
  '<h3 style="font-size:15px;margin:22px 0 4px">Trocar senha</h3><input id="sAt" type="password" placeholder="Senha atual" autocomplete="current-password"><input id="sNv" type="password" placeholder="Nova senha (mínimo 10 caracteres)" autocomplete="new-password"><button class="ub pri" id="sGo">Salvar nova senha</button><div id="sMsg" class="umsg" hidden></div>';
  $('#pfTroca').onclick=()=>$('#pfArq').click();
  $('#pfTira').onclick=()=>{fotoNova='';$('#pfFoto').innerHTML='<span class="hd-ini">'+esc((EU.nome||EU.email||'S').charAt(0).toUpperCase())+'</span>';};
  $('#pfArq').onchange=async()=>{const fl=$('#pfArq').files[0];if(!fl)return;try{fotoNova=await reduzFoto(fl);$('#pfFoto').innerHTML='<img class="hd-foto" style="border-color:#e3cfc8" src="'+fotoNova+'" alt="">';}catch(e){alert('Não consegui ler essa imagem.');}};
  $('#pfGo').onclick=async()=>{const m=$('#pfMsg');m.hidden=false;m.style.background='';m.textContent='Salvando...';try{const body={nome:$('#pfNome').value,email:$('#pfEmail').value,senha:$('#pfSenha').value};if(fotoNova!==null)body.foto=fotoNova;const j=await api('/admin/api/perfil',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(j.ok){EU.nome=j.nome;EU.email=j.email;EU.foto=j.foto;fotoNova=null;$('#pfSenha').value='';pintaCabecalho();m.textContent='Dados salvos.';}else m.textContent=j.erro||'Erro';}catch(e){m.textContent='Erro ao salvar.';}};
  $('#sGo').onclick=async()=>{const m=$('#sMsg');m.hidden=false;try{const j=await api('/admin/api/senha',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({atual:$('#sAt').value,nova:$('#sNv').value})});m.textContent=j.ok?'Senha alterada com sucesso.':(j.erro||'Erro');if(j.ok){EU.deve_trocar=false;$('#sAt').value='';$('#sNv').value='';}}catch(e){m.textContent='Erro';}};
}
async function usuarios(){
  const el=$('#t-usu');
  const j=await api('/admin/api/usuarios');
  const f=t=>t?new Date(t).toLocaleDateString('pt-BR'):'-';
  let h='<h2 style="font-size:20px;font-weight:600;margin:0 0 6px">Usuários do admin</h2><p style="color:#605e5c;font-size:13px;margin:0 0 14px">Cada pessoa entra com o próprio e-mail e senha. Ao criar o acesso, a pessoa recebe um convite por e-mail com um botão para criar a própria senha. Se o e-mail não puder ser enviado, o painel mostra uma senha temporária para você repassar.</p>';
  h+='<div style="background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:12px;margin-bottom:14px"><b>Adicionar pessoa</b><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><input id="nuNome" placeholder="Nome"><input id="nuEmail" type="email" placeholder="E-mail"><select id="nuPapel"><option value="leitor">Leitor</option><option value="gestor">Gestor</option><option value="admin">Administrador</option></select><button class="ub pri" id="nuGo">Criar acesso</button></div><div id="nuAreas" style="margin-top:10px"><b style="font-size:13px">O que a pessoa pode ver:</b><div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:6px">'+AREAS_OPC.map(a=>'<label style="font-size:14px;cursor:pointer"><input type="checkbox" class="nuA" value="'+a[0]+'"'+(a[0]==='utm'?'':' checked')+'> '+a[1]+'</label>').join('')+'</div></div><div style="font-size:12px;color:#605e5c;margin-top:8px">Leitor: só olha, sem mudar nada. Gestor: olha e pode alterar o que enxerga. Administrador: tudo, inclusive criar acessos (as áreas marcadas não valem para ele). Cadastros, links e dicas ficam só com o administrador.</div><div style="margin-top:12px;padding-top:10px;border-top:1px dashed #e1dfdd"><b style="font-size:13px">Ver como o convite chega</b><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><input id="teEmail" type="email" placeholder="Seu e-mail" style="min-width:240px"><button class="ub" id="teGo" type="button">Enviar e-mail de teste</button><span id="teMsg" style="font-size:13px;align-self:center"></span></div></div><div id="nuMsg"></div></div>';
  h+='<table><tr><th>Pessoa</th><th>Acesso</th><th>Áreas</th><th>Último login</th><th></th></tr>';
  (j.itens||[]).forEach(u=>{
    const eu=u.id===j.eu;
    h+='<tr><td><b>'+esc(u.nome||'')+'</b><br><span style="color:#605e5c;font-size:12.5px">'+esc(u.email)+(u.ativo?'':' · desativado')+(u.deve_trocar?' · aguardando 1º acesso':'')+'</span></td><td>'+(eu?esc(PAPEL_NOME[u.papel]):'<select data-pp="'+u.id+'"><option value="leitor"'+(u.papel==='leitor'?' selected':'')+'>Leitor</option><option value="gestor"'+(u.papel==='gestor'?' selected':'')+'>Gestor</option><option value="admin"'+(u.papel==='admin'?' selected':'')+'>Administrador</option></select>')+'</td><td>'+(u.papel==='admin'?'<span style="color:#605e5c;font-size:12.5px">tudo</span>':(u.abas?'<span class="ar-edit" data-id="'+u.id+'" data-abas="'+esc(u.abas)+'" style="cursor:pointer;font-size:12.5px">'+u.abas.split(',').map(x=>(AREAS_OPC.find(a=>a[0]===x)||[0,x])[1]).join(', ')+' ✎</span>':'<span class="ar-edit" data-id="'+u.id+'" data-abas="" style="cursor:pointer;font-size:12.5px;color:#a1262b">sem área definida ✎</span>'))+'</td><td>'+f(u.ultimo)+'</td><td>'+(eu?'<i style="color:#605e5c">você</i>':(u.deve_trocar?'<button class="ub" data-ac="convite" data-id="'+u.id+'">Reenviar convite</button>':'')+'<button class="ub" data-ac="resetar" data-id="'+u.id+'">Nova senha</button><button class="ub" data-ac="'+(u.ativo?'desativar':'ativar')+'" data-id="'+u.id+'">'+(u.ativo?'Desativar':'Reativar')+'</button><button class="ub pe" data-ac="apagar" data-id="'+u.id+'">Apagar</button>')+'</td></tr>';
  });
  h+='</table>';
  el.innerHTML=h;
  const post=(id,b)=>api('/admin/api/usuarios/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
  $('#nuGo').onclick=async()=>{const r=await api('/admin/api/usuarios',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nome:$('#nuNome').value,email:$('#nuEmail').value,papel:$('#nuPapel').value,abas:[...document.querySelectorAll('.nuA:checked')].map(x=>x.value)})});if(r.ok){await usuarios();$('#nuMsg').innerHTML=r.convite==='enviado'?'<div class="umsg">Convite enviado para <b>'+esc(r.email)+'</b>. A pessoa recebe um e-mail com o botão para criar a senha (vale 7 dias).</div>':'<div class="umsg">Acesso criado'+(r.erro_envio?', mas o e-mail não saiu ('+esc(r.erro_envio)+')':'')+'. Senha temporária (aparece só agora): <b>'+esc(r.senha_temporaria)+'</b></div>';}else $('#nuMsg').innerHTML='<div class="umsg" style="background:#fde7e9;border-color:#f1b8bd">'+esc(r.erro||'Erro')+'</div>';};
  $('#teGo').onclick=async()=>{const m=$('#teMsg');m.style.color='#605e5c';m.textContent='Enviando...';try{const r=await api('/admin/api/usuarios/teste',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({para:$('#teEmail').value})});if(r.ok){m.style.color='#107c10';m.textContent='Enviado! Confira a caixa de entrada e o spam.';}else{m.style.color='#a1262b';m.textContent=r.erro||'Não foi possível enviar.';}}catch(e){m.style.color='#a1262b';m.textContent='Erro ao enviar.';}};
  const pa=()=>{$('#nuAreas').style.opacity=$('#nuPapel').value==='admin'?'.4':'1';};$('#nuPapel').onchange=pa;pa();
  el.querySelectorAll('.ar-edit').forEach(sp=>sp.onclick=()=>{const td=sp.parentElement;const atual=(sp.dataset.abas||'').split(',');const id=sp.dataset.id;td.innerHTML='<div style="display:grid;gap:4px">'+AREAS_OPC.map(a=>'<label style="font-size:13.5px;cursor:pointer"><input type="checkbox" class="arC" value="'+a[0]+'"'+(atual.includes(a[0])?' checked':'')+'> '+a[1]+'</label>').join('')+'</div><div style="margin-top:6px;display:flex;gap:6px"><button class="ub pri arS" type="button">Salvar</button><button class="ub arX" type="button">Cancelar</button></div>';td.querySelector('.arX').onclick=()=>usuarios();td.querySelector('.arS').onclick=async()=>{const ab=[...td.querySelectorAll('.arC:checked')].map(x=>x.value);if(!ab.length){alert('Marque pelo menos uma área.');return;}const r=await post(id,{acao:'abas',abas:ab});if(!r.ok)alert(r.erro||'Erro');usuarios();};});
  el.querySelectorAll('select[data-pp]').forEach(sl=>sl.onchange=async()=>{const r=await post(sl.dataset.pp,{acao:'papel',papel:sl.value});if(!r.ok)alert(r.erro||'Erro');usuarios();});
  el.querySelectorAll('button[data-ac]').forEach(b=>b.onclick=async()=>{const ac=b.dataset.ac;if(ac==='apagar'&&!confirm('Apagar este acesso de vez?'))return;if(ac==='desativar'&&!confirm('Desativar este acesso?'))return;const r=await post(b.dataset.id,{acao:ac});if(!r.ok){alert(r.erro||'Erro');return;}await usuarios();if(ac==='convite')$('#nuMsg').innerHTML='<div class="umsg">Convite reenviado.</div>';if(ac==='resetar')$('#nuMsg').innerHTML='<div class="umsg">Nova senha temporária (aparece só agora): <b>'+esc(r.senha_temporaria)+'</b></div>';});
}
async function iniciaUsuario(){
  EU=await api('/admin/api/eu');
  const L=EU.papel==='leitor';
  if(EU.papel==='admin')$('#abaUsu').hidden=false;
  pintaCabecalho();
  if(EU.papel!=='admin'&&Array.isArray(EU.abas)){['pai','ven','acc','gra','utm'].forEach(k=>{const b=document.querySelector('#mtabs button[data-t="'+k+'"]');if(b)b.hidden=!EU.abas.includes(k);});['cad','dic'].forEach(k=>{const b=document.querySelector('#mtabs button[data-t="'+k+'"]');if(b)b.hidden=true;});}
  else if(L){['ven','cad','utm','com','dic','gra','bal'].forEach(k=>{const b=document.querySelector('#mtabs button[data-t="'+k+'"]');if(b)b.hidden=true;});}
  if(EU.deve_trocar){document.querySelector('#mtabs button[data-t="eu"]').click();return false;}
  return true;
}
const ABAS=['pai','ven','cad','utm','vivo','acc','cla','dic','gra','bal','usu','eu'];
const ABRE={pai:()=>(EU.papel==='admin'&&window.eventoAbre?window.eventoAbre():painel()),ven:()=>vendas(),cad:()=>cadastros(),utm:()=>utmPage(),acc:()=>{aoVivo();acessos();clarity();if(EU.papel!=='leitor')balanco();},cla:()=>clarity(),dic:()=>dicas(),gra:()=>gravacoes(),bal:()=>balanco(),usu:()=>usuarios(),eu:()=>minhaConta()};
document.querySelectorAll('#mtabs button').forEach(b=>b.onclick=()=>{document.querySelectorAll('#mtabs button').forEach(x=>x.classList.toggle('on',x===b));ABAS.forEach(k=>{const e=$('#t-'+k);const t=b.dataset.t;if(e)e.hidden=!(k===t||(t==='acc'&&(k==='vivo'||k==='cla'||(k==='bal'&&EU.papel!=='leitor'))));});ABRE[b.dataset.t]();});


let avTimer=null,avLive=null,avPlayer=null;
const PODE_GRAVACAO=()=>EU&&(EU.papel==='admin'||!Array.isArray(EU.abas)||EU.abas.includes('gra'));
function fechaVivo(){if(avLive&&avLive.timer)clearInterval(avLive.timer);avLive=null;avPlayer=null;const b=$('#avBox');if(b)b.hidden=true;const p=$('#avPl');if(p)p.innerHTML='';}
async function verAoVivo(gid,v){
  fechaVivo();
  const box=$('#avBox');box.hidden=false;$('#avTit').textContent='Carregando a tela da pessoa...';$('#avSt').textContent='';
  box.scrollIntoView({behavior:'smooth',block:'start'});
  try{
    await carregaPlayer();
    const r=await api('/admin/api/gravacoes/'+gid);
    if(!r.eventos||r.eventos.length<2){$('#avTit').textContent='Ainda sem imagem desta pessoa';$('#avSt').textContent='A gravação começa alguns segundos depois que ela entra. Tente de novo em instantes.';return;}
    const ev=comBase(r.eventos);
    const mob=v&&v.disp==='celular';
    const largMax=Math.min(box.parentElement.clientWidth-40,mob?380:960);
    const larg=Math.max(280,largMax);
    const alt=Math.round(larg*(mob?1.9:0.58));
    $('#avPl').innerHTML='';
    avPlayer=new rrwebPlayer({target:$('#avPl'),props:{events:ev,width:larg,height:alt,autoPlay:true,skipInactive:false,speedOption:[1,2,4],showController:true}});
    $('#avTit').textContent='Ao vivo · '+(v?NOME_PAG(v.pagina)+' · '+(v.disp||''):'');
    avLive={gid,ultimo:r.ultimo,vazio:0,timer:null};
    const st=$('#avSt');
    avLive.timer=setInterval(async()=>{
      if(!avLive||avLive.gid!==gid)return;
      try{
        const n=await api('/admin/api/gravacoes/'+gid+'?apos='+avLive.ultimo);
        avLive.ultimo=n.ultimo;
        if(n.eventos&&n.eventos.length){avLive.vazio=0;const rp=avPlayer.getReplayer();n.eventos.forEach(e=>{try{rp.addEvent(e);}catch(x){}});const fim=n.eventos[n.eventos.length-1].timestamp;try{const t=fim-rp.getMetaData().startTime;avPlayer.goto&&avPlayer.goto(Math.max(0,t-1500),true);}catch(x){}st.textContent='ao vivo, atualizando';}
        else{avLive.vazio++;const parado=n.fim&&n.agora-n.fim>30000;if(parado||avLive.vazio>8){st.textContent='A pessoa saiu do site (ou parou de interagir). Gravação mantida na aba Gravações.';clearInterval(avLive.timer);}else st.textContent='aguardando novas ações...';}
      }catch(x){}
    },4000);
  }catch(e){$('#avTit').textContent='Não consegui abrir a tela ao vivo.';}
}
const NOME_PAG=p=>{p=String(p||'/');return p.indexOf('/patrocinio')===0?'Página de patrocínio':p.indexOf('/termos')===0?'Termos de uso':'Página principal';};
const ATRAS=ms=>{const s=Math.max(0,Math.round(ms/1000));return s<60?'agora mesmo':s<3600?'há '+Math.round(s/60)+' min':'há '+Math.round(s/3600)+' h';};
async function aoVivo(){
  const el=$('#t-vivo');
  if(!el)return;
  let j;
  try{j=await api('/admin/api/aovivo');}catch(e){return;}
  const ativos=(j.visitantes||[]).filter(v=>j.agora-v.fim<=300000);
  const saiu=(j.visitantes||[]).filter(v=>j.agora-v.fim>300000).slice(0,8);
  const linha=(v,sai)=>'<div class="av-v'+(sai?' sai':'')+'"><span class="av-dot'+(sai?' off':'')+'" style="margin:0"></span><div><b>'+esc(NOME_PAG(v.pagina))+' · '+esc(v.disp||'?')+'</b><small>'+esc(v.cidade?v.cidade+(v.pais?' ('+v.pais+')':''):(v.pais||'local não informado'))+' · veio de '+esc(v.ref||'acesso direto')+(v.secoes.length?' · viu: '+esc(v.secoes.slice(-4).join(', ')):'')+(v.cliques.length?' · clicou: '+esc(v.cliques.join(', ')):'')+'</small></div><div class="av-t">'+esc(ATRAS(j.agora-v.fim))+'<br>entrou '+esc(new Date(v.ini).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}))+'</div>'+(v.gid&&PODE_GRAVACAO()?'<button class="btn" style="grid-column:1/-1;justify-self:start" data-live="'+esc(v.gid)+'">'+(sai?'Ver gravação':'▶ Ver ao vivo')+'</button>':'')+'</div>';
  let h='<div class="av-box"><div class="av-head"><div class="av-n">'+ativos.length+'</div><div><div class="av-top"><h1><span class="av-dot'+(ativos.length?'':' off')+'"></span>No site agora</h1></div></div><p>Pessoas com o site aberto neste momento (quem fez alguma ação nos últimos 5 minutos). A tela se atualiza sozinha a cada 10 segundos. Não aparece nome nem dado pessoal, só o comportamento.</p></div>';
  if(ativos.length)h+='<div class="av-lista">'+ativos.map(v=>linha(v,false)).join('')+'</div>';
  else h+='<p class="vazio" style="margin:12px 0 0">Ninguém no site neste instante.</p>';
  if(saiu.length)h+='<h2 style="font-size:13px;margin:16px 0 8px;color:#7A5A60">Saíram nos últimos 30 minutos</h2><div class="av-lista">'+saiu.map(v=>linha(v,true)).join('')+'</div>';
  h+='</div>';
  if(!$('#avCont')){el.innerHTML='<div id="avBox" class="gr-box" hidden><div class="gr-top"><b id="avTit"></b><span id="avSt" style="font-size:12.5px;color:#7A5A60"></span><button class="btn sec" id="avFecha">Fechar</button></div><div id="avPl"></div></div><div id="avCont"></div>';$('#avFecha').onclick=fechaVivo;}
  $('#avCont').innerHTML=h;
  $('#avCont').querySelectorAll('button[data-live]').forEach(b=>b.onclick=()=>verAoVivo(b.dataset.live,(j.visitantes||[]).find(x=>x.gid===b.dataset.live)));
  $('#agora').textContent=ativos.length+(ativos.length===1?' pessoa no site agora':' pessoas no site agora');
  if(!avTimer)avTimer=setInterval(()=>{const e=$('#t-vivo');if(e&&!e.hidden&&!document.hidden)aoVivo();},10000);
}
let vEv=null,vBusca='';
const brl=n=>(Number(n)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const fdia=d=>{const a=String(d||'').slice(0,10).split('-');return a.length===3?a[2]+'/'+a[1]:'';};
const fhora=t=>t?new Date(t).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'nunca';
async function vendas(){
  const el=$('#t-ven');
  el.innerHTML='<p class="vazio">Carregando vendas do Sympla...</p>';
  let j;
  try{j=await api('/admin/api/vendas');}catch(e){if(String(e.message)!=='401')el.innerHTML='<p class="vazio">Não foi possível carregar as vendas agora.</p>';return;}
  if(!j.configurado){
    el.innerHTML='<div class="vn-top"><h1>Vendas</h1></div><div class="vn-setup"><b>Falta um passo para ligar o Sympla</b><p style="margin:8px 0 0;font-size:14px">A chave de acesso do Sympla precisa ficar guardada no servidor deste painel. Só você pode colocá-la lá. Abra o PowerShell na pasta do projeto e rode:</p><code>cd worker\\nnpx wrangler secret put SYMPLA_KEY</code><p style="margin:0;font-size:13px;color:#7A5A60">O terminal vai pedir o valor: cole a chave do Sympla e dê Enter. Depois, volte aqui e atualize esta página.</p></div>';
    return;
  }
  const eds=j.eventos||[];
  if(vEv===null||!eds.find(e=>e.id===vEv))vEv=(eds.find(e=>e.atual)||eds[0]).id;
  const ed=eds.find(e=>e.id===vEv);
  const it=(ed.itens||[]).filter(x=>!/cancel/i.test(x.s||''));
  const pagos=it.filter(x=>x.p>0),cort=it.filter(x=>x.p<=0);
  const receita=pagos.reduce((a,x)=>a+x.p,0);
  const pedidos=new Set(it.map(x=>x.o)).size;
  let h='<div class="vn-top"><h1>Vendas · Sympla</h1><button class="btn" id="vnAtu">Atualizar agora</button></div>';
  h+='<p class="vn-sub">Atualizado em '+esc(fhora(ed.criado))+'. Os dados vêm do Sympla e se renovam sozinhos a cada 10 minutos enquanto você usa o painel.</p>';
  if(j.aviso)h+='<div class="vn-aviso">O Sympla não respondeu para alguma edição: '+esc(j.aviso)+'</div>';
  h+='<div class="vn-eds">'+eds.map(e=>'<button data-ev="'+e.id+'" class="'+(e.id===vEv?'on':'')+'">'+esc(e.nome)+'</button>').join('')+'</div>';
  if(!ed.criado){h+='<p class="vazio">Ainda não há dados desta edição. Toque em Atualizar agora.</p>';el.innerHTML=h;lig();return;}
  const emitidos=it.length;
  h+='<div class="vn-kpis">';
  h+='<div class="vn-k"><span>Ingressos pagos</span><b>'+pagos.length+'</b><small>'+(pedidos?pedidos+' pedidos':'')+'</small></div>';
  h+='<div class="vn-k"><span>Valor vendido</span><b>'+esc(brl(receita))+'</b><small>preço de venda, antes das taxas</small></div>';
  h+='<div class="vn-k"><span>Ticket médio</span><b>'+esc(brl(pagos.length?receita/pagos.length:0))+'</b><small>por ingresso pago</small></div>';
  h+='<div class="vn-k"><span>Cortesias</span><b>'+cort.length+'</b><small>ingressos sem pagamento</small></div>';
  if(ed.vagas){const rest=Math.max(ed.vagas-emitidos,0);h+='<div class="vn-k"><span>Vagas</span><b>'+emitidos+' de '+ed.vagas+'</b><small>'+rest+' restantes</small><div class="cl-trilho" style="margin-top:8px"><i style="width:'+Math.min(100,Math.round(emitidos/ed.vagas*100))+'%"></i></div></div>';}
  h+='</div>';
  // vendas por dia
  const pd={};pagos.forEach(x=>{const d=String(x.d||'').slice(0,10);if(d)pd[d]=(pd[d]||0)+1;});
  const dias=Object.keys(pd).sort();
  let graf='<p class="vazio">Sem vendas pagas ainda.</p>';
  if(dias.length){const ini=new Date(dias[0]+'T12:00:00'),fim=new Date(dias[dias.length-1]+'T12:00:00');const ar=[];for(let d=new Date(ini);d<=fim&&ar.length<60;d.setDate(d.getDate()+1)){const k=d.toISOString().slice(0,10);ar.push([k,pd[k]||0]);}
    const mx=Math.max.apply(null,ar.map(x=>x[1]))||1;
    graf='<div class="vn-chart">'+ar.map((x,i)=>'<div class="vn-col" title="'+esc(fdia(x[0]))+': '+x[1]+'">'+(x[1]?'<u>'+x[1]+'</u>':'')+'<i style="height:'+Math.max(3,Math.round(x[1]/mx*100))+'%;'+(x[1]?'':'opacity:.15')+'"></i><em>'+(i%Math.ceil(ar.length/10)===0?esc(fdia(x[0])):'&nbsp;')+'</em></div>').join('')+'</div>';}
  h+='<div class="vn-box"><h2>Ingressos pagos por dia</h2>'+graf+'</div>';
  // cupons e lotes
  const grp=(arr,f)=>{const m={};arr.forEach(x=>{const k=f(x);(m[k]=m[k]||{q:0,p:0,r:0});m[k].q++;if(x.p>0){m[k].p++;m[k].r+=x.p;}});return Object.entries(m).sort((a,b)=>b[1].q-a[1].q);};
  const cup=grp(it,x=>x.c||(x.p<=0?'Cortesia sem cupom':'Sem cupom'));
  const lot=grp(it,x=>x.t||'Ingresso');
  const tab=(rows,tit)=>'<div class="vn-box"><h2>'+tit+'</h2><table class="vn-t"><tr><th>Nome</th><th class="r">Qtd</th><th class="r">Pagos</th><th class="r">Valor</th></tr>'+rows.map(r=>'<tr><td>'+esc(r[0])+'</td><td class="r">'+r[1].q+'</td><td class="r">'+r[1].p+'</td><td class="r">'+esc(brl(r[1].r))+'</td></tr>').join('')+'</table></div>';
  h+='<div class="vn-2">'+tab(cup,'Cupons usados')+tab(lot,'Tipos de ingresso')+'</div>';
  // lista de compradores
  const q=vBusca.toLowerCase();
  const lista=it.slice().sort((a,b)=>String(b.d).localeCompare(String(a.d))).filter(x=>!q||(x.n+' '+x.e+' '+x.c+' '+x.t).toLowerCase().indexOf(q)>-1);
  h+='<div class="vn-box"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px"><h2 style="margin:0;flex:1">Quem comprou ('+lista.length+')</h2><input class="vn-busca" id="vnBusca" placeholder="Buscar nome, e-mail ou cupom" value="'+esc(vBusca)+'"><button class="btn sec" id="vnCsv">Baixar planilha</button></div>';
  h+='<table class="vn-t"><tr><th>Quando</th><th>Nome</th><th>E-mail</th><th>Ingresso</th><th>Cupom</th><th class="r">Valor</th></tr>'+lista.map(x=>'<tr><td>'+esc(fdia(x.d))+'</td><td>'+esc(x.n)+'</td><td style="color:#7A5A60">'+esc(x.e)+'</td><td>'+esc(x.t)+'</td><td>'+(x.c?'<span class="vn-pill">'+esc(x.c)+'</span>':'')+'</td><td class="r">'+(x.p>0?esc(brl(x.p)):'<span class="vn-pill c">cortesia</span>')+'</td></tr>').join('')+'</table></div>';
  el.innerHTML=h;
  lig();
  function lig(){
    el.querySelectorAll('.vn-eds button').forEach(b=>b.onclick=()=>{vEv=Number(b.dataset.ev);vBusca='';vendas();});
    const a=$('#vnAtu');if(a)a.onclick=async()=>{a.disabled=true;a.textContent='Atualizando...';try{await api('/admin/api/vendas/atualizar',{method:'POST'});}catch(e){}vendas();};
    const bs=$('#vnBusca');if(bs)bs.oninput=()=>{vBusca=bs.value;const pos=bs.selectionStart;vendas().then(()=>{const n=$('#vnBusca');if(n){n.focus();n.setSelectionRange(pos,pos);}});};
    const cv=$('#vnCsv');if(cv)cv.onclick=()=>{const nl=String.fromCharCode(13,10);const ce=v=>'"'+String(v==null?'':v).split('"').join('""')+'"';const lin=[['Data','Nome','E-mail','Ingresso','Cupom','Valor'].map(ce).join(';')].concat(lista.map(x=>[fdia(x.d),x.n,x.e,x.t,x.c,String(x.p).replace('.',',')].map(ce).join(';')));const bl=new Blob(['\\ufeff'+lin.join(nl)],{type:'text/csv;charset=utf-8'});const u=URL.createObjectURL(bl);const a2=document.createElement('a');a2.href=u;a2.download='vendas-sympla.csv';a2.click();setTimeout(()=>URL.revokeObjectURL(u),2000);};
  }
}
let filtro='pendente';
async function comentarios(){
  const grupo=cadTipo==='cmarca'?'marca':'part';
  const [j,cx]=await Promise.all([api('/admin/api/comentarios?s='+filtro+'&g='+grupo),api('/admin/api/cadastros?t=espera')]);
  const c=Object.fromEntries((j.contagem||[]).map(x=>[x.status,x.n]));
  const pend=j.pend||{};
  const np=(pend.part||0)+(pend.marca||0);
  $('#nPend').textContent=np?'('+np+')':'';
  const cc={};(cx.contagem||[]).forEach(x=>cc[x.tipo]=x);
  let h='<div class="cl-top"><h1>Cadastros</h1></div><p class="cl-sub">Cadastros e comentários feitos no site chegam aqui. Dados pessoais: não compartilhe esta tela.</p>'+cadTabsHtml(cc,pend);
  h+='<div class="tabs" id="cmT">'+['pendente','aprovado','rejeitado'].map(s=>'<button data-s="'+s+'" class="'+(s===filtro?'on':'')+'">'+({pendente:'Aguardando aprovação',aprovado:'Aprovados',rejeitado:'Rejeitados'}[s])+' ('+(c[s]||0)+')</button>').join('')+'</div>';
  if(!j.itens.length)h+='<div class="vazio">Nenhum comentário aqui.</div>';
  j.itens.forEach(x=>{h+='<div class="card com" data-id="'+x.id+'"><small>'+esc(new Date(x.criado).toLocaleString('pt-BR'))+' · '+esc(x.edicao)+(x.marca?' · Marca: '+esc(x.marca):'')+(x.empresa?' · Empresa: '+esc(x.empresa):'')+(x.cargo?' · Cargo: '+esc(x.cargo):'')+(x.instagram?' · @'+esc(x.instagram):'')+'</small><input class="n" value="'+esc(x.nome)+'"><textarea class="t" rows="3">'+esc(x.texto)+'</textarea><div class="acoes">'+
    (x.status!=='aprovado'?'<button class="btn" data-a="aprovar">Aprovar e publicar</button>':'<button class="btn sec" data-a="pendente">Tirar do ar</button>')+
    '<button class="btn sec" data-a="editar">Salvar edição</button>'+(x.status!=='rejeitado'?'<button class="btn sec" data-a="rejeitar">Rejeitar</button>':'')+'<button class="btn ruim" data-a="apagar">Apagar</button></div></div>';});
  $('#t-cad').innerHTML=h;
  ligaCadTabs();
  $('#cmT').querySelectorAll('button').forEach(b=>b.onclick=()=>{filtro=b.dataset.s;comentarios();});
  $('#t-cad').querySelectorAll('.card .acoes button').forEach(b=>b.onclick=async()=>{
    const card=b.closest('.card');const a=b.dataset.a;
    if(a==='apagar'&&!confirm('Apagar de vez este comentário?'))return;
    await api('/admin/api/comentarios/'+card.dataset.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao:a,nome:card.querySelector('.n').value,texto:card.querySelector('.t').value})});
    comentarios();});
}
let dias=7;
function tabela(rows,k,v,vazio){if(!rows.length)return '<div class="vazio">'+(vazio||'Sem dados ainda.')+'</div>';const m=Math.max(...rows.map(r=>r[v]))||1;return '<table>'+rows.map(r=>'<tr><td>'+esc(r[k]||'(vazio)')+'</td><td style="width:40%"><div class="bar" style="width:'+Math.round(r[v]/m*100)+'%"></div></td><td style="width:52px;text-align:right"><b>'+r[v]+'</b></td></tr>').join('')+'</table>';}
async function acessos(){
  const j=await api('/admin/api/stats?d='+dias);
  $('#agora').textContent=j.agora?j.agora+' no site agora':'';
  const seg=Math.round((j.tempoMedioMs||0)/1000);const tm=seg?Math.floor(seg/60)+'min '+(seg%60)+'s':'-';
  const dd=({1:'Últimas 24 horas',7:'Últimos 7 dias',30:'Últimos 30 dias',90:'Últimos 90 dias'});
  let h='<div style="margin-bottom:12px"><select id="selD">'+[1,7,30,90].map(d=>'<option value="'+d+'"'+(d===dias?' selected':'')+'>'+dd[d]+'</option>').join('')+'</select></div>';
  h+='<div class="grid"><div class="card kpi"><b>'+(j.total.visitantes||0)+'</b><span>visitantes</span></div><div class="card kpi"><b>'+(j.total.pv||0)+'</b><span>visualizações de página</span></div><div class="card kpi"><b>'+tm+'</b><span>tempo médio no site</span></div></div>';
  h+='<div class="card"><h2>Visitantes por dia</h2>'+tabela(j.porDia.map(x=>({d:x.dia.slice(8)+'/'+x.dia.slice(5,7),n:x.visitantes})),'d','n')+'</div>';
  h+='<div class="col2"><div class="card"><h2>Seções mais vistas (quantas pessoas chegaram até lá)</h2>'+tabela(j.secoes,'rotulo','n')+'</div><div class="card"><h2>Cliques</h2>'+tabela(j.cliques,'rotulo','n')+'</div><div class="card"><h2>De onde vêm</h2>'+tabela(j.origens,'r','n')+'</div><div class="card"><h2>Aparelho</h2>'+tabela(j.disp,'disp','n')+'</div><div class="card"><h2>Cidades</h2>'+tabela(j.cidades,'lugar','n')+'</div><div class="card"><h2>Páginas</h2>'+tabela(j.paginas,'caminho','n')+'</div></div>';
  $('#t-acc').innerHTML=h;$('#selD').onchange=e=>{dias=Number(e.target.value);acessos();};
}

const NOMES_CLA={Traffic:'Visitas',EngagementTime:'Tempo no site',ScrollDepth:'Rolagem da página',DeadClickCount:'Cliques que não fazem nada',RageClickCount:'Cliques de raiva (vários seguidos)',QuickbackClick:'Voltou logo (saiu rápido)',ExcessiveScroll:'Rolagem excessiva',ScriptErrorCount:'Erros de script',ErrorClickCount:'Cliques que dão erro',PopularPages:'Páginas mais vistas',PageTitle:'Páginas (título)',Browser:'Navegador',Device:'Aparelho',OS:'Sistema',Country:'País',Source:'Origem',Medium:'Meio',Campaign:'Campanha',Channel:'Canal',ReferrerUrl:'Site de origem'};
const SEM_BOT=['Traffic','EngagementTime','ScrollDepth'];
function dur(s){s=Math.round(s||0);return s>=60?Math.floor(s/60)+'min '+(s%60)+'s':s+'s';}
function kpi(v,l,s){return '<div class="cl-card"><div class="l">'+esc(l)+'</div><div class="v">'+esc(v)+'</div>'+(s?'<div class="s">'+esc(s)+'</div>':'')+'</div>';}
function mapaCla(d){const m={};d.forEach(x=>{m[x.metricName]=(x.information||[])});return m;}
function resumoCla(d){
  const m=mapaCla(d),tr=(m.Traffic||[])[0]||{},en=(m.EngagementTime||[])[0]||{},sc=(m.ScrollDepth||[])[0]||{};
  const ses=Number(tr.totalSessionCount)||0;
  return '<div class="cl-grid">'+kpi(ses,'Sessões',(tr.totalBotSessionCount?tr.totalBotSessionCount+' de robôs':'sem robôs'))+kpi(tr.distinctUserCount||0,'Usuários únicos')+kpi(tr.pagesPerSessionPercentage?Number(tr.pagesPerSessionPercentage).toFixed(2).replace('.',','):'-','Páginas por sessão')+kpi(sc.averageScrollDepth?Number(sc.averageScrollDepth).toFixed(1).replace('.',',')+'%':'-','Profundidade de rolagem')+kpi(ses?dur(Number(en.totalTime)/ses):'-','Tempo médio por sessão')+kpi(ses?dur(Number(en.activeTime)/ses):'-','Tempo ativo por sessão')+'</div>';
}
function problemasCla(d){
  const m=mapaCla(d);const itens=['DeadClickCount','RageClickCount','ErrorClickCount','QuickbackClick','ExcessiveScroll','ScriptErrorCount'].filter(k=>m[k]);
  if(!itens.length)return '';
  return '<h3>Insights</h3><div class="cl-grid">'+itens.map(k=>{const i=(m[k]||[])[0]||{};const pct=Number(i.sessionsWithMetricPercentage)||0;const n=Math.round((Number(i.sessionsCount)||0)*pct/100);return '<div class="cl-card cl-ins"><div class="l">'+esc(NOMES_CLA[k]||k)+'</div><div class="v">'+pct.toFixed(1).replace('.',',')+'%</div><div class="s">'+n+' sessões</div><div class="cl-trilho"><i style="width:'+Math.min(100,Math.round(pct))+'%"></i></div></div>';}).join('')+'</div>';
}
function listaCla(d){
  const m=mapaCla(d);let h='';
  ['PopularPages','ReferrerUrl','Country','Device','Browser','OS','Source','Medium','Channel','Campaign','PageTitle'].forEach(k=>{
    const info=m[k];if(!info||!info.length)return;
    const rows=info.map(i=>({n:i.name||i.url||i.pageTitle||'(vazio)',v:Number(i.sessionsCount!=null?i.sessionsCount:i.visitsCount)||0})).sort((a,b)=>b.v-a.v).slice(0,10);
    const mx=Math.max(...rows.map(r=>r.v))||1;
    h+='<div class="cl-card"><h4>'+esc(NOMES_CLA[k]||k)+'</h4>'+rows.map(r=>'<div class="cl-row"><span class="n" title="'+esc(r.n)+'">'+esc(r.n)+'</span><div class="b"><i style="width:'+Math.round(r.v/mx*100)+'%"></i></div><b>'+r.v+'</b></div>').join('')+'</div>';
  });
  return h?'<h3>Detalhes</h3><div class="cl-grid2">'+h+'</div>':'';
}
async function clarity(){
  const j=await api('/admin/api/clarity');
  let h='<div class="cl-top"><h1>Painel do Clarity</h1><a class="cl-btn" href="https://clarity.microsoft.com" target="_blank" rel="noopener">Abrir o Clarity (gravações e mapas de calor)</a><button class="cl-btn pri" id="cAtu">Atualizar agora</button></div><p class="cl-sub"><span id="cMsg"></span></p>';
  if(!j.itens.length&&!j.configurado)h+='<div class="cl-vazio">O token do Clarity ainda não foi configurado no servidor.</div>';
  else if(!j.itens.length)h+='<div class="cl-vazio">Ainda não há dados do Clarity guardados. Clique em Atualizar agora. O servidor também busca sozinho todo dia de manhã.</div>';
  else{const u=j.itens[0];h=h.replace('<span id="cMsg"></span>','Dados de '+esc(u.dia.split('-').reverse().join('/'))+' (últimas 24 horas do Clarity) · '+j.itens.length+' dia(s) de histórico guardado. <span id="cMsg"></span>')+resumoCla(u.dados)+problemasCla(u.dados)+listaCla(u.dados);}
  $('#t-cla').innerHTML=h;
  $('#cAtu').onclick=async()=>{$('#cMsg').textContent='Buscando...';try{const r=await fetch('/admin/api/clarity/atualizar',{method:'POST',credentials:'same-origin'});const x=await r.json();if(x.ok)clarity();else $('#cMsg').textContent=x.erro||'Erro';}catch(e){$('#cMsg').textContent='Erro';}};
}
/* ---------- Dicas (mistura Clarity + acessos proprios + gravacoes) ---------- */
const ORDEM_SEC=['inicio','clube delas','idealizadoras','programacao','local','maquete 3d','edicoes','fotos 2a edicao','fotos 1a edicao','na midia','marcas','depoimentos','duvidas','evento','ingressos','contato'];
function pct(a,b){return b?Math.round(a/b*100):0;}
function dicasLista(st,cl,gr){
  const out=[];const add=(nivel,titulo,dado,fazer)=>out.push({nivel,titulo,dado,fazer});
  const vis=(st.total&&st.total.visitantes)||0;
  const sec={};(st.secoes||[]).forEach(x=>sec[x.rotulo]=x.n);
  const cli={};(st.cliques||[]).forEach(x=>cli[x.rotulo]=x.n);
  const m=cl?mapaCla(cl):{};
  const tr=(m.Traffic||[])[0]||{};const sesCl=Number(tr.totalSessionCount)||0;
  if(vis<30&&sesCl<30)add('info','Ainda há poucos dados','Só '+vis+' visitantes próprios e '+sesCl+' sessões no Clarity.','Trate as dicas abaixo como indícios, não como regra. Quanto mais visitas, mais confiáveis ficam.');
  // funil de secoes
  const ordem=ORDEM_SEC.filter(k=>sec[k]);
  if(vis>=10&&ordem.length>2){
    const ing=sec['ingressos']||0;
    if(pct(ing,vis)<35)add('alto','Pouca gente chega na seção de ingressos','Só '+pct(ing,vis)+'% dos visitantes ('+ing+' de '+vis+') chegam até os ingressos.','Coloque um botão de ingresso/lista de espera fixo no topo ou no celular, e repita o botão depois das seções mais vistas.');
    let pior=null;
    for(let i=1;i<ordem.length;i++){const a=sec[ordem[i-1]],b=sec[ordem[i]];if(a>=8){const q=1-b/a;if(q>0.3&&(!pior||q>pior.q))pior={q,de:ordem[i-1],para:ordem[i],a,b};}}
    if(pior)add('medio','Muita gente para de rolar depois de “'+pior.de+'”','De '+pior.a+' pessoas que viram “'+pior.de+'”, só '+pior.b+' chegaram em “'+pior.para+'” (queda de '+Math.round(pior.q*100)+'%).','Veja nas gravações o que acontece ali: se o trecho está longo demais, encurte ou coloque um destaque/botão antes dele.');
  }
  const cIng=(cli['ingresso sympla']||0)+(cli['lista de espera']||0);
  if(vis>=20){
    if(pct(cIng,vis)<4)add('alto','Poucos cliques para comprar ou entrar na lista','Só '+cIng+' cliques em ingresso/lista de espera para '+vis+' visitantes ('+pct(cIng,vis)+'%).','Deixe o botão mais chamativo (cor, tamanho, texto “Garanta sua vaga”), acima da dobra no celular e repetido no fim da página.');
    if((cli['whatsapp']||0)>cIng&&cIng>0)add('medio','Mais gente chama no WhatsApp do que clica em ingresso','WhatsApp: '+cli['whatsapp']+' cliques; ingresso/lista: '+cIng+'.','Pode ser dúvida antes da compra. Responda as dúvidas mais comuns perto do botão de ingresso (ou no FAQ) para reduzir o vai-e-volta.');
  }
  // aparelho / origem
  const disp={};(st.disp||[]).forEach(x=>disp[x.disp]=x.n);const td=(disp.celular||0)+(disp.tablet||0)+(disp.desktop||0);
  if(td>=20&&pct(disp.celular||0,td)>=65)add('medio','A maioria acessa pelo celular','Celular: '+pct(disp.celular||0,td)+'% dos visitantes.','Revise sempre no celular primeiro: botões grandes, textos curtos, imagens leves.');
  const org=(st.origens||[])[0];
  if(org&&vis>=20&&pct(org.n,vis)>=40)add('info','Maior parte vem de “'+org.r+'”','Cerca de '+pct(org.n,vis)+'% das visitas.','Faça o link dessa origem abrir direto na seção de ingressos (use um link com utm_source para medir) e alinhe o texto da divulgação ao da página.');
  // clarity
  const ins=k=>{const i=(m[k]||[])[0];return i?{pct:Number(i.sessionsWithMetricPercentage)||0,n:Math.round((Number(i.sessionsCount)||0)*(Number(i.sessionsWithMetricPercentage)||0)/100)}:null;};
  const dead=ins('DeadClickCount'),rage=ins('RageClickCount'),qb=ins('QuickbackClick'),ex=ins('ExcessiveScroll'),er=ins('ScriptErrorCount');
  if(dead&&dead.pct>=3)add('medio','Pessoas clicam em coisas que não respondem','Clarity: '+dead.pct.toFixed(1).replace('.',',')+'% das sessões ('+dead.n+') têm cliques que não fazem nada.','Veja nas gravações onde clicam. Se for imagem, card ou título, transforme em link ou ajude a pessoa a entender que não é clicável.');
  if(rage&&rage.pct>=1)add('alto','Cliques de raiva (vários seguidos no mesmo lugar)','Clarity: '+rage.pct.toFixed(1).replace('.',',')+'% das sessões ('+rage.n+').','É sinal de algo travado ou lento. Assista às gravações marcadas com “cliques de raiva” e corrija o elemento.');
  if(qb&&qb.pct>=10)add('medio','Muita gente volta logo (sai rápido)','Clarity: '+qb.pct.toFixed(1).replace('.',',')+'% das sessões ('+qb.n+').','A primeira tela pode não estar convencendo ou carrega devagar. Reforce título, data e botão no topo e comprima as imagens do início.');
  if(ex&&ex.pct>=5)add('baixo','Rolagem excessiva','Clarity: '+ex.pct.toFixed(1).replace('.',',')+'% das sessões.','Pessoas rolam para cima e para baixo procurando algo. Coloque um menu/atalhos claros (datas, local, ingressos).');
  if(er&&er.n>0)add('alto','Erros de script na página','Clarity: '+er.n+' sessões com erro.','Peça uma revisão técnica: erros podem quebrar botões ou formulário.');
  const sc=(m.ScrollDepth||[])[0];if(sc&&Number(sc.averageScrollDepth)&&Number(sc.averageScrollDepth)<40)add('medio','As pessoas rolam pouco a página','Rolagem média de '+Number(sc.averageScrollDepth).toFixed(1).replace('.',',')+'%.','Traga o mais importante (data, local, valor, botão) para a primeira tela e quebre blocos longos de texto.');
  const en=(m.EngagementTime||[])[0];if(en&&sesCl>=20){const med=Number(en.activeTime)/sesCl;if(med<20)add('medio','Pouco tempo ativo por sessão','Em média '+dur(med)+' de tempo ativo.','O conteúdo pode estar sem gancho. Teste um vídeo/foto forte no começo e frases curtas.');}
  // gravacoes
  if(gr&&gr.length){
    const r=gr.filter(g=>g.rage>0).length,d=gr.filter(g=>g.morto>=3).length,pouco=gr.filter(g=>g.dur<8000).length;
    if(r)add('alto',r+' gravação(ões) com cliques de raiva','Das últimas '+gr.length+' sessões gravadas.','Abra a aba Gravações e filtre por “cliques de raiva”: você verá exatamente o ponto em que a pessoa se irritou.');
    if(d)add('medio',d+' gravação(ões) com vários cliques sem efeito','Das últimas '+gr.length+' sessões gravadas.','Na aba Gravações, veja onde a pessoa tentou clicar e não aconteceu nada.');
    if(gr.length>=6&&pct(pouco,gr.length)>=40)add('medio','Muitas sessões duram menos de 8 segundos','Cerca de '+pct(pouco,gr.length)+'% das gravações.','Revise o topo da página e a velocidade de carregamento no celular.');
  }
  if(!out.length)add('info','Nada preocupante por enquanto','Nenhum dos sinais passou do limite.','Continue acompanhando e confira as gravações para achar detalhes.');
  const peso={alto:0,medio:1,baixo:2,info:3};out.sort((a,b)=>peso[a.nivel]-peso[b.nivel]);
  return out;
}
async function dicas(){
  $('#t-dic').innerHTML='<div class="vazio">Analisando...</div>';
  const [st,cl,gr]=await Promise.all([api('/admin/api/stats?d=7'),api('/admin/api/clarity'),api('/admin/api/gravacoes')]);
  const u=cl.itens&&cl.itens[0];
  const l=dicasLista(st,u?u.dados:null,gr.itens||[]);
  const nome={alto:'Prioridade alta',medio:'Prioridade média',baixo:'Prioridade baixa',info:'Informação'};
  let h='<div class="cl-top"><h1>Dicas para melhorar o site</h1></div><p class="cl-sub">Misturamos o Clarity (comportamento), os acessos próprios dos últimos 7 dias e as gravações de sessão. As dicas são sugestões automáticas: confirme assistindo às gravações.</p>';
  h+=l.map(x=>'<div class="dica '+x.nivel+'"><span class="tag">'+nome[x.nivel]+'</span><h4>'+esc(x.titulo)+'</h4><p class="d">'+esc(x.dado)+'</p><p><b>O que fazer:</b> '+esc(x.fazer)+'</p></div>').join('');
  $('#t-dic').innerHTML=h;
}

/* ---------- Gravacoes (replay) ---------- */
let rrOk=null;
function carregaPlayer(){
  if(rrOk)return rrOk;
  const B='https://soulexperience.vivasso.com.br/assets/rr/';
  rrOk=new Promise((ok,no)=>{
    const c=document.createElement('link');c.rel='stylesheet';c.href=B+'player.min.css';document.head.appendChild(c);
    const s=document.createElement('script');s.src=B+'player.min.js';s.onload=ok;s.onerror=()=>{rrOk=null;no(new Error('player'));};document.head.appendChild(s);
  });
  return rrOk;
}
function achaHead(n){if(!n)return null;if(n.tagName==='head')return n;for(const f of (n.childNodes||[])){const r=achaHead(f);if(r)return r;}return null;}
function comBase(ev){
  ev.forEach(e=>{if(e.type===2&&e.data&&e.data.node){const h=achaHead(e.data.node);if(h&&!h.__b){h.__b=1;h.childNodes.unshift({type:2,tagName:'base',attributes:{href:'https://soulexperience.vivasso.com.br/'},childNodes:[],id:900000+Math.floor(Math.random()*90000)});}}});
  return ev;
}
let grFiltro='todas',grPlayer=null;
function selo(t,c){return '<span class="selo '+c+'">'+esc(t)+'</span>';}
async function gravacoes(){
  const j=await api('/admin/api/gravacoes');
  let it=j.itens||[];
  const f={todas:()=>true,raiva:g=>g.rage>0,semefeito:g=>g.morto>=3,curtas:g=>g.dur<8000,longas:g=>g.dur>=60000};
  const fl=it.filter(f[grFiltro]||f.todas);
  let h='<div class="cl-top"><h1>Gravações de sessão</h1></div><p class="cl-sub">Gravamos as visitas de quem aceitou os cookies (campos de texto são mascarados). Para ver alguém no site agora, use o botão “Ver ao vivo” na aba Acessos. As gravações são apagadas sozinhas depois de 15 dias. Para não gravar a sua própria visita, abra o site uma vez com ?semmedir.</p>';
  h+='<div class="tabs" id="grF">'+[['todas','Todas'],['raiva','Cliques de raiva'],['semefeito','Cliques sem efeito'],['curtas','Muito curtas'],['longas','Longas (+1 min)']].map(x=>'<button data-f="'+x[0]+'" class="'+(x[0]===grFiltro?'on':'')+'">'+x[1]+'</button>').join('')+'</div>';
  if(!it.length)h+='<div class="vazio">Ainda não há gravações. Elas aparecem depois que pessoas visitam o site (ou abra o site com ?gravar no endereço para fazer uma gravação de teste).</div>';
  else{
    h+='<div id="grBox" class="gr-box" hidden><div class="gr-top"><b id="grTit"></b><button class="btn sec" id="grFecha">Fechar</button><button class="btn ruim" id="grApaga">Apagar</button></div><div id="grPl"></div></div>';
    h+='<div class="card" style="padding:0;overflow:auto"><table class="gr-t"><tr><th>Quando</th><th>Aparelho</th><th>Local</th><th>Página</th><th>Origem</th><th>Duração</th><th>Sinais</th><th></th></tr>'+fl.map(g=>'<tr><td>'+esc(new Date(g.ts).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</td><td>'+esc(g.disp)+'</td><td>'+esc((g.cidade||'')+' '+(g.pais||''))+'</td><td>'+esc(g.caminho)+'</td><td>'+esc(g.ref||'direto')+'</td><td>'+dur(g.dur/1000)+'</td><td>'+(g.rage?selo('raiva ×'+g.rage,'r'):'')+(g.morto>=3?selo('sem efeito ×'+g.morto,'m'):'')+selo('rolou '+g.scroll+'%','n')+'</td><td><button class="btn" data-g="'+esc(g.gid)+'">Assistir</button></td></tr>').join('')+'</table></div>';
    if(!fl.length)h+='<div class="vazio">Nenhuma gravação neste filtro.</div>';
  }
  $('#t-gra').innerHTML=h;
  $('#t-gra').querySelectorAll('#grF button').forEach(b=>b.onclick=()=>{grFiltro=b.dataset.f;gravacoes();});
  $('#t-gra').querySelectorAll('button[data-g]').forEach(b=>b.onclick=()=>assiste(b.dataset.g,it.find(x=>x.gid===b.dataset.g),b));
}
async function assiste(gid,g,b){
  const box=$('#grBox');b.textContent='Carregando...';
  try{
    await carregaPlayer();
    const r=await api('/admin/api/gravacoes/'+gid);
    if(!r.eventos||r.eventos.length<2){b.textContent='Assistir';alert('Esta gravação está vazia ou incompleta.');return;}
    const ev=comBase(r.eventos);
    $('#grPl').innerHTML='';
    const mob=g.disp==='celular';
    const largMax=Math.min(box.parentElement.clientWidth-40,mob?380:960);
    const larg=Math.max(280,largMax);
    const alt=Math.round(larg*(mob?1.9:0.58));
    box.hidden=false;
    $('#grTit').textContent='Sessão de '+new Date(g.ts).toLocaleString('pt-BR')+' · '+g.disp+' · '+g.caminho;
    grPlayer=new rrwebPlayer({target:$('#grPl'),props:{events:ev,width:larg,height:alt,autoPlay:true,skipInactive:true,speedOption:[1,2,4,8],showController:true}});
    box.scrollIntoView({behavior:'smooth',block:'start'});
    $('#grFecha').onclick=()=>{box.hidden=true;$('#grPl').innerHTML='';grPlayer=null;};
    $('#grApaga').onclick=async()=>{if(!confirm('Apagar esta gravação?'))return;await api('/admin/api/gravacoes/'+gid,{method:'POST'});gravacoes();};
  }catch(e){alert('Não consegui abrir a gravação.');}
  b.textContent='Assistir';
}
/* ---------- Balanco (Analytics + Clarity + acessos proprios) ---------- */
function fmtp(x){return (x*100).toFixed(0)+'%';}
async function balanco(){
  $('#t-bal').innerHTML='<div class="vazio">Montando o balanço...</div>';
  const [ga,cl,st]=await Promise.all([api('/admin/api/ga'),api('/admin/api/clarity'),api('/admin/api/stats?d=30')]);
  let h='<div class="cl-top"><h1>Balanço: Analytics + Clarity + acessos próprios</h1><button class="cl-btn pri" id="gaAtu">Atualizar Analytics</button></div><p class="cl-sub"><span id="gaMsg"></span></p>';
  if(!ga.configurado&&!ga.dados){$('#t-bal').innerHTML=h+'<div class="cl-vazio">O Google Analytics ainda não está ligado ao painel. Depois de criar a conta de serviço e guardar a chave no servidor, esta aba mostra tudo sozinha.</div>';$('#gaAtu').onclick=()=>{$('#gaMsg').textContent='Falta configurar o acesso ao Analytics.';};return;}
  if(!ga.dados){$('#t-bal').innerHTML=h+'<div class="cl-vazio">Ainda sem dados do Analytics. Clique em Atualizar Analytics.</div>';}
  else{
    const d=ga.dados;const tot=d.dia.reduce((a,x)=>({s:a.s+x.sessions,k:a.k+x.keyEvents}),{s:0,k:0});
    const ev={};d.eventos.forEach(e=>ev[e.eventName]=e.eventCount);
    const mob=d.aparelho.find(x=>x.deviceCategory==='mobile')||{sessions:0,keyEvents:0};
    const dir=d.origem.filter(x=>x.sessionSource==='(direct)').reduce((a,x)=>a+x.sessions,0);
    const ig=d.origem.filter(x=>/instagram|^ig$/.test(x.sessionSource));const igS=ig.reduce((a,x)=>a+x.sessions,0),igK=ig.reduce((a,x)=>a+x.keyEvents,0);
    h=h.replace('<span id="gaMsg"></span>','Analytics: últimos 30 dias, atualizado em '+esc(new Date(ga.criado).toLocaleString('pt-BR'))+'. <span id="gaMsg"></span>');
    h+='<div class="cl-grid">'+kpi(tot.s,'Sessões (30 dias)')+kpi(tot.k,'Eventos-chave (compras)')+kpi(tot.s?fmtp(mob.sessions/tot.s):'-','Vêm pelo celular')+kpi(tot.s?fmtp(dir/tot.s):'-','Chegam como "direto"')+'</div>';
    const pontos=[];
    if(tot.s&&dir/tot.s>0.5)pontos.push('Mais da metade das visitas aparece como "direto": os links não estão rastreados. Use utm nos links da bio, stories e WhatsApp.');
    if(igS>=30&&igK===0)pontos.push('O Instagram trouxe '+igS+' sessões e nenhum evento-chave no Analytics. Leve para a lista de espera direto e cadastre a lista de espera como evento-chave.');
    if(mob.sessions&&tot.k&&mob.keyEvents/tot.k>0.7)pontos.push('A maior parte das conversões acontece no celular ('+fmtp(mob.keyEvents/tot.k)+'). Teste tudo primeiro no celular.');
    if(ev.add_to_cart&&ev.begin_checkout&&ev.begin_checkout/ev.add_to_cart<0.6)pontos.push('Do carrinho ao início da compra só '+fmtp(ev.begin_checkout/ev.add_to_cart)+' avançam ('+ev.add_to_cart+' para '+ev.begin_checkout+'). Simplifique essa etapa.');
    if(ev.chat_open!=null&&ev.chat_open<10)pontos.push('O assistente virtual foi aberto só '+ev.chat_open+' vezes. Deixe-o mais visível ou troque por perguntas rápidas.');
    const u=cl.itens&&cl.itens[0];
    if(u){const m=mapaCla(u.dados),tr=(m.Traffic||[])[0]||{};const ses=Number(tr.totalSessionCount)||0;const pais=(m.Country||[]).slice().sort((a,b)=>b.sessionsCount-a.sessionsCount)[0];
      if(ses<100||(pais&&pais.name!=='Brazil'&&pais.sessionsCount/ses>0.5))pontos.push('O Clarity ainda tem poucos dados reais ('+ses+' sessões'+(pais?', a maioria de '+pais.name:'')+'). Não decida por ele ainda.');
      else{const ins=k=>{const i=(m[k]||[])[0];return i?Number(i.sessionsWithMetricPercentage)||0:0;};
        if(ins('DeadClickCount')>=3)pontos.push('Clarity: '+ins('DeadClickCount').toFixed(1)+'% das sessões têm cliques que não fazem nada. Veja as gravações para achar onde.');
        if(ins('RageClickCount')>=1)pontos.push('Clarity: '+ins('RageClickCount').toFixed(1)+'% das sessões têm cliques de raiva. Corrija o ponto travado.');}}
    if(st.total&&st.total.visitantes<30)pontos.push('A medição própria tem só '+st.total.visitantes+' visitantes nos últimos 30 dias: ainda é cedo para as gravações e as dicas.');
    h+='<h3>Leitura combinada</h3>'+(pontos.length?pontos.map(p=>'<div class="dica baixo"><p>'+esc(p)+'</p></div>').join(''):'<div class="cl-vazio">Nenhum alerta por enquanto.</div>');
    const tb=(titulo,rows,cols)=>'<div class="cl-card"><h4>'+titulo+'</h4><table style="width:100%;font-size:13px"><tr>'+cols.map(c=>'<th>'+c[0]+'</th>').join('')+'</tr>'+rows.map(r=>'<tr>'+cols.map(c=>'<td>'+esc(c[1](r))+'</td>').join('')+'</tr>').join('')+'</table></div>';
    h+='<h3>Detalhes do Analytics</h3><div class="cl-grid2">'+
      tb('Origem do público',d.origem.slice(0,10),[['Origem',r=>r.sessionSource+' / '+r.sessionMedium],['Sessões',r=>r.sessions],['Engaj.',r=>fmtp(r.engagementRate)],['Tempo',r=>dur(r.averageSessionDuration)],['Chave',r=>r.keyEvents]])+
      tb('Aparelho',d.aparelho,[['Aparelho',r=>r.deviceCategory],['Sessões',r=>r.sessions],['Engaj.',r=>fmtp(r.engagementRate)],['Chave',r=>r.keyEvents]])+
      tb('Eventos',d.eventos.slice(0,14),[['Evento',r=>r.eventName],['Vezes',r=>r.eventCount]])+
      tb('Páginas',d.paginas,[['Página',r=>r.pagePath],['Views',r=>r.screenPageViews]])+'</div>';
    $('#t-bal').innerHTML=h;
  }
  if(!$('#t-bal').innerHTML.includes('gaAtu'))$('#t-bal').innerHTML=h;
  $('#gaAtu').onclick=async()=>{if(!ga.configurado){$('#gaMsg').textContent='Atualização automática não ligada: peça ao Claude para atualizar os números do Analytics.';return;}$('#gaMsg').textContent='Buscando...';try{const r=await fetch('/admin/api/ga/atualizar',{method:'POST',credentials:'same-origin'});const x=await r.json();if(x.ok)balanco();else $('#gaMsg').textContent=x.erro||'Erro';}catch(e){$('#gaMsg').textContent='Erro';}};
}
/* ---------- Painel de decisao ---------- */
let pDias=7,pDisp='';
function varp(a,b){if(!b)return a?'<small class="var">novo (antes: 0)</small>':'<small class="var">sem comparação</small>';const v=Math.round((a-b)/b*100);return '<small class="var '+(v>=0?'up':'down')+'">'+(v>=0?'▲ ':'▼ ')+Math.abs(v)+'% (antes: '+b+')</small>';}
function kp(v,l,cmp){return '<div class="cl-card"><div class="l">'+esc(l)+'</div><div class="v">'+esc(v)+'</div>'+(cmp||'')+'</div>';}
function taxa(a,b){return b?Math.round(a/b*1000)/10:0;}
function fx(n){return String(n).replace('.',',');}
async function painel(){
  const j=await api('/admin/api/painel?d='+pDias+'&disp='+pDisp);
  const a=j.atual,b=j.anterior;
  const tot={};(j.totais||[]).forEach(x=>tot[x.tipo]=x.n);
  const dd={1:'Hoje (24 h)',7:'Últimos 7 dias',30:'Últimos 30 dias',90:'Últimos 90 dias'};
  let h='<div class="cl-top"><h1>Painel de decisões</h1></div><p class="cl-sub">Quantas pessoas chegam, quantas querem ir e onde desistem. Cada número vem com o período anterior ao lado.</p>';
  h+='<div class="pfil"><select id="pD">'+[1,7,30,90].map(d=>'<option value="'+d+'"'+(d===pDias?' selected':'')+'>'+dd[d]+'</option>').join('')+'</select><select id="pP"><option value="">Todos os aparelhos</option><option value="celular"'+(pDisp==='celular'?' selected':'')+'>Só celular</option><option value="desktop"'+(pDisp==='desktop'?' selected':'')+'>Só computador</option></select></div>';
  // alertas
  const al=[];
  const t1=taxa(a.concluiram||a.cadastros,a.visitantes),t0=taxa(b.concluiram||b.cadastros,b.visitantes);
  if(a.visitantes>=30&&b.visitantes>=30&&t1<t0*0.6)al.push(['alto','A conversão da lista de espera caiu: de '+fx(t0)+'% para '+fx(t1)+'% dos visitantes. Confira o formulário e o topo da página.']);
  if(a.visitantes>=30&&b.visitantes>0&&a.visitantes>=b.visitantes*2)al.push(['medio','Pico de visitas: '+a.visitantes+' contra '+b.visitantes+' no período anterior. Confira se o botão e o formulário funcionam.']);
  if(a.erros>=3)al.push(['alto',a.erros+' tentativas de cadastro com erro no formulário. Teste o envio no celular.']);
  al.push(['info','As suas visitas e as da Espanha (testes) não entram. O aparelho precisa ter aberto o site uma vez com ?semmedir. O filtro de rede interna do Analytics ainda não está ativo.']);
  h+=al.map(x=>'<div class="dica '+(x[0]==='alto'?'alto':x[0]==='medio'?'medio':'baixo')+'"><p>'+esc(x[1])+'</p></div>').join('');
  // bloco 1
  h+='<h3>Resultado</h3><div class="cl-grid">'+kp(a.cadastros,'Entraram na lista de espera',varp(a.cadastros,b.cadastros))+kp(tot.espera||0,'Total na lista de espera (desde o início)')+kp(a.visitantes?fx(taxa(a.cadastros,a.visitantes))+'%':'-','Visitantes que entram na lista')+kp(a.visitantes,'Visitantes',varp(a.visitantes,b.visitantes))+'</div>';
  h+='<p class="cl-sub" style="margin-top:8px">Ingressos vendidos, receita e vagas restantes aparecem aqui quando as vendas abrirem (as vendas ainda não abriram, por isso não mostramos “0 ingressos”).</p>';
  const pd=j.porDia||[];
  if(pd.length){const mx=Math.max(...pd.map(x=>x.n))||1;h+='<div class="cl-card" style="margin-top:12px"><h4>Cadastros por dia</h4>'+pd.map(x=>'<div class="cl-row"><span class="n">'+x.dia.slice(8)+'/'+x.dia.slice(5,7)+'</span><div class="b"><i style="width:'+Math.round(x.n/mx*100)+'%"></i></div><b>'+x.n+'</b></div>').join('')+'</div>';}
  // bloco 2 funil
  const et=[['Visitaram o site',a.visitantes,b.visitantes],['Viram a parte da lista de espera',a.viram,b.viram],['Começaram a preencher',a.comecaram,b.comecaram],['Concluíram o cadastro',a.concluiram,b.concluiram]];
  h+='<h3>Funil: onde desistem</h3><div class="cl-card"><table style="width:100%;font-size:13.5px"><tr><th>Etapa</th><th>Pessoas</th><th>% da etapa anterior</th><th>Perdidas</th><th>Período anterior</th></tr>'+et.map((e,i)=>{const p=i?et[i-1][1]:0;return '<tr><td>'+esc(e[0])+'</td><td><b>'+e[1]+'</b></td><td>'+(i?fx(taxa(e[1],p))+'%':'-')+'</td><td>'+(i?(p-e[1]>0?'−'+(p-e[1])+' ('+fx(taxa(p-e[1],p))+'%)':'0'):'-')+'</td><td>'+e[2]+'</td></tr>';}).join('')+'</table><p class="cl-sub" style="margin:8px 0 0">Também clicaram em “Entrar na lista de espera”: '+a.cliques+' pessoas. Cadastros salvos de fato: '+a.cadastros+'. Com poucas visitas, leia o número absoluto antes da porcentagem.</p></div>';
  // bloco 3 origem
  h+='<h3>De onde vem quem entra na lista</h3><div class="cl-card"><table style="width:100%;font-size:13.5px"><tr><th>Origem</th><th>Visitantes</th><th>Cadastros</th><th>Taxa</th></tr>'+((j.origens||[]).length?j.origens.map(o=>'<tr><td>'+esc(o.origem)+'</td><td>'+o.visitantes+'</td><td><b>'+o.cadastros+'</b></td><td>'+(o.visitantes?fx(taxa(o.cadastros,o.visitantes))+'%':'-')+'</td></tr>').join(''):'<tr><td colspan="4">Ainda sem dados.</td></tr>')+'</table><p class="cl-sub" style="margin:8px 0 0">Ordenado por cadastros. “direto” = link sem rastreio: use a aba Links (UTM) para criar links rastreados.</p></div>';
  // bloco 4 clarity
  const cl=await api('/admin/api/clarity');const u=cl.itens&&cl.itens[0];
  h+='<h3>Comportamento e fricção (Clarity)</h3><p class="cl-sub">Abra o Clarity para ver mapa de cliques, até onde rolam e gravações com problema, filtrando pela página inicial do site.</p><div class="pfil"><a class="cl-btn" target="_blank" rel="noopener" href="https://clarity.microsoft.com">Ver mapa de cliques</a><a class="cl-btn" target="_blank" rel="noopener" href="https://clarity.microsoft.com">Ver até onde rolam</a><a class="cl-btn" target="_blank" rel="noopener" href="https://clarity.microsoft.com">Ver gravações com fricção</a><button class="cl-btn" id="pGr">Gravações do painel</button></div>';
  h+=u?problemasCla(u.dados):'<div class="cl-vazio">Sem dados do Clarity ainda (os dados de teste foram ignorados).</div>';
  // bloco 5 patrocinio
  h+='<h3>Patrocínio (marcas, separado dos participantes)</h3><div class="cl-grid">'+kp(a.patVisitas,'Visitas à página de patrocínio',varp(a.patVisitas,b.patVisitas))+kp(a.patPropostas,'Pedidos de proposta enviados',varp(a.patPropostas,b.patPropostas))+kp(a.patWhats,'Cliques no WhatsApp comercial',varp(a.patWhats,b.patWhats))+kp(tot.marca||0,'Marcas cadastradas (desde o início)')+'</div>';
  if((j.patOrig||[]).length)h+='<div class="cl-card" style="margin-top:12px"><h4>Origem das visitas de marcas</h4>'+j.patOrig.map(x=>'<div class="cl-row"><span class="n">'+esc(x.r)+'</span><div class="b"><i style="width:'+Math.round(x.n/j.patOrig[0].n*100)+'%"></i></div><b>'+x.n+'</b></div>').join('')+'</div>';
  (document.getElementById('evC')||$('#t-pai')).innerHTML=h;
  $('#pD').onchange=e=>{pDias=Number(e.target.value);painel();};$('#pP').onchange=e=>{pDisp=e.target.value;painel();};
  $('#pGr').onclick=()=>document.querySelector('.tabs button[data-t="gra"]').click();
}
/* ---------- Cadastros ---------- */
let cadTipo='espera',cadBusca='';
function csvEsc(x){x=String(x==null?'':x);return '"'+x.split('"').join('""')+'"';}
const CAD_NOMES={espera:'Lista de espera',cpart:'Comentários dos participantes',cmarca:'Comentários das marcas',marca:'Marcas de patrocínio'};
function cadTabsHtml(c,pend){
  const nv=q=>q?' ('+q+(q===1?' novo':' novos')+')':'';const n=k=>k==='cpart'?nv(pend&&pend.part):k==='cmarca'?nv(pend&&pend.marca):' ('+((c[k]&&c[k].n)||0)+')';
  return '<div class="tabs" id="cdT">'+Object.keys(CAD_NOMES).map(k=>'<button data-t="'+k+'" class="'+(k===cadTipo?'on':'')+'">'+CAD_NOMES[k]+n(k)+'</button>').join('')+'</div>';
}
function ligaCadTabs(){$('#cdT').querySelectorAll('button').forEach(b=>b.onclick=()=>{cadTipo=b.dataset.t;cadBusca='';cadastros();});}
async function cadastros(){
  if(cadTipo==='cpart'||cadTipo==='cmarca'){return comentarios();}
  if(cadTipo!=='espera'&&cadTipo!=='marca')cadTipo='espera';
  const j=await api('/admin/api/cadastros?t='+cadTipo);
  const c={};(j.contagem||[]).forEach(x=>c[x.tipo]=x);
  let h='<div class="cl-top"><h1>Cadastros</h1></div><p class="cl-sub">Os cadastros feitos no site chegam aqui. Dados pessoais: não compartilhe esta tela.</p>';
  h+=cadTabsHtml(c,window.__pendCom);
  const cc=c[cadTipo]||{n:0,hoje:0,sete:0};
  h+='<div class="cl-grid">'+kp(cc.n,'Total')+kp(cc.hoje||0,'Nas últimas 24 h')+kp(cc.sete||0,'Nos últimos 7 dias')+'</div>';
  const itens=j.itens.filter(x=>!cadBusca||(x.nome+' '+x.email+' '+x.whats).toLowerCase().includes(cadBusca.toLowerCase()));
  h+='<div class="pfil" style="margin-top:12px"><input id="cdB" placeholder="Buscar por nome, e-mail ou WhatsApp" value="'+esc(cadBusca)+'" style="padding:8px;border:1px solid #d9c4bd;border-radius:8px;min-width:260px"><button class="cl-btn" id="cdE">Copiar e-mails</button><button class="cl-btn pri" id="cdC">Baixar planilha (CSV)</button></div>';
  if(!itens.length)h+='<div class="vazio">Nenhum cadastro aqui ainda.</div>';
  else h+='<div class="card" style="padding:0;overflow:auto"><table class="gr-t"><tr><th>Quando</th><th>Nome</th><th>E-mail</th><th>WhatsApp</th>'+(cadTipo==='marca'?'<th>Marca / cota</th>':'')+'<th>Origem</th><th>Aparelho</th><th></th></tr>'+itens.map(x=>{let ex={};try{ex=x.extra?JSON.parse(x.extra):{};}catch(e){}return '<tr><td>'+esc(new Date(x.ts).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</td><td>'+esc(x.nome)+'</td><td>'+esc(x.email)+'</td><td>'+esc(x.whats)+'</td>'+(cadTipo==='marca'?'<td>'+esc((ex.marca||'(sem marca)')+(ex.cota?' · '+ex.cota:''))+'<br><small style="color:#605e5c">'+esc((ex.razao?ex.razao+' · ':'')+(ex.cnpj?'CNPJ '+ex.cnpj:'')+(ex.situacao?' · '+ex.situacao:'')+(ex.verificado==='nao'?' · não conferido na Receita':''))+'</small></td>':'')+'<td>'+esc(x.origem||'direto')+'</td><td>'+esc(x.disp)+'</td><td><button class="btn ruim" data-id="'+x.id+'" style="padding:5px 10px">Apagar</button></td></tr>';}).join('')+'</table></div>';
  $('#t-cad').innerHTML=h;
  ligaCadTabs();
  $('#cdB').onchange=e=>{cadBusca=e.target.value;cadastros();};
  $('#cdE').onclick=async()=>{try{await navigator.clipboard.writeText(itens.map(x=>x.email).join(', '));$('#cdE').textContent='Copiado!';}catch(e){$('#cdE').textContent='Não consegui copiar';}};
  $('#cdC').onclick=()=>{const nl=String.fromCharCode(13,10);const lin=[['Data','Nome','E-mail','WhatsApp','Origem','UTM','Aparelho','Cidade','Detalhes'].map(csvEsc).join(';')].concat(itens.map(x=>[new Date(x.ts).toLocaleString('pt-BR'),x.nome,x.email,x.whats,x.origem,x.utm,x.disp,x.cidade,x.extra].map(csvEsc).join(';')));const bl=new Blob([String.fromCharCode(65279)+lin.join(nl)],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(bl);a.download='cadastros-'+cadTipo+'.csv';a.click();};
  $('#t-cad').querySelectorAll('button[data-id]').forEach(b=>b.onclick=async()=>{if(!confirm('Apagar este cadastro de vez?'))return;await api('/admin/api/cadastros/'+b.dataset.id,{method:'POST'});cadastros();});
}
/* ---------- Links com UTM ---------- */
const PRESETS_UTM={bio:['instagram','bio','Link da bio do Instagram'],stories:['instagram','stories','Stories do Instagram'],feed:['instagram','post','Post no feed do Instagram'],whatsapp:['whatsapp','mensagem','Mensagem de WhatsApp'],anuncio:['instagram','cpc','Anúncio pago'],email:['email','newsletter','E-mail']};
function slug(t){const n=String(t||'').normalize('NFD');let o='';for(const ch of n){const c=ch.charCodeAt(0);if(c>=768&&c<=879)continue;o+=ch;}o=o.toLowerCase();let r='',ult='';for(const ch of o){const ok=(ch>='a'&&ch<='z')||(ch>='0'&&ch<='9');const x=ok?ch:'-';if(x==='-'&&ult==='-')continue;r+=x;ult=x;}return r.split('-').filter(Boolean).join('-');}
function utmPage(){
  $('#t-utm').innerHTML='<div class="cl-top"><h1>Links de divulgação</h1></div><p class="cl-sub">Crie um link curto para cada divulgação. Quando alguém entrar por ele, o painel mostra de onde a pessoa veio, e assim você descobre o que trouxe mais gente.</p>'+
  '<div class="card"><div class="pfil"><label>Onde vai divulgar<br><select id="uP">'+Object.keys(PRESETS_UTM).map(k=>'<option value="'+k+'">'+PRESETS_UTM[k][2]+'</option>').join('')+'</select></label><label>Quem vai divulgar<br><select id="uQ"><option value="marca">Marca</option><option value="influenciador">Influenciador</option></select></label><label id="uNl">Nome<br><input id="uS" placeholder="ex.: allwell" style="padding:8px;border:1px solid #d9c4bd;border-radius:8px;min-width:220px"></label></div>'+
  '<p class="cl-sub" style="margin-bottom:6px">Seu link curto, pronto para copiar:</p><input id="uR" readonly style="width:100%;padding:12px;border:1px solid #d9c4bd;border-radius:8px;font:inherit;font-size:16px;font-weight:600"><div class="pfil" style="margin-top:8px"><button class="cl-btn pri" id="uCp">Copiar link</button></div><details style="margin-top:8px"><summary style="cursor:pointer;font-size:12.5px;color:#605e5c">Ver o link completo (faz exatamente a mesma coisa)</summary><textarea id="uL" readonly rows="3" style="width:100%;margin-top:6px;padding:10px;border:1px solid #d9c4bd;border-radius:8px;font:inherit;font-size:12px"></textarea></details></div>'+
  '<p class="cl-sub">Dica: use sempre o mesmo nome para a mesma pessoa ou marca, escrito sem acento. Nunca use dados pessoais no nome.</p>';
  const CURTO={bio:'bio',stories:'story',feed:'feed',whatsapp:'zap',anuncio:'ads',email:'mail'};
  const gera=()=>{const k=$('#uP').value;const p=PRESETS_UTM[k];const q=$('#uQ').value;const nome=slug($('#uS').value);const src=nome||'sem-nome';const u=['utm_source='+src,'utm_medium='+p[1],'utm_campaign=soul-clube-delas-2027-02','utm_content='+q];$('#uL').value='https://soulexperience.vivasso.com.br/?'+u.join('&');$('#uR').value='https://soulexperience.vivasso.com.br/'+CURTO[k]+'/'+(nome?'?'+nome+'.'+q:'');};
  ['uP','uQ','uS'].forEach(i=>{$('#'+i).oninput=gera;$('#'+i).onchange=gera;});gera();
  $('#uCp').onclick=async()=>{try{await navigator.clipboard.writeText($('#uR').value);$('#uCp').textContent='Copiado!';}catch(e){$('#uR').select();}};$('#uR').onclick=()=>$('#uR').select();
}
(async()=>{try{$('#app').hidden=false;if(!(await iniciaUsuario()))return;const pc=EU.papel==='leitor'?{}:await api('/admin/api/comentarios?s=pendente');window.__pendCom=pc.pend||{};const np=((pc.contagem||[]).find(x=>x.status==='pendente')||{}).n;if(np)$('#nPend').textContent='('+np+')';const pb=[...document.querySelectorAll('#mtabs button')].find(b=>!b.hidden&&b.dataset.t!=='eu');if(Array.isArray(EU.abas)&&EU.papel!=='admin'&&pb)pb.click();else ABRE.pai();}catch(e){mostraLogin();}})();
</script><script>/*EVENTO_JS*/</script></body></html>`;
