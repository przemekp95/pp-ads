# Oracle Free • audyt z 23 grudnia 2026

> Audyt historyczny sprzed migracji. [Bieżący model, procedura aktualizacji i wyniki](oracle-normalization.md). Diagramy pokazują stan po migracji.

**Priorytetem jest zgodność identyfikatorów wersji reklamy.** W izolowanej bazie syntetycznej Oracle przyjął HOUSE_REVISION z campaign_id równym proof, version 1 i pustym spot_id oraz dokumentem wskazującym inne ID, wersję 2 i inny spot. Po ROLLBACK nie pozostał żaden wiersz próby. To dowód luki w wymuszeniu spójności. Brak danych o jej wystąpieniu w rzeczywistych kampaniach.

1. Przyjąć kolumny jako źródło identyfikatorów, skontrolować rozbieżności przed migracją i odseparować konflikty do rozstrzygnięcia. Sprawdzić odczyt starych wersji, NULL, brak pola, powtórzenie importu i rollback. Nie przepisywać historii bez potwierdzenia jej znaczenia.
2. Przed drugim wydawcą zweryfikować zakres kluczy publikacji i numeracji historii ról. Przetestować dwie organizacje używające tego samego ID i wersji.
3. Dla każdej projekcji zapisać źródło, moment utrwalenia i regułę odbudowy. W rozliczeniach porównać stan, kwotę i liczbę rekordów po ponowieniu. W federacji cofnięcie zmiany roli nie może odnowić sesji. Ten ostatni błąd poprawiono i odtworzono testem regresji.

[PP Ads](normalization-ads.md) i [PP Stream](normalization-stream.md) zawierają oceny 1NF–BCNF per tabela oraz założenia o zależnościach funkcyjnych. [Diagram Ads](ads-erd.mmd) i [diagram Stream](stream-erd.mmd) przedstawiają fizyczne FK. JSON jako wartość dokumentu nie rozstrzyga o 3NF. Wnioski zależą od znaczenia pól, kluczy kandydujących oraz tego, czy dane opisują stan bieżący czy niezmienny fakt historyczny. 3NF to cel dla transakcji. Wyjątki wydajnościowe wymagają pomiaru. Nie wykonano migracji normalizującej.

## Weryfikacja słownika

Połączono metadane archiwum f2a850a z osobnym pomiarem HOUSE_CAMPAIGN, PP_LOGIN i PP_MEMBER po migracji federacji. Nie był to jeden snapshot. Na odizolowanym Free uruchom [zapytania](oracle-dictionary.sql) jako właściciel każdego schematu po migracjach. Porównaj kolumny w kolejności column_id, klucze w kolejności position, stan ENABLED i VALIDATED oraz początki indeksów. Uwzględnij indeksy PK i UK. Porównanie relacji w obu plikach Mermaid ze słownikiem objęło 30 tabel i 17 FK.

| Schemat | Tabele | Kolumny | PK | UK poza PK | FK | Indeksy |
|---|---:|---:|---:|---:|---:|---:|
| PP_DEMO | 13 | 58 | 13 | 2 | 8 | 18 |
| PP_STREAM | 17 | 92 | 17 | 0 | 9 | 17 |

Zestaw kolumn FK nie stanowi początku żadnego indeksu dla AD_HOLD → HOUSE_REVISION, HOUSE_REVISION → HOUSE_SPOT, HOOK_REPLAY → HOOK_DELIVERY, MEDIA_GATE → MEDIA_REVISION i MEDIA_INGEST, MEDIA_RELEASE i MEDIA_RELEASE_LOG → MEDIA_COPY oraz MEDIA_REVIEW_LOG → MEDIA_GATE. Częściowe pokrycie i niezmienność rodzica mogą wystarczać. Przed dodaniem indeksów zmierzyć odczyty logiczne, czas zapisu i oczekiwanie przy współbieżnej zmianie rodzica.

## Pomiary planów

Lista kampanii użyła HOUSE_TENANT_PAGE malejąco. W małej historii wystąpił pełny odczyt HOUSE_REVISION. Szczegóły w [pomiarze federacji](federation.md). Lokalny raport odczytywał AD_HOLD i wyszukiwał AD_SETTLEMENT po kluczu. W osobnej syntetycznej próbie dla 10 rekordów mediany automatycznego planu, hash join i nested loops wyniosły odpowiednio 0,33 / 0,61 / 0,31 ms, dla 60 tys. 21,95 / 13,06 / 42,92 ms. Wyniki zależą od rozkładu i stanu cache. Nie narzucono hintu. Test nie obejmuje wszystkich zapytań Stream.

Po tym pomiarze dodano indeks funkcyjny AD_HOLD_DUE na terminie otwartej rezerwacji. Nie zmieniono kluczy ani kolumn biznesowych. Indeksu funkcyjnego należy szukać także w USER_IND_EXPRESSIONS. Dalsze próby są opisane w [wynikach stopniowania](steps-results.md).
