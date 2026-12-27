# Ramówka PP TV • lokalny pilot B1.1

Po uruchomieniu serwera FAST otwórz [Ramówkę](http://127.0.0.1:18921/schedule). Wybierz start UTC, ułóż cykl z pozycji Orbita I, Studio i Orbita III, wpisz powód i zatwierdź. Pozycje VOD trwają 30 s. Studio można ustawić na 10–3600 s w odstępach 2 s. Panel pokazuje kolejne strony planu po 20 pozycji. Przed startem toru możesz wydłużyć wybrane wejście o 10 s po wpisaniu powodu. Pełna publikacja zastępuje cykl i jego wyjątki.

## Dane i ograniczenia

- Plan i EPG zawierają wszystkie pozycje zaczynające się odpowiednio w pierwszych 24 i 168 godzinach. Ostatnia może wykraczać poza okno. Godziny liczymy w UTC. Warszawa pokazuje CET albo CEST, w tym dwie różne godziny 02 podczas jesiennej zmiany.
- Powtarzany cykl zawiera do 120 pozycji i trwa do 24 h. Opcjonalny `offset` w sekundach od początku cyklu musi być równy sumie poprzednich długości. Wewnętrzny generator dla prób torów obsługuje także dwusekundowe pozycje. Identyfikator łączy kanał, początek cyklu, numer wystąpienia i materiał. Przedłużenie zmienia czasy bez zmiany identyfikatorów kolejnych emisji.
- Syntetyczny katalog dopuszcza emisję od 2020 r. do początku 2036 r. z wymogiem pokrycia tygodnia i godzinnego zapasu na ostatnią pozycję. Testowana jest też pozycja z wygasłymi prawami. Brakuje integracji z rejestrem rzeczywistych licencji.
- Jeden lokalny proces zapisuje plan w postaci cyklu z wyjątkami i historią w prywatnym pliku `.local/pp-tv/schedule.json`. Walidacja poprzedza zapis tymczasowy i atomową podmianę. Host i Origin sprawdza serwer FAST. Operator `local-director` jest umowny. Brakuje uwierzytelnienia wielu realizatorów i niezależnej ochrony audytu.
- POST `/schedule/state` wymaga JSON z revision, reason i draft albo z revision, reason, id i seconds. Pierwsza publikacja wymaga revision równego null. Konflikt wersji lub emisja w toku zwraca 409. Wadliwy plan zwraca 422. Zamrożony tor zachowuje lokalną kopię. Zmiana w trakcie emisji wymagałaby uzgodnienia z torami na granicy segmentu i nie jest obsługiwana.
- Eksport JSON pobiera się z `/schedule/plan`, `/schedule/epg` i `/schedule/audit`. Przy osobnych pobraniach porównaj revision planu i EPG z ostatnim wpisem historii. Dla n wystąpień i a bajtów historii generowanie i odczyt zajmują O(n + a) czasu i pamięci. Przy długiej historii i częstych eksportach synchroniczna serializacja może opóźniać obsługę HTTP.

## Dowód lokalny

Baza 6dda5d829a420dca95f420e1773c9e2ad29563da ze zmianami B1, Linux, Node 24.22.3, Chromium 161.0.8219.4. Uruchom z katalogu projektu po przygotowaniu zależności i katalogu .local.

```sh
node --test infra/fast/schedule.test.mjs
node infra/fast/schedule-browser.mjs
```

Cztery testy sprawdziły ciągłość wszystkich 20 160 wystąpień w każdym z tygodni obu zmian czasu 2026 r., błędne nadpisania i przesunięcie wydłużonego live poza dobę. Dwa okna Chromium na izolowanym serwerze HTTP opublikowały konkurencyjne wersje z wynikami 200 i 409. Po przedłużeniu Studio do 40 s trzecia audycja zaczynała się w 70. sekundzie. Próba zapisu przy symulowanym stanie emisji dała 409. Katalog dowodu `.local/schedule-Ifdbux` zawiera 2880 pozycji planu, 20 160 pozycji EPG i dwa wpisy historii, wersja `eaa412c082f28dd2d00ce3528c9ce646b5eb6b1f738e0613e9618b8fa01fb61c`.

| Plik       | SHA-256                                                          |
| ---------- | ---------------------------------------------------------------- |
| plan.json  | 0859e5a11e833a91e9307b6feb9db63d67a27ad0a8f268a43178f8e4a01e0ee3 |
| epg.json   | d9fd3a55935fc45cc7c01a4cd7eb219a6dba59aad569f2e52d293394a47be868 |
| audit.json | ee962c75035d2a0d1c1f3906b49e34b51ddbe666c938337bcc8d302e6358be31 |

Próba panelu nie mierzy 72 h ciągłości, 100 zmian VOD/live, odchylenia do 2 s, zgodności faktycznego dziennika ani przełączeń A/B i planszy. Te pomiary wymagają niezależnego odbioru B1.2–B1.4.
