# Wynik próby lokalnej • 23.12.2026

**Bramka #62 niezaliczona.** Izolowane archiwum f2a850a, jedna kampania, Oracle Free, syntetyczny film i spoty, bez CDN. Próba poprzedza poprawki federacji i SIGTERM. Dwa generatory na tym samym hoście, każdy po 4 cykle/s. Okno wspólne 7099 s. Czas decyzji w ms, najbliższa ranga w górę z próbek. Jedna iteracja obejmuje kontekst Stream, decyzję i zwolnienie. Szczegóły w [procedurze](load-d15.md).

| Generator | Czas s | Próbki decyzji/s | p50 | p95 | p99 | max | Błędy |
|---|---:|---:|---:|---:|---:|---:|---|
| k6 | 7200 | 3,998 | 14,4 | 158,5 | 426,1 | 2001,1 | 37 z 86 330 HTTP, 13 pominiętych iteracji |
| JMeter | 7199,394 | 3,989 | 19,1 | 159,6 | 358,2 | 1979,2 | 24 z 28 742 cykli |
| Cel | 7200 | 4 każdy | — | ≤150 | ≤300 | ≤400 | 0 |

k6 wykonał 28 788 iteracji. 34 błędy dotyczyły decyzji, 3 zwolnienia. JMeter zapisał czas decyzji wyłącznie w 28 718 udanych cyklach. Kod wyjścia JMeter 0 nie świadczy o powodzeniu żądań. Nadzorca sesji k6 zwrócił 143, odnotowane ręcznie w run.status po potwierdzeniu kompletnego pliku summary.json, końca serii i komunikatu o przekroczeniu progów. Nie jest to kod wyjścia samego k6. RSS z 240 próbek co 30 s dla Ads wzrósł ze 132 568 do 217 008 KiB (szczyt 222 764), Stream ze 152 412 do 125 088 KiB (szczyt 153 304). Brakuje analizy po wygaszeniu ruchu do rozpoznania wycieku.

## HLS i Oracle

172 seanse po 42 s w dwóch seriach, 3612 segmentów, 173 376 klatek, brak zgłoszonych zatrzymań i opuszczonych klatek. Start p95 296 ms, p99 729 ms. Seans 36 miał cztery odpowiedzi zamiast trzech. Pierwsza seria zakończyła się błędem asercji. Od seansu 37 osobna próba diagnostyczna sprawdzała identyfikator wystąpienia i deduplikację. W seansie 42 rozpoznała dodatkową odpowiedź bez drugiego obciążenia. Najdłuższa przerwa między wpisami emisji w Oracle wyniosła 84,33 s. Brak dowodu ciągłości. 513 potwierdzeń z poprawnych seansów w logu klienta. Dla 36. seansu nie zachowano dowodu tożsamości powtórzenia.

Przed testem stopniowanym Oracle wykazał 528 wpisów spent (12 bazowych + 516 nowych) o sumie 10 560 000 mikro-PLN, 57 582 released bez obciążenia i 51 wygasłych held bez rozliczenia. Brak rozbieżności kwot w zamkniętych rekordach. Bramka wymaga również braku otwartych pozycji i kompletu odpowiedzi. Wygasłe wpisy nie blokują już budżetu, lecz wciąż są oznaczone held. Brakuje przypisania każdej takiej pozycji do generatora. Nie wolno ich automatycznie uznać za udane zwolnienia.

## Dalsza diagnostyka

W sesjach Oracle widoczne były oczekiwania log file sync i enq TX row lock contention. Plan raportu pod blokadą kampanii nadal zawierał pełny odczyt AD_HOLD i wyszukiwanie po kluczu AD_SETTLEMENT. Sprawdzić czas przetrzymywania blokady, liczbę odczytów i aktualność statystyk przy rosnącej historii. Porównać jedną kampanię z wieloma. Osobno zbadać odzyskiwanie i jawne zamykanie wygasłych rezerwacji z zachowaniem idempotencji. Bez zmiany trwałości COMMIT i progów. Po poprawkach powtórzyć całą serię od zera.

## Krótkie stopnie po próbie

Na tej samej historii już bez JMeter i HLS uruchomiono po 30 sekund k6 z 24 wstępnie przydzielonymi VU i stałym napływem. Poziomy 1 i 2 cykle/s zaliczone (30 i 61 iteracji, p95 26,9 i 26,6 ms). Przy 4 cyklach/s w dwóch próbach po 121 iteracji odnotowano 1 i 3 błędy EOF podczas pobierania kontekstu Stream. P95 samych decyzji 25,6 i 26,4 ms. Zatrzymano eskalację po błędzie. 2 cykle/s to najwyższy zaliczony stopień tej serii. Maksymalna przepustowość, stabilność przez wiele godzin na niższym poziomie i liczba widzów pozostają nieustalone.
