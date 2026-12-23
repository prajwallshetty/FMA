# UI and UX report

## New and changed screens

| Screen | What changed |
| --- | --- |
| Operations centre | New. Every property on one page with occupancy, rent, cleaning, repairs, moves and landlord. Each figure opens the list behind it |
| Inspections | New. Plan, move, cancel, tick a checklist, add photos, start a repair |
| Settings → Automations | New. Rules in plain sentences, a preview before switching on, a history that says why something was skipped |
| Student portal | New "To do" tab with everything open, overdue first, and a month calendar. "What to do next" on the first page |
| Reports | Five more, each with a sentence on how the figures are worked out |
| Search | Results in eight groups, each limited to what the person may see |
| Photo fields | A photo straight from a phone now works. Before, most were refused as too large |
| Settings | Retention periods, with a warning that counts the people affected, and the legal texts |
| Error pages | "Try again" now really fetches the page again. The portals and the application form have their own |
| Tabs in both portals | Follow the address, so links and the back button work |

## How screens are checked

- Every page opens at 360, 390, 430, 768, 1280 and 1920 px. The test fails if anything is wider than the screen.
- Every page is scanned for accessibility (WCAG 2.1 A and AA) at phone and desktop size and must have no finding.
- Lists say what to do when they are empty. Forms keep what was typed after an error and show the reason next to the field. Pages show placeholders while they load and a retry button when they fail.

Sizes and devices are in [MOBILE.md](MOBILE.md).

## Open

You still have to look at it yourself. Automatic checks find overflow and unreadable text, not whether a screen suits your team. Real phones have not been used.
