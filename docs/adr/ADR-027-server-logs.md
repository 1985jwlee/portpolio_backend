# ADR-027: 서버 기록(로그 4종, 보관, 감사 테이블)
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 일부 구현했다. 감사 표 `events.audit_log`와 `PostgresAuditWriter`(S1-14), 구조화 앱 로그(S1-11, `modules/observability`), 로그인·로그아웃 감사 기록(S2-3)이 있고, 운영 서버에서는 nginx `pf_json` 접근 로그와 컨테이너 로그 상한(20m×10)이 돈다. 일 단위 아카이브와 `logq`(S8-7), 감사 조회·보관 정리(S6-9), 상태 파일 지표(S7-5), 경보(S7-6)는 아직 없어서 지금 로그는 크기 상한으로만 지워진다.
- 근거: 사용자 요청("서버의 기록을 위한 로그 데이터도 구현") / 사용자 선택(파일 회전 + 감사 테이블) / ADR-007(관측)·008(개인정보·보관 7일)·023(IP 미저장)·025(쓰기는 트랜잭션)·026(데이터 보호)
- 관련 문서: [F17 OB-04](../design/features/17-ops-observability.md), [database-schema.md](../domains/database-schema.md), [F13](../design/features/13-events-pipeline.md)

## 맥락
설계에는 앱 로그의 형식과 마스킹(OB-04)만 있었다. 시간 기준 보관, 접근 로그의 개인정보 규칙, 관리자·보안 행위의 감사 기록, 조회 수단이 비어 있었다. "누가 언제 무엇을 했는가"는 장애를 분석하고 운영을 믿을 수 있게 하는 근거다. 다만 IP는 저장하지 않고(ADR-023), 본문과 토큰은 어떤 기록에도 남기지 않는다.

## 결정
1. 서버 기록을 4종으로 나눈다. ① 앱 로그 ② 접근 로그(nginx) ③ 감사 로그(Postgres `events.audit_log`) ④ 운영 상태 파일(백업, 배포).
2. ①②는 컨테이너 stdout JSON을 호스트 아카이브 파일(일 단위 gzip, 7일 보관)로 모은다. 별도 집계 시스템(Loki 등)은 M1에 두지 않는다(사용자 선택).
3. ③ 감사 로그는 DB 표이고, 행위와 **같은 트랜잭션**에서 쓴다(ADR-025). 추가만 한다.
4. 어떤 기록에도 **IP, 본문, 토큰, 쿠키, 쿼리스트링을 남기지 않는다.** 기록끼리는 `trace_id`(앱·감사)와 `req_id`(접근·앱)로 잇는다.

## 설계 상세

### 기록 4종
| 종류 | 위치 | 형식 | 보관 | 조회 |
|---|---|---|---|---|
| ① 앱 로그 | 컨테이너 stdout (api·ws-gateway·worker·web) | JSON 한 줄(OB-04 필드 규약) | Docker 로그 `max-size=20m`·`max-file=10` + 일 아카이브 7일 | `logq` 스크립트(jq) |
| ② 접근 로그 | nginx stdout | JSON 한 줄(아래 형식) | 위와 같음 | 위와 같음 |
| ③ 감사 로그 | Postgres `events.audit_log` | 행 | `auth` 7일, `admin`·`system` 90일 | `GET /api/admin/audit`, `worker audit:list` |
| ④ 운영 상태 | 작업별 `status/<job>/last_run.json`(backup·archive_logs·pull_deploy 등, 후속 결정 3), 배포 상태 파일 `status/deploy/*.json` | JSON 파일 | 최신 1건 + 이력 7건 | 파일 확인, 지표 |

### ② nginx 접근 로그 형식
```
log_format pf_json escape=json
  '{"ts":"$time_iso8601","method":"$request_method","uri":"$uri","status":$status,'
  '"bytes":$body_bytes_sent,"rt":$request_time,"urt":"$upstream_response_time",'
  '"rid":"$request_id","proto":"$server_protocol"}';
```
- `$uri`에는 쿼리스트링이 들어가지 않는다. OAuth 콜백의 `code`·`state`나 커서 같은 값이 새지 않게 하려는 것이다. `$request_uri`·`$args`는 쓰지 않는다.
- **넣지 않는 것**: `$remote_addr`, `$http_x_forwarded_for`, `$http_user_agent`, `$http_referer`, 쿠키, 요청 본문.
- `$request_id`를 업스트림에 `X-Request-Id`로 넘기고, 앱 로그의 `req_id`가 같은 값을 쓴다. 그러면 접근 로그와 앱 로그를 이을 수 있다.
- 이 형식은 `infra/nginx/conf.d/pf.conf`에 그대로 들어가 운영 서버에서 쓰고 있다.

### ① 앱 로그 정책
| 항목 | 규칙 |
|---|---|
| 형식·마스킹 | OB-04(`Redactor` 2차선) 그대로 |
| 수준 | 운영 `info`, 개발 `debug`. `error`는 예상 밖 예외(`unexpected`)와 영구 실패에만 쓴다 |
| 스택 | `unexpected`일 때만 남기고 4KB에서 자른다 |
| 요청 로그 | 요청 1건에 1줄(`status`, `duration_ms`, `route` 템플릿). 실제 경로 값이 아니라 `/api/entries/:id` 같은 템플릿을 싣는다 |
| 금지 | 본문, 표시 이름, 세션·행위자 ID 원문(대신 `conn_id`·`req_id`), IP, 신고 메모 |
| 용량 | 컨테이너당 최대 약 200MB(20m×10). 넘으면 오래된 것부터 지운다 |

코드는 2026-12-23에 위 설계와 맞췄다([TD-19](../domains/tech-debt.md) 19-2). 앱은 nginx가 넘긴 `X-Request-Id`를 `req_id`로 그대로 쓰고, 값이 없거나 16진 32자가 아니면 새로 만든다. 요청 로그에는 라우터가 고른 `route` 템플릿을 싣고, 맞는 라우트가 없으면 `unmatched`로 적는다(`modules/observability/src/request-logger.ts`). 운영 서버에는 새 이미지를 올려야 반영된다.

web 의 BFF 전달자([ADR-055](ADR-055-bff-eden-treaty.md))는 api 호출이 실패하면 `app: "web"`, `msg: "bff upstream failed"` 한 줄을 남긴다(2026-12-25, `apps/web/src/server/forward.ts`). `route` 는 실제 경로가 아니라 `/api/[...path]` 이고 질의·쿠키·본문은 싣지 않는다. `req_id` 는 들어온 `X-Request-Id` 가 16진 32자면 그대로 쓰고 아니면 새로 만든다. nginx 를 거친 요청의 실제 경로는 같은 `req_id` 로 접근 로그(`rid`·`uri`)에서 찾는다. 새로 만든 `req_id` 는 다른 로그와 이어지지 않는다. 사용자가 먼저 끊은 요청은 남기지 않는다.

### 아카이브 (7일 시간 기준 보관)
`infra/scripts/archive-logs.sh`를 하루에 한 번 호스트 cron이나 타이머로 돌린다.
1. 서비스마다 `docker logs --since <어제 00:00> --until <오늘 00:00>` → `/var/log/pf/archive/YYYY-MM-DD/<service>.jsonl`
2. `gzip`하고 권한을 `0640`으로 둔다
3. 7일 지난 날짜 디렉터리를 지운다
4. 결과를 `status/archive_logs/last_run.json`에 쓴다. worker의 `StatusFileCollector`가 이것을 `pf_ops_*` 지표로 노출한다(후속 결정 3)
- 아카이브는 외부로 올리지 않고 백업 대상에도 넣지 않는다(개인정보 최소화).
- 조회 스크립트 `infra/scripts/logq.sh [--app A] [--trace T] [--level L] [--since 1h] [--status 5xx]`는 jq 래퍼다. 현재 Docker 로그와 아카이브를 함께 읽는다.

### ③ 감사 로그 (`events.audit_log`)
| 컬럼 | 설명 | 등급 |
|---|---|---|
| `id` | bigint identity PK | SYS |
| `at` | timestamptz (`tx.now`) | SYS |
| `category` | `auth` / `admin` / `system` | SYS |
| `action` | 아래 목록 | SYS |
| `actor_role` | `anonymous` / `user` / `admin` / `system` | SYS |
| `actor_key` | `session:<id>` / `user:<id>` / NULL(system) | PSD |
| `target_type`, `target_id` | 대상(`entry`·`report`·`write_lock`·`session`…) | SYS |
| `outcome` | `success` / `denied` / `failed` | SYS |
| `reason_code` | 실패·거절 사유(고정 열거) | SYS |
| `trace_id` | 앱 로그와 연결 | SYS |
| `detail` | 작은 jsonb(개수, 버전 등). 본문, IP, 토큰은 넣지 않는다 | SYS |

- 추가 전용이다. 애플리케이션 경로에는 UPDATE/DELETE가 없고, 보관 정리 규칙만 지운다. DB 권한도 api는 `SELECT`·`INSERT`, worker는 여기에 `DELETE`만 더 있다(`packages/db/roles.json`).
- 인덱스는 `(at)`, `(category, at)`, `(action, at)`이다.
- 쓰기 포트 `AuditWriter.record(tx, entry)`는 `OutboxWriter`와 같은 패턴이다. `events` 모듈이 소유하고, 다른 모듈의 usecase가 자기 트랜잭션 안에서 부른다. 행위가 롤백되면 감사 행도 함께 사라진다. 일어나지 않은 일은 기록되지 않는다.
- 조회는 `GET /api/admin/audit?category&action&since&cursor`(관리자, 키셋)로 한다. 웹 관리 화면은 M1 범위 밖이다(후속 결정 7).

**기록할 행위 (M1)**
| category | action | 기록 위치 |
|---|---|---|
| auth | `login_succeeded`, `login_failed`(`reason_code`: `state_invalid`·`state_expired`·`github_rejected`·`github_unavailable`·`user_denied`), `logout` | ID-06·07 |
| admin | `entry_hidden`, `entry_unhidden`, `report_resolved`, `write_lock_changed`, `report_note_read`, `sessions_revoked`(ID-11, 대상 수) | GB-07·08·09·10·27 |
| system | `dead_requeued`, `field_keys_rotated`, `projection_rebuilt`, `retention_ran`(삭제 건수), `retention_paused`(`detail.state`: `paused`·`resumed`·`auto_released`) | EV-07, CLI, GB-26, EV-10 |

- 로그인 실패는 세션이 만들어지지 않는 경로라 별도의 짧은 tx로 남긴다. 사용자가 GitHub에서 거부한 경우(`access_denied`)는 `outcome=denied`, `reason_code=user_denied`다. `reason_code`는 지표 레이블이 되므로 이 다섯 값에서 늘리지 않는다. GitHub가 돌려준 오류 코드는 `detail.providerError`에 고정 열거로만 남기고, 목록 밖의 값은 `other`로 접는다(DV-061, F10 §9).
- `entry_hidden` 등은 `moderation_action`과 겹쳐 보이지만 목적이 다르다. `moderation_action`은 도메인 이력(공개 판단의 근거)이고 `audit_log`는 보안·운영 감사다. 같은 트랜잭션에서 둘 다 쓴다.
- 반응이나 글 작성 같은 일반 사용자 행위는 감사 로그에 쓰지 않는다. 그쪽은 이벤트와 `trace_step`이 맡는다.

### 지표·경보
`pf_audit_records_total{category,action,outcome}`, `pf_ops_last_success_timestamp{job}`, `pf_log_redactions_total`(마스킹 발동 횟수, 코드가 금지 데이터를 로그로 넘겼다는 신호)을 둔다. 경보 후보는 아카이브 24시간 이상 미성공, 마스킹 급증, `auth.login_failed` 급증이다. 6d에서는 `pf_wallet_fee_payer_balance_lamports`(devnet 수수료 대납 키의 SOL 잔액 게이지, 제안, U29, ADR-048)가 기준 아래로 떨어지면 Discord로 경보한다. 기준값은 6d 착수 때 정한다.

지표는 아직 하나도 노출하지 않는다. `Redactor`는 치환 횟수를 `redactionCount()` 메서드로만 주고, `/metrics` 노출은 S7에서 붙인다(DV-030).

## 후속 결정 (2026-11-04)

처음 ADR에서 미결이던 4개와 알림 채널을 정했다. 상세 구성은 [F17 §16.1.1·§16.2·§16.3](../design/features/17-ops-observability.md)에 있다.

| # | 항목 | 결정 | 근거 |
|---|---|---|---|
| 1 | 호스트 작업 실행 수단 | systemd 타이머(`infra/systemd/`): archive-logs 03:10, backup 03:30, pull-deploy 5분, `Persistent=true`, `RandomizedDelaySec`, `User=pf`. systemd가 없는 호스트에서는 cron으로 대신한다 | 이 호스트의 init이 systemd임을 확인했다. 놓친 실행을 보충하고 journald에 기록이 남는다. 세 작업을 같은 방식으로 돌린다 |
| 2 | 로그 경로·권한 | `PF_LOG_DIR`(기본 `/var/log/pf`) `pf:pf` 0750, 파일 0640, `STATUS_DIR`(기본 `/var/lib/pf/status`). rootless Docker면 `~/.local/state/pf/` + `systemctl --user` | 결정 당시 확인한 호스트는 rootful Docker였다. `docker` 그룹은 root와 같은 권한이라 `pf` 사용자는 로그인을 막는다(10 §5) |
| 3 | 아카이브 상태 지표 | 작업마다 매 실행 `status/<job>/last_run.json`(job, started_at, finished_at, ok, detail, version, 확장 필드 `last_success_at`)을 쓴다. worker의 `StatusFileCollector`가 읽기 전용으로 읽어 `pf_ops_last_success_timestamp{job}`·`pf_ops_last_run_ok{job}`·`pf_ops_status_age_seconds{job}`을 노출한다. 이전에 정한 `pf_log_archive_last_success_timestamp`는 이것으로 대체한다 | Pushgateway나 node_exporter 없이 백업, 배포, 아카이브를 한 규약으로 다룬다. 매 실행 기록하므로 타이머가 멈춘 것도 잡힌다 |
| 4 | 감사 보관 | `auth` 7일, `admin`·`system` 90일로 확정 | `auth`는 ADR-008의 세션·로그 7일과 같게 맞췄고, 관리 조치는 분기 검토 주기에 맞췄다. 운영해 보고 조정할 수 있다 |
| 5 | 로그인 실패 경보 | `sum(increase(pf_auth_login_failed_total[10m])) >= 10`이면 warn. 따로 `github_unavailable`가 5분에 3회면 warn. 아카이브·백업 정체 경보는 26시간(24h + 유예 2h) | 동시 접속 50 규모에서 정상 실패는 시간당 1건이 안 된다고 봤다. 측정하지 않은 추정이라 운영해 보고 조정한다 |
| 6 | 알림 채널 | Discord 웹훅(Grafana 연락처). 시크릿 `DISCORD_WEBHOOK_URL`은 grafana 컨테이너에만 넣는다. `repeat_interval` 4h, 해소 알림 켬, `info`는 대시보드에만 보인다 | 사용자 선택. 무료이고 카드가 필요 없다. 컨테이너를 아끼려고 Alertmanager는 두지 않는다 |
| 7 | 감사 조회 웹 화면 | M1 밖(백로그 WB-22). API와 CLI만 둔다 | 관리자가 한 명이다 |

검증 상태: 1·2는 결정 당시 이 호스트(WSL2)의 init과 Docker 구성으로 확인했다. 실제 운영 서버는 그 뒤 pf 전용 rootless Docker로 정했고(ADR-054) 2026-12-19에 올렸다(런북 5-1절). 그래서 2는 rootless 쪽 경로를 따르게 되지만, 타이머와 아카이브가 아직 없어(S8-7, TD-17 17-2) 실제 경로와 `pf` 사용자 권한은 S8-7에서 확정한다. 6의 Discord 연락처와 Grafana 프로비저닝의 `$__file{}` 시크릿 확장은 아래 실측 뒤에도 운영 구성으로는 검증하지 않았다(S7-6). 5의 수치는 추정이다.

### 실측 확인 (2026-11-04)

로컬(WSL2, Grafana 13.3.0, promtool 3.15.1, systemd 255, Docker 29.8 rootful)에서 후속 결정의 미확인 항목을 돌려 봤다. 상세는 [F17](../design/features/17-ops-observability.md) §3.2·§16.1.0·§16.1.1·§16.3·§17에 있다.

| 항목 | 결과 | 설계 반영 |
|---|---|---|
| Grafana 시크릿 확장 | 프로비저닝 YAML에서 `$__file{}`와 `${VAR}` 둘 다 동작했다(가짜 수신 서버로 Discord 전송 확인). 시크릿이 없으면 alerting 프로비저닝 전체가 실패한다 | 개발 모드에서는 프로비저닝을 마운트하지 않거나 만들지 않는다. 운영은 배포 전에 점검한다 |
| 시험 알림 API | 13.3에서 예전 경로가 없어졌고, 새 경로의 `{uid}`는 연락처 이름을 base64url로 바꾼 값이다 | F17 §16.3 |
| 경보 식 | `promtool check/test rules`를 통과했다. 카운터를 미리 초기화하지 않으면 첫 건이 빠진다(실제 10건인데 increase가 9.45라 울리지 않았다). 표의 `\|`를 규칙 파일에 그대로 옮기면 영영 울리지 않는다 | 미리 초기화를 의무로 했고(F17 §3.2), 정본 규칙은 `\|`가 아니라 `|`로 쓴다 |
| systemd 유닛 | 문법은 통과했다. `OnCalendar`는 호스트 로컬 시간대를 따른다. `ReadWritePaths=$VAR`는 무시된다 | 설치 스크립트가 절대 경로로 바꿔 넣는다(`@PF_LOG_DIR@`) |
| 아카이브 스크립트 | 범위, gzip, 권한, `flock`이 동작했다. `date "+ 1 day"`에 8시간 오차가 있었고, `2>&1` 순서는 보존되지 않았다 | F17 §16.1.0 규칙 3개 |
| docker 그룹 | 읽기 전용 마운트로 호스트 `/etc/shadow`의 메타데이터가 root 권한으로 보였다(내용은 읽지 않았다). root와 같은 권한이라는 것이 확인됐다. rootless는 `uidmap` 하나가 없었다(설치에 sudo 필요) | 10 §5 대안 표. 결정은 S8-1(이후 ADR-054에서 rootless로 정함) |
| 임계값 | 규칙이 의도대로 울리고 꺼지는 것만 확인했다. 값이 적절한지는 트래픽 데이터 없이 판단할 수 없다 | 운영해 보고 조정 |
| `pf` 사용자 실제 권한 | root 없이 확인할 수 없었다 | S8-1 |

## 대안과 기각 이유
- **Loki + Grafana 검색**: 검색은 좋지만 컨테이너 2개와 수백 MB가 들고, 공개 대시보드와 로그 접근을 분리하는 설계가 따로 필요하다(사용자 선택에서 뺐다). 재검토 조건에 둔다.
- **앱 로그를 DB 표에**: 쓰기 부하가 정본 DB 성능을 깎고, 장애가 나면 로그도 같이 사라진다.
- **앱이 직접 일 단위 파일 회전**: 파일 핸들과 회전 로직을 앱이 떠안는다. stdout 규약(12-factor)을 지키고 수집은 호스트가 하는 편이 단순하다.
- **감사 로그를 파일로**: 행위와 원자적으로 묶이지 않아서 일어나지 않은 일이 기록될 수 있다.

## 결과
- 얻는 것: 시간 기준 보관, 개인정보 없는 접근 로그, 행위와 원자적으로 묶인 감사 기록, 조회 수단.
- 치르는 것: 아카이브 스크립트와 타이머를 운영해야 하고, `AuditWriter` 포트와 테이블이 늘며, usecase마다 감사 호출이 한 줄씩 붙는다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 로그에 금지 데이터가 샘 | `Redactor` 2차선, 센티널 문자열이 없는지 보는 시험, `pf_log_redactions_total`, nginx 형식에서 애초에 뺌 |
| 아카이브가 돌지 않아 로그를 잃음 | 마지막 성공 시각 지표와 경보, Docker 로그 크기 상한이 안전망 |
| 디스크가 가득 참 | 컨테이너당 200MB 상한과 7일 삭제, 디스크 사용량 지표(`pf_host_disk_used_ratio`·`HostDiskHigh`, F17 §16.2.1) |
| 감사 로그가 커짐 | 카테고리별 보관(7일/90일), 배치 삭제(ADR-025) |
| 로그 파일 접근 | 권한 0640, 외부 업로드와 백업에서 제외 |

## 검증 방법
- 단위: `Redactor` 거부목록과 패턴. 감사 기록이 행위와 같은 트랜잭션에 있는지(롤백하면 사라지는지). S1-14의 `modules/events/test/integration/audit-writer.test.ts`가 커밋·롤백과 `detail` 저장 형식을 본다.
- 통합: `?code=SECRET&state=X` 요청 뒤 접근 로그에 쿼리와 IP가 없는지, `req_id`로 접근 로그와 앱 로그가 이어지는지.
- 운영: 아카이브 스크립트의 7일 삭제, 감사 보관 규칙 동작. 컨테이너 로그 상한(20m×10)은 2026-12-19 운영 확인에서 다섯 컨테이너 모두 걸려 있었다(런북 8-5절 L4-12).
- 상태 파일: 파일 없음, 오래됨, `ok=false`를 구분하는 `StatusFileCollector` 시험과 경보 규칙 `promtool test`.

## 실서비스라면
중앙 로그 집계(Loki/ELK)와 변조 방지 저장소(WORM)를 두고, 알림을 연동하며, 감사 로그는 SIEM으로 내보낸다.

## 재검토 조건
`jq`로 로그 검색을 감당할 수 없을 때(Loki 도입). 감사 대상 행위가 늘 때. 로그 보관 기간을 바꿔 달라는 요구가 있을 때.

## 관련 ADR
ADR-007, ADR-008, ADR-023, ADR-025, ADR-026

## 개정 이력
- 2026-11-05: 위험 표의 디스크 사용량 지표가 약속만 있고 정의가 없던 공백을 `pf_host_disk_used_ratio`·`HostDiskHigh`(F17 §16.2.1)로 메웠다.
- 2026-12-22: 구현 현황을 적었다. `login_failed`의 `reason_code`에 `user_denied`를 더했다(DV-061). 백업 상태 파일 경로를 후속 결정 3의 규약 `status/<job>/last_run.json`으로 바로잡았다. 요청 로그 `req_id`와 `route` 템플릿이 설계와 다른 것을 TD-19 19-2로 올렸다.
- 2026-12-23: 요청 로그가 nginx 요청 ID와 `route` 템플릿을 쓰게 고쳐 TD-19 19-2를 닫았다(PR #39).
