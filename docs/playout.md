# B1.2 • lokalna emisja techniczna

## Decyzja dla pilota

Zachowujemy środowisko Node i FFmpeg z lokalnego FAST. Do tej próby składamy dwusekundowe odcinki MPEG-TS i zachowujemy pełną listę HLS EVENT. Pozwala to odtworzyć wszystkie cztery wyjścia, sprawdzić treść po dekodowaniu i powiązać pakiety z zegarem UTC. Eyevinn pozostaje w dotychczasowym pokazie widza. Oddzielny eksperyment [ffplayout](ffplayout.md) potwierdził przydatność datowanych list VOD. Wybór rozwiązania produkcyjnego, w tym Channel Assembly, pozostaje otwarty.

Przed wyborem w obu docelowych regionach trzeba osobno potwierdzić dostępność usług, limity wejść, torów, kanałów i sesji, przepustowość, obsługę kodeków, SCTE-35, okna archiwum, retencję i koszt. Należy sprawdzić odtworzenie całego kanału przez granice materiałów i przełączenie przy fizycznej utracie łącza. Ten test kosztuje 0 zł nowych wydatków. Nie kontaktuje się z AWS.

## Procedura

Po instalacji zgodnej z README, z FFmpeg zawierającym lavfi, drawtext, libx264 oraz AAC, w katalogu głównym uruchom

```sh
node --test infra/fast/playout*.test.mjs
node infra/fast/playout-proof.mjs
```

Drugie polecenie zajmuje około 3,5 minuty. Tworzy lokalną, syntetyczną ramówkę testową 101 kolejnych odcinków na przemian VOD i studio. Plan zatwierdza ta sama funkcja co w edytorze. Po starcie proces działa wyłącznie na lokalnej kopii. W próbie automatycznej źródła przypisane są na stałe do torów A i B, co umożliwia niezależne sprawdzenie obu obrazów w tym samym czasie.

Proces wypisuje katalog prywatny pod `.local`. Zawiera on `plan.json` z wersją ramówki oraz podkatalogi `r1a`, `r1b`, `r2a`, `r2b`. W każdym pozostają nagranie `index.m3u8` z plikami TS, dziennik `events.json` oraz oś PTS `packets.csv` z numerem strumienia, PTS i długością w jednostkach 1/90000 s. Po pozytywnym sprawdzeniu powstaje `verification.json`. Nie udostępniaj surowych nagrań ani dzienników poza lokalnym środowiskiem.

Pole `source` to wybrane wejście A/B lub zastępcza plansza. W pozycji `kind=vod` wybór A lub B nie zmienia odtwarzanego pliku VOD. Weryfikacja 100 zmian wymaga wyłącznie zaplanowanych wejść. Każda plansza powoduje odrzucenie wyniku.

Pierwsza klatka ma PTS 90000 i odpowiada pierwszemu EXT-X-PROGRAM-DATE-TIME. Sprawdzamy każdy krok wideo 3750 i audio 1920, liczbę pakietów, pełne dekodowanie obrazu i dźwięku oraz kolor każdej klatki. AAC ma 1024 próbki na ramkę, więc granice kolejnych dwóch sekund zaokrąglamy na jednej wspólnej osi 48 kHz. Znacznik nieciągłości TS i HLS sygnalizuje restart liczników transportowych przy każdym niezależnym kodowaniu. Dziennik porównuje UTC publikacji lokalnego manifestu z planem z tolerancją 2 s. Opóźnienie po stronie odbiornika i synchronizacja fizycznych zegarów to osobne pomiary.

## Podgląd operatora

Na lokalnym serwerze PP TV zatwierdź ramówkę obejmującą obecną chwilę albo rozpoczynającą się w ciągu minuty. Uruchom emisję na stronie /broadcast. POST /playout/start odczytuje zatwierdzoną wersję z dysku, sprawdza jej skrót i zaczyna na następnej pełnej granicy segmentu. Polecenia sterowania działają przez wspólny moduł control. GET /playout/status pokazuje ostatnią kompletną grupę czterech zdarzeń. Manifest pierwszego toru jest pod /playout/r1a/index.m3u8. Każdy start zachowuje osobny katalog w `.local/pp-tv`. Serwer pokazuje ostatnie uruchomienie. Próba trwa do 120 sekund lub do końca zatwierdzonego okna. Biblioteka dopuszcza do 360 segmentów na próbę.

## Granice wyniku

Cztery kodowania H.264 320×180, 24 kl./s z mono AAC działają na jednym hoście. Oddzielne procesy lavfi odświeżają próbki A i B na każdej granicy. Studio A ma czerwone tło, B żółte, plansza szare. Wszystkie pozycje VOD używają tej samej niebieskiej dwusekundowej próbki w pętli. Nie sprawdzono prawdziwego ingestu, niezależnych łączy, pełnych materiałów ABR, wielogodzinnej stabilności, transferu archiwum ani odtwarzania po awarii hosta. Wynik nie zamyka wymogu 72 h ani odbioru B1.

Przy S pozycjach harmonogramu i N segmentach przygotowanie i przejście planu zajmuje O(S + N). Kodowanie ma stały koszt na segment dla ustalonych profili. Atomowe zastąpienie rosnących manifestów i dzienników wymaga łącznie O(N²) bajtów zapisu metadanych. Pamięć wynosi O(S + N). Dłuższa emisja wymaga okna przesuwnego, przyrostowego archiwum, kontroli przestrzeni i rotacji dzienników.
