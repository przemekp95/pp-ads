# Keycloak w D0 Development

Do kontroli #8 z katalogu głównego po `npm ci` uruchom `npm --prefix infra/federation ci`, a następnie `npm --prefix infra/federation run oidc`. [Próba izolowana](federation.md#regresja-domyślnego-oidc) korzysta z nowego realm, Oracle Free w RAM i osobnych portów. Nie trzeba zmieniać działającego demo. Wymaga lokalnych obrazów obu usług i Chromium z Playwright.

## Ręczny profil demo

Na zaufanym hoście z lokalnym Dockerem, GNU tar, curl, Node z .nvmrc, zależnościami projektu i Chromium Playwright uruchom z katalogu repozytorium poniższe polecenia. Obraz quay.io/keycloak/keycloak:26.7.0 musi być już dostępny lokalnie.

```sh
bash scripts/sso.sh start
node tests/sso.mjs
node tests/sso-panel.mjs
bash scripts/sso.sh stop
```

Zostaw serwer włączony podczas pracy z panelem. Ponowne uruchomienie zachowuje dane w kontenerze pp-ads-keycloak. Pierwszy start generuje prywatny plik .local/sso.env. Konta author i reviewer używają odpowiednio SSO_AUTHOR_PASSWORD i SSO_REVIEWER_PASSWORD. Nie udostępniaj pliku ani logów. Konto probe oraz klient probe-admin z uprawnieniem manage-users służą wyłącznie do lokalnego testu. Nie uruchamiaj testu równolegle z drugą kopią.

Issuer to http://127.0.0.1:18080/realms/pp-ads. Klient publiczny pp-panel wymaga PKCE S256 i przekierowania na http://127.0.0.1:4317/auth/callback. Po wylogowaniu dopuszcza http://127.0.0.1:4317/. Token dostępu ma odbiorcę pp-ads oraz role w realm_access.roles. Keycloak pobiera tenant_id z atrybutu konta `tenant`. Konta author, reviewer i probe należą do pp-solutions. Konto external (SSO_EXTERNAL_PASSWORD) ma rolę autora w other-company.

Wymagane jest również działające lokalne API. Na potrzeby testu API skrypt przechwytuje powrót do panelu w osobnym kontekście Chromium. W drugim kontekście konto probe loguje się do panelu i wylogowuje przed cofnięciem roli. Po cofnięciu roli ponowne logowanie działa, lecz odczyt listy daje 403 i znika przycisk tworzenia kampanii. Sprawdza rzeczywiste wydanie tokenów, odebranie roli w kolejnym tokenie bez ponownego wpisywania hasła i odmowę cichego logowania po wylogowaniu. Sprawdza API kampanii przed i po cofnięciu roli (200, 403). Bezpośrednio po odebraniu roli test potwierdza też 200 dla starego tokenu. Token może działać do 60 sekund od wydania. Dla external test potwierdza firmę i rolę w tokenie oraz 403 przy odczycie kampanii.

To profil HTTP start-dev z syntetycznymi kontami dwóch organizacji. Nie wystawiaj portu poza loopback. Zmiana generatora realm wymaga nowego kontenera. Po zatrzymaniu i upewnieniu się, że można utracić wyłącznie jego lokalne dane, usuń kontener poleceniem `docker rm pp-ads-keycloak` i uruchom ponownie. Hasła zostaną wygenerowane od nowa.

## Zintegrowany panel i zagrożenia

Wybierz Kampanie → Zaloguj przez Keycloak w aplikacji działającej na 127.0.0.1:4317. Test pełnego przekierowania uruchamia `node tests/sso-panel.mjs`. Sprawdza utworzenie szkicu przez autora, odmowę zapisu dla recenzenta, odmowę już na liście kampanii dla external oraz konieczność ponownego logowania. Szkic syntetyczny pozostaje w historii.

| Ryzyko | Kontrola lokalna i właściciel | Przed produkcją w #82 |
|---|---|---|
| Przejęcie kodu logowania lub wyciek tokenu | Frontend. Oficjalny keycloak-js, PKCE S256, dokładny callback i tokeny w pamięci. Brak zapisu w historii adresów po powrocie. | HTTPS, MFA, kontrola sesji, audyt CSP i scenariusz awaryjny |
| Obca firma lub pomyłka odbiorcy | API. jose, klucze JWKS jednego wystawcy, RS256, exp, iat, aud, azp i tenant. Autor z innej firmy otrzymuje 403 w API i widzi odmowę w panelu. | Dwa realne tenanty, odrębne zasoby, pełne testy IAM i granic baz |
| Zatwierdzenie własnego szkicu po zmianie roli | API. Stały identyfikator sub w historii, dokładnie jedna z dwóch ról. Brak uprawnienia daje odmowę. | Separacja osób i audyt nadawania ról |
| Utrata roli lub sesji | IAM. Token 60 s, ponowienie logowania i sprawdzenie uprawnień na nowym tokenie. | Określić maksymalny czas cofnięcia i przetestować awarię operatora |
| Zaufany host posiada oba tokeny demo i klienta zarządzającego testem | SRE. Tylko lokalne dane i porty. Brak zdalnego dostępu. | Wycofać tokeny demo, konta probe i external oraz klienta probe-admin. Osobne konta awaryjne, rotacja i minimalne uprawnienia |
| Utrata kontroli nad prawami i prywatnością | Produkt i osoba odpowiedzialna za dane. Materiały syntetyczne, bez profilowania, brak uprawnień komercyjnych. | Macierz praw, DRM, PKE, RODO, ocena DPIA i podpisy przed udostępnieniem |

Profil jest opcjonalny. Przy niedostępnym Keycloak logowanie OIDC nie działa. Dla zgodności ze starym laboratorium nadal można użyć lokalnego tokenu roli, więc SSO nie jest jedynym wejściem. Nie uruchamiać tego profilu na publicznym interfejsie. Wróć do poprzedniego buildu i zatrzymaj Keycloak, aby wyłączyć SSO. Stare tokeny ról nie przejmują autorstwa szkiców z OIDC.
