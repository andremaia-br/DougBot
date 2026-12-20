#!/usr/bin/env bash
# Measures what each document-conversion variant adds to the DougBot image (docs/document-conversion.md).
# Needs Docker. Builds the same Dockerfile with and without WITH_OFFICE and prints the sizes and the difference.
# Usage: scripts/measure-office-image.sh   (run from the repository root; takes a while, the build is real)
set -euo pipefail
command -v docker >/dev/null || { echo "Docker is not installed: install it, or run this on a machine that has it." >&2; exit 1; }
cd "$(dirname "$0")/.."

size() { docker image inspect "$1" --format '{{.Size}}'; }
mb() { echo $(( $1 / 1024 / 1024 )); }

echo "== standard (poppler only)"
docker build -q -t dougbot-measure:std --build-arg WITH_OFFICE=0 . >/dev/null
echo "== office (Writer + Calc + Impress, no recommends)"
docker build -q -t dougbot-measure:office --build-arg WITH_OFFICE=1 . >/dev/null

std=$(size dougbot-measure:std); off=$(size dougbot-measure:office)
echo
echo "standard : $(mb "$std") MB"
echo "office   : $(mb "$off") MB"
echo "office adds: $(mb $((off - std))) MB"
echo
echo "== layers that grew (office image)"
docker history --no-trunc --format '{{.Size}}\t{{.CreatedBy}}' dougbot-measure:office | grep -i libreoffice | cut -c1-160 || true
echo
echo "== the converter works in the office image"
docker run --rm --entrypoint soffice dougbot-measure:office --version
echo
echo "To compare a Writer + Calc only cut, edit the package list in the Dockerfile and run again."
echo "Clean up: docker rmi dougbot-measure:std dougbot-measure:office"
