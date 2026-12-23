# Rozliczenie syntetycznej kampanii v1

Lokalny profil D0 Development. Rozliczenie jest wewnętrzne, bez płatności i faktur. Odtwarzacz zgłasza pierwszą wyrenderowaną klatkę. Podpis potwierdza kontekst przerwy, ale sam w sobie nie dowodzi odtworzenia. Posiadacz koperty może wysłać potwierdzenie i zobaczyć sumy kampanii. Przed produkcją konieczne są osobna autoryzacja raportów i wiarygodna weryfikacja sygnałów odtwarzacza.

PP Ads przyjmuje POST z tą samą kopertą JSON co [decyzja](decisions.md). Wskazany tam brak księgowania dotyczy wcześniejszego etapu. Każda pozycja pre-roll, mid-roll i post-roll wymaga pasującego placementu kampanii. Żądania używają tej samej sesji w obrębie seansu i osobnego occurrence dla każdej przerwy.

| Ścieżka pod /api/v1/decisions/ | Zachowanie |
|---|---|
| confirm | Po pierwszej klatce zmienia held w spent, księguje koszt rezerwacji w mikro-PLN |
| release | Przed pierwszą klatką w razie rezygnacji zmienia held w released i zapisuje zero |
| report | Zwraca stan wystąpienia oraz bieżące sumy jego kampanii |

Odpowiedź 201 zawiera state, duplicate, campaign, count (liczba wydanych rezerwacji ze stanem spent), spentMicros, reservedMicros i reconciled. Ostatnie pole sprawdza każdą rezerwację wobec zapisu w AD_SETTLEMENT. Kwotę wyznacza Oracle z wcześniej utrwalonej rezerwacji. AD_HOLD i AD_SETTLEMENT zmieniają się w jednej transakcji pod blokadą kampanii. Klucz główny occurrence ogranicza zapis do jednego zdarzenia końcowego.

Po niepewnej odpowiedzi powtórz identyczną operację w terminie ważności kontekstu. Powtórzenie zwraca duplicate=true i aktualne sumy. Sprzeczne zakończenie lub zmiana podpisanego kontekstu pod tym samym identyfikatorem daje 409, brak przydziału 404, błędny podpis lub nieważna koperta 403. Rezerwacja wygasa logicznie po upływie ważności, maksymalnie po 60 s. Wygasła koperta nie służy do odczytu raportu historycznego. Brak automatycznego obciążenia po terminie.

## Próba restartu procesu

Na osobnej instancji Oracle Free z PP_DEMO po przygotowaniu mediów i kompilacji ustaw PP_PROOF=1, PP_PROFILE=local, PP_SERVICE=ads oraz PP_DB_CONNECT, DB_PASS, ISSUER_KEY, AUTHOR_TOKEN i REVIEWER_TOKEN z prywatnej konfiguracji próby. Uruchom `node tests/ledger.mjs`. Test tworzy kampanię z losową kategorią, pozostawia historię i sam uruchamia dwa kolejne procesy na wolnych portach loopback.

Próba obejmuje zwolnienie, odmowę po wyczerpaniu limitu, odrzucenie treści odpowiedzi potwierdzenia po otrzymaniu nagłówków, restart PP Ads, sześć równoległych ponowień, sprawdzenie raportu i niezależny odczyt Oracle. Oczekiwane są jedno obciążenie 20 000 mikro-PLN, jedno zwolnienie z zerową kwotą i zero blokad budżetu. Test wysyła sygnał pierwszej klatki przez HTTP. Weryfikacja renderowania w przeglądarce i odtworzenie bazy z kopii stanowią osobne próby.

## Zamykanie rezerwacji i współbieżność

Aplikacja Ads i profil łączony przy starcie i co 5 sekund uruchamiają pojedynczą partię do 128 rezerwacji. Indeks funkcyjny AD_HOLD_DUE zawiera termin wyłącznie dla held. Proces pomija kampanie zajęte przez inną transakcję (SKIP LOCKED). Po uzyskaniu blokady ponownie sprawdza stan i termin. Jedna transakcja zmienia stan na released oraz dopisuje zerowe rozliczenie. Kolejna próba po błędzie, przerwaniu lub restarcie znajduje wciąż otwarte wpisy. Blokada i zaległe partie mogą wydłużyć czas sprzątania ponad 5 s. Przy powtarzającym się komunikacie Reservation expiry failed sprawdź blokady, uprawnienia oraz istniejące rozliczenia dla held. Nie usuwaj księgi ani nie powtarzaj obciążenia.

Zegar Oracle wyznacza granicę wygaśnięcia przy wiążącej ocenie budżetu i rozliczeniu po uzyskaniu blokady kampanii. Wstępna selekcja także używa czasu Oracle. Weryfikacja podpisu nadal korzysta z zegara instancji, dlatego należy synchronizować czas. Raport wystąpienia czyta jego stan, przyrostowe saldo i sumę aktywnych blokad w jednym zapytaniu bez blokady zapisu. Zapis końcowy zmienia stan i księguje poprzez jeden blok PL/SQL w transakcji aplikacji.

## Salda i odzyskiwanie

AD_HOLD_DELTA utrzymuje koszt rezerwacji spent, liczbę emisji i koszt dnia Europe/Warsaw. AD_SETTLEMENT_DELTA aktualizuje faktyczne obciążenie. Oba triggery blokują kampanię przed sprawdzeniem drugiej strony, aktualizują licznik niezgodności i zgłaszają zmianę do [audytu](async-report.md). Wycofanie transakcji cofa również te zmiany. Aktywne blokady obliczamy na moment odczytu, bo czas upływa także bez zapisu. Ograniczenia kontaktów sprawdzamy osobno po sesji i kampanii.

Pierwsza migracja wymaga przerwy w zapisach. Uruchom jedną replikę Ads, sprawdź stan obu triggerów i zgodność audytu z księgą przed przywróceniem ruchu. Przy każdym starcie porównujemy sumy i dni z historią w obu kierunkach. W razie różnic odtwarzamy je pod wyłączną blokadą rezerwacji i rozliczeń, a następnie zlecamy audyt. Błąd blokady lub niepoprawny trigger zatrzymuje start. Koszt sprawdzenia rośnie z historią, także przy skalowaniu. Zmiana treści istniejącego triggera wymaga osobnej migracji wersjonowanej.

Przy wycofaniu zatrzymaj ruch, wróć do poprzedniego obrazu i pozostaw zgodne dodatkowe tabele i triggery. Przy awarii triggera wstrzymaj zapisy do naprawy i ponownej weryfikacji. Nie usuwaj księgi. Test regresji uruchom przez `node --test tests/balances-oracle.mjs`.

Po kompilacji i z lokalnym obrazem Free wykonaj `node --test tests/expiry-oracle.mjs`. Osobny kontener sprawdza przesunięcie zegara, zajętą i wolną kampanię, konkurencyjne sprzątanie, niezmienność kwoty oraz wykrycie niespójnego historycznego zwolnienia. Przy wycofaniu aplikacji pozostaw indeks i wpisy released. Poprzedni kod je rozumie, ale ponownie wymaga obsługi zaległych held.

Potwierdzenie i zwolnienie najpierw zatwierdzają wspólnie zmianę AD_HOLD i wpis AD_SETTLEMENT. Dopiero potem, na tym samym połączeniu, wykonują odczyt raportu. Kampania jest już odblokowana. Raport może więc obejmować inne rozliczenia zatwierdzone pomiędzy zapisem a odczytem. Błąd odczytu po COMMIT oznacza niepewny wynik po stronie klienta. Klient powtarza to samo wystąpienie i tę samą operację w terminie ważności. Test awarii po zapisie sprawdza duplicate=true i kwotę bez dodatkowego naliczenia. To nie jest gwarancja ponowienia po wygaśnięciu podpisu.
