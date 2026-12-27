# Odbiór rzeczywistych integracji I.4

Stan początkowy obu profili jest otwarty. Profile A/1 i B/1 z [kontraktu lokalnego](exchange.md) są syntetyczne. Wynik symulatora, test JAR ani podgląd paczki nie zastępują protokołu partnera.

Dla każdego partnera oddzielnie potwierdź zgodę na bezkosztowy sandbox, wersję specyfikacji i API, zakres konta testowego, limity rozmiaru, szybkości i ponowień, mechanizm podpisu, strefę czasową oraz zasady usuwania. Nie wysyłaj danych, jeżeli brakuje uprawnień lub istnieje ryzyko rozliczenia. Używaj wyłącznie dedykowanego obiektu syntetycznego PP. Przechowuj sekrety i surowy ślad poza repozytorium.

| Dowód | Partner A | Partner B |
| --- | --- | --- |
| Specyfikacja, API, potwierdzone limity i zgoda | brak | brak |
| Wersja adaptera, środowisko i data UTC | brak | brak |
| Import v1, odczyt zwrotny, SHA-256 mediów i porównanie pól | brak | brak |
| Aktualizacja v2, ponowienie v2 i opóźniona v1, stan końcowy v2 | brak | brak |
| Eksport zwrotny, sumy plików i różnice po mapowaniu | brak | brak |
| Usunięcie obiektu testowego i uzgodnienie braku po obu stronach | brak | brak |
| Potwierdzenie partnera, identyfikator protokołu i ograniczenia | brak | brak |

Powtórz cykl w obu kierunkach. Porównuj pliki po bajtach, a metadane po udokumentowanym mapowaniu identyfikatorów. Każda niewyjaśniona różnica lub brak protokołu pozostawia odbiór otwarty. W razie awarii wstrzymaj wysyłkę, zachowaj dziennik i uzgodnij stan przed wznowieniem z oryginalnym ID.
