# #62 • K3s, decyzje i księgowanie w Oracle Free

Wyłącznie dla jednorazowego klastra pp-hpa z [profilu K3s](kube-d15.md). Oddzielny scenariusz od [serii zwolnień](kube-steps.md). Nie wolno łączyć obu profili w jednej bazie.

## Odtworzenie

1. Na czystej VM z użytkownikiem lab, Metrics Server, k6 w PATH i przestrzenią pp-d15 przygotuj obrazy z tej samej kompilacji dla Ads i Stream. Sprawdź gotowość pp-demo i obu Deploymentów. Maszyna musi być izolowana, bez innego ruchu i z jednorazową bazą. W tej próbie overlay qcow2 jest na tmpfs, bazowy dysk na NVMe. Przed serią zastosowano trzy dodatkowe grupy redo po 256 MiB jak w profilu diagnostycznym kube-steps. Nie przenoś tych ustawień na produkcję.
2. Przez API w podzie Ads wykonaj część kampanijną tests/ness-seed.mjs z syntetycznym spotem i odrębnymi rolami. Ustaw budget i daily na 1 000 000 000 mikro-PLN, cpm 2000, pace fast. Każda sesja ma nowy identyfikator i jeden pre-roll. Wszystkie kwoty testowe. Profil nie sprawdza wyczerpania budżetu, pacingu równomiernego ani odtwarzacza.
3. Na VM w katalogu tests/load/d15 ustaw `export PP_DISPOSABLE=pp-hpa`. Dla wariantów stałych usuń w tej kopii HPA obu usług i ustaw po 1, 2 i 4 repliki obu Deploymentów. Przed każdym wariantem poczekaj na gotowość oraz zniknięcie kończących pracę podów. Dla automatycznego wariantu przywróć po jednej replice i po rozgrzewce zastosuj kopię infra/d15/hpa z maxReplicas 4 dla obu usług. Zachowaj próg CPU 40% z requests 100m. W trakcie ruchu zapisuj co kilka sekund kubectl get hpa, kubectl get deploy i kubectl top pods. Limit 4 nie gwarantuje czterech gotowych replik.
4. Dla każdego wariantu uruchom kolejno `./kube-settle.sh 1-warm warm` oraz `./kube-settle.sh 1 measure`. Zastąp 1 nazwą wariantu, każdorazowo użyj nowego katalogu. Zatrzymaj serię po pierwszym błędzie. Nie czyść wpisów w celu zaliczenia testu. Zachowaj wyniki i przed kolejną serią wyjaśnij różnice.
5. Pliki before i after zawierają liczbę rezerwacji, rozliczeń, zgodnych par spent, kwoty z księgi, salda, sumy dziennej i raportu, liczbę emisji w raporcie oraz liczby błędów raportu i salda. Raport ma do 30 ponowień odczytu co 200 ms. Wynik wymaga zgodności księgi przed i po próbie. Po badaniu usuń wyłącznie jednorazową kopię VM.

## Kryteria

Rozgrzewka trwa 10 s przy 4 cyklach/s. Pomiar trwa 60 s przy 24 cyklach/s i 24 VU. Cztery POST przez ClusterIP na cykl, bez ponownego użycia połączenia TCP. Stream wystawia podpisaną przerwę. Ads podejmuje decyzję i rezerwuje środki. k6 potwierdza emisję przez API i ponawia identyczne potwierdzenie. Jest to syntetyczny sygnał pierwszej klatki. Każdy cykl powinien zostawić jedno obciążenie 20 000 mikro-PLN. Akceptujemy 1440 lub 1441 zakończonych iteracji ze względu na granicę okna. Wymagamy czterech udanych kontroli HTTP na cykl, zera pominięć, błędów i nadmiarowych obciążeń. Progi decyzji w ms pozostają 150 dla p95, 300 dla p99 oraz 400 dla maksimum. Wyniki potwierdzeń i całego cyklu raportujemy oddzielnie.

## Wynik lokalny z 24.12.2026 UTC

Jedna VM K3s, 4 vCPU, 8 GiB, Oracle Free. Repliki stałe dotyczą każdej usługi. Czasy w ms. Kolumna „cykl” obejmuje też drugie potwierdzenie.

| Wariant | Cykle | Decyzja p95 | p99 | maks. | Potwierdzenie p95 | Cykl p95 |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 1441 | 7,56 | 8,59 | 11,37 | 3,36 | 16,17 |
| 2 | 1441 | 7,91 | 8,70 | 12,01 | 3,76 | 16,88 |
| 4 | 1440 | 8,55 | 10,10 | 26,54 | 4,15 | 18,54 |
| HPA 1–4 | 1440 | 9,65 | 11,05 | 18,73 | 4,45 | 20,22 |

Łącznie 23 048 żądań, 5762 obciążenia i 5762 odrzucone powtórne naliczenia. Zero pominięć i błędów kontroli. Przyrost wydatków 115 240 000 mikro-PLN. Z rozgrzewkami baza zawierała 5923 rozliczenia. HPA Ads zwiększył liczbę replik z 1 przez 3 do 4, Stream pozostał na 1. Przy 24 cyklach/s dodawanie replik nie obniżyło p95. Jeden przebieg w stałej kolejności ze wzrostem historii w bazie nie wyznacza przepustowości granicznej ani istotności różnic.

Pierwsza seria na odrębnej kopii przerwana w wariancie 2. Odnotowano 26 pominiętych iteracji, 194 zakończone cykle i 5 rezerwacji zwolnionych później za zero. Nowy pod Stream miał wcześniej restart po NJS-040. Na hoście obserwowano presję I/O, a w Oracle później nieukończony checkpoint. Nie potwierdzono jednej przyczyny pominięć. W kolejnej serii uruchomiono świeżą kopię z dodatkowymi grupami redo i ograniczonym ponowieniem sondy startowej Stream. Bez zmian progów i rozmiaru puli. Po serii rozszerzono walidator o kontrolę brakujących par raportu, wartości NULL i zgodności salda per kampania. Sprawdzono stan końcowy, kolejny krótki przebieg oraz cztery negatywne próby Oracle z wycofaniem. Wcześniejsze okna miały kontrolę sum i zgodności pojedynczych rezerwacji. #62 pozostaje otwarte.

## Short ramps on one K3s node (#62)

From the same disposable guest and fixture, run `bash test-capacity.sh` in tests/load/d15 before a run. With PP_DISPOSABLE=pp-hpa, use `./kube-settle.sh fresh-directory step 24 64` in the guest staging directory, changing the directory and rate per step. Stop on the first failure. Drain expired holds and reconcile before changing modes. The 10 s step profile reuses connections and preallocates 64 VUs here. Do not compare it directly with the earlier 60 s profile. Each cycle requests a signed break, reserves a real ad, confirms a synthetic first-frame signal and replays the confirmation. One shared campaign, Oracle Free, volatile VM overlay, enlarged redo and preallocated tablespaces. This tests neither media bandwidth nor viewer concurrency.

| Services | Passed rates/s | First failure/s | Decision p95 / p99 / max at failure (ms) | Missed starts |
|---|---|---:|---|---:|
| Fixed 1 | 24, 96, 160, 192, 208 | 224 | 54.73 / 106.06 / 117.66 | 4 |
| HPA 1–4 | 24, 96, 160 | 192 | 116.27 / 139.22 / 176.01 | 1 |
| Fixed 2 direct | none | 96 | 1219.29 / 1306.98 / 1339.46 | 106 |
| HPA direct | none | 96 | 295.10 / 427.82 / 479.18 | 0 |

At 208/s fixed, 2,081 completed cycles, decision/confirm p95 15.95/12.96 ms. At 160/s HPA, 1,601 cycles, 18.83/14.35 ms. The two ramps passed 9,607 cycles combined with matching counts, duplicate receipts and debits. HPA reached two Ads replicas. The aborted HPA 192 step accumulated 30.611 session-seconds of TX row-lock waits, versus 1.238 of log file sync. These are Oracle-wide deltas. One campaign serializes writers even across pods. The direct fixed run also failed one HTTP check. No sustainable maximum established. Retest with warmed pools, dispersed campaigns and repeated identical ramps before tuning HPA. Do not relax budget locks or thresholds.

Earlier attempts included seed no-fill, connection setup stalls, storage growth and exhausted VUs. The confirmed terminal replay now reads the matching signed occurrence and campaign without taking the campaign writer lock again. In-flight and conflicting transitions still use the locked path. A separate 100-request probe observed 6 SQL calls per decision, 3 per initial confirmation and 2 per duplicate. Estimated plan 2294970510 uses two unique index scans. The 16-way duplicate burst waited at most 0.19 ms for a connection in this probe. Bodies were 121/160/159 bytes, no-store. Requesting gzip left the duplicate at 159 bytes without content encoding.

Aborts leave in-flight work. For example, 1,085 full iterations at 192/s corresponded to 1,127 postings. These steps fail even when eventual ledger reconciliation succeeds. Across the entire disposable fixture including preliminary runs and the probe, 37,274 holds ended in 37,157 spent and 117 released at zero. Ledger, balance, daily and report each showed 743,140,000 micro-PLN with zero reported mismatches. No actual payments.

See [three-campaign ramps, generator comparison and limitations](settlement-ramp.md).
