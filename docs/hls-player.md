# Odtwarzanie SSAI w profilu lokalnym

W widoku `#hls` wybierz **Odtwórz**. PP Stream zwraca listę segmentów i pozycje reklam. Odtwarzacz pokazuje aktualny fragment oraz odpowiedzi dotyczące rozliczenia. Zmiana kampanii wymaga nowej sesji.

W Chromium używamy [hls.js](https://github.com/video-dev/hls.js/releases) 1.7.5 (Apache-2.0, bez dodatkowych zależności wykonawczych). Biblioteka ładowana na żądanie obsługuje MPEG-TS i nieciągłości przez MediaSource. Można ją zastąpić klientem tego samego manifestu po ponownym sprawdzeniu zgodności osi czasu. Przy braku obsługi lub błędzie krytycznym odtwarzacz rozpoczyna lokalny film WebM od początku. To nie zapewnia płynnego wznowienia po awarii dekodera.

Przy wznowieniu i przed potwierdzeniem klatki odtwarzacz sprawdza najwcześniejszy termin wygaśnięcia decyzji według zegara klienta. Po upływie terminu przełącza się na pełny lokalny film WebM bez reklam. Od pozycji w HLS odejmuje czas reklam poprzedzających tę pozycję i zleca zwolnienie niepotwierdzonych rezerwacji. Stan rozliczeń rozstrzyga serwer. Test przeglądarkowy przesuwa zegar po pauzie na 13. sekundzie HLS i sprawdza powrót do filmu od 3. sekundy, po odjęciu 10 sekund pre-rolla.

Pomiar zakłada zgodność czasów segmentów z osią prezentacji krótkiego, niemego profilu FFmpeg. Pierwsza zgłoszona przez przeglądarkę klatka w przedziale reklamy podczas odtwarzania uruchamia potwierdzenie. Po awarii żądanie jest ponawiane raz z tym samym podpisem. Koniec sesji zwalnia pominięte rezerwacje. Po nagłym zamknięciu karty konieczne jest wygaszenie ich po stronie serwera. Ten sygnał nie zabezpiecza przed manipulacją klientem.

Po przygotowaniu syntetycznych mediów przez `npm run media` uruchom `node tests/hls-player.mjs`. Test korzysta z Chromium, FFmpeg i segmentów PP Stream. Playwright zastępuje odpowiedzi API, gubi pierwszą odpowiedź i sprawdza kolejność prób. Test nie potwierdza księgowania Oracle ani niezawodności usług. Testy granic przerw i przewijania wchodzą w `npm test`.
