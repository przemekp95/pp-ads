# Campaign reconciliation in the local interview demo

Follow [the clean start procedure](ness.md). The automated check runs twice inside `bash scripts/ness.sh`. With `--show`, open http://127.0.0.1:4321/#campaigns on the same host and sign in privately as the temporary reviewer. Keep screen sharing off during sign-in. Never show the environment files, authentication headers or developer tools. Select a campaign and click **Raport rozliczeń**. Click again to refresh after additional playback. The timestamp is UTC. The report shows a snapshot at request time.

## Evidence to explain

The independent Node client calls `GET /api/v1/campaigns/:id/audit` directly. Chromium signs in separately and checks the rendered report. A read-only query joins Oracle holds to settlements by occurrence for that campaign, without reading the report projection. The test checks every amount and state, unique occurrences, UTC timestamp agreement between clients, counts, totals, freshness and zero mismatches. Missing reports and stale snapshots cannot pass. See [report generation](async-report.md).

| Synthetic campaign | First check, charged plays | After Ads restart and recovery | Final debit in µPLN |
| --- | ---: | ---: | ---: |
| Demo pre-roll | 2 | 4 | 80,000 |
| Demo mid-roll | 2 | 3 | 60,000 |
| Demo post-roll | 2 | 4 | 80,000 |
| Ledger proof | 1 | 1 | 20,000 |

The two script arguments count AVOD plays only (6 then 11). The separate Ledger proof campaign has one released hold worth zero debit and one charge despite a discarded response, process restart and six retries. During the interrupted playback, the browser loses the committed pre-roll response and retries. The mid-roll is skipped while Ads is down. The post-roll resumes. Together the four campaigns must end at 12 charges and 240,000 µPLN (0.24 PLN in synthetic units). Additional manual plays change this baseline.

Look for four **Panel = REST = Oracle** lines per checkpoint. The check covers an Ads process restart with Oracle still running. Database disaster recovery, real payments, production access and commercial approval are outside this check.
