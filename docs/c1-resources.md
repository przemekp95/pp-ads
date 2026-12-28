# C1.2 • Izolacja zasobów firm

## Zakres lokalnego testu

Wszystkie operacje aplikacyjne wymagają sesji rozpoznanej przez `CompanyDirectory` i gotowej firmy. Zakres firmy pochodzi z bieżącego członkostwa. Obie firmy mogą mieć plik o identyfikatorze `same`. Zmiana identyfikatora w żądaniu wybiera wyłącznie w obrębie firmy przypisanej do sesji.

| Zasób | Wymagane uprawnienie | Sprawdzana granica |
| --- | --- | --- |
| Plik | kampanie do zapisu, odczyt do pobrania | Niezmienny obiekt pod losową nazwą serwera z prawami 0600 w prywatnym katalogu. Identyfikator użytkownika nie jest ścieżką. |
| Pamięć podręczna | odczyt | Obiekt ma własny bufor w przestrzeni firmy. Każde pobranie przechodzi autoryzację i zwraca kopię. |
| Kolejka | kampanie | Osobna kolejka firmy. Pobranie weryfikuje także pierwotną sesję nadawcy i odrzuca zlecenie po utracie praw. |
| Raport i eksport CSV | odczyt raportu, finanse do eksportu | Wyłącznie lokalny identyfikator i rozmiar pliku danej firmy. |
| Czasowy link | odczyt | Losowy identyfikator działa przez 60 s wyłącznie w sesji wystawcy. Cofnięcie członkostwa unieważnia stary dostęp również po ponownym zaproszeniu. |
| Oracle | kampanie do utworzenia metadanych, odczyt do ich sprawdzenia, finanse do eksportów | Wspólna kontrola dostępu z warstwą plików. Powtórna kontrola po uzyskaniu połączenia, przed wysłaniem COMMIT oraz przed zwróceniem odczytu. |

## Kontrola

`node --import tsx --test tests/c1-resources.test.ts` sprawdza oba kierunki, trafienia w pamięci, próby podmiany ID, cofnięcie uprawnień, stare linki i utratę gotowości firmy. Test ze sterownikiem zastępczym odbiera rolę w trakcie zapytania i wymaga wycofania transakcji.

Po kompilacji `npm run build` oddzielna próba `node tests/c1-oracle.mjs` korzysta z kontrolowanej rezerwacji i jednorazowego Oracle Free w RAM przez `isolatedOracle()`. Wymaga dwóch firm z nakładającymi się identyfikatorami, czterech odmów ORA-02291, odmowy po odebraniu ról oraz dokładnie czterech zasobów i czterech prawidłowych eksportów. Zakończenie zwalnia bazę testową.

## Normalizacja

W `c1_asset` jeden wiersz opisuje rozmiar niezmiennego obiektu identyfikowanego przez `(tenant_id, asset_id)`. W `c1_export` jeden wiersz wskazuje obiekt eksportu o kluczu `(tenant_id, export_id)`. Liczba bajtów i wskazanie obiektu zależą odpowiednio od całych kluczy. Dane są atomowe, bez zależności częściowych i przechodnich, co daje 1NF–3NF oraz BCNF dla tych reguł. Kilka eksportów może wskazywać ten sam obiekt bez kopiowania jego rozmiaru. Złączenie po kluczu obiektu daje jeden wiersz dla każdego eksportu. Obiekt może istnieć samodzielnie. Obowiązkowy złożony klucz obcy odrzuca wskazanie obiektu dostępnego wyłącznie u drugiej firmy.

## Ograniczenia

To dwa lokalne adaptery demonstracyjne, bez wspólnej transakcji między plikiem i bazą. Kolejka, sesje, rejestr plików i linki są w pamięci procesu. Oracle przechowuje metadane testowe. Warstwa SQL nie chroni przed bezpośrednim dostępem administratora schematu. Zmiana roli po wysłaniu COMMIT nie odwraca operacji. Produkcja wymaga wspólnego trwałego źródła uprawnień i uzgodnienia transakcji z odebraniem roli, integracji z magazynem i kolejką oraz ponowienia prób przez rzeczywisty interfejs. Test nie modyfikuje kampanii ani księgi rozliczeń.
