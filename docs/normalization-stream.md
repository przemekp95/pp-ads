# Oracle PP_STREAM • audyt normalizacji

> Audyt historyczny sprzed migracji. [Bieżący model, procedura aktualizacji i wyniki](oracle-normalization.md). Diagramy pokazują stan po migracji.

## Najważniejsze ustalenia

1. **Przed drugim wydawcą** trzeba rozstrzygnąć zakres kluczy. Tylko MEDIA_REVISION ma wydawcę w PK. MEDIA_GATE wymusza `pp`, a kopie, publikacja i historia identyfikują tytuł bez wydawcy. Samo zdjęcie ograniczenia dopuściłoby konflikt identycznych tytułów i numerów wersji. Podobnie historia ról używa globalnego PK `revision`, choć aplikacja zwiększa numer dla pojedynczej roli.
2. **Przed niezależnymi zapisami** trzeba zabezpieczyć zgodność projekcji. FK między outbox i inbox potwierdza zdarzenie, ale nie zgodność zasobu i wersji. FK bramki nie porównuje skrótu pliku z JSON. Poprawne wykonanie obecnych transakcji ogranicza ryzyko. Nie przeprowadzano inspekcji danych, więc to możliwe anomalie, bez dowodu ich wystąpienia.
3. **Przed skalowaniem** warto zmierzyć wyszukiwanie po FK i obsługę kolejki. DDL zawiera 17 tabel, 17 PK, 9 FK, 2 kolumny CLOB z kontrolą JSON i 3 BLOB. Nie ma dodatkowych deklaracji UNIQUE ani jawnych CREATE INDEX dla tych tabel. Nie oznacza to braku fizycznych indeksów Oracle.

## Zakres i kryteria

Analiza statyczna wersji repozytorium `f2a850aa3541b146ba801a8ced260ea2545ae8e7`. Źródła to [bootstrap](../scripts/stream-bootstrap.sh), [biblioteka](../scripts/media-library.sql), [ingest](../scripts/ingest.sql), [redakcja](../scripts/editorial.sql), [publikacja](../scripts/publication.sql), [webhook](../scripts/webhook.sql) i [dostarczenie](../scripts/delivery.sql). [ERD Mermaid](stream-erd.mmd) pokazuje tylko kolumny kluczy, bez długości i precyzji. Każda krawędź to rzeczywisty FK. Sześć tabel bez krawędzi nie ma zadeklarowanych powiązań referencyjnych. Tabele tworzone warunkowo mogą różnić się od istniejącego schematu. Nie łączono się z Oracle, nie sprawdzano planów ani fizycznego stanu indeksów.

Każdy podany PK jest jedynym kluczem kandydującym potwierdzonym przez DDL. Zapis **K → reszta** oznacza zależność wszystkich kolumn spoza PK od pełnego klucza. W kolumnie ocen kolejno **1NF / 2NF / 3NF / BCNF**. Znak **+** oznacza zgodność względem rozpoznanych zależności w danej tabeli, **−** wskazuje naruszenie, **D** oznacza wynik dodatni przy traktowaniu dokumentu jako pojedynczej wartości. Brak pełnego katalogu reguł biznesowych wyklucza bezwarunkowy dowód BCNF. BLOB jest pojedynczą wartością binarną. W ocenie uwzględniono zależności obliczeniowe wynikające z zapisu aplikacji, osobno wskazując ich źródło. Nie zakładamy unikalności skrótów, nazw, chwil ani identyfikatorów między dostawcami.

Skróty kolumn w tabelach to P = publisher_id, T = title_id, V = revision_no, S = source_id, E = event_id, R = resource_id, F = feed_id. W kolumnie indeksów **PK** oznacza przewidywany dostęp według klucza, **+I** wskazuje proponowany indeks wymagający pomiaru. Wszystkie FK mają obowiązkowe kolumny po stronie dziecka.

## Katalog, role i media

| Tabela | K → reszta i inne zależności | Ocena | FK, indeksy i wniosek |
|---|---|---|---|
| STREAM_CATALOG | film_id → title | +/+/+/+ | PK. Bez FK do wersji. Bootstrap tworzy tabelę tylko przy tworzeniu użytkownika. Nie utożsamiać film_id z T bez jawnego mapowania. |
| MEDIA_REVISION | P,T,V → actor_id, created_utc, payload | D/D/D/D | PK wspiera odczyt wersji i prefiks P,T. Brak FK do katalogu. Zależności wewnątrz dokumentu omówiono poniżej. |
| MEDIA_ROLE | principal → enabled, revision | +/+/+/+ | PK. Aktualny stan roli. Nie wymusza zgodności z historią. |
| MEDIA_ROLE_AUDIT | revision → actor, principal, enabled, changed_utc | +/+/+/+ | PK. Brak FK do roli i ograniczenia 0/1 dla enabled. Przy numeracji lokalnej użyć PK (principal,revision) i zachować historię po dezaktywacji roli. |
| MEDIA_INGEST | ingest_id → reszta. W kodzie source_data → digest i reason → verdict | +/+/−/− | PK. Brak FK dla role_revision. Admin ma umowną wersję 0. Ustalić osobny model przypisania uprawnień przed dodaniem FK. |
| MEDIA_GATE | T,V → reszta. CHECK wymusza ∅ → P | +/−/−/− | S → MEDIA_INGEST.ingest_id jako FK, (P,T,V) → MEDIA_REVISION jako FK. PK pokrywa T,V, +I(S). Ograniczenie stałej omówiono poniżej. |
| MEDIA_REVIEW_LOG | seq → T,V,actor,approved,created_utc | +/+/+/+ | FK (T,V) do MEDIA_GATE. PK, +I(T,V,seq). Dodać kontrolę 0/1. Powtórne decyzje tego samego aktora są dopuszczalne. |
| MEDIA_COPY | T,V → digest,video,cover. W kodzie video → digest | +/+/−/− | PK jest również FK do MEDIA_GATE. Brak FK do źródła bezpośrednio. Zgodność binarnej kopii sprawdza publikacja. |
| MEDIA_RELEASE | T → V,access_key | +/+/+/+ | FK (T,V) do MEDIA_COPY. PK(T) ogranicza wynik do jednego wiersza, choć nie zawiera całego FK. Nie zakładać unikalności access_key. |
| MEDIA_RELEASE_LOG | seq → T,V,actor,operation,changed_utc | +/+/+/+ | FK (T,V) do MEDIA_COPY. PK, +I(T,V,seq). Historia pozostaje po wycofaniu bieżącej publikacji. |

**Stała w MEDIA_GATE.** W ujęciu dopuszczającym pusty determinant wydawca zależy nawet od pustego zbioru, a więc również od samego T przy kluczu (T,V). To techniczna redundancja obecnego profilu, bez możliwości zapisania drugiej wartości P. Po pominięciu stałej w projekcji pozostałych kolumn nie znaleziono naruszenia BCNF. Docelowo przenieść P do klucza bramki, kopii, bieżącej publikacji i odpowiadających FK, uwzględniając P w zapytaniach i historii. Dla wielu zakresów praw jednej wersji wydzielić relację zakresów, jeśli produkt ma je dopuszczać. Dzisiejszy klucz mieści jeden zestaw urządzenie, tryb i AVOD na wersję.

**Wartości wyliczane.** [Ingest](../apps/api/media/ingest.ts) wyznacza skrót z bajtów i identyfikator z aktora oraz dwóch skrótów. Ta trójka jest potencjalnym kluczem idempotencji w ścieżce aplikacyjnej, bez deklaracji UNIQUE. [Kontrola pliku](../apps/api/media/probe.ts) i ingest obecnie mapują OK na accepted, a zapisywane przyczyny odmowy na quarantine. [Publikacja](../apps/api/media/publication.ts) kopiuje skrót, sprawdza bajty i ponownie autoryzuje wydanie. Dla samych zależności kluczowych w DDL MEDIA_INGEST i MEDIA_COPY spełniałyby BCNF. Ocena ujemna wynika z pochodnych pól, gdy równość BLOB oznacza równość bajtów. Zostawić skróty jako kontrolowaną redundancję z okresową kontrolą lub liczyć przy odczycie. Dla stałej polityki wyników wyprowadzać verdict z przyczyny. Przy zmiennych politykach zachować wersję reguły i historyczny wynik. Nie zastępować klucza pliku samym skrótem.

## Komunikaty i dostarczanie

| Tabela | K → reszta | Ocena | FK, indeksy i wniosek |
|---|---|---|---|
| HOOK_INBOX | S,E → R,resource_version,body_hash,outcome,created_at | +/+/+/+ | PK. Brak FK do bieżącego zasobu. Rozróżnia aplikację i spóźnione zdarzenie. Nie wymuszać unikalności pary zasób i wersja bez potwierdzenia umowy. |
| HOOK_RESOURCE | S,R → resource_version | +/+/+/+ | PK. Bez FK i bez własnego CHECK na A/B. Najwyższa przyjęta wersja to projekcja stanu. |
| HOOK_OUTBOX | S,E → R,resource_version,created_at | +/+/+/+ | PK jest FK do HOOK_INBOX. Potencjalny rozjazd kopiowanych pól między tabelami. |
| HOOK_DELIVERY | S,E → delivery_state,attempts,next_ms | +/+/+/+ | PK jest FK do HOOK_OUTBOX. Warunek obecności next_ms przy retry nie wyznacza konkretnego terminu. +I(delivery_state,next_ms) tylko dla skanowania terminów. |
| HOOK_REPLAY | replay_id → S,E,actor,reason,at_ms,prior_attempts | +/+/+/+ | FK (S,E) do HOOK_DELIVERY. PK, +I(S,E,at_ms). Rozważyć kontrolę przedziału prior_attempts. |
| HOOK_CHECKPOINT | S,F → seq_no | +/+/+/+ | PK. Bez FK. Sprawdzić wymaganie seq_no ≥ 0 i zabezpieczyć je również w DDL. |
| HOOK_COMPARISON | report_id → S,F,report_kind,at_ms,report_body | D/D/D/D | PK, +I(S,F,report_kind,at_ms). Brak FK do kursora. Nocny raport może powstać bez wcześniejszego zapisu kursora. |

**Historia i projekcje.** [Zapis webhooka](../apps/api/media/webhook-store.ts) przyjmuje nowe wersje i oznacza starsze. Równość pól między inbox i outbox jest regułą między tabelami, a nie dodatkową zależnością wewnątrz outbox. Można ograniczyć outbox do identyfikatora oraz czasu i odczytywać dane przez JOIN albo zachować migawkę i porównywać zasób, wersję oraz outcome z inbox. Nie porównywać historycznej wersji każdego zdarzenia z bieżącym maksimum jak z wartością stałą. [Obsługa dostarczeń](../apps/api/media/delivery-store.ts) pobiera zadanie po PK i zapisuje replay razem ze zmianą stanu. Historia prób i stan bieżący mają różne znaczenie.

## Dokumenty JSON i plan kontroli

- **MEDIA_REVISION.payload.** [Walidacja wersji](../apps/api/media/index.ts) kontroluje identyfikatory źródła, okładki, ścieżek, praw i paczki. Powtarzają się identyfikatory w tracks[].source, bundle.files i bundle.rights. [Redakcja](../apps/api/media/editorial.ts) porównuje source.sha256 z digest, sprawdza terytorium i okno praw. IS JSON nie ustanawia tych zależności. Jeśli pojedyncze ścieżki i prawa staną się niezależnie edytowalne, wydzielić pozycje z FK do (P,T,V) oraz identyfikatorem w obrębie wersji. Zachować oryginalny dokument jako wersjonowaną migawkę z jednoznacznym wskazaniem źródła prawdy.
- **HOOK_COMPARISON.report_body.** [Obliczenie różnic](../apps/api/media/delivery.ts) tworzy listy missing, changed i deletions, sumy i liczności. Raport godzinowy zawiera też from, through i cursor. CHECK rodzaju raportu nie wymusza struktury JSON. Wersjonować format i sprawdzać zgodność pól z wariantem raportu. Przy potrzebie filtrowania po zasobie rozważyć osobne pozycje raportu z FK report_id. Bieżący checkpoint może legalnie wyprzedzać historyczny raport.
- **Granica 1NF.** Jeżeli listy JSON mają reprezentować wielowartościowe fakty relacyjne, taka interpretacja obu dokumentów nie spełnia 1NF, a więc i wyższych postaci. W ocenie dokumentowej D traktujemy je atomowo. Nie wnioskujemy o normalizacji ich wnętrza na podstawie typu CLOB.
- **Przed zmianami.** Na odrębnie zatwierdzonej kopii porównać katalog ograniczeń i indeksów z DDL, policzyć niespójne kopie i osierocone odwołania logiczne, sprawdzić próbę dwóch wydawców o tym samym T,V, dwóch ról z identycznym numerem rewizji, odtworzenie projekcji oraz odrzucenie rozbieżnego JSON. Zmierzyć plany i koszt zapisów przed dodaniem indeksów. Są to zalecenia do wykonania, bez zmian bazy w tym audycie.
