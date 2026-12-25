#!/usr/bin/bash
# Runs inside the portable MSYS2 (toolchain/devkitpro/msys64). Installs the packages
# named on the command line, adding devkitPro's official repositories first. Idempotent.
set -euo pipefail

# pacman-key leaves gpg daemons running; they hold the caller's pipes open.
trap 'gpgconf --homedir /etc/pacman.d/gnupg --kill all >/dev/null 2>&1 || true' EXIT

if [ ! -f /etc/pacman.d/gnupg/trustdb.gpg ]; then
  pacman-key --init
  pacman-key --populate msys2
fi

if ! grep -q '^\[dkp-libs\]' /etc/pacman.conf; then
  # devkitPro's package signing key, as published on their pacman wiki page.
  key=BC26F752D25B92CE272E0F44F7FD5492264BB9D0
  pacman-key --recv-keys "$key" --keyserver keyserver.ubuntu.com
  pacman-key --lsign-key "$key"
  pacman -U --noconfirm --needed https://pkg.devkitpro.org/devkitpro-keyring.pkg.tar.zst
  pacman-key --populate devkitpro
  cat >>/etc/pacman.conf <<'EOF'

[dkp-libs]
Server = https://pkg.devkitpro.org/packages

[dkp-windows]
Server = https://pkg.devkitpro.org/packages/windows/$arch/
EOF
fi

pacman -Sy --noconfirm
pacman -S --noconfirm --needed "$@"
