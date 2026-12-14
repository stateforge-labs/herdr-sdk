#!/usr/bin/env bash
# HERDR-ADR-0019
set +x
set -euo pipefail
# shellcheck source=ci/lib/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

require_cmd node
version="$(node -p "require('./package.json').version")"
number='(0|[1-9][0-9]*)'
version_pattern="${number}[.]${number}[.]${number}"
[[ "$version" =~ ^$version_pattern$ ]] || die "invalid release version in package.json: $version"
tag="v$version"

[ -r CHANGELOG.md ] || die 'CHANGELOG.md could not be read'
escaped="${version//./[.]}"
if ! grep -qE "^## $escaped - [0-9]{4}-[0-9]{2}-[0-9]{2}$" CHANGELOG.md; then
  printf 'No dated changelog section for %s: nothing to tag\n' "$version"
  exit 0
fi

[ -n "${RELEASE_TOKEN:-}" ] || die 'RELEASE_TOKEN is not set'
require_env CI_API_V4_URL CI_PROJECT_ID CI_COMMIT_SHA
require_cmd git "${CURL:-curl}"
tags_url="$CI_API_V4_URL/projects/$CI_PROJECT_ID/repository/tags"

api() {
  curl_config header "PRIVATE-TOKEN: $RELEASE_TOKEN" |
    "${CURL:-curl}" --config - --silent --output /dev/null --write-out '%{http_code}' "$@"
}

exists() { api "$tags_url/$tag"; }

code="$(exists)" || die "could not check for $tag (HTTP ${code:-000})"
case "$code" in
  200) printf '%s already exists: nothing to tag\n' "$tag"; exit 0 ;;
  404) ;;
  *) die "checking for $tag answered HTTP $code (expected 200 or 404)" ;;
esac

newest="$(git tag --list --sort=-version:refname 'v*' |
  awk -v pattern="^v$version_pattern$" '$0 ~ pattern && !found { print; found = 1 }')"
if [ -n "$newest" ]; then
  highest="$(printf '%s\n' "$newest" "$tag" | sort -V | tail -n 1)"
  if [ "$highest" != "$tag" ] || [ "$newest" = "$tag" ]; then
    die "$tag is not greater than the newest release $newest"
  fi
fi

commit="$(git log -1 --format=%H "$CI_COMMIT_SHA" -- package.json)"
[ -n "$commit" ] || die "no package.json commit for $tag (is the history shallow?)"

code="$(api --request POST --data-urlencode "tag_name=$tag" --data-urlencode "ref=$commit" "$tags_url")" || code=000
if [ "$code" != 201 ]; then
  if raced="$(exists)" && [ "$raced" = 200 ]; then
    printf '%s was created meanwhile: nothing to tag\n' "$tag"
    exit 0
  fi
  die "creating $tag answered HTTP $code (create it by hand at $commit)"
fi
printf 'Tagged %s at %s\n' "$tag" "$commit"
