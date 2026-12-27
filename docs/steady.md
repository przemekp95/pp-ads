# Lokalny test PP Ads i Stream z Oracle Free

Uruchamiaj na wydzielonym hoście z lokalnym Dockerem, k6, curl, OpenSSL, Pythonem 3 i wolnymi portami 24321, 24322 i 34321. Wymagane są lokalne obrazy aplikacji i gvenzl/oracle-free:23-slim-faststart. Wymagany Linux z cgroup v2 i minimum 37 GiB dostępnej pamięci. Skrypt tworzy sieć pp-steady500-ram. Aby zmienić podsieć, ustaw PP_STEADY_SUBNET. Sieć, porty i nazwy kontenerów muszą być wolne.

```bash
npm ci
npm run build
docker build -f infra/kubernetes/Dockerfile -t pp-ads:steady .
export PP_STEADY_IMAGE=pp-ads:steady PP_STEADY=dual-local PP_NESS_IO=direct
mkdir -p .local
bash tests/load/d15/steady.sh .local/first 500 60
bash tests/load/d15/steady.sh .local/next 500 60 --baseline .local/first/report.json
```

Każde uruchomienie tworzy nową bazę, dwie repliki Ads, jedną Stream i trzy kampanie syntetyczne. Skrypt używa oddzielnych haseł, portów dostępnych na loopback i tmpfs do 24 GiB. Baza i jej pliki mają łącznie limit 29 GiB bez swapu. Przy braku pamięci skrypt przerywa start. Po zatrzymaniu kontenera dane znikają. Wyniki tmpfs nie mierzą trwałości NVMe. Po zakończeniu skrypt zatrzymuje utworzone kontenery i usuwa sieć. Nie wykonuj skryptów steady-space.sql ani steady-seed.sql na innych bazach. PP_NESS_IO=direct włącza SETALL w tej instancji. Bez zmiennej obowiązuje konfiguracja obrazu. Nie porównuj różnych trybów, zasobów ani wersji środowiska jako jednego eksperymentu.

| Argumenty końcowe | Próba |
| --- | --- |
| 500 10 | krótka kontrola |
| 500 900 | 15 minut |
| 600 60 | 600 cykli/s i 1800 zdarzeń/s |
| 500 0 | 500 klientów jednocześnie, jedna kampania |
| 500 3600 | godzina |

## Wersja aplikacji i generator

Domyślnie `steady.sh` montuje katalog `dist` tylko do odczytu. Aby przetestować inną wersję, skopiuj jej gotowy katalog `dist` do `.local/steady-dist` i ustaw `PP_STEADY_BUILD=steady`. Sprawdź, czy istnieje plik `.local/steady-dist/apps/api/main.js`. Nie kompiluj aplikacji w trakcie próby.

W próbie czasowej pierwszy argument po ścieżce wyników określa liczbę cykli na sekundę. Skrypt `steady.sh` ustawia `PP_STEADY_TMPFS=1`, więc k6 rezerwuje 640 wirtualnych użytkowników (VU). Zapas na rozruch nie zmienia tempa ani progu zera pominięć. Porównuj wyłącznie wyniki z taką samą liczbą VU. W wariancie `external` bez tej flagi `steady.py` rezerwuje 96 VU. W próbie jednoczesnej (`500 0`) każdy z 500 VU wykonuje jedną iterację.

Przed porównaniem wyników sprawdź rewizję aplikacji i obciążenie hosta. Raport zapisuje profil, tryb I/O, rodzaj pamięci, liczbę VU i wariant kompilacji. Zarówno `--baseline`, jak i `--previous` wymagają zgodności tych ustawień. Po próbie `receipt-plan.sql` sprawdza użycie indeksów `AD_HOLD_BALANCE` i `AD_HOLD_EVENT_KEY`.

## Przebieg i wyniki

Każdy cykl obejmuje wydanie biletu, decyzję, potwierdzenie i powtórzenie potwierdzenia. Rezerwacja, potwierdzenie i wpis rozliczeniowy tworzą trzy zdarzenia. W próbie ciągłej każda z trzech pozycji ma osobną kampanię. Pełny przebieg obejmuje zimny start. Wynik nie opisuje skali wielotysięcznego katalogu kampanii ani odtwarzania wideo. Cache filmu nie obsługuje wystawiania biletów.

Kod wyjścia różny od zera oznacza problem wykonania lub niezaliczony próg. Wymagamy pełnej liczby cykli (k6 może zaplanować jeden dodatkowy na granicy), 100% poprawnych kontroli, braku pominięć, błędów i zaległych zdarzeń. Limity czasu decyzji wynoszą 150 ms dla p95, 300 ms dla p99 oraz 400 ms maksymalnie. Opcjonalny argument --baseline wskazuje zaliczony raport z tym samym obciążeniem. Dla --baseline wymagany jest także plik passed utworzony po udanym audycie. Argument --previous zamiast --baseline pozwala obliczyć różnice p95, liczby potwierdzeń oraz przetworzonych zdarzeń względem poprzedniej próby, również niezaliczonej, bez zmiany progów. Oba tryby wymagają zgodnego PP_NESS_IO. Wzrost p95 dla --baseline powyżej 10% również odrzuca wynik. To robocza tolerancja. Przy wyborze wzorca zweryfikuj także zgodność środowiska, kod wyjścia całego skryptu i powtarzalność.

- report.json zawiera ocenę k6 i zmiany w outboxie. Metryka events obejmuje przyrost statusu done do pierwszego odczytu po teście. Nie służy do ustalania minimum sekundowego.
- rates.txt zawiera liczbę pełnych sekund pomiędzy pierwszą i ostatnią rezerwacją, średnią i minimum rezerwacji/s, liczbę sekund od 500 rezerwacji, średnią i minimum pokwitowań/s oraz liczby sekund od 1000 i od 1800 pokwitowań. Zlicza też puste sekundy wewnątrz tego zakresu. Przy krótkim impulsie zakres może być pusty.
- Konsola podaje osobno wyniki planów i zgodności księgi zdarzeń po oczekiwaniu na wygaśnięcie rezerwacji. Nieudana próba nie staje się zaliczona po opróżnieniu kolejki. Zachowuj wyniki lokalnie.
- Zasady monitoringu opisano w [instrukcji alertów](../infra/observability/outbox.md). Odświeżanie [agregatów](rollups.md) ma osobny proces. Test nie uruchamia go w tle.

## Zaległa kolejka

Proces pobiera 96 wierszy z blokadą SKIP LOCKED. Indeks funkcyjny AD_EVENT_READY zachowuje kolejność czasu pracy, utworzenia i identyfikatora. Zakończone i martwe zdarzenia mają trzy puste klucze i wypadają z indeksu. Warunek wymagalności nadal sprawdza następny termin lub wygaśnięcie dzierżawy według czasu Oracle. Założenie indeksu wymaga miejsca i czasu na przeczytanie tabeli podczas migracji. Przy wycofaniu najpierw przywróć poprzednią wersję workerów, następnie usuń sam indeks w oknie serwisowym.

Uruchom `node --import tsx tests/outbox-backlog.mjs` na lokalnym Dockerze. Na oddzielnej instancji test porównuje pierwszą partię z 154158 otwartych pozycji z pierwotnym zapytaniem, sprawdza plan i pokazuje czas pobrania. Nie mierzy zapisu historii, pokwitowań ani tempa opróżniania całej kolejki. Po kompilacji `node tests/events-oracle.mjs` obejmuje także ścieżki ponowień i potwierdzania.

## Diagnostyka przestojów

Pole oracle_waits w report.json pokazuje przyrost liczników Oracle w badanym oknie dla log file sync (commit), blokad wierszy TX (lock), braku wolnych buforów (buffer) oraz oczekiwania na przydział procesora (cpu). waits to liczba oczekiwań, mean_ms to ich średni czas w milisekundach, a over_128ms sumuje koszyki histogramu o górnej granicy powyżej 128 ms. Wartość null oznacza brak oczekiwań. Są to statystyki całej instancji testowej. Jedno żądanie może generować wiele oczekiwań. Sumy równoległych sesji mogą przekraczać długość próby. Nie utożsamiaj czasu log file sync z czasem samego urządzenia.

## Grupowanie potwierdzeń

Ustaw PP_GROUP_CONFIRM=1 na obu replikach Ads lub przed uruchomieniem steady.sh, aby włączyć eksperyment. Domyślnie pozostaje wyłączony. Zapisz tryb razem z wynikiem próby. Porównuj te same ustawienia IO, liczbę replik, obciążenie i stan początkowy. Pole user_commits w report.json to przyrost licznika Oracle dla całej bazy testowej, z uwzględnieniem pracy w tle. Dziel go przez liczbę potwierdzeń. Osobno porównaj liczbę i czas oczekiwań TX. Liczba log file sync nie jest liczbą zatwierdzeń.

Po sprawdzeniu podpisu i odczycie decyzji replika zwalnia połączenie. Grupuje do ośmiu nowych potwierdzeń tej samej kampanii w oknie 15 ms. Wspólna transakcja utrzymuje blokadę tej kampanii od pierwszego zapisu do zatwierdzenia. Dla każdej pozycji Oracle ponownie sprawdza stan i czas. Rezerwacja, zwolnienie i odczyt już zatwierdzonego wyniku pozostają niezależne.

Żądanie oczekujące w pamięci nie otrzymuje potwierdzenia. Dopiero po zwykłym commit aplikacja odczytuje pokwitowanie. Błąd w grupie pozwala na osobne próby po udanym rollback. Przy nieznanym wyniku commit aplikacja zwraca błąd bez automatycznego powtórzenia grupy. Klient powinien ponowić ten sam podpisany identyfikator wystąpienia w okresie jego ważności. Po wyłączeniu flagi uruchom ponownie repliki po obsłużeniu aktywnych żądań. Schemat i ustawienia trwałości pozostają bez zmian.

## Eksperyment z pulami rezerwacji

Wyłącznie dla nowej, jednorazowej bazy steady.sh. Ustaw PP_POOL_TEST=1 i PP_GROUP_CONFIRM=1. Tryb wymaga profilu local oraz PP_PROOF=1. Bez flagi obowiązuje zwykły wybór kampanii. Nie używaj na bazie z istniejącymi kampaniami.

Każda z trzech syntetycznych kampanii ma 8, 16 lub 32 identyfikatory według PP_POOL_COUNT (domyślnie 8). Pierwsze 34 znaki identyfikują grupę, dwie ostatnie cyfry to numer puli. Wspólny limit 10 000 000 000 mikrojednostek jest sumą równych przydziałów po 10 000 000 000 / PP_POOL_COUNT. Dzienny limit jest taki sam. Trigger blokuje modyfikację głów kampanii w tej bazie. Zarezerwowane środki i wydatki obciążają tę samą pulę. Nie ma pożyczania między pulami, więc pełna pula może odmówić emisji mimo wolnego budżetu w innej puli.

Pierwszy bajt SHA-256 identyfikatora sesji modulo PP_POOL_COUNT wyznacza pulę na obu replikach. Podpowiedź wyboru uwzględnia numer puli. Blokada, księga, zdarzenie wyczerpania i odpowiedź HTTP dotyczą identyfikatora puli. Nie jest to migracja publicznych identyfikatorów ani obsługa edytowalnych kampanii. Stan grupy sprawdza pool-audit.sql. Skrypt agreguje rezerwacje i obciążenia osobno przed połączeniem, żeby nie mnożyć kwot. Po próbie usuń jednorazową bazę zgodnie z mechanizmem steady.sh.

Dla 60 sekund z PP_POOL_TEST=1 skrypt zapisuje obok katalogu wyników .hosts (repliki) i .waits (Oracle). Parametr obciążenia może wynosić 500, 550 lub 600. Użyj nowej ścieżki dla każdej próby. Przez 62 sekundy obserwator po każdym odczycie czeka 25 ms. Wiersz zawiera czas, SID i SERIAL# oczekującego, SQL_ID, numer obiektu, SID i SERIAL# blokującego, bieżący i poprzedni SQL_ID blokującego, zdarzenie, stan i host. Na końcu są słowniki obj i sql. Identyfikatory są lokalne dla instancji. Próbki mogą pomijać krótkie blokady i wielokrotnie ujmować długie. Bieżące polecenie blokującego może być inne niż polecenie zakładające blokadę. Pliki diagnostyczne pozostaw lokalnie.
