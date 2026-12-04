# Zeferius Hub

Sistema de gestão (clientes, ordens de serviço, frente de caixa, estoque, financeiro, contratos,
portal do cliente, WhatsApp, API) — publicado em **https://hub.zeferius.com.br**.

```
.
├── instalar.sh      # instala/atualiza no servidor (Raspberry Pi, Debian, Ubuntu)
├── atualizar.sh     # git pull + instalar.sh
├── dist/            # site já montado (não precisa de Node.js no servidor)
└── app/
    ├── frontend/    # código do site (React)
    ├── backend/     # servidor do sistema (FastAPI)
    └── supabase/    # migrações do banco (já aplicadas no projeto)
```

## Instalar no Raspberry Pi

Requisitos: Raspberry Pi OS 64 bits (Bookworm) ou Ubuntu, com acesso à internet e as portas 80 e 443
liberadas no roteador para o IP do Raspberry. No DNS do zeferius.com.br, crie um registro **A** `hub`
apontando para o IP público da sua conexão.

```bash
sudo apt update && sudo apt install -y git
cd ~
git clone https://github.com/<dono>/zeferiushub.git
cd zeferiushub
sudo bash instalar.sh --verificar   # só confere, não muda nada
sudo bash instalar.sh               # instala
```

O instalador pergunta a pasta `websites` (ex.: `/var/www/websites`), a chave **secreta** do Supabase
(fica só no `.env` do servidor, nunca no GitHub) e um e-mail para o certificado HTTPS.
Ele não mexe em outros sites: cria só `websites/zeferiushub/` e um arquivo de configuração para
`hub.zeferius.com.br`, testando antes de recarregar o servidor web.

## Convivendo com outros sistemas no mesmo Raspberry

O instalador foi feito para não derrubar o que já roda no aparelho:

- **Antes de mexer**, confere se a configuração atual do nginx/Apache está saudável. Se já houver erro, para sem alterar nada.
- **Só arquivos próprios**: `websites/zeferiushub/`, o serviço `zeferiushub-api` e um único arquivo de site (`zeferiushub.conf`). Nenhuma outra configuração é editada.
- **Testa antes de recarregar** o servidor web (recarga suave, sem queda). Se o teste falhar, remove o arquivo novo.
- **Porta do backend: 7575**, ouvindo só em `127.0.0.1`. Se ela já estiver em uso por outro programa, o instalador para sem alterar nada (para trocar: `PORT=7576 sudo -E bash instalar.sh`).
- **Portas 80/443 de outro sistema** (Caddy, Traefik, Docker…): não mexe nelas; gera a regra pronta para você adicionar.
- **Recursos limitados**: o backend tem teto de 300 MB de memória e 60% de CPU, com prioridade menor, para não apertar o outro sistema.
- **HTTPS só para `hub.zeferius.com.br`**: os certificados dos outros domínios não são tocados.
- **Desfazer**: `sudo bash instalar.sh --desinstalar` remove só o serviço e a configuração do Zeferius Hub.

Rode sempre primeiro `sudo bash instalar.sh --verificar`: mostra o que está nas portas 80/443, os serviços já rodando,
memória, disco, porta escolhida e DNS — sem alterar nada.

## Atualizar

```bash
cd ~/zeferiushub && ./atualizar.sh
```

## Depois de instalar

- Supabase → Authentication → URL Configuration: Site URL `https://hub.zeferius.com.br`,
  Redirect URLs `https://hub.zeferius.com.br/**`.
- Se o DNS ainda não estava pronto: `sudo bash instalar.sh --so-https`.
- Logs do backend: `journalctl -u zeferiushub-api -f`.

## Segurança

- O repositório não tem chaves secretas. `dist/config.json` só tem a chave **pública** do Supabase.
- Mantenha o repositório **privado**.
