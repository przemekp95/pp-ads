# Test decyzji reklamowych przez ClusterIP

Tylko lokalny D0 Development. Wykonuj na jednorazowej VM pp-hpa z [profilu K3s](kube-d15.md), w przestrzeni pp-d15, jako lab. Potrzebne są działające Metrics Server, HPA Ads i Stream, Python 3 i lokalna kopia k6. Nie publikuj portów. Generator działa na węźle VM. Wchodzi przez dwa adresy Service, omija ingress i nie używa port-forward. Odpowiedzi na wywołania POST zależą od poprawności Host i Origin. Opcja hosts w k6 zmienia tylko adres połączenia.

## Przygotowanie

1. Użyj świeżego Oracle Free i syntetycznych mediów. Przywracanie innej kopii lub usuwanie starych kampanii nie jest częścią testu. Na pustym schemacie Ads utwórz trzy kampanie z sekcji kampanii tests/ness-seed.mjs przez lokalne API w podzie Ads. Sprawdź zatwierdzenie i start. Wymagane są PP Stream, orbita, science, trzy pozycje, VP9, szybkie tempo i budżet 20 mln mikro-PLN każdej kampanii. Dane dostępowe pozostają w podzie.
2. Przed serią wykonaj jeden cykl kontekstu, decyzji i zwolnienia dla pre-roll. W próbie z historią dołożono 57 560 syntetycznych zwolnień do tej samej wersji kampanii zapytaniami z tests/load/d15/steps-seed.mjs, zebrano statystyki skryptem scripts/ledger-stats.sql i wykonano pojedynczy checkpoint w tej bazie. Sam steps-seed.mjs jest przeznaczony dla profilu Ness z 34 początkowymi wpisami. Nie wyłączaj jego zabezpieczeń. Do porównań zapisuj liczność przed każdą serią.
3. Porównanie FILESYSTEMIO_OPTIONS wymaga okna bez ruchu. Wyłącznie w jednorazowym kontenerze pp-demo sprawdź SHOW PARAMETER filesystemio_options. Z sesji SQL*Plus SYSDBA w CDB ustaw ALTER SYSTEM SET filesystemio_options='SETALL' SCOPE=SPFILE, wykonaj SHUTDOWN IMMEDIATE, STARTUP i sprawdź parametr oraz otwarcie FREEPDB1 w READ WRITE. Nie zmieniaj COMMIT_WAIT. Po restarcie wymień pody API przez rolling update i sprawdź sondy oraz kontrolny cykl. Przy wycofaniu odtwórz poprzednią wartość i wykonaj tę samą procedurę. Sam restart bazy uniemożliwia przypisanie całego wyniku wyłącznie temu parametrowi.
4. Opcjonalny obraz diagnostyczny Ads powinien zawierać tests/load/d15/oracle-probe.mjs w /app oraz NODE_OPTIONS=--import=/app/oracle-probe.mjs i PP_K6_TIMING=1. Skrypt nie jest częścią standardowego startu. Przechwytuje wywołania sterownika w procesie testowym. Wykonuje pomiary od wejścia żądania do końca odpowiedzi. Każdy rekord rozróżnia pod i lokalny numer żądania przy odczycie przez kubectl logs --prefix. Zapisuje liczby, stan i typ operacji, bez parametrów biznesowych. Usuń obraz diagnostyczny z Deployment po pomiarze. Zwykła wersja nie generuje tych wpisów.
5. Przygotuj na VM pliki endurance.js, steps.js, kube-steps.js, kube-steps.sh i kube_summary.py z tests/load/d15 w jednym katalogu. Sprawdź polecenia z katalogu skryptów.

```sh
sudo -n k3s kubectl -n pp-d15 get pods,hpa,svc
sudo -n k3s kubectl -n pp-d15 top pods
PP_K6_TRACE=1 bash kube-steps.sh seria-a
```

Dodatkowy argument, np. 12, wybiera pojedynczy stopień. Przy braku obrazu diagnostycznego pomiń PP_K6_TRACE. Każda seria wymaga nowego katalogu. Pliki wynikowe trzymaj prywatnie. Po przerwaniu sprawdź stan rezerwacji i porównaj księgę z raportem po opróżnieniu kolejki. Nie wznawiaj tego samego katalogu.

## Ocena

Zachowaj progi z [profilu Ness](load-d15.md). summary.txt podaje cel, kod k6, cykle, błędy kontroli, pominięcia, p50, p95, p99, maksimum w ms oraz granice uruchomienia w UTC. Czas końca może obejmować oczekiwanie na kolejny odczyt procesu. Brakująca kontrola, żądanie, cykl, błąd HTTP, pominięcie lub przekroczenie progów p95 150 ms, p99 300 ms albo maksimum 400 ms zatrzymują kolejne stopnie. Wymagaj trzech poprawnych wywołań na cykl oraz zerowego przyrostu obciążeń. HPA może pozostać przy jednej replice, jeśli usługa nie osiąga progu CPU. Sprawdzaj liczbę gotowych podów i faktyczne wywołania w logach. Pod usunięty podczas skalowania może nie mieć dostępnych logów. Porównaj liczbę wpisów z liczbą żądań przed użyciem statystyk. Dane z k6 obejmują cały ruch testowy.

Porównuj narastające liczniki V$SYSTEM_EVENT przed i po próbie w obrębie tego samego startu instancji. Próbki /sys/block urządzenia hosta obejmują wszystkie procesy. Suma czasu operacji w oknie może przekroczyć długość okna. Współwystępowanie z wolnym COMMIT nie identyfikuje procesu odpowiedzialnego za obciążenie hosta.

## Zmiany w profilu diagnostycznym

Podczas obciążenia start kolejnej repliki może zbiegać się z zapisem kampanii. W Oracle Free samo CREATE TABLE IF NOT EXISTS dla istniejącej tabeli z FK próbowało zablokować HOUSE_CAMPAIGN. Start sprawdza istniejące obiekty w USER_OBJECTS i kolumnę TENANT_ID w USER_TAB_COLUMNS przed DDL. Zachowano sprawdzenie stanu triggerów i odbudowę sald. Test równoległej transakcji znajduje się w tests/balances-oracle.mjs. Pierwszą instalację i odtwarzanie wykonuj bez ruchu. Zmiany DDL istniejących obiektów nadal wymagają osobnej migracji.

W próbie z osobnym obrazem RAW zakończono pracę wyłącznie własnej VM, zachowano oryginał qcow2 i utworzono kopię przez qemu-img convert -f qcow2 -O raw -o preallocation=falloc. Zmieniono parametry dysku na format=raw,cache=none,aio=native, pozostawiając izolację sieci. Po ponownym starcie K3s poczekaj na gotowość API, Oracle i obu Deploymentów. Oracle w tej VM był ulotny, więc próba wymagała ponownego zasilenia. Nie uruchamiaj dwóch kopii klastra jednocześnie.

W tej kopii do dwóch grup po 10 MiB dodano trzy nowe grupy redo po 256 MiB (3, 4, 5), po czym wykonano ALTER SYSTEM SWITCH LOGFILE i ALTER SYSTEM CHECKPOINT. Weryfikuj GROUP#, BYTES i STATUS z V$LOG, wolne miejsce i brak plików o używanych nazwach przed zmianą. Zmiana dotyczy tylko testowej bazy i odsuwa kolejną zmianę grupy. Nie podnosi trwałej wydajności nośnika. Nie usuwać aktywnej grupy. Wycofanie profilu przez zamknięcie jednorazowej VM i powrót do oryginału, bez przenoszenia danych syntetycznych. Dla wdrożenia trwałego konieczny byłby osobny projekt rotacji i odtwarzania.

[Wyniki pomiarów i decyzje po testach](kube-steps-results.md)

## Pojedynczy wyższy stopień

Na prywatnej VM opisanej powyżej wybierz pojedynczą całkowitą stawkę od 65 do 500 cykli/s. Domyślna seria wciąż kończy się na 64. Przykład po przygotowaniu środowiska i sprawdzeniu niższego stopnia na tym samym obrazie

```bash
PP_VUS=64 bash kube-steps.sh proba-192 192
```

Każdy stopień trwa 30 s. Dostępne są 24 VU (domyślnie) i 64 VU. Porównuj serie z tą samą liczbą VU, stanem HPA i historią. Nie powtarzaj w pętli. Kod niezerowy oznacza koniec eskalacji. Zachowaj status i JSON także po przerwaniu. Odczytaj iteration_duration, vus, vus_max, pominięcia i liczbę kontroli. Każdy cykl to trzy żądania. Zweryfikuj różnicę liczników rezerwacji i zwolnień przed i po próbie. Po przerwaniu sprawdź ponownie po upływie TTL i cyklu wygaszania. Dodatkowe zwolnienia nie zmieniają nieudanego wyniku k6.

[Porównanie stałej liczby replik z HPA przy potwierdzaniu i ponawianiu emisji](kube-settle.md)
