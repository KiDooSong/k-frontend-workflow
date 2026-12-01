# Scoped raw entry and syntax cache contracts — #368

> **HISTORICAL — 2026-12-01 검증 기록.** 현재 구현 상태의 정본은
> [roadmap-current.md](../../roadmap-current.md)와
> [scoped-work.md](../../../frontend-workflow-kit/docs/reference/scoped-work.md)다.
> 공개 합성 fixture만 사용했으며 consumer 원문은 포함하지 않는다.
>
> **후속 검증:** 이 기록의 `b732582` 이후 외부 리뷰에서 public raw 행 조회의 P2
> 성능 회귀와 self-restoring species의 P3 canonical 인증 누락을 확인했다.
> 당시 테스트 통과와 독립 리뷰 결과는 이 두 반례의 부재를 보장하지 않았다.
> 수정 및 확장 검증은 [PR #369 후속 기록](scoped-public-rows-and-canonical-provenance-369.md)을 따른다.

## 범위와 기준

[#368](https://github.com/KiDooSong/k-frontend-workflow/issues/368)의 P2 두 건과
P3 두 건을 병합된 main `46e249d4eaccdfd32f37f4638b5be5c1e9aafc10`에서 재현했다.
원본 P2 스크립트는 이전 `ff286faa977f2396b421b028daddc5db100f151b`에서도 실행했다.
Linux x64의 Node v20.20.2와 v24.22.3을 사용했다.

이번 계약은 명시적 raw의 현재 entry·node·table 소속과, 파생 결과를 다음 호출에
재사용할 수 있는 조건이다. 작성 뷰만 검사하지 않고 parser, graph, reference
resolver, 공개 API-row batch와 input-source resolver의 보관 경계까지 확인했다.
일회 평가 전체의 모든 상태나 외부 라이브러리의 임의 전역 변경을 지원한다는
보장은 아니다. 기존 파일·metadata·hash·read-set 검증 및 사람의 binding/approval
권한은 변경하지 않는다.

## 원본 네 항목

| 항목 | 기준 버전 | 수정 계약과 관측 |
| --- | --- | --- |
| P2: 같은 physical home의 다른 raw entry로 표 선언만 이동 | owner와 GENERATED continuation이 선언 Map을 합쳐 표를 복원 | node를 공급한 entry의 선언 안에서만 연결. Unknown/API, 양방향 이동, native/copied node 모두 이전 선언을 빌리지 않음 |
| P2: formatted 빈 H2 복사본에서 `text`를 잃음 | 본문 끝에 literal home을 새로 합성 | 기존 title/slug와 충돌하는 출처 없는 빈 복사본은 `SW-REF-SNAPSHOT`. text 생략·undefined·null 동일 |
| P3: 같은 table node에 서로 다른 DTO 선언 | 마지막 DTO가 Unknown 분류를 결정 | 서로 다른 DTO identity는 명시 오류. 같은 node·같은 DTO 반복은 중복 제거 |
| P3: global Array species가 파생 배열의 순회를 변경 | native protocol 복원 후에도 이전 작성 뷰·행 판정 재사용 | 입력·구성 조건이 안정적이고 구성이 정상 완료된 결과만 저장. 실제 custom 동작은 최초 호출에서 소비 |

정상 GENERATED continuation, 같은 entry의 nodes-only copy, 정확한 node identity
우선과 유일한 위치 fallback, 원래 table DTO identity는 유지한다. 원본 parser
section의 출처가 있거나 정확한 text로 구별되는 빈 복사본은 유지한다. 원문 어느
label과도 충돌하지 않는 새 빈 label은 text 없음/빈 문자열로 추가할 수 있다.

## 구현 경계

표 선택에는 `{ node, entry }`를 함께 유지한다. 동일 authoring home으로 정렬해도
각 node의 선언 출처를 잃지 않는다. 위치 fallback 색인은 entry마다 필요할 때
한 번 만들며, 선언 Map을 다른 entry와 합치지 않는다.

`syntax-traversal.mjs`는 Array constructor/species, 실제 순회 메서드 및 iterator
`next`의 descriptor를 검사한다. 검사를 위해 custom getter나 constructor를
호출하지 않는다. `reuseStableSyntax()`는 안정된 기존 hit를 유지하고, miss에서는
구성 전후 조건이 모두 적격하며 정상 반환한 경우에만 저장한다.

이 조건을 AST source cache·shared raw·active syntax pin, public/canonical authored
view·Unknown row facts, H3/selection spans, graph table/row/definition/Tracking
색인, reference resolver의 공유 encoding과 local 파생 색인에 적용한다.
불안정한 parser 결과는 동결됐다는 이유만으로 native node로 인증하지 않는다.
API-row batch와 input-source resolver도 인증된 shared raw만 지역 보관한다.

Graph의 native table/definition 색인은 parser 인증 immutable node로 한정한다.
절별 행 색인은 canonical section만 사용하고, custom raw의 일반 section 조회는
현재 entry 목록을 직접 읽는다. 따라서 같은 객체의 header·row·definition·절
membership 변경 후에도 warm 결과와 fresh raw 결과가 일치한다. Canonical section
색인, 이미 안정적으로 만든 public/canonical view와 비어 있는 정상 Tracking
색인의 재사용은 유지한다.

## 독립 리뷰에서 추가로 고정한 공개 경로

| 발견한 경계 | 수정 전의 지속 오류 | 수정 후 |
| --- | --- | --- |
| P2: mutable API table header | authored view가 재구성돼도 graph는 이전 API header를 사용 | 같은 raw와 fresh clone 모두 현재 non-API header를 보고 shorthand 거부 |
| P3: fully cold parser | 첫 custom species가 만든 children 0개 AST를 source cache가 재사용 | 복원 후 같은 body를 다시 파싱해 정상 table/Unknown home 회복 |
| P3: resolver table encoding | pair iterator가 빈 row 객체를 만들고 같은/새 canonical resolver가 모두 missing 유지 | canonical/public 모드의 같은/새 resolver 모두 정상 행 선택 |
| P2: 같은 raw.sections 배열에서 H2 삭제 | warm graph만 삭제된 절의 참조를 계속 반환 | warm/fresh 모두 missing, 생존 Notes 조회 유지 |
| P3: API-row batch 지역 pin | global syntax가 회복돼도 같은 batch만 이전 빈 view 사용 | 같은 batch와 새 batch가 같은 정상 row context 반환 |
| P3: input-source 지역 pin | content는 정상이어도 같은 resolver의 선택 span이 계속 빈 상태 | 같은/새 resolver가 content를 유지하고 `[[22,40],[43,62]]` 반환 |

Mutable tree의 reference definition 삭제, 일반 절의 tableNodes 삭제, API table의
행 삭제도 같은 graph cache 경계의 회귀로 고정했다. 모두 원래 warm 허용/fresh
거부가 달랐으며 수정 후에는 동일하게 거부한다.

## 재현·회귀 결과

[scoped-work-raw-contracts.test.mjs](../../../frontend-workflow-kit/scripts/lib/scoped-work-raw-contracts.test.mjs)의
신규 **34개 테스트**는 기준 버전에서 양 Node 모두 **29개 실패·5개 대조군 통과**,
수정 source에서 **34/34 통과**했다. 각 test는 공개 함수의 결과·예외·정상 prewarm
보존을 검사한다. Pack harness 및 기존 wildcard package/CI 경로에 연결했다.

[scoped-raw-entry-contracts.mjs](../../benchmarks/scoped-raw-entry-contracts.mjs)는
production instrumentation 없이 실제 임시 파일과 공개 API로 **54개 관측**을
기록한다. 기본 모드는 기준 버전의 오류도 기록하고, `--check`는 수정 후 계약을
검사한다. 양 Node에서 source와 실제 packed payload의 `--check`가 통과했다.
각 버전의 `cases` 전체 JSON은 Node 간 동일하며 수정 source와 payload도 동일하다.

| 전체 cases SHA-256 | 값 |
| --- | --- |
| 기준 `46e249d` | `18011b84c80c587b70842743e921cfd98af78aa6786d58e1768cf6f7da046175` |
| 수정 source/packed | `dc9360c556c690fe546284d7320f344a83c6256d7da3b9dda38f0c9945a71f19` |

Reference resolver pair-species getter는 실제 첫 호출에서 전후 모두 8회이고,
stable encoding prewarm 대조군은 0회다. 완전히 cold한 source factory의 실제 첫
custom 호출은 393→1,067회다. 불안정한 syntax 재사용을 제거해 실제 parsing 경로가
바뀐 값이며, descriptor 기반 eligibility 검사에서 getter를 실행한 횟수가 아니다.
Custom 입력의 재구성 비용을 정상 consumer의 성능 변화로 해석하지 않는다.

### 실제 배포 검증

`kit:pack`의 **317개 manifest 파일**을 hash 검증하고 source bytes와 대조했다.
consumer package.json은 pack 생성물이며 LICENSE는 repository root와 비교했다.
검사용 driver만 payload에 추가하고 runtime을 source로 덮어쓰지 않았다.

- Node 20 packed harness: **resolver 1,020/1,020·구문 수명 62/62 및 전체 harness 통과**.
- Node 24 actual payload 관련 테스트: **14개 파일 **458/458 통과****.
- 추가 packed gate: input syntax 8, compact Evidence 12, advisory 5, frontmatter 21, table selection 13, shared reference 3, readiness/binding-status CLI 13, progress 10, source admission CLI 4개 모두 통과.
- 두 Node의 최종 public benchmark: **54개 관측 전부 통과**, source/payload 동등.

### 이전 수정의 보존

- **#363:** N=500/1,000/2,000/4,000 × Node 20/24에서 기준 original·수정 original·수정
  diagnostic 총 24개 프로세스의 전체 JSON을 bytes로 비교했다. 후보 검사·lookup·
  보관 원소는 N+1, 공유 Set은 2개, complete membership·label 검사는 N이다.
  추가된 label 오류 분기와 겹치지 않도록 benchmark 삽입 위치를 negated lookup으로
  구별했으며 진단 실행의 전체 결과도 원본과 같다.
- **#365–#366:** 원본 nodes 복사·비움·자기교체 getter와 공개 편집 보존이 유지됐다.
  기존 benchmark semantic SHA-256은
  `64c74803d4770a88c2815cee375120ff8a81f15eef38b294788c395031b49dd6`으로 동일하다.
- **#359:** API 32/64/128/256개 × standalone/snapshot × Node 20/24의 16개 조합에서
  원본·계측 전체 JSON이 같고 이전 수정본과도 같다. 참조 문서 open은 standalone
  35회·snapshot 31회를 유지한다.
- **#355–#358:** 원본 참조·공개 편집·Tracking 삭제와 실제 `8a66aa6` binding 업그레이드를
  양 Node에서 재검사했다. API 관계 추가는 `stale-basis`와 관련 두 unit 차단을 만들고,
  갱신한 current binding은 명시 blocks를 사용한다. 전체 결과 90,381 bytes와 hash
  `22d72ae3db0bba17ce1d2fc4aaceedfb68114c9bd3eaae859744b7dffc7a51c4`를 유지한다.
- **#344–#354:** 구문 수명 5개와 Unknown·Evidence 읽기·완료 배치 보관·iterator·Tracking
  5개 재현의 전체 JSON이 이전 수정본과 bytes 단위로 같다. Node 24 공개 applicability
  계측에서 Tracking 색인 1회·600행, Evidence 읽기 21회, 완료 resolver view 0개를 유지한다.
- **#360 및 #364:** raw section 삭제·active 편집 보존, 중첩 list getter `1→2`, tree getter
  `1→0→0` 및 실제 tree getter 3회 소비가 양 Node에서 유지된다.

같은 호스트에서 검증을 병행했으므로 elapsed/RSS는 성능 개선 근거로 사용하지 않았다.

## 리뷰 규칙과 결과

작성자와 분리된 **Standards** 및 **Spec/correctness** 리뷰를 독립 실행했다.
각 리뷰어는 repository 파일을 편집하지 않고 공개 API probe를 별도로 만들었다.

| 라운드 | 발견 및 처리 |
| --- | --- |
| 1 | Spec: mutable graph header P2·fully cold parser P3. 원본 22개 경계는 통과. 두 경로 수정·회귀 추가 |
| 2 | Standards: shared/local resolver encoding P3. 같은/새 resolver 회복을 함께 수정·검증 |
| 3 | Spec: custom raw H2 membership P2. Standards: API/source factory 지역 pin P3 두 경로. 모두 수정·회귀 추가 |
| 4 | Standards·Spec 모두 추가 수정 요청 없음. 검토 범위 내 남은 P0/P1/P2/P3 각각 0건 |

PR은 Draft로 생성하고, 같은 HEAD의 `validate-example`·`compat-smoke`·`macos-smoke`
성공을 확인한 뒤 ready로 전환한다. CI 링크와 최종 HEAD는 PR 본문에서 확인한다.
이 기록 자체는 merge나 사람의 승인·binding 갱신을 대신하지 않는다.

## 재실행

Repository root에서 실행한다. 결과 파일은 기존 파일과 겹치지 않게 새로 지정한다.

```bash
node frontend-workflow-kit/scripts/pack-frontend-workflow-kit.mjs --out /tmp/frontkit-entry-contracts
ln -s "$PWD/frontend-workflow-kit/node_modules" /tmp/frontkit-entry-contracts/node_modules
node kit-dev/benchmarks/scoped-raw-entry-contracts.mjs /tmp/frontkit-entry-contracts --check --result /tmp/raw-entry-contracts.json
node kit-dev/benchmarks/scoped-raw-empty-clone.mjs /tmp/frontkit-entry-contracts 4000 --candidates --check --result /tmp/raw-empty-entry-contracts.json
node kit-dev/benchmarks/scoped-raw-stability.mjs /tmp/frontkit-entry-contracts --check --result /tmp/raw-prior-contracts.json
node --test --test-reporter=tap frontend-workflow-kit/scripts/lib/scoped-work-packed.test.mjs
```
