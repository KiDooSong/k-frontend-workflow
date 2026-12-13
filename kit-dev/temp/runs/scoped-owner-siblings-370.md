# 단일 owner의 형제 unit 수와 Register 대조 비용 (#370)

> **HISTORICAL · 2026-12-13** 공개 합성 fixture의 검증 기록이다.
> 구현 상태는 [roadmap-current.md](../../roadmap-current.md),
> 판정 계약은 [scoped-work.md](../../../frontend-workflow-kit/docs/reference/scoped-work.md)를 참고한다.
> #331의 OOM이나 #321의 판정 미완료를 재현하거나 해결했다는 근거는 아니다.

## 관찰과 수정 범위

하나의 behavior unit만 요청해도 binding 근거에는 owner가 선언한 모든 unit이 필요하다.
이 검사를 줄이지 않고, source resolver가 매번 수행하는 두 표의 대조를 살펴봤다.
기존 경로는 매번 Reconciliation Items와 Summary의 원문 행과 파서 행을 각각
`canonicalJson`으로 직렬화했다. 행마다 같은 10개 또는 8개 필드의 키를 UTF-8로
변환해 정렬하는 비용이 들었다. 두 번의 독립 resolver 호출에서 두 표 전체를
직렬화하는 횟수는 회귀 테스트 기준 **8회 → 0회**다. 선택한 효과나 다른 근거의
직렬화는 이 수치에 포함하지 않는다.

- 두 표현 모두 일반 배열과 고정된 문자열 필드로 구성된 경우, 같은 위치에 있는
  모든 행과 필드를 직접 비교한다. 키 삽입 순서는 관계없고, 행 순서와 중복은 중요하다.
- 비표준 순회, Proxy, 접근자, 다른 필드 구성, 불일치 등은 기존 비교를 그대로 거친다.
  예를 들어 `Array.map`을 일시적으로 교체했다가 복원하면서 반환한 Proxy의
  `map` 동작도 유지한다. 단순한 구조 비교만으로는 이 반례를 놓친다.
- 파일 읽기와 검증, 미선택 행과 근거, 권한, 최종 감사는 생략하지 않는다. 표나
  판정 결과를 캐시하지 않으며, V8 힙 한도를 바꾸지 않는다.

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
| 2 distinct | 4 × 2 | 217.3 → 189.9 | 2182.1 → 2113.2 | 1113.6 → 1049.3 | 2189.1 → 2177.0 |
| 6 distinct | 12 × 2 | 622.3 → 542.5 | 3111.2 → 2909.6 | 2023.6 → 1858.1 | 3127.4 → 2933.7 |
| 6 shared | 12 × 2 | 612.0 → 537.1 | 3013.3 → 2842.3 | 1944.9 → 1776.0 | 3026.3 → 2902.3 |

6개 조건에서 sources 합계는 12.2–12.8%, 일반 ready는 5.7–6.5% 줄었다.
근거를 공유해도 각 unit을 검사하므로 pass 수가 줄지는 않았다. 측정된 개선은
표를 대조하는 비용에 한정된다. 표본에 따라 오히려 느린 경우도 있었다.
예컨대 2개 조건의 세 번째 postwork는 2171.2 → 2317.8ms였다.

| 선언과 근거 | 일반 ready 최대 RSS (MiB) | 진단 ready 최대 RSS (MiB) | 진단 ready 표본 힙 최대 (MiB) |
| --- | ---: | ---: | ---: |
| 2 distinct | 272.3 → 273.3 | 274.7 → 274.0 | 120.8 → 127.1 |
| 6 distinct | 316.3 → 313.7 | 315.1 → 312.9 | 142.7 → 144.4 |
| 6 shared | 315.0 → 313.2 | 313.5 → 315.3 | 150.3 → 149.4 |

메모리 감소는 일관되지 않았다. 6 shared에서 일반 ready의 개별 최대 RSS는
기준 321.0 MiB, 수정본 358.1 MiB였다. 이 결과로 메모리 부족의 해결 여부를 판단할 수 없다.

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
