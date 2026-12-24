# PP Ads i PP Stream • HPA, salda i opóźnienia

23 grudnia 2026 • D0 Development • Oracle Free • dane syntetyczne • 0 zł nowych wydatków

**Skalowanie i uzgodnienie przeszły. Stabilność opóźnień pozostaje otwarta.** Z dwóch prób SETALL na niezależnych instancjach jedna przeszła 10/10 stopni, druga 8/10. Brak podstaw do uznania #62 za zakończone.

## Dwie oddzielne próby

- Prywatna VM K3s, jeden węzeł, HPA CPU 40%, zakres 1–2. Po zmianie puli Stream pierwsza próba dała 13 403 poprawne odpowiedzi. Po ponownym wdrożeniu Ads obie usługi przeszły 1 → 2 → 1. Dwie gotowe repliki po 49 s ruchu, jedna po 78 s od jego zakończenia. Wszystkie 14 669 żądań poprawne, w tym 4889 sond Ads, 4890 sond Stream i 4890 odczytów zakresu filmu. Hub nie uczestniczył. Oracle w VM jest ulotny.
- Osobny k6 poza klastrem, po jednym procesie Ads i Stream. 24 wirtualnych klientów, 30 s na stopień. Cykl obejmuje kontekst, decyzję i zwolnienie. Pomiar dotyczy decyzji. Obowiązują p95 ≤ 150 ms, p99 ≤ 300 ms i maksimum ≤ 400 ms. Po 6337 cykli i 19 011 żądań na serię SETALL. Zero błędów kontroli i pominięć. Nie mierzono liczby jednoczesnych widzów ani wpływu HPA na decyzje.

## Czas decyzji w ms

| Cykle/s | A p95 | A p99 | A maks. | B p95 | B p99 | B maks. | A / B |
|---:|---:|---:|---:|---:|---:|---:|:---|
| 1 | 15.6 | 34.05 | 41.57 | 24.71 | 38.94 | 41.89 | OK / OK |
| 2 | 15.6 | 29.91 | 47.83 | 14.58 | 15.53 | 15.58 | OK / OK |
| 4 | 14.78 | 15.46 | 39.37 | 14.75 | 16.12 | 16.82 | OK / OK |
| 8 | 14.95 | 17.0 | 111.58 | 16.44 | 27.8 | 136.66 | OK / OK |
| 12 | 7.47 | 8.07 | 9.28 | 205.69 | 779.07 | 1413.46 | OK / FAIL |
| 16 | 7.31 | 8.37 | 20.64 | 9.17 | 154.04 | 414.44 | OK / FAIL |
| 24 | 7.7 | 8.5 | 16.11 | 7.77 | 9.04 | 15.43 | OK / OK |
| 32 | 7.61 | 9.9 | 41.08 | 7.65 | 9.29 | 17.87 | OK / OK |
| 48 | 6.49 | 7.47 | 21.64 | 6.55 | 7.56 | 16.73 | OK / OK |
| 64 | 6.22 | 7.36 | 32.63 | 6.05 | 6.89 | 9.15 | OK / OK |

## Diagnoza i ograniczenia

Pierwszy przebieg bez zmiany I/O miał 8/10 zaliczonych stopni. Osobny wolumen Docker dał 5/10. Powtórka na tej samej bazie zakończyła się przy 2 cyklach/s z p95 313,90 ms. Pierwsze uruchomienie na osobnej partycji nie wystartowało z pustym katalogiem danych. Po skopiowaniu plików Free test zatrzymał się przy 1 cyklu/s z p95 496,05 ms. Oba warianty eksperymentalne usunięto.

Dla A i B użyto PP_NESS_IO=direct oraz jednego checkpointu po imporcie. Sprawdzono przejście FILESYSTEMIO_OPTIONS z NONE na SETALL po restarcie jednorazowej bazy. Nie zmieniano trwałości COMMIT. W B przyrost czasu log file sync wyniósł 25,04 s, log file parallel write 16,07 s, a oczekiwań TX na blokady wierszy 0,22 s. Liczniki dotyczą całej instancji, mogą się nakładać. Nie dowodzą przyczyny pojedynczego skoku. Następna próba powinna skorelować czas COMMIT i oczekiwanie na połączenie z czasem decyzji oraz opóźnieniami dysku w tych samych przedziałach. Pozostawić progi i bramkę zatrzymania bez zmian.

## Księga i API

Każda seria A i B zakończyła się 63 919 zwolnieniami i 12 obciążeniami łącznie 240 000 mikro-PLN w całej bazie. Bez aktywnych blokad i nowych obciążeń. Następnie proces zwolnił 129 dodatkowych wygasłych rezerwacji z zerowym obciążeniem. Raport jednej badanej kampanii miał 64 051 zgodnych rozliczeń, w tym 4 obciążenia na 80 000 mikro-PLN. Rewizja aktualna, różnic 0. Test 100 konkurentów o ostatnie miejsce potwierdził jedną rezerwację i jeden wpis outbox.

- Mediana 11 odczytów tego samego wyniku przed i po zmianie SQL wyniosła 20,63 → 0,47 ms w A i 28,95 → 0,62 ms w B. Plan korzysta z AD_HOLD_BALANCE, selekcja także z AD_HOLD_CONTACTS oraz kluczy sald. Pełne przeliczenie działa w tle i podczas kontroli startowej.
- Pomiar HTTP na małych próbkach A/B wykazał po 2 SQL na raport, łącznie 0,31–0,89 ms, 155 B bez kompresji także dla gzip, no-store. Przy 16 równoległych odczytach i puli 6 maksymalne pobranie połączenia zajęło 116,37 oraz 123,37 ms. Pomiar obejmuje otwieranie połączeń.
- Review objęło m.in. autoryzację audytu, równoległe korekty, niepełne odtworzenie i utratę sygnału. Testy obejmują awarię publikacji, dwie repliki i ponowienie po zapisie. Przeszły quick, verify, kontrola profilu Kubernetes, 10 testów Oracle oraz osobny test asynchronicznego raportu. Panel i niezależne uzgodnienie klienta z #33 pozostają do odbioru.

Procedury w repozytorium znajdują się w docs/kube-d15.md, docs/load-d15.md, docs/ledger.md i docs/async-report.md. Bez PR, merge, wydatków i uruchomień produkcyjnych.
