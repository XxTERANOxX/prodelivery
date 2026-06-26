# PRO DELIVERY — Deploy: GitHub + Netlify
## Tudo gratuito. Do zero ao ar em ~20 minutos.

---

## VISÃO GERAL

```
GitHub (repositório) → Netlify (hospedagem + funções serverless)
                                    ↕
                          Mercado Pago (webhook)
                                    ↕
                           Firebase Firestore (banco)
```

---

## PASSO 1 — Firebase (banco de dados e autenticação)

1. Acesse https://console.firebase.google.com
2. **Adicionar projeto** → nome: `prodelivery` → desative Analytics → **Criar**
3. No menu esquerdo:
   - **Authentication** → Método de login → **E-mail/senha** → Ativar
   - **Firestore Database** → Criar banco → Região: `southamerica-east1` → **Modo de teste**
4. **Configurações do projeto** (⚙️) → aba **Contas de serviço** → **Gerar nova chave privada**
   - Salve o arquivo JSON que baixou (você vai precisar em breve)
5. **Configurações do projeto** → aba **Geral** → em "Seus apps" clique **</>**
   - Registre o app web → copie o bloco `firebaseConfig`

---

## PASSO 2 — Preencher credenciais nos arquivos

Abra os arquivos abaixo e substitua os valores:

**`app/index.html`** — linha ~52:
```js
const FIREBASE_CONFIG = {
  apiKey:            "AIzaSy...",       // ← cole seus dados aqui
  authDomain:        "prodelivery.firebaseapp.com",
  projectId:         "prodelivery",
  storageBucket:     "prodelivery.appspot.com",
  messagingSenderId: "123456789",
  appId:             "1:123456789:web:abcdef"
};
```

**`app/pdv.html`** — mesmo bloco FIREBASE_CONFIG (busque por "SUA_API_KEY")

---

## PASSO 3 — GitHub

1. Crie conta em https://github.com (se não tiver)
2. Clique em **New repository** → nome: `prodelivery` → **Public** → **Create**
3. Na pasta do projeto no seu computador, rode:
```bash
git init
git add .
git commit -m "first commit"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/prodelivery.git
git push -u origin main
```
> Se não tem Git instalado: https://git-scm.com/downloads

---

## PASSO 4 — Netlify

1. Acesse https://netlify.com → **Sign up** com sua conta GitHub
2. **Add new site** → **Import an existing project** → GitHub
3. Selecione o repositório `prodelivery`
4. Configurações de build:
   - **Base directory:** deixe vazio
   - **Build command:** deixe vazio
   - **Publish directory:** `.` (ponto)
5. Clique **Deploy site**

Seu site ficará em: `https://nome-aleatorio.netlify.app`

---

## PASSO 5 — Variáveis de Ambiente no Netlify

No Netlify: **Site Settings** → **Environment variables** → **Add variable**

Adicione estas 3 variáveis:

| Nome | Valor |
|------|-------|
| `MP_ACCESS_TOKEN` | Seu Access Token do Mercado Pago (produção) |
| `FIREBASE_SA` | Todo o conteúdo do JSON da Service Account (em uma linha) |
| `ADMIN_SECRET` | Uma senha forte que você inventar (ex: `minha-senha-admin-2025`) |

**Como colocar o FIREBASE_SA em uma linha:**
```bash
# No terminal (Linux/Mac):
cat sua-service-account.json | tr -d '\n'
# Copie o resultado e cole como valor da variável
```
No Windows, abra o JSON no Notepad++, Ctrl+A, Ctrl+J (Join Lines).

---

## PASSO 6 — Mercado Pago

1. Acesse https://www.mercadopago.com.br/developers
2. Crie uma aplicação → copie o **Access Token de Produção**
3. **Criar link de assinatura:**
   - MP → Cobranças → Link de pagamento → Assinatura recorrente
   - Nome: "PRO DELIVERY Mensal" · Valor: R$ 49 · Frequência: Mensal
   - Copie o link gerado e substitua no `index.html` (botão "Assinar agora")
4. **Configurar Webhook:**
   - MP Developer → sua app → **Webhooks**
   - URL: `https://SEU-SITE.netlify.app/api/mp-webhook`
   - Eventos: ✅ `subscription_preapproval` e ✅ `payment`

---

## PASSO 7 — Configurar o Admin Panel

Abra `admin/index.html` e substitua:
```js
const API_BASE = 'https://SEU-SITE.netlify.app/api/admin-action';
```
Pela URL real do seu Netlify.

Para acessar o admin: `https://SEU-SITE.netlify.app/admin/`
Senha: o valor que você definiu em `ADMIN_SECRET` no Netlify.

---

## PASSO 8 — Fazer redeploy após as edições

Sempre que editar um arquivo local, rode:
```bash
git add .
git commit -m "atualização"
git push
```
O Netlify detecta automaticamente e faz um novo deploy em ~1 minuto.

---

## FLUXO AUTOMÁTICO APÓS TUDO CONFIGURADO

```
1. Cliente acessa o site → clica "Testar grátis" → cria conta (trial 7 dias)
2. Trial expira → sistema bloqueia automaticamente → convida para assinar
3. Cliente clica "Assinar agora" → paga no Mercado Pago
4. MP dispara webhook → sua função Netlify recebe
5. Função busca e-mail do cliente no Firestore → muda status para "active"
6. Cliente acessa normalmente ✅
7. Se cancelar → MP manda webhook → status vira "expired"
```

---

## ESTRUTURA DE ARQUIVOS

```
prodelivery/
├── netlify.toml              ← config Netlify (rotas, funções)
├── index.html                ← landing page
├── app/
│   ├── index.html            ← login / cadastro
│   └── pdv.html              ← sistema PDV completo
├── admin/
│   └── index.html            ← painel admin
└── netlify/
    └── functions/
        ├── package.json
        ├── mp-webhook.js     ← webhook Mercado Pago
        └── admin-action.js   ← API do painel admin
```

---

## SUPORTE

WhatsApp: (42) 99852-6813
