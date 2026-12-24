# Oracle PP Ads • przegląd normalizacji schematu PP_DEMO

> Audyt historyczny sprzed migracji. [Bieżący model, procedura aktualizacji i wyniki](oracle-normalization.md). Diagramy pokazują stan po migracji.

**Najważniejsze ryzyka** dotyczą niespójnego wyboru spotu, kwot i uprawnień. W pierwotnej wersji przed wdrożeniem sald rozpoznano 13 tabel, 13 PK, 2 dodatkowe klucze kandydujące, 8 FK i 3 jawne polecenia tworzenia indeksów. To analiza definicji, bez połączenia z bazą. Nie potwierdza stanu fizycznego instancji, jakości danych ani użycia indeksów. Obejmuje migracje federacji w drzewie roboczym z 23 grudnia 2026. Pomija PP_STREAM, klony odtworzeniowe i tabele tworzone tylko na potrzeby testów.

## Priorytety przed zmianą modelu

1. **Wysoki • spójność kampanii.** Panel w [house-store.ts](../apps/api/ads/house-store.ts) czyta spot przez relacyjny `spot_id`. Ranking pobiera `spot`, `id`, `version` i cenę z dokumentu House. Decyzja zwraca spot z zapisanego wyniku. Poprawny składniowo JSON może wskazywać inną kreację lub rewizję. FK rezerwacji potwierdza istnienie rewizji, ale nie jej zgodność z wybranym spotem. Przed migracją porównać obie reprezentacje, uwzględnić brak spotu w szkicu, zablokować niespójne emisje i dopiero potem przenieść identyfikatory oraz pola wyboru do typowanych kolumn. Nie przepisywać historii bez ustalenia źródła prawdy.
2. **Wysoki • rozliczenie.** Aktualizacja stanu i wstawienie rozliczenia są w jednej transakcji pod blokadą kampanii. [receipt](../apps/api/ads/ledger.ts) uzgadnia kwotę i stan. DDL osobno dopuszcza np. zwolnienie z dodatnim obciążeniem. Dodać kontrolę pary stan–kwota, porównanie wydatku z rezerwacją oraz kontrolę brakujących i nadmiarowych finalizacji. Zachować unikalność wystąpienia i próbę powtórzenia po utracie odpowiedzi.
3. **Wysoki • federacja, poprawione lokalnie.** [Powiązanie sesji](../apps/api/ads/federation.ts) sprawdza aktualny tenant, rolę i aktywność. Niezależny test na Oracle Free potwierdził przywrócenie starej sesji po cofnięciu zmiany roli. Wyzwalacz PP_LOGIN_INVALIDATE usuwa kody i sesje w tej samej transakcji. Powtórzenie scenariusza dało 401.
4. **Średni • migracje.** `IF NOT EXISTS` nie porównuje istniejących definicji. Obsługa ORA-01430 przy dodawaniu `tenant_id` nie sprawdza typu, nullowalności ani wartości historycznych. Zweryfikować przynależność starych kampanii przed przyjęciem domyślnego `pp-solutions`. W przyszłym audycie porównać kolumny, ograniczenia i ich statusy oraz kolejność kolumn indeksów w słowniku Oracle z DDL. Wprowadzić wersjonowane migracje i kontrolę ich sum.

## Klucze, zależności i postacie normalne

[Diagram Mermaid](ads-erd.mmd) pokazuje tylko zadeklarowane FK. Linia ciągła oznacza FK uczestniczący w PK dziecka, przerywana pozostałe FK. Typy skrócono, `timestamp_tz` oznacza TIMESTAMP WITH TIME ZONE. Oba pola UK w PP_MEMBER tworzą jeden klucz. Brak linii między tenantami a kampaniami jest zamierzony.

W tabeli pierwszy klucz to PK. Każdy podany klucz wyznacza wszystkie pozostałe atrybuty danego wiersza. FD oznacza zależność funkcyjną. Znak **+** oznacza brak wykrytego naruszenia przy opisanych FD, **−** oznacza naruszenie dla reguły aplikacyjnej, **~** oznacza ocenę warunkową opisaną poniżej. Ocena dotyczy logicznego modelu bieżących zapisów. Sam DDL nie ujawnia wszystkich zależności biznesowych. NULL rozpatruję jako opcjonalność pola. BLOB i dokument traktuję jako pojedyncze wartości na granicy SQL. Osobno oceniam własności odczytywane wewnątrz JSON.

| Tabela i źródło | Klucze kandydujące i FD | 1NF | 2NF | 3NF | BCNF | FK, indeksy i wyjątki |
|---|---|---|---|---|---|---|
| [SCHEMA_VERSION](../apps/api/ads/db.ts) | version, brak atrybutów niekluczowych | + | + | + | + | Bez FK. MAX(version) nie dowodzi kompletności migracji. |
| [CAMPAIGN](../apps/api/ads/campaign.ts) | id → budget, cpm, cap | + | + | + | + | Bez FK. Obsługa id=1 to konwencja demo. |
| [IMPRESSIONS](../apps/api/ads/ads.ts) | token → viewer, cost, expires, charged, retries | + | + | + | + | Bez FK do CAMPAIGN. Nie scalać kosztów demo z księgą v1. Dla wielu kampanii potrzebna jawna identyfikacja. |
| [HOUSE_CAMPAIGN](../apps/api/ads/house-store.ts) | id oraz created_seq, każdy wyznacza drugi, version i tenant_id | + | + | + | + | IDENTITY UNIQUE. HOUSE_TENANT_PAGE(tenant_id,created_seq). Brak FK bieżącej wersji i tenanta. |
| HOUSE_SPOT | id → video | + | + | + | + | Bez FK i identyfikatora właściciela. Nie zakładać unikalności treści. |
| HOUSE_REVISION | (campaign_id,version) → spot_id, payload | ~ | ~ | ~ | ~ | campaign_id → HOUSE_CAMPAIGN.id, opcjonalny spot_id → HOUSE_SPOT.id. PK pokrywa pierwszy FK. |
| [AD_CHOICE](../apps/api/ads/decisions.ts) | occurrence → fingerprint, outcome, reason, created_at | ~ | + | ~ | ~ | Bez FK. Brak UNIQUE na fingerprint. Wynik może oznaczać brak reklamy. |
| [AD_CURVE](../apps/api/ads/reservations.ts) | (campaign_id,version) → origin_ms, baseline | + | + | + | + | Cały PK jest FK do HOUSE_REVISION. Punkt startowy zależy od konkretnej rewizji. |
| AD_HOLD | occurrence → pozostałe pola. created_ms → day_key, (campaign_id,version) → micros przy stałej cenie rewizji | + | + | − | − | PK → AD_CHOICE. Para → HOUSE_REVISION. AD_HOLD_BALANCE(campaign_id,state,expires_ms). |
| AD_OUTBOX | event_id → stan, próby, dzierżawa, typ, kontekst | + | + | ~ | ~ | FK do kampanii i opcjonalnie rezerwacji. Kopia firmy na potrzeby filtrowania. |
| AD_EVENT_HISTORY | seq → event_id, akcja, próba, czas, operator, powód | + | + | + | + | Dziennik operacji. |
| AD_EVENT_RECEIPT | event_id → firma, kampania, typ, czas | + | + | ~ | ~ | Projekcja konsumenta z unikalnym kluczem. |
| [AD_SETTLEMENT](../apps/api/ads/ledger.ts) | occurrence → result_state, debit_micros, recorded_ms. Obecnie debit_micros → result_state | + | + | − | − | PK → AD_HOLD. Zero przy released, dodatnia kwota przy spent wynika z kodu. |
| [PP_MEMBER](../apps/api/ads/federation.ts) | principal_id oraz (issuer,subject_id) → pozostałe pola | + | + | + | + | Bez FK. Jedno przypisanie firmy i roli na tożsamość. Nie wykazano FD od samego issuer ani subject_id. |
| PP_LOGIN | digest → principal_id, tenant_id, actor_role, stage, expires | + | + | ~ | ~ | principal_id → PP_MEMBER.principal_id przez FK. PP_LOGIN_OWNER(principal_id). Digest zmienia się przy wymianie kodu. |

### Interpretacja wyjątków

- **HOUSE_REVISION.** Na poziomie niepodzielnego dokumentu nie wykryto naruszenia BCNF. Po rozwinięciu [House](../packages/contracts/house.ts) niezmienny author zależy tylko od campaign_id, co narusza 2NF i kolejne postacie. Przenieść autora do nagłówka. Actor i updated dotyczą wersji. IS JSON nie sprawdza kontraktu, zgodności kluczy ani typów biznesowych. Rozważyć odroczony FK nagłówka (id,version) do rewizji po obsłużeniu cyklicznego wstawiania.
- **AD_CHOICE.** VARCHAR2 zawiera serializowany wynik bez IS JSON. Dla niepodzielnego wyniku brak dowodu naruszenia BCNF. Po rozwinięciu [wyniku](../apps/api/ads/rank.ts) reason wyznacza fill przy obecnym słowniku, a w podzbiorze trafień rewizja wyznacza spot. Oddzielić wynik trafienia od odmowy i składać odpowiedź z kluczy rezerwacji lub wersjonować oraz porównywać niezmienną kopię. Powtórzenie nie powinno ponownie wybierać kampanii.
- **AD_HOLD.** Dzień wynika z czasu według Europe/Warsaw, cena z CPM rewizji × 10. Utrwalone wartości chronią historyczne rozliczenia. Udokumentować wersję taryfy i regułę kalendarza, sprawdzać zgodność na zapisie. Gdy taryfa stanie się zmienna na poziomie emisji, ponownie ocenić FD ceny. Stan expired jest wyliczany, w kolumnie pozostaje held.
- **AD_SETTLEMENT.** Zachowanie jawnego wyniku jest uzasadnione audytem. Można wyprowadzać go w widoku tylko przy utrzymaniu reguły kwot. Dla darmowych emisji lub korekt reguła może przestać obowiązywać.
- **AD_OUTBOX.** Identyfikator łączy typ z wystąpieniem lub wersją kampanii. Firma jest kopiowana z kampanii w transakcji biznesowej. Ograniczenia FK nie kontrolują samodzielnie zgodności firmy przy ręcznym SQL. Historia i potwierdzenie odnoszą się do zdarzenia.
- **PP_LOGIN.** Dla migawki z chwili wydania kodu principal_id nie musi wyznaczać roli i tenanta w całej historii. Brak wykazanego naruszenia BCNF przy tej interpretacji. Dla kopii wyłącznie bieżącego przypisania principal_id wyznaczałby oba pola bez bycia nadkluczem, co narusza 3NF i BCNF. Nie usuwać porównania uprawnień bez mechanizmu unieważniania.

## Indeksy i warunki odbioru

PK i UNIQUE podano jako ograniczenia. Nie liczono indeksów fizycznych, LOB ani automatycznie tworzonych struktur. Dwa FK nie mają pełnego pokrycia początkowymi kolumnami kluczy lub jawnych indeksów. To HOUSE_REVISION(spot_id) i AD_HOLD(campaign_id,version). Drugi ma jedynie prefiks campaign_id w indeksie salda. Przed dodaniem obu porównać plany, blokady przy zmianie rodzica, odczyty logiczne i koszt zapisu na reprezentatywnej liczbie rewizji. Nie ma podstaw do twierdzenia, że indeksy poprawią czas odpowiedzi.

Po usunięciu granicy 500 sprawdzić globalny wybór wszystkich dopasowanych kampanii w [reservations.ts](../apps/api/ads/reservations.ts). Zapytanie kwalifikuje przez JSON_VALUE bez filtra tenant_id, podczas gdy panel filtruje według firmy. Uzgodnić, czy wspólna pula dla wydawcy jest wymagana. Sprawdzić wpływ dużej liczby kampanii jednej firmy na czas wyboru dla pozostałych. Odbiór zmian wymaga zerowej liczby niespójnych rewizji, osieroconych aktywnych wskazań i niezgodnych rozliczeń, testu odwołania uprawnień oraz porównania planów przed i po. Żadnej z tych prób na bazie nie wykonywano w tym przeglądzie.

## Rozszerzenie o salda i raporty

AD_BALANCE zależy od kampanii, AD_DAILY od pary kampania i dzień. Obie projekcje celowo powielają agregaty księgi dla szybkiej kontroli limitów. AD_REPORT_SIGNAL i AD_REPORT mają osobne klucze kampanii bez FK, aby odświeżanie nie blokowało zapisu sygnału na tym samym wierszu. Spójność między projekcjami sprawdzamy przez porównanie rewizji i niezależne przeliczenie historii. Ich danych nie należy edytować ręcznie. Zobacz [procedurę odbudowy](ledger.md) i [ERD](ads-erd.mmd).
