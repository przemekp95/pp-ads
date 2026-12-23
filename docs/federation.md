# Federacja D15 · stan lokalny

**#88 pozostaje otwarte. #91 wymaga dostępu.** Przeszły izolowane próby [Apereo CAS](cas.md) i [SAML z Keycloak](saml.md). Obie próby uruchamiają również izolowaną sesję komponentu HousePanel. Odbiór wymaga jeszcze wspólnej ścieżki z API produktu i wylogowania u dostawcy. Nie potwierdzono dostępu do zatwierdzonego środowiska Okta.

## Zakres lokalnego testu

`node_modules/.bin/tsx --test tests/federation.test.ts tests/principal.test.ts tests/boundaries.test.ts` sprawdza kontrakt po weryfikacji protokołu, dotychczasowe mapowanie OIDC i granice importów. Dwie firmy oraz identyfikatory są syntetyczne. Funkcja `acceptFederation` nie jest podłączona do działającego logowania. Nie należy przekazywać jej surowego żądania HTTP.

- Adapter serwerowy musi najpierw zweryfikować odpowiedź właściwą biblioteką lub u wystawcy. Dla CAS potrzebna jest walidacja biletu dla właściwej usługi. Dla SAML potrzebna jest weryfikacja podpisu dokładnie tej asercji, której pola wykorzystano. Odbiorca, powiązanie żądania i czas muszą wynikać z poprawnie zweryfikowanej wymiany. Pole `id` oznacza niejawny, stabilny identyfikator powtórzenia. Dla CAS użyj odcisku biletu, bez zapisywania jego treści.
- Oczekiwane powiązanie pochodzi z serwerowej sesji i aktywnego członkostwa. Uprawnienie musi być jednoznaczne. Tożsamość rozróżnia firmę, wystawcę i użytkownika. Przed podłączeniem trzeba wymusić izolację danych również przy każdym zapytaniu i zapisie.
- Czas podawany jest w całkowitych sekundach Unix z wyłączną granicą końcową. Magazyn powtórzeń musi atomowo zająć klucz protokołu, wystawcy i identyfikatora do chwili wygaśnięcia, wspólnie dla wszystkich replik. Odmowa lub awaria powoduje odrzucenie. Test używa pamięci procesu. Pozostają do wykonania testy dwóch replik, restartu, utraty odpowiedzi po zapisie i jednorazowego zamknięcia żądania logowania.

## Sesja panelu w testach protokołów

Zainstaluj zależności głównego projektu oraz Chromium dla Playwright. W katalogu `infra/federation` uruchom `npm ci --ignore-scripts`, potem `npm test`, `npm run cas` i `npm run proof`. Dwie ostatnie komendy wymagają środowisk z instrukcji poszczególnych protokołów. Główna bramka obejmuje testy jednostkowe. Pełne próby logowania wykonuje się osobno.

Vite kompiluje rzeczywisty `apps/admin/HousePanel.tsx` w pamięci, z osobnym adapterem SSO tylko dla tej próby. Po walidacji biletu CAS lub podpisanej asercji SAML proces testowy przekazuje zweryfikowaną tożsamość do lokalnego katalogu dwóch syntetycznych członkostw. Playwright wymienia jednorazowy kod (10 s) na sesję HTTP (60 s) z ciasteczkiem HttpOnly i SameSite Strict. Ponowna wymiana kodu ma zwrócić 401. Sesja działa wyłącznie w obrębie procesu próby.

- Autor A zapisuje szkic przez formularz panelu. Wylogowanie usuwa ciasteczko i unieważnia sesję po stronie serwera. Próba ponownego użycia zapisanego ciasteczka ma zwrócić 401.
- Recenzent B nie widzi szkicu firmy A i otrzymuje odmowę utworzenia szkicu. Po cofnięciu lokalnego członkostwa pierwsze odświeżenie ma dać 401 i komunikat błędu w panelu. Wydane wcześniej kody również tracą ważność.
- Serwer sesji, przekazanie kodu przez Playwright, lokalny katalog członkostw i pamięciowy magazyn jednego szkicu na firmę służą tylko do testów. Formularz stosuje walidację pól z kodu PP Ads. Próba nie używa produkcyjnego kontrolera kampanii ani Oracle. Nie potwierdza izolacji rekordów w bazie, propagacji cofnięcia roli z IdP, wspólnej sesji wielu replik ani wylogowania SLO. Standardowy panel OIDC pozostaje bez zmian.

## Odbiór

Dla #88 przeprowadzić osobne rzeczywiste próby CAS i SAML dla obu firm. Udokumentować logowanie, zmianę roli, odmowę dostępu do cudzych danych, wylogowanie i nieważność sesji, powtórkę, błędnego odbiorcę, zmianę podpisu SAML i przekroczenie czasu. Powtórzyć logowanie oraz wylogowanie OIDC w panelu. Zachować SHA, wersje, identyfikatory scenariuszy i wyniki bez sekretów, biletów, tokenów i asercji.

Dla #91 najpierw potwierdzić dostęp i uprawnienia do bezpłatnego środowiska oraz odbiór #88. Potem na wydzielonym koncie testowym udokumentować rzeczywistą próbę MFA, odmowę roli, wylogowanie i utratę dostępu po odwołaniu konta. Brak takich dowodów wyklucza odbiór.
