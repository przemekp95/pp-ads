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
