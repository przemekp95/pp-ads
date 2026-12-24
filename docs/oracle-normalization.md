# Oracle Free po normalizacji

## Zakres i źródła danych

[Diagram Ads](ads-erd.mmd) obejmuje 19 aktywnych tabel. Po aktualizacji starego outboxa może dodatkowo pozostać AD_OUTBOX_V0 jako archiwum. [Diagram Stream](stream-erd.mmd) obejmuje 17 tabel. Audyty z 23 grudnia opisują model przed migracją.

- HOUSE_CAMPAIGN przechowuje autora oraz wskazanie bieżącej wersji. Odroczony FK wymaga istnienia wersji przy zatwierdzeniu transakcji. HOUSE_REVISION przechowuje pola wersji w kolumnach. Jedna kombinacja wydawcy, materiału, kategorii i miejsca dotyczy jednej rewizji. Osobna tabela reguł będzie potrzebna przy wielu niezależnych kombinacjach. Panel odtwarza dokument z kolumn. Ranking pobiera tylko pola niezbędne do wyboru.
- AD_CHOICE zachowuje oryginalny wynik dla powtórzeń. Nowe trafienie i rezerwacja tworzą parę przy zatwierdzeniu. AD_HOLD utrwala cenę oraz dzień warszawski z chwili decyzji. AD_SETTLEMENT zachowuje wynik operacji i obciążenie. Zapis wymaga zgodności z rezerwacją. Korekty wymagają osobnej procedury księgowej. Bezpośrednie aktualizowanie kwot historycznych jest zablokowane.
- AD_BALANCE i AD_DAILY nadal przechowują salda do odczytu w transakcji. AD_REPORT odświeża się asynchronicznie. Uzgadniaj z księgą według [procedury sald](ledger.md). Po zmianie schematu powrót do kodu sprzed normalizacji wymaga odtworzenia zgodnej bazy.
- AD_OUTBOX zachowuje identyfikator firmy dla filtrowania. Klucze złożone pilnują zgodności firmy, kampanii, rezerwacji i potwierdzenia. HOOK_OUTBOX zachowuje dane do wysyłki i wskazuje pasujący wpis applied w HOOK_INBOX. Odtwarzaj komunikaty z zapisanej wersji zdarzenia.
- W Stream klucze bramek i kopii obejmują wydawcę, tytuł i wersję. Publikacja wskazuje jedną wersję dla pary wydawca i tytuł. Dotychczasowy profil aplikacji obsługuje pp. Kontrola dostępu kolejnych wydawców wymaga odrębnego wdrożenia. Dokument rewizji, logi akceptacji i pliki publikacji utrwalają historię. Publikacja porównuje skróty z bajtami i wersją. Przy rozbieżności najpierw sprawdź źródło, bez nadpisywania historii.
- MEDIA_ROLE_AUDIT identyfikuje zmianę przez osobę i numer jej rewizji. Ingest operatora odwołuje się do właściwego wpisu. Rewizja zero obejmuje m.in. administratora bez roli operatora.

## Aktualizacja lokalnej instalacji

1. Zatrzymaj wszystkie procesy zapisujące i zachowaj poprzedni build. Wykonaj spójny eksport obu schematów Oracle Data Pump, zapisz sumę i sprawdź import na osobnej instancji. Ustal z oryginalnego środowiska, kiedy zaczęto księgować rezerwacje. Data utworzenia tabeli po odtworzeniu kopii nie wyznacza tej granicy.
2. Przed zmianami porównaj nagłówki, wersje, autora, spoty i stare decyzje z rezerwacjami. Sprawdź, czy stare kampanie bez tenant_id należą do jedynej firmy demonstracyjnej pp-solutions. Przy konfliktach zatrzymaj aktualizację. Zachowaj źródło do wyjaśnienia. Oracle zatwierdza DDL niezależnie od późniejszego błędu.
3. Po npm ci i npm run build uruchom migracje Stream w FREEPDB1 w kolejności z scripts/isolation.sh. Skrypt jest dla standardowego Compose. Dla niezależnej kopii uruchom te same pliki SQL bezpośrednio w jej kontenerze. Przed zwolnieniem ograniczenia pp migracja publication-keys.sql przypisuje stare kopie i logi do pp i zmienia FK.
4. Uruchom pojedynczy proces migracyjny Ads. Normalny start działa bez parametrów dla nowych instalacji i danych z pełną księgą. Jeśli istnieją starsze trafienia bez rezerwacji, domyślna migracja odmawia ich przyjęcia. Wyłącznie dla potwierdzonych historycznych danych ustaw LEDGER_START_UTC na zweryfikowany moment rozpoczęcia księgowania w formacie ISO z końcówką Z i wykonaj poniższą procedurę offline. Sprawdź adres PP_DB_CONNECT przed połączeniem.

```sh
node --env-file=.local/db.env --input-type=module <<'JS'
import {connect,closeAdsPool,migrateHouse,migrateDecisions} from './dist/apps/api/ads/index.js'
const value = process.env.LEDGER_START_UTC
if (!value?.endsWith('Z') || !(Date.parse(value) < Date.now())) throw Error('Verify UTC cutoff')
await connect()
try {
  await migrateHouse()
  await migrateDecisions(new Date(value))
} finally {
  await closeAdsPool()
}
JS
```

5. Zweryfikuj liczbę i treść wszystkich wersji, stan FK, wyzwalaczy i widoków, liczbę historycznych decyzji oznaczonych PRE_LEDGER oraz saldo. Powtórz migrację bez daty. Sprawdź działanie obu API przed wznowieniem ruchu. Historyczne trafienia muszą wskazywać właściwą rewizję i spot, pozostają bez rezerwacji i nie generują opłat.
6. W razie niezgodności zatrzymaj procesy, zachowaj diagnostykę i odtwórz poprzedni build z odpowiadającym mu eksportem w oddzielnej instancji. Po wznowieniu ruchu najpierw uzgodnij późniejsze zapisy. Stary kod wymaga kolumny payload, którą migracja usuwa po kontroli JSON_EQUAL.

## Próby lokalne

Na kopii z 24 grudnia 2026 zachowano 15 kampanii, 90 rewizji i 34 decyzje. Sześć trafień sprzed utworzenia AD_HOLD miało zgodny spot i wersję. Nie powstały fikcyjne rezerwacje. Przed migracją tabele rezerwacji i rozliczeń były puste. Scenariusze zapisu sprawdzono na odrębnych danych syntetycznych.

W tests/campaign-scale.mjs przy 10 000 pasujących kampanii wybór przy projekcji dokumentu w SQL zajął 309,82 / 299,68 / 297,48 ms. Po przejściu na wybrane kolumny było to 124,49 / 136,98 / 122,27 ms. W obu wariantach wykonano cztery polecenia SQL i 80 pobrań porcji. Przy 500 kampaniach mediany wyniosły 21,46 i 12,81 ms. To porównanie dwóch wariantów po migracji na lokalnym Oracle Free. Nie jest pomiarem produkcyjnym ani gwarancją czasu odpowiedzi.
