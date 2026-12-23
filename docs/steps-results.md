# PP Ads i PP Stream • ponowne próby k6, 23.12.2026

Późniejsze próby z przyrostowym saldem opisano w [wynikach HPA i Oracle](hpa-balances.md).

Lokalne Oracle Free, po jednym procesie Ads i Stream, 24 wirtualnych klientów. 30 sekund na stopień. Każdy cykl to trzy POST (kontekst, decyzja i zwolnienie). Bez automatycznego skalowania, rzeczywistych płatności i kosztów infrastruktury. Dane syntetyczne. Kryterium dotyczy czasu decyzji, nie czasu całego cyklu. Obowiązują p95 ≤ 150 ms, p99 ≤ 300 ms, maksimum ≤ 400 ms, brak błędów i pominięć. Wysokie stopnie trwają krótko. Nie potwierdzają trwałej pojemności ani liczby widzów. Test nie zastępuje kryteriów #62 ani poprzedniej próby 2 h.

## Interpretacja

- Poprzednio przy 4 cyklach/s pojawiały się EOF. W osobnej reprodukcji połączenia wracały w okolicy zamknięcia przez Node. Przed zmianą 17 błędów na 72 żądania, po zwiększeniu lokalnego keep-alive do 30 sekund wszystkie 72 przeszły. Bez ponawiania POST.
- Pierwsze dwa warianty na historii dołożonej po uruchomieniu aplikacji miały niekorzystny plan. W diagnostyce mediana 11 wykonań identycznej logiki z przygotowanym wcześniej planem wyniosła 48,21 ms, po ponownym przygotowaniu 17,23 ms. Odrzucono stałe wymuszanie hash join. Odczyt stanu po PK i pełne uzgodnienie są jednym zapytaniem. Po masowym imporcie zbieramy statystyki. Samo odświeżenie nie gwarantuje stabilności.
- Przed przeniesieniem raportowania poza blokadę w powtórzeniu ze statystykami zarejestrowano 11 431 oczekiwań TX row lock contention. Po zmianie w kolejnej serii 6. To odczyty licznika całej jednorazowej instancji na koniec różnych prób. Nie porównywać ich jak kontrolowanego testu jednego żądania. Dane pokazują spadek konfliktów. Pełny agregat nadal czyta historię, a trwały COMMIT zależy od czasu zapisu.
- Zatwierdzenie obejmuje zmianę rezerwacji i rozliczenie. Kolejny odczyt widzi również nowsze zatwierdzone zdarzenia. Utrata raportu po zapisie i ponowienie tej samej operacji dały jeden wpis i duplicate=true. W osobnej próbie 100 równoległych decyzji o ostatnim miejscu dało jedną rezerwację i jeden wpis outbox.
- Rozważyć utrzymywane transakcyjnie sumy i asynchroniczne projekcje panelu po zdefiniowaniu świeżości oraz procedury odbudowy. Pełne uzgadnianie dla pola reconciled zachowano. Paginacja pojedynczego salda, cache decyzji i zwiększanie liczby klientów generatora nie rozwiązują konfliktów blokad.

## Wyniki poszczególnych prób

Każdy przebieg rozpoczęto na osobnej instancji z 57 582 zwolnieniami (w tym 57 560 wierszy przygotowanej historii) i 12 obciążeniami. Wymaga to procedury z docs/load-d15.md. Poprzednie wydanie miało historię z rzeczywistej próby dwugodzinnej, więc porównanie obciążenia nie jest ścisłym pomiarem przyspieszenia.

### 6. Wersja końcowa z zegarem Oracle także przed blokadą

| Cel/s | Cykle | Błędy kontroli | Pominięte | p50 ms | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 31 | 0 | 0 | 15.61 | 201.74 | 275.38 | 306.06 | NIE |
| 2 | 60 | 0 | 0 | 15.8 | 298.94 | 489.72 | 647.53 | NIE |
| 4 | 121 | 0 | 0 | 8.56 | 15.37 | 15.89 | 15.95 | OK |
| 8 | 240 | 0 | 0 | 7.85 | 15.58 | 21.78 | 54.53 | OK |
| 12 | 361 | 0 | 0 | 6.25 | 7.52 | 8.62 | 14.36 | OK |
| 16 | 481 | 0 | 0 | 6.08 | 7.22 | 8.19 | 11.77 | OK |
| 24 | 721 | 0 | 0 | 5.97 | 13.58 | 27.08 | 58.32 | OK |
| 32 | 961 | 0 | 0 | 6.48 | 9.16 | 106.67 | 400.77 | NIE |
| 48 | 1440 | 0 | 0 | 6.13 | 8.04 | 9.35 | 11.42 | OK |
| 64 | 1921 | 0 | 0 | 4.87 | 6.28 | 7.22 | 22.7 | OK |

Oracle potwierdził 6337 nowych zwolnień, zero nowych obciążeń, zero otwartych pozycji i brak różnic kwot.

### 5. COMMIT przed odczytem raportu

| Cel/s | Cykle | Błędy kontroli | Pominięte | p50 ms | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 31 | 0 | 0 | 13.61 | 186.48 | 258.39 | 282.06 | NIE |
| 2 | 61 | 0 | 0 | 7.55 | 15.22 | 15.4 | 15.49 | OK |
| 4 | 121 | 0 | 0 | 7.32 | 15.58 | 16.25 | 21.88 | OK |
| 8 | 240 | 0 | 0 | 8.39 | 29.46 | 886.04 | 1159.26 | NIE |
| 12 | 360 | 0 | 0 | 6.31 | 7.95 | 9.32 | 11.4 | OK |
| 16 | 480 | 0 | 0 | 5.91 | 7.3 | 8.37 | 14.64 | OK |
| 24 | 721 | 0 | 0 | 5.66 | 6.81 | 8.02 | 25.83 | OK |
| 32 | 961 | 0 | 0 | 5.5 | 7.09 | 8.63 | 27.04 | OK |
| 48 | 1441 | 0 | 0 | 5.26 | 6.57 | 7.33 | 27.32 | OK |
| 64 | 1921 | 0 | 0 | 4.95 | 6.63 | 7.81 | 28.47 | OK |

Oracle potwierdził 6337 nowych zwolnień, zero nowych obciążeń, zero otwartych pozycji i brak różnic kwot.

### 4. Statystyki po imporcie, powtórzenie

| Cel/s | Cykle | Błędy kontroli | Pominięte | p50 ms | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 30 | 0 | 0 | 7.84 | 15.53 | 19.64 | 21.29 | OK |
| 2 | 60 | 0 | 0 | 7.1 | 15.17 | 43.34 | 83.75 | OK |
| 4 | 121 | 0 | 0 | 13.05 | 15.38 | 17.97 | 59.93 | OK |
| 8 | 241 | 0 | 0 | 7.52 | 141.23 | 275.46 | 384.8 | OK |
| 12 | 361 | 0 | 0 | 6.32 | 61.67 | 98.77 | 153.43 | OK |
| 16 | 481 | 0 | 0 | 5.87 | 7.43 | 8.23 | 24.52 | OK |
| 24 | 721 | 0 | 0 | 5.64 | 7.33 | 8.46 | 23.04 | OK |
| 32 | 961 | 0 | 0 | 4.73 | 6.15 | 6.99 | 14.28 | OK |
| 48 | 1411 | 0 | 30 | 161.8 | 286.28 | 309.97 | 336.32 | NIE |

Oracle potwierdził 4387 nowych zwolnień, zero nowych obciążeń, zero otwartych pozycji i brak różnic kwot.

### 3. Statystyki po imporcie, pierwsza próba

| Cel/s | Cykle | Błędy kontroli | Pominięte | p50 ms | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 30 | 0 | 0 | 18.05 | 195.71 | 218.62 | 221.98 | NIE |
| 2 | 61 | 0 | 0 | 22.58 | 324.88 | 604.02 | 636.46 | NIE |

Oracle potwierdził 91 nowych zwolnień, zero nowych obciążeń, zero otwartych pozycji i brak różnic kwot.

### 2. Osobny odczyt stanu po kluczu

| Cel/s | Cykle | Błędy kontroli | Pominięte | p50 ms | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 30 | 0 | 0 | 20.29 | 23.17 | 27.88 | 29.76 | OK |
| 2 | 60 | 0 | 0 | 14.76 | 22.02 | 22.37 | 22.49 | OK |
| 4 | 121 | 0 | 0 | 14.17 | 22.82 | 26.44 | 29.23 | OK |
| 8 | 240 | 0 | 0 | 13.52 | 15.5 | 16.41 | 18.64 | OK |
| 12 | 360 | 0 | 0 | 12.72 | 15.15 | 16.14 | 20.42 | OK |
| 16 | 481 | 0 | 0 | 11.74 | 14.31 | 20.86 | 25.99 | OK |
| 24 | 555 | 0 | 165 | 623.03 | 806.94 | 854.9 | 929.8 | NIE |

Oracle potwierdził 1847 nowych zwolnień, zero nowych obciążeń, zero otwartych pozycji i brak różnic kwot.

### 1. Pierwszy wariant SQL

| Cel/s | Cykle | Błędy kontroli | Pominięte | p50 ms | p95 ms | p99 ms | Maks. ms | Ocena |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 31 | 0 | 0 | 15.11 | 22.63 | 23.22 | 23.44 | OK |
| 2 | 61 | 0 | 0 | 19.34 | 22.19 | 23.24 | 23.29 | OK |
| 4 | 121 | 0 | 0 | 15.16 | 22.74 | 23.7 | 74.11 | OK |
| 8 | 241 | 0 | 0 | 13.37 | 15.5 | 17.01 | 23.41 | OK |
| 12 | 361 | 0 | 0 | 12.93 | 15.51 | 16.29 | 18.49 | OK |
| 16 | 480 | 0 | 0 | 12.26 | 17.41 | 26.81 | 36.57 | OK |
| 24 | 535 | 0 | 186 | 634.45 | 901.16 | 974.05 | 1039.43 | NIE |

Oracle potwierdził 1830 nowych zwolnień, zero nowych obciążeń, zero otwartych pozycji i brak różnic kwot.

## Dodatkowe kontrole wersji końcowej

Po zakończeniu ruchu dodano osobno 129 wygasłych rezerwacji, aby przekroczyć rozmiar jednej partii. Po 12 s wszystkie 129 miało jeden wpis released z zerowym obciążeniem. Plan wyszukiwania terminów zawierał INDEX RANGE SCAN AD_HOLD_DUE. Plan pełnego uzgodnienia nadal obejmuje historię. Potrzebny dalszy test długotrwały oraz profile wielu kampanii i replik.

Pomiary raportu dla małej i większej historii, następnie 16 równoległych odczytów, w jednostkach bajtów i milisekund. W obu wariantach serwer odpowiedział bez kompresji i z Cache-Control no-store.

```text
identity 155 bytes 2.87 ms 2 SQL 0.67 ms
gzip 155 bytes 2.26 ms 2 SQL 0.61 ms
identity 155 bytes 1.22 ms 2 SQL 0.36 ms
gzip 155 bytes 1.27 ms 2 SQL 0.42 ms
pool 6 requests 16 max acquisition 117.21 ms

```

W ostatniej próbie 6337 pełnych cykli dało 19 011 żądań. Brak pominięć na wszystkich poziomach, lecz wynik całej serii negatywny przez 1, 2 i 32 cykle/s. Na 32/s maksimum wyniosło 400,77 ms. Licznik TX row lock contention na końcu instancji pokazał 30 oczekiwań i łącznie 39,6 ms. W ostatnim porównaniu 11 wykonań sama stara agregacja miała medianę 15,98 ms, nowa wraz ze stanem pojedynczej rezerwacji i czasem Oracle 21,22 ms. Zysk dotyczy przede wszystkim krótszej blokady i mniejszej liczby wywołań raportu. Wyszukanie terminów bez zaległości zajęło 0,48 ms. Nie ustalono jednoznacznej przyczyny wszystkich skoków opóźnień.
