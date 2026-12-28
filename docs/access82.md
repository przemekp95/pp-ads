# Odbiór techniczny dostępu do firm

**Wynik lokalny dla [#82](https://github.com/przemekp95/pp-ads/issues/82), [#47](https://github.com/przemekp95/pp-ads/issues/47) i [#91](https://github.com/przemekp95/pp-ads/issues/91).** Testy potwierdzają zachowanie modelu C1 oraz lokalnych kontraktów federacji. Odbiór produkcyjny pozostaje otwarty. Nie potwierdzono dostępu do bezpłatnego środowiska Okta, zakresu uprawnień ani zgody na jego użycie. Nie wykonywano operacji u dostawcy.

## Wersja i odtworzenie

Baza `7b9c4205ee1aed4b0b8f619feafc2fa1d16f3d78`, gałąź `test/accept142` ze zmianami poniżej, Linux x86_64, Node 24.22.3, npm 11.19.1. Po instalacji zależności wykonaj w katalogu repozytorium następujące polecenia.

```sh
node --import tsx --test tests/c1-*.test.ts tests/federation.test.ts tests/federation-oidc.mjs tests/okta-local.test.ts
node --import tsx --test tests/c2-checkout.test.ts tests/c3-claims.test.ts
./.codex/check quick
```

W lokalnej próbie przeszło 79 testów C1 i federacji łącznie z podtestami oraz 13 testów płatności i roszczeń. Kontrola `quick` przeszła z ostrzeżeniami lint. Próba używa syntetycznych danych, tymczasowych plików i serwera kluczy JWKS na pętli zwrotnej. Nie uruchamiano Oracle, CI, przeglądarki ani rzeczywistego IdP.

| Plik względem bazy                                        | SHA-256                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| [Katalog](../apps/api/c1/company.ts)                      | `c30e468f0d8a1efdf0f31d4867fa482dd5a937a68b85210be9acb77b7077c257` |
| [Składniki logowania PP](../apps/api/c1/staff.ts)         | `7e5647f3b3543957dd8e17a60916f380a1d923bf76fe35ffe63fa59cc9796df3` |
| [Testy członkostwa](../tests/c1-company.test.ts)          | `2389cbcf48ed0a5062f4994206482fd009721d69e9105dc9457cb98361ae4577` |
| [Testy zasobów](../tests/c1-resources.test.ts)            | `cc5874b995617b820f823881909b54a92b0d3e90d1713406b1069f52fed79b09` |
| [Testy adaptera pracownika](../tests/federation-oidc.mjs) | `dd1aca0cee13443097589d0065ff8e048f8db1d1ac4599c24acedf8c20f0d870` |
| [Kontrakt OIDC](../tests/okta-local.test.ts)              | `e1e5e276c4294e71b120fa1ea41d62ef54405bd5a0e239c977adaac35629041b` |

## Macierz ról C1

Każda rola ma `read` w obrębie swojej firmy. Tabela zawiera komplet pozostałych uprawnień z [permissions](../apps/api/c1/company.ts#L28). Identyczna nazwa użytkownika w drugiej firmie nie daje tam dostępu. Przy każdej operacji [authorize](../apps/api/c1/company.ts#L165) wymaga oryginalnego obiektu aktywnej sesji i zgodności z aktualnym członkostwem.

| Rola               | Pozostałe uprawnienia    | Warunek MFA w symulacji |
| ------------------ | ------------------------ | ----------------------- |
| Właściciel         | owner, campaign, finance | Brak                    |
| Kampanie           | campaign                 | Brak                    |
| Finanse            | finance                  | Brak                    |
| Odczyt             | Brak                     | Brak                    |
| Moderator PP       | moderate                 | Tak                     |
| Obsługa zwrotów PP | refund                   | Tak                     |
| Operator PP        | operator                 | Tak                     |

Właściciel zarządza pracownikami oraz czyta historię swojej firmy. Nie przyznaje ani nie usuwa ról PP. Katalog przy utworzeniu firmy wydaje zaufanemu sterownikowi próby lokalny mechanizm nadawania i odwoływania ról PP.

## Potwierdzenie adresu i drugi składnik

Rejestracja zakłada firmę oczekującą na weryfikację. Izolowana skrzynka testowa otrzymuje kod dla właściciela pod adresem w domenie `.invalid`. Kod działa raz, przez 10 minut. Ponowna wysyłka unieważnia poprzedni kod. Sesja właściciela bez kodu, kod drugiej firmy i kod po terminie nie wystarczają. Nie wysyłano poczty.

Każde otwarcie sesji operatora, moderatora i obsługi zwrotów wymaga losowego sekretu testowego o długości 256 bitów oraz podpisu Ed25519 wykonanego kluczem danego członkostwa. Biblioteka `node:crypto` weryfikuje podpis nowego losowego wyzwania. Próba odpowiedzi zużywa wyzwanie, również po błędnym podpisie. Wyzwanie wygasa po 60 sekundach. Kolejna próba rozpoczęcia logowania zastępuje poprzednią. Cofnięcie roli blokuje oczekujące logowanie i istniejące sesje. Test obejmuje również użycie klucza z innej firmy i odrzucenie flagi logicznej.

Interfejs logowania `auth` udostępnia tylko `begin` i `finish`. Zaufany sterownik symuluje użytkownika i urządzenie w jednym procesie. Ma dostęp do obu składników oraz skrzynki. Funkcje przygotowania danych, podpisywania, logowania testowego i odwołania roli nie mogą trafić do interfejsu klienta. Próba nie potwierdza fizycznej separacji urządzenia, tożsamości reprezentanta ani integracji z rzeczywistym IdP. Weryfikator sekretu losowego nie służy do przechowywania haseł wybieranych przez ludzi.

[Gotowość](../apps/api/c1/company.ts#L156) wymaga potwierdzenia adresu, reprezentanta, danych fakturowych, branży, modelu podatkowego i bieżącej wersji regulaminu. Każdy brak blokuje [wycenę](../apps/api/c1/quotes.ts#L133). Test sprawdza też odmowę akceptacji wcześniejszej oferty po cofnięciu zatwierdzenia lub zmianie regulaminu. Właściciel i operator mogą dokończyć weryfikację. Samo uprawnienie do odczytu nie wystarcza do pobrania [zasobów](c1-resources.md) firmy bez gotowości.

## Weryfikacja firmy i wynik lokalny C1.1

Przed pierwszym zgłoszeniem zaufany sterownik tworzy osobny, niezmienny wzorzec każdej firmy. Zawiera syntetyczny identyfikator reprezentanta, identyfikator umocowania oraz nazwę, adres i identyfikator rozliczeniowy firmy. Wzorzec powstaje w procesie próby. Nie ma funkcji zastępowania go przez właściciela ani operatora. Zgodność potwierdza dane testowe, bez zapytań do rejestru przedsiębiorców.

Właściciel składa [wersjonowane zgłoszenie](../apps/api/c1/company.ts#L230). Każde przyjęte zgłoszenie, również powrót do poprzednich wartości, kasuje obie zgody. Operator po MFA rozpatruje osobno reprezentację i dane fakturowe. Przy zatwierdzeniu musi wskazać dokładnie bieżący obiekt zgłoszenia swojej firmy. Numer wersji, kopia, sama flaga lub zgłoszenie innej firmy nie wystarczą. Zgoda na branżę i model podatkowy pozostają osobnymi decyzjami operatora testowego. Próba nie rozstrzyga zasad podatkowych ani prawnych.

| Próba                                                                 | Wynik                                                                                                                                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Profil firmy](../tests/c1-company.test.ts#L447)                      | Zmieniono każde z pięciu pól osobno. Niezgodność zablokowała zgodę. Po poprawie pierwsza zgoda nie odblokowała sprzedaży. Druga przywróciła gotowość.                                                              |
| [Wycena i przyjęcie](../tests/c1-company.test.ts#L294)                | Bez potwierdzenia adresu odmówiono wyceny. Po cofnięciu każdej zgody lub zmianie regulaminu zablokowano wycenę i przyjęcie wcześniejszej oferty. Przyjęcie powiodło się po poprawie danych i ponownej weryfikacji. |
| [Historia dostępu PP](../tests/c1-company.test.ts#L524)               | Dla moderatora i obsługi zwrotów zapisano odmowę pierwszego składnika, powodzenie drugiego, dozwolony dostęp, odebranie uprawnienia i odmowę kolejnego dostępu.                                                    |
| [Historia właściciela i pracownika](../tests/c1-company.test.ts#L260) | Zaproszenie → odmowa dla innej osoby → przyjęcie przez adresata → odmowa dostępu do finansów → usunięcie → odmowa odczytu.                                                                                         |

Historia zatwierdzeń zawiera identyfikator operatora, czas, rodzaj kontroli, bieżącą wersję i wynik, bez umocowania ani pól fakturowych. Dla #47 sprawdzono lokalne warunki etapu C1 dotyczące firmy, uprawnień, blokady sprzedaży i cofnięcia dostępu. Pozostałe warunki izolacji zasobów, oferty i dopuszczenia materiału do emisji są przedmiotem #48–50. Wynik nie upoważnia do sprzedaży.

## Dowody i ograniczenia

- [Historia zaproszeń](../tests/c1-company.test.ts#L260) obejmuje wystawienie zaproszenia do odczytu, odmowę dla niewłaściwej osoby, przyjęcie, odmowę finansów, usunięcie i odmowę odczytu. Próba anulowania przez drugą firmę nie ujawnia jej adresata. Historia jest ulotna. Decyzja o uprawnieniu nie dowodzi wykonania operacji. Nierozpoznanej sesji katalog nie przypisuje do firmy na podstawie danych klienta.
- [Wylogowanie](../tests/c1-company.test.ts#L188) unieważnia wyłącznie wskazaną sesję. Powtórzenie nie tworzy drugiego wpisu. Usunięcie członkostwa unieważnia wszystkie jego sesje. Ponowne zaproszenie z niższą rolą ani odtworzenie [roli PP](../tests/c1-company.test.ts#L224) nie wskrzesza starego dostępu. C1 nie ma automatycznego limitu czasu sesji ani synchronizacji między procesami.
- [Test zasobów](../tests/c1-resources.test.ts#L170) odmawia dostępu do pamięci podręcznej i kolejki po wylogowaniu. Stary link nie działa po ponownym logowaniu. Obie firmy używają tego samego ID pliku, a zadanie drugiej firmy nadal zwraca jej własne dane.
- [Test OIDC](okta-local.md) sprawdza podpis, role, syntetyczny sygnał MFA i jednorazowe logowanie. Zweryfikowany podmiot przyjmuje zaproszenie C1 tylko do odczytu mimo grupy `author`. Po wylogowaniu sesja nie działa. Po usunięciu członkostwa nie da się powtórzyć zużytego logowania ani zaproszenia. To nie sprawdza nowego tokenu od dostawcy dla usuniętego konta.
- [Federacja Ads](federation.md) ma osobne role autora i recenzenta oraz odrębne mechanizmy sesji. Dla CAS i SAML [sesja aplikacji](../apps/api/ads/federation.ts#L119) jest sprawdzana w bazie. Dokumentacja wcześniejszej próby domyślnego OIDC wskazuje, że stary JWT działał po cofnięciu roli w Keycloak. Wyniku C1 nie można przenieść na już wydane JWT.

## Ryzyka wysokie w badanym zakresie

To techniczna ocena możliwych skutków. Właściciele są proponowanymi rolami do potwierdzenia. Żaden wpis nie oznacza zatwierdzenia ryzyka.

| Scenariusz i skutek                                                                 | Kontrola lub brakująca próba                                                                                                                                                               | Właściciel           |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Były użytkownik odczytuje dane lub składa zamówienie ze starą sesją                 | C1 ponownie sprawdza członkostwo. Dla OIDC trzeba wdrożyć sprawdzanie odwołania, ustalić granicę czasu i wykazać odmowę dla starego tokenu na każdej replice.                              | Architekt tożsamości |
| Pracownik podmienia firmę, ID pliku lub link, żeby otrzymać cudze dane              | Serwer wywodzi firmę z członkostwa i sprawdza sesję przy pobraniu oraz obsłudze zadania. Powtórzyć próbę przez docelowy interfejs, magazyn i bazę przy zmianie uprawnień w trakcie zapisu. | Backend              |
| Nieuprawniona osoba zatwierdza materiał, zmienia cenę albo uzyskuje obsługę zwrotów | Oddzielne role PP i weryfikacja dwóch składników lokalnie. Wymagana próba z urządzeniem i odwołaniem konta u docelowego dostawcy oraz ocena zakresu wspólnego odczytu.                     | Platforma i QA       |
| Po awarii nie można odtworzyć odmów ani potwierdzić cofnięcia dostępu               | Zapisy C1 są w pamięci. Potrzebny trwały, chroniony audyt także nierozpoznanych prób, bez zapisu tokenów i z potwierdzeniem odtworzenia.                                                   | SRE                  |
| Konto techniczne lub dostęp awaryjny pozwala ominąć ograniczenia aplikacji          | Rozdzielić role CI, API, pracownika mediów i administratora. Wymagane próby odmowy IAM oraz ślad czasowego nadania i cofnięcia dostępu. Nie wykonywano ich w tej próbie.                   | Architekt i SRE      |

## Procedura awaryjna do przećwiczenia

1. SRE ustala firmę, użytkownika, wystawcę i rodzaj sesji. Blokuje nowe uprzywilejowane operacje w dotkniętym zakresie, jeżeli nie można potwierdzić aktualnych uprawnień.
2. Administrator tożsamości odwołuje uprawnienie u dostawcy i w aplikacji. Dla sesji federacyjnej Ads trzeba również unieważnić kody i sesje przez [revokeMember](../apps/api/ads/federation.ts#L93). Samo wyczyszczenie ciasteczka nie wystarcza.
3. Jeżeli niezbędny jest dostęp awaryjny, wymagać niezależnego zatwierdzenia, wskazanego operatora, minimalnego zakresu, limitu czasu i rejestru użycia. Po wykonaniu operacji odebrać dostęp i sprawdzić odmowę.
4. QA sprawdza stary token, nową próbę logowania, wcześniejszy link, kolejkę i drugą firmę. SRE zachowuje czasy i wynik bez danych klienta. Wznowienie wymaga potwierdzenia odmów i poprawnego działania niezależnego konta kontrolnego.

## Otwarte warunki odbioru

W [etapie F](../PLAN.md#L182) pozostają wymagane decyzje o bazie, DRM, regionach i koszcie, pełny model zagrożeń, dwa odtwarzalne środowiska, cofnięcie migracji i odmowy IAM. Ten przebieg nie rozstrzyga tych warunków ani decyzji prawnych z [D0](D0.md). Dla C1 pozostają rzeczywista weryfikacja firmy, integracja z trwałym katalogiem i audytem oraz odbiór produktu. Dla #91 platforma i QA muszą najpierw potwierdzić bezpłatny dostęp, uprawnienia i zgodę. Następnie trzeba udokumentować wersje, logowanie z MFA, odmowę roli, wylogowanie i odebranie użytkownika w autoryzowanym środowisku, w tym wynik ponownego użycia poprzedniej sesji.
