# #88 · lokalna próba SAML 2.0

Uruchom w kopii repozytorium z Node i npm według głównego projektu, po instalacji głównych zależności oraz Chromium dla Playwright. Wymagany jest lokalny Docker z istniejącym obrazem `quay.io/keycloak/keycloak:26.7.0`. Profil nie pobiera obrazu i wymaga lokalnego gniazda Docker.

```sh
cd infra/federation
npm ci --ignore-scripts
npm test
npm run proof
```

Test zakłada jednorazowy kontener z osobnym realm i dwoma syntetycznymi kontami. Keycloak i odbiornik POST korzystają z losowych portów 127.0.0.1. Losowe hasło trafia do pliku importu w prywatnym katalogu tymczasowym. Po próbie test usuwa ten katalog i własny kontener po jego identyfikatorze. W razie przerwania procesu przez SIGKILL należy sprawdzić, czy pozostały zasoby tej próby. Nie stosować zbiorowego czyszczenia Docker.

## Co sprawdza próba

Chromium otwiera rzeczywiste żądanie AuthnRequest i loguje się przez formularz Keycloak. Lokalny odbiornik ACS zbiera odpowiedź POST. Potwierdzenie odbioru HTTP nie daje uprawnień. Dopiero po weryfikacji przez `@node-saml/node-saml` test dopuszcza przypisaną rolę na podstawie podpisanej asercji.

- Wymagane są podpisy odpowiedzi i asercji, wystawca, zgodny odbiorca, ważny czas i powiązanie InResponseTo. Certyfikat pochodzi z metadanych tymczasowego IdP.
- Firma A otrzymuje rolę autora, firma B rolę recenzenta. Ten sam profil jest odrzucany dla drugiej firmy. Próby powtórnego użycia odpowiedzi są odrzucane.
- Osobne logowania sprawdzają odrzucenie odpowiedzi bez podpisów, zmienionej treści podpisanego dokumentu, innego Audience, innego wystawcy i przekroczonego maksymalnego wieku asercji. Test czasu ustawia limit 1 ms zamiast czekać na standardowy termin wygaśnięcia. Test jednostkowy sprawdza błędny Recipient i niedozwoloną rolę.

## Granice wyniku

Po weryfikacji podpisanej asercji test przekazuje użytkownika, firmę i rolę do [izolowanej sesji HousePanel](federation.md). Oddzielny kontekst Chromium sprawdza wylogowanie lokalne oraz cofnięcie członkostwa. Próba korzysta z HTTP na loopback, lokalnego zaufania do metadanych i pamięciowego magazynu powtórek. Zamknięcie kontekstu Chromium nie potwierdza SLO. Przed odbiorem pozostają m.in. integracja z API produktu, TLS i kontrolowany cykl zaufania certyfikatów, propagacja wylogowania, jednorazowa obsługa przez wiele replik, autoryzacja danych obu firm oraz regresja OIDC. Okta pozostaje poza zakresem próby.
