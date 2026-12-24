# Ness • #62 • powtórzenie K3s z 24 grudnia 2026

**Bramka niezaliczona.** Wspólny host z równoległymi kompilacjami. Prywatna VM pp-hpa, syntetyczny Oracle Free, aktywny [profil izolacji I/O](io-isolation.md), k6 2.0.0, dwa ClusterIP, HPA. Obrazy pp-ads:replica-d4d460cc i pp-stream:hpa-0fa25a57. Nie ustalono zgodności obrazów z bieżącym HEAD. Skrypty stopni, walidatora i cyklu w pierwszej serii zgodne bajtowo z aa07cf8. W powtórce dodano obsługę długości testu w walidatorze, bez zmiany stopni ani progów. Pierwsze wywołanie bez k6 w PATH nie wysłało ruchu.

## Decyzja w milisekundach

[Procedura stopni](kube-steps.md) przewiduje 24 VU i 30 s na każdy poziom. Celem jest p95 ≤ 150 ms, p99 ≤ 300 ms, maksimum ≤ 400 ms. Powyżej 300 ms p95 procedura dodatkowo zatrzymuje eskalację. Każdy cykl obejmuje kontekst, decyzję i zwolnienie.

| UTC | Seria | Cykle/s | Cykle | p50 | p95 | p99 | Maks. | Wynik |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 07:12:59 | A | 1 | 31 | 8,96 | 369,18 | 584,59 | 612,80 | STOP |
| 07:14:20 | B | 1 | 31 | 9,02 | 25,02 | 53,70 | 60,26 | OK |
| 07:14:54 | B | 2 | 60 | 190,48 | 1001,74 | 1256,83 | 1509,22 | STOP |

We wszystkich trzech oknach zero błędów kontroli i pominięć. Przed B i po B liczby zwolnień z odpowiadającym zapisem zerowego obciążenia wynosiły 77 055 i 77 146. Pokryły wszystkie wiersze rezerwacji i rozliczeń. Brak niezależnego pomiaru stanu bezpośrednio przed A.

W oknie B przybyło 232 oczekiwań log file sync (45,650 s), 211 log file parallel write (24,335 s) i 6 enq TX row lock contention (9,847 ms). Liczniki dotyczą całej instancji, czasy nakładają się. W planach Oracle widoczne AD_HOLD_CONTACTS, AD_HOLD_BALANCE i AD_HOLD_DUE. Wyniki są zgodne z [wcześniejszą obserwacją wolnego COMMIT](kube-steps-results.md). Bez sondy sterownika nie można przypisać konkretnej decyzji czasu SQL, pobrania połączenia ani zapisu redo. Nie osłabiać trwałości COMMIT. Kolejne porównanie wymaga spokojnego hosta, tych samych obrazów i początkowej historii, a następnie kontrolowanego obciążenia I/O przy równoczesnej obserwacji LGWR.

## Krótki profil K3s

Na tej samej jednorazowej VM z aktywnym profilem I/O i wyłącznie zwolnieniami w historii umieść w jednym katalogu pliki z tests/load/d15 wymienione poniżej. Wymagane są wyłączność zapisu, lokalny k6 w PATH, Python 3, sudo bez interakcji dla k3s i ionice oraz SQL*Plus w pp-demo. Zachowaj wyniki prywatnie.

- endurance.js, steps.js, kube-steps.js, kube-soak.js
- io-check.sh, kube_summary.py, kube-soak.sh

Uruchom `bash kube-soak.sh trial` z nowym katalogiem wynikowym. Skrypt nie tworzy ani nie usuwa kampanii. Stałe 4 cykle/s, 8 VU, maksymalnie 60 s obciążenia. Progi opóźnień bez zmian. Porównaj stan podów przed i po, liczniki oczekiwań, identyfikator startu Oracle i presję I/O. Plik status musi zawierać 0. Brak pliku nie oznacza sukcesu. Skrypt wymaga 240 lub 241 cykli, trzech kontroli i żądań na cykl, zerowych błędów i pominięć oraz zgodnego przyrostu zwolnień po 10 s na opróżnienie kolejki. Brak metryki pominięć blokuje zaliczenie.

Wcześniejszą próbę przerwano o 08:02:47 UTC po timeoutach. 11 262 cykle, 17 błędów HTTP, 26 pominięć, p95 239,70 ms, p99 866,76 ms, maksimum 2001,13 ms. 88 408 rezerwacji i tyle samo dopasowanych zwolnień z zerowym obciążeniem. Próbę uruchomiono o 07:15:45 UTC z 77 146 zwolnieniami. Na starcie PSI I/O full avg60 wynosiło 11,06% na hoście i 5,33% w VM. O 07:16:23 UTC k6 zgłosił wyczerpanie 8 VU i timeouty decyzji oraz zwolnienia. Tym samym próba nie spełnia warunku braku błędów. Profil nie obejmuje JMeter, odtwarzacza HLS ani płatnych emisji. Zobacz [archiwalny wynik](ness-duration.md). Długie uruchomienia wyłączone.

Po review skrypt dodatkowo sprawdza cel obu HPA. Gdy stan księgi po 10 s jest niespójny, zapisuje drugi odczyt po kolejnych 60 s w plikach expired.*. Pozwala to odróżnić opóźnienie wygaszenia od dłuższej rozbieżności. Pierwszy wynik pozostaje negatywny. Zmiana dotyczy kolejnych uruchomień. Próbę rozpoczętą o 07:15 uruchomiono przed zmianą.

## Otwarcie sesji w PP Ads

W lokalnym teście wariantów `node --import tsx tests/ness-pool.mjs` uruchamia Oracle Free na losowym porcie, porównuje cztery nowe pule w kolejności A B B A. Każda próba to 16 równoległych operacji po dwa SELECT 1, potem powtórzenie. Mierzymy wyłącznie oczekiwanie na połączenie. Limit 6 sesji pozostaje bez zmian.

| Profil | Start puli w ms | Maks. pierwsza seria w ms | Maks. druga seria w ms |
| --- | ---: | ---: | ---: |
| A · min 1 | 0,69 | 228,76 | 1,71 |
| B · min 6 i pobranie wszystkich przed startem | 136,53 | 1,95 | 2,07 |
| B | 127,25 | 2,42 | 1,26 |
| A | 0,58 | 133,51 | 1,70 |

Samo ustawienie min 6 w pierwszym eksperymencie dawało zero otwartych sesji natychmiast po createPool i do 140,31 ms przy pierwszym pobraniu. Dlatego dedykowany proces Ads czeka na wszystkie sesje przed nasłuchem. Przy awarii zwalnia pobrane sesje i nie zgłasza gotowości. Dwie repliki Ads utrzymają 12 sesji, dodatkowa podczas aktualizacji może chwilowo podnieść tę liczbę do 18. Stream i inne procesy mają osobne pule. Wariant wspólnego demo zachowuje min 1. Wycofanie przez powrót do poprzedniego obrazu. Nie zmieniono trwałości zapisu ani progów. Przerwana próba korzystała z wcześniejszego obrazu.

## Kolejne stopnie i poprawka zapisu rezerwacji · 24.12.2026 UTC

W prywatnym K3s przez oba ClusterIP wykonano 30 s na stopień z 24 VU. HPA Ads odnotował 1 i 2 repliki, Stream jedną. Obraz Ads ness-ca9d76d, dotychczasowy Stream hpa-0fa25a57. Wszystkie 6337 cykli zakończone, brak błędów i pominięć. Stan księgi wzrósł z 88 408 do 94 745 uzgodnionych zwolnień za zero. Oddzielny przebieg na obrazie p62-b27dc937f4 zawierał skompilowany moduł rezerwacji na tej samej bazie obrazu Ads i nowy walidator. Dwie repliki Ads, 1921 cykli, zero błędów i pominięć, stan 96 666. Po próbach przywrócono obraz replica-d4d460cc w VM.

| Ads | Cykle/s | Cykle | p50 ms | p95 ms | p99 ms | Maks. ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ca9d76d | 1 | 30 | 17.57 | 56.44 | 174.19 | 219.19 |
| ca9d76d | 2 | 60 | 10.19 | 19.56 | 32.26 | 46.08 |
| ca9d76d | 4 | 121 | 9.87 | 17.62 | 18.86 | 129.63 |
| ca9d76d | 8 | 241 | 9.37 | 16.92 | 17.7 | 18.7 |
| ca9d76d | 12 | 361 | 8.57 | 10.51 | 14.21 | 126.88 |
| ca9d76d | 16 | 480 | 8.68 | 11.3 | 12.88 | 22.68 |
| ca9d76d | 24 | 721 | 8.52 | 10.02 | 11.39 | 13.76 |
| ca9d76d | 32 | 961 | 8.0 | 9.77 | 10.62 | 18.04 |
| ca9d76d | 48 | 1441 | 7.72 | 9.71 | 11.61 | 26.05 |
| ca9d76d | 64 | 1921 | 7.44 | 11.16 | 31.88 | 59.67 |
| p62-b27dc937f4 | 64 | 1921 | 7.44 | 9.52 | 10.89 | 42.92 |

W nowej wersji jeden blok PL/SQL zapisuje AD_HOLD i AD_OUTBOX przed COMMIT. Wymuszenie błędu drugiego zapisu wycofało decyzję. Uruchom po buildzie i przygotowaniu syntetycznych mediów przez `node tests/reservations.mjs --isolated`. Test z jednorazową bazą potwierdza jedno zdarzenie przy 100 konkurentach. Dla 1 i 8 kampanii odpowiednio 2,47 i 4,05 ms w 7 wywołaniach sterownika (wcześniej 8). Nie zmniejszono liczby operacji biznesowych. W drugiej próbie z 4 sesjami i 100 równoległymi żądaniami p95 oczekiwania na sesję wyniosło 133,45 ms. To inny profil od 6 przygotowanych sesji Ads.

Podczas 30 s próby po zmianie oraz sąsiednich odczytów, 3881 oczekiwań log file sync trwało łącznie 5,946 s, 3890 log file parallel write 5,747 s, 27 oczekiwań na blokady TX 0,118 s. Czasy całej instancji nakładają się. V$SQL_PLAN pokazał skany zakresowe AD_HOLD_CONTACTS, AD_HOLD_BALANCE i AD_HOLD_DUE. Pojedyncza para prób przy innym stanie historii, HPA i I/O nie dowodzi usunięcia skoków redo. Zachowano trwałość zapisu i progi. Bramka produkcyjna #62 otwarta.

Walidatory obu środowisk sprawdzają kompletność oraz p95 ≤ 150, p99 ≤ 300, maksimum ≤ 400 ms. Kod generatora trafia do pliku statusu przed oceną JSON. Test ujemny 10 s z brakującym identyfikatorem kampanii w obu odpowiedziach wcześniej przeszedł 123 kontrole. Po poprawce k6 przerwał próbę z kodem 99. JMeter zatrzymuje test po błędzie próbki, Chromium przerywa serię po pierwszym nieudanym seansie.
