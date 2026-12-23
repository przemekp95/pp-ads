# 0002. Granice Ads i Stream w lokalnym monolicie

Status: Accepted

## Context

F.2 wymaga, aby odtwarzacz korzystał z publicznych decyzji, a schemat katalogu nie mógł czytać kampanii. Zakres obejmuje demonstrator na Oracle Free. D0 pozostaje otwarte.

## Decision

```text
Studio React ─── HTTP ───┐
Player Stream ── HTTP ───┤ NestJS main
                         ├── AdsModule    → PP_DEMO   → CAMPAIGN, IMPRESSIONS
                         └── StreamModule → PP_STREAM → STREAM_CATALOG
```

Obie strony korzystają z packages/contracts. Punkt wejścia NestJS składa moduły wyłącznie przez index.js. Studio montuje publiczny Player, a podkatalog stream nie importuje edytora. Testy TypeScript sprawdzają statyczne ścieżki względne, reexporty i literalne importy dynamiczne. Każdy przebieg pełnej weryfikacji wykonuje testy klientów Ads i Stream.

| HTTP lokalne | Dane wejściowe | Sukces |
|---|---|---|
| GET /api/stream/film | brak | id i title z katalogu dla orbita |
| GET i POST /api/campaign | POST przyjmuje dodatnie całkowite budget w mikro-PLN, cpm w groszach i cap na sesję | aktualne ustawienia |
| POST /api/decision | viewer A, B lub C | dokładnie jedno pole xml albo reason |
| POST /api/impression/{token} | UUID z VAST, ważność rezerwacji 30 s | duplicate, ponowienie bez dopłaty |
| GET /api/report | brak | count, spent, reserved i retries |
| POST /api/reset | wyłącznie profil local | przywrócone ustawienia po usunięciu historii demo |

POST wymaga Origin aplikacji, serwer sprawdza Host i słucha na 127.0.0.1. Błędne dane kampanii i nieznany token dają 400, obce pochodzenie 403, brak filmu 404. Brak decyzji nie blokuje filmu. Kontrakt lokalny nie gwarantuje kompatybilności przyszłego REST v1.

## Consequences

Bootstrap lokalny korzysta z uprawnień administratora wewnątrz kontenera. PP_STREAM otrzymuje CREATE SESSION, PP_DEMO jest dotychczasowym właścicielem Ads i uruchamia jego migracje. Proces HTTP posiada oba zestawy poświadczeń. Granica chroni przed przypadkowym odczytem w złym połączeniu, nie izoluje przejętego procesu. Przed produkcją oddzielić migratora od kont wykonawczych i sprawdzić IAM na obu środowiskach. Pracownik mediów nie otrzymuje w tym zakresie żadnego konta.

Powrót do poprzedniego buildu zachowuje tabele Ads. Pozostawić dodatkowy schemat i plik z hasłem razem z wolumenem, nie usuwać danych. Na środowisku testowym potwierdzić /api/health i raport. Dalsza akceptacja F wymaga osobnych dowodów w #5 i #7–9.
