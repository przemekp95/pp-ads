# #24 • Koszt przetwarzania minuty materiału

Analiza zachowanego przebiegu `abr-run-JlNQoe` z lokalnej gałęzi `test/streaming23` z 27 grudnia 2026. SHA-256 pliku `results.json` wynosi `2dcf4ef294e5b8ffa496d24675b6426a405a81b07a51cdf754c5dc4bb3059ead`. Zestaw zawiera 20 różnych syntetycznych źródeł VP9, 24 kl./s, po pięć plików na wysokość wejściową. Każde źródło ma własny identyfikator zadania. Zapisy FFmpeg wskazują wersję `8.0.1-3ubuntu2`. Wyniki dotyczą wyłącznie tego przebiegu. W archiwum brak identyfikatora Git z chwili uruchomienia. [Generator](../scripts/abr-batch.mjs) zachowany w gałęzi ma identyczną sumę jak w bazie audytu `b35f122`. Kod szyfrowania od tego czasu się zmienił.

## Wynik

W Linux z Node 24.22.3 [kontrola archiwum](../scripts/abr-cost.mjs) potwierdziła sumy wszystkich 20 źródeł i 535 obiektów HLS, DASH i CMAF o łącznym rozmiarze 44 654 853 bajtów. Zestawienie i raport każdego zadania są zgodne. Wszystkie 50 wariantów miało w obu formatach liczbę klatek odpowiadającą czasowi źródła, bez powiększania obrazu. Początki segmentów są co 2000 ms. W raportach walidacji stwierdzono 0 wad na 20 plików. Jest to odczyt zachowanych pomiarów, bez kolejnego kodowania lub dekodowania.

| Wejście | Warianty na plik | Czas źródeł (s) | Suma czasu zadań (s) | Sekundy pracy na minutę źródła | p95 zadania (ms) |
| ------- | ---------------: | --------------: | -------------------: | -----------------------------: | ---------------: |
| 360p    |                1 |            17,5 |                3,306 |                         11,335 |              711 |
| 540p    |                2 |            17,5 |                5,257 |                         18,024 |             1196 |
| 720p    |                3 |            17,5 |                7,868 |                         26,976 |             1794 |
| 1080p   |                4 |            23,5 |               18,978 |                         48,454 |             5557 |
| Razem   |                  |              76 |               35,409 |                         27,954 |             4685 |

p95 to element na pozycji zaokrąglonej w górę po posortowaniu czasów. Przy pięciu plikach odpowiada maksimum. Czas zadania obejmuje kodowanie, walidację, haszowanie i opcjonalne pakowanie szyfrowane. Pomija tworzenie źródła, kolejkę, późniejszą kontrolę publikacji i dostarczanie materiału. Krótkie klipy mają istotny narzut uruchamiania procesów.

### Cena

Dla stawki za godzinę wyłącznej pracy hosta koszt minuty źródła wynosi **35 409 / (60 × 76 000) × stawka**, czyli około 0,00776513 stawki godzinowej. Waga odpowiada rzeczywistym długościom materiałów. Brak zatwierdzonej stawki w danych pomiarowych. Kwota w PLN pozostaje nieustalona. Nie oszacowano również kosztu energii, składowania ani CDN. Wprowadzenie stawki pozwoli policzyć koszt pracy hosta przy tym założeniu.

Wskaż prywatny katalog zachowanego przebiegu w `ABR_RUN`. Ostatnie polecenie wykonaj jedynie po ustaleniu dodatniej stawki całkowitej w mikro-PLN za godzinę. Kalkulator zaokrągla wynik do mikro-PLN po zsumowaniu czasów. Brak stawki daje `null`.

```sh
node --test tests/abr-cost.test.mjs
node scripts/abr-cost.mjs "$ABR_RUN"
node scripts/abr-cost.mjs "$ABR_RUN" "$HOST_MICROS_PER_HOUR"
```

Kontrola wymaga niepustych manifestów, zgodnych długości fragmentów z HLS i MPD oraz wskazanych plików inicjalizacyjnych i kolejnych segmentów każdej ścieżki audio i wideo. Sprawdza rozmiary i typy głównych bloków MP4 dla tego profilu FFmpeg. Odrzuca m.in. niekompletną próbę, powtórzone źródło lub zadanie, błędną granicę, brak logu i uciętą reprezentację. Do porównania z tym konkretnym przebiegiem sprawdź także pole `resultsSha256`. Dane syntetyczne i wyniki sprzed zmian w szyfrowaniu nie wystarczają do odbioru bieżącego wydania S1.

## Identyfikatory z raportów

W każdym wierszu liczba klatek dotyczy każdego wariantu HLS oraz DASH. Dla wzorca 1080p o długości 8500 ms granice wyniosły 0, 2000, 4000, 6000 i 8000 ms. Pliki `.local/abr/<digest>/report.json` wewnątrz katalogu przebiegu zawierają skróty logów i sumy obiektów.

| Numer próbki | ID zadania                           | Wejście | Źródło (ms) | Zadanie (ms) | Klatki |
| ------------ | ------------------------------------ | ------- | ----------: | -----------: | -----: |
| 0            | 897b3efe-13bb-47fe-af28-1729845e74ef | 1080p   |        8500 |         5557 |    204 |
| 1            | e81a78fb-80fd-4bd6-ab0c-385842db335a | 720p    |        2500 |         1329 |     60 |
| 2            | a5ff2074-9269-4747-a361-011b04de367e | 540p    |        2500 |          919 |     60 |
| 3            | 181fb419-2c31-456a-9719-c4db38ae7ed4 | 360p    |        2500 |          622 |     60 |
| 4            | 16b51750-b911-4391-8084-7ee3ccc93612 | 1080p   |        3000 |         2491 |     72 |
| 5            | 9375e9ab-193a-4e42-b64b-73ba8ed0d0ae | 720p    |        3000 |         1453 |     72 |
| 6            | 4aca1e65-bddf-4533-a898-19588eb60ef4 | 540p    |        3000 |          942 |     72 |
| 7            | 7cd3c6fd-9724-44ba-be3e-bd737c6494de | 360p    |        3000 |          647 |     72 |
| 8            | 43f4223b-3c75-420a-9e5d-09a4e373b25f | 1080p   |        3500 |         4685 |     84 |
| 9            | 111a1ae3-4799-4755-9be2-499eaf59e391 | 720p    |        3500 |         1599 |     84 |
| 10           | 5ae2a56f-bc8e-4cca-b289-c252ba82cb22 | 540p    |        3500 |         1080 |     84 |
| 11           | cf74e4fa-4bbf-4864-b903-26216481b3b1 | 360p    |        3500 |          653 |     84 |
| 12           | 18674018-ded8-47d0-b576-d4aeaf88f9ef | 1080p   |        4000 |         2991 |     96 |
| 13           | eb198e6f-668c-4692-82ed-ffaea8da798a | 720p    |        4000 |         1693 |     96 |
| 14           | ecf0ad1f-4606-441a-a3c3-ae6ff260a938 | 540p    |        4000 |         1120 |     96 |
| 15           | 14fe8f2c-b9fa-4e84-8c09-efd41c4dba8c | 360p    |        4000 |          673 |     96 |
| 16           | 50251920-4296-4964-be7f-6278ff746bbf | 1080p   |        4500 |         3254 |    108 |
| 17           | e925f649-c50e-4545-a969-8efb44fb0ce9 | 720p    |        4500 |         1794 |    108 |
| 18           | 44cd3ba9-0244-467d-923f-04c672e96763 | 540p    |        4500 |         1196 |    108 |
| 19           | 37d38279-cc0f-4c2f-9399-913a5d7f17bc | 360p    |        4500 |          711 |    108 |
