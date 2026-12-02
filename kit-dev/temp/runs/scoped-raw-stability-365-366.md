# Scoped raw source and cache stability — #365–#366

> **HISTORICAL — 2026-11-30 검증 기록.** 현재 구현 상태의 정본은
> [roadmap-current.md](../../roadmap-current.md)와
> [scoped-work.md](../../../frontend-workflow-kit/docs/reference/scoped-work.md)다.
> 공개 합성 fixture만 사용했으며 consumer 원문은 포함하지 않는다.

> **2026-12-01 후속:** 당시 검사에서 빠진 GENERATED 연속 항목 간 선언 이동,
> text 없는 빈 부분 복사본, 상충 DTO 및 global Array species의 cache publication은
> [#368 후속 검증](scoped-raw-entry-contracts-368.md)에서 다룬다. 아래 수치는 당시 실행 결과다.

## 범위와 기준

[#365](https://github.com/KiDooSong/k-frontend-workflow/issues/365)의 두 경로와
[#366](https://github.com/KiDooSong/k-frontend-workflow/issues/366)의 자기교체 접근자를
병합된 main `ff286faa977f2396b421b028daddc5db100f151b`에서 재현했다.
이 커밋은 PR #362의 최종 후보 `0e2e733b9ca5b9696aec214694975c12f59fd831`과
같은 tree다. 비교용 `92c401868763b8dc2fe0d7860efdfbb80c7750df`도 실제 payload로
실행했다. #365는 병합본의 회귀이며, #366의 tree 자기교체는 이전 버전에도 있었다.

이 기록은 [#363–#364 검증](scoped-raw-contracts-363-364.md)에서 빠진
부분 복사·빈 선택·구성 도중 변하는 입력을 보완한다. Linux x64의
Node v20.20.2와 v24.22.3을 사용했다. consumer의 미등록 npm alias는 이번 범위가 아니다.

## #365 — 현재 선택과 선언된 표 출처의 연결

이전 구현은 `section.nodes`의 표와 `section.tableNodes`의 표가 같은 객체여야
작성 표로 연결했다. `nodes`만 깊은 복사하면 물리 위치는 같지만 identity가 달라져
표가 빠졌다. 실제 `scopedUnknownHomes()`에서는 그 행이 authored Unknown 대신
일반 근거로 분류됐다. 다른 경로에서는 원래 본문이 있던 Notes의 `nodes=[]`를
물리 출처가 없는 모호한 절로 판정해, 같은 문서의 Unknowns 조회도 실패했다.

표 연결은 정확한 identity를 우선하고, 그다음 **현재 entry가 선언한 표** 안에서
유일한 node type/start/end를 찾는다. 반환값은 선언된 raw table node와 DTO를
유지하므로 Unknown home의 중복 판정과 Tracking 해석이 같은 출처를 사용한다.
현재 선택의 물리 owner, literal heading 및 GENERATED 제외 조건도 함께 검사한다.
정확한 identity가 없어 물리 위치로 연결해야 하는데 서로 다른 선언 후보가 둘이면
추측하지 않고 명시 오류를 낸다.

원본 parser section에도 H2 provenance를 WeakMap으로 연결한다. 이 정보는
현재 nodes가 비었을 때만 사용하며, 교체한 node 배열이나 현재 node가 가리키는
새 출처보다 우선하지 않는다. detached copy에는 title/slug/정확한 raw text의
공유 후보 색인을 사용한다. 원래 비어 있던 절뿐 아니라 지금 nodes를 비운 절도
찾을 수 있도록 모든 physical home을 한 번 색인한다. source 전체나 별도 tree를
보관하는 새 cache는 추가하지 않는다.

## #366 — 구성 전후의 입력으로 캐시 허용 판정

이전 구현은 작성 뷰를 만든 **뒤** raw snapshot을 저장했다. getter가 이전 값을
반환하면서 자신을 다른 일반 data property로 교체하면, 첫 결과는 이전 입력에서
왔는데 cache 근거는 새 입력이 됐다. 다음 조회는 둘을 같은 상태로 오인했다.

수정본은 getter/proxy를 실행하지 않는 descriptor 검사로 구성 전 snapshot을
확보하고, 실제 구성과 필요한 node-budget 계산 뒤 snapshot을 다시 비교한다.
구성 전 입력이 적격하지 않았거나 전후 구조가 다르면 그 결과는 해당 호출에만
반환한다. 이런 결과로 기존 stable public prewarm을 덮어쓰지 않는다.
처음부터 적격하지 않은 결과에는 보관하지 않을 cache의 node-budget 계산도 하지 않는다.

검사는 자기교체 tree/section/nested getter, proxy와 iterator를 포함한다.
처음과 끝이 모두 일반 데이터인 경우도 확인한다. 실제 Array species 실행 중
이미 읽은 metadata가 바뀌는 회귀는 구성 전 적격성 확인만으로 부족하고
**전후 값 비교도 필요함**을 고정한다. 일반 stable raw의 공개 편집값과
canonical tree의 별도 색인 재사용은 계속 유지한다.

## 공개 호출에서 확인한 결과

[scoped-raw-stability.mjs](../../benchmarks/scoped-raw-stability.mjs)는 실제 임시
ScreenSpec 파일과 공개 reference resolver, authored helper, Unknown home 및
graph Tracking helper를 사용한다. production source를 바꾸거나 계측하지 않는다.

| 조건 | `ff286fa` | 수정본 |
| --- | --- | --- |
| Unknown의 `nodes`만 복사 | `authored:false`인 home 1개 | `authored:true`인 home 정확히 1개, 원래 table DTO 유지 |
| API의 `nodes`만 복사 | 정상 Tracking 거부 | 정상 Tracking 유지 |
| 그 뒤 실제 `tableNodes`/`tables` 제거 | Tracking 거부 | 계속 거부 |
| 본문이 있던 Notes의 `nodes=[]` | Notes·Unknowns 모두 `SW-REF-SNAPSHOT` 오류 | Notes는 빈 상태, Unknowns는 표 1개 유지 |
| 자기교체 `tree.children`: 첫 반환 뒤 API 표 제거 | 첫 조회 이후에도 표 1개, 이후 Tracking 두 번 허용 | 첫 조회 1개 → 이후 0개, 이후 Tracking 두 번 모두 거부 |
| 불안정 조회 전에 공개 작성 뷰 편집 | body-only 조회의 view 교체 | 기존 view identity·header·cell 편집 보존 |
| 자기교체 Unknown `nodes`: 첫 반환 뒤 표 추가 | 다음 조회도 `authored:false` | 다음 두 조회 모두 `authored:true` |
| 같은 물리 API 표를 가리키는 current home 복제 | 표 수 `[1,0]` | `[1,1]`, 중복 Tracking 모호성은 거부 |

Tracking 자기교체 재현은 **첫 authored 조회 → 후속 graph Tracking 조회** 순서를
고정한다. graph helper를 먼저 호출하면 definitions 순회가 getter를 먼저 소비해
결함을 가릴 수 있다. 다른 절·GENERATED 영역의 같은 셀을 빌리는 대조군은 계속
거부되며 모든 fixture의 canonical Tracking·Unknown 분류·home identity는 유지된다.

원본 이슈 스크립트도 별도로 실행한다. #366은 tree의 표 수 `1→0`, section의
표 수 `0→1`이 되어야 하고, 각 자기교체 getter는 실제 구성에서 한 번만 실행된다.
처음 getter가 반환한 해석과 다음 호출에서 이미 바뀐 입력의 해석을 구분한다.

## 회귀 테스트와 배포 검증

새 테스트 21개는 authored isolation 14개와 실제 graph/Unknown 소비자 7개다.
수정 전에는 **17개 실패, 4개 대조군 통과**다. #365는 8개 실패·4개 통과,
#366은 9개 모두 실패했다. 수정 전 로그에 사용한 payload와 새 baseline payload의
authored/AST/graph/uncertainty runtime bytes가 같은 것도 확인했다.

수정 source의 authored isolation **57/57**, graph cache **23/23**은
Node 20·24에서 모두 통과했다. 최종 검사는 `kit:pack`으로 생성한 실제 payload에
test driver만 복사해 실행하며 runtime 파일을 source로 덮어쓰지 않는다.
manifest의 316개 파일 hash와 source bytes를 대조한다. `package.json`은 pack이
생성하는 consumer manifest이며, LICENSE는 repository root의 원문과 비교한다.

Node 24 actual pack의 관련 8개 파일은 **302/302 통과**했다. 두 Node에서 원본
이슈 스크립트 및 새 public benchmark의 `--check`도 통과했다. benchmark의
모든 `cases` JSON은 두 버전에서 동일하며 semantic SHA-256은
`64c74803d4770a88c2815cee375120ff8a81f15eef38b294788c395031b49dd6`이다.
버전을 표시하는 report의 `node` 필드는 서로 다르다.

Node 20의 `scoped-work-packed.test.mjs`도 실제로 pack을 만든 뒤 전체 harness를
통과했다. resolver **986/986**, 구문 수명 **62/62**와 input syntax 8개,
compact Evidence 12개, advisory 5개, frontmatter 21개, table selection 13개,
shared reference 3개, readiness/binding-status CLI 13개, progress 10개,
source admission CLI 4개가 통과했다. packed runtime bytes와 manifest 검사,
package/CI 연결 검사도 통과했으며 전체 harness 실행 시간은 약 212초였다.

### 이전 수정의 보존

- **#363:** N=500/1,000/2,000/4,000의 각 Node에서 baseline original,
  fixed original, fixed diagnostic을 별도 프로세스로 실행했다. 총 24개 실행의
  해당 전체 결과 파일을 bytes로 대조했으며, 두 Node와 이전 기록의 hash도 같다.
  후보 검사·lookup·보관 원소는 각각 N+1(501/1,001/2,001/4,001), 공유 Set은 2개,
  complete membership 검사와 label 검사는 N이다. 원래 비어 있지 않은 home도
  색인하는 변경이 같은 후보 배열의 제곱 보관을 다시 만들지 않는다.
- **#364:** 원본 list getter는 `1→2`, tree getter는 `1→0→0`의 현재 값을 반영한다.
  tree getter 호출은 이전 5회에서 **3회**로 줄었다. 불안정한 결과에 불필요한
  cache budget 순회를 생략한 변화이며 의미 결과는 같다. constructor 접근자의
  실제 소비와 cache 제외 검사도 두 Node에서 통과했다.
- **#359:** API 32/64/128/256개 × standalone/snapshot × Node 20/24의 16개 조합에서
  원본과 계측 실행의 전체 JSON이 같고, 기존 baseline 결과와도 같다.
  같은 참조 문서의 open 수는 standalone 35회, snapshot 31회로 유지됐다.
- **#355–#358:** 공개 원본 세 문제와 실제 `8a66aa6` 바인딩 업그레이드를 두 Node에서
  재검사했다. `decision_refs` 추가와 오래된 바인딩의 적용 범위 확대는
  `stale-basis`가 되어 api·explicit만 차단하며, 갱신한 current 바인딩은 명시
  blocks를 사용한다. 전체 binding 결과 90,381 bytes는 이전 수정본과 같고
  SHA-256은 `22d72ae3db0bba17ce1d2fc4aaceedfb68114c9bd3eaae859744b7dffc7a51c4`다.
- **#344–#354:** 구문 수명 5건, Unknown·Evidence reads·완료 배치 보관·iterator 4건,
  미적용 Decision의 API Tracking 색인 1건을 actual pack에서 실행했다.
  10개 전체 결과가 이전 수정본과 bytes 단위로 같다. Tracking은 색인 1회·600행,
  Evidence는 21회 읽기, 완료 resolver view는 0개를 유지했다.
- **#360–#361:** raw 섹션 삭제와 active scope 공개 편집 보존을 두 Node에서 확인했다.
  업그레이드 README/COMMANDS/upgrade-notes와 package scripts는 변경하지 않았다.

같은 호스트에서 다른 검증도 병행했으므로 elapsed/RSS는 성능 개선 근거로 사용하지
않았다. #363의 회귀 여부는 실제 후보 작업량·보관량과 전체 결과 비교로 판단했다.

## 확인 경계

- 이번 보완은 raw의 선언된 표 source와 cache admission을 함께 고정한다.
  `nodes`의 복사된 descendants를 선언된 table DTO의 새 권위로 승격하지 않는다.
- 원본 provenance를 잃은 실제 모호한 detached partial clone은 계속 오류다.
  해당 오류를 막기 위해 무관한 표를 복원하거나 canonical cache를 빌리지 않는다.
- 공개 합성 재현과 배포 runtime 검증은 consumer 전체 실행 시간이나 OOM 해소를
  입증하지 않는다. 부작용을 가진 custom 입력에는 재구성 비용이 발생할 수 있다.

## 재실행

repository root에서 실행한다. 출력 경로는 기존 결과와 겹치지 않게 새로 잡는다.

```bash
node frontend-workflow-kit/scripts/pack-frontend-workflow-kit.mjs --out /tmp/frontkit-raw-stability
ln -s "$PWD/frontend-workflow-kit/node_modules" /tmp/frontkit-raw-stability/node_modules

node kit-dev/benchmarks/scoped-raw-stability.mjs /tmp/frontkit-raw-stability --check --result /tmp/raw-stability.json
node kit-dev/benchmarks/scoped-raw-empty-clone.mjs /tmp/frontkit-raw-stability 4000 --candidates --check --result /tmp/raw-empty-counted.json
node kit-dev/benchmarks/scoped-raw-nested.mjs /tmp/frontkit-raw-stability --check
node kit-dev/benchmarks/scoped-raw-sections.mjs /tmp/frontkit-raw-stability --check
node kit-dev/benchmarks/scoped-reference-boundaries.mjs /tmp/frontkit-raw-stability --check
node --test --test-reporter=tap frontend-workflow-kit/scripts/lib/scoped-work-packed.test.mjs
```
