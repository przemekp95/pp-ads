# A2.4 · Sygnały odtwarzacza w lokalnym demo

Nowe odtwarzacze proszą o podpisaną przerwę z polem `context.evidence` równym
`csai` albo `ssai`. W SSAI podpis obejmuje także początek sesji, przesunięcie
przerwy na osi i termin ważności. `ad_choice` wiąże podpis z decyzją. Wybrana
reklama ma jedną rezerwację w `ad_hold`. Brak wypełnienia nie daje prawa
do złożenia sygnału rozliczeniowego.

## Kontrakt i kolejność

- Klient przesyła `{context,signature,event}` metodą POST pod
  `/api/v1/decisions/confirm` dla `first-frame`, pod `/complete` względem
  tego samego prefiksu dla `complete`, a pod `/events` dla pozostałych
  zdarzeń. Ponowienie zachowuje całą kopertę, w tym UUID i czas.
- Obiekt `event` zawiera `id`, `type`, `source` (player lub server),
  `mode`, `atMs` (epoka UTC), `mediaMs` (czas względem początku spotu),
  `frames` (licznik przedstawionych klatek) i `automated`. Źródłem czasu
  filmu i licznika jest callback przeglądarki. W lokalnym materiale spot ma 10 s.
- Manifest, prefetch, segment, błąd, kliknięcie, start, kwartyle i koniec
  nigdy nie wywołują obciążenia. Sygnał serwera, wykryta automatyzacja,
  niezgodność trybu, brak klatek, czas poza oknem i niedozwolona kolejność
  trafiają do uzgodnienia jako `review`. Niepoprawny podpis daje 403.
  Spóźniony sygnał można uwierzytelnić do 24 h po terminie dla uzgodnienia.
- Pierwsza klatka i start muszą przypadać na pierwszą sekundę spotu.
  Dopuszczalny zegar klienta wyprzedza zegar Oracle o maksymalnie sekundę,
  opóźnienie wynosi najwyżej 15 s. Granica rezerwacji pozostaje otwarta
  z prawej. Oracle i zegar gracza muszą potwierdzić
  nadejście podpisanego początku przerwy SSAI. Kwartyle i zakończenie
  wymagają startu oraz pozycji w filmie
  dochodzącej do odpowiedniego progu z tolerancją 250 ms. Czas, licznik klatek i kolejność
  przyjętych kwartyli oraz końca muszą rosnąć. Kontrola upływu czasu
  uwzględnia do 1 s opóźnienia pierwszej klatki i 250 ms tolerancji próbki.
  Dopuszczalna prędkość wynosi 1×. Dla oznaczonego sygnału WebDriver
  w jawnym trybie prób lokalnych wynosi maksymalnie 8×.
- Weryfikacja korzysta z podpisu przerwy. Klient sam zgłasza metadane klatki
  i wartość WebDriver. Nie stanowi to niezależnego pomiaru widoczności ani
  zabezpieczenia przed klientem fałszującym własne sygnały. Wyłącznie dla
  syntetycznych testów Playwright serwer Ads pozwala na WebDriver przy
  `PP_PROFILE=local` i `PP_ALLOW_SYNTHETIC_PLAYER=1`. Dawny profil bez
  `evidence` zachowuje starszy kontrakt testów obciążenia i demo. Ocena
  pierwszej klatki dotyczy tylko nowego profilu.

## Trwałość i odtworzenie próby

Wspólna blokada kampanii porządkuje potwierdzenie, zwolnienie i wygaśnięcie.
W jednej transakcji Oracle powstają zapis zdarzenia, zmiana rezerwacji, wpis
księgi i zdarzenia outbox. Konflikt UUID z inną treścią zwraca 409.
Wystąpienie jest globalnie unikalne, a podpis ogranicza wydawcę do PP Stream.
Unikalność zaakceptowanej pary wystąpienie–typ obowiązuje niezależnie od źródła.
Dodatkowy identyfikator tego samego sygnału pozostawia ślad `duplicate`.
Usunięcie lub ignorowanie pola `evidence` unieważnia podpis nowej przerwy.

Po `npm run build` uruchom `node tests/billing-oracle.mjs` na hoście
z obsługą izolowanej bazy RAM. Próba tworzy syntetyczne dane i wysyła żądania
HTTP. Zestawia przyjęte sygnały z Oracle oraz sprawdza duplikaty, zmienioną
treść pod tym samym ID, wyścig z wygaśnięciem i zwolnienie przed zgłoszeniem.
Do kontroli obliczeń z metadanych i odrzuceń służy
`node --import tsx --test tests/billing.test.ts`. Próba Oracle korzysta
z jawnie skonstruowanych sygnałów. Obserwacja prawdziwych callbacków wymaga
osobnej próby odtwarzacza.
