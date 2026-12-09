# Parla! Italiano com a Giulia

App para brasileiros aprenderem italiano: 10 lições com 100 frases, áudio, treino de fala, exercícios e conversa com a professora virtual Giulia (IA).

- `app.template.html` + `data.json` → `python3 build.py` gera `public/index.html` (o app inteiro: início, desafio de 30 dias com pontuação, lições, voz, conversa).
- `functions/api/[[path]].js`: função do Cloudflare Pages que chama a IA (Gemini ou Claude).
- IA: Gemini Flash-Lite (faixa grátis) se existir o segredo `GEMINI_API_KEY`; senão Claude Haiku com `ANTHROPIC_API_KEY`. Modelos em `wrangler.jsonc` → `vars`.
- Voz: fala e reconhecimento de voz do próprio navegador (grátis). Modo "Conversar por voz, sem as mãos" na aba Conversa.
- Limite: 30 chamadas à IA a cada 10 minutos por IP; respostas curtas (até 400 tokens).

Deploy (Cloudflare Pages): `npx wrangler pages deploy` na pasta do projeto. Segredo: `npx wrangler pages secret put GEMINI_API_KEY --project-name parla-italiano`.
