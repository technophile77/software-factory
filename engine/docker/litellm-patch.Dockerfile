# The factory's locally patched LiteLLM router image (F-013, owner decision of
# 30 Nov 2026: upstream isn't resolving these CVEs in a timely manner).
#
# The pinned upstream 1.108.9 image has 8 fixable CVEs in two packages:
#   glibc-2.44 (with glibc-2.44-locale-posix, ld-linux-2.44, libcrypt1-2.44):
#     2.44-r17 in the image, fixed in 2.44-r20
#   libexpat1: 2.10.0-r1 in the image, fixed in 2.11.0-r0
# This file upgrades exactly those packages from the image's own signed
# Chainguard apk repository. It exists under security standard S4.6, which
# requires an image that carries a known fixable CVE to carry its own tested
# patch.
#
# The FROM digest must equal the digest of LITELLM_PIN in
# engine/src/docker/litellm-image.ts (a test fails if they drift). Every
# package is pinned to an exact version: the engine and CI refuse a build whose
# `apk info -v` doesn't show these. Drop each package from this list once the
# pinned upstream image carries its fix.
FROM ghcr.io/berriai/litellm-non_root@sha256:49164609b06c4c579ea2f277177061a3339c10f26268ec7baf27ce104c1bce13
USER root
RUN apk info -v | sort; for f in $(find / -name "filelock-*.dist-info" -o -name "METADATA" -path "*filelock*" 2>/dev/null); do echo "PYPKG $f"; done; command -v pip pip3 python3 uv || true; ls /app/.venv/bin 2>/dev/null | head -20 || true
RUN apk add --no-cache "glibc-2.44=2.44-r20" "glibc-2.44-locale-posix=2.44-r20" "ld-linux-2.44=2.44-r20" "libcrypt1-2.44=2.44-r20" "libexpat1=2.11.0-r0"
USER 65534
