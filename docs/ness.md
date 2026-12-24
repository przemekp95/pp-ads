# PP Ads i PP Stream • pokaz techniczny

## Start od pustej bazy

W katalogu pp-ads na przygotowanym Linuksie potrzebne są Node i npm z repozytorium, Playwright Chromium, JDK 17, Maven 3.9, Docker z lokalnym obrazem Oracle z compose.yaml, Bash, ss, curl, OpenSSL, bwrap, prlimit, FFmpeg z libvpx i libx264, ffprobe, font DejaVu Sans oraz narzędzia repozytorium z README. Wymagane wolne porty 1521, 4321, 4322 i 18093. Lokalny profil 4317 może działać równolegle. Używaj tylko syntetycznych mediów. Przy braku obrazu skrypt przerywa próbę.

```bash
npm ci
npm run media
./.codex/check quick
./.codex/verify
bash scripts/ness.sh --show
```

Przygotuj pokaz kilka minut wcześniej. Poczekaj na końcowy komunikat Open. Bez flagi --show próba automatycznie kończy procesy i usuwa tylko własny kontener z wolumenem testowym. W trybie pokazu zakończ Ctrl+C. Katalog .local/ness.* zawiera prywatne logi. Nie pokazuj plików środowiska, ruchu z podpisami ani nagłówków autoryzacji.

## Przebieg rozmowy

[Diagram i pytania po angielsku](ness-interview.md) · [Panel i niezależne uzgodnienie](ness-report.md) · [Ograniczenia obciążenia](ness-load.md)

1. **Architektura, 1 minuta.** Pokaż /api/health na 127.0.0.1 na portach 4321 i 4322. Ads odpowiada za kampanie i saldo, Stream za film. Java na 18093 sprawdza odwzorowanie dwóch syntetycznych formatów. W wynikach startu wskaż Stream → Hub A i B. Podgląd nie zapisuje importu u dostawcy.
2. **CSAI, 2 minuty.** Otwórz http://127.0.0.1:4322/#lab w Chromium. Zaznacz symulację utraty odpowiedzi, rozpocznij seans. Oddzielny element wideo pokazuje spot na początku, przy połowie 90-sekundowego filmu i po nim. Pierwsza klatka uruchamia potwierdzenie. Przy powtórzeniu widzisz duplikat bez dopłaty.
3. **SSAI, 1 minuta.** Otwórz http://127.0.0.1:4322/#lab-hls i wybierz Odtwórz. W panelu diagnostycznym sprawdź czas i liczbę segmentów. Nie otwieraj Network. FFmpeg tworzy segmenty na podstawie wybranych kreacji. Jeden strumień HLS ma 12 sekund filmu i trzy spoty po 10 sekund. Widoczne przerwy zaczynają się w sekundzie 0, 16 i 32. Pobranie pliku nie obciąża kampanii.
4. **Odporność, 1 minuta.** Pokaż wyniki automatycznej próby. Bez działającego Ads HLS zachowuje 6 segmentów filmu, z Ads ma ich 21. Druga próba przerywa odpowiedź HTTP po zapisie, zatrzymuje proces Ads w trakcie CSAI i przywraca go przed końcem. Mid-roll pominięty, post-roll wraca. Powtórzenie nie nalicza kolejnej opłaty.
5. **Oracle, 1 minuta.** Przed ręcznym pokazem test sprawdza 12 unikatowych obciążeń po 20 000 mikro-PLN i jedno zwolnienie za zero. 4 pre, 3 mid i 4 post oraz 1 osobna próba księgi. Suma testowa 0,24 zł. PL/SQL wykrywa celową rozbieżność w obliczeniu kontrolnym. Kolejne ręczne seanse zmieniają saldo. Brak rzeczywistych płatności.

## Nawigacja i uprawnienia

- Widz korzysta z 4322/#stream, #rolls lub #hls. Starszy #avod to osobny podgląd bez księgowania. W profilu łączonym 4317 pozostaje starszy odtwarzacz. Tryb Lab wymaga lokalnej próby Ness i nie jest dostępny w podach.
- PP Ads otwiera 4321/#ads z raportem starszego scenariusza. Kampanie na 4321/#campaigns wymagają odpowiedniej roli. Filtry obejmują bieżącą stronę. Recenzent może zobaczyć raport kampanii i podgląd spotu. Media na 4322/#media mają odrębne uprawnienia. Loguj się przed udostępnieniem ekranu. Nie kopiuj uprawnień między usługami.
- PP Ads Lab pokazuje stan Stream i Ads oraz dostępność metryk Huba. Podgląd VAST opisuje niezależny szablon demonstracyjny. HLS opisuje bieżącą playlistę. Wartość Oracle dotyczy kampanii z ostatniego potwierdzenia, a trace wskazuje identyfikator żądania. Nowy seans zeruje widok diagnostyczny. Tylko porównanie panelu, REST i tabel przez test daje niezależne uzgodnienie.
- Uruchom seans klawiaturą w obu trybach. Przejdź do PP Ads, odśwież, wróć przez Wstecz. Przed pokazem skrypt sprawdza te trasy w Chromium przy 1280 × 720 i 390 × 844. Bez aktywnej emisji dodatkowe testy kontrolowanych błędów UI to `node tests/report-ui.mjs`, `node tests/operator-ui.mjs` i `node tests/players-ui.mjs`. Przy uruchomionym --show można osobno uruchomić `node tests/lab-ui.mjs` (symulowane odpowiedzi).

## Dodatkowe dowody

Po zatrzymaniu pokazu uruchom `PP_MEASURE=1 bash scripts/ness.sh` lub po przygotowaniu PP TV `PP_MEASURE=1 PP_FAST=1 bash scripts/ness.sh`. Pomiar kosztu raportu dodaje 21 zwolnionych rezerwacji pre-roll dopiero po wszystkich kontrolach księgi. W profilu łączonym obserwuj kolejno uzgodnienie 11 emisji AVOD, 13 po dwóch widzach, 14 po powrocie Ads i na końcu wynik puli. Osobna próba księgi jest poza tymi liczbami. Monitoring kończy się przed próbą PP TV. Potrzebne lokalne obrazy z infra/observability/verify.sh. Prometheus i Grafana monitorują trzy lokalne usługi przez czas próby w osobnej sieci. Wiersze READY, DOWN i RECOVERED mają pokazać kolejno 0, 1 i 0 aktywnych alarmów. Program sprawdza również 100 niezależnych śladów HTTP. W trakcie --show można uruchomić `bash tests/load/d15/run.sh` po przygotowaniu JMeter według docs/load-d15.md.

## Granice pokazu

- Zgoda D0 Development obejmuje tylko lokalny pokaz. W K3s przećwiczono rollback różnych obrazów Ads, Stream i Huba. Patrz docs/kube-d15.md, także opis przerw w dostępie. Pozostaje odbiór integracji partnerów.
- SSAI ma jeden wariant H.264 bez audio i 12 sekund syntetycznego filmu. Segmenty żyją w pamięci jednego procesu. Po wygaśnięciu podpisu przy wznowieniu odtwarzacz przechodzi na materiał WebM bez dalszych reklam. Czas odtwarzania pomniejsza o odtworzone bloki reklamowe. Ochrona treści, ABR, DASH, DRM i obsługa urządzeń wymagają dalszych prac.
- Pokaz mierzy pierwszą klatkę i deduplikację. Podpisany kontekst nie stanowi niezależnego dowodu odtworzenia. Brakuje produkcyjnej autoryzacji raportu, pełnych zdarzeń, kliknięć, korekt i rozrachunku. Profil XML testowany osobno. Odbiór U5 pozostaje otwarty.
- Lokalne próby CI opisano w docs/ci-variants.md. Synteza CDK jest lokalna. Bez autoryzacji nie uruchamiać AWS, sprzedaży ani produkcji.


## Pytania techniczne do pokazu

- **Jak wykluczamy koszty AWS?** Wykonaj `bash scripts/verify-aws.sh --isolated` po instalacji z docs/cdk.md. Pokaż pięć wyników. SDK serializuje operacje S3 do lokalnej pamięci. Osobna przestrzeń sieciowa odcina połączenia. CDK sprawdza oba szablony. Oracle Free obsługuje rzeczywiste transakcje lokalne.
- **Jak potwierdzamy rezerwacje?** Po końcowym komunikacie Open uruchom z drugiego terminala `bash tests/load/d15/decide.sh .local/ness.XXXXXX`. Zastąp ścieżkę wartością Evidence z tego samego startu. Po pięć par decyzja–zwolnienie na narzędzie. Oracle ma wykazać 10 zwolnień i 0 obciążeń. Te operacje następują po pomiarze bazowego salda.
- **Co dzieje się przy awarii?** Otwórz monitor.log w katalogu Evidence profilu PP_MEASURE, bez udostępniania pozostałych logów. Porównaj stan alarmu z dowodem HLS i przerwy CSAI. K3s badano oddzielnie. Szczegóły w docs/kube-d15.md.
- **Jak sprawdzamy tożsamość?** Wykonaj oddzielny scenariusz w docs/saml.md. Przeglądarka korzysta z izolowanego Keycloak. Użytkownicy i dane demonstracyjne nie są kontami klientów. Próbę biletów Apereo CAS opisuje docs/cas.md. Oba przebiegi otwierają panel, wracają od dostawcy do API Nest i zapisują szkic autora w Oracle Free. Pokaż odmowę dla recenzenta oraz odrzucenie sesji po wylogowaniu i cofnięciu uprawnień. To wylogowanie z aplikacji.
- **Co sprawdza CI?** Jenkinsfile i GitLab CI uruchamiają `sh infra/ci/verify.sh`, który instaluje zależności w nowym checkout i wywołuje wspólną bramkę. Nie uruchamiaj go w katalogu aktywnego pokazu, bo npm ci wymienia node_modules. Porównaj pary raportów. Oba silniki wykryły celową awarię.

- **Co mogę pokazać z Okta?** Uruchom `node_modules/.bin/tsx --test tests/okta-local.test.ts`. Powiedz, że to lokalny kontrakt OIDC z adresem kluczy w formacie Okta. Pokaż odrzucony podpis, grupę i ponowną próbę. Nie ma połączenia z Oktą ani rzeczywistego MFA. CAS i SAML uruchamiają oddzielne serwery oraz HousePanel z rzeczywistym API i jednorazową bazą Oracle Free.
- **Jak zmierzono jakość?** W docs/load-d15.md pokaż czas do wyświetlenia pierwszej klatki, klatki pominięte i przerwy. W docs/kube-d15.md porównaj wynik przed i po poprawce wygaszania Huba.
- **Jak wygląda test długotrwały?** Pokaż raport z docs/load-d15.md. Oddziel wynik HTTP i limity opóźnień od poprawności rozliczenia. Wygasła rezerwacja nie jest potwierdzeniem reklamy. Podaj liczbę wyświetlonych klatek, przerw i czasu startu. Próbę dwugodzinną wykonuj oddzielnie od pokazu na żywo.

Model relacyjny i ryzyko konfliktu dokumentu z kluczem można pokazać na podstawie [audytu Oracle](oracle-audit.md).

## Lab po angielsku

Wybierz EN w PP Ads Lab. Język nawigacji, przycisków, komunikatów i osi zdarzeń zmienia się także podczas seansu. PL przywraca polskie etykiety. Sam film i kreacje pozostają w języku materiału źródłowego. Rozwiń VAST XML pod odtwarzaczem. To osobny szablon demonstracyjny ze schowanymi identyfikatorami, adresami i potwierdzeniem. W SSAI po rozpoczęciu odtwarzania rozwiń Session manifest. Podgląd pochodzi z bieżącej sesji i zachowuje kolejność znaczników, czas trwania oraz przerwy. Zamiast adresów segmentów widoczne są ich kolejne numery. Oś podaje rodzaj zdarzenia również tekstem. Przekazanie materiału do odtwarzacza nie jest jeszcze potwierdzeniem pierwszej klatki.

## Rozszerzenie lokalne PP TV

Po instalacji zależności wykonaj `npm --prefix infra/fast ci --ignore-scripts` oraz `./.codex/verify`. Port 18921 musi być wolny. Uruchom `PP_FAST=1 bash scripts/ness.sh --show` i poczekaj na komunikat Open. Otwórz [PP TV](http://127.0.0.1:18921/) w dwóch kartach. Kliknij Watch live w obu i porównaj program, EPG oraz przerwę. W PP Stream wybierz MPEG-DASH, a następnie wróć do HLS. [Angielski scenariusz i granice pokazu](ness-interview.md#broadcast-and-integrations--local-extension-after-v010-ness-demo). Nagranie 627dba3 dokumentuje wyłącznie bazowe wydanie.

## Diagnoza potwierdzeń HLS pod obciążeniem CI

Wiersz `HLS ACK` pokazuje numer próby, numer przerwy, status HTTP (0 oznacza brak odpowiedzi) i znacznik duplikatu. Nie zapisujemy podpisu, identyfikatora sesji ani treści żądania. Liczba prób transportowych może być większa od liczby wyświetleń.

Pierwsza próba HLS w skrypcie Ness celowo zastępuje odpowiedź po rzeczywistym zapisie pre-roll w Oracle błędem 503. Ponowienie musi zachować identyczną podpisaną operację i zwrócić potwierdzenie duplikatu. Po przywróceniu Ads drugie odtworzenie działa bez wstrzykiwania błędu. Tryb offline wymaga zera prób i sześciu segmentów. Dla każdej z trzech przerw wymagane są odrębna operacja, potwierdzony stan spent, uzgodnienie i wynik odtwarzacza. Druga odpowiedź sukcesu, brak przerwy, zmiana podpisu lub przekroczenie dwóch prób oznaczają błąd. Ostateczne kwoty sprawdzają osobno panel, klient REST i księga Oracle.

Przy próbie równoległej uruchom standardowe CI na oddzielnej VM i `PP_FAST=1 bash scripts/ness.sh` na hoście. Nie uruchamiaj drugiego Huba na porcie 18093. Sprawdź pokrycie czasowe testów i wynik obu przebiegów. Nie używaj pokazu z danymi użytkownika do prób błędów.
