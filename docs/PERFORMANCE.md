# Performance

Measured by `tests/e2e/performance.spec.ts` on the production build, with **2,000 residents, 40 properties, 24,000 invoices and 40,000 log entries**. The run fails if a page takes more than 800 ms (median of three) or a Lighthouse score drops below 80 for performance, 95 for accessibility or 90 for best practices.

## Lighthouse, phone profile

The connection (slow 4G) and processor (4 times slower) are really slowed down. The score is the median of three runs, shown in brackets.

| Page | Performance | Accessibility | Best practices | Main content shown | Blocked time |
| --- | --- | --- | --- | --- | --- |
| `/login` | 95 (94/95/95) | 100 | 100 | 1.8 s, 1.8 s, 1.7 s | 240 ms, 240 ms, 230 ms |
| `/apply` | 91 (92/91/90) | 100 | 100 | 1.8 s, 1.8 s, 1.8 s | 310 ms, 330 ms, 370 ms |
| `/admin/dashboard` | 86 (94/84/86) | 100 | 100 | 2.1 s, 2.2 s, 2.2 s | 230 ms, 540 ms, 450 ms |
| `/admin/students` | 89 (91/73/89) | 100 | 100 | 2.2 s, 2.5 s, 2.2 s | 320 ms, 1,070 ms, 360 ms |

Single runs vary with what else the machine is doing: 73 to 96 across runs. On 24 December 2026, measured again on an otherwise idle machine, the medians were 95 for the dashboard and 92 for the student list, and 95 to 96 for the student list with 2,000 residents over five runs. The student list no longer loads every listed record in advance (requests after loading fell from 21 to 12; the score did not change). Repeat on staging.

## Server time per page

| Page | Admin, 2,000 residents | Manager, 1,000 in scope |
| --- | --- | --- |
| `/dashboard` | 116 ms | 154 ms |
| `/students` | 57 ms | 55 ms |
| `/students?q=resident%201999` | 37 ms | 33 ms |
| `/students/vs7` | 48 ms | 42 ms |
| `/students/vs7/activity` | 50 ms | 62 ms |
| `/applications` | 42 ms | 43 ms |
| `/allocations` | 48 ms | 49 ms |
| `/properties` | 69 ms | 64 ms |
| `/properties/vp1` | 57 ms | 70 ms |
| `/rooms` | 46 ms | 52 ms |
| `/landlords` | 22 ms | 25 ms |
| `/rent` | 67 ms | 50 ms |
| `/documents` | 65 ms | 29 ms |
| `/cleaning` | 48 ms | 20 ms |
| `/maintenance` | 41 ms | 17 ms |
| `/check-in-out` | 65 ms | 30 ms |
| `/notifications` | 33 ms | 15 ms |
| `/reports` | 98 ms | 27 ms |
| `/operations` | 72 ms |  |
| `/inspections` | 36 ms |  |
| `/search?q=resident` | 55 ms |  |
| `/settings/audit` | 42 ms |  |
| `/reports?report=revenue` | 175 ms |  |
| `/reports?report=outstanding` | 187 ms |  |
| `/reports?report=overdue` | 175 ms |  |
| `/reports?report=occupancy` | 91 ms |  |
| `/reports?report=property-performance` | 273 ms |  |
| `/reports?report=landlord-summary` | 227 ms |  |
| `/reports?report=property-financials` | 220 ms |  |
| `/reports?report=retention` | 37 ms |  |
| `/reports?report=upcoming-vacancies` | 75 ms |  |
| `/reports?report=cleaning-properties` | 47 ms |  |
| `/reports?report=maintenance-frequency` | 93 ms |  |
| `/api/students/export` | 244 ms |  |

These come from one 4-core test machine with the database next to the app. A hosted app adds the distance between them, so keep both in the same region, and repeat the measurement on staging.

## What was changed

- The dashboard loaded every payment and ran out of memory at this size. It now counts and adds up in the database.
- Reports add up in the database and show the first 1,000 rows.
- Check-in lists show 50 stays with a search. They took 663 ms before and drew every resident.
- The dashboard becomes interactive section by section. Before, its median was 78.
- The chart library loads only when a chart comes into view.
- Lists are paged, and the filters and sort orders in use have indexes.

## Many people at once

60 people, two thirds of them students, each on their own page. One server process.

| | Pages a second | Half within | 95% within | Errors |
| --- | --- | --- | --- | --- |
| Reading: a page every 5 seconds each | 11.8 | 84 ms | 360 ms | 0 |
| Clicking without a pause: every second | 22.9 | 1,731 ms | 2,392 ms | 0 |

The second line is the limit of one process: about 23 pages a second, which is some 115 people who open a page every five seconds. The time goes into drawing pages, with no single slow part, so more people need more processes. The test fails on any error, or if 95% while reading takes longer than 1.5 seconds.

## Machine

4 × Intel Xeon at 2.30 GHz, 16 GB memory, Linux, Node 22, PostgreSQL 16, one `next start` process. The database, the test and the browser ran on the same machine, which makes the app look slower. There was no network between them, which makes it look faster.

GitHub repeats the whole test on every change, on its own machines with PostgreSQL 18.

## Images and downloads

Photos are stored at 2,000 px at most. A photo of more than 5 MB is brought below the 4 MB limit before it is sent.

## Not tested

Staging or production, and more than one server process. Repeat the test there with the plan and region you will really use.
