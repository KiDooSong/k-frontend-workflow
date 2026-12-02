# Traversal guard recovery — PR #369 second follow-up

> **HISTORICAL — 2026-12-01 검증 기록.** 현재 상태의 정본은
> [roadmap-current.md](../../roadmap-current.md)와
> [scoped-work.md](../../../frontend-workflow-kit/docs/reference/scoped-work.md)다.
> 공개 합성 입력만 사용했다. consumer 문서나 비공개 이슈 본문은 포함하지 않는다.

## 범위와 기준

[PR #369](https://github.com/KiDooSong/k-frontend-workflow/pull/369)의
`1bdc9d38a586de7755cd5a2b4ada8041f0797247` 재리뷰에서 보고된 P3 두 건을
고정 배포본으로 재현했다. 이전 의미의 대조군은
`b73258210f581cc5275d940ed22672ac67ea99ff`이며, Linux x64의 Node
v20.20.2와 v24.22.3을 사용했다.

앞서 수정한 public raw의 선형 행 조회와 canonical raw 생성 인증은 유지한다.
그때의 범위와 관측은 [이전 검증 기록](scoped-public-rows-and-canonical-provenance-369.md)에 보존한다.
이번 runtime 변경은 `syntax-traversal.mjs`의 native `flatMap` identity 확보와
`scoped-work-graph.mjs`의 Map 적격성 검사 두 곳이다. Decision/binding 정책,
read-set 감사, 사람이 소유한 승인·재검토 절차는 변경하지 않는다.

## P3: import 시점의 custom flatMap에서 복구

기존 guard는 import 당시의 `flatMap`을 기준 identity로 영구 보관했다.
그때 wrapper가 설치돼 있으면 native 메서드를 복원한 뒤 처음 파싱해도
기준값은 wrapper로 남아 shared raw/tree와 public authored view를 재사용하지
못했다. public view에 쓴 제목·질문도 다음 조회에서 사라졌다.

수정본은 현재 own data descriptor의 값이 native임을 확인한 시점에만
identity를 확보한다. accessor·Proxy·wrapper를 실행해서 적격성을 확인하지
않는다. custom protocol 아래 만든 결과는 계속 미인증이며, 복원 뒤 새로 만든
안정된 결과부터 기존 before/after 조건에 따라 재사용한다.

새 프로세스에서 wrapper 설치 → parser/authored/traversal import → native
descriptor 복원 → 최초 parse → public 편집 → 재조회 순서를 실행했다.
getter 형태로 설치한 인접 사례도 포함한다.

| 관찰 | `b732582` | `1bdc9d3` | 수정본, 양 Node |
| --- | --- | --- | --- |
| native tree 인증·shared tree identity | true | false | true |
| shared raw 인증·동일 객체 재사용 | true | false | true |
| body-only·explicit public view identity | true | false | true |
| 편집한 제목·질문 재조회 | 보존 | 원문으로 복귀 | 보존 |
| import/적격성 확인 중 custom getter·wrapper 실행 | 0 | 0 | 0 |

독립 리뷰는 첫 guard 확인 또는 첫 실제 구성을 custom 상태에서 실행하는
경우도 확인했다. 최초 custom 결과를 인증하지 않으면서 복원 후에는 정상
재사용이 회복됐다. 데이터 wrapper, accessor, Proxy 세 형태에서 같았다.

## P3: Map getter는 실제 생성자가 소비

기존 적격성 검사의 `Map !== rowMap`은 전역 getter를 실행했다. getter가
자신을 정상 Map으로 복원하면서 custom constructor를 반환하면 guard가
그 constructor를 버렸고, 실제 색인은 복원된 native Map으로 구성됐다.

수정본은 `globalThis.Map`의 own descriptor가 data property이고 확보한
native constructor와 같은지 먼저 확인한다. accessor이면 실행 없이 일반
경로로 보내고, 실제 `new Map()`이 getter의 반환값을 사용하게 한다. 후속
prototype 검사도 이미 확보한 native constructor를 사용한다.

| self-restoring getter + 빈 custom iterator | `b732582` | `1bdc9d3` | 수정본, 양 Node |
| --- | --- | --- | --- |
| cold 첫 조회 callback | getter → constructor → iterator | getter만 | getter → constructor → iterator |
| cold 첫 조회 | missing/ambiguous row 오류 | 잘못된 정상 ref | missing/ambiguous row 오류 |
| cold 이후 반복 조회 | 보관된 custom iterator·같은 오류 | 정상 ref | 보관된 custom iterator·같은 오류 |
| warm 첫 조회 callback | getter → constructor | getter만 | getter → constructor |
| warm 첫 조회 | 정상 ref | 정상 ref | 정상 ref |
| 계속 native Map을 반환하는 getter의 cold/warm 읽기 | 4 / 2 | 17 / 10 | 4 / 2 |

warm에서는 이전의 native row index를 사용하므로 새 aggregate Map의 custom
iterator를 순회하지 않는 기존 동작을 유지한다. 모든 경로에 같은 callback
횟수를 강제하지 않는다. getter가 던진 원래 Error 객체의 identity, 복원 후
정상 조회, one-shot `flatMap`의 getter → call 순서도 검사한다.

## 재현과 영구 회귀 테스트

[scoped-guard-protocols.mjs](../../benchmarks/scoped-guard-protocols.mjs)는
지정한 실제 kit runtime을 사례마다 새 프로세스에서 import한다. production
파일을 계측하거나 교체하지 않는다.

```sh
node kit-dev/benchmarks/scoped-guard-protocols.mjs /path/to/packed-kit --check --result /path/to/fresh.json
```

영구 테스트
[scoped-work-guard-protocol.test.mjs](../../../frontend-workflow-kit/scripts/lib/scoped-work-guard-protocol.test.mjs)의
10건도 새 child process를 사용한다. 부모에서 application 모듈을 import하지
않아 import 이전의 wrapper 설치를 보장한다. 공개 benchmark와 테스트는 같은
fixture의 두 실행 수단이며, 독립 oracle 두 개라고 해석하지 않는다. 별도의
Standards/Spec 리뷰어가 작성한 probe로도 기대값을 확인했다.

양 Node에서 `b732582`와 수정본의 전체 observations가 동일하고 `--check`가
통과했다. `1bdc9d3`는 두 문제와 추가 getter 읽기를 재현하며 의도대로 실패했다.
Node 버전 metadata를 제외한 `cases`의 semantic SHA-256은 다음과 같다.

| 버전 | SHA-256 |
| --- | --- |
| `b732582` / 수정본 | `c2327afbe2519c9046d487679a37c66e0771e10013857dcfa8d83b79eaa6e9e8` |
| `1bdc9d3` | `cd1faa2a53b7771980e64a5280f6b7eb5ac866fc1af85442f46a34781bf50e34` |

## 독립 리뷰

runtime 작성자와 테스트 작성자를 분리하고, 별도의 Standards와
Spec/correctness 리뷰를 수행했다. 두 리뷰의 확인 범위에서 남은 P0–P3
수정 요청은 0건이었다. 새 테스트·공개 재현·정본 문구·packed 연결도 추가로
검토했다.

Spec 리뷰는 19개 fresh-process 시나리오를 두 Node와 고정 `1bdc9d3`에서
비교하고, Map 8개를 `b732582`에도 실행해 총 92회 관찰했다. 대응하는 Node
20/24 결과 46쌍과 수정본/b732 Map 결과 16개가 각각 동일했다. throwing
constructor, 지속 getter, invalid header로 인한 미사용 getter, stable
canonical hit와 remembered selection도 포함한다. Standards 리뷰는 별도
probe로 cold import·첫 custom 구성·retained iterator를 검증했다.

| 검토한 runtime | SHA-256 |
| --- | --- |
| `syntax-traversal.mjs` | `a080807c800c135da129589980155258ffdfb6118bc755b68a15cf16f4b3366e` |
| `scoped-work-graph.mjs` | `5e001bf3a53017e6b47c25360e8cc9737c70a475483870e9cbeacfbe29d90d4a` |
| `scoped-work-authored.mjs` — 이번 보완에서 변경 없음 | `5d69f6320f9f52ba37ce87700234b182c2c05e34377501f1c42ce31224f3772e` |

리뷰 결론은 위 guard와 영향을 받는 인접 경로에 한정하며, 임의의 모든 전역
객체 변형이나 실제 consumer 전체 실행에 대한 완전성 주장으로 확대하지 않는다.

## 배포본과 기존 계약 검증

새 테스트를 `scoped-work-packed.test.mjs`의 resolver suites에 포함했다.
실제 pack의 scoped 테스트 제외를 먼저 확인한 뒤 test driver만 복사한다.
runtime 모듈을 source로 덮어쓰지 않으며 source bytes와 payload manifest를
검사한다. 별도 고정 pack도 317개 manifest 파일의 hash와 source 대응을 확인했다.

새 테스트 10/10과 기존 public row/canonical provenance 32/32는 source의
Node 20·24에서 모두 통과했다. 최종 packed suite와 공개 benchmark의 결과는
아래 검증표에 기록한다. GitHub CI는 최종 커밋의 세 job을 확인한 뒤 PR을
Ready로 전환하며, 같은 HEAD의 최종 상태와 링크는 PR 본문에 남긴다.

| 최종 payload 검증 | 결과 |
| --- | --- |
| Node 20 actual packed harness | resolver 1,062/1,062, syntax lifetime 62/62, 관련 input/frontmatter/table/CLI gate 전부 통과 |
| Node 24 관련 15개 test driver | 424/424, fail/cancel/skip/todo 0 |
| guard benchmark, Node 20·24 | 모든 관찰이 `b732582`와 동일 |
| public row benchmark, N=1,000/2,000/4,000 × public/canonical × cold/repeated | 양 Node 통과, 전체 결과 855,002 bytes 동일 |
| canonical raw provenance benchmark | 양 Node에서 정상 raw 표 1·canonical 표 1·Unknown authored true |
| #368 entry/provenance 관측 및 #365–#366 raw stability | 양 Node 통과, 이전 semantic 결과 유지 |
| API fan-out 16개 조합 | standalone/snapshot·Node 20/24·32/64/128/256, 계측 유무 및 기존 전체 JSON 동일 |
| #355–#357 원본 P1·실제 `8a66aa6` binding 업그레이드 | 양 Node 통과, 전체 JSON 동일 |
| 이전 syntax/evaluation/Tracking 공개 반례 10개 | 전체 JSON 동일; 현재 파일 읽기 합계 21회(input 5·evidence 10·uncertainty 6), 완료 view 0개, Tracking 색인 1회·600행 |
| manifest·source 대응 | 317개 hash 유지, 테스트 실행 전후 runtime 변경 없음 |

public 행 조회의 SHA-256은
`bb2b39cb213a83f7413deee50e2e430a6460880a994f30bcb148ee0c5d68d7a0`,
canonical provenance는
`ef505f9ba29f86936e3a43cb10120dba852073875e99f147f50440d2810a321b`다.
두 결과 모두 이전 수정의 기대값을 유지한다. N=2,000 public cold는 실제 행
색인 2,000회·행 복사 0회·표 probe 2,000회이며, repeated는 추가 행 색인
0회·행 복사 0회·표 probe 2,000회다. 표가 T개이면 매 selection에 T개 현재
membership 확인이 남는다. 이 관측을 consumer 전체 실행 시간으로 해석하지 않는다.
