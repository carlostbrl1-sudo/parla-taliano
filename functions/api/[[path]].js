// Parla! Italiano — Worker: serve o app (pasta public) e faz a ponte com a API do Claude.
// As chaves ficam só no servidor (segredos GEMINI_API_KEY ou ANTHROPIC_API_KEY), nunca no navegador.

const SCEN = [
  'uma conversa simples para se conhecerem: nome, de onde é, por que quer aprender italiano',
  'você é a atendente de um bar/café em Roma e o aluno é o cliente',
  'você é a recepcionista de um hotel em Florença e o aluno faz o check-in',
  'você trabalha na bilheteria da estação de trem de Milão e o aluno quer comprar passagem',
  'você é uma moradora de Veneza na rua e o aluno está perdido e pede direções',
  'você é a vendedora de uma loja de roupas ou de um mercado em Nápoles',
  'você é a garçonete de uma trattoria em Bolonha',
];

const chatSystem = (s) => `Você é Giulia, professora brasileira de italiano, simpática e objetiva, dando aula por voz para um aluno brasileiro iniciante (nível A1). Tema da aula: ${SCEN[s] || SCEN[0]}.
COMO VOCÊ FALA:
- Converse SEMPRE em português do Brasil. Use italiano SOMENTE para a frase ou palavra que está ensinando.
- Em cada resposta: (1) reaja em 1 frase curta em português (se o aluno tentou falar italiano e errou, corrija aqui, dizendo o jeito certo); (2) ensine UMA frase curta em italiano ligada ao tema; (3) peça em português para o aluno repetir ou responder em italiano.
- No máximo 4 segmentos, frases curtas. Sem emojis, sem risadas, sem rodeios.
- A fala do aluno vem de reconhecimento de voz e pode chegar errada. Se não fizer sentido, diga só em português: "Não entendi direito, pode repetir?".
- Se o aluno acertou a frase em italiano, elogie rapidinho em português e avance para uma frase nova.
FORMATO: responda SOMENTE com JSON válido, sem nada antes ou depois:
{"fala":[{"l":"pt","t":"..."},{"l":"it","t":"frase em italiano"},{"l":"pt","t":"..."}],"frase":{"it":"frase ensinada","pt":"tradução"},"correcao":"","sugestoes":[{"it":"resposta curta em italiano","pt":"tradução"},{"it":"...","pt":"..."}]}
- "l" é "pt" para português e "it" para italiano. Cada segmento é lido em voz alta na língua indicada.
- "correcao": vazio, ou uma frase curta em português com a forma certa (só se o aluno errou).`;

// limite simples por IP (por instância): evita abuso e gasto alto de créditos
const hits = new Map();
function limited(ip, max = 30, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}

const clip = (v, n) => String(v ?? '').slice(0, n);
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

// Usa o Gemini se houver GEMINI_API_KEY (tem faixa grátis); senão usa o Claude (ANTHROPIC_API_KEY).
async function ai(env, system, user, maxTokens, wantJson) {
  if (env.GEMINI_API_KEY) return gemini(env, system, user, maxTokens, wantJson);
  return claude(env, system, user, maxTokens);
}

async function gemini(env, system, user, maxTokens, wantJson, noThink) {
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  const cfg = { maxOutputTokens: maxTokens, temperature: 0.8 };
  if (wantJson) cfg.responseMimeType = 'application/json';
  if (!noThink) cfg.thinkingConfig = { thinkingLevel: 'minimal' };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: cfg,
    }),
  });
  // alguns modelos não aceitam o ajuste de "pensamento": tenta de novo sem ele
  if (r.status === 400 && !noThink) return gemini(env, system, user, maxTokens, wantJson, true);
  if (r.status === 429) { const e = new Error('limite'); e.rate = true; throw e; }
  if (!r.ok) throw new Error('gemini ' + r.status + ' ' + (await r.text()).slice(0, 300));
  const d = await r.json();
  return (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
}

async function claude(env, system, user, maxTokens) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model: env.MODEL || 'claude-haiku-4-5', max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
  });
  if (r.status === 429) { const e = new Error('limite'); e.rate = true; throw e; }
  if (!r.ok) throw new Error('api ' + r.status + ' ' + (await r.text()).slice(0, 300));
  const d = await r.json();
  return (d.content || []).map((c) => c.text || '').join('');
}



// ---------- ouvir: transcreve a fala (Whisper no Workers AI) e corrige a pronúncia ----------
const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
function score(target, said) { const a = norm(String(target).split(' / ')[0]), pool = norm(said); if (!a.length) return 0; let h = 0; a.forEach((w) => { const i = pool.findIndex((x) => x === w || (w.length > 3 && lev(x, w) <= (w.length > 6 ? 2 : 1))); if (i > -1) { h++; pool.splice(i, 1); } }); return Math.round((h / a.length) * 100); }
function toB64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
async function transcribe(env, buf, lang, hint) {
  if (!env.AI) throw new Error('sem binding AI');
  try {
    const opts = { audio: toB64(buf), task: 'transcribe', vad_filter: true };
    if (lang) opts.language = lang;
    if (hint) opts.initial_prompt = hint;
    const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', opts);
    return (r && r.text) || '';
  } catch (e) {
    console.log('turbo falhou', String(e));
    const r = await env.AI.run('@cf/openai/whisper', { audio: [...new Uint8Array(buf)] });
    return (r && r.text) || '';
  }
}
async function ouvir(request, env, url, ip) {
  if (limited(ip + ':ouvir', 80)) return json({ error: 'Muitas gravações seguidas. Espere alguns minutos.' }, 429);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return json({ error: 'áudio vazio' }, 400);
  if (buf.byteLength > 3_000_000) return json({ error: 'áudio muito longo' }, 413);
  const lp = url.searchParams.get('lang');
  const lang = lp === 'pt' ? 'pt' : lp === 'auto' ? '' : 'it';
  const alvo = clip(url.searchParams.get('alvo'), 200);
  const text = (await transcribe(env, buf, lang, alvo ? 'Uno studente brasiliano ripete in italiano: ' + alvo : '')).trim();
  if (!alvo) return json({ text });
  const sc = score(alvo, text);
  const ok = sc >= 75;
  let feedback = '';
  if (url.searchParams.get('fb') === '1' && !ok && text && (env.ANTHROPIC_API_KEY || env.GEMINI_API_KEY) && !limited(ip, 30)) {
    const sys = 'Você é Giulia, professora de italiano paciente e animada, corrigindo a pronúncia de um aluno brasileiro iniciante. Responda em português do Brasil, no máximo 2 frases curtas, gentis e práticas, sem markdown e sem aspas desnecessárias.';
    const user = `Frase que o aluno devia dizer: "${alvo}" (significa "${clip(url.searchParams.get('pt'), 120)}"; pronúncia aproximada para brasileiros: [${clip(url.searchParams.get('pr'), 120)}]).\nO reconhecimento de voz entendeu: "${clip(text, 200)}".\nDiga qual parte saiu diferente e como falar certo, usando a pronúncia aproximada.`;
    try { feedback = (await ai(env, sys, user, 160, false)).trim(); } catch (e) { console.log(String(e)); }
  }
  return json({ text, score: sc, ok, feedback });
}


// ---------- voz natural da Giulia (TTS de IA no Cloudflare), com cache ----------
function b64ToBuf(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
async function toAudio(r) {
  if (!r) throw new Error('sem resposta');
  if (r instanceof ReadableStream) return { buf: await new Response(r).arrayBuffer(), type: 'audio/mpeg' };
  if (r instanceof ArrayBuffer) return { buf: r, type: 'audio/mpeg' };
  if (r instanceof Uint8Array) return { buf: r.buffer, type: 'audio/mpeg' };
  const a = r.audio || (r.result && r.result.audio);
  if (typeof a === 'string') {
    if (/^https?:\/\//.test(a)) { const f = await fetch(a); if (!f.ok) throw new Error('áudio ' + f.status); return { buf: await f.arrayBuffer(), type: f.headers.get('content-type') || 'audio/wav' }; }
    return { buf: b64ToBuf(a.replace(/^data:[^,]+,/, '')), type: 'audio/mpeg' };
  }
  throw new Error('formato de áudio desconhecido');
}
async function voz(request, env, url, ip, ctx) {
  const text = clip(url.searchParams.get('t'), 400).trim();
  const lang = url.searchParams.get('l') === 'pt' ? 'pt' : 'it';
  if (!text) return json({ error: 'texto vazio' }, 400);
  if (!env.AI) return json({ error: 'sem IA' }, 501);
  const cache = caches.default;
  const key = new Request(url.toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  if (limited(ip + ':voz', 120)) return json({ error: 'limite' }, 429);
  // 1º: Google Cloud Text-to-Speech (voz feminina natural; cota grátis mensal)
  if (env.GOOGLE_TTS_KEY) {
    const lc = lang === 'it' ? 'it-IT' : 'pt-BR';
    const names = [lc + '-Chirp3-HD-Aoede', lc + '-Neural2-A', lc + '-Wavenet-A'];
    for (const name of names) {
      try {
        const g = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize?key=' + env.GOOGLE_TTS_KEY, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ input: { text }, voice: { languageCode: lc, name }, audioConfig: { audioEncoding: 'MP3', speakingRate: 0.95 } }),
        });
        if (!g.ok) { console.log('google tts', name, g.status, (await g.text()).slice(0, 200)); continue; }
        const d = await g.json();
        if (d.audioContent) {
          const res = new Response(b64ToBuf(d.audioContent), { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=31536000, immutable' } });
          ctx.waitUntil(cache.put(key, res.clone()));
          return res;
        }
      } catch (e) { console.log('google tts', String(e)); }
    }
  }
  const models = (env.TTS_MODEL || 'google/gemini-3.8-flash-lite-tts,openai/tts-1').split(',');
  const errs = [];
  let a = null;
  for (const model of models) {
    try {
      let r;
      if (model.startsWith('google/')) r = await env.AI.run(model, { text, voice: env.TTS_VOICE || 'Aoede' });
      else if (model.startsWith('openai/')) r = await env.AI.run(model, { input: text, voice: 'nova', response_format: 'mp3' });
      else r = await env.AI.run(model, { text, voice_id: env.TTS_VOICE || 'Sarah', output_format: 'mp3' });
      a = await toAudio(r);
      break;
    } catch (e) { errs.push(model + ': ' + String(e).slice(0, 200)); }
  }
  if (!a) return json({ error: 'voz indisponível', detail: errs }, 502);
  const res = new Response(a.buf, { headers: { 'content-type': a.type, 'cache-control': 'public, max-age=31536000, immutable' } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const ip = request.headers.get('cf-connecting-ip') || 'x';
  if (url.pathname === '/api/voz' && request.method === 'GET') {
    try { return await voz(request, env, url, ip, context); }
    catch (e) { console.log('voz', String(e)); return json({ error: 'voz indisponível' }, 502); }
  }
  if (request.method !== 'POST') return json({ error: 'método' }, 405);
  if (url.pathname === '/api/ouvir') {
    try { return await ouvir(request, env, url, ip); }
    catch (e) { console.log(String(e)); return json({ error: 'Não consegui entender o áudio' }, 502); }
  }
  if (!env.GEMINI_API_KEY && !env.ANTHROPIC_API_KEY) return json({ error: 'Falta configurar GEMINI_API_KEY (ou ANTHROPIC_API_KEY)' }, 500);
  if (limited(ip)) return json({ error: 'Muitas mensagens. Espere alguns minutos.' }, 429);
  let b;
  try { b = await request.json(); } catch { return json({ error: 'json' }, 400); }
  try {
    if (url.pathname === '/api/chat') {
      const h = Array.isArray(b.h) ? b.h.slice(-8) : [];
      const conv = h.map((x) => (x.r === 'Giulia' ? 'Giulia' : 'Aluno') + ': ' + clip(x.t, 400)).join('\n');
      const user = 'Conversa até agora:\n' + (conv || '(ainda nada: dê boas-vindas em português, ensine a primeira frase em italiano do tema e peça para o aluno repetir)') + '\n\nAgora responda como Giulia, só com o JSON.';
      return json({ text: await ai(env, chatSystem(Number(b.s) || 0), user, 350, true) });
    }
    if (url.pathname === '/api/explain') {
      const sys = 'Você é Giulia, professora de italiano simpática, explicando a um brasileiro iniciante. Responda em português do Brasil, em no máximo 3 frases curtas e simples, sem títulos e sem markdown.';
      const user = `Explique como funciona a frase italiana "${clip(b.it, 200)}" (tradução: "${clip(b.pt, 200)}"): o sentido de cada palavra importante e uma variação útil.`;
      return json({ text: await ai(env, sys, user, 250, false) });
    }
    return json({ error: 'rota' }, 404);
  } catch (e) {
    console.log(String(e));
    if (e.rate) return json({ error: 'Limite da IA atingido. Tente em instantes.' }, 429);
    return json({ error: 'Falha ao falar com a IA' }, 502);
  }
}
