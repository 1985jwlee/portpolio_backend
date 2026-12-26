#!/usr/bin/env bash
# 운영 마이그레이션 — 암호화한 백업이 성공한 뒤에만 migrate 를 돌린다(TD-17 17-10 ④, 09-ci-cd.md §6).
# 서버 ~/pf 에서: bash infra/scripts/migrate-with-backup.sh [--backup-only]
# 값은 .env 에서 읽는다(환경변수가 있으면 그것을 먼저 쓴다).
#   BACKUP_AGE_RECIPIENT  age 공개키. 개인키는 서버에 두지 않는다(ADR-026).
#   BACKUP_DIR            DB 와 다른 디스크의 폴더. 그 아래 pre-migrate/ 에 쌓는다.
# 평문 덤프는 디스크에 쓰지 않는다. 오래된 백업은 지우지 않는다 — 회전은 S8-4 에서 만든다.
# 한계: 디스크가 다른지는 장치 번호(stat)로 본다. 같은 디스크의 다른 파티션은 가려내지 못한다.
set -euo pipefail
umask 077

fail() {
	echo "migrate-with-backup: $1 — migrate 하지 않았다" >&2
	exit 1
}

# .env 를 source 하지 않는다 — 값이 셸 코드로 실행되지 않게 필요한 키만 글자로 꺼낸다.
# compose 처럼 감싼 따옴표와, 공백 뒤 `#` 로 시작하는 줄 끝 주석은 값에 넣지 않는다.
env_value() {
	sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}$1[[:space:]]*[=:][[:space:]]*//p" .env | tail -n 1 | tr -d '\r' \
		| sed -e 's/^"\([^"]*\)".*$/\1/' -e t -e "s/^'\([^']*\)'.*\$/\1/" -e t -e 's/[[:space:]]#.*$//' -e 's/[[:space:]]*$//'
}

backup_only=no
case "${1:-}" in
	'') ;;
	--backup-only) backup_only=yes ;;
	*) fail "모르는 인자 $1" ;;
esac

[ -f .env ] || fail ".env 가 없다. ~/pf 에서 실행한다"
command -v age > /dev/null || fail "age 가 없다"
recipient=${BACKUP_AGE_RECIPIENT:-$(env_value BACKUP_AGE_RECIPIENT)}
backup_root=${BACKUP_DIR:-$(env_value BACKUP_DIR)}
[ -n "$recipient" ] || fail "BACKUP_AGE_RECIPIENT 가 비어 있다"
[ -n "$backup_root" ] || fail "BACKUP_DIR 가 비어 있다"
# 폴더를 대신 만들지 않는다 — 디스크가 마운트되지 않았을 때 루트 디스크에 조용히 쌓이지 않게 한다.
[ -d "$backup_root" ] || fail "$backup_root 폴더가 없다"

data_root=$(docker info --format '{{.DockerRootDir}}') || fail "docker 데이터 위치를 읽지 못했다"
data_device=$(stat -c %d "$data_root") || fail "$data_root 의 장치를 읽지 못했다"
backup_device=$(stat -c %d "$backup_root") || fail "$backup_root 의 장치를 읽지 못했다"
[ "$data_device" != "$backup_device" ] || fail "$backup_root 가 DB 와 같은 디스크다"

compose=(docker compose --env-file .env -f infra/compose/compose.yaml -f infra/compose/compose.live.yaml)
mkdir -p "$backup_root/pre-migrate"
target=$backup_root/pre-migrate/pf-$(date -u +%Y%m%dT%H%M%SZ).dump.age
trap 'rm -f "$target.part"' EXIT

# pipefail 이 없으면 덤프가 실패해도 age 가 정상처럼 보이는 파일을 남기고 0 으로 끝난다.
# request_key 는 24시간 뒤 버리는 멱등 키라 구조만 담는다(F17 §12.1).
"${compose[@]}" exec -T postgres pg_dump -U postgres -d pf -Fc --exclude-table-data=identity.request_key --exclude-table-data=guestbook.request_key < /dev/null \
	| age -r "$recipient" > "$target.part" || fail "백업에 실패했다"
mv "$target.part" "$target"
(cd "$backup_root/pre-migrate" && sha256sum "${target##*/}" > "${target##*/}.sha256")
echo "migrate-with-backup: 백업 성공 $target"

[ "$backup_only" = no ] || exit 0
"${compose[@]}" run --rm migrate
