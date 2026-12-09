# Vexplay Play — pacote corrigido

## O que foi ajustado
- Mantida a DNS `https://cilops.com` no backend.
- Removida a configuração antiga do servidor.
- A DNS não aparece escrita na interface do aplicativo.
- Login individual por usuário e senha.
- Sessão criptografada com validade de 4 horas.
- Rotas para categorias e listas de TV ao vivo, filmes e séries.
- Interface responsiva com tema escuro.

## Arquivos
- `index.html`: interface do player.
- `worker.js`: API para publicar como Cloudflare Worker.
- `assets/vexplay-logo.png`: coloque aqui a logo original Vexplay (seu arquivo de logo).

## Configuração necessária na Cloudflare
No Worker, abra Settings / Variables and Secrets e configure:

1. `SESSION_SECRET` como Secret: use uma chave aleatória longa, com pelo menos 32 caracteres.
2. `XTREAM_SERVERS` como Secret ou Variable com este conteúdo:
   `[{"baseUrl":"https://cilops.com","name":"Vexplay"}]`
3. `FRONTEND_ORIGIN` como Variable opcional, com a origem exata do site publicado, por exemplo:
   `https://menorcusto.github.io`

O endereço `https://cilops.com` fica somente na configuração do backend. Não o coloque no HTML.

## Publicação
1. Publique `worker.js` como Cloudflare Worker.
2. Configure as três variáveis acima.
3. Publique `index.html` e a pasta `assets` no mesmo domínio/rota servida pelo Worker, ou configure um proxy para que `/api/*` chegue ao Worker.
4. Abra o site e teste com um usuário e senha válidos.

## Observações importantes
- Este pacote é uma base corrigida, mas depende de o servidor aceitar a API Xtream Codes e de as credenciais estarem ativas.
- O player HTML usa o elemento de vídeo nativo. Compatibilidade HLS varia entre navegadores; em navegadores sem HLS nativo, será necessário incluir hls.js.
- A listagem de séries está prevista; a reprodução de episódios ainda não foi implementada nesta versão.
- O endereço do servidor pode aparecer nas ferramentas de rede durante a reprodução direta, porque o navegador precisa buscar o fluxo. Para ocultá-lo também do tráfego de reprodução, será necessário implementar um proxy HLS/stream completo no Worker.
