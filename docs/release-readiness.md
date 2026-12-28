# Kontrola kompletności przed decyzją #73

Zapisz świeży stan GitHuba w prywatnym katalogu i sprawdź wersję kandydata z czystego katalogu roboczego.

```sh
gh issue list --repo przemekp95/pp-ads --state all --limit 300 --json number,state,stateReason > .local/status.json
node scripts/release-readiness.mjs .local/status.json
node --test tests/release-readiness.test.mjs
```

Dla wersji b35f122 na 89 zgłoszeniach wynik to NO-GO (kod 2). Bezpośrednio przed #68 brakuje #67, #60, #80 i #142. Zamknięcie #61 nie zastępuje niezależnych sond. Również #68–72 pozostają otwarte. Brak pliku protokołu oznacza brak dostarczonych dowodów, a nie ocenę istniejących prac jako błędnych.

Drugi opcjonalny argument to ścieżka do prywatnego JSON protokołu. Pole `revision` zawiera pełny Git SHA kandydata, `pilotPath` i `currentPath` identyfikują zatwierdzoną i bieżącą wersję krytycznej ścieżki emisji. Ich różnica wymaga ponownego pilota. Pole `days` liczy kolejne dni obserwacji w SLO. Liczby otwartych problemów `openHigh`, `openCritical` oraz różnica `deltaGrosz` muszą być zerowe. Dla każdego z [wymaganych wpisów](../scripts/release-readiness.mjs) obiekt `records` musi mieć wpis z potwierdzeniem `passed`, właścicielem `owner` i odnośnikiem do dowodu `ref`. Obejmuje to 16 etapów, U1–U7, załączniki oraz decyzje z §9 planu.

Narzędzie pokazuje numery zależności i brakujące pola. Właściciel wydania deleguje uzupełnienia do odpowiedzialnych za etap i ponawia kontrolę. Weryfikuj źródło, datę, treść, uprawnienia podpisujących i tożsamość wersji oddzielnie. Narzędzie ufa dostarczonym danym i nie weryfikuje podpisów ani zawartości załączników. Nawet przy pełnym zestawie zwraca jedynie REVIEW_ONLY. Nie uruchamia wdrożenia, nie otwiera ruchu i nie daje zgody na sprzedaż.
