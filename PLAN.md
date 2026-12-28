# PP Ads, PP Stream i emisja OTT 24/7 • plan realizacji PP Solutions P.S.A.

**Cel zatwierdzony — produkt do codziennego użytkowania.** Demo jest pierwszym przyrostem tej samej aplikacji. Od początku rozwijamy wspólny kod panelu, odtwarzacza, własnego adserwera, migracji Oracle i raportów. Do pilota promujemy wersjonowane artefakty po testach, bez osobnej implementacji pokazowej. Już pierwsze wydanie produkcyjne musi obsłużyć własne kampanie PP Solutions i płacące firmy zewnętrzne, od rejestracji po uzgodnioną wypłatę i fakturę. SaaS dla kolejnych wydawców i white-label pozostają opcjami późniejszymi.

**Stan 23 grudnia 2026.** D0 Development zatwierdzone, D0 Production otwarte, sprzedaż NO-GO. [Rejestr 17 decyzji](docs/D0.md) określa zakres i ograniczenia. Lokalne demo obejmuje kampanie, podpisany wybór oraz osobny test pomiaru. Pełny zakres pierwszego wydania i wszystkie kryteria §§6–9 pozostają wymagane.

**Limit 0 zł nowych wydatków.** Lokalny Docker i profil Kubernetes, Oracle Free z próbą odtworzenia, testowe Keycloak OIDC, k6 i syntetyczne dane. Development działa bez AWS. Decyzja właściciela dla Ness utrzymuje lokalny Oracle Free oraz lokalne mocki AWS. Nie korzystamy z konta AWS ani z usług chmurowych w testach. Wyłącznie bezkosztowe sandboxy z uprawnieniami. Skala, cennik, retencja i dostawcy są konfigurowalnymi hipotezami. Test AWS do 300 zł i pilot do 300 zł/mies. pozostają propozycjami do sprawdzenia. Żadna kwota nie jest autoryzowana. Obowiązują dotychczasowe templates. PR-y i merge po odnowieniu limitu Actions, review i wszystkich kontrolach.

**Zależności.** #5 zamyka decyzje techniczne. #7 i #8 prowadzą lokalne próby Oracle i SSO. #9 obejmuje dwa odtwarzalne profile lokalne. #81–83 zachowują pełne kryteria docelowe i blokują #80, które blokuje #68 i sprzedaż. Zakupy, umowy, publikacja, start produkcji oraz realne płatności zawsze wymagają osobnej zgody.

**Pełny zakres obowiązkowy** — PP Stream jako pierwszy klient niezależnego PP Ads, biblioteka i rzeczywiste integracje dostawców, AVOD oraz broadcasting OTT 24/7 z odtwarzaniem wstecz. Sekcje 2–4 opisują ścieżkę reklamową. Sekcje 5–9 rozszerzają ją do dwóch regionów i pełnej obsługi mediów. Żaden moduł nie jest opcjonalny.

**Realizacja** — [prywatne monorepo](https://github.com/przemekp95/pp-ads) · [GitHub Projects](https://github.com/users/przemekp95/projects/3/views/1) · [74 zadania](https://github.com/przemekp95/pp-ads/issues) · [16 kamieni milowych](https://github.com/przemekp95/pp-ads/milestones). Sekcja 10 zawiera indeks początkowego backlogu. Aktualne statusy i zależności są w GitHubie. W pierwszej kolejności można równolegle rozpocząć [szkielet aplikacji](https://github.com/przemekp95/pp-ads/issues/1) i [decyzje D0](https://github.com/przemekp95/pp-ads/issues/5).

## 1. Granice i decyzje przed rozpoczęciem

**Zlecone dla PP Ads** — niezależny produkt PP Solutions P.S.A., mały wydawca, decyzje reklamowe, kampanie i rozliczenia, panel i API, VAST/VMAP, CSAI i SSAI HLS, reklamy przed, w trakcie i po materiale. Wideo własne PP Solutions, licencjonowane na wymagane sposoby korzystania lub syntetyczne. Spoty własne PP Solutions lub syntetyczne. Przy planowaniu, budowie i testach nie wykorzystywać kodu, danych ani materiałów klientów. Dopiero osobno autoryzowana sprzedaż wymaga rzeczywistych danych kontrahenta w systemie produkcyjnym. Dla tej emisji zapewnić własny spot PP z udokumentowaną zgodą na wykorzystanie w zamówieniu. Jedno prywatne monorepo dla PP Ads i PP Stream. Konto infrastruktury, klucze, domena i dane dopiero po osobnej decyzji. Żadnej zależności od projektu klienta.

**Hipotezy zakresu demo** — jeden wydawca, web VOD, sprzedaż bezpośrednia CPM, PLN, jeden linearny spot na przerwę, własny odtwarzacz lub kontrolowana integracja z telemetrią. Polska/EOG, jeden region UE, dwie strefy. Na etapie demo bez aukcji RTB, live, DRM, aplikacji TV, zewnętrznych skryptów i automatycznego wystawiania faktur. Zmiana któregokolwiek założenia wymaga ponownej estymacji. Pilot wewnętrzny poprzedza ograniczoną sprzedaż zewnętrzną. Oba etapy są obowiązkowe przed pełnym otwarciem.

**D0 Production, właściciel produktu i lider techniczny** — podpisać profil urządzeń, prawa do treści i dystrybucji, definicję emisji i korekt, dopuszczalne identyfikatory, godzinę zamknięcia, kalendarz kampanii, dopuszczalny koszt i obsadę dyżuru. Zmierzyć długość sesji, bitrate i szczyty na próbie syntetycznej. Brak uzgodnienia pomiaru blokuje płatne emisje. Demo może działać na fikcyjnej stawce.

## 2. Najkrótsza droga do rozmowy technicznej

**Cel po 5–8 dniach pracy jednej osoby** przy gotowym środowisku. Pokaz lokalny, bez konta AWS. Dni 1–2 obejmują syntetyczny film 90 s, spot 10 s, ekran kampanii z przykładowym budżetem i zapis w bazie. Dni 3–4 obejmują decyzję, rezerwację, VAST Inline i CSAI pre-roll. Dni 5–6 obejmują sygnał pierwszej klatki, księgowanie, raport i ponowienie. Dni 7–8 to bufor na zgodność przeglądarki, reset i próbę bez internetu. Brak działającego Oracle blokuje odbiór demo. Nie zastępować księgi atrapą.

| Minuta | Czynność na żywo | Widoczny wynik |
|---|---|---|
| 0–1 | Zresetować odizolowany zestaw demo. Pokazać CPM 20 zł, budżet 0,04 zł, limit jednej emisji na sesję | Dwie możliwe emisje, saldo wykorzystane 0 |
| 1–2 | Uruchomić film jako A, pokazać decyzję i XML | Spot, potem film. Rezerwacja 0,02 przechodzi w koszt 0,02 zł |
| 2–3 | Powtórzyć potwierdzenie po symulowanej utracie odpowiedzi i odświeżyć raport | Jeden wpis obciążenia, widoczny duplikat |
| 3–4 | Ponowić jako A, następnie odtworzyć jako B i C | A odpada przez limit, B wyczerpuje budżet, C ogląda film bez reklamy |
| 4–5 | Na nowym zestawie zasymulować timeout decyzji | Film startuje bez reklamy. Pokazać ślad i brak opłaty |

Na czas pokazu wybrać równomiernie udostępniony już w całości budżet testowy. Zachować instrukcję startu, schemat przepływu, zanonimizowany ślad i lokalne nagranie awaryjne oznaczone jako nagranie. Odbiór po trzech kolejnych próbach od czystego startu. **Opcja +3–5 osobodni** w ramach późniejszego etapu mediów — jedna statyczna playlista HLS z mid-rollem, zmiana jakości na granicy i porównanie osi czasu. To jeszcze nie dynamiczne SSAI.

## 3. Architektura i wybory do sprawdzenia

**D15 Development • zatwierdzona architektura hybrydowa.** Jedno monorepo. PP Ads, PP Stream i Media Integration Hub mają niezależne wydania i wycofania. Wspólny start dema służy do regresji w trakcie migracji. [Decyzja i kolejność przełączeń](docs/adr/0003-hybrid.md).

### Priorytet demonstracji technicznej
[Instrukcja pokazu i granice odbioru](docs/ness.md). Priorytety w GitHub Projects odzwierciedlają etykiety D15-P0, D15-P1 i D15-P2.

Najpierw #84–86 oraz równolegle wycinek #28–36. Na odizolowanych danych odtworzyć CSAI i SSAI HLS z trzema przerwami, sprawdzić klatki, utratę ACK, zwolnienie, restart, porównanie księgi z raportem i awarię PP Ads. Odbiór wymaga powtórki od czystej instalacji. Potem #92, #62, #89, #61, #81, #90, #87, #88 i warunkowo #91. Zależności pełnego odbioru obowiązują nadal. Demonstracja wycinka nie zamyka zadań produktowych. Broadcasting i sprzedaż pozostają w pierwszym wydaniu.

| Zadanie | Cel | Wymaga |
|---|---|---|
| [#84](https://github.com/przemekp95/pp-ads/issues/84) | [D15.1] Rozdziel uruchomienia PP Ads i PP Stream | #6, #8 |
| [#85](https://github.com/przemekp95/pp-ads/issues/85) | [D15.2] Wydziel Media Integration Hub w Java i Spring Boot | #19, #20, #21 |
| [#86](https://github.com/przemekp95/pp-ads/issues/86) | [D15.3] Sprawdź kontrakt i odtwarzanie po zatrzymaniu PP Ads | #14, #84 |
| [#87](https://github.com/przemekp95/pp-ads/issues/87) | [D15.4 • P1] Uruchom Jenkins i GitLab CI z szablonami PP | #84, #85 |
| [#88](https://github.com/przemekp95/pp-ads/issues/88) | [D15.5 • P1] Zweryfikuj Apereo CAS i SAML 2.0 | #8 |
| [#89](https://github.com/przemekp95/pp-ads/issues/89) | [D15.6 • P1] Powiąż ślady żądań w trzech usługach | #84, #85 |
| [#90](https://github.com/przemekp95/pp-ads/issues/90) | [D15.7 • P1] Sprawdź AWS CDK lokalnie bez provisioningu | #84, #85 |
| [#91](https://github.com/przemekp95/pp-ads/issues/91) | [D15.8 • P2] Odbierz Okta po potwierdzeniu bezpłatnego dostępu | #88 |
| [#92](https://github.com/przemekp95/pp-ads/issues/92) | [D15.9 • P0] Przećwicz trzy usługi w lokalnym Kubernetes | #9, #84, #85 |

**P0**
1. #85 Maven verify uruchamia JUnit, Mockito i Spock/Groovy oraz wykrywa zmianę relacji w obu kontraktach A/B.
2. #84–85 trzy niezależnie wersjonowane artefakty. Start, restart i cofnięcie każdego bez restartu pozostałych. Próba N i N−1. Jeden właściciel zapisu na każdym etapie migracji.
3. #92 po bazowym #9. Trzy lokalne Deploymenty, osobne pody, Services, readiness i liveness. Udokumentować rolling update, rollback, skalowanie 1→2→1 i ciągłość żądań.
4. #86 timeout, 5xx, zły kontrakt, brak reklamy i zanik połączenia. Film postępuje, zero błędnych obciążeń. Utrata odpowiedzi po zapisie i ponowienie dają dokładnie jedno obciążenie. Po powrocie reklamy wracają.
5. #62 k6 i JMeter na identycznych profilach. Zachować raporty RPS, p95, p99, błędów i uzgodnienia z Oracle. Pełne obciążenie zgodnie z R.
6. #81 PL/SQL Oracle, plany wykonania, odczyty logiczne i p95 na dwóch skalach przed i po optymalizacji, identyczne salda.

**P1**
7. #87 rzeczywiste przebiegi Jenkins i GitLab CI na tym samym SHA z bramką wspólnych templates, pozytywny i celowo błędny test w obu.
8. #88 Apereo CAS i SAML 2.0. Dwie firmy, wylogowanie, role, odrzucenie replay, złego odbiorcy, nieważnego podpisu i przekroczenia czasu. Regresja OIDC.
9. #89 → #61 ślady Stream → Ads i Hub → Stream dla 100 prób przy pełnym próbkowaniu. Powiązać retry i błędy bez PII, przetestować brak kolektora. Prometheus i Grafana mają pokazać decyzje, opóźnienie i awarię wraz z alarmem i ustąpieniem.
10. #90 testy lokalne SDK S3 obejmują ograniczenia ról i prefiksów, zaginione ACK, idempotencję i błędy przy odciętej sieci. Lokalny synth CDK i testy dwóch regionów bez poświadczeń i deploy. Prywatność, IAM, szyfrowanie, alarmy i kopie. Celowo publiczny zasobnik ma oblać test.

**P2**
11. #91 Okta wymaga potwierdzenia dostępności i uprawnień do bezpłatnego środowiska. Do tego czasu odbiór zablokowany. Dowodem są rzeczywiste próby MFA, odmowy roli, wylogowania i odwołania konta.
12. #83 pełne wdrożenie AWS po osobnej zgodzie. Wymaga pomiaru kosztu, próby dwóch regionów, restore i rollbacku. Teraz wyłącznie przygotowanie, bez provisioningu. Lokalny test nie zastępuje wdrożenia.

Dodatkowy nakład D15 do ponownego oszacowania po pierwszej próbie trzech usług. Robocza rezerwa 8–16 osobotygodni na przeniesienie integracji, testy i narzędzia ponad bazowy plan, bez czasu oczekiwania na dostęp. Nie sumować powtórnie pozycji ujętych w R i F. Limit nowych wydatków 0 zł. Osoby odpowiedzialne za backend, integracje i platformę utrzymują osobne procedury wycofania. Pozostałe warunki D0 nie zmieniają się.


| Planowana ścieżka | Odpowiedzialność |
|---|---|
| `apps/api` | Profile NestJS Ads i Stream z osobnymi poświadczeniami i wersjami |
| `apps/hub` | Java, Spring Boot, kontrakty dostawców i wymiana mediów |
| `apps/admin`, `apps/advertiser`, `apps/stream` | Panele administracji i reklamodawcy oraz interfejs widza |
| `apps/worker` | FFmpeg, eksporty, zadania asynchroniczne i obsługa kolejek |
| `packages/ad-server`, `campaigns`, `billing`, `payments` | Decyzje, limity, rezerwacje i księga. Jedna transakcja Oracle dla operacji na saldzie |
| `packages/media`, `broadcasting`, `player` | Biblioteka, ramówka, sterowanie emisją i odtwarzanie |
| `packages/analytics`, `auth`, `shared` | Pomiar, tożsamość i wspólne typy techniczne bez reguł biznesowych |
| `database`, `infrastructure`, `tests`, `docs` | Migracje według schematów, CDK, testy przekrojowe i decyzje architektoniczne |

Ścieżki opisują przyszłą implementację. CI uruchamia kontrole dotkniętych aplikacji i ich zależności. Zmiana wspólnego kontraktu wymaga testów obu stron. Wydanie wymaga pełnych prób E2E i dowodów z sekcji 6–9.

- **Rdzeń** — modułowy rdzeń PP Ads [NestJS](https://github.com/nestjs/nest) i TypeScript, panel [React](https://react.dev/), osobny proces roboczy dla mediów i eksportów. Wspólna transakcja decyzji i salda upraszcza kontrolę współbieżności. Prostszy serwer HTTP wystarczy do demonstracji, lecz panel, walidacja i uprawnienia uzasadniają moduły. Kolejne podziały, broker i dodatkowe bazy wymagają pomiarów i osobnego uzasadnienia. Przed zamrożeniem sprawdzić wspierany Node LTS, wersje zależności, licencje i obciążenie puli połączeń.
- **Baza** — [Oracle AI Database Free](https://www.oracle.com/database/free/faq/) lokalnie ma limit 2 CPU dla procesów pierwszoplanowych, 2 GB SGA + PGA i 12 GB danych użytkownika. Brak wsparcia i poprawek bezpieczeństwa wyklucza ją z proponowanej produkcji. Izolować od sieci publicznej. Zweryfikować [node-oracledb Thin](https://node-oracledb.readthedocs.io/en/latest/user_guide/installation.html), TLS, typy liczbowe, migracje i zachowanie blokad na docelowej wersji. Nie zakładać zgodności funkcji Free i SE2.
- **Decyzja po prototypie** — Oracle jest wymagany. Wycenić [RDS Oracle SE2 License Included](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Oracle.Concepts.Licensing.html) z Multi-AZ. EE tylko przy wykazanej potrzebie i potwierdzonym BYOL wraz z prawami do instancji zapasowej. Odbiór na wybranej edycji Oracle obejmuje test salda, odtworzenia i opóźnień. Sprawdzić dostępność klasy, wersji i wsparcia w regionie przed zakupem.
- **Media** — [FFmpeg HLS](https://ffmpeg.org/ffmpeg-formats.html#hls-2) i ffprobe w ograniczonym procesie bez sieci. Transkodować przed emisją, wymuszać klatki kluczowe na granicach, kontrolować wynik, wersjonować obiekty. Sam czas segmentu nie gwarantuje cięcia. Sprawdzić prawa do kodeków, konfiguracji binarnej i dystrybucji.
- **Infrastruktura** — [AWS CDK v2 i ECS Fargate](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_ecs.FargateService.html), minimum dwie repliki API za load balancerem, prywatna baza, kolejka z obsługą błędów, prywatny S3 i CDN. Segmenty wspólne i niezmienne, manifest sesji prywatny bez współdzielonego cache. Wersjonowane środowiska dev, staging i prod, przegląd różnic CDK. Pojedyncza VM na demo nie spełnia celu awarii strefy. Kubernetes odłożyć do czasu udokumentowania potrzeby sterowania klastrem, kosztu obsługi i dostępności zespołu.
- **Tożsamość** — [federacja OIDC przez Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-oidc-idp.html) dla operatorów, MFA u dostawcy, role aplikacyjne po stronie serwera. Osobne role IAM dla CI, API, pracownika mediów i administratora infrastruktury. Krótkie sesje, bez stałych kluczy w panelu. Sprawdzić wylogowanie, cofnięcie dostępu i procedurę awaryjną.

## 4. Kontrakt funkcjonalny

### Od kampanii do decyzji

Panel prowadzi przez szkic, walidację, podgląd, zatwierdzenie drugą osobą, harmonogram, start, pauzę i zakończenie. Kampania zawiera wydawcę, placement, dozwolone treści, okno czasu, priorytet, stawkę, limit wydatku, tempo, limit kontaktów i zatwierdzone wersje kreacji. Zmiana stawki działa na nowe decyzje. Nie wolno zmniejszyć limitu poniżej wydatków i rezerwacji.

1. API v1 przyjmuje podpisany kontekst sesji, materiał, miejsce, wystąpienie przerwy, możliwości playera i dopuszczalny zakres identyfikacji. Weryfikuje wydawcę, ważność i powtórzenia. Ten sam klucz logiczny zwraca tę samą decyzję bez kolejnej rezerwacji. Zmieniona treść pod tym samym kluczem daje konflikt.
2. Odfiltrować status, czas, kontekst, zgodność długości i kodeków, uprawnienia, cap i budżet. Uporządkować po priorytecie i niedoborze względem planu, remisy rozstrzygać stabilnie dla przerwy. Zwrócić reklamę lub jawny brak wypełnienia z wewnętrzną przyczyną. Nigdy nie zatrzymywać filmu z powodu braku reklamy.
3. Pacing równy — cel narastający to budżet razy udział upłyniętego aktywnego czasu. Dopuścić wyprzedzenie najwyżej o większą z wartości jednej emisji i 1% budżetu, zawsze pod twardym limitem. Nie nadrabiać gwałtownie po pauzie. Zapisywać nową krzywą dla pozostałego czasu. Dni lokalne Europe/Warsaw, chwile UTC, test zmiany czasu i dni 23/25 h. Niedostateczny ruch zgłaszać w prognozie.
4. W transakcji zablokować saldo i licznik kontaktów w stałej kolejności, ponowić ocenę, dodać rezerwację i wpis do tabeli zdarzeń wychodzących. Wydane plus aktywne rezerwacje nigdy nie przekraczają limitu dziennego ani całkowitego. Cap obejmuje także rezerwacje, np. 2 na ruchome 24 h. Bez dozwolonego stabilnego identyfikatora pominąć kampanie wymagające takiego limitu. Limit sesji tylko przy dopuszczalnym stanie sesji.
5. Cenę wyliczać w całkowitych mikrojednostkach PLN, CPM z ustaloną precyzją do grosza dzielić przez 1000, zaokrąglać dopiero sumę okresu zgodnie z umową. Jedna waluta na księgę. Przy awarii bazy lub niepewnym wyniku transakcji przejść do filmu i odczytać stan według klucza przed ponowieniem.

### Odtwarzanie i pomiar

Profil [VAST 4.3](https://iabtechlab.com/standards/vast/) ograniczyć do linearnych Inline, identyfikatorów, czasu, plików, Impression, TrackingEvents, błędów i dozwolonych kliknięć. [VMAP 1.0.1](https://iabtechlab.com/wp-content/uploads/2016/04/VMAP.pdf) opisuje plan przerw start, offset i end. Walidować XML i semantykę. Odrzucać nieobsługiwane Wrapper, interaktywność, DTD, encje zewnętrzne i obce adresy. Nie deklarować pełnej zgodności IAB ani certyfikacji.

| Ścieżka | Realizacja | Kontrola |
|---|---|---|
| CSAI | Player odczytuje VMAP, pobiera decyzję i VAST blisko przerwy, wstrzymuje film, gra spot i wznawia pozycję. Post-roll przed ekranem końcowym | Timeout, autoplay i blokada reklamy prowadzą do treści lub końca. Brak potwierdzenia oznacza brak naliczenia |
| SSAI HLS | Serwer układa warianty sesji z gotowych segmentów treści i reklam. Zamraża decyzję na wystąpienie przerwy dla wszystkich jakości. Przekazuje playerowi podpisaną mapę czasu filmu i strumienia | Pre przed pierwszym segmentem, mid w zatwierdzonym punkcie, post przed ENDLIST. Kontrola PTS, audio, napisów, inicjalizacji i ciągłości przy zmianie jakości |
| Obie | Cofnięcie nie tworzy nowego płatnego wystąpienia. Skok przez przerwę oznacza pominięcie bez opłaty. Przy ponownym starcie sesji ponownie ocenić cap | Przetestować pauzę, seek, wznowienie, dwie karty, utratę sieci i zamknięcie przed post-roll. Jedna ścieżka reklam na sesję |

Dla SSAI zacząć od kompletnej, niezmiennej playlisty VOD. Rezerwacje odległych przerw mogą blokować budżet. Ograniczyć długość filmu pilota do 10 min, ważność rezerwacji do pozycji przerwy plus wcześniejsze spoty i 120 s marginesu od startu sesji. Nie wybierać kampanii, która skończy się przed planowaną emisją. Długa pauza może dać bezpłatną emisję po wygaśnięciu. Zmierzyć skalę i uzgodnić próg. Przy wymaganiu natychmiastowego wycofania spotu z wydanego manifestu zatrzymać ten wariant do czasu zaprojektowania decyzji bliżej przerwy. Nie modyfikować opublikowanej playlisty VOD.

Stosować [RFC 8216](https://www.rfc-editor.org/rfc/rfc8216) i [wymagania Apple](https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices). Ujednolicić H.264/AAC, profile, GOP, częstotliwość audio i drabinkę jakości. Wyrównać granice wariantów. Przy zmianach osi znaczników czasu stosować EXT-X-DISCONTINUITY, dla fMP4 właściwe EXT-X-MAP. Sprawdzić rzeczywiste czasy EXTINF i TARGETDURATION. Awaria przed wydaniem manifestu daje czysty HLS, po wydaniu player wraca do odpowiadającej pozycji filmu bez ponownego pre-rollu.

### Księga i API

Rozdzielić żądanie, wybór, pobranie segmentu, pierwszą wyrenderowaną klatkę, kwartyle, koniec, kliknięcie i błąd. Proponowana płatna emisja to pierwsza klatka potwierdzona przez uprawniony player w oknie rezerwacji. W SSAI sam manifest, pobranie segmentu, prefetch ani beacon serwera nie wystarczają. Nie utożsamiać tego z widocznością. Weryfikować podpis, kolejność możliwą na osi, anomalie i automatyczny ruch. Sygnału klienta nie można uznać za niezależny dowód przeciw oszustwu. Przy braku wiarygodnego sygnału raportować osobno, bez naliczenia.

Unikalność transportowa po identyfikatorze zdarzenia, biznesowa po wydawcy, wystąpieniu emisji i typie kamienia milowego. Źródła klient i serwer powiązać z jednym wystąpieniem. W jednej transakcji zmienić aktywną rezerwację w obciążenie albo zwolnienie. Wyścig z wygaśnięciem wygrywa jedna operacja. Spóźnione zdarzenia po zwolnieniu do wyjaśnienia, bez automatycznego debetu. Kwartyl przed startem zachować do uzgodnienia. Powtórzenie po restarcie nie zmienia kwoty.

Codziennie uzgodnić decyzje, rezerwacje, zdarzenia, księgę i agregaty według kampanii, dnia i trybu. Po 48 h proponowane zamknięcie przez finanse, podpisany eksport CSV z sumą kontrolną, późniejsze korekty tylko wpisem przeciwnym z powodem i akceptacją. Raport obejmuje wypełnienie, odrzucenia, starty, ukończenia, błędy, koszty, saldo i różnice. Oddzielić ruch demonstracyjny od fakturowalnego.

REST/OpenAPI v1 dla kampanii, kreacji, przerw, decyzji, sesji, zdarzeń i raportów. Kontrakty określają zakresy uprawnień, limity, paginację, wersję zasobu, klucz ponowienia, błędy, identyfikator śladu i okres wycofania wersji. Panel korzysta z tego samego API. PP Stream zna wyłącznie publiczny kontrakt PP Ads. Osobne schematy, poświadczenia i migracje, brak odczytu cudzych tabel. Drugi syntetyczny odtwarzacz testuje niezależność produktu.

### Sprzedaż zewnętrzna i pieniądze od pierwszego wydania

**Model do zatwierdzenia w D0.** PP Solutions sprzedaje we własnym imieniu emisje B2B w PLN na swoim zasobie PP Stream. Proponowana przedpłata przypisana do konkretnego zamówienia bez transferów między firmami i wypłat do innych wydawców. Kampanie własne przechodzą moderację, pacing i pomiar z limitem wewnętrznym, lecz bez obciążenia operatora, faktury sprzedażowej lub sztucznego przychodu. Typ kampanii własnej nadaje wyłącznie uprawniony operator PP. Do czasu potwierdzenia regulaminu, modelu podatkowego, akceptacji branży przez operatora i wymaganej weryfikacji firmy blokować sprzedaż.

1. **Firma i izolacja.** Rejestracja, potwierdzenie adresu, weryfikacja reprezentanta i danych fakturowych, akceptacja wersji regulaminu. Właściciel firmy zaprasza i usuwa pracowników. Role zarządzający kampanią, finanse i odczyt. Moderator PP i obsługa zwrotów z MFA i rejestrem dostępu. Wyprowadzać firmę z uprawnionego członkostwa. Obowiązkowy zakres firmy w Oracle, kluczach obcych, kolejce, plikach, cache, raportach i linkach czasowych. Test dwóch firm i użytkownika z odebraną rolą dla każdego zasobu oraz eksportu. Zero odczytów i zapisów poza uprawnieniami.
2. **Oferta i moderacja.** Wersjonowany cennik CPM według placementu, formatu, okresu i targetowania. Pokazać liczbę możliwych emisji, budżet netto, podatki i brutto, termin ważności oferty oraz zasady niedostarczenia. Zamrozić zaakceptowaną wersję w zamówieniu. Sprawdzić prawa, materiał, napisy, kategorię, dozwolony kontekst i URL docelowy. Moderator zatwierdza lub podaje przyczynę odmowy. Zmiana spotu, linku lub zakresu emisji wymaga ponownego odbioru. Zmiana ceny wymaga nowej akceptacji. Własny adserwer przed każdą nową decyzją sprawdza zatwierdzenie, status firmy i pokrycie budżetu.
3. **Operator.** Adapter płatności i osobny moduł księgowy. Kandydat do weryfikacji to [Stripe Checkout](https://docs.stripe.com/payments/checkout/fulfill-orders) z formularzem hostowanym. Potwierdzić dostępność dla PP, metody PLN, wymagania uwierzytelnienia, zakres PCI, stawki, raporty i terminy wypłat. Nie przechowywać numerów kart ani kodów zabezpieczających. Osobne konta lub tryby, sekrety, adresy webhooków i księgi dla sandbox i produkcji. Kwotę zawsze wylicza serwer. Użyć [klucza idempotencji](https://docs.stripe.com/api/idempotent_requests) dla ponowień tej samej operacji i trwałego ID zamówienia także po wygaśnięciu klucza operatora.
4. **Potwierdzenie.** Powrót przeglądarki pokazuje stan oczekiwania. [Webhook](https://docs.stripe.com/webhooks) weryfikuje podpis na surowym żądaniu, czas, tryb i konto. Zapisać trwale przed potwierdzeniem odbioru. Porównać status u operatora, walutę, kwotę i zamówienie. Stan oczekujący, odmowa lub brak zgodności blokują płatną emisję. W Oracle jedna transakcja obejmuje zapis zdarzenia, zbilansowane wpisy księgi i zmianę dostępnego limitu. Unikalność zdarzenia oraz osobno operacji według operatora, konta, rodzaju i ID transakcji. Przy dwóch udanych płatnościach jednego zamówienia drugą rozliczyć jako nadpłatę do zwrotu. Nigdy nie zwiększać automatycznie limitu. Brak webhooka wykrywa okresowe pobranie stanu. Po awarii regionu uzgodnić zapisy przed wznowieniem obciążeń.
5. **Rozrachunek.** Powiązać firmę, zamówienie, płatność, rezerwację, emisję, rozliczenie, dokument i wypłatę. Wartość netto zamówienia dzieli się na dostępne środki, rezerwacje, wykorzystanie netto i wycofaną część netto. Prowizję operatora, podatek, należne zwroty i spory ewidencjonować oddzielnie. Przy zamknięciu zwolnić rezerwacje, wyliczyć faktyczne świadczenie i zwrot niewykorzystanej kwoty wraz z odpowiednią korektą podatku. Nie utożsamiać wpłaty z przychodem za emisje.
6. **Faktury.** Księgowość zatwierdza moment powstania obowiązku, VAT, obsługę zaliczek, faktur końcowych i korekt oraz zastosowanie [KSeF](https://ksef.podatki.gov.pl/). Adapter wystawiania dokumentów obsługuje trwały numer, ponowienie bez duplikatu, odrzucenie, status, numer KSeF i UPO tam, gdzie wymagane, oraz tryb awaryjny. Udostępniać dokumenty wyłącznie właściwej firmie. Potwierdzenie operatora nie zastępuje faktury.
7. **[Zwroty](https://docs.stripe.com/refunds) i [spory](https://docs.stripe.com/disputes).** Zablokować sporną lub zwracaną część salda, wstrzymać kampanię przy utracie pokrycia. Zwrot pełny lub częściowy kierować na pierwotną metodę po kontroli drugiej osoby. Suma zwrotów nie przekracza wpłaty. Stan oczekujący pozostaje zablokowany do potwierdzenia. Awaria zwrotu trafia do finansów. Przy sporze pilnować terminu odpowiedzi, zebrać zamówienie, akceptacje i dowody emisji, wykluczyć równoległy zwrot tej samej kwoty, zaksięgować wynik oraz opłatę wpisem korygującym.
8. **Uzgodnienie.** Codziennie porównać księgę Oracle z transakcjami operatora i [raportem wypłat](https://docs.stripe.com/reports/payout-reconciliation), a każdą wypłatę z wyciągiem bankowym. Saldo początkowe plus wpłaty i korekty minus zwroty, opłaty, obciążenia sporów i wypłaty ma dać saldo końcowe z rozbiciem na dostępne i oczekujące. Rozróżnić daty rozrachunku i operacji. Niewyjaśniona różnica choćby 0,01 zł blokuje zamknięcie. Alarm dla finansów, właściciel sprawy i termin wyjaśnienia do następnego dnia roboczego. Przy rollbacku wyłączyć nowe zamówienia, nadal trwale odbierać powiadomienia i wznawiać według zapisanych ID.

## 5. Platforma medialna i broadcasting

**Przepływ** — adapter lub redaktor → kwarantanna → biblioteka wersji i praw → kolejka ABR → kontrola jakości → zatwierdzona publikacja → katalog PP Stream albo ramówka → autoryzacja sesji → CDN i player → PP Ads → księga i raport. Płaszczyzna sterowania może mieć przerwę podczas emisji. Playout korzysta z zatwierdzonej lokalnej kopii harmonogramu i materiałów, bez synchronicznego wywoływania panelu.

### Biblioteka i dostawcy

- Model tytuł, odcinek, wersja redakcyjna, plik źródłowy, ścieżka językowa, napisy, grafika, pochodzenie, suma kontrolna, uprawnienie i paczka publikacyjna. Redakcja przechodzi od szkicu przez kontrolę techniczną i prawną do publikacji atomową zmianą wskaźnika. Wycofanie unieważnia listę, tokeny i cache. Powrót do poprzedniej wersji zawsze ponownie sprawdza prawa.
- Import i eksport REST oraz plikowy z manifestem, walidacją schematu, rozmiaru, sum, języka, czasu i relacji. Adapter mapuje identyfikatory z przestrzenią dostawcy. Dokumentować pola tracone w obie strony. Prawa przy konflikcie zawężać, resztę skierować do redaktora.
- Webhook podpisany z czasem i ochroną przed powtórzeniem. Potwierdzenie dopiero po trwałym zapisie. Transakcyjny outbox i inbox z unikalnością źródło + ID, wersja zasobu chroni przed starszym zapisem. Retry dla timeout, 429 i 5xx z losowym opóźnieniem i Retry-After, po 8 próbach DLQ. Błąd schematu od razu do kwarantanny. Replay po poprawce z oryginalnym ID, autorem i historią. Co godzinę porównać zmiany według kursora, co noc pełne sumy, usunięcia i braki.
- Najpierw symulator z utratą odpowiedzi, powtórzeniem, zmianą kolejności i częściową paczką. Następnie dla każdego rzeczywistego dostawcy uzyskać specyfikację, sandbox, limity, konto testowe i protokół odbioru na materiałach PP. Brak dostępu blokuje odbiór integracji. Nie zakłada się żadnych funkcji ani zgodności z MMS lub MediaHub CANAL+.

### PP Stream

Katalog z wyszukiwaniem, seriami, stroną tytułu, historią i kontynuacją. Zapisywać pozycję filmu bez czasu reklam co 15 s i przy pauzie, rozróżniać urządzenia i kolejność aktualizacji. Zapewnić usunięcie historii. Przed wystawieniem krótkiego tokenu i przy odnowieniu sprawdzać terytorium, okno UTC, urządzenie, tryb VOD/live/catch-up, AVOD i limit sesji. Token nie wykracza poza koniec praw. Origin prywatny, podpisany dostęp do CDN i kontrola segmentów także po trafieniu w cache.

Wariant startowy ABR 360p/540p/720p/1080p bez skalowania w górę, wyrównane fragmenty CMAF, HLS i MPEG-DASH z kontrolą MPD według [DASH-IF IOP](https://dashif.org/guidelines/iop-v5/). Audio oryginalne, alternatywne i audiodeskrypcja, napisy dostępnościowe i wybór języka, WebVTT/IMSC według profilu urządzenia. Testować również granice reklam. Obowiązkowo transkodować przez FFmpeg. Zmierzyć koszt minuty, czas i wady na 20 plikach. Dla DASH przewidzieć CSAI, SSAI wymagane dla HLS.

Decyzja DRM przed zamrożeniem formatów. Dla własnych treści o niskim ryzyku możliwe podpisane URL po akceptacji ryzyka kopiowania. Gdy licencja wymaga DRM, dobrać FairPlay, Widevine i PlayReady do macierzy urządzeń, sprawdzić [SPEKE](https://docs.aws.amazon.com/speke/latest/documentation/what-is-speke.html), dostawcę licencji, rotację kluczy, przejścia reklamowe, odwołanie i awarię serwera licencji. Nigdy nie przełączać na wersję jawną z pominięciem praw.

### Kanał 24/7

1. Planista generuje EPG na 7 dni i zamrożony plan wykonawczy na 24 h. UTC, lokalna prezentacja, stabilne ID audycji, kontrola luk, kolizji, praw i długości. Nadpisanie przez realizatora z audytem. Porównać plan z dziennikiem faktycznej emisji i aktualizować EPG po przedłużeniu live.
2. Preferowany ciągły playout VOD i wejść live do enkodera, dwa niezależne źródła i łącza A/B, dwa tory kodowania w każdym regionie, synchronizacja UTC, kontrola PTS i czasu programu. Osobno sprawdzić [awarię wejścia](https://docs.aws.amazon.com/medialive/latest/ug/automatic-input-failover.html) i [redundancję torów](https://docs.aws.amazon.com/medialive/latest/ug/pipeline-redundancy.html). Alternatywą jest [Channel Assembly](https://docs.aws.amazon.com/mediatailor/latest/ug/channel-assembly.html), które składa manifesty. Przed wyborem wykazać spójne archiwum całego kanału, zgodność formatów i obsługę wejść.
3. SCTE-35 splice_insert i time_signal z deskryptorami sprawdzić na próbkach od enkodera po manifest. Odwzorować OUT/IN, czas i identyfikator na uzgodniony profil HLS. Brak prawidłowej pary obsłużyć ograniczeniem długości i powrotem do programu. Duplikat sygnału z toru B nie tworzy drugiej przerwy. Zegar emisji jest nadrzędny. Nigdy nie wydłużać programu reklamą.
4. Dla SSAI live porównać własną usługę z [MediaTailor](https://docs.aws.amazon.com/mediatailor/latest/ug/vast.html). Obsługa do VAST 4.3 nie obejmuje każdej funkcji. Zweryfikować [zachowanie wstawiania](https://docs.aws.amazon.com/mediatailor/latest/ug/ad-behavior.html), wcześniejsze przygotowanie spotów i mapę pomiarową. Zbyt długi spot odrzucić, lukę wypełnić własną planszą z audio. Po utracie obu źródeł przejść na zapętlony materiał dopuszczony we wszystkich obsługiwanych terytoriach.
5. [MediaPackage v2](https://docs.aws.amazon.com/mediapackage/latest/userguide/time-shifted.html) opisuje okno startover do 24 h. Cel timeshift 2 h. Catch-up 7 dni wymaga osobnego archiwum czystego programu, indeksu UTC i ponownej publikacji z prawami, napisami i nową decyzją reklamową. Wyciąć niedozwolone zakresy, nie archiwizować spersonalizowanych reklam. Usuwać po wygaśnięciu. Sprawdzić dostępność usług, limity i obsługę obu regionów przed decyzją architektoniczną.

## 6. Backlog, zależności i bramki wydania

Szacunki w osobodniach całego zespołu, tygodnie od zgody na realizację. Zakresy nakładają się. Każdy wiersz wymaga dowodu z numerem wersji, środowiskiem, zestawem danych, oczekiwanym i rzeczywistym wynikiem oraz podpisem właściciela. Wszystkie progi są propozycją przed pomiarem.

| ID i właściciel | Po czym / tygodnie / osobodni | Odbiór i wymagany dowód |
|---|---|---|
| D demo, inżynier aplikacji | start / 1–2 / 5–8 | Trzy pokazy z sekcji 2, nagranie i zgodna księga |
| F fundament, architekt i SRE | D0 / 1–6 / 35–55 | Decyzje DB, DRM, regionów i kosztu, modele zagrożeń, dwa odtwarzalne środowiska testowe, próba cofnięcia migracji i odmowy IAM |
| A1 decyzja i panel, backend | D i kontrakt F / 4–12 / 55–85 | 100 równoległych prób na ostatnią emisję daje jeden przydział. Milion losowych operacji bez naruszenia salda i cap. Przy równym nadmiarze ruchu odchylenie godzinowe do 5% planu lub jednej emisji. Raport testów i audyt ról |
| M biblioteka, media | F / 7–16 / 55–85 | 100 paczek, w tym 20 wadliwych. Wszystkie wadliwe odizolowane, poprawne odtwarzalne po zmianie wersji, zero publikacji bez praw. Rejestr sum i zatwierdzeń |
| I adaptery, integrator | schemat M / 10–24 / 45–80 | Dwa planowane adaptery, po 10 tys. komunikatów z błędami. Po replay zero nieuzgodnionych zmian i duplikatów. Test kontraktu i protokół każdego realnego dostawcy, także eksportu |
| S1 VOD, media i frontend | F, pierwsze paczki M / 12–23 / 75–115 | Katalog, ABR HLS/DASH, historia, autoryzacja i ochrona. Wznowienie ±15 s, synchronizacja audio ±100 ms, napisów ±250 ms na materiale wzorcowym, zero dostępu po terminie. Raport walidatorów, urządzeń i DRM lub decyzja o jego braku |
| A2 PP Ads, zespół reklam | A1, M, testowy player / 15–26 / 80–125 | Po 100 odtworzeń na każdą z 6 kombinacji HLS tryb × pozycja. Zgodność XML, ślad awarii i zerowa różnica do grosza po uzgodnieniu. Niezależny klient API i panel z eksportem |
| S2 AVOD, QA i produkt | S1, A2 / 27–30 / 25–45 | PP Stream jako pierwszy klient. Wszystkie krytyczne ścieżki na wspieranych urządzeniach, brak podwójnej emisji po wznowieniu, audyt dostępności i raport jakości |
| B1 playout, realizator | F, M / 17–29 / 85–130 | 72 h bez ręcznej naprawy, 100 zmian VOD/live, odchylenie startu zdarzeń planowych do 2 s, zgodny EPG i dziennik. A/B i plansza zastępcza na nagraniu |
| B2 live SSAI i archiwum, wideo | B1, A2, S1 / 30–39 / 80–130 | 1000 przerw, również brak IN i powtórki OUT. Zero podwójnych obciążeń, powrót w granicy jednego segmentu, poprawne przewijanie i 7 dni archiwum z testem zakazu odtworzenia |
| R odporność, SRE i QA | od F, finał po I, S2 i B2 / 6–45 / 95–155 | Wszystkie próby z sekcji 7–8, raport bezpieczeństwa po poprawkach, odtworzenie i utrata regionu pod obciążeniem |
| C1 firmy, ceny i moderacja, produkt i backend | D0, F, A1 / 8–20 / 40–65 | Odebrana izolacja dwóch firm, testy ról, ofert i odmowy emisji bez zatwierdzenia. Zapis decyzji moderatora |
| C2 płatności i księga, inżynier płatności | C1, dostęp do sandbox / 21–32 / 45–75 | 100 powtórzeń i zmiana kolejności webhooków, timeout i restart dają jeden wpływ. Brak emisji przy odmowie, obcej walucie i błędnym podpisie |
| C3 faktury, spory i rozrachunki, finanse i QA | C2, A2 / 33–42 / 45–70 | U6 w sandbox, faktura i korekta, uzgodnienie bez różnic, zwroty i oba wyniki sporu. Potwierdzenie księgowości |
| P pilot, właściciel wydania | R i C3 / 46–50 / 40–65 | Wdrożenie i 30 kolejnych dni emisji z użytkownikami PP oraz oddzielnie oznaczonymi sondami, dwa zamknięcia próbne, dyżury i zgoda na ograniczoną sprzedaż |
| C4 odbiór sprzedaży, zarząd i finanse | P, U6 i odrębna autoryzacja / 51–56 / 20–35 | U7, rzeczywiste zamówienie, odebrana usługa, dokument i wypłata na rachunek. Końcowy protokół go/no-go |

**Ścieżka krytyczna** — F → M → B1 → B2 → R → P → C4. Równolegle F → C1 → C2 → C3 → P. Od D0 prowadzić kwalifikację operatora i systemu księgowego. Brak aktywacji produkcyjnej lub rozrachunku przesuwa C4. A2 musi być gotowe przed B2. Zamówić dostęp testowy do dostawców i urządzeń już w F. Opóźnienia integracji mogą przesunąć całość nawet przy gotowym kanale. Po D, F i B1 przeliczyć plan według faktycznej przepustowości zespołu.

### Obowiązkowy odbiór produktu przez użytkowników

Wszystkie poniższe próby wchodzą w zakres wskazanych pozycji backlogu. Wykonuje się je na wdrożonej wersji kandydującej, z dostępem przez przeglądarkę i rzeczywistymi usługami. Zabronione są atrapy, ręczne wpisywanie statystyk, bezpośrednie przygotowanie kampanii w bazie oraz podmienianie odpowiedzi API. Symulatory wyłącznie w oznaczonych testach lub do prac nad niedostępną usługą zewnętrzną. Wynik z symulatorem nie zamyka odbioru rzeczywistej integracji.

| Bramka | Zadanie użytkownika | Dowód i próg zaliczenia |
|---|---|---|
| U1 administrator • M, S1 | Z panelu utworzyć użytkownika, przypisać i odebrać rolę, wgrać źródło 1080p z prawami, ustawić okno i terytorium, zlecić FFmpeg, edytować katalog, opublikować i wycofać tytuł | Audyt zmian, odmowa po cofnięciu roli, suma źródła, ID zadania, wersja i log FFmpeg, odtwarzalne HLS oraz DASH z co najmniej trzema wariantami. Po wycofaniu brak dostępu z nowej sesji |
| U2 realizator • B1, B2 | Ułożyć ramówkę w panelu, uruchomić faktyczny playout, monitorować podgląd, stan źródeł i alarmy, przełączyć wejście | Przez 30 dni niezależny odbiornik dekoduje kanał 24/7. Porównać EPG z dziennikiem emisji i SLO. Udokumentować powrót do początku, cofnięcie o 90 min oraz odtworzenie audycji sprzed 6 dni i odmowę dla wygasłych praw |
| U3 reklamodawca • A1, A2 | Na koncie PP Solutions w przeglądarce utworzyć kampanię, przesłać spot, wskazać stronę docelową PP, budżet, CPM, daty, limit kontaktów, kategorię i placement. Uprawniona druga osoba zatwierdza | Zapis wersji i decyzji własnego adserwera. Dla par prób różniących się jednym warunkiem potwierdzić emisję w dozwolonym kontekście i odmowę poza targetem, okresem, limitem lub budżetem |
| U4 widz • S2, B2 | Wybrać film z katalogu, zmienić przepustowość, zamknąć i wznowić, przejść do kanału i archiwum | Ślad pobrań potwierdza zmianę wariantu ABR, wznowienie ±15 s i odtwarzanie kanału. W sześciu kombinacjach CSAI/SSAI HLS × pre/mid/post wybór spotu wynika z bieżącej decyzji. Osobno sprawdzić live SSAI na sygnale SCTE-35 |
| U5 finanse i QA • R, P | Przeprowadzić poniższą próbę od kampanii do raportu i po restarcie | Trzy pełne powtórzenia na każdy tryb, zero niewyjaśnionych różnic w zdarzeniach i kwotach. Podpisy użytkowników i QA |

**Scenariusz U5 w przeglądarce — każda próba z nową kampanią i unikalnym oznaczeniem przebiegu.**

1. Powtórzyć U3. Wybrać jeden kwalifikujący się spot, jedną przerwę i CPM 20 zł. Zarejestrować początkowe saldo. Widz uruchamia rzeczywiste odtwarzanie, klika oznaczone wezwanie do działania prowadzące do strony PP w nowej karcie, wraca do playera i ogląda spot do końca. Przy SSAI kliknięcie obsługuje aktywna tylko w czasie spotu warstwa playera.
2. Zebrać nagranie, oczyszczony ślad sieciowy, identyfikatory decyzji i emisji, czasy klatek, kliknięcia i ukończenia. Zestawić z odczytem tylko do wglądu z Oracle i eksportem panelu. Oczekiwane przyrosty to jedna płatna emisja, jeden start, każdy kwartyl raz, jedno kliknięcie, jedno ukończenie i jedno obciążenie 0,02 zł. Kliknięcie i koniec nie dodają kosztu.
3. Po trwałym zapisie przerwać dostarczenie odpowiedzi, doprowadzić do ponowienia tego samego zdarzenia. W izolowanym oknie odbiorowym zrestartować API, procesy kolejkowe i instancję testową Oracle. Po opróżnieniu kolejek ponownie odczytać księgę i zdarzenia, odbudować raport z trwałych danych. W ciągu 15 min wszystkie trzy źródła muszą się zgodzić. Zachować identyfikator restartu, porównanie przed i po oraz ślad odrzuconego duplikatu.
4. Przy dostępnym budżecie i niewyczerpanym limicie sprawdzić wybór aktywnej kampanii. Zatrzymać ją z panelu. Po potwierdzeniu zatrzymania wysłać 20 nowych żądań w identycznym kontekście z nowymi ID przerw. Zero wyborów zatrzymanej kampanii, bez nowych rezerwacji i kosztów. Osobno udokumentować już wydany manifest SSAI i czas jego ważności. Po wznowieniu potwierdzić ponowny wybór.
5. Powtórzyć odtwarzanie przy pustej puli oraz rzeczywistym odcięciu adserwera w środowisku testowym. Film i kanał zachowują ciągłość według SLO, w live dozwolona plansza. Zero fikcyjnych startów, kliknięć i obciążeń. Sprawdzić również powrót adserwera przy następnej przerwie.

**Wdrożenie pilotażowe P po osobnej zgodzie.** SRE przygotowuje odseparowane środowisko docelowe, DNS, certyfikaty, SSO, Oracle, CDN, FFmpeg, oba tory emisji, kopie i dyżur. Zapisać wersję artefaktów i wynik migracji. Po próbie przywrócenia oraz U1–U5 na środowisku odbiorowym otworzyć dostęp imiennym użytkownikom PP. Proponowane minimum to administrator, realizator, reklamodawca, osoba zatwierdzająca, finanse i pięciu widzów. W pierwszych 48 h wykonać kontrolowany przebieg na pilocie bez zakłócania kanału. Próby niszczące pozostawić na identycznej wersji w izolacji. Następnie prowadzić 30 dni obserwacji, co tydzień zbierać uwagi i potwierdzać poprawki. Każda rola samodzielnie kończy wszystkie zadania krytyczne bez pomocy programisty. Rejestrować wersję, datę, wynik, zgłoszenia i podpisy. Brak dowodu U1–U5 lub zastąpienie użytkowników samymi sondami oznacza NO-GO. Po odbiorze przekazać obsłudze instrukcje, dostęp dyżurowy i odpowiedzialność za alarmy. Rozszerzenie ruchu dopiero według sekcji 8–9.

### U6 i U7 • obowiązkowe bramki sprzedaży

**U6 — sandbox.** W przeglądarce zarejestrować dwie fikcyjne firmy. Pierwsza zaprasza pracownika, tworzy kampanię, przesyła spot PP, uzyskuje moderację, akceptuje cennik i opłaca zamówienie u operatora testowego. Druga nie może pobrać jej materiału, raportu ani faktury. Sprawdzić również cofnięcie dostępu. Wykonać U5, powiązać rzeczywiste zdarzenia odtwarzacza z zapisem zamówienia i saldem po restarcie Oracle. Przy zamówieniu 100 zł netto i 1000 płatnych emisji po CPM 20 zł oczekiwane wykorzystanie to 20 zł netto i 80 zł netto niewykorzystane. Zrealizować odpowiedni zwrot brutto i korektę. Osobno przejść odmowę, opóźniony sukces, utracony webhook, zdublowaną wpłatę, zwrot nieudany, reklamację i spór. Załączyć ślady przeglądarki, dziennik operatora testowego, księgę, dokumenty i raport różnic. Wszystkie przypadki muszą przejść, bez ręcznego poprawiania statystyk.

**U7 — kontrolowana sprzedaż przed pełnym wydaniem.** Dopiero po odrębnej zgodzie uprawnionej osoby PP na kontrahenta, zakres, rzeczywistą kwotę, limit wydatku i datę oraz po aktywacji operatora. [Zasady testów Stripe](https://docs.stripe.com/testing) zabraniają testowania rzeczywistymi metodami w trybie live. Produkcyjny odbiór polega na obserwacji autentycznej, dozwolonej sprzedaży zewnętrznej firmie, która faktycznie zamawia i otrzymuje usługę. Bez pozornej wpłaty, samopłatności, wymuszonego zwrotu lub sztucznych kliknięć. Jeśli nie ma uprawnionego kupującego, bramka pozostaje otwarta.

Od rejestracji firmy przez zakup, potwierdzenie, emisję na uprawnionym ruchu, raport i fakturę aż po wpływ wypłaty na rachunek PP zachować powiązane identyfikatory i zredagowany protokół. Wykluczyć sondy i ruch testowy z obciążeń. Finanse oraz przedstawiciel reklamodawcy potwierdzają wykonanie zamówienia. Warunek odbioru to dokładnie jedno uznanie płatności, brak podwójnych obciążeń, zgodność raportu z Oracle, dokumentem i wypłatą po prowizjach, zero niewyjaśnionych groszy. Sam status udanej płatności nie kończy odbioru. Do czasu U7 pozostawić sprzedaż ograniczoną do zatwierdzonego kontrahenta.

## 7. Jak mierzyć jakość i bezpieczeństwo

**Profil do weryfikacji** — 50 tys. sesji miesięcznie po 20 min przy średnio 3 Mb/s, 500 widzów jednocześnie, 1 kanał i 200 h katalogu. Średnia nie opisuje przerwy reklamowej. Testować 500 decyzji w sekundę na wspólny sygnał, 1000 zdarzeń/s, 1000 widzów przez godzinę i skok do 1500 na 5 min. Oddzielić ruch CDN od origin, zimny cache od ciepłego. Próba 72 h przy 500 widzach z kontrolą wzrostu pamięci, kolejek, kosztu i liczby połączeń. Testy transferowe dopiero po osobnej akceptacji limitu kosztowego.

| SLO miesięczne, mierzone również w pilocie | Sposób odbioru |
|---|---|
| API decyzji 99,9%, p95 ≤150 ms i p99 ≤300 ms od wejścia do odpowiedzi w regionie | Prawidłowy brak wypełnienia jest sukcesem, timeout błędem. Osobno udział fallbacków i przyczyn. Odcięcie po 400 ms |
| Start VOD ≥99,5%, p95 do 3 s, live do 6 s | Od intencji odtworzenia do klatki na łączu referencyjnym 20 Mb/s i RTT 50 ms. Buforowanie ≤1% czasu odtwarzania, opóźnienie live p95 ≤30 s |
| Kanał 99,95% poprawnych sekund programu | Dwie zewnętrzne sondy dekodujące obraz i audio. Ich odbiór w #142 jest obowiązkowy przed #68. Lokalna kontrola alarmów #61 na dwóch procesach nie potwierdza SLO kanału. Nieplanowana plansza liczy się jako degradacja i strata SLO. Budżet 21,6 min na 30 dni |
| Panel i katalog 99,9%, raport p95 do 15 min od zdarzenia | Sondy logowania, katalogu, eksportu i wieku kolejki. Zero podwójnych obciążeń i wycieków praw to warunki bez tolerancji |

Macierz przed startem zamknąć numerami wersji. Minimum fizyczny iPhone/Safari, Android/Chrome, macOS/Safari, Windows/Edge i Chrome, Firefox oraz jeden telewizor z docelowej rodziny OTT. Dwie wspierane wersje systemów mobilnych. Każdy deklarowany profil sprawdzić w dostępnym dla niego HLS lub DASH, łącznie oba formaty. Testować wolną sieć, utratę pakietów, rotację, pełny ekran, pilota, klawiaturę, czytnik ekranu, zmianę audio, napisy, wygaśnięcie tokenu i przełączenie jakości w reklamie. Cel [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) dla panelu i playera, także widoczny fokus, kontrola audio, oznaczenie reklamy, napisy live i audiodeskrypcja. Odbiór ręczny i automatyczny.

**Prywatność** — przed realnym ruchem ustalić role administratora i podmiotów przetwarzających, podstawy celów, obowiązki informacyjne, umowy, transfery i potrzebę DPIA. Osobno sprawdzić dostęp do urządzenia według art. 399 [PKE](https://eli.gov.pl/eli/DU/2024/1221/ogl) oraz przetwarzanie według [RODO](https://eur-lex.europa.eu/eli/reg/2016/679/oj/pol). Zweryfikować obowiązki nadawcy, VOD, ochronę małoletnich, oznaczenia i dozwolone przerwy z prawnikiem przed pilotem publicznym. Domyślnie kontekstowo, bez fingerprintingu i wspólnego ID historii i reklamy. Odmowa i cofnięcie zgody mają testy. Propozycja retencji surowych zdarzeń 30 dni, śladów 14 dni, licznika do końca okna, historii 90 dni. Księgę bez identyfikatora widza przechowywać według zatwierdzonego obowiązku. Przećwiczyć usunięcie, eksport i ponowne zastosowanie usunięć po restore.

**Bezpieczeństwo** — role widz, reklamodawca, redaktor, zatwierdzający, ad ops, finanse, realizator, odczyt i administrator. Testy odmowy między rolami i wydawcami, walidacja issuer/audience, ochrona CSRF i XSS, limity żądań, szyfrowanie, zarządzanie sekretami, rotacja i niezmienny audyt. Izolować parsery i transkodery, ograniczyć CPU, pamięć i rozmiar, blokować SSRF oraz dostęp do metadanych chmury. Kontrola zależności, SBOM, podpis obrazu i niezależny test bezpieczeństwa przed startem. Bez tokenów, pełnych IP i podpisanych URL w logach.

## 8. Utrzymanie, awarie i powrót

| Usługa | Cel RTO / RPO po utracie regionu | Procedura i dowód |
|---|---|---|
| Kanał | 90 s / do 2 segmentów utraty archiwum | Dwa działające regiony z niezależnym ingestem i wspólnym czasem. Przełączyć origin i odnowić sesję, porównać nagrania obu torów i luki archiwum |
| Katalog, autoryzacja, VOD | 15 min / 5 min | Replika danych i obiektów, test odczytu z regionu B. Publikacja po potwierdzeniu kopii. Przy niepewnych prawach odmowa |
| Ads i księga | film bez reklam od timeoutu, płatne decyzje do 60 min / 0 utraconych potwierdzonych obciążeń | Jeden aktywny zapis, odcięcie starego lidera. Trwały dziennik w drugim regionie przed potwierdzeniem finansowym. Odtworzyć także rezerwacje i klucze deduplikacji. Bez dowodu kompletności blokada płatnych emisji |
| Panel, historia, integracje | 4 h / 15 min | Odtworzyć bazę, kursory i kolejki, wznowić import, porównać sumy z dostawcami |

RPO 0 to warunek projektu wymagający prototypu. Sam asynchroniczny backup go nie zapewnia. Przetestować opóźnienie potwierdzeń, awarię pomiędzy zapisami i utratę łączności. Wstrzymać nowe płatne decyzje przy utracie zabezpieczenia dziennika. Dopuszczać niepewne rezerwacje do ponownego użycia dopiero po uzgodnieniu.

**Próba E2E** — zaimportować podpisany materiał PP, opublikować wersję, zaplanować kanał i VOD, uruchomić AVOD, live, timeshift i catch-up, zamknąć raport. Powtórzyć przy odłączeniu adserwera, źródła A, obu źródeł, toru kodowania, regionu i podczas powrotu. Dodatkowo uszkodzony segment, brak dźwięku, zamrożony obraz, spóźniony marker, wyczerpanie puli DB i zatrzymana kolejka. Cel przełączenia źródła ≤10 s, plansza ≤15 s. W każdym przebiegu porównać ID od ingestu do raportu, nagranie ekranu, wykresy, oś UTC, sumy księgi i prawa. Zero zdublowanych opłat i niedozwolonych odtworzeń. Trzy udane próby każdej awarii krytycznej.

**Kopie** — [RDS PITR](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html) do nowej instancji, proponowana retencja 14 dni, codzienna szyfrowana kopia poza kontem produkcyjnym na 30 dni, wersjonowanie źródeł i konfiguracji, osobna ochrona kluczy. Sprawdzić dostępność mechanizmu dla wybranego silnika i regionu. Co miesiąc izolowany restore oraz odtworzenie przykładowego tytułu z oryginału, kwartalnie pełna utrata regionu i powrót. Mierzyć od początku awarii do potwierdzonego działania oraz ostatni odzyskany zapis.

**Dyżur** — główny i zastępca przez całą dobę, eskalacja do wideo, SRE, bezpieczeństwa i finansów. Alarm natychmiast przy braku programu, wycieku praw lub rozbieżności księgi. Automatyczny failover poprzedza reakcję człowieka. Potwierdzenie P1 w 5 min, eskalacja po 5 min bez reakcji, komunikat co 30 min, analiza przyczyn w 2 dni robocze. Dashboardy obejmują SLO, czarny obraz, ciszę, dryf UTC, wiek manifestu, luki EPG, utratę markerów, start, buforowanie, jakość ABR, DLQ, blokady DB i koszt na godzinę oglądania. Codzienna kontrola raportu, cotygodniowy przegląd błędów, miesięczne aktualizacje i test rotacji. Po wyczerpaniu budżetu błędów wstrzymać wydania funkcji.

**Rollback** — etapowe przełączenie 1%, 10%, 50%, 100% sesji po minimum 30 min i pełnej przerwie na każdym poziomie. Migracje rozszerzające przed wydaniem, usuwanie starych pól po okresie cofania. Przy naruszeniu praw, salda albo dwóch kolejnych 5-minutowych oknach poza SLO wyłączyć reklamy lub publikację, przywrócić poprzedni obraz, mapę routingu i zatwierdzoną ramówkę. Pozostawić księgę i dziennik do korekty. Po naprawie uzgodnić dane, potwierdzić stabilność przez godzinę i uzyskać zgodę dyżurnego przed powrotem.

## 9. Zespół, koszty i decyzja

**Plan bazowy 56 tygodni, realistyczny przedział 52–78 tygodni** przy równoległej pracy i dostępie do dostawców. Łącznie 825–1323 osobodni przed rezerwą. Minimum organizacyjne to lider/backend, inżynier reklam i integracji, specjalista wideo/playout, frontend/player, SRE i QA automatyzacji z częściowym udziałem produktu, redakcji, prawnika, finansów i audytora. Uwzględnić inżyniera płatności, moderatora oraz obsługę rozrachunków i reklamacji. Średnio 4–7 pełnych etatów projektowych, nie wszystkie role stale. Przy dwóch osobach planować co najmniej 24–39 miesięcy i osobno zapewnić dyżury. Samodzielna obsługa 24/7 przez jedną osobę jest kryterium odmowy startu.

**Budżet modelowy netto w PLN, bez zaciągania zobowiązań.** Założona stawka mieszana 1400–2300 zł za osobodzień. Demo 7–18,4 tys. zł wliczone w całość. Realizacja 1,155–3,0429 mln zł, z rezerwą 20% około 1,39–3,65 mln zł. Dodać 80–300 tys. zł na obsługę księgową i prawną, certyfikację integracji,  środowiska przedprodukcyjne, urządzenia, zewnętrzne odbiory i testy. Razem orientacyjnie **1,47–3,95 mln zł**. Nie obejmuje zakupów praw, specjalnych opłat dostawców, produkcji treści ani dodatkowych aplikacji natywnych.

| Utrzymanie miesięczne | Hipoteza PLN netto | Co wycenić |
|---|---:|---|
| API, baza, sieć, kopie, monitoring | 3–14 tys. | Dwa regiony, wariant silnika, logi i dziennik |
| Wideo, playout, enkodery, pakowanie i archiwum | 6–35 tys. | 730 h na kanał razy regiony i tory, liczba profili i transkodowanie |
| CDN | 1,8–7,2 tys. | 50 tys. × 1200 s × 3 Mb/s ÷ 8 = 22,5 TB. Z 15% narzutu około 25,9 TB po założonych 0,07–0,28 zł/GB |
| Utrzymanie ludzi i gotowość dyżurowa | 35–100 tys. | Wspólna rotacja minimum 6 przeszkolonych osób lub zakontraktowane centrum operacyjne, bez stałej obsady studia |
| Moderacja, obsługa finansowa i system fakturowy | 4–18 tys. | Dodatkowy koszt stały, bez prowizji od obrotu |
| Razem | **49,8–174,2 tys.** | Dodatkowo indywidualne licencje DRM, integracje i prawa według ofert |

Osobno doliczyć zmienne opłaty operatora. Model obliczeniowy przy hipotetycznej stawce 2% + 1 zł i 100 zamówieniach po 500 zł brutto daje 1100 zł miesięcznie przed kosztami sporów i zwrotów. Podstawić zatwierdzone warunki z [cennika operatora](https://stripe.com/pl/pricing) i umowy.

To widełki planistyczne, nie oferta AWS. Każde dodatkowe 1000 godzin oglądania przy 3 Mb/s to 1,35 TB przed narzutem. Przy 500 stałych widzach przez 730 h transfer wyniósłby około 493 TB przed narzutem. Nie mylić szczytu ze średnią. Przed F przygotować kosztorys dla ruchu ×0,5, ×1 i ×3 oraz awarii regionu według [Fargate](https://aws.amazon.com/fargate/pricing/), [RDS](https://aws.amazon.com/rds/oracle/pricing/), [MediaLive](https://aws.amazon.com/medialive/pricing/), [MediaPackage](https://aws.amazon.com/mediapackage/pricing/) i [CloudFront](https://aws.amazon.com/cloudfront/pricing/). Uwzględnić walutę, żądania, transfer między regionami, SSAI i support. Alarmy przy 70%, 90% i 100% zaakceptowanego budżetu. Dla małego wydawcy przed startem kanału porównać koszt z marżą na tysiącu rzeczywiście płatnych emisji i zapewnionym finansowaniem.

**Decyzja końcowa.** Po osobnym odbiorze A, M, I, S i B zakończyć R i przeprowadzić P wraz z protokołami U1–U5. Wymagać C1–C4 i podpisanych U6–U7, również gdy kampanie własne działają poprawnie. Pakiet wydania zawiera rejestr wersji i zależności, zgodę na prawa i prywatność, podpisy dostawców, macierz urządzeń, wyniki obciążenia i 30 dni emisji, dziennik awarii i powrotu, pomiar RTO/RPO, zgodną księgę, test rollbacku, harmonogram dyżurów, procedury oraz zatwierdzone koszty. Właściciel PP Solutions podejmuje decyzję po podpisach produktu, techniki, realizacji, bezpieczeństwa i finansów.

**NO-GO** przy brakującym dowodzie krytycznym, otwartym błędzie krytycznym lub wysokim, niepotwierdzonych prawach, niedostępnym realnym adapterze, niezbilansowanej księdze, nieudanej próbie awarii, niespełnionym SLO lub braku obsady. Każda poprawka wymaga ponowienia dotkniętych prób, a zmiana krytycznej ścieżki emisji ponownego pilota. GO wymaga kompletnego protokołu i osobnej zgody na uruchomienie. Obecny stan to plan przed realizacją.


## 10. Indeks prac do pełnej produkcji

Każdy identyfikator prowadzi do zadania z zakresem, kryteriami i dowodem. Kolumna „Wymaga” wskazuje bezpośrednie blokady. Niezależne prace można prowadzić równolegle. Okna tygodniowe w sekcji 6 obejmują przygotowanie przed odblokowaniem prac zależnych. Zamknięcie etapu wymaga spełnienia całej bramki, również przy kilku równoległych zadaniach. Zadania nie stanowią autoryzacji działań produkcyjnych.

### [D demo, inżynier aplikacji](https://github.com/przemekp95/pp-ads/milestone/1)

| ID | Zadanie | Wymaga |
|---|---|---|
| [D.1](https://github.com/przemekp95/pp-ads/issues/1) | Uruchom szkielet monorepo i lokalną bazę Oracle | — |
| [D.2](https://github.com/przemekp95/pp-ads/issues/2) | Przygotuj zasoby PP i formularz pierwszej kampanii | [D.1](https://github.com/przemekp95/pp-ads/issues/1) |
| [D.3](https://github.com/przemekp95/pp-ads/issues/3) | Połącz decyzję z odtwarzaczem CSAI | [D.2](https://github.com/przemekp95/pp-ads/issues/2) |
| [D.4](https://github.com/przemekp95/pp-ads/issues/4) | Zamknij rzeczywistą emisję w raporcie demonstracyjnym | [D.3](https://github.com/przemekp95/pp-ads/issues/3) |

### [F fundament, architekt i SRE](https://github.com/przemekp95/pp-ads/milestone/2)

| ID | Zadanie | Wymaga |
|---|---|---|
| [F.1](https://github.com/przemekp95/pp-ads/issues/5) | Zatwierdź D0 Development | — |
| [F.2](https://github.com/przemekp95/pp-ads/issues/6) | Rozdziel moduły monolitu i wprowadź kontrole CI | [D.1](https://github.com/przemekp95/pp-ads/issues/1) |
| [F.3](https://github.com/przemekp95/pp-ads/issues/7) | Sprawdź trwałość i odtworzenie Oracle Free lokalnie | [F.1](https://github.com/przemekp95/pp-ads/issues/5), [D.1](https://github.com/przemekp95/pp-ads/issues/1) |
| [F.4](https://github.com/przemekp95/pp-ads/issues/8) | Sprawdź lokalne SSO i granice dostępu | [F.1](https://github.com/przemekp95/pp-ads/issues/5), [F.2](https://github.com/przemekp95/pp-ads/issues/6) |
| [F.5](https://github.com/przemekp95/pp-ads/issues/9) | Odtwórz lokalne profile Docker i Kubernetes bez AWS | [F.3](https://github.com/przemekp95/pp-ads/issues/7), [F.4](https://github.com/przemekp95/pp-ads/issues/8) |
| [F.3.P](https://github.com/przemekp95/pp-ads/issues/81) | Docelowa edycja i trwałość Oracle | #7, #5, #1 |
| [F.4.P](https://github.com/przemekp95/pp-ads/issues/82) | Ochrona, IAM i decyzje prawne | #8, #5, #6, #88 |
| [F.5.P](https://github.com/przemekp95/pp-ads/issues/83) | CDK, dwa środowiska i koszty po zgodzie | #9, #7, #8, #84, #85, #90, #92 |
| [D0.P](https://github.com/przemekp95/pp-ads/issues/80) | Odbiór formalny przed pilotem i sprzedażą | #5, #81, #82, #83 |

### [A1 decyzja i panel, backend](https://github.com/przemekp95/pp-ads/milestone/3)

| ID | Zadanie | Wymaga |
|---|---|---|
| [A1.1](https://github.com/przemekp95/pp-ads/issues/10) | Udostępnij panel kampanii własnych i wersjonowane API | [D.4](https://github.com/przemekp95/pp-ads/issues/4), [F.2](https://github.com/przemekp95/pp-ads/issues/6) |
| [A1.2](https://github.com/przemekp95/pp-ads/issues/11) | Zweryfikuj kontekst i wybierz reklamę dla przerwy | [A1.1](https://github.com/przemekp95/pp-ads/issues/10) |
| [A1.3](https://github.com/przemekp95/pp-ads/issues/12) | Zarezerwuj budżet i kontakt w jednej transakcji Oracle | [A1.2](https://github.com/przemekp95/pp-ads/issues/11), [F.3](https://github.com/przemekp95/pp-ads/issues/7) |
| [A1.4](https://github.com/przemekp95/pp-ads/issues/13) | Rozłóż wydatki na aktywny czas kampanii | [A1.3](https://github.com/przemekp95/pp-ads/issues/12) |
| [A1.5](https://github.com/przemekp95/pp-ads/issues/14) | Odbierz U3 na koncie PP Solutions | [A1.4](https://github.com/przemekp95/pp-ads/issues/13), [F.5](https://github.com/przemekp95/pp-ads/issues/9) |

### [M biblioteka, media](https://github.com/przemekp95/pp-ads/milestone/4)

| ID | Zadanie | Wymaga |
|---|---|---|
| [M.1](https://github.com/przemekp95/pp-ads/issues/15) | Utwórz wersjonowaną bibliotekę mediów | [F.5](https://github.com/przemekp95/pp-ads/issues/9) |
| [M.2](https://github.com/przemekp95/pp-ads/issues/16) | Dodaj bezpieczny ingest z panelu | [M.1](https://github.com/przemekp95/pp-ads/issues/15) |
| [M.3](https://github.com/przemekp95/pp-ads/issues/17) | Wprowadź kontrolę redakcyjną i licencyjną | [M.2](https://github.com/przemekp95/pp-ads/issues/16) |
| [M.4](https://github.com/przemekp95/pp-ads/issues/18) | Publikuj i wycofuj całe wersje | [M.3](https://github.com/przemekp95/pp-ads/issues/17) |

### [I adaptery, integrator](https://github.com/przemekp95/pp-ads/milestone/5)

| ID | Zadanie | Wymaga |
|---|---|---|
| [I.1](https://github.com/przemekp95/pp-ads/issues/19) | Zdefiniuj dwa kontrakty wymiany mediów | [M.1](https://github.com/przemekp95/pp-ads/issues/15) |
| [I.2](https://github.com/przemekp95/pp-ads/issues/20) | Zabezpiecz webhooki i zapis zdarzeń | [I.1](https://github.com/przemekp95/pp-ads/issues/19) |
| [I.3](https://github.com/przemekp95/pp-ads/issues/21) | Obsłuż ponowienia i uzgadnianie stanu | [I.2](https://github.com/przemekp95/pp-ads/issues/20) |
| [I.4](https://github.com/przemekp95/pp-ads/issues/22) | Odbierz oba adaptery z dostawcami | #21, #18, #85 |

### [S1 VOD, media i frontend](https://github.com/przemekp95/pp-ads/milestone/6)

| ID | Zadanie | Wymaga |
|---|---|---|
| [S1.1](https://github.com/przemekp95/pp-ads/issues/23) | Rozstrzygnij ochronę treści przed wyborem formatów | [M.2](https://github.com/przemekp95/pp-ads/issues/16), [F.4](https://github.com/przemekp95/pp-ads/issues/8) |
| [S1.2](https://github.com/przemekp95/pp-ads/issues/24) | Uruchom rzeczywiste transkodowanie ABR z panelu | [S1.1](https://github.com/przemekp95/pp-ads/issues/23) |
| [S1.3](https://github.com/przemekp95/pp-ads/issues/25) | Egzekwuj uprawnienia na CDN | [S1.1](https://github.com/przemekp95/pp-ads/issues/23) |
| [S1.4](https://github.com/przemekp95/pp-ads/issues/26) | Udostępnij katalog i wielojęzyczny odtwarzacz | [S1.2](https://github.com/przemekp95/pp-ads/issues/24), [S1.3](https://github.com/przemekp95/pp-ads/issues/25), [M.4](https://github.com/przemekp95/pp-ads/issues/18) |
| [S1.5](https://github.com/przemekp95/pp-ads/issues/27) | Dodaj historię i wznawianie między urządzeniami | [S1.4](https://github.com/przemekp95/pp-ads/issues/26) |

### [A2 PP Ads, zespół reklam](https://github.com/przemekp95/pp-ads/milestone/7)

| ID | Zadanie | Wymaga |
|---|---|---|
| [A2.1](https://github.com/przemekp95/pp-ads/issues/28) | Zaimplementuj ograniczony profil VAST i VMAP | [A1.5](https://github.com/przemekp95/pp-ads/issues/14), [M.3](https://github.com/przemekp95/pp-ads/issues/17) |
| [A2.2](https://github.com/przemekp95/pp-ads/issues/29) | Odtwórz trzy pozycje reklamowe przez CSAI | [A2.1](https://github.com/przemekp95/pp-ads/issues/28) |
| [A2.3](https://github.com/przemekp95/pp-ads/issues/30) | Złóż niezmienny manifest SSAI HLS dla VOD | [A2.1](https://github.com/przemekp95/pp-ads/issues/28), [M.4](https://github.com/przemekp95/pp-ads/issues/18), [S1.2](https://github.com/przemekp95/pp-ads/issues/24) |
| [A2.4](https://github.com/przemekp95/pp-ads/issues/31) | Powiąż zdarzenia playera z pojedynczym obciążeniem | [A2.2](https://github.com/przemekp95/pp-ads/issues/29), [A2.3](https://github.com/przemekp95/pp-ads/issues/30) |
| [A2.5](https://github.com/przemekp95/pp-ads/issues/32) | Zapewnij ciągłość filmu przy błędach i przewijaniu | [A2.4](https://github.com/przemekp95/pp-ads/issues/31) |
| [A2.6](https://github.com/przemekp95/pp-ads/issues/33) | Uzgodnij raport panelu z księgą i niezależnym klientem API | [A2.5](https://github.com/przemekp95/pp-ads/issues/32) |
| [A2.7](https://github.com/przemekp95/pp-ads/issues/34) | Przygotuj powtarzalny odbiór U5 dla R i P | [A2.6](https://github.com/przemekp95/pp-ads/issues/33) |

### [S2 AVOD, QA i produkt](https://github.com/przemekp95/pp-ads/milestone/8)

| ID | Zadanie | Wymaga |
|---|---|---|
| [S2.1](https://github.com/przemekp95/pp-ads/issues/35) | Podłącz PP Stream do bieżących decyzji PP Ads | #27, #34, #86 |
| [S2.2](https://github.com/przemekp95/pp-ads/issues/36) | Zachowaj ciągłość filmu przy błędach reklam | [S2.1](https://github.com/przemekp95/pp-ads/issues/35) |
| [S2.3](https://github.com/przemekp95/pp-ads/issues/37) | Odbierz AVOD na urządzeniach i sprawdź dostępność | [S2.2](https://github.com/przemekp95/pp-ads/issues/36) |

### [B1 playout, realizator](https://github.com/przemekp95/pp-ads/milestone/9)

| ID | Zadanie | Wymaga |
|---|---|---|
| [B1.1](https://github.com/przemekp95/pp-ads/issues/38) | Zbuduj ramówkę i EPG w panelu | [M.4](https://github.com/przemekp95/pp-ads/issues/18) |
| [B1.2](https://github.com/przemekp95/pp-ads/issues/39) | Uruchom ciągły playout VOD i live | [B1.1](https://github.com/przemekp95/pp-ads/issues/38), [S1.2](https://github.com/przemekp95/pp-ads/issues/24) |
| [B1.3](https://github.com/przemekp95/pp-ads/issues/40) | Dodaj podgląd, alarmy i automatyczne przełączanie | [B1.2](https://github.com/przemekp95/pp-ads/issues/39) |
| [B1.4](https://github.com/przemekp95/pp-ads/issues/41) | Zweryfikuj emisję ciągłą i dziennik wykonania | [B1.3](https://github.com/przemekp95/pp-ads/issues/40) |

### [B2 live SSAI i archiwum, wideo](https://github.com/przemekp95/pp-ads/milestone/10)

| ID | Zadanie | Wymaga |
|---|---|---|
| [B2.1](https://github.com/przemekp95/pp-ads/issues/42) | Przenieś SCTE-35 do manifestu HLS | [B1.4](https://github.com/przemekp95/pp-ads/issues/41), [A2.7](https://github.com/przemekp95/pp-ads/issues/34), [S1.5](https://github.com/przemekp95/pp-ads/issues/27) |
| [B2.2](https://github.com/przemekp95/pp-ads/issues/43) | Wstawiaj reklamy dynamicznie w kanale live | [B2.1](https://github.com/przemekp95/pp-ads/issues/42) |
| [B2.3](https://github.com/przemekp95/pp-ads/issues/44) | Udostępnij dwugodzinne przewijanie kanału | [B2.2](https://github.com/przemekp95/pp-ads/issues/43) |
| [B2.4](https://github.com/przemekp95/pp-ads/issues/45) | Publikuj siedmiodniowe archiwum catch-up | [B2.2](https://github.com/przemekp95/pp-ads/issues/43) |
| [B2.5](https://github.com/przemekp95/pp-ads/issues/46) | Odbierz kanał z archiwum podczas awarii regionu | [B2.3](https://github.com/przemekp95/pp-ads/issues/44), [B2.4](https://github.com/przemekp95/pp-ads/issues/45) |

### [C1 firmy, ceny i moderacja, produkt i backend](https://github.com/przemekp95/pp-ads/milestone/11)

| ID | Zadanie | Wymaga |
|---|---|---|
| [C1.1](https://github.com/przemekp95/pp-ads/issues/47) | Uruchom rejestrację firm i nadawanie ról | [A1.1](https://github.com/przemekp95/pp-ads/issues/10), [F.4](https://github.com/przemekp95/pp-ads/issues/8) |
| [C1.2](https://github.com/przemekp95/pp-ads/issues/48) | Odizoluj zasoby dwóch reklamodawców | [C1.1](https://github.com/przemekp95/pp-ads/issues/47) |
| [C1.3](https://github.com/przemekp95/pp-ads/issues/49) | Zamroź ofertę CPM w zamówieniu B2B | [C1.2](https://github.com/przemekp95/pp-ads/issues/48) |
| [C1.4](https://github.com/przemekp95/pp-ads/issues/50) | Wymuś moderację przed każdą nową decyzją | [C1.3](https://github.com/przemekp95/pp-ads/issues/49), [A1.5](https://github.com/przemekp95/pp-ads/issues/14) |

### [C2 płatności i księga, inżynier płatności](https://github.com/przemekp95/pp-ads/milestone/12)

| ID | Zadanie | Wymaga |
|---|---|---|
| [C2.1](https://github.com/przemekp95/pp-ads/issues/51) | Podłącz hostowaną płatność w sandbox | [C1.4](https://github.com/przemekp95/pp-ads/issues/50) |
| [C2.2](https://github.com/przemekp95/pp-ads/issues/52) | Przyjmuj i sprawdzaj webhooki płatności | [C2.1](https://github.com/przemekp95/pp-ads/issues/51) |
| [C2.3](https://github.com/przemekp95/pp-ads/issues/53) | Zaksięguj wpływ i udostępnij limit dokładnie raz | [C2.2](https://github.com/przemekp95/pp-ads/issues/52) |
| [C2.4](https://github.com/przemekp95/pp-ads/issues/54) | Odzyskaj utracone powiadomienia i stan po awarii | [C2.3](https://github.com/przemekp95/pp-ads/issues/53) |

### [C3 faktury, spory i rozrachunki, finanse i QA](https://github.com/przemekp95/pp-ads/milestone/13)

| ID | Zadanie | Wymaga |
|---|---|---|
| [C3.1](https://github.com/przemekp95/pp-ads/issues/55) | Rozlicz rzeczywiste emisje na zamówieniu | [C2.4](https://github.com/przemekp95/pp-ads/issues/54), [A2.7](https://github.com/przemekp95/pp-ads/issues/34) |
| [C3.2](https://github.com/przemekp95/pp-ads/issues/56) | Wystaw faktury i korekty przez adapter księgowy | [C3.1](https://github.com/przemekp95/pp-ads/issues/55) |
| [C3.3](https://github.com/przemekp95/pp-ads/issues/57) | Obsłuż pełne i częściowe zwroty | [C3.2](https://github.com/przemekp95/pp-ads/issues/56) |
| [C3.4](https://github.com/przemekp95/pp-ads/issues/58) | Poprowadź reklamację i oba warianty sporu | [C3.3](https://github.com/przemekp95/pp-ads/issues/57) |
| [C3.5](https://github.com/przemekp95/pp-ads/issues/59) | Uzgodnij dziennie operatora, Oracle i wyciąg bankowy | [C3.4](https://github.com/przemekp95/pp-ads/issues/58) |
| [C3.6](https://github.com/przemekp95/pp-ads/issues/60) | Przeprowadź U6 od rejestracji do korekty w sandbox | [C3.5](https://github.com/przemekp95/pp-ads/issues/59) |

### [R odporność, SRE i QA](https://github.com/przemekp95/pp-ads/milestone/14)

| ID | Zadanie | Wymaga |
|---|---|---|
| [R.1](https://github.com/przemekp95/pp-ads/issues/61) | Odbierz lokalny pomiar i alarmy jakości odtwarzania | #9, #89 |
| [R.1.P](https://github.com/przemekp95/pp-ads/issues/142) | Odbierz dwie zewnętrzne sondy kanału przed pilotem | [R.1](https://github.com/przemekp95/pp-ads/issues/61) |
| [R.2](https://github.com/przemekp95/pp-ads/issues/62) | Zmierz wydajność i stabilność pod obciążeniem | #61, #37, #46, #86 |
| [R.3](https://github.com/przemekp95/pp-ads/issues/63) | Przeprowadź audyt bezpieczeństwa i prywatności | [I.4](https://github.com/przemekp95/pp-ads/issues/22), [S2.3](https://github.com/przemekp95/pp-ads/issues/37), [B2.5](https://github.com/przemekp95/pp-ads/issues/46), [C3.6](https://github.com/przemekp95/pp-ads/issues/60) |
| [R.4](https://github.com/przemekp95/pp-ads/issues/64) | Odtwórz system z kopii poza kontem produkcyjnym | [R.1](https://github.com/przemekp95/pp-ads/issues/61), [I.4](https://github.com/przemekp95/pp-ads/issues/22), [S2.3](https://github.com/przemekp95/pp-ads/issues/37), [B2.5](https://github.com/przemekp95/pp-ads/issues/46), [C3.6](https://github.com/przemekp95/pp-ads/issues/60) |
| [R.5](https://github.com/przemekp95/pp-ads/issues/65) | Przećwicz utratę źródła i adserwera od ingestu po raport | [R.1](https://github.com/przemekp95/pp-ads/issues/61), [I.4](https://github.com/przemekp95/pp-ads/issues/22), [S2.3](https://github.com/przemekp95/pp-ads/issues/37), [B2.5](https://github.com/przemekp95/pp-ads/issues/46), [C3.6](https://github.com/przemekp95/pp-ads/issues/60) |
| [R.6](https://github.com/przemekp95/pp-ads/issues/66) | Przełącz region pod obciążeniem i wróć bez podwójnego zapisu | [R.2](https://github.com/przemekp95/pp-ads/issues/62), [R.4](https://github.com/przemekp95/pp-ads/issues/64), [R.5](https://github.com/przemekp95/pp-ads/issues/65) |
| [R.7](https://github.com/przemekp95/pp-ads/issues/67) | Przećwicz rollback, dyżur i odbiór techniczny | #63, #66, #87 |

### [P pilot, właściciel wydania](https://github.com/przemekp95/pp-ads/milestone/15)

| ID | Zadanie | Wymaga |
|---|---|---|
| [P.1](https://github.com/przemekp95/pp-ads/issues/68) | Wdróż ograniczony pilot PP po autoryzacji | [R.7](https://github.com/przemekp95/pp-ads/issues/67), [C3.6](https://github.com/przemekp95/pp-ads/issues/60), [D0.P](https://github.com/przemekp95/pp-ads/issues/80), [R.1.P](https://github.com/przemekp95/pp-ads/issues/142) |
| [P.2](https://github.com/przemekp95/pp-ads/issues/69) | Odbierz produkt z użytkownikami podczas 30 dni emisji | [P.1](https://github.com/przemekp95/pp-ads/issues/68) |
| [P.3](https://github.com/przemekp95/pp-ads/issues/70) | Zdecyduj o dopuszczeniu ograniczonej sprzedaży | [P.2](https://github.com/przemekp95/pp-ads/issues/69) |

### [C4 odbiór sprzedaży, zarząd i finanse](https://github.com/przemekp95/pp-ads/milestone/16)

| ID | Zadanie | Wymaga |
|---|---|---|
| [C4.1](https://github.com/przemekp95/pp-ads/issues/71) | Uzyskaj odrębną zgodę na rzeczywistą sprzedaż U7 | [P.3](https://github.com/przemekp95/pp-ads/issues/70) |
| [C4.2](https://github.com/przemekp95/pp-ads/issues/72) | Potwierdź realizację i rozrachunek zamówienia U7 | [C4.1](https://github.com/przemekp95/pp-ads/issues/71) |
| [C4.3](https://github.com/przemekp95/pp-ads/issues/73) | Podejmij decyzję go/no-go dla pełnej produkcji | [C4.2](https://github.com/przemekp95/pp-ads/issues/72) |
| [C4.4](https://github.com/przemekp95/pp-ads/issues/74) | Otwórz ruch etapami i przekaż system do utrzymania | [C4.3](https://github.com/przemekp95/pp-ads/issues/73) |

## Rozszerzenie Ness po v0.1.0-ness-demo • lokalne, 0 zł

Zachować tag 627dba3, D0 Production NO-GO i wszystkie bramki produkcyjne.
1. P0 (#38, #39, #43) • Eyevinn z syntetycznym materiałem Stream, jedna ramówka PP TV, dwa niezależne odtwarzacze ze wspólnymi numerami segmentów. Dla każdej emisji decyzja Ads, potwierdzenie po klatce, ponowienie bez drugiego obciążenia. Równolegle Hub z dwiema syntetycznymi usługami WireMock HTTP.
2. P1 po P0 • EPG teraz/następnie z pozycji programu, prawa i metadane, publikacja oraz wycofanie, awaria, powtórzenie, utrata odpowiedzi i odwrócenie kolejności. RxPlayer MPEG-DASH obok HLS. Odbiór wymaga osobnego dowodu odtwarzania każdego formatu.
3. P2 • osobny lokalny MediaCMS, odbiór API na rzeczywistym obiekcie, ffplayout z przejściem między pozycjami i dekodowaniem wyjścia. Tunarr wyłącznie jako odniesienie dla ramówki. Przegląd wersji, utrzymania, licencji, bezpieczeństwa i SSAI przed adopcją. Testy adapterów nie zastępują odbioru dostawcy. Bez deklaracji zgodności z systemami CANAL+.

### Ness • lokalny zakres Development
- #62. Krótkie stopnie k6 na wydzielonym K3s, stała liczba replik i HPA. Dla każdej decyzji potwierdzić pojedyncze księgowanie oraz bezpieczne ponowienie. Przerwać przy pierwszym naruszeniu progu, uzgodnić Oracle i oddzielić limit generatora od limitu usług.
- [IMA i GAM](docs/ima.md). W Lab zachować niezależny tryb offline. Oddzielnie sprawdzić własny VAST z IMA, awarię i wznowienie treści oraz publiczny tag testowy Google. Konto GAM i komercyjna emisja poza odbiorem demo.
- [AWS AdTech](docs/ness-aws.md). Porównać dostarczanie VOD i live, SSAI, awarie, koszt i obserwowalność. Sprawdzić lokalnie diagram i istniejące testy infrastruktury. Bez provisioningu.
- Film EN na syntetycznych materiałach ma wskazywać wersje nagrań, symulatory, lokalne próby i ograniczenia. D0 Production i sprzedaż pozostają zamknięte do osobnej decyzji.

## Zdarzenia PP Ads po D15 — lokalne D0 Development

Zakres zatwierdzony na bazie wzorców ORGON. Koszt nowych usług 0 zł. Bez zmian tagu demonstracyjnego i bramek D0 Production.

- P0 po #20 i ścieżce rozliczeń. Oracle zapisuje zdarzenie wraz z operacją biznesową. Księgowanie pozostaje synchroniczne. Dwa workery mają rozdzielać partię, odzyskiwać zadania po utracie dzierżawy, odrzucać stary ACK i utrzymywać jeden skutek na identyfikator. Po pięciu niepowodzeniach zdarzenie trafia do DLQ. Odbiór obejmuje migrację, siedem typów, utratę ACK, ponowienie i zgodność księgi.
- P1 po P0. Panel Event Processing, historia, uprawnienia, audyt ponowienia, Prometheus, Grafana, Tempo i alarmy. Zatrzymanie konsumenta nie może zatrzymać decyzji ani zmienić salda po wznowieniu. SQS, SNS i EventBridge wyłącznie w projekcie AWS.
- P2 po P1. Odmowa podglądu i ponowień między firmami, unieważnienie sesji, test konkurencyjnego replay i uzgodnienie raportu z Oracle. Wyniki lokalne w [scenariuszu Ness](docs/ness-events.md). #62 nadal wymaga osobnego pomiaru obciążenia całego systemu z obsługą kolejki.
