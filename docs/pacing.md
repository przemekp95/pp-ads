# Tempo emisji • A1

Uruchom `node_modules/.bin/tsx --test tests/pacing.test.ts`. W symulacji każda przyjęta emisja zużywa środki od razu. Przy 600 okazjach na godzinę (ziarno 13, losowanie w kolejnych przedziałach 6 s) plan wynosi 100 emisji/h po 20 000 mikro-PLN. Test porównuje każdą godzinę z tolerancją 5 emisji i każdą decyzję z limitem wyprzedzenia oraz budżetem. Doby w Europe/Warsaw obejmują 29 marca i 25 października 2026 r., odpowiednio 2300 i 2500 emisji.

## Pauza podczas doby ze zmianą czasu

Uruchom `node_modules/.bin/tsx --test tests/rank.test.ts`. W drugiej symulacji
`rank` otrzymuje jedną okazję na minutę, każdą w osobnej sesji. Koszt emisji
wynosi 1000 mikro-PLN. Limit dzienny jest równy budżetowi. Kolejne godziny
UTC liczymy od północy w Warszawie, więc jesienią obie godziny 02:00
liczą się osobno. Po czterech godzinach i 40 emisjach kampania staje na trzy
godziny. Po wznowieniu do końca dnia pozostaje 190 emisji na 16 godzin
w marcu oraz 210 na 18 godzin w październiku.

Wykres godzinowy pokazuje plan i wykonanie w emisjach. Każdy znak wykonania
odpowiada jednej godzinie. Kropka oznacza 0, A oznacza 10, B oznacza 11,
C oznacza 12.

```text
Doba   Plan na godzinę                 Wykonanie godzinowe          Suma
23 h   10 × 4   0 × 3   11,875 × 16    AAAA ... CCCCCC B CCCCCCC B C    230
25 h   10 × 4   0 × 3   11⅔    × 18    AAAA ... CCB CCB CCB CCB CCB CCB 250
```

W obu dobach przez pierwsze dwie okazje po wznowieniu przeszła jedna emisja.
Odchylenie w każdej godzinie było mniejsze od jednej emisji. Test sprawdza
po każdej decyzji wyprzedzenie względem planu i twardy limit budżetu.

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

## Wygaśnięcie rezerwacji po wznowieniu

Po `npm run media` i `npm run build` uruchom `node tests/reservations.mjs --isolated`
na lokalnym Dockerze z obrazem Oracle Free wskazanym w `infra/federation/oracle.mjs`.
Test zapisuje krzywą w Oracle i odczytuje prognozę dla dwóch chwil UTC
wokół terminu wygaśnięcia jednej niepotwierdzonej rezerwacji.
Kwoty w mikro-PLN.

| Chwila | Plan | Wykorzystanie | Prognoza końcowa | Alert |
|---|---:|---:|---:|---|
| 1 ms przed wygaśnięciem | 20 010 | 20 010 | 20 010 | nie |
| Z chwilą wygaśnięcia | 20 010 | 0 | 0 | tak |

Kiedy wykorzystanie po wznowieniu spada poniżej zapisanej podstawy,
prognoza przyjmuje bieżące wykorzystanie i zerowy dalszy przyrost.
Podstawa planu pozostaje bez zmian.

## Kontrakt integracyjny

W transakcji po sprawdzeniu aktywności kampanii podać wydatki wraz z otwartymi rezerwacjami. Przy wznowieniu utrwalić razem moment UTC w ms i wykorzystanie środków. Przeliczać pozostały budżet liniowo do wyłącznego końca kampanii, bez kumulacji puli z pauzy. Decyzja dopuszcza wyprzedzenie najwyżej o koszt jednej emisji. Wygasłe rezerwacje zwalniają środki. Kod obliczeniowy nie utrwala danych ani nie wysyła powiadomień.

W ścieżce decyzji zapis AD_CURVE należy do transakcji startu lub wznowienia kampanii równomiernej. Sprawdź prognozę dla jednej aktywnej kampanii po zbudowaniu aplikacji poleceniem `PP_PROFILE=local node --env-file=.local/db.env scripts/forecast.mjs UUID_KAMPANII`. Polecenie czyta jedną migawkę Oracle, wypisuje wartości w mikro-PLN i ostrzeżenie o niedoborze. Jest to kontrola na żądanie. Nie uruchamia usługi powiadomień. Prognoza zawiera aktywne rezerwacje, więc do wygaszenia mogą zawyżać wykonanie.
