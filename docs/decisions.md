# A1 • decyzje i rezerwacje lokalne

[Odtwarzacz](http://127.0.0.1:4317/#avod) korzysta z kampanii v1. W panelu ustaw PP Stream, orbita, science, pre-roll i aktywne okno UTC. Prześlij spot demo, zatwierdź drugą rolą i uruchom. Brak dopasowania prowadzi bezpośrednio do filmu. Kampanie o innej pisowni pól nie pasują. Stary pokaz CSAI z rozliczeniem jednej kampanii pozostaje na #stream. Tryb #avod rezerwuje wewnętrzny budżet do końca ważności kontekstu. Brak księgowania emisji w tej ścieżce.

## Granice zaufania

1. POST /api/v1/stream/break przyjmuje wyłącznie JSON z polem vp9 typu boolean. Wydawca serwerowy wiąże jednorazową sesję seansu i wystąpienie przerwy (dwa UUID), wydawcę, treść, kategorię, placement, 10 s, listę kodeków, zakres sesyjny, prawa do syntetycznej Orbity i ważność 60 s. Klucz HMAC-SHA-256 powstaje w .local/issuer.env. Nie przekazuj go do klienta. Każdy nowy seans oznacza nowy kontekst. To profil lokalny bez uwierzytelniania abonenta.
2. POST /api/v1/decisions przyjmuje cały wynik pierwszego żądania (context i signature). Sprawdza podpis przed odczytem. Odpowiedź zawiera fill oraz przy wyborze campaign, spot i version. Próba ponowienia używa tej samej koperty, bez ponownego tworzenia sesji. Oracle przechowuje identyfikator wystąpienia, podpis, wybór i przyczynę. Wynik jest stały w okresie ważności kontekstu. Wygaśnięcie daje 403 również przy powtórzeniu. Powtórzenie nie przedłuża dostępu.
3. POST /api/v1/decisions/media przyjmuje tę samą kopertę. Czyta BLOB wyłącznie dla zapisanego wyboru. Przy braku wyboru zwraca 404. Klient nie podaje identyfikatora pliku. Odpowiedzi v1 mają no-store. Limit lokalnego odtwarzacza dla całej ścieżki decyzji i pobrania wynosi 3 s. Osobny limit 3 s chroni przed zastojem odtwarzania.

## Macierz i dowody

| Próba | Oczekiwany wynik | Test |
|---|---|---|
| Obca domena wydawcy, podmienione pola, zły podpis, wygaśnięcie | odmowa 403 przed użyciem wyniku | signature.test.ts, decision-http.mjs |
| Dwanaście równoległych POST tego samego wystąpienia | jeden rekord, identyczne odpowiedzi | decision-http.mjs |
| Zmieniony i ponownie poprawnie podpisany placement pod tym samym UUID | 409 | decision-http.mjs |
| Brak praw, za krótka przerwa, brak VP9 lub uprawnionej sesji | brak reklamy, powód wyłącznie w bazie | rank.test.ts, decision-http.mjs |
| Szkic, pauza, brak spotu, czas poza [start,end), obcy kontekst | pominięcie | rank.test.ts |
| Różne priorytety, niedobory i remisy | malejący priorytet, malejący niedobór w mikro-PLN, stabilny skrót wystąpienia i kampanii | rank.test.ts |
| Pauza po decyzji | powtórzenie zachowuje wynik, nowy seans pomija kampanię | decision-http.mjs |
| Odtwarzanie | właściwy BLOB i przejście do filmu | decision-http.mjs, avod.mjs |

## Transakcja i ograniczenia

Pierwszy odczyt sprawdza wystąpienie. Przy braku wyniku Oracle pobiera do 501 aktywnych wersji wraz z saldami, kontaktami i parametrami tempa, bez BLOB. Powyżej 500 zwraca brak reklamy (capacity). Wiersz kampanii chroni równocześnie saldo i limit kontaktów. To również blokada używana przy pauzie i edycji. Po uzyskaniu blokady serwer ponownie ocenia całą pulę. Zmiana lidera oznacza cofnięcie do punktu zapisu przed blokadą. Maksymalnie trzy próby, potem brak reklamy (contention). Timeout lub błąd bazy kieruje odtwarzacz do treści. Po utracie odpowiedzi ponów tylko tę samą ważną kopertę. Unikalny klucz wystąpienia chroni wspólny zapis decyzji, AD_HOLD i AD_OUTBOX. Awaria zapisu outbox wycofuje całość.

Kwota jednej emisji to 10 razy CPM w groszach, w mikro-PLN. Cena i wersja są ustalane przy rezerwacji. Funkcja periodGrosz zaokrągla sumę okresu do grosza, połówki w górę jako założenie testowe. Saldo obejmuje wydane środki i niewygasłe rezerwacje. Dzień wynika z chwili decyzji w Europe/Warsaw. Cap sesji liczy poprzednie 24 h, bez kontaktów dokładnie na granicy. Seans lokalny nie dostarcza stabilnego identyfikatora między sesjami. Nie ma targetowania między urządzeniami. Wygaśnięcie wyłącza rezerwację z sum, bez fizycznego kasowania. Retencja, konsument outbox, potwierdzenie pierwszej klatki i księgowanie produkcyjne pozostają poza tym zakresem. [Krzywa po pauzie](pacing.md).

## Powtórzenie odbioru

Uruchom npm run decision:test po starcie syntetycznego demo na wydzielonej bazie bez konkurencyjnych kampanii. npm uruchamia najpierw tests/reservations.mjs, potem test HTTP. Dodaj -- --browser, aby sprawdzić film w Chromium. Testy pozostawiają historię kampanii. Zmiany schematu są addytywne. Przy cofaniu najpierw wstrzymaj kampanie, zachowaj tabele, wolumen i klucze. Nie uruchamiaj kampanii ze starszego buildu ignorującego limity.

Do próby #14 użyj osobnego Oracle Free na 127.0.0.1:1521/FREEPDB1 ze schematami PP_DEMO i PP_STREAM, katalogiem Orbita i wygenerowanymi lokalnie danymi dostępowymi. W środowisku testowym ustaw PP_DB_CONNECT na ten adres oraz DB_PASS, STREAM_PASS, ISSUER_KEY, AUTHOR_TOKEN i REVIEWER_TOKEN z prywatnych plików. Ustaw PP_PROFILE=local i PP_PROOF=1. Po npm run media i npm run build uruchom node dist/apps/api/main.js (loopback 4318). W drugiej sesji z tą samą konfiguracją wykonaj node tests/acceptance-u3.mjs. Test wymaga Chromium i syntetycznego spotu. Nagranie w .local/u3 obejmuje wyłącznie odtwarzacz. Przypadki negatywne używają na serwerze testowym podpisanych wariantów kontekstu, rzeczywistego API i kontroli w Oracle. Dwie role w automatyzacji wymagają jeszcze potwierdzenia przez dwóch użytkowników.
