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
