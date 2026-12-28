# Raport dzienny A2 • środowisko syntetyczne

Uruchom PP Ads z `REPORT_SIGNING_KEY` zawierającym 64 małe znaki szesnastkowe z generatora losowego. Używaj osobnego klucza. Zachowaj go prywatnie między restartami. Bez klucza eksport zwraca 503. Recenzent w panelu kampanii wybiera dzień w Warszawie, a następnie **Przygotuj CSV**, **Pobierz CSV** oraz **Suma i podpis**. Drugi klient używa GET /api/v1/campaigns/{uuid}/daily/{YYYY-MM-DD} z autoryzacją recenzenta. Otrzymuje tekst CSV i pola sha256, signature, balance, debit, reconciled, eligibleAt. Oblicz SHA-256 i HMAC-SHA256 z dokładnych bajtów UTF-8 CSV z końcowym CRLF. Kluczem HMAC jest tekst klucza. Obie wartości wynikowe mają format hex. Wspólny sekret sprawdza integralność w laboratorium. Nie potwierdza podpisu człowieka.

Raport dotyczy kampanii v1 bieżącej firmy. Stare demo i jego rozliczenia pozostają osobne. Jedno zapytanie SQL porównuje wynik decyzji, rezerwację, zdarzenia i rozliczenie według dnia rezerwacji oraz trybu zaakceptowanego zdarzenia. Wiersz unknown obejmuje m.in. zwolnione rezerwacje bez odtworzenia. Niewypełniona decyzja bez identyfikatora kampanii pozostaje poza sumą kampanii. Klient [U5](u5.md) sprawdza te odmowy po unikalnych ID przerw. Brak uzgodnienia przy otwartej rezerwacji, zdarzeniu wymagającym kontroli albo rozbieżności kwot lub stanów.

Kwoty są całkowite w µPLN. Kolumna expected sumuje wydane rezerwacje, debit sumuje księgę. daily to łączny licznik dnia dla kampanii, balance to bieżący budżet pomniejszony o wszystkie obciążenia. Obie kolumny powtarzają się dla trybów, więc nie sumuj ich ponownie. Bieżące saldo zmienia się także po kolejnych dniach. Zamknięcie zachowuje stan z chwili sporządzenia dokumentu.

## Finanse w izolowanym Oracle

Po kompilacji użyj `node scripts/finance.mjs` dla lokalnego użytkownika PP_DEMO w wydzielonej bazie 127.0.0.1:1521/FREEPDB1. Ustaw PP_PROFILE na local. Przekazuj pojedynczy obiekt JSON na stdin, poświadczenia wyłącznie w prywatnym środowisku operatora. Przed pierwszym uruchomieniem i po aktualizacji wykonaj action=init. Polecenie dodaje tabele zamknięć, wpisów przeciwnych i postępu audytu. Blokady zmian i kasowania dotyczą zamknięć i wpisów przeciwnych. Operacje obejmują syntetyczną firmę pp-solutions.

- Action=watch przetwarza kolejne ukończone dni warszawskie według zegara Oracle. Przy pierwszym starcie opcjonalne day wyznacza początek, domyślnie wczoraj. Przykładowe wejście `{"action":"watch","day":"2026-03-28"}`. Proces zapisuje w ad_audit_progress pierwszy dzień do wykonania przed rozpoczęciem raportowania. Przy kolejnych uruchomieniach korzysta z zapisu w bazie i ignoruje parametr day. Po przerwie nadrabia zaległości po kolei, również przez zmianę czasu. Uruchamiaj jednego operatora. Konkurencyjna zmiana postępu zatrzymuje drugi proces.
- Zachowuj JSON z wyjścia w prywatnym katalogu. Pole reconciled=false wskazuje kampanię wymagającą wyjaśnienia. Pozostałe kampanie i dni są raportowane dalej. Postęp oznacza wysłanie raportów. Zamknięcie wymaga ponownego sprawdzenia uzgodnienia kampanii. Błąd odczytu lub zapisu przerywa proces bez zaliczenia dnia. Po wyjaśnieniu przyczyny wznów watch. Po awarii część raportów może pojawić się ponownie. Rozpoznawaj powtórki po kampanii, dniu i sha256. Potwierdzenie zapisu do strumienia nie gwarantuje trwałości pliku u odbiorcy. Awaryjne odtworzenie całego dnia umożliwia action=batch z day bez zmiany zapisu postępu. Action=audit z campaign i day odczytuje jedną kampanię. Polecenia nie instalują systemowego harmonogramu.
- Action=close z tymi samymi polami wymaga uzgodnionego raportu i co najmniej 48 godzin od końca doby warszawskiej. Autorytatywny czas pochodzi z Oracle. Powtórne zamknięcie blokuje klucz główny.
- Action=reverse wymaga dodatkowo occurrence, reason, debit oraz approval. Zatwierdzający podpisuje HMAC-SHA256 serializację JSON tablicy [campaign,day,occurrence,reason,debit] bez spacji. Operator przekazuje wynik hex. Weryfikacja wymaga oddzielnego FINANCE_APPROVAL_KEY w formacie takim jak REPORT_SIGNING_KEY. Dotyczy wyłącznie pełnej kwoty oryginalnego obciążenia i zamkniętego okresu. Wpis przeciwny powstaje raz. Oryginalna księga i budżet emisji pozostają bez zmian.
- Action=statement z campaign i day odczytuje utrwalony dokument, czas zamknięcia, sumę korekt i kwotę netto. Po utracie odpowiedzi sprawdź stan przed ponowieniem. Próba `node tests/period-oracle.mjs` korzysta z osobnej bazy RAM i historycznej syntetycznej doby zmiany czasu.

Dostęp do CLI wymaga prywatnych danych logowania do bazy. To próba techniczna bez odrębnych produkcyjnych ról finansowych i bez dowodu zatwierdzenia przez niezależne osoby. Nie wykonuje płatności.

## Rozstrzyganie zdarzeń do kontroli

W Development kontroler może wyłącznie **wykluczyć zgłoszenie bez naliczenia**. Dotyczy to na przykład spóźnionej pierwszej klatki po zwolnieniu rezerwacji. Zapis nie zmienia pierwotnego werdyktu, stanu rezerwacji, obciążenia ani przychodu. Jeżeli sprawa wymaga dalszego badania, pozostaw ją otwartą. Uzgodnienie wymaga rozstrzygnięcia każdego zgłoszenia i spełnienia wszystkich dotychczasowych kontroli.

Przed aktualizacją zatrzymaj zapisy w wydzielonej bazie syntetycznej. Uruchom migrację Ads i polecenie finansowe init. Migracja odtwarzacza dodaje pustą tabelę ad_review_exclusion i blokady zmian oraz kasowania wykluczeń i oryginalnych zgłoszeń review. Nie przepisuje zdarzeń. Sprawdź liczbę pierwotnych wpisów przed i po. DDL Oracle zatwierdza kolejne kroki osobno, więc po przerwaniu dokończ migrację przed startem operatora. Starsza aplikacja nadal widzi review i zachowuje blokadę. Przy wycofaniu wersji pozostaw tabelę i historię.

1. Oddzielny kontroler przechowuje klucz prywatny Ed25519 poza procesami Ads i operatora. Administrator ustawia zaufany klucz **publiczny** w FINANCE_REVIEW_PUBLIC_KEY w obu procesach. Format to DER SubjectPublicKeyInfo zakodowany standardowym Base64 w jednej linii. Nie używaj klucza raportowego ani klucza zatwierdzającego korekty. Klucz publiczny nie pochodzi ze zgłoszenia.
2. Operator przekazuje do scripts/finance.mjs JSON z action=reviews, campaign i day. Każdy element result zawiera event, uzasadnienie reason, podpis proof, czas zapisu recordedMs i wynik bieżącej weryfikacji excluded. Porównaj oryginalny sygnał, czas, powód flag i księgę. Historia dotyczy jednej kampanii pp-solutions i doby rezerwacji.
3. Po niezależnym sprawdzeniu kontroler podpisuje dokładne bajty zwrócone przez funkcję reviewMessage(event, reason) z dist/apps/api/ads/period-review.js. Uzasadnienie jest wymagane, do 256 jednostek UTF-16. Format to UTF-8 z JSON.stringify tablicy poniżej, bez odstępów i końcowego znaku nowej linii. Podpis Ed25519 ma postać 128 małych znaków hex.

```js
[
  "pp-ads.review.exclude.v1", event.tenant, event.campaign, event.day,
  event.eventId, event.occurrence, event.eventType, event.source, event.mode,
  event.atMs, event.receivedMs, event.mediaMs, event.eventFrames,
  event.automated, event.flag, reason
]
```

4. Operator przekazuje action=exclude, campaign, day, eventId, reason oraz proof przez stdin. Polecenie ponownie odczytuje zdarzenie z bazy i akceptuje tylko zgodny podpis. Identyczne ponowienie zwraca duplicate=true. Zmiana rozstrzygnięcia lub nowe wykluczenie po zamknięciu kończy się odmową. Po utracie odpowiedzi odczytaj reviews.
5. Odczytaj ponownie raport. Kolumna reviews liczy zgłoszenia bez pozytywnie zweryfikowanego wykluczenia. Oryginały pozostają dostępne przez reviews. Brak przypiętego klucza, zły klucz lub niezgodność podpisu ponownie blokują uzgodnienie przy takim zgłoszeniu. Wersja CSV pozostaje zgodna. Po zamknięciu statement zachowuje zamrożony stan nawet przy późniejszej zmianie widoku bieżącego.

Próba `node tests/period-oracle.mjs` generuje oddzielną parę testową w pamięci. Środowisko lokalne ma jeden zaufany klucz kontrolera. Zachowaj jego publiczną część do weryfikacji historii. Brak automatycznej rotacji i potwierdzenia tożsamości człowieka. Administrator środowiska kontroluje przypięcie klucza. Próba nie dowodzi niezależności organizacyjnej, uprawnień produkcyjnych ani uzgodnienia z rzeczywistą księgowością.
