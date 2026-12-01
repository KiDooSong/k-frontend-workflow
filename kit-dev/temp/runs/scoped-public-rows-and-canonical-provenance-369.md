# Public row lookup and canonical raw provenance — PR #369 follow-up

> **HISTORICAL — 2026-12-01 검증 기록.** 현재 구현 상태의 정본은
> [roadmap-current.md](../../roadmap-current.md)와
> [scoped-work.md](../../../frontend-workflow-kit/docs/reference/scoped-work.md)다.
> 공개 합성 fixture만 사용했다. consumer 원문이나 비공개 이슈 본문은 포함하지 않는다.

> **후속 범위:** 이 기록의 `1bdc9d3` 구현을 외부에서 재리뷰해 import 전
> `flatMap` 복원과 self-restoring global Map getter의 P3 두 건을 확인했다.
> 기존 P2 행 비용과 P3 canonical 인증 수정은 유지하며, 추가 재현·수정·검증은
> [순회 guard 복구 기록](scoped-guard-recovery-369.md)에 별도로 남긴다.

## 범위와 기준

[PR #369](https://github.com/KiDooSong/k-frontend-workflow/pull/369)의
`b73258210f581cc5275d940ed22672ac67ea99ff`에 대한 외부 리뷰 두 건을 재현했다.
비교 기준은 병합된 main `46e249d4eaccdfd32f37f4638b5be5c1e9aafc10`이다.
Linux x64의 Node v20.20.2와 v24.22.3을 사용했다.

- **P2 새 회귀:** public raw의 fresh row selection마다 section 전체 행 목록과
  색인을 재구성한다. 공유 AST의 불변 table node까지 가변 컨테이너와 함께 취급했다.
- **P3 기존 미해결:** public authored 구성 중 species가 복원된 뒤, 같은 scope의
  canonical builder가 미인증 raw를 당시의 정상 전역 상태만으로 다시 인증한다.
  잘못된 view와 Unknown facts가 정상 AST에 연결되어 이후 조회에도 남는다.

수정은 기존 PR에서 진행한다. 입력 파일·metadata·read-set 감사, basis/approval
정책이나 사람의 binding 재검토 절차는 변경하지 않는다.

## P2: 현재 membership와 불변 표 색인의 분리

public raw에는 section 집계 색인을 새로 보관하지 않는다. 호출마다 현재
`tableNodes`와 selector를 descriptor로 확인하고, 파서가 인증한 불변 table node와
일반적인 데이터 배열에 한해 기존 표별 `nativeRowsByKey`를 재사용한다.
현재 모든 표의 header·row 색인을 먼저 준비하고, selector를 검증한 뒤 header가
같은 표에서 필요한 row key만 조회한다. 임시 보관량은 표 수 T에 비례하는 색인 참조
목록이며, 표의 모든 행을 새로운 section 목록으로 펼치지 않는다.

중복 membership와 여러 표의 동일 행은 합치지 않는다. 정확히 한 후보일 때만
선택하므로 기존 모호성 오류가 유지된다. mutable node, accessor/Proxy,
사용자 정의 Array/Map 순회·Map key method 및 accessor selector는 일반 경로를
사용한다. 적격성 검사는 custom getter·iterator를 실행하지 않는다.
직접 조회에는 행 색인 자체의 생성 인증도 필요하다. 정상 Array/Map 조건에서
완성한 색인만 인증하고, 이후 custom 순회에 노출되면 인증을 철회한다.
스스로 복원되는 Map constructor가 남긴 own method·value array를 현재 전역
상태만으로 다시 인증하지 않는다. 미인증 색인은 기존 일반 조회 의미를 유지한다.

[scoped-public-row-lookup.mjs](../../benchmarks/scoped-public-row-lookup.mjs)는
같은 raw에서 모든 행을 매번 새 selection/header/cells로 조회한다. 최초 조회부터
집계하며 별도의 warmup을 제외하지 않는다. cold와 repeated 두 번의 전체 조회,
public와 shared canonical 두 모드, 세 크기를 각 Node에서 실행한다.

| 행 수 N | `46e249d` public cold 집계 검사 | `b732582` public cold/repeated 각각 | 수정 public cold 실제 행 색인 | 수정 public repeated 실제 행 색인 | 수정 public 각 sweep 표 probe |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 1,002 | 1,000,000 | 1,000 | 0 | 1,000 |
| 2,000 | 2,002 | 4,000,000 | 2,000 | 0 | 2,000 |
| 4,000 | 4,002 | 16,000,000 | 4,000 | 0 | 4,000 |

수정 public 경로의 section 집계 검사·행 복사는 0이다. 이를 작업량 0으로
해석하지 않도록 실제 row-index loop·section 행 복사·직접 table probe를 세는
`scopedGraphRowLookupStats()`를 함께 검증한다. canonical 대조군의 cold 집계
검사는 N+2, repeated는 0으로 유지된다.

두 Node의 기준·기존 PR·수정 결과 전체 JSON은 **855,002 bytes**로 동일하다.
SHA-256은 `bb2b39cb213a83f7413deee50e2e430a6460880a994f30bcb148ee0c5d68d7a0`이다.
시간 제한 대신 실제 작업량을 통과 조건으로 삼는다. 단일 큰 표의 N행 조회는
선형이며, 표가 T개인 public raw는 매 selection마다 T개 membership를 검사한다.
이 결과를 consumer 전체 실행 시간의 개선율로 해석하지 않는다.

## P3: raw 생성 인증을 다음 builder까지 유지

`canonicalAuthoredView`는 raw를 취득한 직후 shared 인증을 확인하고, 그 인증과
구성 전후의 정상 순회 조건을 모두 만족해야 private view·Unknown facts를 게시한다.
전역 species의 복원만으로 이미 만들어진 custom 배열의 생성 이력을 바꾸지 않는다.
미인증 raw의 임시 해석은 허용하되 저장하지 않으며, 다음 정상 조회가 인증된 raw로
canonical 결과를 구성한다. 기존의 정상 cache hit와 public authored 편집 보존은
유지한다. body-only public builder의 fresh mutable raw 생성 계약도 유지한다.

[scoped-canonical-provenance.mjs](../../benchmarks/scoped-canonical-provenance.mjs)는
AST만 prewarm하고, 자체 `forEach`가 표 순회를 생략하면서 species를 복원하는
배열을 만든다. 같은 public scope에서 canonical 구성이 이어진 뒤 외부에서 다시
조회한다. 편집한 public prewarm, canonical prewarm, default/public/canonical
호출과 명시적으로 남긴 custom raw도 대조한다.

| 정상 순회 복원 후 | `46e249d` | `b732582` | 수정 |
| --- | --- | --- | --- |
| 정상 shared raw 인증 | true | true | true |
| 정상 raw 표 개수 | 1 | 1 | 1 |
| canonical authored 표 개수 | 0 | 0 | 1 |
| 선택 Unknown authored | false | false | true |
| Unknown homes authored | `[false]` | `[false]` | `[true]` |

두 Node에서 같으며 반복 정상 조회에도 수정값이 유지된다. 공개 benchmark의
semantic SHA-256은 수정본에서
`ef505f9ba29f86936e3a43cb10120dba852073875e99f147f50440d2810a321b`이다.
파일의 Node 버전 metadata는 semantic 비교에서 별도로 표시한다.

## 독립 리뷰와 추가 오류 경계

작성자와 분리한 Standards와 Spec/correctness 리뷰를 수행한다. 테스트 작성자도
runtime 작성자와 분리했으며, 리뷰어는 새 테스트를 재실행하는 것에 더해 별도의
공개 API differential probe를 만들었다.

| 추가 발견 | 보완 |
| --- | --- |
| self-restoring prototype `flatMap`이 빈 canonical 행 색인을 남김 | 실제 사용되는 native `flatMap`도 공통 순회 저장 조건에 포함. custom 첫 결과 이후 정상 조회 회복 검사 |
| header가 다른 표의 malformed Unicode를 직접 조회가 건너뜀 | 현재 모든 표의 row 색인을 먼저 준비해 기존 normalization 오류 유지 |
| malformed 표와 hidden selector 값의 오류 순서가 바뀜 | 모든 표 준비를 selector encoding보다 먼저 수행 |
| custom Map iterator/`next`의 예외를 직접 key 조회가 건너뜀 | descriptor 기반 Map 순회·key-method 적격성 확인 후에만 빠른 경로 적용 |
| self-restoring Map constructor나 이후 custom 순회가 남긴 index/value array를 재사용함 | row index 생성 인증을 직접 조회까지 유지하고 custom 순회 노출 후에는 인증 철회 |
| self-restoring `push`가 만든 custom value array 및 warm 조회의 새 `push` callback | row-value 배열을 실제로 만드는 native `push`도 직접 조회의 생성·진입·철회 조건에 포함 |

최종 Standards와 Spec/correctness 리뷰는 모두 검토 범위 내 남은 P0/P1/P2/P3
수정 요청이 0건이었다. 두 리뷰어는 아래 runtime hash를 독립 확인했다.

| 파일 | SHA-256 |
| --- | --- |
| `scoped-work-graph.mjs` | `ca2a4732cf916307f251cb9c6152fdd723886c21a605e5fcc5571a7aae816105` |
| `scoped-work-authored.mjs` | `5d69f6320f9f52ba37ce87700234b182c2c05e34377501f1c42ce31224f3772e` |
| `syntax-traversal.mjs` | `3eff435844de817dc0a56db6d0cf38c34f0ebda89af63e0a566a7b1f6a239b6f` |

Standards의 독립 probe는 의미·오류 순서 12개, Array/getter/Proxy trace 12개,
Map 9개, push 3개를 `b732582`와 정확히 비교했다. `flatMap` 복구 2개와
GENERATED/Unknown·public 편집·예외 복구를 포함한 canonical 5개도 검사했다.
Spec은 별도의 공개 호환 22개, canonical 10개 시나리오군, Map 9개, push 반례,
N=1,000/2,000과 표 1/3개를 조합한 16개 비용 사례를 검사했다. 모두 Node 20·24에서
실행했고, 정상 의미·custom callback/Proxy trace와 전체 참조 결과 hash를 비교했다.
임의 외부 라이브러리의 모든 전역 변경을 지원한다는 보장은 아니다.

## 회귀와 실제 배포 검증

새 테스트는 public 행 조회 **25개**와 canonical 생성 인증 **7개**, 총 **32개**다.
수정 source에서 Node 20·24 모두 **32/32 통과**했다. 기존 packed harness와
package/CI wildcard 경로에 두 파일을 연결했다.
기존 `b732582`에 같은 driver를 실행하면 양 Node에서 **27개 통과·5개 실패**다.
실패는 N=1,000/2,000의 비용 두 건, canonical handoff 두 변형, one-shot `flatMap`
잔존 한 건이다. 새 optimization의 의미 보존 대조군은 기존 버전에서도 통과한다.

최종 같은 소스에서 `kit:pack`을 다시 만들었다. **317개 manifest 파일**의 hash와
source bytes를 비교했고, 위 세 runtime 파일은 두 독립 리뷰의 hash와도 같다.
검사용 driver만 추가했으며 배포 runtime을 source 복사본으로 덮어쓰지 않았다.

- Node 24 actual payload 관련 14개 파일: **414/414 통과**.
- Node 20 full packed harness: **resolver 1,052/1,052**, 구문 수명 **62/62** 및
  전체 harness 통과. input syntax 8, compact Evidence 12, advisory 5,
  frontmatter 21, table selection 13, shared reference 3,
  readiness/binding-status CLI 13, progress 10, source admission CLI 4개도 통과했다.
- 두 Node의 public row·canonical provenance benchmark 모두 통과했다. row 결과는
  기준·기존 PR·수정 source·최종 payload에서 전체 bytes가 같다. provenance의
  전체 cases와 semantic hash도 source/payload 및 두 Node에서 같다.
- #368의 54개 관측은 semantic hash
  `dc9360c556c690fe546284d7320f344a83c6256d7da3b9dda38f0c9945a71f19`를 유지한다.
- #365–#366의 복사·비움·자기교체 getter·공개 편집 보존은 semantic hash
  `64c74803d4770a88c2815cee375120ff8a81f15eef38b294788c395031b49dd6`를 유지한다.
- API 32/64/128/256개 × standalone/snapshot × Node 20/24의 16개 조합에서
  계측·비계측 전체 JSON과 기존 정상 결과가 같다. 실제 `8a66aa6` binding의 업그레이드도
  전체 90,381 bytes, SHA-256
  `22d72ae3db0bba17ce1d2fc4aaceedfb68114c9bd3eaae859744b7dffc7a51c4`로 동일하다.
- 이전 구문 수명·Unknown·Evidence·완료 batch·iterator·Tracking 10개 공개 재현도
  전체 JSON이 같다. Tracking은 색인 1회·600행, Evidence 읽기 21회,
  완료 resolver의 문서 view 보관 0개를 유지한다. raw 절 삭제와 중첩 getter도 재검사했다.

PR은 같은 HEAD의
`validate-example`, `compat-smoke`, `macos-smoke` 성공을 확인한 뒤 ready로 전환한다.
이 기록은 merge나 사람의 승인·binding 갱신을 대신하지 않는다.

## 재실행

Repository root에서 실행한다. 출력 경로는 아직 없는 새 경로를 사용한다.

```bash
node frontend-workflow-kit/scripts/pack-frontend-workflow-kit.mjs --out /tmp/frontkit-public-rows
ln -s "$PWD/frontend-workflow-kit/node_modules" /tmp/frontkit-public-rows/node_modules
node kit-dev/benchmarks/scoped-public-row-lookup.mjs /tmp/frontkit-public-rows --check --result /tmp/public-rows.json
node kit-dev/benchmarks/scoped-canonical-provenance.mjs /tmp/frontkit-public-rows --check --result /tmp/canonical-provenance.json
node --test frontend-workflow-kit/scripts/lib/scoped-work-public-row-costs.test.mjs frontend-workflow-kit/scripts/lib/scoped-work-canonical-provenance.test.mjs
node --test --test-reporter=tap frontend-workflow-kit/scripts/lib/scoped-work-packed.test.mjs
```
