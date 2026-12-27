# Niezmienna sesja SSAI HLS w lokalnym profilu A2

Wymagane są syntetyczne materiały z `npm run media`, lokalne usługi Stream i Ads oraz narzędzia z [instrukcji HLS](hls.md). Nowa ścieżka `POST /api/v1/stream/hls` z pustym obiektem JSON używa dwóch wariantów fMP4. Historyczny test `tests/hls.mjs` zachowuje osobną kontrolę MPEG-TS.

## Zasady działania

- Pilot obejmuje 12 sekund Orbity, poniżej limitu 10 minut. Przerwy przypadają przed filmem, po 6 sekundach filmu i po 12 sekundach filmu przed ENDLIST. Dłuższy materiał wymaga oddzielnej kwalifikacji.
- Stream podejmuje decyzje w kolejności emisji. Początek przerwy na osi strumienia to pozycja w filmie plus 10 sekund za każdy wcześniej przyjęty spot. Rezerwacja wygasa 120 sekund po tak wyznaczonym początku, licząc od startu sesji. Przy pełnym wypełnieniu terminy wynoszą 120, 136 i 152 sekundy. Ads weryfikuje podpis i kwalifikację kampanii. Błąd pobrania lub kodowania po wypełnieniu powoduje próbę zwolnienia rezerwacji przed kolejną decyzją.
- Podpis HMAC-SHA256 obejmuje sesję, początek, playlistę główną i zakresy reklam razem z podpisanymi wystąpieniami. Przy przedwczesnym zamknięciu odpowiedzi HTTP serwer podejmuje próbę zwolnienia rezerwacji. Zakończenie zapisu HTTP nie dowodzi odczytu przez klienta. Odtwarzacz zawsze sprawdza podpis w `POST /api/v1/stream/verify`. Pozycję w filmie oblicza przez odjęcie dotychczasowych sekund reklam. Po wygaśnięciu przechodzi do czystego HLS. Pobranie manifestu lub segmentu nie potwierdza emisji.
- Gdy wymagane jest natychmiastowe wycofanie reklam, ustaw `PP_SSAI_IMMEDIATE_WITHDRAWAL=1` przed startem Stream. Blokuje to tworzenie sesji SSAI. Nie można w ten sposób wycofać wcześniej wydanych manifestów.
- Pliki są adresowane sumą SHA-256 w pamięci jednego procesu. Pamięć podręczna mieści dziewięć materiałów źródłowych, maksymalnie dwa kodowania równolegle. Restart wymaga nowej sesji. To lokalny profil jawnych materiałów syntetycznych. Nie obsługuje chronionego katalogu EME.
- Obraz H.264 24 kl./s ma 360p lub 540p, zamknięty GOP 48 klatek i segmenty po 2 sekundy. Audio AAC 48 kHz to sygnały testowe. WebVTT wskazuje film lub reklamę. Przy zmianie źródła wstawiamy DISCONTINUITY i nową MAP dla fMP4. Zmiana jakości zachowuje te same wybory reklam.

## Odtworzenie kontroli

Po instalacji zależności i Chromium wykonaj z głównego katalogu repozytorium

```sh
npm run media
node --import tsx --test tests/ssai.test.ts tests/ssai-completion.test.ts tests/ssai-300.mjs tests/ssai-adaptive.mjs tests/ssai-browser.mjs tests/hls.mjs tests/hls-player.test.ts
```

Test kontrolera generuje 300 sesji, po 100 na każdą pozycję. Zmienia dwie kreacje, porównuje oba warianty z samodzielnymi segmentami filmu i reklam, sprawdza termin, podpis i odmowę po naruszeniu mapy. Raport i przykładowe manifesty zapisuje w prywatnym katalogu `.local/ssai-proof-*`. Adresy segmentów wskazują pamięć testowanego procesu, dlatego ponowne odtwarzanie wymaga powtórzenia testu.

Test pakietów sprawdza przez ffprobe każdą z 42 kombinacji wariantu i segmentu pełnej sesji. Wymaga 48 klatek, początku od klatki kluczowej, zgodnych PTS obu jakości, różnicy początku audio i obrazu do 22 ms oraz znacznika WebVTT w granicy jednej klatki. Test Chromium obserwuje wyświetlone klatki i potwierdzenia. W drugim przebiegu zatrzymuje film po pre-rollu, przesuwa zegar klienta o 160 sekund i wznawia odtwarzanie.

Reklamy i odpowiedzi księgowe są symulowane. Wyniki nie potwierdzają rozliczenia w Oracle, odtwarzania na urządzeniach docelowych ani częstości długich pauz w rzeczywistym ruchu. Użytkownik zatwierdził dla lokalnego pilota próg zero klatek nowych reklam po wygaśnięciu i zero potwierdzeń takich emisji. Obowiązuje powrót do filmu bez reklam. Próg produkcyjny wymaga zatwierdzenia przez właściciela produktu.

## 100 seansów Chromium z Ads, Stream i Oracle

Osobna próba wykorzystuje rzeczywiste API decyzyjne, manifesty, segmenty, odtwarzacz i rozliczenia w jednorazowej bazie Oracle na RAM. Wymaga działającego lokalnego Dockera, obrazu wskazanego przez `infra/federation/oracle.mjs`, Chromium i wygenerowanych mediów. Przygotuj prywatny build i uruchom próbę w katalogu repozytorium.

```sh
node_modules/.bin/vite build apps/admin --outDir ../../.local/ssai-web
node --import tsx tests/ssai-oracle.mjs 100
```

Wspólny skrypt testu CSAI i SSAI przydziela dynamiczne porty pętli zwrotnej. Zmienia adres docelowy lokalnego połączenia Stream → Ads na port próby. Przeglądarka korzysta z prywatnego buildu i stałego tytułu syntetycznej Orbity. Decyzje i potwierdzenia przechodzą przez oba serwery HTTP. Cztery konteksty Chromium odtwarzają materiał z prędkością 4×, przy jawnie włączonej zgodzie na automatyczny odtwarzacz w profilu testowym. To próba funkcjonalna, bez oceny przepustowości ani jakości sieci.

Skrypt zakłada przez API po jednej kampanii syntetycznej na każdą pozycję. Każdy seans musi uzyskać nową sesję, sprawdzić podpis i potwierdzić pierwsze klatki oraz zakończenia trzech różnych wystąpień w kolejności pre, mid i post. Wymagane początki reklam wypadają w sekundach 0, 16 i 32. Kontrola Oracle wymaga 300 odrębnych obciążeń na łącznie 6 000 000 mikro-PLN wartości testowej i po 300 zaakceptowanych zdarzeń każdego rodzaju od pierwszej klatki przez start i trzy kwartyle do końca. Ślad `timeline.json`, odczyt Oracle `ledger.json` i nagranie jednego kontekstu pozostają w nowym prywatnym katalogu `.local/ssai-*`. Skrypt wypisuje lokalizację i wyniki zapytań przed usunięciem jednorazowej bazy.
