# Vexplay Player — versão 1

Player web inicial com login individual e leitura de playlist M3U/M3U8.

## Teste rápido

1. Extraia o ZIP.
2. Abra `config.json`.
3. No usuário `demo`, substitua `COLE_AQUI_A_URL_DA_LISTA_M3U_OU_M3U8` pela URL autorizada da playlist.
4. Para testar, sirva a pasta por um servidor HTTP local (não abra `index.html` diretamente).
5. Entre com:
   - Usuário: `demo`
   - Senha: `123456`

## Cadastrar mais usuários

Adicione outros objetos dentro de `users` em `config.json`:

```json
{
  "username": "cliente02",
  "password": "senha-de-exemplo",
  "displayName": "Cliente 02",
  "playlistUrl": "https://seu-dominio-autorizado/lista.m3u"
}
```

Cada conta deve ter uma URL de playlist própria.

## Importante: protótipo, não segurança de produção

Esta versão é um protótipo front-end. O `config.json` é baixado pelo navegador; portanto, usuários tecnicamente podem inspecionar as credenciais e os endereços das playlists. Não coloque dados reais ou links privados nele se precisar mantê-los secretos.

Para esconder URLs e proteger contas de verdade, a próxima etapa é um pequeno backend/API com autenticação, autorização por usuário e proxy de playlist/segmentos HLS. Isso não exige um painel administrativo: os dados podem continuar sendo gerenciados por arquivo/configuração no servidor.

O carregamento de listas remotas pode falhar se o servidor da playlist não permitir CORS. A reprodução depende dos codecs, do navegador e de a fonte fornecer HLS compatível. Use apenas listas e transmissões que você tem autorização para acessar.

## Arquivos

- `index.html` — estrutura da aplicação
- `styles.css` — visual responsivo
- `app.js` — login de demonstração, parser M3U e player HLS
- `config.json` — contas e URLs individuais
