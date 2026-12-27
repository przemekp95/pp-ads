# Kontrole redakcyjne PP Stream

Lokalne API przyjmuje JSON pod /api/v1/media z nagłówkiem Authorization Bearer. Role pochodzą z prywatnego .local/media.env. Każda zmiana metadanych lub źródła tworzy nową wersję z trzema niezależnymi kontrolami od zera.

| POST | Rola | Warunek |
|---|---|---|
| draft | EDITOR | title, base, data zgodne z M.1, sourceId wskazuje zaakceptowane źródło o właściwej sumie. territory musi odpowiadać prawom. device to web, tv albo mobile. mode to vod, live, catchup albo timeshift. avod jest logiczne |
| review | TECH, LEGAL lub EDITOR | title, version i approve. Serwer ustala rodzaj kontroli według roli. Odwołanie zgody także trafia do dziennika |
| authorize | ADMIN | title, version oraz wszystkie warunki dystrybucji. Tylko aktualna wersja z trzema zgodami i ważnymi prawami przechodzi bramkę. Wynik nie publikuje materiału |

Okno dat UTC jest lewostronnie domknięte. Terytorium, urządzenie, tryb i AVOD muszą dokładnie odpowiadać wersji. Brak danych, zły typ lub nieznany tryb kończy się odmową. Dane testowe deklaruje uprawniony operator. Nie ma produkcyjnej geolokalizacji ani rzeczywistych podpisów prawnych. Przed przywróceniem publikacji trzeba ponownie sprawdzić uprawnienia i bieżące prawa.

## Odbiór M.3

Na osobnej, jednorazowej bazie Oracle Free przygotuj [środowisko testowe](publication.md#powtórzenie-prób). Po bootstrapie PP_STREAM do tej próby wystarczą migracje `media-library.sql`, `ingest.sql`, `editorial.sql` i `publication.sql` z katalogu `scripts`, wykonane w tej kolejności. Uruchom API i testy z tymi samymi prywatnymi tokenami pięciu ról. Na świeżej bazie uruchom kolejno `node tests/ingest-http.mjs`, `node tests/editorial.mjs` i `node tests/editorial-cost.mjs`. Test zmienia uprawnienia i publikuje syntetyczny materiał wyłącznie w lokalnej bazie.

Wynik z 27 grudnia 2026 dla aplikacji `14c1a425`, Node 24.22.3, Oracle Free 23 w RAM, PL, web, VOD, AVOD. Każda odmowa w tabeli oznacza HTTP 403 zarówno dla `authorize`, jak i `publish`, a także brak aktywnej publikacji w Oracle.

| Rewizja | Próba | Wynik |
|---|---|---|
| 1 | Szkic bez zgód, następnie cofnięcie osobno TECH, LEGAL i EDITOR | 4 odmowy |
| 1 | Zmieniono osobno terytorium, tryb, urządzenie i AVOD | 4 odmowy |
| 1 | Po zastąpieniu źródła | Odmowa |
| 2 | Nowe źródło, trzy flagi zgód równe zero | Odmowa |
| 2 | Trzy świeże zgody, publikacja przez ADMIN | HTTP 201, aktywna wyłącznie rewizja 2 |
| 2 | Cofnięcie LEGAL | Automatyczne wycofanie i odmowa ponownej publikacji |
| 3 i 4 | Trzy zgody, odpowiednio po końcu i przed początkiem okna UTC | 2 odmowy |

Historia 19 decyzji w kolejności zapisu, gdzie + oznacza zgodę, a − cofnięcie.

| Rewizja | Historia |
|---|---|
| 1 | TECH+, LEGAL+, EDITOR+, TECH−, TECH+, LEGAL−, LEGAL+, EDITOR−, EDITOR+ |
| 2 | TECH+, LEGAL+, EDITOR+, LEGAL− |
| 3 | TECH+, LEGAL+, EDITOR+ |
| 4 | TECH+, LEGAL+, EDITOR+ |

Osobno API odrzuciło szkic bez praw (400), źródło z kwarantanny i błędną sumę (403) oraz publikację przez EDITOR (403). Dziennik publikacji zawiera tylko `publish` i `withdraw` dla rewizji 2. Test wydajności bramki potwierdził po dwa wywołania SQL dla wersji 1 i 80. Wynik dotyczy lokalnej kontroli M.3. Obsługa całych paczek i odtwarzanie po wymianie wersji należą do M.4.
