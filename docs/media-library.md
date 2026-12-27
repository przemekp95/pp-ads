# M.1 • Biblioteka mediów

Każdy wiersz PP_STREAM.MEDIA_REVISION zawiera pełną wersję redakcyjną i audyt. Identyfikator tytułu jest stały. Film samodzielny pomija pole episode. Odcinek jest tytułem z numerem i kluczem serii w przestrzeni wydawcy. Serię grupujemy po tym kluczu, bez osobnego rejestru serii.

```text
Wydawca ──┬── Seria ── Odcinek ──┐
          └── Film ──────────────┴── Tytuł ── 1..n Wersja (autor, UTC)
                                                   ├── Źródło ◄── Audio i napisy (0..n)
                                                   ├── Grafika
                                                   ├── Prawa (terytorium, od, do)
                                                   └── Paczka → prawa i wszystkie pliki wersji
```

Pliki zawierają pochodzenie i SHA-256. Identyfikatory plików, praw i paczki mają postać wydawca/tytuł/klucz w obrębie wersji. Paczka opisuje skład przyszłej publikacji. Kontrola formatu sumy nie potwierdza zawartości pliku. Ingest, badanie praw i publikacja pozostają w kolejnych zadaniach. Warstwa wywołująca musi ustalić wydawcę i autora z zaufanej sesji.

Operacja save dopisuje wersję wyłącznie po ostatniej znanej wersji. Klucz główny rozstrzyga wyścig przy równoczesnym zapisie. Transakcję zatwierdza wywołujący. Po utracie odpowiedzi należy odczytać następną wersję i porównać treść oraz autora. Biblioteka nie udostępnia aktualizacji ani usuwania. Administrator bazy może zmienić historię.

## Próba lokalna

W Docker Compose krok npm run isolation stosuje scripts/media-library.sql po utworzeniu konta PP_STREAM. W osobnej instancji administrator uruchamia skrypt w SQL*Plus w FREEPDB1 po przygotowaniu PP_STREAM. Użytkownik aplikacji nie wymaga dodatkowych grantów. Dwa polecenia w katalogu repozytorium wykonują kolejno testy modelu i test z lokalną bazą.

```sh
node --import tsx --test tests/media-library.test.ts
node --import tsx --env-file=.local/stream.env tests/media-library-oracle.ts
```

Test bazy pozostawia dwa rekordy syntetycznego wydawcy. Wypisuje czas UTC i autora każdej wersji. Oczekiwane porównanie po ponownym połączeniu pokazuje zmianę wyłącznie pola name.

| Wersja | Tytuł     | Autor                                                     |
| ------ | --------- | --------------------------------------------------------- |
| 1      | Orbita    | anna                                                      |
| 2      | Orbita II | jan albo ola, zależnie od kolejności równoległych zapisów |

Odczyt tego samego tytułu przez innego wydawcę ma zwrócić brak wyniku. Próba pominięcia numeru wersji ma zakończyć się konfliktem.

## Odbiór M.1 w izolacji

Po `npm ci` uruchom `node --import tsx --test tests/media-library.test.ts` oraz `bash scripts/media-library-ram.sh`. Druga próba wymaga lokalnego Dockera i pobranego wcześniej obrazu z `compose.yaml`. Skrypt zakłada tymczasową bazę Oracle Free w RAM na losowym porcie interfejsu lokalnego, tworzy konto PP_STREAM i tabelę z migracji biblioteki. Po próbie usuwa własny kontener. Nie wymaga środowiska demo.

Wynik z 27 grudnia 2026 na bazie kodu `5189392`, Node 24.22.3, npm 11.19.1 i Oracle Free 23 slim-faststart, profil lokalny D0 Development, dane syntetyczne. Poniżej osobny tytuł użyty do sprawdzenia konfliktu dwóch redaktorów.

| Wersja | Tytuł | Autor | Czas UTC |
| --- | --- | --- | --- |
| 1 | Orbita | anna | 2026-12-27T19:08:53.595Z |
| 2 | Orbita II | ola | 2026-12-27T19:08:53.672Z |

Po ponownym połączeniu treść i audyt wersji 1 były identyczne z odczytem przed edycją. W danych zmieniło się tylko pole `name`. Konkurencyjny zapis Jana i ponowienie zapisu Oli na tej samej wersji bazowej zakończyły się konfliktem. Obcy wydawca nie odczytał tytułu. Wycofanie transakcji nie pozostawiło wersji 3.

W dodatkowej serii 100 paczek metadanych 80 odcinków zachowało obie wersje, w tym powiązania, pochodzenie, deklarowane sumy i prawa. Odrzucono po cztery paczki z każdą wadą — brak źródła audio, napisy od innego tytułu, seria obcego wydawcy, niepełna lista plików oraz obce prawa. Po zatwierdzeniu odczytano wszystkie 160 oczekiwanych rekordów serii i żadnych dodatkowych.

W zakresie [etapu M](../PLAN.md#6-backlog-zależności-i-bramki-wydania) próba potwierdza izolację błędnych relacji i odczyt metadanych po zmianie wersji. Kontrola bajtów i kwarantanna plików, odtwarzanie, rejestr zatwierdzeń oraz blokowanie publikacji bez praw wymagają osobnych prób w kolejnych zadaniach M. Biblioteka sama niczego nie publikuje.
