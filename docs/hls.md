# Lokalny SSAI VOD

Po instalacji zależności wykonaj `npm run media` i `node --import tsx --test tests/hls.mjs`. Wymagany Linux z dostępnymi przestrzeniami nazw użytkownika, bwrap, prlimit, FFmpeg (libx264 i libvpx-vp9) i ffprobe. Test koduje dwie różne kreacje i sprawdza odczyt 1008 klatek w 42 s oraz zachowanie wszystkich segmentów filmu bez wypełnienia i przy wadliwej kreacji.

PP Stream bierze pierwsze 12 s syntetycznej Orbity. Na podstawie przekazanych bajtów reklam składa playlistę VOD z przerwami przed filmem, po 6 s filmu i na końcu. Lokalny profil przycina każdą kreację do 10 s. Stosować wyłącznie spoty testowe do 10 s. Jeden wariant bez dźwięku, H.264 960×540, 24 kl./s, MPEG-TS, GOP 48, odrębne osie czasu rozdzielone EXT-X-DISCONTINUITY. Zakresy breaks podano w sekundach na osi całego seansu. Pobranie segmentu nie potwierdza emisji.

Kodowanie odbywa się przy pierwszym użyciu w izolacji bwrap, najwyżej dwa procesy jednocześnie. W pamięci jednego procesu pozostaje do dziewięciu materiałów łącznie z filmem. Nowa kreacja przy braku miejsca lub błędzie kodowania jest pomijana. Po restarcie trzeba pobrać nową playlistę. Ten wariant nie zapewnia współdzielonego magazynu dla wielu replik, ABR ani trwałości sesji.
