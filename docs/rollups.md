# Godzinowe raporty zdarzeń w lokalnym Oracle

Po migracji PP Ads przelicz jedną firmę i dobę UTC. Przykład dla lokalnej bazy z plikiem .local/db.env i adresem obsługiwanym przez localOracle:

```sh
node --import tsx --env-file=.local/db.env scripts/rollups.mjs pp-solutions 2026-12-24
```

Skrypt zakłada tabelę przy pierwszym uruchomieniu. Wypisuje liczbę zapisanych wierszy po zatwierdzeniu. Pobierz godzinowe sumy firmy, wiążąc granice doby w milisekundach od epoki Unix:

```sql
select hour_ms, event_count, confirmed_sessions
from ad_event_hour
where tenant_id = :tenant and hour_ms >= :startMs and hour_ms < :endMs
  and campaign_id is null
order by hour_ms
```

Dla jednej kampanii zastąp ostatni warunek przez `campaign_id = :campaign`, dodaj `event_type` do projekcji i sortowania. Liczba zdarzeń obejmuje wpisy ad_outbox niezależnie od stanu doręczenia. Osobne wiersze z pustą kampanią i typem zawierają sumę firmy. Łączenie obu poziomów podwoi wynik.

Oracle liczy unikalne, niepuste ad_hold.session_id dla AdImpressionConfirmed według czasu zdarzenia. Ta sama sesja może pojawić się w wielu kampaniach i godzinach. Nie sumuj liczników sesji. Brak identyfikatora wydawcy uniemożliwia przypisanie sesji wyłącznie do PP Stream. Raport nie określa liczby widzów ani należności.

## Automatyczne odświeżanie

Po migracji uruchom jeden lokalny proces dla wybranej firmy.

```sh
node --import tsx --env-file=.local/db.env scripts/rollups.mjs pp-solutions --watch
```

Proces od razu przelicza bieżącą i poprzednią dobę UTC w osobnych transakcjach. Po zakończeniu cyklu czeka 5 minut. Każdy cykl ustala daty od nowa i uwzględnia spóźnione zdarzenia. Starsze korekty i luki po dłuższej przerwie przelicz ręcznie dla każdej daty.

Po błędzie odświeżenia proces wypisuje datę i czas błędu na stderr, kontynuuje pozostałe prace i skraca przerwę do 30 sekund. Sprawdź `refreshedAt` dla każdej daty po udanym zapisie. Awaria połączenia lub migracji podczas startu kończy proces. Po usunięciu przyczyny uruchom go ponownie. Ctrl+C lub SIGTERM pozwala zakończyć trwającą transakcję i zamknąć pulę. Harmonogram działa tylko podczas pracy procesu.

## Ograniczenia

Bez udanego przeliczenia brak wierszy nie dowodzi braku zdarzeń. Przeliczenie po wyczyszczeniu źródeł usunie historyczne wyniki. Skrypt serializuje zapisy do tabeli raportowej przez NOWAIT. Po konflikcie ponów po zakończeniu poprzedniego procesu. Usunięcie zakresu i odbudowa z jednego obrazu źródeł są zatwierdzane razem. Nie ma dodatkowych zapisów przy obsłudze emisji. Koszt odświeżenia zależy od liczby zdarzeń firmy w danej dobie. Pomiar czasu odczytu i kosztu odbudowy wymaga reprezentatywnych danych.

Test syntetyczny na izolowanej instancji Oracle Free uruchom przez `node --import tsx tests/rollups-oracle.mjs`.
