# The factory's locally patched LiteLLM router image (F-013, owner decision of
# 30 Nov 2026: upstream isn't resolving these CVEs in a timely manner; owner
# asked 13 Dec 2026 to update it again when more fixes came out).
#
# The pinned upstream 1.108.9 image has fixable CVEs in these packages:
#   glibc-2.44 (with glibc-2.44-locale-posix, ld-linux-2.44, libcrypt1-2.44):
#     2.44-r17 in the image, fixed in 2.44-r30
#   libexpat1: 2.10.0-r1 in the image, fixed in 2.11.0-r0
#   nodejs-26: 26.13.1-r1 in the image, fixed in 26.15.0-r0
#   openssl-4.0 (with its libcrypto and libssl): 4.0.3-r8, fixed in 4.0.4-r0
#   sqlite-libs: 3.54.1-r0 in the image, fixed in 3.55.0-r0
#   filelock (Python, in /app/.venv): 4.2.4 in the image, fixed in 4.3.0
# This file upgrades exactly those packages: the apk ones from the image's own
# signed Chainguard apk repository, and filelock from PyPI by its wheel's
# sha256. pip is added only for that step and removed in the same layer. It
# exists under security standard S4.6, which requires an image that carries a
# known fixable CVE to carry its own tested patch. The re-pin to a newer
# upstream release was not chosen because the pin is part of every model
# evaluation's key (F-017), so it would void all of them.
#
# The FROM digest must equal the digest of LITELLM_PIN in
# engine/src/docker/litellm-image.ts (a test fails if they drift). Every
# apk package is pinned to an exact version: the engine and CI refuse a build
# whose `apk info -v` doesn't show these. Drop each package from this list
# once the pinned upstream image carries its fix.
FROM digest must equal the digest of LITELLM_PIN in
# engine/src/docker/litellm-image.ts (a test fails if they drift). Every
# package is pinned to an exact version: the engine and CI refuse a build whose
# `apk info -v` doesn't show these. Drop each package from this list once the
# pinned upstream image carries its fix.
FROM ghcr.io/berriai/litellm-non_root@sha256:49164609b06c4c579ea2f277177061a3339c10f26268ec7baf27ce104c1bce13
USER root
RUN apk add --no-cache "glibc-2.44=2.44-r30" "glibc-2.44-locale-posix=2.44-r30" "ld-linux-2.44=2.44-r30" "libcrypt1-2.44=2.44-r30" "libexpat1=2.11.0-r0" "nodejs-26=26.15.0-r0" "openssl-4.0=4.0.4-r0" "openssl-4.0-libcrypto=4.0.4-r0" "openssl-4.0-libssl=4.0.4-r0" "sqlite-libs=3.55.0-r0"
RUN set -eu; apk add --no-cache --virtual .filelock-fix py3.13-pip; printf '%s\n' "filelock==4.3.0 --hash=sha256:f933f39f7e01249a4a49b9abab30edc6d4b874624c3de5dd0b0d137aa8adb979" > /tmp/filelock.txt; python3.13 -m pip install --no-cache-dir --disable-pip-version-check --python /app/.venv/bin/python --no-deps --only-binary :all: --require-hashes -r /tmp/filelock.txt; rm /tmp/filelock.txt; apk del --no-cache .filelock-fix; test -d /app/.venv/lib/python3.13/site-packages/filelock-4.3.0.dist-info; test ! -e /app/.venv/lib/python3.13/site-packages/filelock-4.2.4.dist-info
USER 65534
