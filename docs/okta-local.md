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
