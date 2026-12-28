# Decyzje HTTP w lokalnym D15

W Grafanie otwórz **PP • lokalny ruch HTTP** (`pp-local-http`). Panele 6–9 odpowiadają na cztery pytania.

| Pytanie | Odczyt |
| --- | --- |
| Ile decyzji zwróciła usługa? | Licznik `pp_decision_requests_total` według usługi i klasy HTTP od uruchomienia procesu. Odpowiedź 2xx obejmuje również brak reklamy. |
| Jak długo użytkownik czeka na odpowiedź Stream, a ile czasu zajmuje odpowiedź Ads? | p95 z pięciu minut na podstawie `pp_decision_seconds_bucket`. Jednostką jest sekunda. |
| Czy rośnie liczba błędów? | Średnia liczba odpowiedzi 4xx i 5xx na sekundę z pięciu minut. Odróżnij błędy żądania od niedostępności usług. |
| Czy alarm ustąpił? | Aktywny `PPAdsUnavailable` ma wartość 1. Po przywróceniu sprawdź wartość 0, `up=1` dla Ads oraz nową decyzję 2xx w Stream. |

Pomiar obejmuje zakończone odpowiedzi na `POST /api/v1/decisions` od wejścia do middleware po zdarzenie `finish`. Obejmuje obsługę HTTP w danym procesie. Wyklucza odrzucone wcześniej nagłówki Host lub Origin, niedokończone połączenia, potwierdzenia, zwolnienia i zdarzenia. Wewnętrzne wywołanie Ads przez generator playlisty może być widoczne wyłącznie po stronie Ads. Nie sumuj obu usług jako liczby seansów. Rozliczenia wymagają osobnego audytu.

Percentyl jest przybliżony. Bez ruchu może brakować wartości. Przez pięć minut po awarii wykres Ads może nadal zawierać próbki sprzed zatrzymania. Do oceny bieżącej dostępności użyj panelu 2. Jeśli `up=0`, sprawdź proces Ads, dostęp do lokalnego `/metrics` i przekaźnik. Uszkodzona próbka także może powodować alarm. Przywróć lokalny proces według [instrukcji pokazu](ness.md). Jeśli mimo dostępności Ads wciąż przybywa 5xx, sprawdź ślad syntetycznej decyzji Stream → Ads.

## Kontrola

W próbie z `PP_MEASURE=1` [skrypt pokazu](../scripts/ness.sh) zaczyna pomiar przed serią 100 wywołań. Weryfikator korzysta z zapytań paneli przez proxy Grafany. Po stanie READY wymaga przyrostu o co najmniej 100 odpowiedzi Stream 2xx, dodatniego p95 obu usług, błędu decyzji Stream 5xx i aktywnego alarmu w stanie DOWN. RECOVERED wymaga powrotu odczytu metryk, ustąpienia alarmu i kolejnego sukcesu Stream. Liczniki Ads zerują się przy restarcie. Próba syntetyczna samego monitora nie potwierdza tych warunków.

W wierszu RECOVERED pole `observed_outage_ms` podaje różnicę między pierwszą próbką Ads z `up=0` po READY (`first_down_ms`) i pierwszą następującą po niej próbką `up=1` (`first_up_ms`). Źródłem czasu są surowe próbki Prometheusa z ostatnich dziesięciu minut. Cykl zbiera je co sekundę. Wynik opisuje widoczność usługi przy tej rozdzielczości i nie wyznacza dokładnego czasu zatrzymania procesu.

Weryfikator czeka także na ustąpienie alarmu, udaną decyzję Stream i kolejny odczyt. `confirmed_at_ms` określa chwilę potwierdzenia, a `confirmation_lag_ms` liczy czas od pierwszej udanej próbki do tego potwierdzenia. Znaczniki czasu są w milisekundach od epoki Unix. Raport podaje liczbę dostępnych usług i pomija adresy oraz treści wyjątków z proxy.

Lokalne testy bez usług można uruchomić z katalogu repozytorium.

```sh
node --import tsx --test tests/decision-metrics.test.ts tests/event-monitor.test.ts tests/oracle-metrics.test.ts
(cd infra/observability && python3 -B -m unittest test_decisions)
```

Każdy z dwóch procesów dodaje 20 serii o stałym zbiorze etykiet. Przekaźnik odczytuje maksymalnie 8192 bajty danych, przepuszcza tylko oczekiwane nazwy i wartości liczbowe i ogranicza wynik do 4096 bajtów. W etykietach decyzji występują tylko usługa, klasa statusu lub granica przedziału. Ścieżki, parametry, identyfikatory i tokeny pozostają poza metrykami. W profilu podów endpoint pozostaje wyłączony.
