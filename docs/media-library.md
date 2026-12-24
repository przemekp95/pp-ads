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
