# PP Ads • opóźnienia Oracle i autoskalowanie w K3s

23 grudnia 2026, daty według UTC. D0 Development, lokalny Oracle Free, syntetyczny AVOD, 0 zł nowych wydatków.

**Wydanie pozostaje zablokowane.** Usunięto konflikt DDL przy starcie repliki. Pozostaje zmienność czasu potwierdzenia zapisu redo na wspólnym dysku. Wnioski dotyczą lokalnej VM i tej próby, bez przeliczenia na pojemność produkcyjną.

## Co się zmieniło

- Oracle zgłosił ORA-00054 w nowym podzie Ads. Identyfikator 73750 z komunikatu wskazał w DBA_OBJECTS tabelę HOUSE_CAMPAIGN. Tworzenie istniejącej tabeli z FK próbowało zablokować zajętego rodzica. Kod sprawdza katalog przed ponownym DDL. Test dwóch sesji odtworzył błąd także dla rezerwacji i konta. Po zmianie start przeszedł przy niezatwierdzonej zmianie użytkownika i rezerwacji. Zachowano kontrole sald i triggerów.
- Test k6 kieruje trzy żądania każdego cyklu przez dwie usługi ClusterIP z oryginalnym Host i Origin. HPA obu Deploymentów ma zakres 1–2. Ruch jednej iteracji obejmuje kontekst, decyzję i zwolnienie. Nie obejmuje pobierania wideo ani płatności. Każdy stopień trwa 30 s, 24 VU, timeout 2 s. Progi decyzji wynoszą odpowiednio 150, 300 i 400 ms dla p95, p99 i maksimum. Skrypt zatrzymuje eskalację m.in. po błędzie, pominięciu lub p95 powyżej 300 ms.
- Po review dodano kontrolę liczby rozpoczętych i zakończonych cykli na podstawie liczby iteracji, pominięć, żądań i kontroli. Rejestrator odróżnia przerwane odpowiedzi. Niedostępne logi poda podczas skalowania pozostawiają ostrzeżenie, a wynik k6 jest oceniany niezależnie.

## Wyniki pełnych serii z pomiarem w sterowniku

A to RAW z cache=none i aio=native, B to RAW z cache=directsync. W obu FILESYSTEMIO_OPTIONS=SETALL oraz dodatkowe grupy redo po 256 MiB. Świeże uruchomienia bazy i różny stan hosta ograniczają porównywalność. W obu próbach przeszło 8/10 stopni. A miała 6340 cykli, B 6334. W obu zero nieudanych kontroli i pominięć. Dane czasowe w ms.

| Cel/s | A p95 | A p99 | A maks. | B p95 | B p99 | B maks. | A / B |
|---:|---:|---:|---:|---:|---:|---:|:---|
| 1 | 33.87 | 103.19 | 126.61 | 20.26 | 33.84 | 39.37 | OK / OK |
| 2 | 100.32 | 262.73 | 406.1 | 230.41 | 235.03 | 238.12 | FAIL / FAIL |
| 4 | 41.9 | 124.72 | 143.47 | 51.46 | 85.39 | 245.43 | OK / OK |
| 8 | 227.63 | 289.63 | 405.15 | 259.25 | 568.45 | 867.11 | FAIL / FAIL |
| 12 | 102.13 | 159.75 | 220.22 | 46.15 | 130.52 | 225.99 | OK / OK |
| 16 | 11.81 | 13.65 | 22.15 | 10.49 | 13.53 | 31.64 | OK / OK |
| 24 | 10.65 | 13.3 | 82.48 | 10.15 | 11.62 | 18.92 | OK / OK |
| 32 | 11.59 | 17.17 | 139.9 | 9.69 | 11.46 | 88.77 | OK / OK |
| 48 | 10.0 | 10.87 | 20.2 | 9.2 | 10.28 | 16.55 | OK / OK |
| 64 | 10.65 | 15.71 | 129.03 | 8.85 | 10.01 | 19.43 | OK / OK |

W B potwierdzono dwa gotowe pody każdej aplikacji i brak restartów tych podów w końcowym odczycie. Zebrano 6322 ślady decyzji, o 12 mniej niż wykazał k6. Statystyki sterownika dotyczą dostępnych próbek. Oba pody Ads obsłużyły ruch. Dla A zebrano komplet śladów decyzji. W A Stream pozostał na jednej replice w próbkach k6.

| Pomiar | A | B |
|---|---:|---:|
| Decyzje powyżej 100 ms w śladach | 69 | 65 |
| Z tego najwięcej czasu zajęło COMMIT spośród mierzonych faz bazy | 64 | 58 |
| Najwolniejsza decyzja w podzie | 405,79 | 866,86 |
| Z tego COMMIT | 399,00 | 860,39 |
| Z tego SQL | 5,49 | 4,96 |
| Z tego pobranie sesji | 0,07 | 0,07 |
| Maksymalne pobranie sesji we wszystkich próbkach | 108,74 | 366,14 |
| Liczba uzgodnionych zwolnień w całej bazie po serii | 71 939 | 65 162 |

W żadnej z tych dwóch baz po serii nie pozostały held. Kwota obciążeń, liczba rozbieżności i różnica rewizji raportu wyniosły zero. W obu próbach na decyzję przypadło po osiem wywołań execute i oddzielny COMMIT. Średni czas SQL wyniósł 5,17 i 4,83 ms. Odczyt V$SQL_PLAN potwierdził AD_HOLD_CONTACTS oraz AD_HOLD_BALANCE. Odpowiedź decyzji miała 121 B, no-store, bez kompresji. Dla raportu próba identity i gzip dała po 151 B bez Content-Encoding. W B czasy wyniosły 4,48 i 3,72 ms. Pojedyncza próbka nie dowodzi przewagi żadnego nagłówka.

## Niezaliczone próby i wycofane warianty

- Wyjściowo przy 12/s p95 wyniosło 556,42 ms i maksimum 1443,33 ms. Po samym SETALL w pierwszym pełnym przebiegu nie przeszedł stopień 4/s. COMMIT trwał 871,88 ms z 880,01 ms w podzie. Otwarcie sześciu sesji przed startem ruchu nie usunęło skoków. Maksimum osiągnęło 1761,82 ms. Wycofano zmianę puli.
- Pierwsza seria RAW została zatrzymana przy 48/s po 60 pominięciach. Przyrost oczekiwań na nieukończony checkpoint wyniósł pięć zdarzeń i 896 ms. Po dodaniu grup w serii A nie było takich oczekiwań. Nie przetestowano całej rotacji nowych grup. Dodatkowe grupy nie wykluczają opóźnień trwałego zapisu.
- W jednej z prób przy 32/s wystąpiły 56 błędów kontroli i 107 pominięć. Po timeoutach 46 pozostałych rezerwacji zostało automatycznie zwolnionych. W końcowym odczycie było 65 599 zwolnień, zero obciążeń, zero rozbieżności. Wysoka presja I/O i opóźnione operacje zapisu były widoczne na hoście. Odczyt 637,5 MB/s procesu Python wykonano dopiero po zatrzymaniu tej próby. Nie ma podstaw do przypisania mu konkretnego timeoutu. W A i B skoki wystąpiły też przy dużo niższym obserwowanym ruchu.
- Dwa przebiegi przerwało zakończenie procesu sterującego, kolejny odczyt logów poda w ContainerCreating. Nie wliczano ich do pełnych serii. Bez sondy diagnostycznej directsync przerwano przy 2/s po p95 317,65 ms. Przywrócono cache=none.

## Zwykły obraz po wycofaniu directsync

Po powrocie do cache=none, bez rejestratora sterownika, 6334 kompletne cykle dały 19 002 żądania. Zero błędów kontroli i pominięć. Obie usługi osiągnęły po dwa gotowe pody, bez restartów aplikacji. Po 75 s od zakończenia pozostał po jednym podzie. Liczba zwolnień wzrosła z 57 562 do 63 896. Raport i księga zgodne, zero obciążeń i aktywnych rezerwacji. Licznik oczekiwań na nieukończony checkpoint pozostał na 14. Kod wyjścia k6 wyniósł 99.

| Cel/s | Cykle | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---|
| 1 | 31 | 134.49 | 241.17 | 278.94 | OK |
| 2 | 61 | 18.8 | 121.6 | 204.98 | OK |
| 4 | 120 | 212.32 | 242.41 | 322.14 | FAIL |
| 8 | 240 | 250.66 | 372.05 | 497.16 | FAIL |
| 12 | 360 | 95.35 | 167.77 | 322.91 | OK |
| 16 | 481 | 10.88 | 13.19 | 29.25 | OK |
| 24 | 720 | 9.76 | 10.7 | 12.99 | OK |
| 32 | 961 | 10.19 | 11.93 | 111.29 | OK |
| 48 | 1440 | 11.93 | 13.23 | 29.06 | OK |
| 64 | 1920 | 9.09 | 10.52 | 22.15 | OK |

## Co wynika z dokumentacji i pomiarów

- Oracle opisuje, jak pojedynczy powolny zapis LGWR może zatrzymać wiele sesji jednocześnie. Czasy log file sync i log file parallel write nakładają się. Nie należy dodawać ich do siebie. [Opis zdarzeń i grupowania commitów](https://docs.oracle.com/en/database/oracle/oracle-database/26/haovw/redo-transport-troubleshooting-and-tuning.html). W próbie nie używano Data Guard.
- Najbardziej miarodajny następny eksperyment to wydzielenie redo na innym fizycznym nośniku przy tej samej historii i obciążeniu. [Zalecenia Oracle dla redo](https://docs.oracle.com/en/database/oracle/oracle-database/26/admin/managing-the-redo-log.html). Host miał jeden dostępny dysk NVMe. Zmiana partycji lub formatu obrazu nie zapewnia izolacji sprzętowej. Nie zakupiono sprzętu.
- [Linux cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) pozwala ograniczać pasmo konkretnych grup przez io.max. Jądro hosta nie ma CONFIG_BLK_CGROUP_IOLATENCY. Ograniczanie innych procesów wymaga potwierdzenia ich wpływu i zgody na zmianę ich działania. Nie zmieniano ich konfiguracji. Przed seriami kontrolowanymi automat czekał na brak aktywnych zadań harmonogramu bazy i wskaźnik some w /proc/pressure/io poniżej 4 dla avg10 i 6 dla avg60. Pomiarów w trakcie stopnia nie filtrowano.
- [Opcje dysku QEMU](https://www.qemu.org/docs/master/system/invocation.html) zastosowano wyłącznie w prywatnej VM. Nie wyłączono synchronizacji zapisu. [COMMIT_WAIT](https://docs.oracle.com/en/database/oracle/oracle-database/26/refrn/COMMIT_WAIT.html) opisuje ryzyko utraty potwierdzonej operacji przy NOWAIT. To wyklucza tę optymalizację dla księgi.
- Oddzielenie projekcji raportowych od zapisów już ogranicza koszt odczytu. CQRS nie usuwa oczekiwania na trwałe potwierdzenie rezerwacji. Przed dalszą zmianą architektury potrzebne są porównywalne testy pod obciążeniem dysku i bez niego. Nie uznano pełnej naprawy opóźnień ani gotowości produkcyjnej.

Procedurę uruchomienia opisuje docs/kube-steps.md. Wykonano review, quick, verify, testy profilu Kubernetes, 11 testów integracyjnych Oracle, test asynchronicznego raportowania i rywalizacji 100 klientów o jedno miejsce. Testy były lokalne, bez GitHub Actions.
