# Media Integration Hub • profil lokalny

Pierwszy wycinek D15 mapuje identyfikatory manifestów syntetycznych A/1 i B/1 zgodnie z #19.
JAR działa samodzielnie na 127.0.0.1:18093. Wymaga JDK 17 i do zbudowania Maven 3.9.x.
Spring Boot 4.2.1 dostarcza MVC, Jackson i serwer HTTP. Groovy, Spock, Mockito oraz JUnit służą tylko testom.

Z katalogu repozytorium wykonaj

```sh
mvn -B -ntp -f apps/hub/pom.xml verify
java -jar apps/hub/target/media-hub-0.1.0.jar
```

W drugim terminalu wyślij syntetyczny manifest

```sh
curl --fail --json @apps/hub/src/test/resources/A-input.json http://127.0.0.1:18093/v1/preview/A/pp
```

POST /v1/preview/{provider}/{publisher} przyjmuje JSON do 65 536 bajtów.
Wynik 200 zawiera publisher, title i data z prefiksem dostawcy w tytule, serii oraz powiązaniach plików, ścieżek, praw i paczki.
Błędne referencje zwracają 400, przekroczenie limitu 413. Test HTTP JUnit porównuje odpowiedzi z wynikami funkcji receive.
Po kompilacji TypeScript polecenie `node tests/hub-fixtures.mjs --update` odtwarza dane testowe. Sprawdź różnice przed zaakceptowaniem zmian.

Podgląd nie zapisuje danych ani nie potwierdza praw, poprawności metadanych czy sum plików. Walidacja importu pozostaje w apps/api/media/exchange.ts.
Brak uwierzytelniania. Używać wyłącznie lokalnie na danych syntetycznych. Przed podłączeniem dostawcy wymagane są autoryzacja wydawcy, obsługa trwałych importów i odbiór integracji.

## Zgodność między usługami

`receiveViaHub` w `apps/api/media/hub.ts` najpierw sprawdza paczkę lokalnie przez `receive`. Wysyła do Javy tylko manifest syntetyczny, bez plików. W profilu lokalnym z `PP_BIND_POD=1` używa usługi `pp-hub:18093`, poza nim adresu pętli zwrotnej. Zwraca zweryfikowany wynik lokalny po otrzymaniu identycznego odwzorowania. Limit odpowiedzi wynosi 128 KiB, a czas oczekiwania 3 s. Błąd HTTP, niedostępność, nieprawidłowa odpowiedź lub rozbieżność przerywają operację.

Po `npm run build` i zbudowaniu JAR zatrzymaj ręcznie uruchomiony Hub, aby zwolnić port. Uruchom `node --test tests/hub-live.mjs` poza podem. Test sam uruchamia i zatrzymuje JAR, sprawdza A i B, błędne paczki oraz odłączenie usługi. Osobna próba wykorzystuje lokalny serwer testowy do podania sprzecznej odpowiedzi.

## Przełączenie A/B i powrót • Development

Po `npm run build` i `bash scripts/verify-hub.sh` uruchom `bash scripts/acceptance-hub.sh`. Wymagane są wolne porty 1521, 4321, 4322 i 18093 oraz lokalny obraz Oracle z Compose. Próba korzysta z osobnej bazy w RAM i zapisuje wyniki w prywatnym katalogu `.local/hub-run.*`. Przed próbą ustaw `PREVIOUS_HUB_JAR` na zaufany lokalny JAR z wersji sprzed zmiany. Porównaj wypisane sumy SHA-256 z artefaktami obu wersji.

W profilu lokalnym przekaż procesowi Stream i konsumentowi outbox tę samą zmienną `PP_HUB_ROUTE=.local/hub-route`. Zainicjuj plik wartością `typescript` przed startem. Brak zmiennej pozostawia poprzednie zachowanie. Dla każdej operacji odczyt jest jednorazowy. Nieznana wartość albo niedostępny plik blokują operację.

1. Uruchom JAR bez poświadczeń Oracle i kluczy źródeł. Sprawdź GET /metrics na pętli zwrotnej oraz zgodność A i B testem HTTP. Przed przełączeniem wstrzymaj konsumenta, zapisz kursor i sprawdź stan outbox.
2. W katalogu repozytorium wykonaj `printf 'java\n' > .local/hub-route.next && mv .local/hub-route.next .local/hub-route`. Wznów konsumenta. Po weryfikacji podpisu i czasu przez Stream Hub sprawdza powiadomienie. Otrzymuje wyłącznie pola zdarzenia. Oblicza też decyzję o dostawie na podstawie statusu, terminu Retry-After i wspólnej próbki losowej oraz przygotowuje audyt replay. Trasy POST /v1/{notification,delivery,replay}/{A,B} są lokalnymi funkcjami bez zapisu. TypeScript porównuje wynik przed zastosowaniem. Po wykonaniu wysyłki odmowa, rozbieżność lub niedostępność Hub powodują zapis lokalnej decyzji z zachowaniem próby i terminu. Ostrzeżenie `hub_policy_failed_after_send` opisuje wybór polityki. Potwierdzeniem zapisu jest odczyt z Oracle. Webhook i replay przy błędzie Hub pozostają zablokowane. Wyłącznym właścicielem transakcji pozostaje moduł mediów Stream w PP_STREAM.
3. Przy błędzie zatrzymaj konsumenta. Porównaj inbox, outbox, stan dostawy i kursor. Nie kasuj ani nie cofaj rekordów. Zmień plik atomowo jak powyżej, wpisując `typescript`. Dopiero wtedy zatrzymaj Hub lub uruchom starszy JAR z obsługą podglądu. Wznów kolejkę pod tymi samymi identyfikatorami. Odbiorca musi deduplikować według źródła i ID, również gdy odpowiedź zaginęła po wysyłce. Ponowienie webhooka wymaga tych samych bajtów i aktualnego podpisu.

Próba kończy proces Stream po zatwierdzeniu zapisu, ponawia żądanie po restarcie i sprawdza odmowy oraz wersje. A i B przechodzą z retry w TypeScript do DLQ w Javie, przez niedostępność Hub i restart, audytowany replay w Javie i 429 podczas niedostępności Hub. Po powrocie do TypeScript ze starszym JAR próba sprawdza oba podglądy, zakaz przedwczesnego ponowienia i zapis kolejnego błędu 503. Po wznowieniu Java obsługuje odpowiedzi 204 dla A i B. Kontrola odczytuje stan z Oracle i sprawdza PID oraz stan obu usług po zmianie JAR. Zegar dostaw jest sterowany przez test. Symulator i wywołania funkcji konsumenta nie stanowią produkcyjnego harmonogramu ani odbioru z partnerem.
