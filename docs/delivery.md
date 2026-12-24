# I.3 — symulator lokalny A i B

Uruchom `node --import tsx scripts/delivery-report.ts` z katalogu repo. Raport JSON podaje liczbę wstrzykniętych błędów, historię ręcznego replay, wyniki porównania przed naprawą i po niej oraz liczbę powtórzonych skutków. Test akceptacyjny symulatora wykonuje `node --import tsx --test tests/delivery.test.ts`.

Każde źródło ma własną przestrzeń 10 000 zdarzeń i 5000 zasobów. Symulowane są niepełna paczka, błędna wersja, utrata potwierdzenia po zapisie, powtórki, starsza wersja po nowszej, 429 i 503. Zegar jest wirtualny. Po ośmiu nieudanych próbach operator ponawia trzy wpisy DLQ z zachowaniem ID. Błędny schemat trafia do kwarantanny przy pierwszej próbie. Symulator osobno uzupełnia brak paczki i dostarcza poprawną wersję wadliwej wiadomości.

Dla jednego źródła porównanie godzinne wymaga kompletnego, ciągłego przedziału zmian od ostatniego zatwierdzonego kursora do granicy migawki. Sekwencja oznacza pozycję w dzienniku dostawcy, nie wersję zasobu. Odczyty muszą dotyczyć tego samego punktu w czasie. Przy różnicach zachowaj poprzedni kursor. Nocą porównaj pełne mapy ID → wersja, liczności i SHA-256 uporządkowanych par. Lista usunięć wymaga potwierdzenia kompletności źródła przed wykonaniem operacji. Kontrola wersji nie wykrywa zmian treści bez zmiany wersji.

To test w pamięci, bez zegara harmonogramu i bez połączenia z dostawcami. Usunięcia są sygnałem z dziennika symulatora. Nie rozszerzają kontraktu HTTP webhooka. Odbiór rzeczywistych integracji pozostaje w I.4.

## Trwałość lokalna

Po migracjach webhook.sql i delivery.sql test `node --import tsx tests/delivery-oracle.mjs` wymaga PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 i STREAM_PASS osobnej instancji Oracle Free. Wywołujący przekazuje niezależne połączenie dla jednej operacji. processDelivery blokuje jeden rekord outbox. Testowy adapter musi ograniczać czas połączenia i zwracać wynik timeout po przekroczeniu czasu. Wyjątek powoduje rollback, kolejna próba używa tego samego ID. replayStored zapisuje autora, powód i liczbę wcześniejszych prób, następnie przywraca ten sam wpis do kolejki w jednej transakcji. saveHourly i saveNightly utrwalają raporty. Test obejmuje konkurencję, odczyt po ponownym połączeniu i ochronę przed starym kursorem. Brak automatycznego harmonogramu i produkcyjnego transportu.
