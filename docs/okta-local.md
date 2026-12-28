# Lokalny test kontraktu OIDC dla Okta

**#91 nadal wymaga odbioru z rzeczywistym dostawcą.** Test wykorzystuje syntetyczne dane i bibliotekę [jose](https://github.com/panva/jose) z istniejącego zestawu zależności. Nie wymaga konta, kontenera ani dostępu do Internetu po instalacji zależności.

Z katalogu repozytorium wykonaj `node_modules/.bin/tsx --test tests/okta-local.test.ts`. Standardowe `npm test` również uruchamia ten plik.

## Co testujemy

Test tworzy w pamięci parę kluczy RSA i podpisuje tokeny tożsamości algorytmem RS256. Serwer HTTP nasłuchujący wyłącznie na losowym porcie 127.0.0.1 publikuje klucz publiczny pod ścieżką `/oauth2/default/v1/keys`. Weryfikator korzysta z zaufanego lokalnego adresu JWKS i stałego czasu testowego. Klucze, tokeny i adres serwera nie są zapisywane. Powtarzalny jest wynik weryfikacji, a klucze i port zmieniają się między uruchomieniami.

- Weryfikacja obejmuje podpis, identyfikator klucza, wystawcę, odbiorcę, czas wystawienia i wygaśnięcia. Sprawdzamy też odrzucenie tokenu z odbiorcą API.
- Własne założenia próbne to pojedynczy klient, maksymalny wiek 120 sekund, firma `company-a`, użytkownik `user-a`, jedna grupa `author` i obie wartości `pwd` oraz `otp` w `amr`. Ich dostępność i znaczenie trzeba potwierdzić dla przyszłej konfiguracji Okta.
- Błędne próby nie zużywają jednorazowego powiązania nonce. Z dwóch równoległych poprawnych prób dla tego samego logowania przechodzi jedna w obrębie procesu testowego.

## Granice próby

Test dotyczy [weryfikacji ID tokenu](https://developer.okta.com/docs/guides/validate-id-tokens/main/). Nie przekazuje go jako tokenu dostępu do API. Weryfikator i powiązanie sesji istnieją wyłącznie w teście. Samo wystąpienie `amr` nie potwierdza wykonania wyzwania MFA. Test nie zmienia konfiguracji Keycloak ani panelu.

Do testowania całego przepływu autoryzacji można rozważyć [navikt/mock-oauth2-server](https://github.com/navikt/mock-oauth2-server), który obsługuje m.in. discovery i Authorization Code z PKCE. Bieżący test potrzebuje tylko podpisu i JWKS, więc dodatkowy serwer nie jest instalowany. Przed odbiorem pozostają #88, potwierdzony dostęp do zatwierdzonego środowiska Okta oraz rzeczywiste próby logowania z MFA, odmowy roli, wylogowania i odwołania konta wraz z potwierdzeniem utraty dostępu. Zobacz [kryteria federacji](federation.md).

## Dostęp i blokada odbioru #91

Okta oferuje [Integrator Free Plan](https://developer.okta.com/docs/reference/org-defaults/) do testowania integracji. Zastąpił Developer Edition. Limit wynosi 10 aktywnych użytkowników. Wymagany jest unikalny służbowy adres e-mail, a możliwość rejestracji podlega ograniczeniom. Po 90 kolejnych dniach bez logowania organizacja podlega dezaktywacji z wyjątkiem opisanym dla zgłoszenia aplikacji do OIN. [Formularz rejestracji](https://developer.okta.com/signup/) wymaga akceptacji warunków oraz umocowania do działania za organizację.

W środowisku roboczym sprawdzono nazwy zmiennych zawierające OKTA, obecność lokalnej konfiguracji w katalogu głównym projektu i ścieżek `~/.okta*` oraz dostępność programu `okta` w PATH. Brak wskazania organizacji testowej. Nie odczytywano sekretów, nie sprawdzano prywatnych kont ani nie rozpoczynano rejestracji. Nie potwierdzono przypisania aplikacji, uprawnień do ustawienia polityki MFA i zarządzania testowymi użytkownikami ani zgody organizacji. **Odbiór zablokowany.**

Po spełnieniu zależności #88 platforma i QA powinny zapisać zakres zgody i uprawnień, wersję środowiska oraz wyniki poniższych prób. Wystarczą role, kody odpowiedzi i czasy bez tokenów, adresów osób i ciasteczek.

1. Potwierdzić logowanie po wyzwaniu MFA oraz odmowę bez drugiego składnika. Sprawdzić dostęp do operacji dozwolonej oraz odmowę operacji spoza roli.
2. Zakończyć sesję panelu i sesję Okta. Sprawdzić odmowę ponowienia operacji w starej sesji oraz konieczność nowego logowania. [Zakończenie sesji i odwołanie tokenów to osobne czynności](https://developer.okta.com/docs/guides/revoke-tokens/main/).
3. Na świeżej, działającej sesji odebrać dostęp użytkownika w Okta. Zmierzyć czas do odmowy w panelu i API oraz sprawdzić odmowę ponownego logowania. Zachować osobne wyniki dla istniejącej sesji i nowych żądań.

## Dowód lokalny

Linux x86_64, Node 24.22.3, jose 6.3.1, baza `bd601ac` ze zmianami testu. Lokalnie 21/21 testów przeszło, wliczając test nadrzędny. Przed zmianą weryfikator akceptował brak `kid`, sprzeczny `azp` i listę `amr` z liczbą. Po zmianie odrzuca te trzy warianty i akceptuje zgodny `azp`. Osobna próba usuwa aktywnego czytelnika bez uprzedniego wylogowania. Nowy poprawnie podpisany token nie odnawia zużytego zaproszenia. Nowe zaproszenie daje dostęp wyłącznie nowej sesji. Usunięcie wykonuje katalog lokalny, bez powiadomienia z Okta.

SHA-256 pliku `tests/okta-local.test.ts` wynosi `ff8c94e8465e5380fb106cefb3321b9ff50d6e44f00fff09c6d27dd816b6c740`.
