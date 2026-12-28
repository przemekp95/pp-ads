# #83 · prywatny origin i kolejki w szablonach CDK

Powtórzenie po [instalacji offline](cdk.md) w katalogu `infra/cdk`:

```sh
env -i PATH="$PATH" HOME=/nonexistent node --test synth.test.mjs s3.test.mjs cost.test.mjs
```

Każdy z dwóch stosów zawiera osobną, wyłączoną dystrybucję CloudFront. CloudFront to usługa globalna. Szablony nie realizują przełączania ruchu. Origin wskazuje regionalną domenę prywatnego S3. OAC podpisuje każde żądanie SigV4. Polityka S3 zezwala usłudze CloudFront wyłącznie na GetObject z prefiksu `published/segments/` dla ARN tej dystrybucji. Wewnętrzny Stream zachowuje własną rolę do odczytu published.

Przed włączeniem konieczne są osobna autoryzacja, zaufana grupa kluczy ViewerKeyGroup, wydawanie krótkotrwałych podpisów po sprawdzeniu praw oraz testy odmowy bez podpisu, po wygaśnięciu i przy trafieniu w cache. Pod ten prefiks wolno publikować tylko niezmienne wspólne segmenty. Manifesty sesji, klucze i dane użytkownika muszą pozostać poza nim. Ścieżka identyfikuje wersję. Parametry zapytania, nagłówki i cookies nie różnicują cache. Domyślna ważność wynosi godzinę, maksymalna dobę.

Model kolejki pracy zakłada SSE-SQS i odmowę transportu bez TLS na obu kolejkach, retencję 4 dni i przekierowanie po 5 odbiorach bez usunięcia do kolejki błędów z retencją 14 dni. Wymaga jeszcze podłączenia producenta i konsumenta, ról, alarmów i próby ponownego przetwarzania.

Testy modyfikują kopie szablonów, usuwając ograniczenie ARN lub grupę kluczy, rozszerzając zasób albo wyłączając podpisy OAC. Sprawdzają strukturę, bez połączeń z AWS. Nie dowodzą rzeczywistej izolacji konta, dostarczenia wiadomości ani gotowości do wdrożenia.
