# Kontrole redakcyjne PP Stream

Lokalne API przyjmuje JSON pod /api/v1/media z nagłówkiem Authorization Bearer. Role pochodzą z prywatnego .local/media.env. Każda zmiana metadanych lub źródła tworzy nową wersję z trzema niezależnymi kontrolami od zera.

| POST | Rola | Warunek |
|---|---|---|
| draft | EDITOR | title, base, data zgodne z M.1, sourceId wskazuje zaakceptowane źródło o właściwej sumie. territory musi odpowiadać prawom. device to web, tv albo mobile. mode to vod, live, catchup albo timeshift. avod jest logiczne |
| review | TECH, LEGAL lub EDITOR | title, version i approve. Serwer ustala rodzaj kontroli według roli. Odwołanie zgody także trafia do dziennika |
| authorize | ADMIN | title, version oraz wszystkie warunki dystrybucji. Tylko aktualna wersja z trzema zgodami i ważnymi prawami przechodzi bramkę. Wynik nie publikuje materiału |

Okno dat UTC jest lewostronnie domknięte. Terytorium, urządzenie, tryb i AVOD muszą dokładnie odpowiadać wersji. Brak danych, zły typ lub nieznany tryb kończy się odmową. Dane testowe deklaruje uprawniony operator. Nie ma produkcyjnej geolokalizacji ani rzeczywistych podpisów prawnych. Przed przywróceniem publikacji trzeba ponownie sprawdzić uprawnienia i bieżące prawa.

Test tests/editorial.mjs wymaga osobnego profilu 4318 i zapisów z tests/ingest-http.mjs. Kontroluje trzy niezależne cofnięcia, błędne konteksty, podmianę źródła, próbę użycia kwarantanny i wygasłe prawa. Historia obejmuje 12 wpisów dla trzech rewizji, w tym brak dziedziczenia akceptacji dla drugiej rewizji.
