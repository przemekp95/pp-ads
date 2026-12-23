# A1.2 • decyzja dla pokazu lokalnego

[Odtwarzacz](http://127.0.0.1:4317/#avod) korzysta z kampanii v1. W panelu ustaw PP Stream, orbita, science, pre-roll i aktywne okno UTC. Prześlij spot demo, zatwierdź drugą rolą i uruchom. Brak dopasowania prowadzi bezpośrednio do filmu. Kampanie o innej pisowni pól nie pasują. Stary pokaz CSAI z rozliczeniem jednej kampanii pozostaje na #stream. Tryb #avod nie obciąża salda.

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

Przy ponad 500 aktywnych wpisach moduł zwraca brak reklamy z przyczyną preview_capacity, zamiast sortować niepełny zbiór. Obsługa prowadzona jest jednym zapytaniem o bieżące wersje bez plików. Dla tego pokazu koszty, dzienne wydatki i kontakty zaczynają się od zera przy każdej decyzji. Reguły rankingu testują także niezerowe salda. Trwałe rezerwacje, ruchome limity i tempo po pauzie wymagają #12–13. Bez nich nie włączać płatnej emisji. Retencja i klucze produkcyjne wymagają D0 i #8.

Uruchom npm run decision:test po starcie demo. Dodaj -- --browser, aby obejrzeć przebieg w teście Chromium. Test tworzy kampanię o priorytecie 100, po próbie ją kończy i zostawia historię. Uruchamiaj na wydzielonej bazie syntetycznej bez konkurencyjnej kampanii o maksymalnym priorytecie i budżecie. CI używa świeżej instancji. Przy cofnięciu zachowaj tabelę AD_CHOICE, pliki kluczy i wolumen. Przywróć poprzedni build i sprawdź oryginalny seans.
