# Repertório no servidor

Sem esta configuração, o repertório funciona só no navegador. Com ela, o usuário entra com a conta
Google e encontra as mesmas cifras em qualquer aparelho.

## 1. Firebase (login)

1. No [console do Firebase](https://console.firebase.google.com), abra o projeto que fará o login. Pode ser um
   que já exista, desde que **Authentication → Método de login → Google** esteja ativo.
2. Em **Authentication → Configurações → Domínios autorizados**, adicione `my-music-studies.netlify.app`.
3. Em **Configurações do projeto → Geral → Seus apps**, copie `apiKey` e `projectId`. Os dois são públicos.

## 2. Neon (banco)

1. No [Neon](https://console.neon.tech), crie um projeto na região AWS US East (Ohio), a mesma das funções.
2. Em **Connect**, copie a connection string. **Ela é secreta:** não cole em conversas nem no repositório.

A tabela `mychords_songs` é criada sozinha no primeiro acesso.

## 3. Variáveis na Netlify

Em **Project configuration → Environment variables**:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | connection string do Neon (marque como secreta) |
| `FIREBASE_API_KEY` | `apiKey` do Firebase |
| `FIREBASE_PROJECT_ID` | `projectId` do Firebase |
| `ALLOWED_EMAILS` | e-mails que podem guardar cifras, separados por vírgula (`*` libera qualquer conta) |

Defina as quatro só para o contexto **Production**: assim, as prévias de pull request não gravam no banco real.

Depois, faça um novo deploy para as variáveis valerem. Enquanto faltar alguma, a faixa de login não aparece.

## Como funciona

- `netlify/functions/repertoire.js` atende `/api/repertoire`. `GET` devolve as cifras do usuário e `PUT` grava
  uma cifra. Cada pedido leva o token do Firebase, conferido com as chaves públicas do Google.
- O aparelho mantém uma cópia local e envia só o que mudou. Sem conexão, as mudanças ficam nele e sobem depois.
- Cada cifra tem um número de versão. Se dois aparelhos editarem a mesma cifra, as duas edições são mantidas,
  uma delas com "(cópia deste aparelho)" no título. Se um editar e o outro remover, vale a edição.
- As cifras que já estavam no aparelho sobem no primeiro login. As iguais às da conta não são duplicadas.
- Cada cifra é privada até o dono ativar o link dela, o que grava `shared: true`. Só então `GET ?cifra=ID` a
  devolve sem login, sem dizer de quem é. Parar de compartilhar ou remover a cifra fecha o link.
- Ao sair, as cifras guardadas na conta são retiradas do aparelho. As que não puderam ser enviadas ficam.

## Testes

```bash
npm test
```
