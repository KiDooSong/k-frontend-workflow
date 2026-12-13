# 단일 owner의 형제 unit 수와 Register 대조 비용 (#370)

> **HISTORICAL · 2026-12-13** 공개 합성 fixture의 검증 기록이다.
> 구현 상태는 [roadmap-current.md](../../roadmap-current.md),
> 판정 계약은 [scoped-work.md](../../../frontend-workflow-kit/docs/reference/scoped-work.md)를 참고한다.
> #331의 OOM이나 #321의 판정 미완료를 재현하거나 해결했다는 근거는 아니다.

## 관찰과 수정 범위

하나의 behavior unit만 요청해도 binding 근거에는 owner가 선언한 모든 unit이 필요하다.
이 검사를 줄이지 않고, source resolver가 매번 수행하는 두 표의 대조를 살펴봤다.
Reconciliation Items와 Summary의 원문 행과 파서 행은 `canonicalJson`으로 각각
직렬화한다. 이때 모든 행에서 같은 10개 또는 8개 필드의 이름을 반복해서 UTF-8로
변환하고 바이트 순서로 정렬하는 비용이 들었다.

- 변경 대상은 `canonicalJson`의 객체 키 비교뿐이다. 양쪽 키가 모두 64 UTF-16
  코드 단위 이하라면 ASCII 접두부에서 순서가 결정되는 즉시 비교를 끝낸다.
  ASCII는 코드 단위와 UTF-8 바이트가 일치한다. 긴 키, 비교 도중 만나는
  비ASCII 문자, 문자열이 아닌 값은 두 키 전체를 기존 `byteCompare`로 비교한다.
  단독 서로게이트를 U+FFFD로 바꾸는 기존 동률 처리도 유지한다.
- 회귀 테스트에서 세 행의 원본·순서 변경·값 변경을 각각 직렬화했을 때, 같은
  필드명을 `Buffer.from`으로 변환한 횟수는 기준본 372회, 수정본 0회였다.
  전체 ASCII 문자와 한글, BMP·보조 평면, 단독 서로게이트와 대체 문자, 정수형 키,
  길이 경계의 UTF-8 기준 정렬·JSON·digest를 비교했다.
- 스키마를 가정해서 행을 건너뛰지 않는다. 객체의 키 열거·필터·정렬·재구성,
  배열 순회, 원문과 파서의 전체 직렬화·대조를 유지한다. 파일·경로 등 다른
  `byteCompare` 호출, 검증·권한·최종 감사, 캐시와 V8 힙 한도는 바꾸지 않는다.

## 측정 방법

Node 24.11.0, darwin/arm64. 기준은 `3059b17897559c29fcd5f989f0f87cb96768954d`다.
각 조건에서 같은 Git 트리로 세 쌍을 실행했다. 둘째 쌍만 실행 순서를 뒤집었으며
아래 표는 각 버전의 중앙값이다. `--units`를 지정하지 않으면 기존 #331 fixture를 쓴다.

- 300개 입력(본문을 포함한 입력 파일 합계 309,430 bytes), 별도 문서 8개,
  입력·문서당 bullet 3개, 공개 합성 GET 후보 한 개, 기존 파일 두 개(M)를 고정했다.
  2개 조건과 6개 조건에서 준비한 입력·효과 6개, Register, 규칙 본문은 같다.
- 첫 두 unit은 항상 승인된 입력의 `known`과 보류된 입력의 `later`다.
  `distinct`는 추가 4개가 서로 다른 계약 절과 승인된 입력을, `shared`는
  모두 `known`과 같은 절 및 입력을 선택한다. 각 요청은 여전히 단일 unit이다.
- 일반 ready/denied/postwork는 각각 새 프로세스에서 CLI 시작부터 정리까지 측정한다.
  별도 `--progress` ready에서 owner 투영마다 완료된 `sources` 구간 시간을 더한다.
  카운터는 각 투영에서 새로 시작하므로 마지막 누계만 읽지 않는다.
- RSS는 Node 프로세스의 `maxRSS`이고 Git 자식 프로세스는 제외한다. 힙은
  진단 실행의 시작·진행 메시지·종료 시점 표본 중 최댓값이며 순간 최대치가 아니다.
  시간과 메모리에는 GC 및 실행 환경에 따른 편차가 있다.

## 결과

시간 단위는 ms이고, 각 칸은 기준 → 수정본이다. 진단 ready 한 번에 owner를
두 번 투영했다. 각 투영에서 관찰한 pass 횟수는 두 버전에서 같았다.

| 선언과 근거 | source pass | sources 합계 | 일반 ready | denied | postwork |
| --- | --- | ---: | ---: | ---: | ---: |
| 2 distinct | 4 × 2 | 217.0 → 197.6 | 2212.1 → 2167.5 | 1124.2 → 1090.1 | 2236.1 → 2174.3 |
| 6 distinct | 12 × 2 | 626.4 → 574.0 | 3150.0 → 3032.3 | 2059.6 → 1919.2 | 3190.4 → 3055.9 |
| 6 shared | 12 × 2 | 637.9 → 574.0 | 3135.0 → 3005.7 | 2010.8 → 1904.1 | 3122.6 → 2994.5 |

6개 조건에서 sources 합계는 8.4–10.0%, 일반 ready는 3.7–4.1% 줄었다.
근거를 공유해도 각 unit을 검사하므로 pass 수가 줄지 않았다. 변경된 키 비교는
다른 `canonicalJson` 호출에도 적용되므로 전체 시간 차이를 Register만의 효과로
해석할 수는 없다.

| 선언과 근거 | 일반 ready 최대 RSS (MiB) | 진단 ready 최대 RSS (MiB) | 진단 ready 표본 힙 최대 (MiB) |
| --- | ---: | ---: | ---: |
| 2 distinct | 274.6 → 273.0 | 272.7 → 274.0 | 129.1 → 123.5 |
| 6 distinct | 315.9 → 360.7 | 329.4 → 315.2 | 160.4 → 148.0 |
| 6 shared | 311.8 → 314.0 | 359.7 → 316.8 | 186.5 → 149.0 |

6 distinct의 일반 ready에서 프로세스별 최대 RSS 중앙값이 14.2% 증가했다.
이를 확인하기 위해 같은 트리에서 진단 실행 없이 여섯 쌍을 추가로 비교했다.
아래 표는 일반 실행에 한정한다. 각 값은 프로세스별 최대 RSS의 중앙값 또는
전체 최댓값이다(MiB). 진단 실행의 힙 표본으로 일반 실행의 RSS를 대체하지 않았다.

| 6 distinct | 최초 3쌍 중앙값 | 최초 3쌍 최댓값 | 추가 6쌍 중앙값 | 추가 6쌍 최댓값 | 합계 9쌍 중앙값 | 합계 9쌍 최댓값 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ready | 315.9 → 360.7 | 325.2 → 361.2 | 317.3 → 314.2 | 361.0 → 358.6 | 316.7 → 314.4 | 361.0 → 361.2 |
| denied | 357.1 → 314.5 | 358.2 → 359.1 | 314.1 → 310.6 | 348.6 → 357.0 | 315.7 → 312.8 | 358.2 → 359.1 |
| postwork | 339.0 → 318.8 | 346.7 → 361.4 | 318.7 → 316.0 | 332.5 → 318.5 | 322.8 → 317.7 | 346.7 → 361.4 |

추가 6쌍에서는 ready의 최초 중앙값 증가가 재현되지 않았다. 9쌍 전체에서는
일반 실행 세 경우 모두 중앙값이 소폭 낮았지만, 개별 최댓값은 오히려 높았고
postwork에서는 그 차이가 4.2%였다. 메모리 절감이나 OOM 해소를 입증하지 않는다.

각 쌍에서 종료 상태와 전체 stdout JSON 및 packet/status/report 바이트가 동일했다.
여기에는 근거와 경로 허용·거부 사유, digest, checkpoint, postwork backstop도 포함된다.
ready는 `HALT_READY_FOR_WORK`, denied는 `HALT_AMBIGUITY`, postwork는
`DONE_PENDING_REVIEW`였다. 원본 트리와 작업 전후 상태, 임시 스냅샷 정리도 검사했다.

## 재현

두 checkout의 `frontend-workflow-kit`에서 각각 `npm ci`를 실행한 뒤,
수정본 루트에서 아래 명령을 실행한다. `BASE_KIT`은 기준 checkout의
`frontend-workflow-kit` 절대 경로다. 2회차는 결과 파일의 before/after가 반대다.

```sh
set -eu
candidate="$PWD/frontend-workflow-kit"
out=$(mktemp -d)
for cell in 6-shared 6-distinct 2-distinct; do
  for n in 1 2 3; do
    first="$BASE_KIT"; second="$candidate"
    if [ "$n" = 2 ]; then first="$candidate"; second="$BASE_KIT"; fi
    if [ "$n" = 1 ]; then
      set -- --units "${cell%-*}" --overlap "${cell#*-}" \
        --inputs 300 --documents 8 --bullets 3 --input-bytes 1024
    else
      set -- --fixture "$out/$cell-1/fixture.json"
    fi
    node kit-dev/benchmarks/scoped-owner-memory.mjs "$first" "$second" \
      --out "$out/$cell-$n" --diagnostics "$@"
  done
done
```

각 디렉터리의 `results.json`에서 `verified`, `cases`, `diagnostics[].projections`를
확인한다. 각 projection의 `source_ms`를 모두 더하면 그 진단 실행의 source 시간이다.

6 distinct의 일반 ready에서 최대 RSS가 늘어난 것을 확인한 뒤, 위와 동일한 Git
트리에서 진단 실행을 제외한 여섯 쌍을 별도로 측정했다. 후보를 먼저 실행한 뒤
한 쌍마다 순서를 바꿨다. 시점별 측정값을 비교할 때 아래 홀수 쌍의 before/after는
반대로 읽어야 한다.

```sh
for n in 1 2 3 4 5 6; do
  first="$candidate"; second="$BASE_KIT"
  if [ $((n%2)) = 0 ]; then first="$BASE_KIT"; second="$candidate"; fi
  node kit-dev/benchmarks/scoped-owner-memory.mjs "$first" "$second" \
    --fixture "$out/6-distinct-1/fixture.json" --out "$out/rss-$n"
done
```
