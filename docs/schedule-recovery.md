# Odtworzenie ramówki PP TV przed emisją

Procedura lokalna dla [#67](https://github.com/przemekp95/pp-ads/issues/67) dotyczy jednego procesu FAST i syntetycznego katalogu z [pilota ramówki](schedule.md). Publikuje ponownie pełny zatwierdzony cykl z oryginalnym czasem UTC. Nie przesuwa daty na dziś, nie odtwarza późniejszych wydłużeń live i nie cofa pliku historii. Jeżeli data nie odpowiada planowanej emisji, przygotuj i zatwierdź nowy plan.

1. Przed startem toru odczytaj GET `/schedule/state` i GET `/schedule/audit` z tego samego lokalnego serwera. Porównaj `revision` stanu z ostatnim wpisem. Przy rozbieżności pobierz oba ponownie.
2. W historii znajdź wcześniejszy wpis z pełnym `draft`. Sprawdź jego datę, kolejność i długości pozycji oraz powód zatwierdzenia. Wybierz `revision` tego wpisu. Sam wpis wydłużenia z `id` i `seconds` nie zawiera cyklu.
3. Z tego samego origin wyślij POST `/schedule/state` z nagłówkiem `Content-Type: application/json`. W poniższym wzorze podstaw oba odczytane skróty i rzeczywisty powód do 160 znaków.

```json
{
  "revision": "<bieżąca rewizja>",
  "restoreRevision": "<rewizja wybranego cyklu>",
  "reason": "Próba powrotu do zatwierdzonego układu Studio"
}
```

4. Po 200 porównaj nową rewizję w odpowiedzi, stanie, planie, EPG i ostatnim wpisie historii. Powinna różnić się od obu przesłanych. Sprawdź, czy `previous` wskazuje zastąpioną rewizję, `restoreRevision` wskazuje źródło, a wcześniejsza historia pozostała bez zmian. Porównaj czasy i materiały z zatwierdzonym tygodniem. Po utracie odpowiedzi najpierw sprawdź stan i historię.
5. Przy 409 sprawdź emisję i bieżący stan. Nie ponawiaj automatycznie po zmianie wersji. Podczas emisji zmiana pozostaje zablokowana. Przy 422 sprawdź wybór pełnego cyklu, powód, zgodność skrótu z obecnym katalogiem i minimalne 10 sekund każdej pozycji. Nie edytuj ręcznie historii. Jeżeli dowody się różnią, wstrzymaj start toru i zgłoś problem realizatorowi.

## Dowód i granice próby

Na bazie `7ba6c2a33ef00c478449bec528c87ccfbfa9e0b4` z lokalnymi zmianami, Linux i Node 24.22.3, `node --test infra/fast/schedule.test.mjs` zaliczył 6 testów. Dwie nowe próby używają katalogów tymczasowych. Pierwsza wywołuje funkcję obsługi HTTP bez serwera, porównuje wszystkie pozycje tygodnia, historię i odrzucenie ponownego zapisu starą rewizją. Druga sprawdza odrzucenie krótkiego cyklu wewnętrznego i zmienionego wpisu źródłowego.

Skrót pozwala wykryć niespójny plan. Historia jest lokalna, bez niezależnego podpisu i bez ochrony przed równoległym zapisem z wielu procesów. Próba nie obejmuje wycofania obrazu, routingu, księgi ani powiadomień płatniczych. Nie mierzy eskalacji P1 lub godziny stabilności i nie stanowi zgody na pilota.
