# C3 · Akta sporu (#57–58)

Lokalny scenariusz syntetyczny, kwoty w groszach. Kod sterujący przekazuje do
`openDispute` zaufane obiekty `EvidenceClaims`, `Quotes` i `Settlement`.
Finanse podają identyfikator sprawy, termin w ms, kwotę i listę identyfikatorów
emisji. Własne pole `acceptanceId` oraz bezpośrednie `EvidenceClaims.dispute`
są odrzucane. Bazowe `Claims` pozostaje wewnętrznym modelem z zaufanym wejściem.
Nie należy udostępniać go jako alternatywnej ścieżki zgłoszeń.

Akta zawierają zamówienie z akceptującym, czasem i wersją oferty, wskazane
wiersze obciążeń wraz z numerem kroku, wystąpieniem i zdarzeniem oraz stan
sprawy. Kluczem akceptacji jest ID zamówienia. Wpisy muszą pochodzić z tej
samej firmy, transakcji i zamówienia oraz odpowiadać warunkom oferty.
Identyfikatory zdarzeń są unikalne w księdze C3. Wczytanie historii i indeksacja
zajmują O(n + k) czasu i pamięci dla n kroków i k żądanych emisji, dodatkowo
odczytywany jest stan roszczeń zamówienia. Po odczycie księgi domena ponownie
sprawdza uprawnienia. Pełne akta są składane przy wywołaniu, w sporze zapisywane
są referencje. Odtworzenie wymaga dostępu do tych samych źródeł.

Uruchom `node --import tsx --test tests/c3-dispute.test.ts`. Test korzysta
z rzeczywistej logiki zamówień, uprawnień, kwot i roszczeń oraz podstawionego
odczytu historii. Dwie niezależne sprawy blokują po 12 300 gr i odrzucają
równoległy zwrot. Na granicy terminu finanse otrzymują alarm w odczycie
stanu. Wygrana przywraca 12 300 gr dostępnych, przegrana pozostawia 0 gr
i pauzę. Oba wyniki mają pojedynczy wpis wyniku i opłaty 7 gr. Identyczne
ponowienie nie zmienia sald, sprzeczny wynik lub opłata powoduje odmowę.
Test nie wysyła powiadomień ani dyspozycji finansowych.

Dwa testy SQLite zamykają i ponownie otwierają dziennik roszczeń przed
rozstrzygnięciem oraz po nim. Katalog uprawnień, zaakceptowane zamówienie,
historia i klucz dziennika pozostają w procesie testowym. W obu wariantach
ponowienie zachowuje jeden wynik i jedną opłatę.

## Integracja z Oracle

Po przygotowaniu syntetycznego spotu i kompilacji uruchom `node tests/c3-flow.mjs` w warunkach współdzielonej rezerwacji jednorazowego Oracle. Dla pierwszej emisji nieznane zdarzenie nie utworzyło sporu. Sprawa oparta na rzeczywistym wpisie syntetycznej księgi zablokowała następną decyzję. Ponowne zgłoszenie pozostawiło jedną sprawę. Po wygranej wznowiono emisję. Po restarcie Oracle i ponownym otwarciu dziennika SQLite porównano odpowiednio pełną historię i stan roszczeń. Proces testowy pozostał uruchomiony.

W próbie na bazie `db0c294` z tym adapterem 1000 emisji zużyło 20 zł netto. Symulowany zwrot wyniósł 98,40 zł brutto. SHA-256 historii `2d4c949a3e1178fd25885a432a0d728eee3a9b45a491a7da572a1d3c52bb2ad3`. Pole `caseEvidenceHash` identyfikuje dowody z chwili otwarcia. Nie potwierdza uznania sprawy przez operatora płatności.
