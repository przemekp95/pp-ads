# SCTE-35 w lokalnym profilu HLS

Moduł [scte.mjs](../infra/fast/scte.mjs) przyjmuje pełną sekcję binarną splice_info_section od bajtu tabeli 0xFC do CRC-32/MPEG-2. Warstwa transportowa odpowiada za wybranie PID i złożenie sekcji z pakietów TS. Do przypisania czasu UTC potrzebna jest kotwica zegara programu. Sama sekcja zawiera czas w taktach 90 kHz.

## Obsługiwany profil

- `encodeCue` koduje numeryczny identyfikator 32-bitowy, typ `splice_insert` lub `time_signal`, kierunek OUT albo IN, 33-bitowy PTS i długość. OUT wymaga dodatniej długości poniżej jednego obrotu PTS. Dla IN podaj zero.
- Obie komendy zawierają deskryptor segmentacji CUEI typu 0x34 lub 0x35 bez UPID. To początek i koniec możliwości wstawienia reklamy przez dostawcę. Dla `splice_insert` włączony jest czas programu, a OUT zawiera długość z automatycznym powrotem.
- `decodeCue` uwzględnia pts_adjustment modulo 2³³ i zwraca czas efektywny. Akceptuje również `splice_insert` bez deskryptora. Jeżeli występują obie reprezentacje zdarzenia, musi zgadzać się kierunek, ID i długość. Dekoder odrzuca m.in. szyfrowanie, anulowanie, brak jawnego PTS, nieobsługiwane deskryptory, błędne długości i CRC. Nie interpretuje pozostałych pól jako decyzji reklamowych.

## Odwzorowanie

`dateRange({out, inside, startMs, endMs})` zwraca pojedynczy wiersz EXT-X-DATERANGE. ID łączy numer zdarzenia i początek w milisekundach UTC. Ten sam numer może wystąpić ponownie w innym oknie. Manifest powinien zawierać EXT-X-PROGRAM-DATE-TIME powiązany z tym samym zegarem. Pola SCTE35-OUT i SCTE35-IN przenoszą oryginalne sekcje szesnastkowo, razem z CRC.

Na początku znane są START-DATE i PLANNED-DURATION. Po ustaleniu końca podaj endMs, aby dodać END-DATE i DURATION. Para z IN wymaga tej samej komendy i ID oraz zgodności różnicy PTS z odstępem UTC z dokładnością do taktu. W pilocie używamy granic segmentów w pełnych sekundach. Przy braku IN można zamknąć okno wcześniej albo zgodnie z planem, bez wytwarzania fikcyjnego sygnału. Czas rzeczywisty nie może przekroczyć zadeklarowanego. Korelacja powtórek z torów A/B i decyzja o przerwaniu emisji należą do warstwy korzystającej z modułu.

## Weryfikacja

```sh
node --test infra/fast/scte.test.mjs
node infra/fast/scte-gstreamer.mjs
```

Pierwszy test działa z samym Node. Sprawdza też wszystkie pojedyncze zmiany bitu i skrócenia dwóch sekcji OUT, przekroczenie granicy PTS, niezgodne sygnały z poprawnym CRC i dwa wektory niezależnego kodera. Drugie polecenie to opcjonalna próba lokalna z Pythonem 3 i biblioteką libgstmpegts-1.0.so.0. Na Linuksie x86-64 GStreamer 1.28.2 przyjął cztery sekcje obu typów. Jego funkcje splice_out_new i splice_in_new oraz section_packetize dostarczyły dodatkowo dwie sekcje splice_insert dla zdarzenia 123 na PID 0x123, z PTS 90000 i 990000. Obie odczytano zgodnie z wartościami wejściowymi.

To próba na syntetycznych sekcjach. Odbiór rzeczywistego strumienia transportowego wymaga osobnego sprawdzenia sygnalizacji PMT, działania enkodera, przełączenia źródeł i zgodności z docelowym odtwarzaczem.

## Zegar programu i korelacja A/B

`compileBreaks` rekonstruuje zarejestrowane okno do 24 godzin i maksymalnie 200 000 sekcji. Oba wejścia mają wspólne odniesienie UTC i PTS pierwszego segmentu. Jedna sekunda to 90 000 taktów. Okno jest krótsze niż pełny cykl 33-bitowego PTS. Warunkiem użycia jest wyodrębnienie próbek z jednego okna bez zmiany epoki lub resetu enkodera. Nie należy łączyć niezależnych zegarów bez ich uprzedniej synchronizacji.

- Segment ma 2 s. Niedopasowane czasy, uszkodzone sekcje, spóźnione markery i podmiany poza oknem nie przesuwają programu.
- Zgodne OUT w tej samej chwili otwierają jedną przerwę. Sprzeczne ID, typ lub czas trwania pozostawiają czysty program. Kolejny OUT w obrębie przerwy nie wydłuża jej.
- IN musi odpowiadać typem i ID. Może skrócić okno. Przy braku IN koniec wyznacza czas zadeklarowany przez OUT. Przerwy powyżej 120 s są odrzucane. To limit lokalnego profilu.
- Test odtwarza zarejestrowane zdarzenia w kolejności PTS, uwzględniając czas nadejścia. Nie mierzy opóźnienia nadawcy w czasie rzeczywistym.

## Próba tysiąca przerw

Po utworzeniu prywatnego katalogu `.local` uruchom `PP_BREAK_EVIDENCE=1 node --test infra/fast/breaks-matrix.test.mjs`. Sprawdź matrix.json w wypisanym katalogu. Z 1000 par OUT oczekujemy 1000 przerw mimo 200 dodatkowych spóźnionych kopii. W 250 przypadkach brakuje IN. W cyklu pięciu decyzji występują pełny spot, krótszy spot, spot za długi, brak odpowiedzi i ponowne wypełnienie.

Wynik oczekiwany to 2400 dwusekundowych segmentów reklamowych, 2600 segmentów planszy oraz 600 unikalnych wpisów w symulacji jednej sesji. Test weryfikuje powrót do programu po każdej przerwie. Symuluje niedostępność Ads pustą decyzją i przekazuje zdarzenia klatek bez dekodowania. [Oddzielny test FFmpeg](live-ads.md) dekoduje cztery przerwy. [Próby archiwum](archive.md) oraz [odtwarzania](replay.md) używają odrębnych czystych materiałów.
