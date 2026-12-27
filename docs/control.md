# Reżyserka PP TV · B1.3

W lokalnej usłudze PP TV otwórz [ramówkę](http://127.0.0.1:18921/schedule),
zatwierdź plan z pozycją „Studio”, a następnie rozpocznij [emisję próbną](http://127.0.0.1:18921/broadcast).
W [reżyserce](http://127.0.0.1:18921/control) porównaj oba wejścia,
wybierz wejście A lub B albo włącz planszę. Zmiana obowiązuje od najbliższego
wyboru segmentu. Przy pozycji VOD planowany film ma pierwszeństwo przed
wejściami live. Plansza zastępuje także film. Podglądy to ostatnie dwusekundowe
próbki wejściowe z dźwiękiem, domyślnie wyciszone. Wybrany sygnał sprawdzaj
osobno na wyjściu emisji.

Profile źródeł są lokalne. Plansza z przesuwanym napisem i sygnałem 220 Hz
powstaje z filtrów FFmpeg bez zewnętrznych materiałów. Ten sam zapętlony
materiał obejmuje wszystkie terytoria symulacji. Brak licencji zewnętrznych
i dystrybucji poza komputerem. Host i Origin ograniczają sterowanie do
lokalnego serwera. Numer wersji chroni operatora przed nadpisaniem zmiany
po odświeżeniu stanu. Panel nie uwierzytelnia imiennie obsady dyżuru.

## Alarmy i decyzje

1. **Który sygnał nadaje się do emisji?** Sprawdź bieżący obraz, odsłuch i opis
   pod każdym wejściem. Sonda FFmpeg odrzuca brak strumienia, ciszę poniżej
   −45 dB przez 1,2 s i zamrożenie przy progu −55 dB przez 1,2 s. FFprobe
   mierzy różnicę początkowych PTS obrazu i audio, alarm powyżej 100 ms
   wartości bezwzględnej. Są to progi próbne dla sygnałów ruchomych z ciągłym
   tonem. Nie kwalifikują materiałów z zamierzoną ciszą lub plansz statycznych.
2. **Czy wyjście jest aktualne?** Sprawdź wiek plików manifestów czterech torów
   i dzienniki emisji. Pierwsza próbka poprzedza publikację. Potem brak
   manifestu lub wiek ponad 6 s (trzy segmenty) wymusza planszę. Alarm po
   przerwaniu próbkowania jest wyliczany przy odczycie stanu lub wyborze
   źródła. Gdy stan jest nieaktualny, przerwij ręczne przełączanie i sprawdź
   FFmpeg, dysk oraz proces emisji.
3. **Jak przywrócić program?** Po utracie wejścia automat wybiera sprawne
   drugie wejście. Po utracie obu lub błędzie kodowania wybiera planszę.
   Uszkodzony tor najpierw koduje własny segment zastępczy, kolejne
   segmenty wszystkich torów korzystają z planszy. Po usunięciu przyczyny
   sprawdź odsłuch, obraz i wiek manifestów. Wybierz „Potwierdź powrót”
   na sprawnym wejściu. Przy utrzymującym się alarmie przekaż dziennik
   realizatorowi i obsłudze technicznej. Całkowita utrata procesu, dysku
   lub FFmpeg może uniemożliwić kodowanie także planszy.

Decyzje automatu, operatora i zmiany alarmów trafiają do
`.local/pp-tv/control.jsonl` z czasem UTC oraz identyfikatorem próby.
Panel pokazuje 24 ostatnie wpisy. Zakończenie próby zatrzymuje alarmy,
nowa próba ponownie kwalifikuje wejścia. Po błędzie komunikacji sprawdź
dziennik przed ponowieniem decyzji.

## Próby

- `node --test infra/fast/control.test.mjs` sprawdza próbki ze słyszalnym
  dźwiękiem, ciszą, zamrożeniem, przesunięciem audio, uszkodzonym wejściem,
  zatrzymanymi manifestami, końcem próby i ponownym uruchomieniem.
- `node infra/fast/control-browser.mjs` otwiera izolowany panel w Chromium,
  wymusza opóźniony odczyt i zapis, przełącza wejście z klawiatury, usuwa
  oba wejścia i ręcznie wraca z planszy na ekranie o szerokości 375 px.
  Nagranie WebM, obrazy, segmenty i dziennik pozostają w katalogu
  `.local/control-browser-*`.
- `node infra/fast/control-proof.mjs` prowadzi lokalną emisję w czasie
  rzeczywistym przez 27 segmentów. Trzykrotnie usuwa A, B, oba sygnały
  i wejście jednego toru już po pomiarze, aby spowodować błąd FFmpeg.
  Odczytuje kolor i dźwięk obu sekund każdego segmentu na czterech torach.
  Katalog `.local/control-proof-*` zawiera nagrania HLS, `operator.jsonl`,
  `events.json` dla każdego toru i `trials.json`. Czas liczony jest od
  wstrzyknięcia awarii na granicy segmentu do publikacji ostatniego
  segmentu tej grupy. Bufor odtwarzacza widza i czas dostarczenia przez CDN
  są poza tym pomiarem. Próba nie zastępuje 72 h emisji, fizycznych
  niezależnych regionów ani odbioru operatorskiego.
