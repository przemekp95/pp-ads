# D15 • lokalna kontrola PP Stream

Uruchom PP Stream z Oracle na 127.0.0.1:4322. W katalogu repozytorium wykonaj `bash tests/load/d15/run.sh`. Wymagane są k6, Java 17, Python 3, GNU timeout i Apache JMeter 5.6.3. Przy pierwszej instalacji pobierz [archiwum tgz i SHA-512 Apache](https://downloads.apache.org/jmeter/binaries/), sprawdź `sha512sum -c apache-jmeter-5.6.3.tgz.sha512` i dopiero po wyniku OK rozpakuj do `.local/apache-jmeter-5.6.3`.

Każdy profil używa jednego użytkownika i pięciu GET /api/health bez przekierowań. Wymaga HTTP 200, service=stream, database=Oracle i czasu każdej odpowiedzi poniżej 2 s. Katalog wypisany na początku zawiera k6.json, results.jtl, jmeter.log i report/index.html. Sprawdź kod wyjścia skryptu, sam raport HTML nie oznacza sukcesu.

23.12.2026 • ostatnia próba na lokalnym profilu D15

| Narzędzie | Udane | Średnia | Maksimum |
| --- | ---: | ---: | ---: |
| k6 2.0.0 | 5/5 | 28,90 ms | 34,81 ms |
| JMeter 5.6.3 | 5/5 | 32 ms | 42 ms |

Wyniki dotyczą wyłącznie kontroli dostępności. Nie określają przepustowości ani opóźnień decyzji, emisji i rozliczenia. Wcześniejszą próbę przerwano po 95 odczytach z powodu nieograniczonej pętli. Bieżący profil wyłącza tę opcję i ogranicza czas grupy do 5 s oraz procesu do 12 s.

## Podpisana decyzja i zwolnienie rezerwacji • #62

Uruchom `bash scripts/ness.sh --show` zgodnie z instrukcją Ness. Poczekaj na komunikat o otwarciu odtwarzacza, po kontroli sald. W drugim terminalu uruchom `bash tests/load/d15/decide.sh .local/ness.XXXXXX`, podstawiając dokładny katalog Evidence z pierwszego terminala. Potrzebne są również Node z repo, Linux z /proc, ss i lokalny Oracle przygotowany przez ten sam start Ness. Po zakończeniu zatrzymaj Ness przez Ctrl+C.

Skrypt odrzuca obce katalogi, sprawdza flagi profilu i procesu nasłuchującego na obu portach. PP Stream podpisuje dziesięć odrębnych kontekstów Orbity. Node weryfikuje je przed próbą i usuwa plik kontekstów przy wyjściu. Klucz nie trafia do profili pomiarowych.

Każde narzędzie wykonuje pięć par POST na 4321 jednym użytkownikiem. Decyzja musi wybrać reklamę, a zwolnienie tej samej rezerwacji potwierdzić uzgodniony stan released. Skrypt sprawdza wszystkie dziesięć wystąpień w Oracle, po jednym zwolnieniu i zero obciążenia. Próba dopisuje dziesięć zwolnień do izolowanej bazy, dlatego uruchom ją dopiero po standardowym teście bilansu. Nie wysyła potwierdzeń emisji. W razie przerwania nie ponawiaj na tym samym zbiorze, zatrzymaj Ness i zacznij od świeżej bazy.

Raporty w katalogu wypisanym przez skrypt obejmują k6.json (decision_release), results.jtl, report/index.html i oracle.txt. Limit kontrolny pary to 2 s. JMeter uwzględnia w czasie próbki narzut skryptu Groovy i inicjalizacji klienta. Rozkłady pięciu próbek nie stanowią dowodu SLO.

W przebiegu z 23.12.2026 k6 zaliczył 5/5 par (średnia 16 ms, maksimum 21 ms), JMeter 5/5 (średnia 144,6 ms, maksimum 645 ms). Oracle potwierdził 10 zwolnień i 0 obciążenia dla wskazanych wystąpień.

## Trzy seanse HLS 1× na izolowanym środowisku

Po zbudowaniu usług, syntetycznych mediów i klienta Chromium według instrukcji Ness wykonaj `bash tests/load/d15/soak.sh` zamiast ręcznie uruchamiać środowisko. Wymaga wolnych portów 1521, 4321, 4322 i 18093 oraz narzędzi do powyższej próby. Blokada flock na .local/pp-ness-ci-18093.lock zapobiega nakładaniu się prób stosujących tę samą blokadę. Skrypt uruchamia osobną instancję przez scripts/ness.sh, czeka na wynik standardowego pokazu, wykonuje #62 i trzy kolejne seanse w osobnych kontekstach Chromium na tym samym serwerze. Przy wyjściu zatrzymuje właściciela środowiska wraz z jednorazową bazą. Nie uruchamiaj samodzielnie pliku soak.mjs.

W wypisanym katalogu .local/soak.* plik ness.log dokumentuje przygotowanie i awarię PP Ads, decisions.log próbę zwolnień, a qoe.jsonl zawiera po jednym pomiarze każdego seansu. Interpretuj pomiary tylko po zakończeniu ze statusem 0. Czas startu biegnie od kliknięcia do pierwszego wywołania requestVideoFrameCallback. Przerwa oznacza przejście od waiting po pierwszej klatce do kolejnego playing. Liczniki klatek pochodzą z getVideoPlaybackQuality. Test sprawdza prędkość 1×, czas materiału co najmniej 41,9 s, ponad 990 wyświetlonych klatek po odjęciu pominiętych, brak błędów elementu video, 21 poprawnych odpowiedzi segmentów oraz trzy uzgodnione, niepowtórzone potwierdzenia emisji. Pokaz używa syntetycznych rozliczeń. Dane dotyczą rozgrzanego serwera lokalnego i pojedynczego widza bez ograniczenia sieci.

Próba 23.12.2026 • 3 × 42 s, start po 179, 163 i 181 ms. Łącznie 3024 klatki, 0 pominiętych, 0 przerw, 0 błędów wideo, 63 odpowiedzi segmentów HTTP 200 i 9 potwierdzeń emisji. W poprzedzającym przebiegu #62 k6 uzyskał średnio 11,8 ms i maksymalnie 13 ms, JMeter odpowiednio 167 i 751 ms. Oracle potwierdził 10 zwolnień bez obciążenia. Te 126 s odtwarzania nie dowodzą stabilności wielogodzinnej emisji ani pracy pod obciążeniem wielu widzów.

## Dwie godziny z Oracle Free, Chromium, k6 i JMeter

Wykonuj tylko w prywatnej kopii z pustą .local, bez origin i bez danych klientów. Użyj wersji narzędzi z README, docs/ness.md oraz JMeter 5.6.3. Potrzebne są także Bash, Python 3, ss, flock i dostęp do /proc. Przed startem wykonaj npm ci, npm run media, npm run build i bash scripts/verify-hub.sh. Zablokuj dostęp innych zadań do lokalnych portów profilu Ness. Nie uruchamiaj testu przeciwko współdzielonej bazie. Pliki środowiska, logi i kompletne CSV pozostają prywatne. Nie zmieniaj czasu systemowego ani nie usypiaj hosta.

1. W terminalu A uruchom `umask 077`, następnie `bash scripts/ness.sh --show >ness.log 2>&1`. Zostaw proces do końca uzgodnienia. W terminalu B w tej samej kopii poczekaj na końcowe Open w ness.log. Nie powtarzaj pojedynczych faz na tej samej bazie.
2. Przygotuj wstępne pomiary. Poniższe czynności tworzą znane wpisy księgowe konieczne do późniejszego porównania.

```bash
set -eu
umask 077
dir=$(awk '/^Evidence /{print $2}' ness.log)
grep -q '^Open http://127.0.0.1:4322/' ness.log
env -i HOME="$HOME" PATH="$PATH" node --env-file="$dir/ads.env" tests/receipt-cost.mjs >receipt.log
PP_WINDOW=10s k6 run --no-usage-report --quiet --summary-export=smoke.json tests/load/d15/endurance.js >smoke.log 2>&1
jmeter=.local/apache-jmeter-5.6.3/bin/jmeter
PP_PROOF=1 HEAP="-Xms64m -Xmx256m" "$jmeter" -n -t tests/load/d15/endurance.jmx -l jm-smoke.jtl -j jm-smoke.log >jm-smoke.txt 2>&1
grep 'summary =' jm-smoke.txt
```

3. Po potwierdzeniu braku błędów w obu krótkich próbach wykonaj w terminalu B poniższy blok. Wyjście procesu JMeter samo nie potwierdza sukcesu próbek. Końcowa bramka czyta także JTL, pomiary k6, wyniki Chromium i Oracle. Każdy z trzech procesów zapisuje kod zakończenia.

```bash
run_logged() {
  local name=$1 rc=0
  shift
  "$@" >"$name.log" 2>&1 || rc=$?
  echo "$rc" >"$name.status"
}
run_logged run bash tests/load/d15/endurance.sh "$dir" &
a=$!
run_logged qoe node tests/load/d15/soak.mjs "$dir" --endurance &
b=$!
run_logged jm env PP_PROOF=1 HEAP="-Xms64m -Xmx256m" "$jmeter" -n -Jwindow=7200 -t tests/load/d15/endurance.jmx -l jm.jtl -j jm-engine.log &
c=$!
wait "$a" "$b" "$c"
bash tests/load/d15/end-verify.sh "$dir"
```

4. Sprawdź measurements.json i oracle.jsonl. Następnie zatrzymaj terminal A przez Ctrl+C i potwierdź usunięcie bazy oraz plików env. W razie przerwania zatrzymaj również pozostałe własne generatory. Nie dogrywaj brakujących próbek.
5. Przy interpretacji oddziel dwa rodzaje ruchu. Każdy generator celuje w cztery cykle na sekundę. Cykl obejmuje uzyskanie kontekstu w Stream, decyzję w Ads i zwolnienie rezerwacji. Chromium odtwarza kolejno 172 seanse po 42 s, po trzy potwierdzenia na seans. Stan początkowy standardowej próby Ness to jedno zwolnienie i 12 obciążeń. Pomiar receipt-cost dodaje 21 zwolnień. Dalsze zwolnienia wynikają z obu prób wstępnych i obu generatorów. Zestawienie musi potwierdzić brak rezerwacji w toku, duplikatów i różnic w kwotach oraz 516 nowych uzgodnionych emisji.
6. Bramka wymaga od 7198 do 7205 s między pierwszą i ostatnią próbką każdej serii. W każdym pełnym oknie 600 s dopuszcza 1% odchylenia od 2400 cykli. Przecięcie obu serii i czasów potwierdzeń z Oracle musi obejmować co najmniej 7000 s. Porównuj osobno p95, p99 i maksimum decyzji z progami 150, 300 i 400 ms. Używamy rangi najbliższej w górę. k6 mierzy transmisję żądania i odpowiedzi, JMeter obejmuje także przygotowanie wywołania HTTP w Javie. JMeter nie raportuje pominiętych iteracji, liczbę wywołań można jedynie wnioskować z ukończonych cykli. Nie interpretuj różnicy jako porównania wydajności obu narzędzi.
7. RSS dotyczy procesów Node Ads i Stream próbkowanych co 30 s. Nie obejmuje całego hosta ani SGA Oracle. Profil testuje lokalny origin, bez CDN. Nie zastępuje testu 72 h dla 500 widzów i prób szczytowych z planu. Wspólna bramka CI wykonuje jedynie syntetyczne testy oceny wyników.

## Jak przeliczyć 100 tys. widzów na ruch

D0 punkt 02 i sekcja 7 planu zawierają roboczy profil małego wydawcy (500 jednoczesnych widzów). To hipoteza do walidacji. 100 tys. sesji w miesiącu, 100 tys. równoczesnych odtworzeń i 100 tys. zapytań/s oznaczają trzy różne obciążenia. Poniższe wartości są wariantem analitycznym, bez zmiany D0.

| Ruch przy 100 tys. równoczesnych odtworzeń | Założenie | Wymagana przepustowość |
|---|---|---:|
| VOD, decyzje rozłożone równomiernie | 1 decyzja na 600 s | 167/s w przybliżeniu |
| Kanał z przerwą wspólną | 1 decyzja na widza w oknie 10 s | 10 000/s |
| Potwierdzenia po pierwszej klatce | 100% wypełnienia, jedna reklama, to samo okno | 10 000/s dodatkowo |
| Wideo z CDN | 3 Mb/s jak w D0 | 300 Gb/s przed narzutem |
| Segmenty z CDN | 1 obiekt co 2 s na osobę | 50 000 GET/s średnio |

Dla 4 Mb/s dystrybucja rośnie do 400 Gb/s. Przy trafieniach cache 99% dla obiektów o jednakowym rozmiarze i braku łączenia równoległych pobrań do originu trafiłoby średnio 500 GET/s segmentów. Osobno zmierzyć spersonalizowane manifesty SSAI, audio, ponowienia i zimny cache. Nie zakładać takiej skuteczności cache bez pomiaru.

Przed próbą ustalić rozkład kampanii, odsetek reklam i liczbę spotów w bloku. Stopniowo zwiększać ruch z niezależnych generatorów, porównać wspólną kampanię z wieloma kampaniami, oddzielić decyzje od odtwarzania i porównać czas do pierwszej klatki z odtwarzaniem bez reklam. Zmierzyć spóźnione i porzucone żądania, blokady oraz salda po awarii. Przerwać przy rozbieżności kwot lub przeciążeniu generatorów. Próbę pełną wykonać dopiero po uzgodnieniu środowiska i budżetu. Wyników lokalnej pojedynczej przeglądarki nie ekstrapolować jako dowodu pojemności.

## Stopniowanie na syntetycznej historii

Uruchom nowy profil `bash scripts/ness.sh --show` na wolnych portach po kompilacji i przygotowaniu mediów. W drugim terminalu użyj poniższych poleceń, podstawiając dokładny katalog wypisany przez ten proces. Nie łącz z PP_MEASURE, ruchem ręcznym ani innym pomiarem. Wyłącznie jednorazowa baza Ness. Generator dodaje 57 560 historycznych zwolnień jako dane wejściowe do pomiaru, poza licznikami ruchu użytkownika.

```bash
set -eu
dir=.local/ness.XXXXXX
proof_node(){ env -i PATH="$PATH" HOME="$HOME" node --env-file="$dir/ads.env" "$@"; }
proof_node tests/receipt-cost.mjs
proof_node tests/load/d15/steps-seed.mjs
proof_node tests/load/d15/end-check.mjs --progress
status=0
bash tests/load/d15/endurance.sh "$dir" --steps || status=$?
proof_node tests/load/d15/end-check.mjs --progress
echo "k6 status $status"
```

Zatrzymaj terminal pokazu przez Ctrl+C po odczycie wyników. Każdy stopień trwa 30 s przy 24 VU, przerwa 3 s. Kolejne kolumny oznaczają cel cykli/s, kod k6, iteracje, błędy kontroli, pominięcia, p50, p95, p99 i maksimum decyzji w ms. Kod 0 wymaga progów z endurance.js. Przerywamy wzrost ruchu po błędzie kontroli, pominięciu lub p95 powyżej 300 ms. Przekroczenie pozostałych progów również oznacza niezaliczony stopień. Nie ignoruj kodu końcowego. W Oracle porównaj zmianę liczby zwolnień z ukończonymi cyklami, potwierdź niezmienioną liczbę obciążeń i saldo, brak held oraz rozbieżności. Raport dla małych próbek sprawdza liczbę wywołań SQL i bajty. Nie wliczaj do przepustowości syntetycznej historii ani 21 zwolnień z próby raportu.

Po zapisaniu sztucznej historii skrypt steps-seed.mjs aktualizuje statystyki AD_HOLD i AD_SETTLEMENT oraz ich indeksów przez scripts/ledger-stats.sql. Sprawdza liczność obu tabel. Jest to osobna operacja utrzymaniowa poza ruchem aplikacji. Wymusza ponowne przygotowanie zależnych zapytań. Nie uruchamiać wewnątrz transakcji biznesowej ani na współdzielonej bazie podczas próby. Przed wprowadzeniem do innego profilu zmierzyć wpływ na małe kampanie i czas ponownego przygotowania planów. Nie wymuszać stałego sposobu łączenia tabel.

## Powtórzenie z innym trybem I/O

Dla jednorazowej instancji lokalnej wybierz `PP_NESS_IO=direct bash scripts/ness.sh --show` zamiast zwykłego startu. Skrypt ustawia FILESYSTEMIO_OPTIONS=SETALL w pliku parametrów utworzonego przez siebie kontenera Oracle Free, restartuje bazę przed uruchomieniem aplikacji i sprawdza wartość w pliku direct-io. Wycofanie polega na zakończeniu tej próby i kolejnym starcie bez zmiennej. Nie stosować na współdzielonej instancji. Trwałość COMMIT i progi k6 pozostają bez zmian.

W porównaniu I/O po steps-seed i przed k6 wykonano pojedynczy checkpoint wyłącznie w kontenerze tej próby. Przed i po serii odczytano liczniki log file sync, log file parallel write i enq: TX - row lock contention z V$SYSTEM_EVENT oraz histogramy V$EVENT_HISTOGRAM. Obejmują całą instancję. Do oceny używaj różnicy liczników. Wysokie wartości pokazują, że warto zbadać zapis dziennika, ale bez korelacji pojedynczych wywołań nie wskazują przyczyny każdego skoku. Nie wymuszać checkpointu w obsłudze żądań. Szczegóły w [wynikach](hpa-balances.md).
