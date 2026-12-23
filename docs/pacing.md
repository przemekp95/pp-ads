# Tempo emisji • A1

Uruchom `node_modules/.bin/tsx --test tests/pacing.test.ts`. W symulacji każda przyjęta emisja zużywa środki od razu. Przy 600 okazjach na godzinę (ziarno 13, losowanie w kolejnych przedziałach 6 s) plan wynosi 100 emisji/h po 20 000 mikro-PLN. Test porównuje każdą godzinę z tolerancją 5 emisji i każdą decyzję z limitem wyprzedzenia oraz budżetem. Doby w Europe/Warsaw obejmują 29 marca i 25 października 2026 r., odpowiednio 2300 i 2500 emisji.

## Niedobór ruchu

Wykres narastający z testu „shortage chart”. Jedna okazja co 20 ms przy cenie 100 mikro-PLN. Każdy znak oznacza 1000 mikro-PLN. Pomiar przed kolejną decyzją.

```text
czas ms   plan          wykonanie    prognoza końcowa
      0                              brak próbki
    200   ██            █             5000  ALERT
    400   ████          ██            5000  ALERT
    600   ██████        ███           5000  ALERT
    800   ████████      ████          5000  ALERT
   1000   ██████████    █████         5000  niedobór 50%
```

Prognoza liniowo przedłuża średnie tempo od startu lub wznowienia. Na początku przyjmuje budżet jako plan, bez alertu. Po pierwszej próbce wynik poniżej budżetu ustawia `underdelivery`. Krótkie okna i wygasające rezerwacje mogą zniekształcać sygnał. Prognoza opisuje wykorzystanie środków, nie przychód.

## Kontrakt integracyjny

W transakcji po sprawdzeniu aktywności kampanii podać wydatki wraz z otwartymi rezerwacjami. Przy wznowieniu utrwalić razem moment UTC w ms i wykorzystanie środków. Przeliczać pozostały budżet liniowo do wyłącznego końca kampanii, bez kumulacji puli z pauzy. Decyzja dopuszcza wyprzedzenie najwyżej o koszt jednej emisji. Wygasłe rezerwacje zwalniają środki. Kod obliczeniowy nie utrwala danych ani nie wysyła powiadomień.

W ścieżce decyzji zapis AD_CURVE należy do transakcji startu lub wznowienia kampanii równomiernej. Sprawdź prognozę dla jednej aktywnej kampanii po zbudowaniu aplikacji poleceniem `PP_PROFILE=local node --env-file=.local/db.env scripts/forecast.mjs UUID_KAMPANII`. Polecenie czyta jedną migawkę Oracle, wypisuje wartości w mikro-PLN i ostrzeżenie o niedoborze. Jest to kontrola na żądanie. Nie uruchamia usługi powiadomień. Prognoza zawiera aktywne rezerwacje, więc do wygaszenia mogą zawyżać wykonanie.
