# Parla! Italiano com a Giulia

App para brasileiros aprenderem italiano: 10 lições com 100 frases, áudio, treino de fala, exercícios e conversa com a professora virtual Giulia (IA).

- `public/index.html`: o app inteiro (lições, voz, microfone, conversa).
- `src/worker.js`: Cloudflare Worker que serve o app e chama a API do Claude.
- Modelo: `claude-haiku-4-5` (o mais barato), definido em `wrangler.jsonc` → `vars.MODEL`.
- Segredo necessário no Cloudflare: `ANTHROPIC_API_KEY`.
- Limite: 30 chamadas à IA a cada 10 minutos por IP; respostas curtas (até 400 tokens).

Deploy: Cloudflare → Workers & Pages → Importar repositório (comando de deploy `npx wrangler deploy`).
