# Federacja D15 · lokalna ścieżka #88

Próby [Apereo CAS](cas.md) i [SAML z Keycloak](saml.md) używają panelu z `apps/admin`, serwera Nest z `apps/api` i osobnej instancji Oracle Free. Dotychczasowy profil OIDC pozostaje domyślny. Przełączanie dostawcy odbywa się w konfiguracji lokalnego serwera próby. Opcja Okta i zgoda produkcyjna są poza zakresem.

## Powtórzenie

Wymagane są wersje Node i npm z repozytorium, zainstalowane pakiety głównego projektu, Chromium dla Playwright, lokalny Docker z obrazem Oracle Free według `compose.yaml` i wymagania obu protokołów. Uruchom kolejno z katalogu repozytorium.

```sh
cd infra/federation
npm ci --ignore-scripts
npm test
npm run oracle
npm run cas
npm run proof
npm run oidc
```

Cztery ostatnie polecenia kompilują TypeScript do ignorowanego katalogu `.compiled`. Oracle startuje przez `--pull=never`, z nowym hasłem i losowym portem loopback. Test sam tworzy pulę połączeń wskazującą na ten kontener. Nie używa pliku z hasłami demo ani jego woluminu. Po zakończeniu zamyka pulę i usuwa tylko własny kontener wraz z jego woluminem. Po przerwaniu procesu przez SIGKILL sprawdź zasoby przed następną próbą. Polecenia integracyjne wymagają Docker i są odrębne od jednostkowego `npm test`.

## Regresja domyślnego OIDC

`npm run oidc` uruchamia lokalny Keycloak 26.7.0 z nowym realm z generatora `infra/keycloak/realm.mjs`, Oracle Free i Nest w trybie demo na osobnych portach loopback. Adresy demo są stałe w kodzie. Próba zastępuje wyłącznie adresy w tymczasowych kopiach generatora i testów oraz w pamięci przy ładowaniu modułu API i budowaniu panelu w Vite. Proces ma osobny katalog roboczy. Trasa Stream zwraca w próbie 404, a konfiguracja uniemożliwia dodatkowe połączenia do bazy. Dane logowania i zmiany ról dotyczą tylko jednorazowego realm.

- `tests/sso.mjs` bada discovery, kod autoryzacji z PKCE S256, state, tenant, audience i SSO. Przechwytuje powrót w Chromium, po czym wymienia kod w Keycloak. API zwraca 200 dla autora i 403 dla **nowego** tokenu po odebraniu roli. Stary token tuż po zmianie nadal daje 200. W osobnym oknie Chromium konto probe otwiera listę kampanii, wylogowuje się, a po cofnięciu roli i świeżym logowaniu widzi odmowę. Konto external ma tę samą rolę autora, lecz tenant_id równy other-company. API odmawia mu odczytu listy (403). Po wylogowaniu ciche logowanie zwraca `login_required`.
- `tests/sso-panel.mjs` przechodzi przez rzeczywisty przycisk, callback i panel. Autor zapisuje szkic w wersji 1. Recenzent widzi szkic, ale przy tworzeniu kolejnego dostaje 403. Autor z innej firmy widzi odmowę zamiast szkicu i przycisku tworzenia. Po wylogowaniu wszystkie trzy osoby ponownie widzą formularz logowania przy kolejnej próbie. Test kończy sprawdzenie w Oracle, że istnieje dokładnie jedna kampania, w wersji 1 i w firmie `pp-solutions`.

Domyślny mechanizm OIDC weryfikuje JWT lokalnie. Odebranie roli w Keycloak lub wylogowanie nie zapewnia natychmiastowego cofnięcia wydanego tokenu przed jego wygaśnięciem (lokalnie do 60 s). Próba nie obejmuje rotacji kluczy, odświeżenia po wygaśnięciu, obsługi kampanii drugiej firmy w OIDC ani Okta.

## Granice zaufania

1. Lokalny serwer dodaje do strony nazwę dostawcy. Domyślna aplikacja bez tego ustawienia nadal korzysta z Keycloak OIDC. Profil próby ogranicza ścieżki API do sesji i kampanii, blokuje publiczne trasy starszego demo, a do kampanii dopuszcza wyłącznie żądania z nagłówkiem `Bearer pp-session` i prawidłowym ciasteczkiem. Sam nagłówek nie daje dostępu.
2. Przycisk w panelu rozpoczyna logowanie przez POST. Serwer generuje osobny losowy parametr dla IdP oraz ciasteczko inicjatora HttpOnly. Stan oczekuje maksymalnie 60 s w jednym procesie. Powrót z IdP wymaga potwierdzenia tożsamości przez właściwy adapter. Po walidacji serwer porównuje wystawcę, podmiot, firmę i rolę z aktywnym wpisem `pp_member`.
3. Przekierowanie do panelu niesie we fragmencie URL jednorazową wartość powrotną. Panel usuwa ją z bieżącego wpisu historii i przesyła w nagłówku POST. Zakończenie wymaga równocześnie ciasteczka inicjatora i wartości z odpowiedzi. Samo otwarcie cudzego odnośnika do logowania nie udostępnia sesji żadnej ze stron. Kod Oracle nie opuszcza serwera. Publiczna ścieżka `redeem` nie istnieje.
4. W `pp_login` zapisany jest skrót losowego kodu. Pojedyncza warunkowa aktualizacja zamienia go w skrót identyfikatora sesji. Kod obowiązuje 10 s, sesja 60 s. Ciasteczko HttpOnly z SameSite Strict jest ograniczone do `/api/v1`. POST wymaga właściwego Origin i Host. Testowy panel działa na HTTP loopback. Przed produkcją konieczne są TLS oraz atrybut Secure.
5. Każde żądanie kampanii ponownie sprawdza sesję i członkostwo w Oracle. Aktualizacje i odczyty uwzględniają firmę w SQL. Istniejące kampanie, tokeny demo i OIDC są przypisane do `pp-solutions`. Historia zachowuje porządek wersji, lista porządek utworzenia. Oba odczyty zwracają maksymalnie 50 rekordów. Odpowiedzi mają `Cache-Control: no-store`.
6. Wylogowanie usuwa sesję w bazie i ciasteczko. Odwołanie członkostwa przez `revokeMember` wyłącza konto i kasuje oczekujące kody oraz sesje w jednej transakcji. Przed zmianą przypisania firmy lub roli należy odwołać członkostwo tą ścieżką. Wyzwalacz pp_login_invalidate usuwa wpisy także przy zmianie roli, firmy, aktywności, wystawcy lub identyfikatora podmiotu. W teście Oracle zmiana roli i powrót do poprzedniej przed wygaśnięciem dawały przed poprawką HTTP 200, po poprawce 401. Próba odwołuje dostęp po stronie PP Ads, bez zmian kont IdP.

## Dowody i ograniczenia

- Chromium przechodzi od przycisku do dostawcy i wraca do panelu. Autor A zapisuje szkic, czyta go po przeładowaniu, wylogowuje się, a stare ciasteczko daje 401. Recenzent B nie widzi szkicu A, dostaje 404 dla szczegółów, historii i spotu oraz 403 przy tworzeniu szkicu. Pierwsze odświeżenie po cofnięciu członkostwa zwraca 401. Oba protokoły odrzucają próbę rozpoczęcia w jednej przeglądarce i uwierzytelnienia w drugiej.
- Osobny test Oracle sprawdza migrację, izolację odczytu i zapisu, konflikt dwóch prób otwarcia sesji (204 i 401), błędny Origin, zmianę roli i odrzucenie sesji oraz kodu po ponownym włączeniu członkostwa. Ten test wstrzykuje już sprawdzony kod tylko w procesie serwera, aby wymusić równoczesną wymianę. Testy przeglądarkowe przechodzą rzeczywiste powroty z IdP.
- Pomiary 1 i 5 wierszy wymagają dwóch wywołań SQL na żądanie, po jednym dla autoryzacji i danych. Pula próby ma 1–4 połączenia. Plan listy użył indeksu `house_tenant_page`. Plan historii wybrał pełny odczyt `house_revision` na małym zbiorze. Potrzebne są osobne pomiary na reprezentatywnej historii, w tym koszt przesunięcia strony.
- To profil lokalny z syntetycznym katalogiem i adapterami w `infra/federation`. Nie potwierdza SLO u dostawcy, zmian uprawnień wypychanych z IdP, wielu replik ani odporności na restart w połowie logowania. Testy `tests/federation.test.ts` oddzielnie sprawdzają abstrakcyjny kontrakt `acceptFederation`. Przebiegi przeglądarkowe korzystają bezpośrednio z weryfikacji protokołu i mechanizmu sesji Oracle. Do pełnego odbioru pozostaje weryfikacja polityk dla pozostałych API produktu.

## Kontrola wydajności API

Lokalny przebieg `npm run oracle` dla tego samego użytkownika i firmy na syntetycznych minimalnych rekordach. Czasy w ms obejmują pojedyncze próbki HTTP na loopback i sumę wywołań `execute` sterownika. Nie są prognozą obciążenia produkcyjnego.

| Widok    | Limit | SQL | Czas SQL | Czas HTTP | Bajty |
| -------- | ----: | --: | -------: | --------: | ----: |
| Lista    |     1 |   2 |     1,21 |      4,03 |   170 |
| Lista    |     5 |   2 |     1,59 |      3,59 |   846 |
| Historia |     1 |   2 |     1,08 |      2,85 |   169 |
| Historia |     5 |   2 |     1,41 |      3,25 |   841 |

1. Jeden odczyt sesji i jedno zapytanie o dane niezależnie od limitu. Brak wzrostu liczby wywołań SQL w tej próbie.
2. EXPLAIN PLAN pokazał malejące skanowanie zakresu indeksu HOUSE_TENANT_PAGE dla listy oraz unikalny indeks kampanii i pełny odczyt HOUSE_REVISION dla historii. Na większym zbiorze trzeba powtórzyć pomiar z rzeczywistymi statystykami planu.
3. Dwanaście równoległych żądań listy i historii po pięć rekordów zakończyło się w 62,30 ms. Dla 24 pobrań połączenia z puli 1–4 mediana wyniosła 0,09 ms, p95 27,02 ms, maksimum 51,57 ms. Pomiar obejmuje ewentualne tworzenie połączeń.
4. Sortowanie listy po unikalnym numerze utworzenia i historii po wersji jest deterministyczne. Żądanie 51 wierszy zwróciło 400. Rozmiar odpowiedzi zależy od długości pól.
5. Przy Accept-Encoding identity i gzip serwer zwrócił identyczne treści bez kompresji. Lista miała 846 B i odpowiednio 2,68 oraz 2,36 ms. Historia miała 841 B i 2,60 oraz 8,90 ms. Różnica czasu nie wynika z kompresji.
6. Odpowiedzi zawierały Cache-Control no-store. Kontrola roli i sesji korzysta z Oracle przy każdym żądaniu. Po zatwierdzeniu wycofania członkostwa następny odczyt dał 401.

## C1 • sesja pracownika po wylogowaniu i odebraniu członkostwa

Próba lokalna [#47](https://github.com/przemekp95/pp-ads/issues/47), [#48](https://github.com/przemekp95/pp-ads/issues/48) i [#82](https://github.com/przemekp95/pp-ads/issues/82) używa modułu `infra/federation/company-oidc.mjs`, istniejącego mechanizmu jednorazowego powrotu z `sessions.mjs`, katalogu `CompanyDirectory` i magazynu `CompanyResources`. Z katalogu głównego po instalacji zależności wykonaj osobno poniższe polecenie. Plik MJS nie wchodzi do domyślnego wzorca testów TypeScript.

```sh
node --import tsx --test tests/federation-oidc.mjs tests/federation.test.ts infra/federation/panel.test.mjs tests/c1-resources.test.ts
```

Po stronie testowego serwera każda instancja adaptera otrzymuje jedną sesję pracownika z zaakceptowanego zaproszenia i przypięty publiczny klucz testowy. Klucz prywatny powstaje w pamięci na czas testu. Weryfikacja obejmuje podpis RS256, stałego wystawcę z domeny zastrzeżonej `.invalid`, jednego odbiorcę, opcjonalne `azp`, czas ważności do 60 s, nonce, podmiot oraz firmę. Stan logowania, ciasteczko inicjatora i kod powrotny są rozdzielone. Rozpoczęcie kolejnej próby zastępuje niezakończoną. Parametry i uchwyty są przekazywane w procesie bez serwera HTTP.

| Rola z katalogu             | Odczyt, raport i link | Zapis i kolejka | Eksport CSV    |
| --------------------------- | --------------------- | --------------- | -------------- |
| kampanie                    | tak                   | tak             | nie            |
| finanse                     | tak                   | nie             | tak            |
| odczyt                      | tak                   | nie             | nie            |
| właściciel lub pracownik PP | poza adapterem        | poza adapterem  | poza adapterem |

Katalog i magazyn wymagają aktywnej sesji i gotowej firmy przy dostępie do obiektów. Grupy w tokenie nie nadają uprawnień. Adapter sprawdza aktualne członkostwo po weryfikacji podpisu, przy odbiorze sesji i przed dostępem do obiektów, także z pamięci podręcznej. Tylko aktywny uchwyt może wylogować pracownika. Link działa wyłącznie z uchwytem, który go utworzył, również gdy kolejny uchwyt należy do tej samej osoby. Wylogowanie unieważnia sesję pracownika, wszystkie jej uchwyty i oczekujący powrót. Usunięcie członka blokuje starą sesję również po ponownym zaproszeniu do tej samej roli.

Na Linuksie z Node 24.22.3, baza `f3b8123bf34f4f609602586fd0c90d24d2e2a0a5` z lokalnymi zmianami C1 i federacji, zaliczono 17 testów. Sześć prób adaptera sprawdziły m.in. dwóch pracowników o identycznym identyfikatorze w różnych firmach, odczyt po wylogowaniu, zmianę członkostwa podczas weryfikacji i przed odbiorem, odrzucenie starego tokenu, konkurencyjny powrót, wygaśnięcie oraz brak zapisu przez czytelnika. Po wygaśnięciu pierwszego uchwytu jego próba wylogowania nie zakłóciła nowszego dostępu. W obu kierunkach sprawdzono izolację plików, cache, kolejek, raportów, eksportów i linków. Po usunięciu producenta i ponownym zaproszeniu odrzucono oczekujące zadanie i stary link.

Próba obejmuje wyłącznie lokalny adapter C1 i syntetyczne tożsamości. Nie zmienia domyślnej walidacji Bearer w PP Ads. Nadal obowiązuje opisane wyżej okno ważności tokenu po zmianie w Keycloak. Poza zakresem są zdarzenia wylogowania od dostawcy, przepływ HTTP i PKCE, współdzielony stan wielu instancji, integracja z Oracle, ocena prawna i formalny odbiór IAM.
