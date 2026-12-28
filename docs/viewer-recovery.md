# Historia widza po odtworzeniu kopii

Lokalna próba #63 i #64 dotyczy jednej syntetycznej osoby, jednej instancji Stream i jednego procesu obsługującego historię. W tym profilu cała tabela `stream_history` należy do tej osoby. Wycofanie zgody usuwa wszystkie jej wiersze. Nie uruchamiaj tego wariantu na wspólnej tabeli wielu osób.

## Dowód lokalny

Baza `f3b8123bf34f4f609602586fd0c90d24d2e2a0a5` z poprawkami historii w `test/accept142`, Linux, Node 24.22.3. Z katalogu projektu po instalacji zależności wykonaj

```sh
node --import tsx --test tests/viewer-recovery.test.ts tests/history.test.ts
```

Wynik 9/9. [Próba odtworzenia](../tests/viewer-recovery.test.ts) używa kontrolera Stream i plikowej bazy SQLite. Adapter przekazuje parametry SQL i zastępuje źródło zegara Oracle funkcją SQLite. Przy odtwarzaniu przywraca fizyczny plik z wcześniejszego punktu po zamknięciu połączeń. Próba HTTP uruchamia dwukrotnie lokalny moduł Nest z tym samym kontrolerem i adapterem.

- Po usunięciu filmu starsza kopia zawierała jego pozycję. Po starcie odzyskano wyłącznie pozycję drugiego tytułu. Spóźnione rewizje 0, 1 i 2 dostały konflikt. Dotyczy to także rewizji 0 dla usuniętego tytułu nieobecnego w kopii. Nowe oglądanie z aktualną rewizją 3 działa po usunięciu pojedynczego tytułu.
- Po wycofaniu zgody przy niedostępnej bazie próba czyszczenia zgłosiła błąd. Odczyt był już zablokowany. Przy dwóch kolejnych przywróceniach liczba wpisów z pozycją, identyfikatorem lub czasem spadła każdorazowo z dwóch do zera. Ponowienie wycofania jest bezpieczne.
- W osobnej próbie HTTP zapis i wycofanie dały 201. Odtworzenie starszej kopii przywróciło jeden wpis. Przed pierwszym odczytem nowego serwera pozostało zero. Odczyt i spóźniony zapis dostały 403.
- Brak, pusty plik, błędna suma i nieprawidłowa struktura dziennika blokowały start, odczyt i zapis. Testy odtwarzacza potwierdziły usunięcie lokalnego identyfikatora po odmowie i zatrzymanie oczekujących zapisów przy wycofaniu.

## Uruchomienie i odzyskiwanie

1. Tylko dla nowej, wydzielonej próby z wcześniej przyjętą zgodą syntetyczną przygotuj prywatny katalog poza kopią bazy. Ustaw `PP_PROFILE=local` i bezwzględną ścieżkę pliku `PP_VIEWER_JOURNAL`. Inicjalizację poniżej wykonaj raz. Istniejący plik nie zostanie zastąpiony.

```sh
node --import tsx --input-type=module -e 'import {initializeViewer} from "./apps/api/stream/viewer-journal.ts"; initializeViewer(process.env.PP_VIEWER_JOURNAL)'
```

2. Utrzymuj tę samą konfigurację przy każdym starcie, także po zmianie wersji. Brak zmiennej oznacza starszy wariant demonstracyjny bez ochrony odtworzenia. Nie zdejmuj jej przy awarii. Zachowaj najnowszy plik niezależnie od bazy. Przed przywróceniem zatrzymaj wszystkie procesy korzystające z tabeli.
3. W odtwarzaczu VOD wybierz „Usuń historię filmu” dla jednego tytułu lub „Wycofaj zgodę i usuń całą historię”. To drugie polecenie wysyła POST na `/api/v1/stream/history/privacy/withdraw` bez identyfikatora urządzenia. Po utracie odpowiedzi ponów żądanie z tego samego źródła. Nie ma funkcji ponownego udzielenia zgody.
4. Uruchom Stream z aktualnym dziennikiem po odtworzeniu bazy. Kontroler przed rozpoczęciem obsługi przywraca minimalne rewizje usuniętych tytułów lub usuwa zawartość tabeli po globalnym wycofaniu. Porównaj stan i przetestuj starą próbę zapisu. Gdy stan dziennika jest niepewny, pozostaw usługę wyłączoną do odzyskania ostatniego zaufanego stanu. Nie inicjalizuj pliku od nowa.

Dziennik przechowuje tylko stan wycofania i minimalne rewizje według identyfikatorów tytułów. Wycofanie usuwa też tę mapę. Zapis pliku, synchronizacja, atomowa podmiana i synchronizacja katalogu poprzedzają zatwierdzenie usunięcia w bazie. SHA-256 wykrywa przypadkowe uszkodzenie. Podstawienie starszego poprawnego pliku pozostaje ryzykiem i wymaga niezależnego zabezpieczenia aktualności.

Przy wspólnym localStorage odtwarzacze widzą znacznik bez identyfikatora. Od chwili rozpoczęcia wycofania stan `pending` zatrzymuje zapisy i pozwala ponowić żądanie wycofania. Po potwierdzeniu stan `withdrawn` blokuje wznowienie. Test opóźnia odczyt i metadane do chwili po wycofaniu. W trzech odtwarzaczach pozycja pozostała na 0 s, nie powstał kolejny identyfikator i nie wysłano żadnego zapisu. Gdy przeglądarka blokuje magazyn, lokalny znacznik działa tylko w bieżącym dokumencie.

Próba nie obejmuje Oracle PITR, kopii poza kontem, fizycznego zniszczenia kopii, innych usług, prawnej oceny zgody ani pełnej przeglądarki. Inne urządzenie dowiaduje się o wycofaniu przy następnym kontakcie. Starszy klient może jeszcze wysłać identyfikator, ale zapis zostanie odrzucony. Dane na urządzeniu bez łączności pozostają poza zasięgiem serwera.
