# Lokalny limit jednej kampanii (#62)

Na prywatnej VM K3s (4 vCPU, Oracle Free, HPA 1–2 repliki na usługę) najwyższy zaliczony stopień po rozgrzaniu to 240 cykli/s. Przy 248 były pominięcia. To przedział z krótkich prób, bez gwarancji wydajności ciągłej. Po wymianie obrazu przy jednej replice Ads nawet 224 nie przeszło. Do pokazu rozpocząć od niższego stopnia i sprawdzić gotowość replik.

[Procedura](kube-steps.md). Jeden cykl obejmuje bilet Stream, decyzję Ads i zwolnienie bez obciążenia. Brak ruchu segmentów wideo. Okno 30 s, progi decyzji p95 ≤ 150 ms, p99 ≤ 300 ms, maks. 400 ms, zero błędów i pominięć. Kod 99 oznacza przerwanie. Percentyle z częściowych prób nie mierzą pełnego okna. Pominięte cykle nie dotarły do API.

- b / c — obraz p62-b27dc937f4, odpowiednio 24 i 64 VU. Wszystkie kolejne próby miały 64 VU.
- d / e — p62-01e82010f1, wspólny zapis decyzji, rezerwacji i outbox oraz połączony odczyt pod blokadą.
- f / g — p62-eeb3f3e490, również zapis rozliczenia w tym samym wywołaniu PL/SQL. Przed zatwierdzeniem aplikacja porównuje wynik z regułą domenową.

| Próba | cykle/s | wykonane | pominięte | p95 decyzji (ms) | p99 (ms) | k6 |
|---|---:|---:|---:|---:|---:|---|
| b80 | 80 | 2400 | 0 | 8.7 | 13.0 | 0 |
| b128 | 128 | 3841 | 0 | 8.32 | 14.88 | 0 |
| b256 | 256 | 410 | 76 | 77.25 | 88.42 | 99 |
| c256 | 256 | 332 | 113 | 227.02 | 236.54 | 99 |
| d256 | 256 | 395 | 51 | 181.95 | 186.78 | 99 |
| d192 | 192 | 5760 | 0 | 29.23 | 98.79 | 0 |
| d224 | 224 | 6721 | 0 | 76.98 | 101.16 | 0 |
| d240 | 240 | 7201 | 0 | 93.6 | 119.06 | 0 |
| e256 | 256 | 945 | 13 | 143.51 | 165.01 | 99 |
| e248 | 248 | 2866 | 43 | 144.13 | 171.17 | 99 |
| f248 | 248 | 428 | 29 | 183.59 | 190.33 | 99 |
| f224 | 224 | 330 | 50 | 216.09 | 229.9 | 99 |
| f192 | 192 | 5761 | 0 | 9.71 | 15.68 | 0 |
| g224 | 224 | 6720 | 0 | 20.63 | 51.59 | 0 |
| g240 | 240 | 7201 | 0 | 21.11 | 33.79 | 0 |
| g256 | 256 | 393 | 56 | 179.09 | 196.87 | 99 |
| g248 | 248 | 406 | 26 | 184.99 | 205.91 | 99 |

## Diagnoza i kontrola księgi

W d240 i g240 wykonano po 7201 cykli. Suma czasu oczekiwania sesji na blokady wierszy TX w instancji spadła ze 123,0 do 17,3 s, a p95 całego cyklu ze 182,83 do 41,24 ms. Czas log file sync wynosił odpowiednio 19,8 oraz 20,8 s. Historia bazy i stan HPA zmieniały się między próbami, więc porównanie nie izoluje efektu kodu.

Przy g256 HPA osiągnął już 2 + 2. Przy g248 w około 3 s wystąpiło 7948 oczekiwań TX o łącznym czasie 17,79 s, a log file sync zajął 1,38 s. Średni cykl 237 ms przy 248/s wymaga średnio około 59 VU, a p95 wyniosło 363 ms. Zapas 64 VU nie wystarczył podczas skoku. Blokada wiersza kampanii chroni wspólny budżet. Nie usuwamy jej w celu podniesienia wyniku.

Po przerwaniu mogą zostać operacje w toku. W f192 k6 przeszedł, lecz natychmiastowa kontrola całej księgi wykazała 31 wcześniejszych otwartych pozycji. Przed g224 wszystkie 134418 były już rozliczone. W g240 liczniki rezerwacji, rozliczeń i zwolnień z zerowym obciążeniem wzrosły zgodnie ze 141138 do 148339. Po g248 zostało 56 pozycji do ponownej kontroli.

Końcowy odczyt Oracle po wygaśnięciu rezerwacji potwierdził 149254 rezerwacje, tyle samo powiązanych zwolnień i łączny debet 0. Na starcie było 96666 pozycji. Różnica uwzględnia operacje rozpoczęte przed przerwaniem k6.
