# Federacja D15 · stan lokalny

**#88 pozostaje otwarte. #91 pozostaje zablokowane.** Kontrola konfiguracji repozytorium i lokalnego Dockera wykazała działający kontener Keycloak oraz definicję panelu OIDC z jedną firmą w `infra/keycloak/realm.mjs`. W sprawdzonym środowisku PP Ads nie znaleziono uruchomionego Apereo CAS, konfiguracji klienta SAML ani potwierdzenia autoryzowanego bezpłatnego środowiska Okta. Nie sprawdzano kont zewnętrznych. Nie zmieniano realm, klientów ani logowania.

## Zakres lokalnego testu

`node_modules/.bin/tsx --test tests/federation.test.ts tests/principal.test.ts tests/boundaries.test.ts` sprawdza kontrakt po weryfikacji protokołu, dotychczasowe mapowanie OIDC i granice importów. Dwie firmy oraz identyfikatory są syntetyczne. Funkcja `acceptFederation` nie jest podłączona do działającego logowania. Nie należy przekazywać jej surowego żądania HTTP.

- Adapter serwerowy musi najpierw zweryfikować odpowiedź właściwą biblioteką lub u wystawcy. Dla CAS potrzebna jest walidacja biletu dla właściwej usługi. Dla SAML potrzebna jest weryfikacja podpisu dokładnie tej asercji, której pola wykorzystano. Odbiorca, powiązanie żądania i czas muszą wynikać z poprawnie zweryfikowanej wymiany. Pole `id` oznacza niejawny, stabilny identyfikator powtórzenia. Dla CAS użyj odcisku biletu, bez zapisywania jego treści.
- Oczekiwane powiązanie pochodzi z serwerowej sesji i aktywnego członkostwa. Uprawnienie musi być jednoznaczne. Tożsamość rozróżnia firmę, wystawcę i użytkownika. Przed podłączeniem trzeba wymusić izolację danych również przy każdym zapytaniu i zapisie.
- Czas podawany jest w całkowitych sekundach Unix z wyłączną granicą końcową. Magazyn powtórzeń musi atomowo zająć klucz protokołu, wystawcy i identyfikatora do chwili wygaśnięcia, wspólnie dla wszystkich replik. Odmowa lub awaria powoduje odrzucenie. Test używa pamięci procesu. Pozostają do wykonania testy dwóch replik, restartu, utraty odpowiedzi po zapisie i jednorazowego zamknięcia żądania logowania.

## Odbiór

Dla #88 przeprowadzić osobne rzeczywiste próby CAS i SAML dla obu firm. Udokumentować logowanie, zmianę roli, odmowę dostępu do cudzych danych, wylogowanie i nieważność sesji, powtórkę, błędnego odbiorcę, zmianę podpisu SAML i przekroczenie czasu. Powtórzyć logowanie oraz wylogowanie OIDC w panelu. Zachować SHA, wersje, identyfikatory scenariuszy i wyniki bez sekretów, biletów, tokenów i asercji.

Dla #91 najpierw potwierdzić dostęp i uprawnienia do bezpłatnego środowiska oraz odbiór #88. Potem na wydzielonym koncie testowym udokumentować rzeczywistą próbę MFA, odmowę roli, wylogowanie i utratę dostępu po odwołaniu konta. Brak takich dowodów wyklucza odbiór.
