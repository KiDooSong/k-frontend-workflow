# Current Roadmap

> 2026-12-13 #370: 한 owner에 선언한 모든 unit을 검사할 때 Register의 짧은 필드명을 반복해서 UTF-8로 변환하지 않도록 `canonicalJson`의 키 비교 비용을 줄였다.
> 양쪽 키가 64자 이하면 ASCII 접두부만 직접 비교하고, 비ASCII를 만나거나 키가 더 길면 기존 바이트 비교를 사용한다. 원문과 파서 행의 전체 직렬화·대조, 필드·배열 순회, 일반 경로 정렬은 그대로 유지한다. 실제 소비자 환경의 OOM 해소는 확인하지 않았다.
> 재현: [합성 benchmark](benchmarks/scoped-owner-memory.mjs), [판정 동등성과 측정 기록](temp/runs/scoped-owner-siblings-370.md).

> 2026-12-01 PR #369 재리뷰 보완: `flatMap` 기준 identity는 현재 data descriptor가 native임을 확인한 시점에 확보한다. 모듈 import 전 wrapper·accessor가 설치돼도 정상 복원 뒤 새 구문·작성 뷰를 재사용하고 공개 편집을 보존한다. 이전 미인증 결과를 재인증하지 않는다.
> Map 적격성은 전역 binding을 읽기 전에 own descriptor로 판단하며 후속 검사는 확보한 native prototype을 사용한다. 스스로 복원되는 전역 getter는 실제 생성자가 소비하고, 반환 constructor·iterator·예외·기존 warm 경로의 관찰을 유지한다. 새 프로세스의 import 순서와 cold/warm callback을 회귀 테스트 및 실제 배포본 검사에 포함한다.
> 재현과 독립 리뷰: [순회 복원·부작용 없는 guard](temp/runs/scoped-guard-recovery-369.md).

> 2026-12-01 PR #369 후속: 정상 public raw의 새 행 selection은 현재 table membership를 확인하면서 파서 인증 table node의 행 색인을 직접 재사용한다. N행 단일 표의 전체 조회에서 section 행 재구성을 반복하지 않으며, 표 추가·삭제·교체와 중복 모호성은 유지한다. 현재 모든 표의 normalization을 selector보다 먼저 검사하고, getter·Proxy·custom Array/Map 순회는 기존 해석 경로를 따른다.
> private canonical authored 구성은 전후 전역 순회 조건뿐 아니라 전달받은 raw의 shared 인증도 요구한다. public 구성 도중 species가 복원되어도 앞서 만든 미인증 raw를 canonical view·Unknown facts에 게시하지 않는다. 공통 순회 확인에는 실제 사용되는 `flatMap`도 포함한다.
> 재현과 독립 리뷰: [public 행 비용·canonical raw 인증](temp/runs/scoped-public-rows-and-canonical-provenance-369.md).

> 2026-12-01 #368: 작성 home에 합쳐지는 GENERATED 연속 항목도 각 node의 공급 entry를 유지한다. 표 선언은 해당 entry 안에서만 연결하며, 원본·복사 node 모두 다른 entry로 옮긴 선언을 빌리지 않는다. 같은 node의 상충 DTO 선언과 출처가 없는 기존 label의 빈 부분 복사본은 명시 오류로 처리한다.
> Array constructor/species의 적격성도 실행 없는 descriptor 검사에 포함한다. 완전히 cold인 parser·shared raw부터 public/canonical/active view, Unknown 행 판정과 graph 색인까지 안정성 확인과 정상 구성 뒤에만 저장한다. graph의 표·참조 정의 색인은 파서가 인증한 불변 노드로, 절별 행 색인은 정본 절로 제한해 mutable raw의 현재 헤더·행 변경을 반영한다. reference resolver의 공유 표 encoding·행 색인과 resolver 내부 캐시에도 같은 조건을 적용한다. 일반 캐시 hit와 비어 있는 정상 Tracking 색인 재사용, #365–#366의 복사·비움·공개 편집 보존은 유지한다.
> 재현과 리뷰: [entry·배열 생성 계약 검증](temp/runs/scoped-raw-entry-contracts-368.md).

> 2026-11-30 #365–#366: raw section의 `nodes`만 복사해도 현재 home에 선언된 표의 유일한 물리 출처를 연결하고 원본 table node·DTO를 유지한다. 원본 section의 출처도 약하게 보존해 `nodes=[]`가 다른 절 조회를 깨뜨리지 않도록 한다. 실제 표 membership 삭제, 다른 절·GENERATED 영역 격리와 모호한 부분 복사본 거부는 유지한다.
> custom raw의 작성 뷰는 구성 전과 node-budget 검사 후의 부작용 없는 구조 snapshot이 모두 같을 때만 캐시에 넣는다. 구성 중 자신을 교체하거나 입력을 바꾸는 접근자의 결과는 해당 호출에서만 사용하며, 기존 공개 편집 뷰는 덮어쓰지 않는다. 일반 stable raw의 편집 보존과 #363의 선형 후보 색인은 유지한다.
> 재현: [raw 복사·구성 안정성](benchmarks/scoped-raw-stability.mjs), [배포본 검증 기록](temp/runs/scoped-raw-stability-365-366.md).

> 2026-11-26 #363–#364: 같은 title/slug/text의 빈 H2 출처 후보를 한 번 색인해 공유하고 전체 복사본의 후보 소속도 상수 시간에 확인한다. 현재 섹션 순서·물리 출처·GENERATED 경계와 모호한 부분 복사본 거부는 유지한다.
> custom raw의 실제 AST 자손·children·heading 값·위치도 descriptor 기반 캐시 비교에 포함한다. 중첩 getter/proxy는 적격성 검사에서 실행하지 않고 실제 구성 때 해석하며, 파서 소유의 깊은 불변 native node만 재탐색을 생략한다. 일반 raw/복사본의 공개 편집과 공유 표 DTO·정본 색인 identity를 유지한다.
> 재현: [빈 H2 복사본 비용](benchmarks/scoped-raw-empty-clone.mjs), [중첩 raw getter](benchmarks/scoped-raw-nested.mjs), [배포본 검증 기록](temp/runs/scoped-raw-contracts-363-364.md).

> 2026-11-25 #359–#361: Decision 탐색은 같은 owner/unit/uncertainty의 현재 시작점을 묶고, base/Decision evidence 합성은 같은 파일의 확인된 source를 묶음 안에서 재사용한다. 단위·witness 격리, 새 metadata frontier, 현재 bytes·최종 read-set 감사와 기존 basis/차단 계약은 유지한다.
> 명시적 raw의 H2 작성 뷰는 현재 section/node/table 목록을 해석하며 원본 heading의 물리 출처는 별도로 보존한다. 섹션 삭제·이동·추가·복사 후 생존 home을 유지하고, 빈 복사본의 출처가 모호하면 추측하지 않는다. 정본 GENERATED/Tracking 색인과 공개 편집 보존, active scope의 accessor/proxy 재사용 제외를 함께 검증한다.
> 같은 basis v2에서도 복구된 API 관계가 기존 바인딩을 stale로 만들 수 있는 조건과 owner별 확인·사람 검토 절차를 [업그레이드 안내](../frontend-workflow-kit/docs/reference/upgrade-notes.md#api-relation-changes-within-basis-v2)에 모아 managed dry-run에서 연결한다.
> 재현: [API fan-out](benchmarks/scoped-api-fanout.mjs), [raw section 경계](benchmarks/scoped-raw-sections.mjs), [배포본·계약 검증 기록](temp/runs/scoped-evaluation-contracts-359-361.md).

> 2026-11-24 #358 리뷰 보완: API 일반 참조의 owner/unit 소속을 정규화된 unit에 연결하고 Decision·uncertainty·binding closure가 같은 시작점을 사용한다. `decision_refs`만 추가한 경우와 실제 `8a66aa6` 바인딩 업그레이드에서 이전 digest는 stale이 되고 관련 두 단위만 차단하며, 갱신한 current 바인딩은 명시 범위를 유지한다.
> API로만 도달한 Unknown witness도 basis에 포함하며, 같은 문서의 무관한 행·미선택 API 경로는 제외한다. API 문맥을 잃은 중간 DTO는 불완전한 basis 대신 명시 오류를 낸다.
> 재현: [API Decision basis 검사](benchmarks/scoped-api-decision-basis.mjs), [리뷰 보완 검증 기록](temp/runs/scoped-api-decision-basis-358.md).

> 2026-11-24 #355–#357: 선택한 API 후보의 일반 참조를 해당 owner/unit의 Decision 탐색까지 전달한다. 직접 참조 단위와 API 참조 단위만 기본 차단하며, 무관한 단위·미선택 후보는 적용을 넓히지 않고 current binding의 명시 범위는 유지한다.
> 불완전한 Decision 및 내부 span/복사 H3 검사는 정본 구문을 사용해 공개 작성 뷰의 편집을 보존한다. 명시적 가변 raw의 표 삭제·교체·추가는 파생 목록을 갱신하며, raw가 그대로인 공개 authored 편집과 불변 정본의 색인 재사용은 유지한다.
> 정본: [Decision scope와 구문 경계](../frontend-workflow-kit/docs/reference/scoped-work.md). 재현: [공개 참조 경계 검사](benchmarks/scoped-reference-boundaries.mjs), [수정·배포본 검증 기록](temp/runs/scoped-reference-boundaries-355-357.md).

> 2026-11-23 #354 리뷰 보완: 미적용 untyped Decision의 내부 참조 검사에도 canonical shared view를 전달해 API Tracking 색인을 문서 내에서 재사용한다. Decision 120행·API 600행의 공개 resolver 재현에서 색인 120→1회, API 순회 72,000→600행과 전체 결과 bytes 일치를 확인했다. 외부 custom raw view의 편집·캐시 격리는 유지한다.
> 재현: [applicability Tracking benchmark](benchmarks/scoped-applicability-tracking.mjs), [리뷰 보완 검증 기록](temp/runs/scoped-evaluation-boundaries-350-353.md).

> 2026-11-20 #350–#353: Unknown의 정본 해석을 분류부터 실제 계약 해석·적용까지 이어 가고, 공개 작성 뷰·명시적 custom raw 해석은 분리해 보존한다. 후보 graph의 필수 파일 감사 bytes를 같은 파일의 모든 Evidence span에 재사용하며, 행 배치가 끝나면 참조 resolver의 전체 AST 보관도 끝낸다. 배열 iterator의 상속된 `next` 변경은 span 공유에서 제외한다.
> 공개 실제 호출 재현에서 입력 읽기 81→21회와 전체 결과 JSON 일치, 완료된 대형 문서 resolver view 3→0개, Unknown 퇴출 전후 동일 적용, 현재 iterator span을 확인한다. 이전 #344–#348 재현과 현재 bytes·최종 read-set 감사·생성 영역 물리 선택·공개 반환값 가변성도 검증한다.
> 정본: [구문 보관 계약](../frontend-workflow-kit/docs/reference/scoped-work.md#bounded-syntax-retention). 재현: [평가 경계 benchmark](benchmarks/scoped-evaluation-boundaries.mjs), [검증 기록](temp/runs/scoped-evaluation-boundaries-350-353.md).

> 2026-11-20 #344–#348: 대형 문서의 API 후보 묶음과 input Evidence 선택은 평가 중인 구문 뷰를 재사용한다. uncertainty 평가는 한 개의 초과 크기 의존 문서 tree만 임시 보관하고, 현재 파일·해시·정확한 본문·물리 위치가 일치하는 선택 노드와 미리 계산한 span을 공유한다.
> 명시적으로 전달한 내부 shared raw view의 Unknown 판정도 정본 구문을 사용한다. 사용자 정의 iterator가 있는 배열은 span 공유에서 제외해 실제 순회 결과를 반영한다.
> 현재 bytes/frontmatter·최종 read-set 감사, 공개 가변 wrapper, 물리 선택과 nested-list 경계, 기존 LRU 한도는 유지한다. 여러 초과 문서가 번갈아 나타나면 재파싱할 수 있으며 합성 측정은 consumer 실행 시간이나 OOM 해소를 입증하지 않는다.
> 정본: [구문 재사용과 보관](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현: [합성 benchmark](benchmarks/scoped-syntax-lifetimes.mjs), [측정·리뷰 근거](temp/runs/scoped-syntax-lifetimes-344-348.md).

> 2026-11-20 #339–#342: 최신 #338 반영 baseline에서 구문 재사용 경계 네 건을 보완한다. strict/candidate graph는 현재 bytes·frontmatter·indexed body 대조 뒤 자신의 참조 resolver가 만든 동일 본문 뷰를 재사용한다.
> API 후보의 정본 작성 뷰·행 색인은 native tree별로 재사용하고, Unknown의 정본 물리 행 판정은 공개 가변 뷰와 분리해 AST 퇴출 전후 일관성을 유지한다. 다중 노드 선택의 내부 span은 동일 평가의 본문·노드 순서·중첩 모드로 공유한다.
> 공개 raw/authored 뷰·반환값 가변성, 물리 위치·nested-list 경계, 구문 보관 한도, 현재 파일·최종 read-set 감사와 basis/approval 계약은 유지한다.
> 정본: [구문 재사용과 보관](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현: [공개 합성 benchmark](benchmarks/scoped-cache-reuse.mjs), [측정·리뷰 근거](temp/runs/scoped-cache-reuse-339-342.md).

> 2026-11-20 #337: CLI가 소유한 불변 입력 목록은 source resolver의 전체 ID 색인·메타데이터 검증을 한 번 준비한다. 관찰 범위별 불변 레코드를 재사용하고, 선택한 입력만 resolver별 본문 레코드로 복사한다.
> 중복·미선택 입력 검증, observer별 Evidence 관찰, 현재 bytes·expected hash·최종 read-set 감사, basis·차단 판정은 유지한다. 일반 mutable 호출과 특수 데이터는 기존 eager 경로를 사용한다.
> `input-metadata`는 실제 source seed·선택 레코드 준비 횟수이며 파일 읽기나 Markdown 파싱 횟수가 아니다. 공개 합성 fixture의 반복 준비 감소와 실제 consumer 전체 실행 성능은 구분한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현: [source preparation benchmark](benchmarks/scoped-source-preparation.mjs), [#337 측정·리뷰 증거](temp/runs/scoped-source-preparation-337.md).

> 2026-11-20 #335: 한도를 넘는 Unknown 문서의 활성 배치가 끝난 뒤에도 물리 행의 작은 authored/GENERATED 판정 정보를 재사용해 행×unit 적용 검사에서 전체 Markdown을 다시 파싱하지 않는다.
> 선택 처리에는 이미 읽은 현재 문서를 전달하고, 동일 uncertainty 평가의 후보 graph가 같은 불변 물리 절을 선택하면 leaf-span 배열을 공유한다. explicit raw 해석·물리 행·input 중첩 경계·공개 mutable 반환값·기존 구문 보관 한도는 유지한다.
> 현재 bytes/expected hash와 최종 canonical read-set 감사는 계속 수행한다. 실제 consumer의 장시간 실행·OOM 해소는 해당 환경 재실행으로 확인한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status), [구문 보관 한도](../frontend-workflow-kit/docs/reference/scoped-work.md#bounded-syntax-retention).
> 재현: [Unknown 재사용 benchmark](benchmarks/scoped-unknown-reuse.mjs), [#335 측정·리뷰 증거](temp/runs/scoped-unknown-reuse-335.md).

> 2026-11-19 #333: 미바인딩/stale Decision의 기본 차단 범위는 실제 canonical application의 unit 집합으로 계산한다.
> 다른 unit의 evidence 관계를 owner 전체로 확대하지 않으며, native `unit: null` 관계와 current binding의 명시 `blocks`는 유지한다.
> #334 리뷰 보완: before/after 전환에서 Decision별 적용 unit 집합도 비교한다. 열린 Decision의 일부 unit 참조만 제거해도 적용 제거로 판정하고 현재 owner unit의 차단을 유지한다. 단일 스냅샷의 unit 범위와 public command 미연결 경계는 유지한다.
> `binding-status`는 행별 `applications`와 미바인딩 행의 실제 `blocking_applications`를 제공해 referrer·inverse/transitive witness를 드러낸다.
> 같은 문서의 다른 절만 공유하는 조건은 기존에도 분리되며, 공통 metadata source 및 명시적인 간접 의존·native Unknown/Conflict 범위는 유지한다.
> 정본: [binding basis and status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현·리뷰: [#333 run evidence](temp/runs/scoped-binding-relations-333.md).

> 2026-11-19 #331: 원문 길이만 제한하던 AST·authored view와 owner uncertainty의 문서 보관을 각각 원문 8 Mi UTF-16 code units·native AST 262,144개·512개 entry의 LRU로 제한한다.
> 단일 초과 항목은 LRU에 보관하지 않으며 전체 read set·현재 bytes 확인·최종 audit·물리 행 선택·판정·digest 계약을 유지한다.
> #332 리뷰 보완: 현재 문서의 후보·선택 행 묶음 동안 exact-source AST와 raw/authored view를 재사용하고 종료·예외 시 해제한다. 원문 한도 초과 문서의 Unknown 1/8/16행에서 추가 전체 파싱 6/27/51회를 1/1/1회로 줄였으며, 문서 캐시 miss의 현재 bytes 검증과 graph 최종 감사를 유지한다.
> `--progress`는 owner 내부 boundary/units/sources/uncertainty/candidates/audit의 시작·소요 시간·sampled heap peak와 RSS를 추가 보고한다.
> 정본: [구문 보관 한도](../frontend-workflow-kit/docs/reference/scoped-work.md#bounded-syntax-retention), [owner diagnostics](../frontend-workflow-kit/docs/reference/scoped-work.md#owner-projection-diagnostics).
> 재현: [단일 owner 메모리 benchmark](benchmarks/scoped-owner-memory.mjs), [측정·회귀 증거](temp/runs/scoped-owner-memory-331.md).
> 초과 문서 후속 검증: [현재 문서 구문 재사용](temp/runs/scoped-owner-active-syntax-332.md).
> 초기 ea7d682의 1,274개 합성 입력 측정에서 ready/denied/postwork 최대 RSS 32–34% 감소·전체 결과 bytes 일치를 확인했다. 리뷰 보완의 초과 문서 CLI 측정에서는 시간 감소와 RSS 4.5–7.0% 증가를 함께 기록하며, 실제 consumer의 63분 OOM 해소 여부는 해당 환경 재실행으로 확인한다.

> 2026-11-19 #321/#323 후속: scoped 실행 스냅샷의 입력 metadata를 한 번 준비해 resolver 간 반복 복사를 줄인다.
> 반복 RFC3339 형식·달력 계산은 복사한 문자열 key 128 KiB·2,048개 한도의 LRU로 재사용하며 전체 input 판정·epoch·파일 관찰은 저장하지 않는다.
> `binding-status`와 scoped `workflow:run`은 owner projection 도중 실제 완료한 source·graph·candidate·audit 연산을 선택형 stderr 진단으로 보고한다.
> 판정·거부 사유·scope-basis-v2·read-set·최종 경로 감사는 유지한다. 합성 측정은 실제 consumer 장시간 실행의 해소를 증명하지 않는다.
> 정본: [owner projection diagnostics](../frontend-workflow-kit/docs/reference/scoped-work.md#owner-projection-diagnostics). 재현: [owner projection benchmark](benchmarks/owner-projection.mjs).

> 2026-11-18 #300/#321/#323 후속: graph·source·Decision·uncertainty·applicability의 초기 canonical 경로 읽기는 private resolver 안에서 디렉터리 이름 집합을 재사용한다.
> 현재 부모 stamp·각 조상/leaf·실제 경로·최종 read set 검사를 유지한다. #329 리뷰 보완으로 최종 감사·expected-hash 재검사·register 경계/부재 확인은 파일마다 캐시 없는 경로 검사로 목록을 새로 읽는다. 경로 결과와 파일 bytes는 이 resolver에 보관하지 않으며, 초기 목록은 resolver별 최대 256개·추정 보관량 1 MiB로 제한하고 독립 호출 사이 공유하지 않는다.
> 정본: [scoped baseline](../frontend-workflow-kit/docs/reference/scoped-work.md#evaluation-on-the-immutable-baseline). 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — 전체 canonical 검사와 실제 directory read 수, 계측 없는 CLI 시간을 나누어 비교한다.

> 2026-11-17 #300/#321/#323 후속: source 관계 pass 내부에서 같은 Evidence ref의 입력 anchor와 물리 span을 재사용해 Item effect 대조의 반복 구성을 줄인다.
> 새 pass·호출의 source resolver 격리와 section/bullet 선택, 각 사용의 expected hash·현재 파일 검증·최종 audit, 판정·digest·공개 반환값 격리를 유지한다.
> 정본: [scoped baseline](../frontend-workflow-kit/docs/reference/scoped-work.md#evaluation-on-the-immutable-baseline). 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — 선택적 `source-items`로 Item/anchor 규모를 늘린 실제 CLI를 비교한다.

> 2026-11-17 #323 후속: `binding-status`의 owned snapshot에서 plain 입력 metadata를 한 번 분리·동결하고 내부 source resolver의 반복 복사를 줄인다.
> private identity가 있는 복사본만 재사용하며 일반 mutable API의 eager 복사·반환값 격리, resolver별 index/validation/body·현재 파일 읽기와 passive Evidence 관찰을 유지한다. owner가 없거나 metadata가 특수한 객체이면 기존 경로를 유지한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — metadata 복사/재사용과 전체 CLI 시간·RSS·출력·파일 보존을 구분한다.

> 2026-11-17 #323 후속: 새 scoped 참조 resolver가 같은 불변 표의 원문 셀과 행 identity 인덱스를 다시 구성하지 않도록 약한 참조로 재사용한다.
> 정확한 source table 객체와 native AST node를 함께 키로 삼아 물리적으로 다른 표를 구분하고, mutable/accessor 표·공개 raw-table helper와 반환 selection의 독립성을 유지한다. metadata·mapping 검증·현재 파일 읽기·최종 read set 확인은 계속 수행한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — 표 변환·인덱스 구성 횟수와 실제 CLI 시간·RSS·출력 보존을 함께 확인한다.

> 2026-11-17 #323 후속: scoped 참조 resolver와 evidence graph는 같은 native AST에서 만든 불변 raw section·table·cell view를 재사용한다.
> 약한 참조로 기존 tree 수명에 연결하며 별도 source cache를 추가하지 않는다. 재파싱된 tree는 새 view를 만들고, 각 graph의 현재 파일·metadata·최종 read set 검사는 계속 수행한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status). 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — 공유 조회와 실제 view 구성, 전체 CLI 시간·RSS를 구분한다.

> 2026-11-17 #323: `binding-status`의 Unknown 행×unit authoring 확인은 기존 exact-body authored view를 재사용한다.
> 이미 파싱한 AST에서 전체 표·셀을 다시 구성하던 비용을 줄이고 물리 선택·현재 파일 관찰·최종 read set·scope-basis-v2 계약을 유지한다.
> `workflow:binding-status --progress`는 snapshot·owner projection·binding 검사/실제 digest 수·실제 cleanup을 stderr에 표시하며 기본 stdout·판정·종료 코드는 유지한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md#binding-basis-and-status), [진행 진단](../frontend-workflow-kit/docs/reference/scoped-work.md#optional-binding-status-progress).
> 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — binding 수와 미바인딩 open/resolved 행 수를 구분한다. 실제 consumer 56분 실행의 해소는 별도 재실행으로 확인한다.

> 2026-11-13 #321: 대형 scoped 사전 실행의 v2 Evidence 검증은 section·bullet 개수·압축된 nonempty 비트맵만 별도 제한 캐시로 재사용한다. PR #322 리뷰의 짧은 bullet 다수 조건과, 요약 한도를 넘어도 기존 full 구문 캐시에 들어가는 다중 섹션 조건을 검증한다. 요약 miss는 기존 8 MiB 구문 캐시를 거쳐 Evidence 뷰를 재사용한다.
> 새 검증마다 현재 본문과 입력/대상 상태를 확인하고 validation-only 읽기 관찰·판정·basis/checkpoint를 유지한다. 긴 prose와 작은 bullet 사례를 나누어 단일/두 화면의 실제 `workflow:run`·packet·backstop을 비교한다.
> `workflow:run --work --progress`는 snapshot·입력 준비·owner별 평가·packet/report 등의 경과 단계를 선택적으로 stderr에 표시한다. stdout·출력 파일·검증/권한 판정은 바뀌지 않는다.
> 정본: [Evidence](../frontend-workflow-kit/docs/reference/input-reconciliation.md#reconciliation-contract-v2-opt-in), [진행 진단](../frontend-workflow-kit/docs/reference/current-work.md#optional-progress-diagnostics). 재현: [scoped run benchmark](benchmarks/scoped-run.mjs). 실제 consumer의 68분 실행 해소 여부는 별도 재실행으로 확인한다.

> 2026-11-13 #300 14차 성능 개선: scoped 실행 baseline의 profile applicability도 관계 단계 사이 unit·source 계산을 재사용한다.
> profile과 Decision 검사는 각각 독립된 projection을 계산하며, coverage·path·host consent를 공유하거나 생략하지 않는다. profile은 uncertainty 적용 전과 API 파일·디렉터리 최종 검사 후에 private 검증 관찰을 다시 확인한다.
> 검증용 미선택 입력 Evidence·register 부재·canonical bytes와 owner/host별 격리, mutable standalone 계산, scope-basis-v2·판정·read set·checkpoint 계약을 유지한다.
> 정본: [scoped baseline](../frontend-workflow-kit/docs/reference/scoped-work.md#evaluation-on-the-immutable-baseline). 재현: [실제 scoped readiness CLI](benchmarks/scoped-readiness.mjs) — 입력·unit 수와 바인딩 없는 대조군을 구분한다.

> 2026-11-12 #300 13차 성능 개선: scoped `--work` 실행이 직접 전개한 Git baseline에서 owner·host별 Decision 검사 안의 전체 applicability를 한 번 계산한다.
> 바인딩마다 전체 관계를 재계산하던 경로를 제거하고 같은 projection으로 각 basis를 계산한다. 재사용 전과 반환 전에는 실제 파일·확인한 register 부재·검증용 미선택 입력 Evidence를 다시 확인한다.
> canonical binding home 비교, profile·coverage·path·host consent와 최종 composition 검사, standalone mutable inspector의 독립 계산, scope-basis-v2·판정·read set·checkpoint 계약을 유지한다.
> 정본: [scoped baseline](../frontend-workflow-kit/docs/reference/scoped-work.md#evaluation-on-the-immutable-baseline). 재현: [실제 scoped readiness CLI](benchmarks/scoped-readiness.mjs) — 계측 없는 전체 실행 시간과 별도 호출 수 진단을 구분한다.

> 2026-11-12 #300 12차 성능 개선: 같은 YAML frontmatter의 반복 디코딩을 제한된 프로세스 내부 구문 캐시로 줄인다.
> 현재 파일 읽기와 metadata/body 비교·최종 변경 검사는 유지하며, 정확히 같은 YAML 원문에만 독립된 반환값을 재생성한다. 본문·AST·판정은 보관하지 않는다.
> 기본 보관 한도는 복사한 UTF-16 원문 키와 직렬화 결과 합계 4 MiB·2,048개이며 전체 RSS 한도가 아니다. 경고·오류·명시적 태그/지시문·alias·복합 키는 같은 한도 안에 경로 표지만 보관하고 매번 기존 YAML parser를 실행한다.
> 기존 body·parseError·객체 격리·basis/checkpoint 계약과 authority는 유지한다. 재현: [frontmatter benchmark](benchmarks/frontmatter.mjs), [실제 binding-status CLI](benchmarks/binding-status.mjs) — helper 비용과 전체 실행 시간을 구분하고 YAML 두 진입점의 실제 파싱을 함께 센다.

> 2026-11-12 #300 11차 성능 개선: 첫 raw 표를 읽는 경로는 첫 유효한 표에서 행 구성을 끝내고, v2 Summary 탐색은 canonical header가 일치하는 표의 행만 만든다.
> 전체 원문의 HTML 주석 제거, 기존 raw 표 문법, strict 표의 column-zero·block 경계와 문서 전체 definition 문맥을 유지한다. 일치하는 Summary는 모두 세므로 중복 표 거부도 유지한다.
> 파일·metadata·Evidence 검증과 판정·basis bytes는 그대로이며 새 캐시는 없다. 정본: [Reconciliation Contract v2](../frontend-workflow-kit/docs/reference/input-reconciliation.md#reconciliation-contract-v2-opt-in).
> 재현: [table selection benchmark](benchmarks/table-selection.mjs), [binding-status benchmark](benchmarks/binding-status.mjs) — helper 반복 비용과 실제 CLI 전체 시간을 구분한다.

> 2026-11-11 #300 10차 성능 개선: scoped 공통 정규화에서 set의 엄격한 검증과 member 직렬화를 한 번의 순회로 수행하고, Node 내장 Unicode 검사를 사용한다.
> surrogate가 없는 문자열 집합은 UTF-8과 같은 순서를 내는 기본 정렬을 사용해 비교마다 만들던 Buffer를 없앤다. 비 BMP 문자가 있거나 Proxy가 관여하는 set은 필요한 기존 비교·재읽기 경로를 유지한다.
> 전체 member 검증 뒤 중복 판정·오류 순서·순환/희소/accessor/숨은 속성 거부·반환값 격리와 기존 JSON/basis bytes를 유지하며 캐시·판정 재사용은 추가하지 않는다.
> 정본: [scope basis](../frontend-workflow-kit/docs/reference/scoped-work.md). 재현: [normalization benchmark](benchmarks/scoped-normalization.mjs), [실제 binding-status CLI](benchmarks/binding-status.mjs) — CLI 비교는 같은 파일시스템의 runtime 복사본으로 제한한다.

> 2026-11-11 #300 9차 성능 개선: `binding-status`의 owner별 applicability 계산 안에서 unit projection을 한 번 만들고, Decision·Unknown/Conflict 관계를 확장할 때 재사용한다.
> 관계의 전체 고정점 계산과 scope-basis-v2·상태/차단 판정은 유지한다. 재사용 전 unit read set·실제 확인한 register 부재·검증 중 읽은 입력 원문을 확인하고, 관계 단계 사이 canonical layout/preset과 반환 전 전체 파일을 다시 검증한다.
> 검증용 Evidence를 읽은 미선택 입력과 unit 사이에 나타난 register도 감지한다. owner·호출 사이 공유와 외부 projection 주입은 없으며 standalone inspector는 독립 재계산을 유지한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md). 재현: [binding-status benchmark](benchmarks/binding-status.mjs) — 입력 수와 unit 수를 나누어 실제 CLI 시간·전체 JSON·상태 보존을 비교한다.

> 2026-11-11 #300 8차 성능 개선: `binding-status` 등 입력 Evidence를 조회하는 경로에서 본문 추출 뒤 버리던 YAML frontmatter 재파싱을 제거한다.
> 기존 구분자·BOM·본문 bytes와 입력 로더의 metadata 오류/경고, 현재 파일 재읽기·ID/중복·참조·변경 감지·basis/checkpoint 계약을 유지한다.
> 새 캐시는 추가하지 않는다. 정본: [Evidence contract](../frontend-workflow-kit/docs/reference/input-reconciliation.md#reconciliation-contract-v2-opt-in).
> 재현: [binding-status benchmark](benchmarks/binding-status.mjs). 실제 CLI 시간과 별도 YAML 파싱 호출 수를 구분한다.

> 2026-11-11 #300 7차 성능 개선: `binding-status`가 자신이 전개한 HEAD 스냅샷에서 owner별 전체 applicability projection을 한 번 계산해 Decision·Unknown/Conflict 바인딩 보고서에 재사용한다.
> 일치하는 `known_units`를 가진 Decision 바인딩 수만큼 전체 관계를 다시 해석하던 비용을 제거하고, canonical home 확인과 반환 직전 전체 read set 재검증을 유지한다.
> owner·호출 사이 캐시 공유는 없으며 변경 가능한 파일을 검사하는 standalone inspector의 독립 재해석·변경 감지와 scope-basis-v2 digest·기존 상태/차단 판정은 유지한다.
> 정본: [binding status](../frontend-workflow-kit/docs/reference/scoped-work.md). 재현: [binding-status benchmark](benchmarks/binding-status.mjs).

> 2026-11-10 #300 6차 성능 개선: current/scoped 입력과 worktree·authority 원문 읽기의 고정 64 KiB 버퍼 낭비와 정상 경로의 전체 복사를 줄인다.
> 열린 파일 크기는 초기 할당 hint로만 쓰고 실제 EOF·short read·부정확한 크기·limit+1 초과 읽기·전후 stat·fd 정리 계약을 유지한다.
> #312 리뷰 보완: 크기가 0이거나 없으면 첫 읽기부터 bounded 64 KiB를 사용해 일부 가상 파일의 내용 누락을 방지하고, overflow 테스트 mock을 정리 전에 복원해 Node 20을 지원한다.
> 호출마다 현재 bytes를 읽고 authority·basis/checkpoint 계약을 유지한다. 정본: [current work](../frontend-workflow-kit/docs/reference/current-work.md#git-backstop).
> 재현: [worktree byte-read benchmark](benchmarks/worktree-reads.mjs). 실제 capture 시간·프로세스 peak RSS와 별도 reader 할당 계측을 구분한다.

> 2026-11-10 #300 5차 성능 개선: 입력 Evidence는 section slug와 bullet prose만 파생하고, 새 input index에서도 작은 구문 결과를 재사용한다.
> 현재 본문 읽기와 ID/중복·metadata·참조·파일 변경·권한 판정을 유지한다. 캐시 key는 원문 UTF-16 길이·SHA-256이며 직렬화 결과와 key를 8 MiB·4,096개로 제한한다.
> 원문·AST를 추가 보관하지 않고 index별 Map·배열을 분리한다. 기존 bullet 번호·definition 문맥·판정·basis/checkpoint 계약과 AST 캐시 예산은 유지한다.
> 정본: [Evidence contract](../frontend-workflow-kit/docs/reference/input-reconciliation.md#reconciliation-contract-v2-opt-in). 재현: [입력 근거 벤치마크](benchmarks/input-evidence.mjs).

> 2026-11-09 #300 4차 성능 개선: GFM 표 파서의 공식 패치 `micromark-extension-gfm-table` 2.1.2를 runtime lock에 반영했다.
> 셀 편집 위치의 반복 선형 탐색을 인덱스로 바꿔 큰 표의 첫 파싱과 캐시 축출 뒤 재파싱 비용을 줄인다.
> 기존 문법·원문 위치·섹션별 reference 경계·검증 판정과 AST 캐시 예산을 유지한다. 임시 Map 때문에 peak memory 감소는 보장하지 않는다.
> 적용 절차: [large Markdown table parsing](../frontend-workflow-kit/docs/reference/upgrade-notes.md#large-markdown-table-parsing-300).
> 재현: [GFM table benchmark](benchmarks/gfm-tables.mjs). 합성 parse 시간·프로세스 peak RSS를 비교하며 전체 consumer 실행 시간은 별도 측정 대상이다.

> 2026-11-09 #300 3차 성능 개선: raw Git 스냅샷의 디렉터리 생성 단계에서 같은 부모의 항목 이름을 재사용한다.
> 부모 identity·mode·size·timestamp가 바뀌면 다시 읽고, 각 조상의 directory/symlink 검사와 mkdir 뒤 실제 철자 검사를 유지한다.
> 캐시는 blob 전개 전에 비우며 스냅샷 사이에 공유하지 않는다. 전체 tree·raw bytes·mode·OID 검증과 basis/checkpoint 계약은 유지한다.
> 정본: [raw Git snapshot boundary](../frontend-workflow-kit/docs/reference/visual-refresh-boundaries.md#raw-git-names-and-object-snapshots).

> 2026-11-09 #303: 관리형 apply가 `_distribution-summary.json`을 next payload 원문으로 갱신하고, next에 없으면 오래된 요약을 제거한다.
> 요약은 upstream 배포 목록·제외 규칙이며 consumer의 실제 파일 inventory가 아니다. 기존 payload 분류·로컬 수정 보존을 유지하고 metadata 단계에서 처리한다.
> #308 리뷰 보완: summary를 같은 디렉터리의 새 파일로 교체해 외부 파일·`keep-local` payload와 연결된 하드링크 원본을 보존한다.
> summary 쓰기·삭제 전 경로를 검사하고 `--plan`·`--backup-dir`와의 충돌을 거부한다. 정본: [distribution summary refresh](../frontend-workflow-kit/docs/reference/upgrade-notes.md#distribution-summary-refresh-303).

> 2026-11-09 #302: table-width 회귀 테스트가 v2 입력·대상 문서를 자체 생성해 배포에서 제외된 example 의존성을 없앴다.
> 기존 v1·v2 22개 검증을 유지하고, `examples/` 없는 실제 packed payload에서 전체 suite 실행을 distribution 회귀로 확인한다.
> 사용법: [packaged table-width tests](../frontend-workflow-kit/docs/reference/upgrade-notes.md#packaged-table-width-regression-tests-302).

> 2026-11-09 #301: 번들 `policies/project-layout.yaml`을 킷 소유 기본값으로 명시하고 consumer override를 킷 밖의 별도 layout으로 연결하도록 안내한다.
> 업그레이드 planner는 번들 내용 차이가 있는 `local-modified`/`conflict`에 `KIT-LAYOUT-MIGRATION` advisory를 내며, mode-only 변경은 제외한다.
> 기존 수정본 보존·CLI별 config/`--layout` 지원·동일 payload 원본 복원 절차를 추가하고 주석 변경에 맞춰 visual resource pin을 갱신한다.
> 기본 keep-local/write-incoming과 명시적 덮어쓰기 옵션은 유지하며, layout/config의 자동 이관이나 기존 binding 승인은 수행하지 않는다.
> 정본: [bundled layout ownership](../frontend-workflow-kit/docs/reference/upgrade-notes.md#bundled-project-layout-ownership-301).

> 2026-11-09 #300 2차 성능 개선: Reconciliation Items의 제목 탐색과 표 추출이 같은 콘텐츠 AST를 재사용한다.
> 참조·이미지·각주가 없는 단일 Items 표는 GFM 파싱 2→1회, 코드·HTML 제거로 본문이 달라지면 3→2회로 줄이고 선택한 섹션의 표만 만든다.
> 참조형 링크·이미지·각주가 있는 표는 기존 섹션 단독 파싱을 유지해 외부 definition이 header·Target 판정을 바꾸지 못하게 한다. 이미지 alt 안에서 문자열로 변환된 참조도 이 경계를 지킨다.
> 기존 구문 캐시 예산·반환값 격리·검증 및 basis/checkpoint 계약을 유지하며 전체 consumer 실행 시간은 별도 측정 대상이다.
> 정본: [Reconciliation Contract v2](../frontend-workflow-kit/docs/reference/input-reconciliation.md#reconciliation-contract-v2-opt-in).

> 2026-11-09 #300 1차 성능 개선: source closure의 경로·바이트·해시 재읽기를 호출 내부에서 재사용하고 원문 캐시는 16 MiB로 제한한다.
> worktree 경로의 디렉터리 목록은 단계별로 재사용하며 live parent stamp가 바뀌면 갱신한다.
> 최종 파일·부재·inventory 재검증과 판정·basis/checkpoint 계약을 유지한다. Markdown 파싱·전체 Git tree 전개 비용은 후속이다.
> 정본: [scoped source snapshot](../frontend-workflow-kit/docs/reference/scoped-work.md#evaluation-on-the-immutable-baseline), [current work Git backstop](../frontend-workflow-kit/docs/reference/current-work.md#git-backstop).

> 2026-11-08 #228: 기존 `--ci` 평면 fact 입력의 저작용 schema·안전한 template·manifest와 근거 기록 계약을 추가했다.
> 미제공 CI 때문에 실패한 정책 조건은 기존처럼 blocking에서 제외하되 필요한 입력을 next_actions에 한 번 안내한다.
> mode/path/권한은 유지하며 runtime schema 강제·자동 producer·증거 인증은 포함하지 않는다.
> manifest 저작 항목 등록과 visual bundled manifest pin을 함께 갱신하며, 번들 리소스의 바이트 일치 검사를 유지한다.
> 정본: [CI facts](../frontend-workflow-kit/docs/reference/ci-facts.md).

> 2026-11-08 #271: scoped summary-only legacy 연결의 원문 검사를 검증기의 콘텐츠 뷰에서 만든다.
> 단독 CR 뒤에서 제거된 코드·HTML의 연결 누락과 행 근거 혼입을 고치고, 원문 offset으로 해당 행과 주석을 보존한다.
> canonical Status/Result·기존 raw-row 분할·Items/미결/권한 조건은 유지한다. 계약: [scoped-work](../frontend-workflow-kit/docs/reference/scoped-work.md#evaluation-on-the-immutable-baseline).

> 2026-11-08 #292: raw Git 스냅샷에 소유권 표지·정상/exit cleanup·detached guardian·다음 실행 orphan 회수를 추가했다.
> 동기 materialization 중 INT/TERM/HUP의 원래 종료 동작을 보존하고, 같은 host/user의 확실히 종료된 소유자만 회수한다.
> live/불명확/구버전 unmarked 폴더는 보존하며 raw authority·출력·게이트·버전은 유지한다. 계약: [Temporary snapshot lifecycle](../frontend-workflow-kit/docs/reference/visual-refresh-boundaries.md#temporary-snapshot-lifecycle).

> 2026-11-08 #247: reconcile의 신규/재개 판정은 검색 키·범위·결과와 실제 연 문맥을 근거로 남기고 미검색 범위를 미확인으로 구분한다.
> 배포/repo-local skill·Stage 04·리뷰 루브릭을 [검색 근거 정본](../frontend-workflow-kit/docs/reference/input-reconciliation.md#search-evidence-before-classification)에 연결했다.
> 소비자 README/에이전트 지침으로 로컬 규율에 도달하며, 과거 행 소급·새 설정/스키마·runtime/게이트 변경은 없다.

> 2026-11-08 #244: 검사 12의 `RR-TABLE-101`이 Register 데이터행과 헤더의 셀 수 불일치를 경고한다.
> 기존 첫 Summary 표(v1/v2)와 v2의 유일한 canonical Summary·Items가 대상이며 겹친 경고는 한 번만 낸다.
> `--enforce`에서도 warning이며 기존 파싱·권한·hard error를 유지한다. 계약: [Register table cell counts](../frontend-workflow-kit/docs/reference/input-reconciliation.md#register-table-cell-counts-244).

> 2026-11-06 #294 리뷰 후속: 다단계 source 확장 뒤 historical fallback이 발견돼도 최초 Item witness에 연결되지 않은 anchor는 coverage를 통과하지 못하도록 내부 연결 상태를 모든 pass에서 추적한다. 원래 witness와 겹치는 새 anchor는 허용하고, fallback 없는 owner의 출력·digest는 유지한다. 계약: [historical Item row targets](../frontend-workflow-kit/docs/reference/scoped-work.md#historical-item-row-targets).

> 2026-11-04 호환 보완(#293): v2 historical Item의 일반 artifact `/row`가 없으면 원본 effect를 보존하고 현재 해소 가능한 섹션, 섹션도 없으면 문서 전체를 scoped 근거로 선택한다. 직접 계약·typed child·canonical mapping과 모호성 오류는 유지하고 `binding-status`의 `target_fallbacks` 진단은 basis 밖에 둔다. validate의 row/section·빈 Evidence·raw exact 차이·중복 sources 진단은 `--enforce`에서도 warning이다. 정상 graph/binding bytes·기존 source/receipt·미결 차단·사람 승인 경계와 basis/package/release 버전은 유지한다. 계약: [historical Item row targets](../frontend-workflow-kit/docs/reference/scoped-work.md#historical-item-row-targets), [validate preflight warnings](../frontend-workflow-kit/docs/reference/input-reconciliation.md#scoped-참조-preflight-warnings-293).

> 2026-10-24 H3 호환 보완: scoped 일반 artifact의 section-only 참조는 기존 H2가 없을 때 유일한 authored root H3로 fallback한다. H2 namespace·전체 범위·중복, canonical row/API/mapping home과 global reconciliation H2 분할은 유지한다. 원본 AST/span/definition 문맥과 source·effect·receipt·origin·미결 차단·binding·Git backstop 경계를 source/packed 회귀로 확인했다. 계약: [artifact section references](../frontend-workflow-kit/docs/reference/scoped-work.md#artifact-section-references), 검증: [scoped-authored-h3-001](temp/runs/scoped-authored-h3-001.md). 실제 consumer readiness/구현 완료·새 게이트·promotion·release/version 변경은 포함하지 않는다.

> 2026-10-24 호환 보완: canonical v2 Items를 가진 `reconciled + pending-user-decision` 및 `reconciled + mixed`를 current complete-for-unit receipt와 Stage 04 의미 검토가 필요한 scoped source/routing 지원 경로에 추가했다. 기존 accepted/pending, summary-only legacy, origin 보존과 source-effect 연결, 열린 Decision/Unknown/Conflict 및 경로·API·binding·snapshot/backstop 경계는 유지한다. partial + 두 Result와 다른 상태는 확장하지 않는다. 지원표: [scoped-work](../frontend-workflow-kit/docs/reference/scoped-work.md#item-backed-source-admission), 합성 library/CLI/packed 검증: [scoped-source-admission-compat-001](temp/runs/scoped-source-admission-compat-001.md). 실제 consumer unit preflight/구현 완료·#271·CI/human gate 승격·release/version 변경은 포함하지 않는다.

> 2026-10-07 갱신(#248 E 종료, Refs #239): E2(baseline)·E3(scoped 채택 뒤 재측정) pilot 을 마쳤다. 기록은 [scoped-work-pilot-001](../temp/runs/scoped-work-pilot-001/run-report.md)(PR #273)이다. 사람 결정: 권한 경계는 E2 와 같게 지켜졌고 게이트는 설계대로 멈췄지만, scoped 아래의 구현 완료 이득은 ready unit 이 없어 측정하지 못했다(효율 우열은 판단하지 않음). pilot 을 위해 고친 킷 변경은 #250(#251·#252·#253)·#255(#256)·#260(#264)·#265(#266)·#269(#270)·#262(#272)이고, 후속은 #271·#274(v2 Items 대상의 local ID — 수정)·#275(binding basis 범위 — 설계 질문)·#276(채택 owner 의 삭제·막힌 unit 정비 — 설계 질문)이다. 확대는 pilot consumer 의 한 화면 main 채택(#274 해결 뒤)으로 한정하고, 이득은 첫 실제 scoped 작업에서 기록한다. 이 갱신은 2026-09-29 메모의 「E2·E3 는 사람 결정 전」을 대체한다.

> 2026-10-01 구현 갱신(설계 PR #261, Refs #248/#239/#259): current/scoped 대표 절차를 사전 `run --out`과 사후 `run --packet <사전 packet> --out`으로 통합했다. 각 호출은 fresh prepare 1회와 필요한 Git backstop 1회를 공유한다. packet 대조·출력 확인 후 사후 실행은 deny/absorbed·diff 없음에서도 실제 증거를 수집하고 HALT 상태를 유지하며 JSON/status/report에 보존한다. 새 packet-bound 출력은 물리 충돌·기존 파일을 쓰기 전에 거부한다. no-packet/no-work/visual·개별 진단 CLI 및 authority 계약은 유지한다. 정상 대표 흐름의 prepare 6→2, backstop 4→2는 호출 수 검증이며 시간·토큰 개선은 미측정이다. 절차: [current work](../frontend-workflow-kit/docs/reference/current-work.md#common-cli-flow), 검증: [work-cli-flow-consolidation-001](temp/runs/work-cli-flow-consolidation-001.md). 새 required CI/release 변경·human gate/promotion 전이·consumer 변경·#248 E3 완료 주장은 없다. #260 scoped ID 형식은 별도 작업이다.

> 2026-09-29 갱신(#238 D 머지, #248 E1): D는 PR #246으로 머지됐다(merge `8b2c879`). E([#248](https://github.com/KiDooSong/k-frontend-workflow/issues/248))의 E1은 implement skill의 current/scoped 분기와 CLI 옵션 부분집합을 Stage 06·[COMMANDS](../frontend-workflow-kit/COMMANDS.md) 정본 링크로 정리한다. 동작·권한·CLI 계약은 바뀌지 않는다. pilot 대상 선택·채택 승인(E2)과 실제 수행 측정(E3)은 사람 결정 전이다.

> 2026-09-23 구현 갱신(#238 D, PR #246 Draft): 사람이 채택한 owner의 work unit을 `authority: scoped`로 평가하는 D가 구현됐다. 다섯 `--work` CLI가 scoped 문서를 HEAD baseline preflight(owner·모든 surface host·공유 target AND, `legacy-current` host는 legacy member base)와 Git backstop(self-grant 거부, regular-file A/M만)으로 처리하고, 채택 경로는 no-work/current/visual-refresh v1에서 `work-selection-required`를 반환하며, upgrade planner는 marker가 남은 downgrade 자동 적용을 거부한다. 미채택 저장소 출력은 바뀌지 않는다. 채택·binding은 사람 소유이고 consumer pilot·E 측정·릴리스/version 변경은 포함하지 않는다. 사용법: [scoped-work](../frontend-workflow-kit/docs/reference/scoped-work.md). 검증 기록: [issue-238-d-scoped-execution-001](temp/runs/issue-238-d-scoped-execution-001.md).

> 2026-08-04 review follow-up(#202-C): 검사 12 advisory 단계의 `RR-ROUTE-101`과 Decision 기반
> `RR-STALE-101/102/103` 구현은 유지한다. `RR-ROUTE-101`은 검사 11의 shared `INPUT_ID_PATTERN`과 input index의
> unique resolution을 사용해 파일명·URL·noncanonical lookalike를 배제하고, 같은 input의 `summaryTrust`를 요구한다.
> marker와 explicit other input ID는 같은 high-confidence relation clause에 있어야 하며 sentence/semicolon,
> `, while|whereas|although|though`, Korean 독립 연결어와 중립 서술 연결형을 경계로 사용한다. 질문·증거 부재·
> 가정·불확실성·추정·marker별 부정은 local clause에서 판정한다. v1 complete silence, public JSON shape/check 12/기존 warning
> order, `--enforce` 비승격은 그대로다. [frozen replay](temp/runs/issue-202-reconciliation-dogfood-001.md)의 stale 사례는
> tracked upstream historical TP지만 routing 사례와 controls는 detector-shaped synthetic data다. 저장된 `2 → 1`은
> modeled stop-round일 뿐 실제 consumer review-round 감소나 real-corpus FP/missed를 입증하지 않는다. privacy-safe
> historical/live routing corpus의 baseline/treatment와 독립 human TP/FP/missed, 실제 batch finding/stop condition이
> 추가될 때까지 PR #217은 `Refs #202`, Issue #202는 open이다. hard/CI/readiness promotion은 별도 사람 결정이다.

> 2026-07-31 구현 갱신(#202-B + #209): 모든 canonical input `captured_at`이 검사 11 `IP-001` RFC3339+timezone hard 계약을 통과해야 하며 producer도 write 전에 같은 parser로 거부한다. opt-in `input_contract: 2`는 confidence와 독립된 fidelity(extraction/verification/evidence/unreadable count)를 구조화한다; validator IF-1xx는 warning-first, JSON/YAML producer는 hard다. `provenance_contract: 1` figma mapping은 기존 4컬럼 Component Mapping의 M-key와 5컬럼 Mapping Provenance를 check 12에서 1:1 hard 검증하고, legacy mapping은 무발화한다. Mapping 검사는 register 없음/v1/v2와 독립적이다. shared AST/evidence/input index를 Reconciliation Items와 재사용하며 새 numbered check/readiness fact/CI 승격은 없다. #202-C semantic/stale warning과 dogfood evidence는 잔여다. 설계: [input-provenance-fidelity-contract](docs/design/drafts/input-provenance-fidelity-contract.md).

> 2026-07-24 구현 갱신(#210): ScreenSpec `## API Candidates` optional structured v2
> (`Method|Path|Confidence|Gate|Tracking|Slice Paths`)와 per-candidate slice ownership이
> 랜딩했다. legacy bullet-only 화면은 기존 state/readiness 출력과 broad role 권한을 유지한다.
> v2는 전체 `api_confidence_min`과 actionable min/count를 분리하고, 모든 candidate에 좁은
> hook/API-client Slice Paths를 요구한다. deferred/conflict paths는 project-wide effective
> `forbidden_paths`에 보존되며 `api-integrated-ui` allowed_paths는 confirmed active slice 합집합으로
> 좁혀진다. Slice Paths는 exact/terminal `/**`만 허용하고, 복수 표와 `api_required:false`
> concrete v2도 recoverable deny provenance를 유지한다. `.` segment·빈 segment·in-tree `..`·
> backslash 같은 non-canonical Slice Path는 invalid이며 안전한 canonical form을 deny-only로
> 보존해 동일/교차 화면 ownership과 canonical diff를 fail-closed한다(absolute/drive는 복구 없음).
> `workflow:readiness -- --screen <ID> --path <path>`와 `workflow:forbidden-paths`는 같은 파일 권한 helper를 소비해 production-ready
> forward 단계와 사후 diff 단계가 동일하게 active owner/unowned API path를 판정하며,
> non-canonical concrete `--path` 입력은 CLI exit 2와 helper fail-closed로 거부한다.
> `workflow:forbidden-paths`는 API 관련 diff를 화면별 effective authorization과 endpoint/
> tracking/owner provenance로 판정해 explicit v2 claim의 broad clearance 우회를 막는다.
> explicit claim이 없는 API-client path의 legacy broad 호환성은 의도적으로 유지한다.
> authoring 검사 15는 warning-first이며 hard promotion/required CI 승격은 없다. 설계:
> [per-api-candidate-deferral](docs/design/drafts/per-api-candidate-deferral.md).

> 2026-07-20 구현 갱신(#202 slice A): Reconciliation Register **Contract v2 (opt-in)** 가 검사 12 확장으로 랜딩했다. frontmatter `reconciliation_contract: 2` 선언 시 `## Reconciliation Items` effect 표·summary projection·typed target/evidence 참조 해소·routing matrix·item provenance 필수값을 hard 로 검사하고(진단 prefix RR-SCHEMA/RR-ITEM/RR-REF/RR-ROUTE/RP), v1 register 와 기존 출력은 byte-compatible 하다. Stage 04 리뷰 계약은 신규 canonical `docs/reference/reconcile-review-rubric.md`(`review_profile: reconcile-stage04-v1` — 필수 범위/severity/finding 일괄 제출/stop condition)가 소유하며 reconcile-input skill 이 이를 가리킨다. 검사 11 `captured_at` RFC3339·Input Fidelity·figma mapping `M-xxx`/Mapping Provenance(#202-B/#209)는 2026-07-31 slice로 구현됐다. 자연어 semantic heuristic·stale Result 대조(#202-C)와 dogfood evidence는 후속이다. 새 numbered check·CI required check 승격·새 artifact axis 는 없다. 설계: [issue-202-reconciliation-contract-v2](docs/design/drafts/issue-202-reconciliation-contract-v2.md).

> 2026-07-15 구현 갱신(#192): optional domain-scoped `shared-surface-spec`이 Tier 1에 추가됐다. `workflow:state` surface/member reverse index, #193 decision ref의 member fan-out(`source`+`via`), `workflow:readiness -- --surface`의 surface/member/policy path intersection, ordinary screen path reservation, validate identity/membership/path/interaction/API/decision/copy 검사가 구현됐다. No-surface repo는 기존 output을 유지한다. issue #195 route normalization, 새 required CI check, warning-first promotion, human-owned gate lowering은 포함하지 않는다. 릴리스/version 승격 주장은 없다.

> 스냅샷: 2026-07-12 (기준 커밋 `7eb06ec` = post-MVP 안정화 PR #170~#176 이 전부 랜딩된 main HEAD, release candidate **`0.3.0-mvp.2`** — 버전/문서 정합·release cut 커밋은 그 위에 얹힌다). 2026-07-11 스냅샷(release baseline `0.3.0-mvp.1`, tracker #167) 이후 랜딩 — 전부 post-MVP 안정화이며 **새 기능·새 artifact axis·warning-first→hard 승격 0**: **support contract + 0.3.0-mvp.1 릴리스 검증 증거**(#160/#161, #170 — engines `node >=20` · CI compat/macos smoke · Windows best-effort 명시) · **warning-first 승격 evidence 임계 정책 + surface inventory**(#162/IMP-01, #171 — 승격 후보 8 전부 `deferred`, 관측 계기 9 `rejected`, 상태 전이는 사람 승인 decision PR 전용) · **doc-drift release-consistency opt-in**(#163/IMP-02, #172 — `--include release-consistency`, 기본 출력 byte-identical) · **evidence retention/index 정책**(#165/IMP-04, #173 — `kit-dev/evidence-retention-policy.md` + temp/runs 인덱스, `status: current` release check 는 항상 정확히 1건) · **packed payload CLI smoke**(#166/IMP-05, #174 — distribution.test.mjs, 공개 CLI spawn 계약) · **CLI stdout flush-safe 자연 종료 통일 + validate 인자 계약**(#175) · **core workflow-state·readiness 인자 계약 fail-closed**(#176 — unknown/invalid 인자를 파일 쓰기·판정 전에 exit 2 로 거부, `scripts/lib/cli-args.mjs` additive helper; 감사: [core-cli-argument-contract-audit-001.md](temp/runs/core-cli-argument-contract-audit-001.md)). 세부 계약은 [CHANGELOG](CHANGELOG.md) `0.3.0-mvp.2` 참조.
> 이전 스냅샷(2026-07-11): 기준 커밋 `59a2b8d` = 2026-07-11 MVP 진단 보고서의 기준 main HEAD, release baseline **`0.3.0-mvp.1`** — MVP closure tracker #167. baseline 자체의 버전/문서 정합 커밋은 그 위에 얹힌다. 2026-07-03 스냅샷 이후 랜딩(PR #132~#156, 새 하드 게이트 승격 0) — **관측/증거 계층**: telemetry & promotion-evidence 하니스(`workflow:telemetry`, +opt-in visual/adoption/redteam surface) · eval & calibration(`workflow:eval`) · adversarial red-team suite(`workflow:redteam`, warning-first 관측 매트릭스) · canonical doc-drift detector(`workflow:doc-drift`, +opt-in status heuristic info-only) — next-ideas 01/02/04/05 가 전부 landed(03 MCP serving 만 열린 연구). **visual consistency 계층**: visual-consistency-contract artifact + `workflow:visual-consistency` + `workflow:visual-contract-bootstrap`(review-only draft) + adoption-probe `--visual` + telemetry visual surface(#144~#147). **consumer 실사용 수정**: doc-drift Phase 0 링크 오탐 축소(#150/#152) · GitLab CI telemetry artifact 매핑 문서화(#151/#155) · visual bootstrap silent no-op/consumer 실채택 관측 갭(#153/#156) · symlink 경유 CLI entry guard realpath(#154). **reconcile-input 킷 vendoring 완료**(`frontend-workflow-kit/skills/reconcile-input/SKILL.md` + manifest `skills/**` payload 포함). 이 스냅샷으로 기능 범위를 동결하고 버전·문서·검증 증거를 release baseline 으로 닫는다 — 새 기능과 warning-first→hard 승격은 tracker #167 범위 밖. 세부 계약은 [CHANGELOG](CHANGELOG.md) `0.3.0-mvp.1` 참조.
> 이전 스냅샷(2026-07-03): 2026-06-19 스냅샷 이후 대량 랜딩(PR #85~#131, 대부분 warning-first/docs/생성물 계층 — 새 하드 게이트 승격은 개별 사람 결정으로 유지) — **Tier3 custom-layer substrate + readiness access wiring**(#85/#87/#88) · **adoption-probe**(draft-only 온보딩 진단, #86/#91) · **Tier3 policy-draft 생성기**(#89, draft/review artifact) · **adoption-compatible contracts/screen entries**(#94) · **generic input artifact producer**(#96) · **interaction matrix route extraction 하드닝**(#96/#97) · **disabled ScreenSpec state**(#104, State Matrix 6-state — breaking) · **screen identity / source map**(#105, canonical↔source alias + `create-screen`) · **workflow spine stage guides**(#106, consumer-agent 라우팅 00–10) · **grouped input artifact directories**(#107, domain/topic-aware inputs) · **safe vendored-kit upgrade planner**(#108, manifest 기반 안전 업그레이드 + symlink/traversal 하드닝) · **progressive-disclosure 문서 리팩터**(#109) · **session-learnings capture surface**(#110) · **e2e-agent 스킬**(plan/generate/verify/heal + playwright agents + path/session model + consumer adoption guide + behavioral rules + visual capture, #112~#128/#130, 선택형 evidence — ScreenSpec/readiness 게이트 아님) · **no-api-required 화면 지원**(#123/#126, no-api readiness + API backstop 게이트) · **check 4 route group 오탐 축소 + nav-graph route group resolution**(#129/#131). 세부 계약은 [CHANGELOG](CHANGELOG.md) 참조.
> 이전 스냅샷(2026-06-19): MVP-B Phase 0 완료분 위에 **2026-06-15~19 추가 랜딩** — **검사 8 API-스키마 매칭 엔드포인트 단위 격상**(구현·하드, PR #19) · **Interaction Matrix v2 dual-read + 검사 13**(warning-first, #48) 및 route-tree EXACT 정밀화(여전히 warning-first) · **Tier2 route-tree 어댑터 솔기**(#49) · **Tier2 codegen 어댑터 첫 slice + real emitter slice + generated-file guard advisory 정합 slice + output strategy 정리**(`codegen-core` + `openapi-client` + 후보 manifest golden + 실제 client/hook TS golden + focused `check-generated-files` target + codegen `outputs[]`, hard gate 없음) · **component-catalog phase2-1 배럴 reconcile 진단**(warning-first, stderr-only) 및 **phase2 첫 additive `Default Export Candidates` 섹션**(append-only, candidate-only) · **Follow-up Quarantine / Role Expansion 설계 초안**(#50, docs-only, 실행 게이트 0) + **Option A 템플릿/생성기 가드**(Discovered Work/Out of Scope, 게이트 0) · **MVP-B lint-gen PR-2 skeleton**(deterministic `eslint.workflow.config.mjs` flat-config fragment emission) · **MVP-B adapt-lint-pack PR-3 / MR #55**(brownfield scan/propose skill, drafts/reports only) · **MVP-B lint-baseline PR-4**(warning-first ratchet runner/fixtures, `--enforce` opt-in) · **MVP-B lint-pack PR-5 smoke**(warning-first CI smoke: `lint-gen --check` + `lint-baseline --json`, `continue-on-error`). 잔여는 아래 "다음 구현 후보" 로 이어진다.
> 이전 스냅샷(2026-06-14): MVP-B Phase 0 **완료** — 회귀 하니스·경로 backstop[warning-first]·입력/register 검증; consumer-dogfood-001 외부 소비 dry-run 으로 end-to-end 검증, PR #17.
> 목적: **MVP-A 구현 범위 / 설계 계약(코드 후속) / Future Candidate** 세 티어의 경계를 한 파일로 고정한다.
> 문서별 역할·링크는 [문서 소유권 지도](../frontend-workflow-kit/docs/reference/doc-ownership.md) 참조.

## 핵심 루프

```txt
Input Skill → Reconciliation → Documents → State → Readiness → Work → Validate
```

MVP-A 에서 코드로 강제되는 구간은 **Documents → State → Readiness → Validate** 다.
앞단(Input Skill·Reconciliation)은 아직 문서 계약이며, 실제 게이트는 readiness 다운그레이드가 담당한다.

## MVP-B Phase 0 — 구현 / 경고-전용 / 제안 (2026-06-14, 완료 — consumer-dogfood-001 외부 검증 PR #17)

- **구현·강제(하드)**: validate 검사 11·12 구조 검사(입력 결과물 frontmatter + Reconciliation Register) · `test-fixtures.mjs` golden fixture 회귀 하니스(CI 배선됨 — warning-only/`continue-on-error`; 하드 gating 후속).
- **경고-전용(warning-first, `--enforce` 로 하드)**: `forbidden-paths.mjs` 경로 backstop(Lane B) · Reconciliation Register 미처리 감지(검사 12 일부, Lane C).
- **여전히 제안(승격 금지)**: lint gate promotion decision(PR-5 smoke 이후 후속: observed telemetry/brownfield dogfood 기반 required check/`--enforce` 판단) · check-generated alias/CI promotion(MVP-C 잔여) · Work Packet & Review Artifacts(템플릿만 존재, 강제 0). (reconcile-input 킷 vendor 와 API-스키마 매칭·Interaction Matrix `Result` 구조화는 이후 완료 — 2026-07-11 스냅샷/Tier 3 절 참조.) `lint-gen.mjs` 는 PR-2 skeleton 으로 runnable 하고 `lint-baseline.mjs` 는 PR-4 warning-first runner 로 runnable 하며, PR-5 smoke 로 둘 다 CI warning-only 에 올라갔다. root generated guard/CI hard gate 는 아직 승격하지 않는다.

## MVP-C Phase 1 — 생성 뷰 3종 (2026-06-14~16, 구현·읽기 전용)

- **구현(읽기 전용, 게이트 아님)**: `route-tree.mjs`(src/app 트리 → `_meta/route-tree.txt`) · `nav-graph.mjs`(screen-spec `## Interaction Matrix` + navigation-map → `_meta/nav-graph.yaml`) · `catalog-gen.mjs`(src/components/ui 트리 → `design/component-catalog.md`). 결정적·멱등, 커밋된 골든 픽스처 byte-identical 재현. 입력 문서/소스는 **읽기만** 하고 생성 산출물만 쓴다.
- **패키징**: alias `workflow:route-tree`·`workflow:nav-graph`·`workflow:catalog` 승격(`package.json` + `package-scripts.template.json`). 매니페스트 `status: planned → active`.
- **CI 미배선(의도)**: warning-first 배선의 선행 = `test-fixtures.mjs` 에 생성 뷰 픽스처 등록(그 후 기존 `example:test` warning-only step 이 자동 커버). 하드 게이트 승격 없음.
- 통합 점검 기록: [temp/runs/mvp-c-generated-views-integration.md](temp/runs/mvp-c-generated-views-integration.md).

## 산출물 축 (artifact axes)

```txt
저작 문서        screen-spec / shared-surface-spec / navigation-map / llm-rules / domain-rules
생성 상태        _meta/workflow-state.yaml · screen-inventory.yaml
결정             Open Decisions (readiness cap)
입력 정합        Input Reconciliation (register · conflict · re-open)
조사/검증        Investigation / Verification (evidence handoff)
```

이 목록은 **닫혔다**. 지금 단계의 목표는 새 축을 더 만드는 게 아니라 위 축들의 경계를 선명히 하는 것이다.
리뷰는 **별도 축이 아니라** 아래 Future Candidate "Work Packet & Review Artifacts" 안에서 다룬다.

## MVP-A 게이트 인벤토리 (정확히 무엇을 막는가)

MVP-A 의 readiness/validate 가 게이트하는 것은 **딱 이것뿐**이다 — 여기 없는 건 자동 차단하지 않는다.

```txt
readiness_mode = min(fact_mode, decision_cap)

fact_mode      정책 fact 로만 도달 가능한 최고 모드.
               (implementation-mode-policy.yaml 의 requires 에 실제 쓰이는 fact:
                stub_screen_specs_count · navigation_map_status · screen_spec_status · screen_spec_authored ·
                component_catalog_generated · fake_hook_exists · figma_mapping_status · api_confidence_min ·
                state_matrix_complete · CI: ci_lint · ci_schema_validation · state_coverage_complete · llm_semantic_review)
               (interaction_matrix_complete 는 fact 로 정의돼 있으나 어떤 requires 에도 안 쓰여 게이트가 아니다)
decision_cap   열린 Open Decision 의 최저 Blocking Mode 바로 아래.
               (malformed Open Decision 은 fail-closed → docs-only 로 고정)
validate       검사 12종, CI exit 0/1
```

채택된 shared surface는 같은 policy ladder를 재사용하되 `effective_surface_mode = min(surface_fact_mode, surface_decision_cap, minimum member-screen readiness_mode)`로 계산하고 structural/membership/path ownership error를 docs-only로 고정한다. Shared implementation path는 effective policy와 모든 member base allowed/forbidden 결과의 교집합만 허용하며 ordinary screen readiness에서는 예약 forbidden path다.

게이트하지 **않는** 것 (= MVP-A 자동 차단 없음):

```txt
Unknowns        fact-finding 큐. tbd_count 는 next-action 메시지에만 쓰이고 모드는 안 막는다.
Conflicts       passive log. 막으려면 Open Decision 으로 승격해야 한다.
Investigation   blocks_mode 를 readiness 가 직접 파싱하지 않는다. 막으려면 연결된 Open Decision 필요.
Review          MVP-A 에 없음 (Future Candidate).
```

## Tier 1 — MVP-A: 구현·강제됨 (코드)

- 템플릿: screen-spec(통합형+stub) · shared-surface-spec(선택형 non-route behavior) · navigation-map(뼈대) · llm-rules · domain-rules · component-gap-register · conflicts
- `scripts/`: `workflow-state.mjs` · `readiness.mjs` · `validate.mjs` (+ 공유 lib: util/spec/schema)
- `schemas/frontmatter.schema.json` · `catalog/artifact-manifest.yaml` · `policies/implementation-mode-policy.yaml`
- `skills/implement-screen` · `skills/implement-shared-surface`
- Open Decisions readiness cap — 저작 규칙 + **게이트 해제는 사람-전용** 불변식 (LLM 은 open 추가/재오픈만)
- ScreenSpec lifecycle(#203) — 문서 `status`와 current screen existence를 분리한 optional `screen_lifecycle: active|absorbed`; valid absorbed는 active-only state/readiness/nav/route/shared/visual 집계에서 제외하되 inventory/`absorbed_screens` provenance와 direct canonical redirect를 보존하고, malformed 선언은 live set 유지 + docs-only로 fail-closed. 기존 검사 1/2/3/5/7에 통합하며 새 gate/CI promotion 없음.
- Open Decisions **validate 형식 검사**(검사 9) — 표 컬럼·`Status` enum·`Blocking Mode` 정책 모드·전역 ID 중복 (resolved→Options 는 경고)
- Open Decisions **canonical cross-screen reference**(#193) — optional `global/open-decisions.md` register + ScreenSpec `decision_refs`; state/readiness fan-out과 source provenance, malformed/unresolved fail-closed. 기존 결정 축의 additive 확장(새 CI/promotion 없음)
- Shared surface behavior contract(#192) — optional same-domain `shared-surface-spec`, canonical member reverse index, non-route v2 behavior, #193 decision `source`+surface `via` fan-out, `--surface` readiness/member intersection, screen path reservation, validate hard contract. 새 inventory/CI promotion/route normalization 없음
- golden example: `coupon-feature` (end-to-end 1회 완주)

## Tier 2 — 설계 계약 작성됨 / 코드 강제 후속

문서로 계약은 동결됐지만 **스크립트 강제는 0** 이다. MVP-A 의 코드 게이트(위 인벤토리)에 들어가지 않는다.

- **Input Reconciliation** ([input-reconciliation.md](../frontend-workflow-kit/docs/reference/input-reconciliation.md)) — register · Reconcile Status 라이프사이클 · conflict 수동 로그 · `resolved→open` 재오픈 계약. 실제 게이트는 Open Decision(readiness)이 담당.
- **Investigation / Verification** ([investigation-and-verification.md](investigation-and-verification.md)) — 조사/검증 문서는 evidence 핸드오프 아티팩트. 막는 조사는 연결된 Open Decision 을 만들어야 하고, 그 Open Decision 이 blocker.

## Tier 3 — 후속 / Later (구현 안 함)

**Tier 1 강화:**
- ✅ Open Decisions validate **형식 검사** 구현됨(검사 9: 표·`Status`·`Blocking Mode`·전역 ID 중복). ✅ `forbidden_paths` 경계 backstop 구현(MVP-B Phase 0, diff 기반, warning-first — `scripts/forbidden-paths.mjs`; `--enforce` 로 하드).
- ✅ **API Candidate ↔ contract evidence 매칭 검사 구현됨**(검사 8, 하드·exit 1): confirmed ScreenSpec 후보의 (Method, Path) → api-manifest Endpoints → Linked Contract + Contract Kind 해소까지. zod 는 기존 Linked Schema 5컬럼 레거시 표와 src/api/schemas/*.ts 런타임 export 매칭을 유지하고, ts-type 은 Source 경로의 export type/export interface 정적 evidence 를 인정한다. openapi|manual|unknown kind 는 evidence 종류 기록용 호환 경로이며, TS type evidence 를 런타임 validation 으로 주장하거나 Zod/runtime validator 를 생성하지 않는다. manifest 부재 시 옛 전역 존재검사(hasZod || hasOpenApi)로 폴백한다. 증거: [api-schema-match-001.md](../temp/runs/api-schema-match-001.md).
- 🔶 Interaction Matrix **`Result` 컬럼 구조화 — v2 dual-read + 정밀화 구현됨**(#48 + follow-up): 선택적 `Result Type`/`Target`/`Params` 컬럼 파서 + **검사 13(warning-only)** + v2 골든 픽스처. v1 free-form Result 는 정본 유지, v2 출력 byte-identical. `Result Type` enum 은 `route|state|mutation|external|none` 으로 코드 단일 출처에 동결했고, `Result Type=route` Target 은 route-tree.txt 의 `route: <token>` 과 **EXACT** 로 경고 교차검증한다(route-tree artifact 부재 시 skip). **잔여:** 하드 게이트 승격 없음; telemetry 후 별도 decision PR 에서만 검토. 증거: [interaction-matrix-v2-dual-read-001.md](temp/runs/interaction-matrix-v2-dual-read-001.md).
- decision-log.md 전역 이관 · deferred+Reversible+Assumptions 묶음 (open-decisions.md 후속 절). ✅ canonical 교차-화면 참조는 #193, shared-surface referrer/member fan-out은 #192로 구현

**Tier 2 구현:**
- ✅ **reconcile-input 스킬** 작성·**킷 vendoring 완료** — `frontend-workflow-kit/skills/reconcile-input/SKILL.md` 존재 + `distribution-manifest.yaml` 이 `skills/**` 를 payload 에 포함(절차 가이드·코드 강제 0). 리포-로컬 `.claude/skills/reconcile-input/` 은 kit 개발 세션용 사본.
- ✅ Reconciliation Register **검증 구현**(validate 검사 12 — 구조=하드, 미처리 감지=warning-first; +검사 11 입력 결과물 frontmatter). 남은 것: pre-edit/commit hook 으로의 확장.
- Investigation / Verification **템플릿 + manifest 등록** · `blocks_mode` **readiness 파싱**

**Future Candidate (새 축 아님 — 흡수형):**
- **Work Packet & Review Artifacts** — 작업 단위 인덱스/핸드오프 보드(Work Packet) + 리뷰 상세(Review Artifacts). **Review Gates 는 독립 축이 아니라 여기 안에서** 다룬다(처음엔 Work Packet 의 required 행으로 시작). Open Decision 이 여전히 readiness 게이트이고 Work Packet 은 인덱스일 뿐이다. *템플릿 초안이 킷 `templates/work-packet/`(work-packet·run-report·review-artifact)에 추가됨 — 설계/문서일 뿐 코드 강제 0, 여전히 Future Candidate. 원 설계 제안: `temp/work-packet-review-artifacts-proposal.md`.*
- **Follow-up Quarantine / Role Expansion** — PR #50 으로 [설계 초안](docs/design/drafts/follow-up-quarantine-and-role-expansion.md)이 `docs/design/drafts/` 에 랜딩됨. Option A 로 run-report template/`workflow:report` 의 `## Discovered Work` 와 work-packet template/`workflow:packet` 의 `Out of Scope` 기록 규칙이 반영돼, 작업 중 발견한 범위 밖 후속과 role 확장을 현재 세션이 흡수하지 못하게 record-only 로 격리한다. **실행 게이트·전역 레지스터·role metadata 는 여전히 0**. Option B(collector)나 Option C(Follow-up Register)는 필요성이 반복될 때 별도 decision PR 로만 검토한다.

## 다음 구현 후보 (순차 진행 — 하나를 끝낸 뒤 다음 착수)

> **최근 랜딩(완료분, 2026-06-15~19):** ① 검사 8 API-스키마 매칭 엔드포인트 단위 격상(구현·하드, PR #19) · ② Interaction Matrix v2 dual-read + 검사 13(warning-first, #48) 및 route-tree EXACT 정밀화(warning-first) · ③ Tier2 route-tree 어댑터 솔기(#49) · ④ Tier2 codegen 어댑터 첫 slice + real emitter slice + generated-file guard advisory 정합 slice + output strategy 정리(`codegen-core` + `openapi-client` + 후보 manifest golden + 실제 client/hook TS golden + focused `check-generated-files` target + codegen `outputs[]`, hard gate 없음) · ⑤ component-catalog generated artifact + `check-generated` 가드(#40/#42), phase2-1 배럴 reconcile **진단** 슬라이스(warning-first, stderr-only), phase2 첫 additive `Default Export Candidates` 섹션 · ⑥ Follow-up Quarantine / Role Expansion 설계 초안(#50, docs-only, 게이트 0) + Option A 템플릿/생성기 가드(게이트 0) · ⑦ MVP-B lint-pack PR-2/PR-3(MR #55)/PR-4/PR-5 smoke 배선 완료분. 완료 항목은 활성 후보에서 제외하고, 각 항목의 **잔여**만 아래 후보다.

> **승격 정책:** warning-first → hard gate/required check 승격의 evidence 임계·decision 상태(`deferred`/`eligible`/`rejected`/`promoted`)는 [warning-first-promotion-policy.md](warning-first-promotion-policy.md) 가 canonical 이다(#162). 개별 후보의 승격 논의는 그 임계·절차를 따르고, 상태 전이는 사람 승인 decision PR 전용.

> **evidence 보존·분류:** run/release evidence 의 분류(`active`/`historical`/`generated-local`)·canonical 위치·archive-first 보존 규칙은 [evidence-retention-policy.md](evidence-retention-policy.md) 가 canonical 이다(#165). 이 roadmap 의 evidence 링크가 `kit-dev/temp/runs/` 의 1차 인덱스이고, repo-level release/dogfood 인덱스는 [temp/runs/README.md](../temp/runs/README.md) 다.

> **순차 원칙:** 병렬 구현·병렬 정본 변경을 열지 않는다. 각 항목은 PR/run report/roadmap 정리까지 끝낸 뒤 다음 항목에 착수한다. 설계 보강이 필요해도 다음 항목의 구현을 앞당기지 않는다.

> **완료 처리(2026-06-16):** component-catalog phase2 첫 additive `## Default Export Candidates` 섹션은 완료. props/docgen, wrapper/default alias 확장, lifecycle status 등은 별도 future PR/OD 로 유지하며 readiness/validate/hard gate 승격 없음.

1. **lint-pack / adapt-lint-pack — PR-1 docs-only 완료, PR-2 lint-gen skeleton 완료, PR-3 adapt-lint-pack 완료, PR-4 lint-baseline 완료, PR-5 warning-first CI smoke 배선 완료** — 기존 로드맵의 `lint-gen/lint-baseline(MVP-B)` 생성물 lint 게이트와 **동일 개념**의 라벨(별도 신규 스킬/파일 아님 — `lint-gen.mjs`+`lint-baseline.mjs` 생성기 + 브라운필드 도입용 `adapt-lint-pack` 스킬, frontend-workflow-kit-implementation.md §11). 설계 refresh: [lint-pack-design-refresh.md](temp/proposals/lint-pack-design-refresh.md). PR-1 은 `docs/frontend-workflow/_meta/lint-policy.yaml` canonical path, [policy catalog](docs/workflows/lint-policy-catalog.md), [rollout/ratchet adoption](docs/workflows/lint-policy-rollout-ratchet.md), schema/template/manifest source 정렬을 완료했다. PR-2 는 `lint-gen.mjs` skeleton 과 deterministic `eslint.workflow.config.mjs` flat-config fragment emission, `--check`, package-script smoke, focused fixtures 를 추가했고, Codex 리뷰를 반영했다(`no-fetch-in-screens` 가 type-only axios import 를 무시 · `defaults.paths`/include·exclude 글롭의 `..` 부모-디렉토리 탈출 거부). PR-3 는 `skills/adapt-lint-pack` 을 추가해 brownfield 도입을 자동 마이그레이션이 아닌 scan → map → diff → rollout → propose 제안 workflow 로 고정하고, lint adaptation report · `lint-policy.yaml` draft · conflict report · measured counts · rollout plan 출력 계약을 문서화했다. PR-4 는 `lint-baseline.mjs` 와 ratchet fixtures 를 추가해 `current <= baseline` pass, `current > baseline` increase, `current < baseline` improvement 를 보고하고 기본은 warning-first(exit 0), `--enforce` 때만 증가를 exit 1 로 만든다. PR-5 는 `lint-gen --check` 와 `lint-baseline --json` 을 CI 에 `continue-on-error` 로 올려 smoke 신호만 시작했다. 단, `eslint-workflow-config` manifest status 는 repo-root generated guard 가 준비될 때까지 `planned` 유지이며, CI hard gate 는 아직 없다. **잔여:** observed telemetry/brownfield dogfood 이후 hard gate/required check/`--enforce` 승격 여부를 별도 Open Decision 으로 검토.
   - 2026-06-18 evidence 수집: [lint-gate-promotion-evidence-001.md](temp/runs/lint-gate-promotion-evidence-001.md)에서 PR-5 smoke/fixture 결과와 promotion 판단에 필요한 telemetry를 기록했다. decision pending; hard gate/required check/`--enforce` CI 승격 없음.
2. **Tier2 codegen/route 어댑터 — 첫 slice + 실제 client/hook emitter slice + guard advisory 정합 slice + output strategy + custom-adapter dogfood + route cross-check 완료, 승격 결정 resolved(OD-11: no CI/도입 후 연기) — 사실상 마감** — route-tree 어댑터 솔기(#49)에 이어 `scripts/lib/codegen-core.mjs`(결정성/정렬/렌더/출력 naming) + `scripts/adapters/codegens/openapi-client.mjs` + codegen 매니페스트 + `examples/codegen-adapter/openapi-client` golden fixture 를 추가했고, 후속 real emitter slice 로 deterministic `*.client.ts` 및 `{domain}/hooks/*.ts` 렌더/golden 비교를 고정했다. advisory 정합 slice 는 `check-generated-files` 의 focused target `codegen-openapi-client` 로 실제 fixture client/hook 6개 출력을 `codegen-core` `renderCodegenFiles`/`checkCodegenFiles` 로 재현·확인한다. 이번 output strategy 정리는 OD-5/OD-6/OD-7 을 사람 결정대로 닫아 새 `api_generated` role 없이 기존 `roles.api_client`/`roles.hook` 을 쓰고, endpoint/file 별 artifact 폭증 없이 하나의 `codegen-openapi-client` artifact 가 `outputs[]` 로 다중 산출물을 표현하며, hook 출력은 domain-scoped `src/features/{domain}/hooks/**` 로 유지한다. stale detection 은 generated-owned 파일( manifest-listed outputs + GENERATED marker/header )만 대상으로 삼아 hand-written hook 오탐을 막고, validate 검사 6 은 TS ASCII GENERATED header 와 기존 em-dash header 를 모두 인정한다. `validate/readiness/nav-graph` 의 codegen adapter 직접 소비·CI/hard gate/required check/`--enforce` 승격은 하지 않는다. 이번 custom-adapter dogfood 슬라이스는 `examples/codegen-adapter/minimal-custom`(my-codegen.mjs + 코어 생성 manifest/client/hook 골든 + README)을 추가해 `loadCodegenAdapter` 가 비-내장 `{module}`/경로 어댑터를 해소하고 codegen-core 가 그 발견을 결정적으로 렌더함을 `codegen-core.test.mjs` C21–C25(route-core S3/S5/S7/S4 미러)로 고정한다 — 내장 매니페스트 등록·focused guard target·artifact 엔트리 없이 단위 입력으로만(라우터 dogfood 동형). 이번 route cross-check 슬라이스는 OD-4/OD-8 을 사람 결정대로 닫고 **별도 warning-only 도구**(`scripts/route-cross-check.mjs` + `scripts/lib/route-cross-check.mjs` + test)를 추가해, ScreenSpec frontmatter `route` 집합 ↔ route-tree.txt `route: <token>` 집합(어댑터 rawPath 투영)을 EXACT 양방향 대조해 불일치를 경고로만 낸다(기본 stderr + `--json` stdout, **항상 exit 0**). validate/nav-graph/route-tree 에 결합하지 않고 어댑터도 직접 import 하지 않으며(산출물 2개만 읽음), route-tree.txt 부재/screen-spec 0건이면 조용히 skip 한다(검사 13 동형). OD-8 대로 nav-graph 생성기는 cross-check 를 소비하지 않으며, 첫 슬라이스는 route 차원만 — nav 차원(navigation-map drift)·codegen output↔docs 차원은 defer. **잔여:** 없음 — 승격 결정은 **OD-11 로 resolved(2026-06-21, decision_id: OD-11)**: no CI(warning-first 유지), 승격(warning-first CI smoke/hard/required/`--enforce`)은 실제 도입(adoption) telemetry 전까지 **연기**, CI 는 GitHub Actions 아닌 **GitLab(`.gitlab-ci.yml`) 기준 도입 작업**으로 재분류. item 2 사실상 **마감**(서브슬라이스 완료 + 승격 의도적 연기); 재오픈 트리거 = 실제 도입 후 warning-first telemetry 발생. 결정 기록: [tier2-gate-promotion-decision-prep-001.md](temp/runs/tier2-gate-promotion-decision-prep-001.md). 설계: `temp/proposals/tier2-router-codegen-adapter.md` §6/§11/§13/§17. 기록: [tier2-route-tree-adapter-seam-001.md](temp/runs/tier2-route-tree-adapter-seam-001.md), [tier2-codegen-adapter-seam-001.md](temp/runs/tier2-codegen-adapter-seam-001.md), [tier2-codegen-emitter-001.md](temp/runs/tier2-codegen-emitter-001.md), [tier2-codegen-generated-file-guard-001.md](temp/runs/tier2-codegen-generated-file-guard-001.md), [tier2-codegen-output-strategy-001.md](temp/runs/tier2-codegen-output-strategy-001.md), [tier2-codegen-custom-adapter-dogfood-001.md](temp/runs/tier2-codegen-custom-adapter-dogfood-001.md), [tier2-route-cross-check-001.md](temp/runs/tier2-route-cross-check-001.md).
   - 2026-06-21 evidence 수집: [tier2-gate-promotion-evidence-001.md](temp/runs/tier2-gate-promotion-evidence-001.md)에서 Tier2 codegen/route warning-first 표면(codegen focused guard · route cross-check · v1 generated guard)의 determinism/drift/false-positive/test/no-coupling telemetry를 기록했다. decision pending; CI/hard gate/required check/`--enforce` 승격 없음.
3. **Interaction Matrix telemetry / 승격 decision (later, 아직 하드 게이트 아님)** — 정밀화(route-tree.txt `route: <token>` EXACT 교차검증 + `Result Type` enum 동결)는 warning-first 로 랜딩됨(위 Tier 3 절). 남은 것은 telemetry 후 검사 13 의 하드 게이트 승격 여부를 별도 decision PR 에서 검토하는 것뿐이며, 현재 readiness/정책 게이트는 변경하지 않는다.

> 이 순차 정렬로 직전 후보(Work Packet · reconcile-input 킷 vendor · test-fixtures 하드 게이팅 승격)는 *우선순위 슬롯*에서 내려가지만 문서 내 다른 곳에 그대로 남는다 — Work Packet=Future Candidate(아래) · reconcile-input vendor=**완료**(Tier 2 절 참조) · test-fixtures 하드 게이팅=Phase 0 "하드 gating 후속".

*이번 세션 완료: reconcile-input 스킬 작성(write-a-skill 방법론 + 코덱스 medium 1건 반영) — 리포-로컬 `.claude/skills/`.*
*MVP-B Phase 0 통합: test-fixtures 하니스 + forbidden_paths backstop(warning-first) + 입력/register 검증(검사 11·12).*

## 지금 하지 말 것

- 새 산출물 축 추가 — idea surface 확장 금지 (리뷰도 새 축 아님, Work Packet 후보로 흡수)
- 구현 후보 중 하나를 명시적으로 고르지 않은 채 MVP-A 확장
- 다음 구현 후보를 병렬 구현하거나, 앞 항목 완료 전에 뒤 항목의 정본 파일(`README`/roadmap/package/manifest/policy/templates/scripts)을 바꾸기
- LLM 이 게이트를 **내리게** 만드는 자동화 (resolve/confirm/conflict-close 는 사람-전용 불변식 유지)
- Unknown/Conflict/Work Packet/Review/Discovered Work 를 readiness 게이트로 만들기 (게이트는 Open Decision + 정책 fact 뿐)
