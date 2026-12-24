# #62 • Which limit did the autoscaler hit?

## Reproducible development test

Use the isolated [K3s settlement fixture](kube-settle.md) only. One node, 4 vCPU, 8 GiB, volatile disk overlay, Oracle Free, 768 MiB USERS and UNDO, 256 MiB redo groups, one active synthetic campaign per placement, 10 billion micro-PLN daily and total per campaign. No production traffic. Copy tests/load/d15 including settle-cycle.js to the disposable guest. Run bash test-capacity.sh and the Python tests first. The short ramp reuses connections within each step. Each k6 launch starts new clients.

- Keep Oracle running. Remove HPAs, scale both deployments to one, restart Ads and Stream, then wait for readiness and termination of old pods. For HPA apply the benchmark copy with maximum 4, minimum 1 and CPU target 40% of 100m for each service. Record ready and desired replicas, pod memory, system wait deltas and times around each step. Use a single local k6 process.
- Export PP_DISPOSABLE=pp-hpa and PP_MIX=three. Run `./kube-settle.sh fresh-directory step 96 64` immediately for the cold application case. For a separate warm run restart as above and use fresh directories with rates 24, 48, 96, 160, 192, 208, 224, 240, 256, 288, 320, 384, 448, 500. The first two 10 s steps warm the services. Do not use the single-campaign warm command for the three-campaign test. Every step has the same fail-fast thresholds. A short cold step may end before a scaling decision.
- Check every signed request, fill, first acknowledgement and duplicate receipt, total postings, per-placement spend counts and report reconciliation. Mixed snapshots append pre, mid and post counts in that order. Failed steps may post more than the number of completed k6 iterations. Wait for 60 s hold expiry and the background sweep before new trials. Keep failed observations. Never recover them by adding counts to completed iterations.
- Run settlement-plan.sql after traffic using the existing disposable diagnostic session. It checks the most recent matching cursor. Use a dedicated test database. Never grant catalog access to application users.

## Paired generator check

Use one ready Ads and one Stream pod. Both clients use the same local-only port forwards on 127.0.0.1 ports 4321 and 4322, pinned to the guest services. No parallel traffic. Both run one client, 40 pre-roll cycles at nominal 250 ms intervals with a fresh session per cycle, four POSTs per cycle. The final confirmation is an intentional replay. Use synthetic fixtures only. Set PP_PROOF=1, PP_DISPOSABLE=pp-hpa, PP_WINDOW=10s, PP_RAMP=1 and PP_MIX=single. With an absolute D pointing to tests/load/d15, run in a fresh private directory.

1. Save a reconciled single-mode settlement-snapshot.mjs from the Ads pod as start.compare.
2. Run `k6 run --no-usage-report -q --out json=points.json --summary-export=compare.json "$D/settle-loopback.js"`. Save mid.compare in the same way.
3. Run `jmeter -n -t "$D/settle.jmx" -l compare.jtl -j compare.jlog`. Save end.compare.
4. Run `python3 -B "$D/check_pair.py"`. Require 40 successful cycles, 40 debits and 800,000 micro-PLN per tool. No new releases. Compare nearest-rank decision percentiles. JMeter measures the Java client call, k6 uses HTTP duration. The 10 s pacing check allows 5% scheduling variation and prints the actual elapsed time and HTTP/s. This low-rate probe does not establish parity at saturation.

## Diagnosis and changes

At baseline all three campaign heads were in file 24, block 75. After the failure at 240/s the holder reported by ORA-40097 blocked other decisions at lockedTime. Oracle-wide TX waits grew by 23.811 session-seconds in the HPA abort and 6.859 in the separate fixed abort. These are aggregate waits across sessions, not request durations. Four Ads pods each have six pool slots, sharing a single database. The binder locks a campaign head before reranking and reserving. More processes cannot make those critical sections concurrent for the same campaign. Keep both the lock and the recheck.

A separate failed experiment with HPA capped at two pods and 250m target CPU showed a blocker waiting on buffers during the second eligibility query for over 900 ms. Cursor 86mhcjkq442av read AD_HOLD with a full scan, in addition to the session contact index. The new query drives from the bounded list of active campaigns and uses the existing AD_HOLD_BALANCE range index. Cursor gbvb8jcm6msm1 showed both range scans. Check the actual cursor within two minutes of traffic. Oracle may disregard hints. Removing the full scan did not by itself eliminate stalls.

Separating campaign rows on disk did not remove the throughput limit. A diagnostic PP_K6_POOL=2 image also failed at 160/s. Both changes were reverted. The shipped code keeps six pool slots. A separate wait involved a file header. To test segment allocation independent of file size, we reserved 16 MiB per growing heap and normal index (ten segments, 160 MiB requested). This is an observed improvement on one node with a changing dataset. It does not isolate a unique root cause.

For the preallocated profile only, use a fresh, disposable PP_DEMO database in the guest with at least 272 MiB free in USERS (15 × 16 MiB plus 32 MiB spare). Seed three campaigns and run a low-rate mixed step (4/s) to materialize the segments. Stop traffic and reconcile before running `PP_DISPOSABLE=pp-hpa bash prepare-settlement.sh` once. The helper uses the existing local database administrator inside pp-demo. DDL commits per segment. If interrupted or partially applied, discard the guest and recreate it. Never apply this to a persistent database. Use the same allocation for every profile. Reverting the application needs no schema migration.

## Short-run evidence on the first guest

Initial code 68319bc, then an Ads image with the range-scan change. Every series used the same three seeded campaigns on this guest. Each step had 64 preallocated clients except the separate generator check. Positions were verified via Oracle counts. Per-step distribution assertions were added after the initial HPA baseline. All failures remained failures. Memory from Metrics Server is sampled, not a peak.

| Profile | Last pass/s | Decision p95 / p99 there, ms | First failure/s | Missed starts | Failed checks |
|---|---:|---|---:|---:|---:|
| Original, fixed one | 224 | 18.59 / 36.19 | 240 | 228 | 3 |
| Original, HPA 1–4 | 224 | 14.83 / 22.47 | 240 | 192 | 22 |
| Index, fixed one | 160 | 11.26 / 20.26 | 192 | 2 | 0 |
| Index, HPA 1–4 | 192 | 16.48 / 25.93 | 208 | 124 | 22 |
| Index and allocated space, fixed one | 320 | 11.08 / 19.09 | 352 | 9 | 0 |
| Index and allocated space, HPA 1–4 | 208 | 6.83 / 9.49 | 224 | 9 | 0 |

Original 96/s after service restart, p95/p99 in ms, fixed 7.78/88.67 and HPA 6.29/34.24. Both stayed at one replica in that 10 s window. After 24 and 48/s warmup the 96/s values were 7.36/8.94 and 10.08/17.37 respectively. HPA had four Ads pods by the end. At 224/s after allocation, Ads was 4/4 and Stream 2/4. Over that failed step Oracle accumulated 23.74 session-seconds of TX waits. This is correlated with the scale-out and does not prove that the scale-out caused the pause. Repeating 352/s on fixed one with a private 96-VU override still missed 354 starts. Extra clients could not restore throughput.

Oracle after all first-guest trials, aborted requests, sweep and probe reconciled 76,145 debits and 204 zero-cost releases. All totals were 1,522,900,000 micro-PLN. Direct 100-request probe SQL call counts for select / confirm / replay were 6 / 3 / 2 with respective median SQL durations of 4.40 / 1.55 / 0.74 ms. Max pool acquisition in a 16-request replay burst was 0.07 ms. Responses were 121 / 160 / 159 bytes, all no-store. Replays with identity and gzip requested showed 159 bytes each, medians 1.98 / 1.92 ms without content encoding.

Before the index change, the paired 4/s comparison passed 40/40 cycles each, no errors or extra charges. k6 measured 9.999 s, 16.00 HTTP/s and decision p95/p99 12.19/12.57 ms. JMeter measured 10.238 s, 15.63 HTTP/s and 13.56/15.41 ms. Each added exactly 800,000 micro-PLN. The small timing difference includes JMeter's first sampler startup.

## Repeat on a clean second guest

Same VM size, new overlay, same dataset definition and preallocation helper. Use the unchanged infra/d15/hpa (1–2) for this comparison instead of the earlier 1–4 benchmark. After 320/s continue at 352, 384, 416, 448, 480 and 500 only while green.

| Services | Cold 96/s p95 / p99 | Warm 96/s p95 / p99 | Warm 240/s p95 / p99 | Last pass | First failure |
|---|---|---|---|---|---|
| One each | 6.96 / 53.18 | 5.69 / 6.68 | 7.24 / 21.08 | 320/s | 352/s |
| HPA 1–2 | 6.82 / 28.87 | 6.75 / 8.68 | 7.34 / 10.85 | 240/s | 256/s |

Times in milliseconds. Both cold runs ended on one replica. With HPA, two pods per service were ready at 240/s. All 2,400 cycles passed. At 256/s ten Oracle row-lock errors named the same blocking transaction. Oracle-wide TX waits grew 11.364 session-seconds. k6 dropped 202 starts. At fixed 320/s all 3,201 cycles passed (p95 15.23, p99 26.36 ms). At 352/s there were 143 missed starts even though all received HTTP checks passed. Do not equate any of these rates with viewers. The twice observed fixed 320/s step and the 240/s HPA step are short-run observations only. The guests had different histories and the runs were sequential.

R remains open. Missing proof includes sustained 500 decisions/s, 1,000 tracking events/s, cold and warm CDN versus origin, 1,000 viewers for one hour, 1,500 viewers for five minutes and 500 viewers for 72 hours with bounded backlog. No thresholds were changed. No cloud resources or payments. Use the local proof only for Development.

Final paired check on the second guest gave k6 9.999 s, 16.00 HTTP/s and decision p95/p99 7.84/8.19 ms. JMeter gave 10.160 s, 15.75 HTTP/s and 9.64/12.98 ms. Both passed 40 cycles, 160 requests and 40 duplicate acknowledgements with no errors and 800,000 micro-PLN each. After the final 100-request probe, 36,618 holds reconciled as 36,575 debits and 43 releases. Ledger, balance, daily total and report matched at 731,500,000 micro-PLN. No real money moved.

## Third guest, blocker sample for #62

Repeated the three-campaign HPA 1–2 ramp from 24/s on a fresh isolated guest. At 240/s all 2,400 cycles passed (decision p95/p99 8.72/11.66 ms). At 256/s all 2,561 passed (9.07/12.59 ms). Both services had two ready pods. At 288/s the test aborted after about four seconds with ten failed HTTP requests, 235 missed starts and p95/p99 868.09/935.86 ms. TX waits increased by 12.794 session-seconds.

During the abort, samples of V$SESSION every 80 ms joined waiting TX sessions to their blocking SID. SID 226 was itself waiting on buffer busy waits for file 24 block 76 for up to 982 ms. DBA_EXTENTS mapped it to HOUSE_CAMPAIGN. V$SQL identified the eligible campaign query (gbvb8jcm6msm1). This shows how one delayed holder stalled other reservations. It does not identify the process pinning the buffer or establish a universal HPA penalty. The previous 256/s failure remains relevant. Preserve serialization and revalidation of budget and status. Next experiment should capture the buffer owner and compare fixed two pods against HPA at equal total pool size.

After draining and 100 additional requests, 15,451 holds reconciled to 15,449 postings and two releases. Ledger, balance, daily sum and report matched at 308,980,000 micro-PLN. The executed plan used the balance index with zero full hold scans. The probe counted six DB calls per decision, three per first confirmation and two per replay. Connection acquisition peaked at 0.1 ms over the last 16 samples only. Responses were 121, 159 and 158 bytes respectively with no-store. Requesting gzip left the replay at 158 bytes. No production acceptance or higher sustained rate follows from this repeat.

## Matched pool and buffer investigation (#62)

On a disposable guest the old query failed the new plan check (two HOUSE_CAMPAIGN accesses). A cold 48/s attempt failed latency during overlapping diagnostic sampling and is excluded from paired results. With two fixed replicas the old ramp missed 22 starts at 240/s. With HPA and two ready replicas it failed at 192/s with ten HTTP failures and 130 missed starts. These attempts had different warm-up histories.

During the latter failure 11 distinct TX waiters named PP Ads Node session 54 (serial 28597). It held the campaign row while reranking (gbvb8jcm6msm1), waiting up to 950 ms observed on file 24 block 76, shared by all three heads. Oracle reported NO HOLDER for that buffer wait. No separate buffer owner was confirmed. This is evidence for a TX blocker only. To sample again, start tests/load/d15/settlement-waits.sql just before a step in a separate disposable diagnostic session. Match file and block to DBA_EXTENTS in the correct PDB. The 15 s helper uses 50 ms sampling and skips waits under 20 ms. It may miss short waits. Do not grant the service additional privileges.

HOUSE_HEAD_VERSION covers the ID and version read by eligible. The executed cursor 1tdvrh9ja1bqu used the new index twice with zero head table accesses, one AD_HOLD_BALANCE range scan and no full hold scans. The separate FOR UPDATE and post-lock ranking stay intact. Version changes incur index maintenance. For rollback revert the app first and drop only the added index in a maintenance window after verifying no consumer depends on it.

### Post-change paired run

One K3s guest, three campaigns, 64 VUs, same Ads pods, HPA first then fixed. With HPA 1–2 set the downscale stabilization window to 240 s and pre-scale both services to two. For fixed remove both autoscalers and keep both deployments at two. Run 24 and 96/s warm-up steps before each ramp. Check two ready replicas before and after each step. Verify the following counts on both sides of each ramp. Exclude one-off probe sessions.

```sql
select username, machine, count(*) from v$session
where username in ('PP_DEMO','PP_STREAM') group by username,machine;
```

PP_DEMO had 6 sessions per pod in both arms. Stream allows up to 4 per pod on demand. The combined pool ceiling was 20. This isolates the steady replica count, not the scale-up interval. Each step lasts at most ten seconds of offered load. Values show decision p95 / p99 in ms.

| Cycles/s | HPA | Fixed |
|---|---|---|
| 192 | 11.26 / 44.19 | 8.05 / 11.23 |
| 240 | 11.27 / 16.81 | 12.48 / 18.68 |
| 256 | 14.13 / 25.60 | 28.98 / 66.71 |
| 288 | 19.83 / 37.49 | 15.85 / 22.02 |
| 320 | 81.44 / 110.76 (8 missed, failed) | 86.31 / 100.65 |
| 352 | stopped | 97.36 / 109.23 (45 missed, failed) |

No HTTP failures in either post-change ramp. No sampled long buffer wait on the head, although global buffer waits still increased. At 320/s TX waits rose by 13.481 session-seconds in the aborted HPA step and 35.631 in the full fixed step. Different durations preclude comparing those totals directly. A single sequential pair cannot attribute the difference to HPA. After all attempts and the probe, 33,415 holds matched 33,347 debits and 68 releases. All totals agreed at 666,940,000 micro-PLN. The sustained acceptance criteria remain open.

## Short arrival-rate regression at 320 and 352 cycles/s (#62)

The original failed steps both logged insufficient VUs at the cap of 64. One VU performs four sequential HTTP calls including the duplicate. For 64 clients, 320/s and 352/s allow 200 and 181.82 ms of mean cycle time respectively at full utilization. Bursts can occupy every client even with a lower mean. The observed completed-cycle p95 values were 194.38 and 247.63 ms. Never infer saturation from p95 alone. Missed starts never reached Ads.

### Controls and limitations

- On the 4-vCPU guest the fixed repeat at 320/s missed 23 starts with 8.701 aggregate TX wait seconds and no Oracle cgroup throttle periods. A separate HPA experiment with 96 VUs and a shorter warm-up missed 71 starts at 320/s. Adding clients did not reliably resolve queueing. To reproduce only that diagnostic use PP_HEADROOM=1 on the disposable three-placement 64-VU ramp. It preallocates 96 clients. Leave it unset for comparisons.
- With 8 vCPUs and the default 2-CPU Oracle quota, HPA passed 320/s but missed 82 starts at 352/s. Oracle CPU throttling rose from 1 of 122 periods to 16 of 118, TX waits from 0.044 to 6.515 session-seconds. CPU counters bracket the load and snapshots. A temporary 10 ms quota period failed warm-up at 240/s during high guest steal time. Restored 100 ms. Restricting QEMU to a shared host cache domain still missed 73 at 352/s. Restored host process affinity.
- Constraining the database container to two guest CPUs keeps its parallelism within its quota. This reduces the risk of using a period's allowance early and stalling a lock holder. All twelve measured steps below had zero additional throttled periods. CPU contention and transaction queues remain possible. The control failures had multiple causes and different machine histories.

### Reproduce on a disposable guest

Use the matched-pool fixture above, changing QEMU to 8 vCPUs and keeping 8 GiB. Keep Oracle Free at 200000/100000 microseconds, the standard application images with HOUSE_HEAD_VERSION, both services at two ready pods, Ads 12 sessions and Stream up to 8. Copy scripts/kube-oracle-cpu.sh into a private directory on the guest. As lab on pp-hpa, export PP_DISPOSABLE=pp-hpa, run `bash kube-oracle-cpu.sh apply` then `bash kube-oracle-cpu.sh check`. Only the disposable Oracle container is restricted to vCPUs 6–7. Other workloads may share them. No host reservation. Recheck after each series. A pod replacement invalidates the run. For rollback use `bash kube-oracle-cpu.sh revert` from the same directory. It restores the effective 0–7 set explicitly. Destroy the guest to clear the override entirely.

Run HPA, fixed, fixed, HPA, then revert and reapply before fixed and HPA. Set PP_MIX=three, unset PP_HEADROOM. Use `./kube-settle.sh fresh-directory step RATE 64` with a separate directory for each rate. Warm each series at 96 then 240, measure at 320 then 352. Stop on failure. Each step offers 10 s of traffic. Compare cgroup cpu.stat nr_throttled deltas, V$SYSTEM_EVENT TX waits, pod readiness, Oracle sessions and ledger deltas. HPA stays at two ready replicas during measurement. This excludes the scale-up interval.

| Order | Mode | 320/s decision p95 / p99 ms | 352/s decision p95 / p99 ms |
|---|---|---|---|
| 1 | HPA | 10.63 / 14.18 | 22.00 / 41.48 |
| 2 | Fixed | 10.43 / 16.03 | 13.39 / 24.59 |
| 3 | Fixed | 10.78 / 15.77 | 15.58 / 23.73 |
| 4 | HPA | 12.14 / 18.65 | 15.74 / 25.10 |
| 5 | Fixed | 17.46 / 27.85 | 17.10 / 25.87 |
| 6 | HPA | 10.49 / 16.55 | 16.16 / 27.41 |

All 40,328 measured cycles passed, including one replay each, with zero skipped starts or HTTP errors. The eight-vCPU guest including controls, warm-ups and probes reconciled 80,183 holds, 80,131 debits, 52 releases and 1,602,620,000 micro-PLN across ledger, daily, balance and report. The separate four-vCPU guest reconciled 5,555 holds, 5,491 debits and 64 releases. No production capacity or sustainable viewer count follows from this short local test.

## Active event workers on Oracle Free (#62)

Repeat the 8-vCPU, 8 GiB procedure above with the worker running in both Ads
pods. Use the same database throughout. Verify two Ads pools of six before
and after each series, plus the same Stream ceiling of four per pod. Keep
the CPU quota, two ready pods per service, three placements and 64 VUs.
Use 10-second steps, 96 and 240 for warm-up. Stop on the first failure.
With HPA the two pods are already at the configured maximum. This compares
steady operation with the controller enabled and disabled. It cannot
establish scale-out latency. One cycle includes a replay and four HTTP calls.

The previous 320/352 results above predate the transactional consumer.
At f9bc206, 352 with HPA missed 17 starts and left 6,033 pending events at
inspection. Fixed missed 9 at 320. All 64 VUs were occupied. k6 did not
send the missing cycles. The old 24-row batch issued 145 driver statements.
The cursor used AD_EVENT_DUE plus a sort. Repeated row updates, history and
commits competed with reservation and confirmation transactions.

Fresh Oracle-only receipts now use the SKIP LOCKED transaction through ACK.
On failure Oracle rolls back the batch and the worker isolates bad rows with
the leased path. Retry, takeover, replay and separate effects keep token
checks. Track pp_outbox_fallback_batches_total alongside queue depth.
Run `npm run build && node tests/events-oracle.mjs` to compare one and 24
rows (two execute/executeMany calls each, excluding fetch and commit), reject
late ACKs and force a receipt failure. The separate 240-event burst took
32 ms. Use [event-audit.sql](../tests/load/d15/event-audit.sql) via SQL*Plus
in the disposable guest after expiry and reconciliation. The workload only
releases abandoned holds by expiry. Do not apply this assertion to manual
releases. The audit requires a receipt and one done transition per event,
matching campaign and tenant, plus the expected events for every hold.

### Decision latency in milliseconds, p95 / p99

| Series | 256 cycles/s | 288 cycles/s |
|---|---:|---:|
| Fixed 1 | 11.53 / 18.88 | 21.08 / 40.76 |
| HPA 1 | 13.15 / 20.93 | 18.84 / 25.74 |
| HPA 2 | 14.30 / 22.90 | 30.55 / 50.58 |
| Fixed 2 | 15.37 / 22.10 | 26.37 / 41.12 |

All 21,764 measured cycles, 87,056 HTTP requests, 21,764 debits and 21,764
duplicate confirmations reconciled. Zero dropped iterations and HTTP failures.
Peak sampled working sets per pod were 2,792 MiB Oracle, 111 MiB Ads and
78 MiB Stream. Sampling may miss spikes. Exclude one interrupted warm-up.
The cumulative audit through these runs included controls and warm-ups.
It matched 217,815 events, 72,474 debits and 131 expiries.

At 320 with HPA the final worker missed 29 starts with 13.17 aggregate
session-seconds of TX row-lock wait and zero additional CPU throttling
periods. A separate fixed control restricting application containers to
guest CPUs 0–5 still missed one start. The affinity override was reverted.
Do not infer an HPA advantage from different runs or count an aborted run
as a pass because latency percentiles were low.

### Boundary and reconciliation

One additional 304/s step per mode passed. Fixed completed 3,040 cycles
(p95/p99 44.98/59.79 ms), HPA 3,041 (57.32/79.71 ms), no misses or HTTP
errors. At 320 fixed missed 3 starts with 26.00 aggregate TX wait seconds.
Both modes stopped before 352 on this version. Use 288 for a repeatable
short demonstration. 304 is a single paired pass, not a sustained limit.

| Same 40-cycle loopback workload | HTTP/s | Decision p95 / p99 ms | Errors |
|---|---:|---:|---:|
| k6 | 16.00 | 8.68 / 11.64 | 0 |
| JMeter | 15.76 | 9.36 / 9.78 | 0 |

After the paired probe and diagnostic traffic, the cumulative ledger was
93,339 holds, 93,186 debits and 153 expired releases. Ledger, campaign
balances, daily balances and report agreed at 1,863,720,000 micro-PLN.
All 280,017 events matched receipts and done history. This includes earlier
controls on the same guest. No real money or paid services were involved.

A separate 100-request probe used six decision SQL calls (median 5.15 ms),
three for first confirmation (1.96 ms), two for replay (0.735 ms).
AD_HOLD_BALANCE used range access, with no full hold scan or campaign table
access in eligibility. Sixteen concurrent replay requests peaked at 0.09 ms
checkout time in this probe. There was no checkout instrumentation inside
the 320/s trial. Payloads were 121, 160 and 159 bytes, respectively, all
no-store. Replay stayed at 159 bytes for identity and requested gzip,
median 2.40 and 2.06 ms. No HTTP cache was introduced.

R remains open. This test excludes CDN/origin cache comparisons, player SLOs,
regional recovery, 500 decisions and 1,000 events per second at target,
the 72-hour soak and larger audience profiles. Keep #61, #37, #46 and #86
as dependencies. A short Oracle exercise cannot certify production.

## Short 320 cycles/s comparison after #107 (issue #62)

Base 9871a13 plus the indexed selection and transaction changes. Synthetic
three-campaign profile, one per placement, active workers. Separate from
the isolated 10,000-campaign ranking benchmark in decisions.md. Run each
step for 10 s with 64 preallocated VUs and the original abort thresholds.
Start both deployments at two ready pods. Warm at 96 then 240 cycles/s
with HPA absent. For HPA trials apply the 1–2 replica overlay immediately
after warm-up and check both deployments and pools before and after 320.
Both modes stayed at two Ads and two Stream pods. Ads had 2 × 6 Oracle
connections, Stream had the same separate configuration in both modes.
This compares warm capacity with the controller on and off, not scale-out.

Use only the disposable pp-hpa fixture. Use three 256 MiB redo groups
without the two original 10 MiB groups in the final scratch database.
Keep the Oracle quota at two CPUs. Use kube-oracle-cpu.sh for guest CPUs
6–7 and run PP_DISPOSABLE=pp-hpa bash kube-app-cpu.sh apply inside the
guest after rollout for application CPUs 0–5. Use check for verification
and revert before scaling down. A pod replacement resets the mask.
Launch this test VM on eight distinct physical cores sharing L3, using
taskset on the QEMU process only. The measured host used CPUs 8–15.
Verify topology locally before reuse. Dispose of the VM after the run.

| Order | Controller | Cycles | Decision p95 ms | p99 ms | max ms | Missed | HTTP errors |
|---|---|---:|---:|---:|---:|---:|---:|
| 1 | Fixed | 3201 | 12.91 | 21.56 | 42.20 | 0 | 0 |
| 2 | HPA | 3200 | 16.60 | 24.65 | 39.63 | 0 | 0 |
| 3 | HPA | 3200 | 14.25 | 23.69 | 43.52 | 0 | 0 |
| 4 | Fixed | 3201 | 15.99 | 162.49 | 237.30 | 0 | 0 |

51,208 requests, 12,802 confirmed charges, 12,802 duplicate confirmations,
256,040,000 micro-PLN in synthetic debits. A tail spike remained in run 4.
Earlier attempts with unrestricted VM placement failed with 108 missed
starts at 320 and 41 during warm-up at 240. After redo changes alone
two starts were still missed at 320. In that run the maximum cycle was
246 ms, above the 200 ms mean time budget with all 64 VUs busy.
Cumulative TX waits increased by 7.174 s and log file sync by 5.132 s.
These are aggregate waits across sessions. Host placement correlated with
better results. This does not isolate a single cause or guarantee zero drops.

The post-run 100-request probe used one pod per service. Decisions used
5 SQL calls and 121 bytes, confirmation 3 and 160, duplicate 2 and 159.
Requested gzip and identity both returned 159 bytes, with median replay
2.02 and 2.11 ms respectively. All responses were no-store.
The actual cursor used HOUSE_TARGET_RANK descending, two head index
operations, zero head table reads, one balance range and no full hold scan.
The marker for totals was at character 1288, so the diagnostic now checks
SQL_FULLTEXT. The final cumulative audit including warm-ups, aborted
runs and probes found 80,292 spent, 69 expired, 241,083 events and zero
invalid events or inconsistent holds. All four ledger totals agreed at
1,605,840,000 micro-PLN. Production acceptance remains open.

## Recheck on normalized main bba041d

After #108, more runs on 6a37935 showed intermittent misses on both
profiles under host pressure. The 96-VU diagnostic alone did not resolve
them. After aborted runs all 146 abandoned holds expired, with zero
inconsistencies across 353,043 events. Do not treat the first four passes
as a guaranteed limit.

After #109 the disposable fixture has four tables and eleven normal
indexes in the allocation set. The former 13-segment guard rejected a
fresh seed. Check for 15 segments and 272 MiB of free space before DDL.
The normalized Oracle Free ranking test measured 12.10, 11.87 and 9.13 ms
at 10,000 campaigns, 16.53 ms with a future leader, 66.41 ms for the
full tie and 146.38 ms with the winning budget held. No observed choice
exceeded 150 ms in that run. Measure the fallback separately.

Fresh guest, 64 VUs, 320 cycles/s, same pools and warm-up as above.
The first six trials in order gave fixed/HPA decision p95 of 7.51/9.11 ms,
then HPA 9.40 ms and a failed fixed run, then fixed/HPA 7.22/7.90 ms.
The aborted fixed trial missed 58 starts. TX waits increased by 10.803 s
across sessions. All 53 pending holds expired with zero charge. The
short completed iterations excluded unfinished requests. Do not interpret
the failed trial's latency distribution as evidence of capacity.
The four pod IDs stayed unchanged but application CPU masks later read
0–7. Check the effective masks before and after each measured step,
even without a restart. Discard affinity comparisons without these checks.

Two more pairs checked CPU masks for all four application pods and 2 × 6
Ads sessions before and after each window. All had 3,201 cycles, zero
missed starts, HTTP errors or duplicate charges. In order, decision
p95/p99 in ms was fixed 8.54/16.05, HPA 8.77/12.64, HPA 11.01/16.75,
fixed 20.37/42.80. This is a warm comparison, not a scale-out test.
After a separate 100-request probe, the cumulative audit showed 64,920
charges, 53 releases, 194,919 valid events, no inconsistent holds and
four matching totals of 1,298,400,000 micro-PLN. The normalized plan had
one head index access and no head table reads. Probe calls and response
sizes remained unchanged. Duplicate median was 2.05 ms for identity and
1.94 ms for requested gzip, with no compression applied.
