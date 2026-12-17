# 11-OL Study Cards

Flash cards with sourced answers. The current deck is the Kubernetes and Cloud Native Associate (KCNA) exam, grouped
by the four exam domains. Cards come from an Excel workbook; a card is marked Verified only when its answer has at
least one source, and every KCNA answer was checked against the text of its linked page.

The earlier interview-question cards are archived in `api/data/archive/interview-cards-2026-12-17.xlsx`. To bring
them back, copy that file over `api/data/questions.xlsx`.

**Read aloud.** Each card has a Read aloud button, a Stop button, a speed choice, and an option to read every card
automatically (question first, then the answer after you flip it). It uses the browser's built-in speech, so nothing
is sent to a server. The choice is remembered on that device.

```
api/   ASP.NET Core (.NET 10) API   http://localhost:5033   reads and writes api/data/questions.xlsx
web/   Angular app                  http://localhost:4300   study page at /, admin at /admin; proxies /api to the API
```

## Run locally

One-time: set a local admin key (stored outside the project, in .NET user secrets):

    cd api
    dotnet user-secrets set "Admin:Key" "<a random string of 16+ characters>"

Terminal 1 (API; Development mode is what loads user secrets):

    cd api
    $env:ASPNETCORE_ENVIRONMENT = 'Development'
    dotnet run --no-launch-profile --urls http://localhost:5033

Terminal 2 (web):

    cd web
    npm install
    npx ng serve --port 4300

Open http://localhost:4300 (study) or http://localhost:4300/admin (admin).
To look up your key later, run `dotnet user-secrets list` in the `api` folder.

## The data: `api/data/questions.xlsx`

Sheet `Questions`. Row 1 is the header. Column order doesn't matter, columns are matched by name.
If the file is missing, the API creates this template with placeholder questions.

| Column | Notes |
|--------|-------|
| `Id` | Unique per question (`q1`, `q2`, ...). New questions get the next id automatically. A stable id keeps users' "got it" progress attached to the right card. |
| `Question` | Required. Rows without a question are skipped. |
| `Category` | e.g. Security, DevOps, Product. Drives the Category filter. |
| `Type` | `Technical`, `Behavioral` or `Situational`. Behavioral and Situational cards label the answer "What a strong answer looks like". |
| `Level` | `Any`, `Junior`, `Mid` or `Senior`. |
| `Status` | `Unanswered`, `Answered`, or `Verified`. Only `Verified` when the answer is backed by sources. |
| `Answer` | Plain text. |
| `Sources` | One URL per line (Alt+Enter in Excel) or separated by `;`. Only http/https links are shown. |
| `SubmittedBy` | Optional credit for the contributor. |

Sheet `Sets` (created automatically): `Id`, `Name`, `Description`, `QuestionIds` (comma-separated).

The API re-reads the workbook whenever it changes, so edits made in Excel show up on the next page load.
The template's questions are placeholders; none has been researched or verified.

## Admin

Sign in at `/admin` with the admin key. If no key is configured, admin endpoints return 503 (disabled).
After 5 wrong keys from one address, further attempts are blocked for 15 minutes.

- **Questions:** add, edit, delete. A question can only be **Verified** if it has an answer and at least one source; **Answered** needs an answer; **Unanswered** can't have one.
- **Sets:** pick and order questions, name the set, then open an **interviewer sheet** (print-friendly, optional answers, "Copy as text").
- Edits are written back to the workbook. Before every change the previous file is copied to `api/data/backups/` (last 30 kept).
- If the workbook is open in Excel, writes fail with a clear message instead of corrupting anything. Close it and retry. Reads keep working.

## API

Public:

- `GET /api/questions?category=&type=&status=&level=` returns cards (filters optional, case-insensitive)
- `GET /api/facets` returns the filter values and total
- `GET /api/health`

Admin (header `X-Admin-Key`):

- `GET /api/admin/ping`, `GET /api/admin/options`
- `POST /api/admin/questions`, `PUT /api/admin/questions/{id}`, `DELETE /api/admin/questions/{id}`
- `GET /api/admin/sets`, `POST /api/admin/sets`, `PUT /api/admin/sets/{id}`, `DELETE /api/admin/sets/{id}`

Validation errors return 400 with `{ "errors": { "<field>": "<message>" } }`. A locked workbook returns 409.

## Not built yet

- Moving the data from Excel to a database (the store is one class, `QuestionStore`, so this is a contained swap)
- Question submission form (planned: form to spreadsheet, then review before adding)
- Real sign-in (Microsoft Entra ID) when hosted; the shared key is for local use
- Hosting, HTTPS, and rate limiting on public endpoints

## Tests

Every pull request runs the same checks in GitHub Actions (build, API tests, web tests). To run them locally:

```powershell
dotnet test tests/Flashcards.Tests/Flashcards.Tests.csproj      # API tests
cd web
npm ci
npx ng test --no-watch              # web tests
```

The API tests use a throwaway spreadsheet and a throwaway admin key; they never touch `api/data/questions.xlsx`. They cover the validation and honesty rules, the admin key and lockout, and the question and set endpoints. The web tests cover the study deck, saved progress and the light/dark toggle.

## License

**View-only, all rights reserved.** The code is public so you can read it. Running, using, copying, changing or distributing it needs written permission from 11-OL; open an issue on this repository to buy a license. See [LICENSE](LICENSE). This is not an open-source license.

## Name and logo

The license above covers the code only. The 11-OL name and logo are not licensed with it: you may not use them to name or promote your own product or service. Saying where the code came from ("based on 11-OL QR") is fine.
