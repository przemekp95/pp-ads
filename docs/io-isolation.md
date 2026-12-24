# Izolacja I/O na jednym NVMe • 24 grudnia 2026

Prywatna VM pp-hpa, K3s, Oracle Free, syntetyczny AVOD, 0 zł. Profil eksperymentalny. Zastosowano mq-deadline na vda, klasę I/O realtime 4 tylko dla LGWR zweryfikowanego poda pp-demo oraz limit zapisu 32 MiB/s dla system.slice gościa. Dotyczy też usług K3s. Oracle i pozostałe pody należą do kubepods.slice. Host i jego inne procesy pozostają bez zmian. Nie ma gwarancji osobnego pasma NVMe dla redo.

W katalogu perf konta lab umieść obok siebie scripts/kube-io.sh i tests/load/d15/io-check.sh. Uruchom bash kube-io.sh apply, następnie bash io-check.sh. Powrót przez bash kube-io.sh revert z tego samego katalogu. Nie kasuj .pp-io-state w czasie działania profilu. Po restarcie LGWR ponów revert i apply. Po restarcie VM ustawienia jądra znikają, więc przed ponownym apply odłóż stary plik stanu po sprawdzeniu identyfikatora rozruchu. Jeśli wzrosną opóźnienia usług klastra, wycofaj profil. Sprawdzono rzeczywiste wycofanie i ponowne włączenie.

Test bezpośredniego zapisu 96 MiB w system.slice z fdatasync trwał 0,049 s bez limitu i 2,989 s z limitem. Potwierdza działanie ograniczenia. Wartości io.stat dla obu grup wzrosły na 253:0. Nie dowodzi to zmniejszenia opóźnienia Oracle. Zobacz dokumentację [priorytetów](https://docs.kernel.org/block/ioprio.html) i [cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html).

## Wyniki przez oba ClusterIP

30 s na stopień, 24 VU, 1–64 cykli/s. Progi decyzji p95 do 150 ms, p99 do 300 ms, maksimum do 400 ms. Pojedynczy cykl to kontekst, decyzja i zwolnienie. Pomiar nie obejmuje odtwarzania filmu.

| Seria | Stopnie zaliczone | Cykle | p95 przy 64/s | Maksimum całej serii |
|---|---:|---:|---:|---:|
| Kontrolna | 10/10 | 6335 | 8,67 ms | 399,76 ms |
| Izolacja A | 3/4 | 452 | przerwana przy 8/s | 953,12 ms |
| Izolacja B | 10/10 | 6335 | 8,90 ms | 355,65 ms |
| Izolacja C | 10/10 | 6339 | 32,34 ms | 329,35 ms |

W A p95 przy 8/s wyniosło 316,43 ms. Test przerwał eskalację. We wszystkich seriach zero pominięć i błędów kontroli. B i C razem dały 38 022 żądania. Ads 1 → 2 → 1, Stream 1. Brak restartów aplikacji w obu seriach. Końcowo 77 023 zwolnienia, tyle samo zgodnych rozliczeń, zero obciążeń i aktywnych rezerwacji. Przebieg kontrolny również zaliczył wszystkie stopnie, więc nie przypisujemy sukcesu wyłącznie izolacji. #62 pozostaje otwarte.
