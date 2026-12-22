# ADR-026: 데이터 보호를 위한 분류와 암호화
- 상태: Accepted
- 날짜: 2026-11-04
- 구현: 2026-12-22 기준 일부 구현했다. S1-12에서 `FieldCipher` 포트(`packages/kernel`)와 AES-256-GCM 구현·키링 해석(`packages/infra/src/crypto`)을, S1-13에서 컬럼 등급 맵(`classification.ts`)과 `check:classification`을 만들었고, 세션 토큰 SHA-256 저장과 OAuth state 쿠키 HMAC 서명은 S2에서 들어갔다. 암호화할 첫 필드인 `report.note`는 S6-8에서, 백업 `age` 암호화는 S8-4에서 만들며, 지금 운영 서버는 비밀을 `_FILE` 파일이 아니라 `.env` 환경변수로 받는다(DV-068).
- 근거: 사용자 요청("데이터 암호화 방법과 대상 필드 정의") / 사용자 선택(필드 암호화는 `report.note`만) / AES-256-GCM·AAD·변조 거부의 Bun 1.4.4 실측 / ADR-008(개인정보 최소화)·ADR-022(세션 토큰 해시)·ADR-023(IP 미저장·백업)
- 관련 문서: [database-schema.md](../domains/database-schema.md), [design/10](../design/10-security.md), [F16](../design/features/16-cross-cutting.md), [F17](../design/features/17-ops-observability.md)

## 맥락
이 사이트가 저장하는 개인정보는 적다. IP와 이메일을 받지 않는다. 그래서 암호화는 "전부 암호화"가 아니라 분류에 맞는 도구를 고르는 일이다. 필드 암호화는 DB에 접근할 수 있는 쪽을 막는 장치인데, 여기서 DB에 접근하는 주체는 서버 하나와 관리자뿐이다. 효과가 큰 곳에만 둔다.

## 결정
1. 데이터를 5개 등급으로 나누고 등급마다 보호 수단을 정한다(§분류).
2. 공통 보호는 모두 적용한다. 전송 TLS, 토큰 해시, 쿠키 서명, 백업 암호화(`age`), 시크릿 파일이다.
3. **필드 단위 암호화는 `guestbook.report.note` 하나에만 적용한다.** 다만 메커니즘(`FieldCipher` 포트, 키 ID, 회전)은 처음부터 일반형으로 만들어서 필드를 쉽게 늘릴 수 있게 한다.
4. 호스트 볼륨 암호화는 앱이 아니라 호스트가 책임진다고 문서에 적는다.

## 설계 상세

> 컬럼 단위 전체 구분표는 [database-schema.md §9.1](../domains/database-schema.md)에 있다. 코드에서는 모듈마다 `adapter/postgres/classification.ts`가 PUB·SYS·PSD·PII·HSH·ENC 등급을 컬럼에 붙인다. 아래는 등급별 요약이다.

### 분류와 보호
| 등급 | 데이터 | 보호 |
|---|---|---|
| 공개 | 방명록 본문·표시 이름, 반응 개수 | 없다(원래 공개 데이터). XSS는 텍스트 렌더로 막는다(ADR-008) |
| 가명 식별자 | 세션 ID, `actor_key`, `author_session_id`, `user_id` | 7일 뒤 익명화(ADR-008), 로그·지표 레이블에 쓰지 않음 |
| 개인 연결 | `user_account.github_id`·`login`·`display_name`, `report.reporter_key` | 평문으로 둔다. GitHub 공개 프로필 정보이고, `github_id`는 유일 조회와 관리자 허용목록 대조에 쓴다. 최소 수집(스코프 없음, 이메일 없음)이 보호 수단이다 |
| 자유 텍스트 | `guestbook.report.note`(신고자 메모, 200자 이하) | 필드 암호화(AES-256-GCM) |
| 비밀 | 세션 토큰, OAuth 서명 키, GitHub client secret, DB 비밀번호, 필드 키, 백업 키, tUSDC 민트 권한 키·devnet 수수료 대납 키(6d, devnet 전용, ADR-048 U28) | 아래 표 |

tUSDC 관련 키는 devnet 전용이다. 메인넷 키는 어떤 설정에도 두지 않는다. 수수료 대납 키에는 지갑당 횟수와 일일 총량 상한, 잔액 경보, 고갈 시 faucet 안내 폴백을 둔다(U29, ADR-048).

### 층별 보호
| 층 | 방식 | 세부 |
|---|---|---|
| 전송 | TLS | 방문자와 우리 PC 사이. Funnel은 TCP 프록시라 중계 서버가 복호화하지 못하고 TLS는 PC에서 끝난다(공식 문서). Funnel에서 nginx까지는 같은 호스트 안의 로컬 평문이다. Oracle 경로(선택적 후속, 추진하지 않음)라면 nginx가 TLS를 끝내야 하는데 G7 ③으로 확인하지 않았다. 컨테이너 사이 통신은 compose 내부 네트워크(비공개)다 |
| 세션 토큰 | SHA-256 해시 저장 | 토큰이 256비트 난수라 솔트나 느린 해시가 필요 없다(무차별 대입으로 맞힐 수 없다). 세션은 해시로 DB에서 바로 찾으므로 상수 시간 비교가 필요 없다. 앱이 비밀 값 두 개를 직접 비교하는 곳(OAuth `state`)은 양쪽을 SHA-256으로 같은 길이로 만든 뒤 `timingSafeEqual`로 비교한다. Bun에서 `timingSafeEqual`은 길이가 다르면 예외를 던진다(실측, F10 §16) |
| 쿠키 서명 | HMAC-SHA256 | OAuth 임시 쿠키(`OAUTH_STATE_SECRET`). `crypto.subtle`로 서명한다 |
| 비밀값 | `_FILE` 시크릿 파일 | 저장소와 이미지에 넣지 않고, 로그에서는 가린다(`SecretString`). 최소 공개 사이트는 아직 이 방식이 아니다. 서버의 `.env` 한 파일에서 서비스별로 필요한 키만 환경변수로 넘긴다(DV-068, TD-17 17-10 ②) |
| 백업 | `age` 암호화 | `pg_dump`를 수신자 공개키로 암호화해서 보관하고 외부에 올린다. **개인키는 서버에 두지 않는다**(사용자가 보관). 서버에는 비밀이 아닌 공개키(`BACKUP_AGE_RECIPIENT`)만 둔다 |
| DB 접근 | 서비스별 로그인 역할 | api, worker, ws-gateway(읽기 전용), migrator, backup이 각자 다른 접속 문자열(`secrets/database_url_<역할>`)을 쓰고, 감사 로그에는 추가 전용 권한만 준다. 비밀 하나가 새도 피해는 그 역할의 권한 안에서 그친다(설계 확정 2026-11-05, design/10 §5.1). 지금은 `packages/db/roles.json`의 `pf_api_rw`·`pf_worker_rw`·`pf_gateway_ro`와 `pf_migrator`까지 있고 `check:roles`가 표 등재를 검사한다. backup 역할은 아직 없고, 운영 서버는 역할들이 비밀번호 하나를 같이 쓴다(TD-17 17-10 ③) |
| 디스크 | 호스트 볼륨 암호화 | 집 PC는 LUKS 같은 호스트 설정으로 한다(선택, 앱 범위 밖). Oracle(추진하지 않음)은 블록 볼륨 기본 암호화 여부를 확인하지 않았다 |
| 필드 | AES-256-GCM | 아래 |

### 필드 암호화 메커니즘
| 항목 | 내용 |
|---|---|
| 포트 | `FieldCipher { encrypt(plain, aad): string; decrypt(envelope, aad): string }`(`packages/kernel/src/ports/field-cipher.ts`). 구현은 `packages/infra/src/crypto`(`node:crypto` AES-256-GCM, Bun 실측 통과)에 있다 |
| 봉투 형식 | `v1.<keyId>.<base64url(iv ‖ ciphertext ‖ tag)>`. iv는 12바이트로 매번 CSPRNG에서 새로 뽑고, tag는 16바이트다 |
| AAD(문맥 바인딩) | `"<스키마>.<테이블>.<컬럼>:<행 id>"`. 암호문을 다른 행이나 컬럼으로 옮기면 복호화가 거부된다(실측: AAD 불일치와 변조 모두 거부) |
| 키 | 키링 파일(비밀): `{ active: "k2", keys: { k1: <32바이트 base64>, k2: … } }`. 키 ID가 봉투에 들어 있으므로 복호화할 때 그 키를 고른다 |
| 키 위치 | 시크릿 파일 `FIELD_KEYS_FILE`(api·worker). DB와 같은 곳에 두지 않는다 |
| 회전 | ① 새 키를 추가하고 `active`를 바꾼다(새로 쓰는 값은 새 키로). ② 재암호화 잡(`worker rotate-field-keys`)이 배치마다 짧은 tx(ADR-025)로 옛 키 행을 새 키로 다시 쓴다. 멱등이다. ③ 남은 행이 0인 것을 확인한 뒤 옛 키를 지운다 |
| 확장 | 필드가 늘어도 같은 포트를 쓴다. 필드가 많아지거나 키를 나눠야 하면 KEK/DEK 봉투 암호화(DEK를 KEK로 감싸 DB에 저장)로 올린다. 재검토 조건에 넣었다 |
| 검색·인덱스 | 암호화한 필드는 검색, 정렬, 인덱스 대상으로 쓰지 않는다(`note`는 해당 없음) |
| 실패 | 복호화 실패(키 없음, 변조)는 `PermanentError`다. 화면에는 "복호화 불가"로 보이고, 지표 `pf_field_decrypt_failures_total{field}`를 올리며, 로그에 평문과 키를 남기지 않는다 |

### `report.note`의 흐름
```mermaid
sequenceDiagram
    participant V as 방문자
    participant A as api (ReportEntry)
    participant C as FieldCipher
    participant D as 쓰기 모델
    participant M as 관리자
    V->>A: POST /reports {reasonCode, note}
    A->>C: encrypt(note, "guestbook.report.note:<reportId>")
    A->>D: tx: report.note_enc = 봉투 (이벤트에는 note 미포함)
    M->>A: GET /api/admin/reports/{id}/note
    A->>D: report.note_enc 조회 (쓰기 모델, 명령 쪽 읽기 예외)
    A->>C: decrypt(note_enc, 같은 문맥)
    A-->>M: note (관리자만, 접근 로그에는 reportId 만)
```

- 컬럼은 `note`가 아니라 `note_enc`(text, 봉투)다. 평문 컬럼은 없다. 길이 제한(200자)은 암호화하기 전에 앱에서 검사한다.
- 읽기 모델, 이벤트, 로그에 `note`를 싣지 않는다(05 정본). 관리자 큐 목록에는 `reasonCode`만 보이고, 메모는 상세 조회 `GetReportNote`(GB-27)를 부를 때만 복호화한다.
- 신고가 `resolved`된 뒤에도 `note_enc`는 보관 정책을 따른다(글과 함께 보관).

### 암호화하지 않는 것과 이유
| 대상 | 이유 |
|---|---|
| 방명록 본문·표시 이름 | 공개 데이터 |
| `github_id`·`login` | 공개 프로필이고 유일 조회와 허용목록 대조에 쓴다. 암호화하면 블라인드 인덱스가 필요해 얻는 것보다 복잡해진다 |
| outbox/inbox `payload`, `request_key.response_body` | 공개 데이터이고 7일, 24시간 뒤 지운다 |
| 세션 ID·`actor_key` | 가명 식별자이고 만료되면 익명화한다 |

## 대안과 기각 이유
- **`pgcrypto`로 DB 안에서 암호화**: 키가 SQL, 로그, `pg_stat_statements`에 드러날 수 있다. 앱에서 암호화해야 키 경계가 DB와 분리된다.
- **개인 연결 필드 전부 암호화**: `github_id` 조회 때문에 블라인드 인덱스(HMAC)가 필요하고, 공개 정보라 보호해서 얻는 것이 적다(사용자 선택에서 뺐다).
- **처음부터 KEK/DEK 봉투**: 필드가 하나뿐인 지금은 과하다. 키링과 키 ID로 시작하고 올라갈 길은 남겨 뒀다.
- **볼륨 암호화를 앱이 보장**: 호스트마다 수단이 다르다(집 PC, 선택적 후속인 Oracle 포함). 앱 범위 밖으로 두고 문서에 적는다.

## 결과
- 얻는 것: 분류 기준이 문서로 남는다. DB 덤프나 백업이 새도 신고 메모와 백업 전체는 보호된다. 암호화 경로가 일반형이라 필드를 늘리기 쉽다.
- 치르는 것: `FIELD_KEYS_FILE` 키를 관리(백업, 회전)해야 하고, 관리자 메모 조회 경로(`GetReportNote`)가 하나 늘어난다. 키를 잃으면 메모를 되살릴 수 없으므로 키링 백업은 백업 키와 따로 보관한다.

## 위험과 완화
| 위험 | 완화 |
|---|---|
| 키 분실 | 키링을 백업 개인키와 다른 안전한 곳에 보관한다. 잃어도 메모만 잃고 글은 상관없다 |
| 같은 iv 재사용 | iv는 매번 CSPRNG 12바이트로 뽑고, 단위 시험에서 중복을 검사한다 |
| 평문이 로그·지표로 샘 | `SecretString`과 `Redactor`를 쓰고, 로그에 센티널 문자열이 없는지 시험한다 |
| 회전 중 일부 행이 옛 키 | 봉투에 키 ID가 있어서 키링 전체를 시도하지 않고 ID로 키를 고른다 |
| 백업 개인키 유실 | 사용자가 개인키 사본을 오프라인으로 보관하고, 복구 시험에서 복호화를 확인한다 |

## 검증 방법
- 단위: 왕복, AAD 불일치 거부, 변조 거부, iv 중복 없음, 키 ID 선택, 회전 재암호화 멱등. S1-12에서 `packages/infra/test/crypto/field-cipher.test.ts`로 만들었다.
- 통합: `pg_dump` 결과에 센티널 평문이 없는지(`packages/infra/test/integration/field-cipher-dump.test.ts`), 로그와 지표에 평문이 없는지(08) 본다.
- 정적 검사: `check:classification`이 등급이 빠진 컬럼과 ENC 이름 규칙(`_enc` 접미, 같은 표에 같은 이름의 평문 컬럼 없음)을 잡는다. ENC 컬럼을 `FieldCipher` 없이 쓰는 호출 경로는 이 검사가 보지 않는다.
- 복구 시험: 암호화된 백업을 개인키로 풀어 복원한다(F17 §백업).

## 실서비스라면
KMS나 HSM으로 KEK를 관리하고, DB는 TDE나 볼륨 암호화를 쓰며, 키 접근 감사와 자동 회전을 둔다.

## 재검토 조건
암호화 필드가 3개 이상으로 늘 때(KEK/DEK로 올린다). 이메일 같은 개인정보를 받게 될 때. Oracle을 쓰게 되고 그 볼륨 암호화가 기본 제공이 아니라고 확인될 때.

### 메모 (2026-11-04, Phase 설계 반영)
Phase 1~6 설계로 ENC 필드가 M1의 1개에서 논리 필드 7개(컬럼 8개)로 늘어난다. `report.note_enc`(M1), `order.shipping_address_enc`(Phase 3), `payment.provider_payment_key_enc`·`escrow_dispute.reason_enc`(Phase 5), `fulfillment_order.recipient_enc`·`chat.message.body_enc`(+읽기 사본)·`chat.report.snapshot_enc`(Phase 6)다. 위 재검토 조건("3개 이상")에 걸리므로 KEK/DEK 상향은 Phase 5 착수 전에 한다. 통합표, 상향 작업 항목, PII 이벤트 지침은 [phases/00 §9.3~9.6](../design/phases/00-platform-evolution.md)에 있다. 이 시점(U14)은 2026-11-05에 확정됐다(phases/00 U14).

## 관련 ADR
ADR-008, ADR-022, ADR-023, ADR-024, ADR-025

## 개정 이력
- 2026-12-22: 구현 현황을 적고 문장을 다듬었다. 제목의 대시를 없애고 '데이터 보호를 위한 분류와 암호화'로 고쳤다. 코드와 맞지 않던 서술을 고쳤다. 포트 경로와 인자 이름은 `packages/kernel/src/ports/field-cipher.ts`의 `encrypt(plain, aad)`로, 세션 토큰 비교 서술은 "DB 동등 조회라 상수 시간 비교가 필요 없고, `timingSafeEqual`은 OAuth `state` 비교에 쓴다"(F10 §3.1, `oauth-state-codec.ts`)로 고쳤다. 운영 서버의 비밀 전달 방식(DV-068, TD-17 17-10 ②)과 DB 역할의 현재 범위(`roles.json`, TD-17 17-10 ③)를 적었다. 메모 끝의 "U14는 사용자 확정 대기"를 2026-11-05 확정으로 고쳤다.
