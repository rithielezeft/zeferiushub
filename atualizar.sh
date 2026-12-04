#!/usr/bin/env bash
# Atualiza o Zeferius Hub a partir do GitHub e reinstala (mantém .env, certificado e dados).
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
sudo bash instalar.sh
