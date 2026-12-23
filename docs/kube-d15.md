# D15 • lokalne usługi Kubernetes

Profil jednorazowy w przestrzeni `pp-d15`. Polecenia `bash scripts/kube-check.sh` oraz `python3 infra/d15/check.py` z katalogu repozytorium działają offline. Renderowanie sprawdza konfigurację. Odbiór wymaga osobnej próby na klastrze.

Kustomize zachowuje z [pierwotnego profilu](kubernetes.md) blokadę ruchu i pod pp-demo z samym Oracle Free. Service pp-oracle udostępnia port 1521 tylko Ads i Stream. Dopuszczone są ich zapytania do CoreDNS w kube-system z etykietą k8s-app=kube-dns oraz żądania Stream → Ads na 4321 i Stream → Hub na 18093. Hub nie ma dostępu do Oracle. Testy z hosta wyłącznie przez lokalny port-forward. Nie ma Ingress, rejestru zdalnego ani trwałego magazynu. Utrata poda bazy oznacza utratę danych.

## Przygotowanie przyszłej próby

1. Zweryfikuj prywatny klaster IPv4, kontekst pp-local, lokalny silnik obrazów, CNI z NetworkPolicy i etykiety DNS jak w instrukcji pierwotnego profilu. Użyj świeżej przestrzeni pp-d15, nigdy przestrzeni demo. Tylko dane syntetyczne. Zatrzymaj próbę przy niezgodności.
2. Z zatwierdzonego HEAD zbuduj obraz Node według instrukcji pierwotnego profilu. Nadaj temu samemu obrazowi dwa lokalne tagi `pp-ads:d15` i `pp-stream:d15`. Kolejne wydania mogą wskazać różne rewizje. Zbuduj JAR według [Hub](hub.md). Ustaw LOCAL_JRE na sprawdzony obraz Java 17 z lokalnego magazynu z ustalonym digestem. Przy braku obrazu zatrzymaj próbę. Wykonaj `docker build --pull=false --network=none --build-arg LOCAL_JRE="$LOCAL_JRE" -f infra/d15/Dockerfile.hub -t pp-hub:d15 apps/hub/target`. Zaimportuj wszystkie trzy tagi i przypięty obraz Oracle na węzeł. Zachowaj identyfikatory.
3. Zastosuj procedurę pierwotnego profilu od ustawienia Bash i sprawdzenia serwera po utworzenie pp-bootstrap włącznie, zastępując pp-demo przez pp-d15 w nazwie przestrzeni i parametrze -n. W pętli generującej tokeny dopisz MEDIA_ADMIN_TOKEN po ISSUER_KEY przed utworzeniem sekretu pp-local. Wyłącznie Stream otrzyma ten klucz. Poniższe kroki używają tej samej tablicy k. Najpierw przygotuj sieć i bazę, potem serwisy aplikacji.

```bash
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
