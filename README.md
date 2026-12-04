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
