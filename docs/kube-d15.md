# D15 • lokalne usługi Kubernetes

Profil jednorazowy w przestrzeni `pp-d15`. Polecenia `bash scripts/kube-check.sh` oraz `python3 infra/d15/check.py` z katalogu repozytorium działają offline. Renderowanie sprawdza konfigurację. Odbiór wymaga osobnej próby na klastrze.

Kustomize zachowuje z [pierwotnego profilu](kubernetes.md) blokadę ruchu i pod pp-demo z samym Oracle Free. Service pp-oracle udostępnia port 1521 tylko Ads i Stream. Dopuszczone są ich zapytania do CoreDNS w kube-system z etykietą k8s-app=kube-dns oraz żądania Stream → Ads na 4321 i Stream → Hub na 18093. Hub nie ma dostępu do Oracle. Testy z hosta wyłącznie przez lokalny port-forward. Nie ma Ingress, rejestru zdalnego ani trwałego magazynu. Utrata poda bazy oznacza utratę danych.

## Przygotowanie przyszłej próby

1. Zweryfikuj prywatny klaster IPv4, kontekst pp-local, lokalny silnik obrazów, CNI z NetworkPolicy i etykiety DNS jak w instrukcji pierwotnego profilu. Użyj świeżej przestrzeni pp-d15, nigdy przestrzeni demo. Tylko dane syntetyczne. Zatrzymaj próbę przy niezgodności.
2. Z zatwierdzonego HEAD zbuduj obraz Node według instrukcji pierwotnego profilu. Nadaj temu samemu obrazowi dwa lokalne tagi `pp-ads:d15` i `pp-stream:d15`. Kolejne wydania mogą wskazać różne rewizje. Zbuduj JAR według [Hub](hub.md). Ustaw LOCAL_JRE na sprawdzony obraz Java 17 z lokalnego magazynu z ustalonym digestem. Przy braku obrazu zatrzymaj próbę. Wykonaj `docker build --pull=false --network=none --build-arg LOCAL_JRE="$LOCAL_JRE" -f infra/d15/Dockerfile.hub -t pp-hub:d15 apps/hub/target`. Zaimportuj wszystkie trzy tagi i przypięty obraz Oracle na węzeł. Zachowaj identyfikatory.
3. Zastosuj procedurę pierwotnego profilu od ustawienia Bash i sprawdzenia serwera po utworzenie sekretu pp-local włącznie, zastępując pp-demo przez pp-d15 w nazwie przestrzeni i parametrze -n. W pętli generującej tokeny dopisz MEDIA_ADMIN_TOKEN po ISSUER_KEY przed utworzeniem sekretu pp-local. Wyłącznie Stream otrzyma ten klucz. Poniższe kroki używają tej samej tablicy k. Użyj poniższej wersji pp-bootstrap zamiast mapy z profilu demonstracyjnego. Przygotowuje katalog i tabele ingestu z scripts/ingest.sql. Brak pliku blokuje montowanie, a baza osiąga Ready po zakończeniu inicjalizacji i kontroli Oracle.

```bash
"${k[@]}" create configmap pp-bootstrap --from-file=infra/d15/init.sh \
  --from-file=catalog.txt=infra/kubernetes/init.sh \
  --from-file=bootstrap.txt=scripts/stream-bootstrap.sh \
  --from-file=ingest.txt=scripts/ingest.sql

render_d15() {
  kubectl kustomize infra/d15 | python3 -c '
import sys, yaml
for resource in yaml.safe_load_all(sys.stdin):
    if resource["kind"] in sys.argv[1:]:
        print(yaml.safe_dump(resource, explicit_start=True))' "$@"
}
render_d15 NetworkPolicy | "${k[@]}" create -f -
render_d15 Pod Service | "${k[@]}" create -f -
"${k[@]}" wait --for=condition=Ready pod/pp-demo --timeout=10m
render_d15 Deployment | "${k[@]}" create -f -
for service in pp-ads pp-stream pp-hub; do
  "${k[@]}" rollout status deployment/"$service" --timeout=5m
done
```

## Warunki odbioru

- W osobnych terminalach z tym samym zweryfikowanym kontekstem i przestrzenią wykonaj `"${k[@]}" port-forward --address 127.0.0.1 service/pp-stream 4322:4322` oraz analogicznie pp-ads 4321 i pp-hub 18093. Dla obu usług Node sprawdź /api/health, dla Hub wykonaj rzeczywisty POST z [instrukcji](hub.md). Sonda TCP Hub potwierdza tylko nasłuch. Udokumentuj odmowę połączenia Hub → Oracle.
- Przez Stream wykonaj POST /api/v1/media/preview z syntetycznym manifestem, plikami base64, nagłówkiem Origin http://127.0.0.1:4322 i autoryzacją Bearer administratora. Oczekuj zgodnego wyniku dla A i B, odmowy bez tokenu oraz błędu po wyłączeniu Hub. Potwierdź powrót działania po przywróceniu repliki. Nie przekazuj tokenu do Javy.
- Dla każdej usługi osobno wykonaj np. `"${k[@]}" scale deployment/pp-stream --replicas=2`. Potwierdź dwie gotowe repliki i dwa gotowe adresy EndpointSlice, sprawdź obie repliki przez ich indywidualne przekierowania, wróć do jednej. Zapisz UID podów pozostałych usług przed i po. Port-forward do Service sam nie dowodzi rozkładu ruchu.
- Wczytaj wcześniej drugi zgodny tag obrazu. Przykład zmiany to `"${k[@]}" set image deployment/pp-ads ads=pp-ads:d15-next`. Obserwuj rollout status i gotowe adresy. Wymagaj minimum jednej gotowej repliki przez cały czas. Cofnij przez `"${k[@]}" rollout undo deployment/pp-ads`, sprawdź status, ID obrazu i odpowiedzi. Powtórz dla stream i hub. Nie cofaj niezgodnych migracji tą procedurą.
- Przy działającym [Stream](services.md) zmniejsz liczbę replik Ads do zera. Wymagaj odtwarzania filmu bez reklamy, braku dodatkowego obciążenia i powrotu decyzji po przywróceniu jednej repliki. Odnów zerwane przekierowania. Porównaj raport i Oracle. Brak dowodów blokuje odbiór.
- Zapisz czasy, restarty, wyniki i rewizje bez sekretów. Po próbie zatrzymaj przekierowania i po kontroli własności usuń tylko przestrzeń pp-d15 i utworzony plik keys zgodnie z procedurą pierwotnego profilu.

## Próba #92 • 23 grudnia 2026

W prywatnej, jednorazowej VM QEMU/KVM (4 vCPU, 8 GiB, Ubuntu 24.04, K3s v1.37.4+k3s1) uruchomiono manifesty z 13c2a94. IPv4, QEMU user networking z restrict=on, brak publicznych portów, przekierowania aplikacji tylko na loopback wewnątrz VM. Przy braku trasy domyślnej Flannel zakończył pracę. W VM ustawiono trasę do bramy sieci QEMU i jawnie wskazano interfejs ens3. Obrazy wczytano do containerd przez import tar. Alias Oracle ustawiono po porównaniu digestu.

Próba używała lokalnych obrazów testowych. Do istniejącej bazy pp-ads:lab9-746a909 dołączono aktualny build Node i syntetyczne media. W osobnym obrazie na tej samej bazie umieszczono JDK Temurin 17.0.19 i lokalny JAR Hub. Pierwszy import zachował zbyt wąskie prawa plików właściciela root. Node zgłosił brak modułu, a JVM odmowę dostępu. Przy ponownym budowaniu ustawiono właściciela kopii na 1000:1000. Digesty manifestów w containerd po naprawie wyniosły:

- Node `sha256:b131e1a9cd1ad717cb54e47139dde113f9661029a3da50b00bd3665dbb2c8711`
- Hub `sha256:465804bf8cb85a2c3dd857ba7910fed2c9efe8eaed86e634f37af24f8d78c342`

Oracle i trzy osobne pody aplikacji uzyskały Ready. Obie sondy HTTP zwróciły dane Oracle. POST przez Stream do Hub dla A i B dał 201 z tytułami A_film i B_film. Każdy Deployment przeszedł oddzielnie skalowanie 1 → 2 → 1. Przy dwóch replikach odczytano po dwa adresy EndpointSlice i pomyślny rollout status.

Wszystkie trzy usługi przeszły kolejno rollout restart i rollout undo z udanym rollout status. Cofnięcie dotyczyło rewizji konfiguracji przy tym samym obrazie. W pierwszej próbie wyłączenia Ads po dwóch sekundach wciąż były dostępne kończące pracę pody. Dlatego po skalowaniu do zera zaczekaj na `kubectl wait --for=delete pod -l app=pp-ads --timeout=90s` w zweryfikowanym kontekście i przestrzeni tej próby. Sprawdź pusty EndpointSlice przed wysłaniem żądania.

Po potwierdzeniu braku podów Ads decyzja przez Stream zwróciła 503. Pobranie syntetycznego filmu nadal zwracało 200 i 1 553 734 bajty. Po przywróceniu Ads ponowna decyzja zwróciła 201 z fill=false, a film miał ten sam rozmiar. Nie mierzono ciągłości obrazu w przeglądarce ani księgowania płatnej emisji. Pozostają próby zmiany wersji obrazu pod obciążeniem, weryfikacja odpowiedzi każdej repliki, testy odmów sieciowych i odtworzenie z docelowego procesu budowania obrazów.

## #92 • zmiana obrazu i Chromium, 23 grudnia 2026

W nowej izolowanej VM o parametrach jak wyżej uruchomiono build Node z 5d81e80 i dwa wydania Huba. Każde zbudowano z git archive i Maven offline (11/11 testów na każdej rewizji). Różnica kodu dotyczy telemetrii Javy. Użyto lokalnych warstw testowych jak w poprzedniej próbie. Poniżej podano identyfikatory imageID odczytane z podów, bez prefiksu sha256.

| Rewizja | imageID |
|---|---|
| 13c2a94 | `7a76be8eb3bb1e41d10005c7c9cf120a6c90ea35d301a7cae2e9ec523b99e5fe` |
| 5d81e80 | `1cc30455777519db1f4d83db4541ea79c87635b4eb6d314e03351a7bccd0513a` |

Przebieg dla pp-hub obejmował start na 13c2a94, set image na 5d81e80 i rollout undo do 13c2a94. Na każdym etapie rollout status zakończył się sukcesem. Po cofnięciu zweryfikowano powrót jedynego aktywnego poda do poprzedniego imageID. Próba dotyczy wyłącznie zmiany obrazu Huba.

Równolegle wykonywano naprzemienne POST dla A i B przez Stream z przerwą 250 ms między odpowiedzią i następnym żądaniem. Początkowo 125/125 żądań odrzucono kodem 403 ze względu na Host z portem przekierowania. Po ustawieniu Host i Origin zgodnie z kontraktem Stream i powtórzeniu pełnego cyklu zmiany wersji **124/125** odpowiedzi miało status 201 i oczekiwany tytuł, jedna miała 400. To nie spełnia warunku pracy bez błędów. Sam kod 400 nie rozstrzyga przyczyny.

W osobnym teście Playwright i Chromium korzystały z rzeczywistego Stream przez lokalny tunel oraz proxy dostosowujące Host i Origin, bez podmiany odpowiedzi. Każdy z trzech nowych seansów na /#avod osiągnął ponad 2 s odtwarzania film.webm i 53 klatki według totalVideoFrames. Decyzja zwracała odpowiednio 201, 503 po usunięciu wszystkich podów Ads i sprawdzeniu pustego EndpointSlice oraz 201 po powrocie Ads. Wynik potwierdza rozpoczęcie odtwarzania podczas awarii. Nie obejmuje nieprzerwanej długiej sesji, emisji płatnej ani kontroli księgi.

Wariant naprawczy w VM uzyskał 180/180 poprawnych odpowiedzi podczas kolejnej zmiany wersji i cofnięcia. Deployment Huba wymaga teraz 4 s ciągłej gotowości (minReadySeconds) przed uznaniem nowej repliki za dostępną oraz 5 s oczekiwania w preStop.sleep, żeby dać sieci czas na odłączenie starego poda przed zatrzymaniem serwera. Klaster musi obsługiwać akcję sleep. Sonda TCP nadal bada wyłącznie nasłuch. Weryfikuj rezultat funkcjonalnie przez Stream.

Aby odtworzyć próbę, przygotuj dwa lokalne obrazy o zweryfikowanych różnych imageID. Pierwszy oznacz pp-hub:d15 przed utworzeniem Deploymentu. Przed zmianą rozpocznij serię co najmniej 180 naprzemiennych autoryzowanych żądań A i B zgodnie z sekcją odbioru. Przy niestandardowym przekierowaniu ustaw Host na 127.0.0.1:4322 oraz Origin na http://127.0.0.1:4322. Utrzymuj serię aż do zakończenia cofania. Wymagaj wyłącznie 201 i odpowiedniego tytułu A_film albo B_film, bez powtarzania nieudanych żądań. Przy każdej zmianie zapisz wynik rollout status, identyfikatory kontenerów i gotowość. Po wygaśnięciu starych podów sprawdź, czy pozostał dokładnie jeden gotowy pod z pierwotnym imageID.

Powtórka po wczytaniu Deploymentu wyrenderowanego bezpośrednio z poprawionego manifestu przeszła cały cykl 13c2a94 → 5d81e80 → 13c2a94. Otrzymano 180/180 odpowiedzi 201 z odpowiednim tytułem. Po zakończeniu starych podów pozostał jeden gotowy pod Huba z pierwotnym imageID. To wynik lokalnej próby na pojedynczym węźle.

## #92 • niezależne cofanie Ads i Stream pod ruchem, 23 grudnia 2026

W nowej VM K3s z jednorazową bazą Oracle Free porównano wydania 13c2a94 i f2a850a. Oba profile korzystają ze wspólnego obrazu Node dla danej rewizji, z osobnymi Deploymentami i osobnymi zmiennymi PP_SERVICE. Kompilacja z git archive korzystała z zainstalowanych zależności i tej samej lokalnej bazy obrazu co wcześniej. Zmiana funkcjonalna obejmuje middleware telemetrii w obu profilach. Nie zmieniano modelu księgowego. Hub nie uczestniczył w tej próbie.

| Rewizja | Część SHA-256 pola imageID w statusie poda | SHA-256 pliku dist/packages/contracts/telemetry.js w kontenerze |
|---|---|---|
| 13c2a94 | `59420bd4739a109613b43b6125e4a0c9331aa34abe3d88492d917d10db1a1399` | `77272f01907c00aa8a7091080aee05f0ff3f47ddd0e2498ef4b679732403bd09` |
| f2a850a | `9b1777ecdd89a40317e0b9699aa5734d8b7d84db0baacf8774b848d07ee26bc8` | `77d1469313a5c87a6d1a90effe97171ab5cb65f28dc2664113dbac2410730e00` |

Przebieg do powtórzenia w jednorazowym profilu lokalnym

1. Po osiągnięciu Available przez obie usługi wysyłaj z węzła VM żądania na ClusterIP pp-stream, port 4322, Host 127.0.0.1:4322 i odpowiedni Origin. Po każdej iteracji odczekaj 125 ms. Każde żądanie ma limit 3 s. Nie ponawiaj błędnych prób.
2. Iteracja obejmuje POST /api/v1/stream/break z vp9=true, następnie POST /api/v1/decisions z nienaruszoną podpisaną odpowiedzią. Wymagaj dwukrotnie 201 i decyzji fill=false na pustej bazie. Sprawdź GET /media/film.webm z Range bytes=0-63, kodem 206, długością 64 bajtów i sygnaturą EBML 1A45DFA3.
3. Nie przerywając ruchu, zmień obraz kontenera ads w pp-ads i cofnij przez rollout undo. Dopiero po powrocie Ads do wersji wyjściowej powtórz cykl dla stream w pp-stream. Po każdym rollout status odczytaj z aktywnego gotowego poda imageID i sumę kontrolną pliku. Pomijaj pody z deletionTimestamp. Sprawdź ponownie po zakończeniu starych podów.

Pierwsza próba dała 214/219 poprawnych iteracji. Pierwsze pięć połączeń po sygnale Available odrzucono przed zmianą wersji. Potem aktualizacja i cofnięcie obu usług przeszły bez błędów. W profilu Ads i Stream zastosowano jak w Hubie minReadySeconds=4 i preStop.sleep=5. Pierwsze ustawienie opóźnia sygnał dostępności, drugie pozostawia czas na przekierowanie ruchu. Nie gwarantują propagacji zmian w każdym CNI.

Po odtworzeniu obu Deploymentów z poprawionych manifestów na tej samej bazie zakończyło się poprawnie **329/329 iteracji** (987 żądań klienta, około 46 s). Każda usługa przeszła kolejno 13c2a94 → f2a850a → 13c2a94. W sześciu punktach kontroli zweryfikowano imageID i sumę telemetry.js. Po zakończeniu wymiany pozostały dwa gotowe pody aplikacji, po jednym na usługę, z pierwotnym imageID i zerem restartów. Podczas usuwania jednej ze starych replik Ads zaobserwowano przejściowy status Error. Nie ustalono kodu wyjścia przed usunięciem kontenera. Brak błędów ruchu nie dowodzi łagodnego zamknięcia każdego procesu. Próba nie obejmuje pełnego obciążenia, ciągłej sesji wideo ani migracji danych.

## #92 • diagnoza zakończenia procesu Node, 23 grudnia 2026

W kolejnej jednorazowej VM K3s obserwowano pody w trakcie usuwania. Na obrazie z f2a850a proces Node działał jako PID 1 w Ads i Stream. Dla obu usług Kubernetes zapisał Failed / Error / 137. Dziennik containerd potwierdził wysłanie SIGTERM, a 25 s później wymuszone zakończenie. W tym samym czasie powiodło się 311/311 iteracji ruchu. Sama dostępność HTTP nie wykrywa problemu z zamknięciem procesu.

W profilu poda po SIGTERM Nest zamyka serwer, czeka na trwające żądania i dopiero potem zamyka pulę Oracle swojej usługi. Samo zamknięcie HTTP wystarczyło dla Stream. Ads bez zamknięcia puli przekroczył wewnętrzny limit 20 s i wyszedł z kodem 1. Budżet to 30 s łącznie, w tym 5 s preStop, do 20 s po SIGTERM i 5 s zapasu. Test `node_modules/.bin/tsx --test tests/shutdown.test.ts` uruchamia osobne procesy, wysyła SIGTERM podczas odpowiedzi HTTP i wymaga odebrania pełnego ciała oraz kodu 0.

Do powtórki w pustej VM z mapą pp-bootstrap z początku tej instrukcji włącz obserwację przed restartem. Zapisuj tylko nazwę poda, fazę, exitCode, reason i finishedAt. Licz unikalne nazwy, bo watch powtarza stan. Uruchom ruch decyzji i zakresu filmu opisany wyżej. Dla próby z pulą mediów wywołaj POST /api/v1/media/role z tokenem administratora. Pierwsza próba ze starym bootstrapem zwróciła 500 / ORA-00942 z powodu braku tabel ingestu. Pierwotnie dodano je ręcznie w jednorazowej bazie, następnie włączono do inicjalizacji D15.

```bash
"${k[@]}" get pods --watch -o 'custom-columns=NAME:.metadata.name,PHASE:.status.phase,CODE:.status.containerStatuses[0].state.terminated.exitCode,REASON:.status.containerStatuses[0].state.terminated.reason,FINISH:.status.containerStatuses[0].state.terminated.finishedAt'
```

Po zmianie obsługi SIGTERM i zamknięciu pul Oracle przeprowadzono pięć par restartów Ads i Stream pod ruchem. Dziesięć usuwanych kontenerów zakończyło się jako Succeeded / Completed / 0. Tabela pokazuje liczbę pełnych iteracji (przerwa, decyzja i zakres filmu). Szybka kolejność oznacza rozpoczęcie następnej wymiany po rollout status. Sekwencyjna obejmuje również oczekiwanie na usunięcie konkretnego starego poda i dodatkowe 4 s obserwacji.

| Kolejność | Oracle | Poprawne iteracje | Błąd |
|---|---|---|---|
| Szybka | Pierwsza baza | 157/157 | brak |
| Szybka | Pierwsza baza | 133/134 | decyzja HTTP 503 o 17:32:39,430 UTC |
| Sekwencyjna | Pierwsza baza | 251/251 | brak |
| Szybka | Świeża baza z nową mapą pp-bootstrap | 131/132 | decyzja HTTP 503 o 17:35:55,628 UTC |
| Sekwencyjna | Świeża baza z nową mapą pp-bootstrap | 241/241 | brak |

Na świeżej bazie inicjalizacja utworzyła tabele bez ręcznego uruchamiania SQL. Po starcie potwierdzono operację roli. W obu oknach 503 histogram Oracle V$EVENT_HISTOGRAM wskazał wystąpienia log file sync i log file parallel write w przedziale do 4096 ms, z aktualizacjami odpowiednio ok. 17:32:40,29 i 17:35:56,38 UTC. To zbieżność czasowa. Nie ustalono związku przyczynowego z konkretnym żądaniem. Zachowano limit 1400 ms i nie powtarzano błędnych żądań. Do prób wybieraj kolejność sekwencyjną. Błąd 503 pozostaje ryzykiem i wymaga oddzielnej diagnostyki przy obciążeniu.

### Powtórka zmiany wersji z obsługą SIGTERM po obu stronach

Przygotowano dwa lokalne warianty testowe z git archive i tą samą poprawką zamykania HTTP i pul Oracle. Żaden nie jest czystym obrazem z wymienionego commitu. Tagom nie przypisano znaczenia produkcyjnego.

| Baza i lokalna poprawka | SHA-256 z imageID w podzie |
|---|---|
| 13c2a94 + obsługa zamykania | `b68cef326cf4242fdb28b98919f2e640ba0412c14b10670c0b30c8a7c71a0747` |
| f2a850a + obsługa zamykania | `b3dbed93a129538ee21ac7cdb4c061207fa829b3a8e43bfc987e757a3746ca5a` |

W pełnej próbie sekwencyjnej każde z Ads i Stream przeszło ze starszego wariantu na nowszy i wróciło przez rollout undo. W sześciu punktach zweryfikowano imageID i sumy telemetry.js zgodne z tabelą rewizji powyżej. Wszystkie cztery usuwane kontenery zakończyły pracę ze statusem Succeeded / Completed / 0. Pod ciągłym ruchem uzyskano **570/570 pełnych iteracji** (1710 żądań klienta). Na każdym etapie Stream dodatkowo potwierdzono operację roli mediów. Przed rozpoczęciem właściwej próby odczyt pliku z już zakończonego poda nie powiódł się. Dlatego przed pierwszym odczytem również poczekaj na usunięcie podów poprzedniej konfiguracji.

### SIGTERM podczas transakcji Oracle

Niezależna próba ręczna wymaga zależności Node, lokalnego silnika Docker i dostępnego lokalnie obrazu Oracle Free z digestem wskazanym w `infra/federation/oracle.mjs`. Z katalogu głównego repozytorium wykonaj `npm --prefix infra/federation run compile`, następnie `node tests/shutdown-oracle.mjs`. Test korzysta z osobnego, jednorazowego kontenera i losowych portów loopback. Hasło przekazuje procesowi potomnemu przez IPC. Adapter testowy tworzy pulę z zerowym minimum i krótkim czasem bezczynności, dzięki czemu nie zmienia listy dozwolonych adresów w aplikacji. Zamknięcie puli uruchamianej przez produkcyjny punkt wejścia sprawdza osobno próba podów.

Proces Ads uruchamia rzeczywiste kontrolery lokalnego demo. Test tworzy rezerwację przez POST /api/decision i blokuje jej wiersz w oddzielnej sesji. POST /api/impression/{token} zatrzymuje się po uzyskaniu blokady kampanii. Trzecia sesja potwierdza ORA-00054 przy SELECT FOR UPDATE NOWAIT. Test wysyła SIGTERM, czeka na wyłączenie nasłuchu i ponownie sprawdza blokadę kampanii. Dopiero wtedy zwalnia wiersz emisji. Wymaga HTTP 201, duplicate=false oraz zakończenia procesu kodem 0. Po wyjściu procesu inna sesja odczytuje wszystkie naliczenia. Oczekiwany jest dokładnie jeden rekord z właściwym tokenem, kosztem 20 000 mikro-PLN i zerowym licznikiem powtórzeń. To syntetyczny scenariusz demo, bez płatności i bez odbioru księgi kampanii v1.

## #92 • opcjonalne HPA dla Ads i Stream

Profil `infra/d15/hpa` dodaje tylko dwa kontrolery autoscaling/v2. Każdy skaluje własny Deployment w zakresie 1–2. Cel 40% z żądania 100m CPU na pod i stabilizacja redukcji przez 45 s służą krótkiej próbie lokalnej. Przy dwóch replikach obu usług sprawdź zapas połączeń do Oracle. Hub pozostaje poza próbą, bo ruch odczytu stanu usług nie wywołuje integracji. Brakuje podstaw do doboru progów JVM.

1. Wykonaj `python3 infra/d15/check.py` i przygotuj jednorazową VM K3s o nazwie hosta i węzła `pp-hpa` z domyślną siecią usług 10.43.0.0/16, Metrics Server i Pythonem 3. Uruchom profil bazowy jak wyżej. Wystarczą Deploymenty Ads i Stream, gotowy Oracle oraz usługi i polityki sieciowe. Sprawdź dostępność pomiarów obu podów przez `"${k[@]}" top pods`.
2. Zakończ ręczne próby skalowania. Podczas pracy kontrolerów nie używaj scale i nie stosuj ponownie manifestów Deployment z liczbą replik. Z katalogu repozytorium wykonaj `kubectl kustomize infra/d15/hpa | "${k[@]}" create -f -`. Zmiennej k używaj wyłącznie po potwierdzeniu prywatnego kontekstu i przestrzeni pp-d15.
3. Uruchom poniższy test **wewnątrz VM**. Wymaga dostępu do lokalnego K3s przez sudo bez pytania o hasło. Przekaż do VM sam skrypt z repozytorium. Zachowaj raport prywatnie. Przy braku metryk lub stabilnej repliki początkowej próba zakończy się błędem przed ruchem.

```bash
umask 077
python3 scripts/hpa-smoke.py > hpa-report.jsonl && tail -1 hpa-report.jsonl
```

Skrypt odpytuje obydwa ClusterIP z właściwym Host, maksymalnie 100 żądań/s na ścieżkę. Dla Ads wymaga GET /api/health, kodu 200 oraz informacji o Oracle i wersji schematu. Dla Stream sprawdza GET /media/film.webm, zakres 0–63, kod 206, długość 64 bajtów i sygnaturę EBML. Równolegle wymaga GET /api/health Stream z kodem 200 oraz potwierdzeniem usługi i Oracle. Każdy etap ma limit 180 s plus czas końcowego odczytu. Wymagaj kodu wyjścia 0 i PASS. W raporcie muszą być widoczne odczyty CPU, dwa różne czasy skalowania na usługę oraz sekwencja 1 → 2 → 1 dla replik bieżących, żądanych i dostępnych. Przy niepowodzeniu odczytaj `"${k[@]}" describe hpa` i stan podów. Błędne odpowiedzi przerywają próbę. Test mierzy reakcję na ruch techniczny, nie przepustowość decyzji, rozkład żądań między podami ani ciągłość odtwarzania.

Po próbie usuń oba własne HPA przez `"${k[@]}" delete hpa pp-ads pp-stream`. W razie potrzeby przywróć po jednej replice przez scale i sprawdź rollout status obu usług. Dopiero wtedy wykonuj ręczne próby awarii lub usuwaj środowisko.

Wstępna próba obciążania /api/health na obu usługach zakończyła się błędem Stream. W logach pojawiły się NJS-511 i ORA-12516. W wersji 83f3f13 funkcja streamHealth otwierała osobne połączenie z Oracle na każde żądanie. Po próbie pojedyncze wywołanie znów zwróciło 200. Potrzebna jest oddzielna diagnostyka dostępności połączeń pod obciążeniem. Odczyt filmu w scenariuszu HPA nie rozstrzyga tej kwestii.

### Wyniki K3s v1.37.4+k3s1, 23 grudnia 2026

W prywatnej VM QEMU z 4 vCPU i 8 GiB RAM uruchomiono Oracle Free oraz obie usługi Node. Obraz testowy zawierał build z archiwum 83f3f13 na lokalnej bazie pp-ads:lab9-746a909. Dwa strumienie ruchu (Ads health i zakres filmu) zakończyły się odpowiednio 4477 i 4476 poprawnymi odpowiedziami. Oba HPA przeszły 1 → 2 → 1. Test nie obejmował równoległej sondy Stream.

Po dodaniu puli połączeń Stream wdrożono lokalny build roboczy na tagach pp-ads:hpa-0fa25a57 i pp-stream:hpa-0fa25a57. W obu podach potwierdzono sumę SHA-256 pliku dist/apps/api/main.js `0fa25a57f39e39e21db52d32c3dbf05e8d3aa91a8ea62a1b3194606377faa295`. To oznaczenie pliku, nie identyfikator commitu. Pełny test trzech ścieżek zakończył się wynikiem PASS.

| Pomiar | Ads | Stream |
|---|---:|---:|
| Poprawne odpowiedzi /api/health | 4482 | 4440 |
| Poprawne zakresy filmu | — | 4481 |
| Dostępne repliki po 45 s ruchu | 2 | 2 |
| CPU względem żądania w tym pomiarze | 82% | 155% |
| Dostępne repliki 78 s po zakończeniu ruchu | 1 | 1 |
| CPU w końcowym pomiarze | 1% | 2% |

W próbkach logów wszystkich czterech podów aplikacji nie znaleziono ORA-, NJS-, ERROR ani komunikatu Report refresh failed. Końcowe pody miały po zero restartów. Te obserwacje nie potwierdzają poprawności rozliczeń ani pracy z kolejką zadań raportowych pod obciążeniem. Hub nie uczestniczył w próbie.

Po poprawce odbudowy projekcji wykonano rolling update Ads do pp-ads:hpa-03dbf52a3b. Sprawdzono skrót pliku reporting.js w podzie. Powtórzenie zakończyło się PASS. Obie usługi miały dwie dostępne repliki po 49 s i jedną po 78 s od końca ruchu. Poprawne odpowiedzi obejmowały 4889 sond Ads, 4890 zakresów filmu i 4890 sond Stream.

[Test decyzji k6 przez obie usługi przy aktywnym HPA](kube-steps.md)
