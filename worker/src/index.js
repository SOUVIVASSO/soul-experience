/* Soul Experience: comentarios com aprovacao + medicao de acessos + painel de admin.
   Cloudflare Worker + D1. Segredo: ADMIN_PASSWORD (wrangler secret put ADMIN_PASSWORD). */

const ORIGENS = [
  'https://soulexperience.vivasso.com.br',
  'http://localhost:8765',
];
const EDICOES = ['1ª edição · Pérola Tropical', '2ª edição · Circuito das Estações', 'Ainda não participei'];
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
function limpa(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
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

/* ---------- sessao do admin (cookie assinado) ---------- */
async function criaToken(env) {
  const exp = Date.now() + 12 * 3600 * 1000;
  const sig = await hmac(env.ADMIN_PASSWORD + '|sessao', String(exp));
  return exp + '.' + sig;
}
async function tokenValido(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const c = req.headers.get('Cookie') || '';
  const m = c.match(/(?:^|;\s*)adm=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const esperado = await hmac(env.ADMIN_PASSWORD + '|sessao', exp);
  return igual(esperado, sig);
}

/* ---------- Microsoft Clarity (Data Export API) ---------- */
async function buscaClarity(env) {
  if (!env.CLARITY_TOKEN) return { ok: false, erro: 'Token do Clarity não configurado.' };
  const r = await fetch('https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1', {
    headers: { Authorization: 'Bearer ' + env.CLARITY_TOKEN, 'Content-Type': 'application/json' },
  });
  if (!r.ok) return { ok: false, erro: 'Clarity respondeu ' + r.status + (r.status === 429 ? ' (limite diário de consultas)' : '') };
  const dados = await r.json();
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
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    try {
      /* ======== publico ======== */
      if (p === '/api/comentarios' && req.method === 'GET') {
        const r = await env.DB.prepare("SELECT nome, edicao, texto FROM comentarios WHERE status='aprovado' ORDER BY criado DESC LIMIT 60").all();
        return json(req, { itens: r.results || [] }, 200, { 'Cache-Control': 'public, max-age=60' });
      }

      if (p === '/api/comentario' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (b.site) return json(req, { ok: true }); // isca anti-robo
        const nome = limpa(b.nome, 60);
        const edicao = limpa(b.edicao, 60);
        const texto = limpa(b.texto, 600);
        if (nome.length < 2) return json(req, { erro: 'Digite seu nome.' }, 400);
        if (!EDICOES.includes(edicao)) return json(req, { erro: 'Escolha a edição.' }, 400);
        if (texto.length < 10) return json(req, { erro: 'Escreva um pouco mais no comentário.' }, 400);
        const chave = 'c:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 3, 3600000))) return json(req, { erro: 'Muitos envios. Tente de novo mais tarde.' }, 429);
        await env.DB.prepare("INSERT INTO comentarios (nome, edicao, texto, status, criado) VALUES (?,?,?, 'pendente', ?)").bind(nome, edicao, texto, Date.now()).run();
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
        const cidade = (req.cf && req.cf.city) || '';
        const disp = limpa(b.d, 10);
        const ref = limpa(b.ref, 80);
        const stmts = itens
          .map((e) => ({ tipo: limpa(e.t, 10), rotulo: limpa(e.r, 60), caminho: limpa(e.c, 80), dur: Math.min(Math.max(parseInt(e.d, 10) || 0, 0), 1800000) }))
          .filter((e) => ['pv', 'secao', 'clique', 'tempo'].includes(e.tipo))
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

      /* ======== admin ======== */
      if (p === '/admin' || p === '/admin/') {
        return new Response(PAINEL, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' } });
      }

      if (p === '/admin/login' && req.method === 'POST') {
        if (!env.ADMIN_PASSWORD) return json(req, { erro: 'Senha de admin não configurada.' }, 500);
        const chave = 'l:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 8, 900000))) return json(req, { erro: 'Muitas tentativas. Espere alguns minutos.' }, 429);
        const b = await req.json().catch(() => ({}));
        const a = await sha(String(b.senha || ''));
        const z = await sha(env.ADMIN_PASSWORD);
        if (!igual(a, z)) return json(req, { erro: 'Senha incorreta.' }, 401);
        const t = await criaToken(env);
        return json(req, { ok: true }, 200, { 'Set-Cookie': `adm=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200` });
      }
      if (p === '/admin/sair' && req.method === 'POST') {
        return json(req, { ok: true }, 200, { 'Set-Cookie': 'adm=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
      }

      if (p.startsWith('/admin/api/')) {
        if (!(await tokenValido(req, env))) return json(req, { erro: 'Não autorizado.' }, 401);

        if (p === '/admin/api/comentarios' && req.method === 'GET') {
          const st = ['pendente', 'aprovado', 'rejeitado'].includes(url.searchParams.get('s')) ? url.searchParams.get('s') : 'pendente';
          const r = await env.DB.prepare('SELECT id, nome, edicao, texto, status, criado FROM comentarios WHERE status=? ORDER BY criado DESC LIMIT 200').bind(st).all();
          const c = await env.DB.prepare('SELECT status, COUNT(*) n FROM comentarios GROUP BY status').all();
          return json(req, { itens: r.results || [], contagem: c.results || [] });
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

        if (p === '/admin/api/ga' && req.method === 'GET') {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS ga (id INTEGER PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
          const r = await env.DB.prepare('SELECT json, criado FROM ga WHERE id=1').first();
          return json(req, { configurado: !!env.GA_SERVICE_ACCOUNT, dados: r ? JSON.parse(r.json) : null, criado: r ? r.criado : 0 });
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
          const r = await env.DB.prepare('SELECT dados FROM gravacoes_partes WHERE gid=? ORDER BY seq').bind(mg[1]).all();
          const eventos = [];
          for (const x of r.results || []) {
            try { for (const e of JSON.parse(await descomprime(deB64(x.dados)))) eventos.push(e); } catch (e) {}
          }
          eventos.sort((a, b) => a.timestamp - b.timestamp);
          return json(req, { eventos });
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
<meta name="robots" content="noindex,nofollow"><title>Admin · Soul Experience</title>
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
#login{max-width:340px;margin:12vh auto;text-align:center}#login input{width:100%;padding:12px;border:1px solid #d9c4bd;border-radius:10px;font:inherit;margin:10px 0}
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
#t-dic,#t-gra{font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#323130}
#t-dic .cl-top,#t-gra .cl-top{display:flex;margin-bottom:6px}#t-dic h1,#t-gra h1{font-size:20px;font-weight:600;margin:0;color:#201f1e}
#t-dic .cl-sub,#t-gra .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}
.dica{background:#fff;border:1px solid #e1dfdd;border-left:5px solid #8a8886;border-radius:4px;padding:12px 16px;margin-bottom:12px}.dica.alto{border-left-color:#d13438}.dica.medio{border-left-color:#f7630c}.dica.baixo{border-left-color:#0078d4}.dica h4{margin:4px 0 6px;font-size:15px}.dica p{margin:4px 0;font-size:13.5px}.dica .d{color:#605e5c}.dica .tag{font-size:11px;font-weight:700;text-transform:uppercase;color:#605e5c}
.gr-t th{font-size:12px;color:#605e5c;padding:8px}.gr-t td{padding:8px;font-size:13px;vertical-align:middle}.gr-t .btn{padding:6px 12px}
.selo{display:inline-block;font-size:11px;border-radius:10px;padding:2px 8px;margin:0 4px 2px 0;background:#edebe9}.selo.r{background:#fde7e9;color:#a4262c}.selo.m{background:#fff4ce;color:#835b00}
.gr-box{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:12px;margin-bottom:14px;overflow:auto}.gr-top{display:flex;gap:8px;align-items:center;margin-bottom:10px}.gr-top b{flex:1;font-size:14px}#grPl{display:flex;justify-content:center}
#t-cla .cl-vazio{padding:14px;background:#fff;border:1px solid #e1dfdd;border-radius:4px;color:#605e5c}

</style></head><body>
<div id="login" class="card" hidden><h2>Admin · Soul Experience</h2><input id="senha" type="password" placeholder="Senha" autocomplete="current-password"><div id="erro"></div><button class="btn" id="entrar">Entrar</button></div>
<div id="app" hidden>
<header><h1>Admin · Soul Experience</h1><span id="agora" style="font-size:13px"></span><button id="sair">Sair</button></header>
<main>
<div class="tabs"><button data-t="com" class="on">Comentários <span id="nPend"></span></button><button data-t="acc">Acessos</button><button data-t="cla">Clarity</button><button data-t="dic">Dicas</button><button data-t="gra">Gravações</button><button data-t="bal">Balanço</button></div>
<section id="t-com"></section><section id="t-acc" hidden></section><section id="t-cla" hidden></section><section id="t-dic" hidden></section><section id="t-gra" hidden></section><section id="t-bal" hidden></section>
</main></div>
<script>
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(u,o){const r=await fetch(u,Object.assign({credentials:'same-origin'},o||{}));if(r.status===401){mostraLogin();throw new Error('401');}return r.json();}
function mostraLogin(){$('#app').hidden=true;$('#login').hidden=false;}
$('#entrar').onclick=async()=>{const r=await fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({senha:$('#senha').value})});const j=await r.json();if(j.ok){location.reload();}else $('#erro').textContent=j.erro||'Erro';};
$('#senha').onkeydown=e=>{if(e.key==='Enter')$('#entrar').click();};
$('#sair').onclick=async()=>{await fetch('/admin/sair',{method:'POST'});location.reload();};
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));$('#t-com').hidden=b.dataset.t!=='com';$('#t-acc').hidden=b.dataset.t!=='acc';$('#t-cla').hidden=b.dataset.t!=='cla';$('#t-dic').hidden=b.dataset.t!=='dic';$('#t-gra').hidden=b.dataset.t!=='gra';$('#t-bal').hidden=b.dataset.t!=='bal';if(b.dataset.t==='acc')acessos();else if(b.dataset.t==='cla')clarity();else if(b.dataset.t==='dic')dicas();else if(b.dataset.t==='gra')gravacoes();else if(b.dataset.t==='bal')balanco();else comentarios();});
let filtro='pendente';
async function comentarios(){
  const j=await api('/admin/api/comentarios?s='+filtro);
  const c=Object.fromEntries((j.contagem||[]).map(x=>[x.status,x.n]));
  $('#nPend').textContent=c.pendente?'('+c.pendente+')':'';
  let h='<div class="tabs">'+['pendente','aprovado','rejeitado'].map(s=>'<button data-s="'+s+'" class="'+(s===filtro?'on':'')+'">'+({pendente:'Pendentes',aprovado:'Aprovados',rejeitado:'Rejeitados'}[s])+' ('+(c[s]||0)+')</button>').join('')+'</div>';
  if(!j.itens.length)h+='<div class="vazio">Nenhum comentário aqui.</div>';
  j.itens.forEach(x=>{h+='<div class="card com" data-id="'+x.id+'"><small>'+esc(new Date(x.criado).toLocaleString('pt-BR'))+' · '+esc(x.edicao)+'</small><input class="n" value="'+esc(x.nome)+'"><textarea class="t" rows="3">'+esc(x.texto)+'</textarea><div class="acoes">'+
    (x.status!=='aprovado'?'<button class="btn" data-a="aprovar">Aprovar e publicar</button>':'<button class="btn sec" data-a="pendente">Tirar do ar</button>')+
    '<button class="btn sec" data-a="editar">Salvar edição</button>'+(x.status!=='rejeitado'?'<button class="btn sec" data-a="rejeitar">Rejeitar</button>':'')+'<button class="btn ruim" data-a="apagar">Apagar</button></div></div>';});
  $('#t-com').innerHTML=h;
  $('#t-com').querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{filtro=b.dataset.s;comentarios();});
  $('#t-com').querySelectorAll('.card .acoes button').forEach(b=>b.onclick=async()=>{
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
  let h='<div class="cl-top"><h1>Gravações de sessão</h1></div><p class="cl-sub">Gravamos cerca de 30% das visitas (campos de texto são mascarados). As gravações são apagadas sozinhas depois de 15 dias. Para não gravar a sua própria visita, abra o site uma vez com ?semmedir.</p>';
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
(async()=>{try{await api('/admin/api/comentarios?s=pendente');$('#app').hidden=false;comentarios();}catch(e){mostraLogin();}})();
</script></body></html>`;
