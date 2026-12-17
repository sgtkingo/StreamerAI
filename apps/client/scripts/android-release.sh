#!/usr/bin/env bash
# Run from apps/client/android on the release runner.
set -euo pipefail

log=$(mktemp)
trap 'rm -f "$log"' EXIT
build() {
  ./gradlew assembleRelease testDebugUnitTest --no-daemon --console=plain --max-workers=2 "$@" 2>&1 | tee "$log"
}

mirror=-PstreamerCentralMirror=true
if [[ ${ANDROID_CACHE_HIT:-} == true ]]; then
  # Repository metadata is URL-specific. Look in both local caches.
  if build --offline "$mirror"; then exit 0; else status=$?; fi
  if ! grep -Eiq 'offline mode|no cached (version|resource)|could not resolve plugin artifact' "$log"; then
    exit "$status"
  fi
  echo '::notice::Gradle cache incomplete. Resolving missing dependencies online.'
fi

for attempt in 1 2 3; do
  args=()
  if [[ $attempt == 2 ]]; then args+=("$mirror"); fi
  if build "${args[@]}"; then exit 0; else status=$?; fi
  # Match a failed repository request, never just a number in a test log.
  if [[ $attempt == 3 ]] || ! grep -Eiq 'https://(repo\.maven\.apache\.org|maven-central\.storage-download\.googleapis\.com)/maven2/.*(status code (429|5[0-9]{2})|Too Many Requests)' "$log"; then
    exit "$status"
  fi
  if [[ $attempt == 1 ]]; then
    echo '::warning::Maven Central unavailable. Retrying with the Google Cloud Storage mirror.'
    sleep 10
  else
    echo '::warning::Dependency download still unavailable. Retrying Maven Central in 90 seconds.'
    sleep 90
  fi
done
