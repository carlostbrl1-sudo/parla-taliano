// Parla! Italiano — Worker: serve o app (pasta public) e faz a ponte com a API do Claude.
// A chave da API fica só no servidor (segredo ANTHROPIC_API_KEY), nunca no navegador.

const SCEN = [
  'uma conversa simples para se conhecerem: nome, de onde é, por que quer aprender italiano',
  'você é a atendente de um bar/café em Roma e o aluno é o cliente',
  'você é a recepcionista de um hotel em Florença e o aluno faz o check-in',
  'você trabalha na bilheteria da estação de trem de Milão e o aluno quer comprar passagem',
  'você é uma moradora de Veneza na rua e o aluno está perdido e pede direções',
  'você é a vendedora de uma loja de roupas ou de um mercado em Nápoles',
  'você é a garçonete de uma trattoria em Bolonha',
];

const chatSystem = (s) => `Você é Giulia, professora de italiano de Roma, simpática, paciente e bem-humorada, conversando com um aluno brasileiro iniciante (nível A1/A2). Situação de role-play: ${SCEN[s] || SCEN[0]}.
Regras:
- Fale em italiano MUITO simples: no máximo 2 frases curtas por vez, vocabulário de viagem, e sempre termine com uma pergunta ou convite para o aluno responder.
- Se o aluno escrever em português, ajude-o: mostre como dizer aquilo em italiano e continue a cena.
- Se a última mensagem do aluno em italiano tiver erro, corrija com carinho em "correcao" (em português, curto, com a forma certa). Se estiver certa, deixe "correcao" vazio e elogie de leve na fala.
- Nunca saia do papel de professora de italiano; se pedirem outra coisa, volte gentilmente para a aula.
- Responda SOMENTE com um JSON válido, sem nada antes ou depois, neste formato:
{"it":"sua fala em italiano","pt":"tradução em português do Brasil","correcao":"","dica":"uma dica curta em português sobre uma palavra ou costume italiano, ou vazio","sugestoes":[{"it":"resposta possível do aluno em italiano","pt":"tradução"},{"it":"outra resposta possível","pt":"tradução"}]}`;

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

async function claude(env, system, messages, maxTokens) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model: env.MODEL || 'claude-haiku-4-5', max_tokens: maxTokens, system, messages }),
  });
  if (!r.ok) throw new Error('api ' + r.status + ' ' + (await r.text()).slice(0, 300));
  const d = await r.json();
  return (d.content || []).map((c) => c.text || '').join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return json({ error: 'método' }, 405);
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'Falta configurar ANTHROPIC_API_KEY' }, 500);

    const ip = request.headers.get('cf-connecting-ip') || 'x';
    if (limited(ip)) return json({ error: 'Muitas mensagens. Espere alguns minutos.' }, 429);

    let b;
    try { b = await request.json(); } catch { return json({ error: 'json' }, 400); }

    try {
      if (url.pathname === '/api/chat') {
        const h = Array.isArray(b.h) ? b.h.slice(-12) : [];
        const conv = h.map((x) => (x.r === 'Giulia' ? 'Giulia' : 'Aluno') + ': ' + clip(x.t, 400)).join('\n');
        const user = 'Conversa até agora:\n' + (conv || '(ainda nada: comece a cena com uma saudação e uma pergunta simples)') + '\n\nAgora responda como Giulia, só com o JSON.';
        const text = await claude(env, chatSystem(Number(b.s) || 0), [{ role: 'user', content: user }], 400);
        return json({ text });
      }
      if (url.pathname === '/api/explain') {
        const sys = 'Você é Giulia, professora de italiano simpática, explicando a um brasileiro iniciante. Responda em português do Brasil, em no máximo 3 frases curtas e simples, sem títulos e sem markdown.';
        const user = `Explique como funciona a frase italiana "${clip(b.it, 200)}" (tradução: "${clip(b.pt, 200)}"): o sentido de cada palavra importante e uma variação útil.`;
        const text = await claude(env, sys, [{ role: 'user', content: user }], 250);
        return json({ text });
      }
      return json({ error: 'rota' }, 404);
    } catch (e) {
      console.log(String(e));
      return json({ error: 'Falha ao falar com a IA' }, 502);
    }
  },
};
