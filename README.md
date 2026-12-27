# Service requests

A request form that looks like a spreadsheet. The first rows were copied by hand from e-mails, with the mistakes people make when they do that. The next empty row is the form: each cell is checked while you type, and the saved row gets its time and number from the database.

![The page: hand-filled rows with mistakes, a saved row in green and the form as the next row](docs/page.png)

The page is in Turkish. The company and the first rows are made up. The form is real: it writes to PostgreSQL.

Built with ASP.NET Core 10 (Minimal API), PostgreSQL 17 and plain HTML, CSS and JavaScript, without a front-end build step.

## What happens to a request

1. **In the browser**, `validation.js` checks the four fields. If one is wrong, nothing is sent. Otherwise the page gives the request a random key and sends both.
2. **On the server**, `ServiceRequestValidator` checks the same rules again. The server has the last word.
3. **In the database**, the row is inserted with parameters inside a transaction. PostgreSQL assigns an id and a timestamp when it saves a request. A retry with the same key and the same four field values returns the original id and timestamp. If the key belongs to a different valid request, the server returns `422` and leaves the original row alone.
4. **Back on the page**, the row turns green only after the commit, when the answer is `201` with a valid id.

## Decisions worth a look

- **The page only claims what it knows.** After a timeout or a lost connection it says that it can't tell whether the request was saved. Sending it again is up to the visitor.
- **Sending it again doesn't store it twice.** The page uses the same key for the same request until it receives a `201` response with a valid request id, and the key is unique in the table. If a request arrives twice at the same moment, the second one waits for the first. Tests lose the first answer on purpose, save another request in between, and send the same one ten times at once. They don't only count the rows, they also compare the id with the one in the lost answer.
- **The browser and the server count alike.** Both trim the same characters and count Unicode code points, as PostgreSQL does. C# and JavaScript don't do that by default, so the two versions of the rules are tested with the same cases and the same messages.
- **Errors stay on the server.** A failed insert returns a general message, and the cause goes to the app's log. PostgreSQL keeps a log of its own. By default it writes a refused row there with everything in it, which `compose.yaml` turns off. One test makes an insert fail in two ways and checks that neither log shows what was typed or the database password. Any other database needs a look at its own settings.
- **Requests are limited.** The API takes 20 requests a minute and bodies of up to 32 KiB, also when their length isn't announced.
- **Little is kept.** No address lists the stored requests. With `Demo__DeleteOldRequests=true`, as in `compose.yaml` and `render.yaml`, requests older than 30 days are deleted. Without it nothing is, so an update can't empty a database by surprise. The page tells visitors which of the two applies.
- **The page loads nothing from elsewhere.** A strict Content Security Policy allows its own files only.

## Run it

You need Docker.

```bash
docker compose up --build --detach --wait
```

Then open <http://localhost:8080>. If the page isn't there yet, reload it after a few seconds. `docker compose down` stops it and keeps the data.

## Tests

| Tests | Count | What they check |
| --- | --- | --- |
| `tests/ServiceRequests.Web.Tests` | 163 | Rules, API answers, limits, headers, and that the page says what the server does |
| `tests/ServiceRequests.Web.IntegrationTests` | 17 | Saving, sending a request again, restarting, updating an older table, deleting old rows, losing the database and what reaches the logs, with a real PostgreSQL in Docker |
| `tests/client` | 100 | The rules in the browser, and that the form really rejects the mistakes shown in the first rows |
| `tests/browser` | 26 | Clicking through the page in Chrome: what it says after an unclear answer, what it sends the next time, when a warning goes, and which tab is marked |

They need the .NET 10 SDK, Node.js 22 or newer and a running Docker. The last ones also need Chrome and the page from the command above, where two of them save made-up requests. GitHub runs them all on every push and on pull requests.

```bash
dotnet test ServiceRequests.slnx
node --test tests/client/*.test.mjs
node --test tests/browser/*.test.mjs
```

## API

```http
POST /api/requests
Content-Type: application/json
Idempotency-Key: 5f0c9b1e7a3d4e2f8b6c1d0a9e8f7b6c

{
  "name": "Deniz Örnek",
  "email": "deniz.ornek@example.com",
  "service": "ai-triage",
  "description": "Gelen talepleri otomatik sınıflandırmak istiyoruz."
}
```

`service` is `workflow-automation`, `api-integration` or `ai-triage`, exactly as written here. Spaces around the other three values are removed.

Generate a fresh random key for each new request. Keep it for retries. The page writes 16 random bytes as 32 hexadecimal digits, and a UUID with hyphens works too. The server can recognise a retry only while it still has the original row.

| Status | Meaning |
| --- | --- |
| `201` | Saved, now or by an earlier try with the same key. The answer has `requestId` and `createdAt` |
| `400` | No valid key, or not a JSON object. If only the fields are wrong, `errors` lists them by name |
| `413` | Larger than 32 KiB |
| `415` | Not sent as `application/json` |
| `422` | The key belongs to a request with other values. This attempt changes nothing. The original request is still saved |
| `429` | Too many requests. `Retry-After` says how long to wait |
| `500` | The server can't confirm that the request was saved. Repeat the same values with the same key |

`GET /health` returns the running commit if the host names it, as Render does, and otherwise `null`. It doesn't check the database.

## Deploy

`render.yaml` describes the service for [Render](https://render.com). Create a Blueprint from this repository and enter one value, the connection string of a PostgreSQL database. Use a new, empty one: requests older than 30 days are deleted from it. Check what it writes to its log as well, see above. With [Neon](https://neon.tech) it looks like this:

```text
Host=<host>;Port=5432;Database=<database>;Username=<user>;Password=<password>;SSL Mode=VerifyFull;Channel Binding=Require
```

The app creates its table when it starts and adds the key column to an older one. While a version from before the keys still answers requests, a retry can be stored twice. If it can't reach the database, it exits instead of running without one.

## Known limits

- All visitors share one rate limit, so one of them can use it up for the others.
- The page remembers each unconfirmed request until you reload or leave. Change a field and you get a different key. Go back to the original values before confirmation and the page reuses the original key. After confirmation, submitting those values again starts a new request.
- The e-mail check looks at the format only. Quoted names and non-ASCII letters before the `@` are rejected.
- Where deletion is switched on, old rows go once an hour while the app runs. While it sleeps, they wait.
- The form needs JavaScript. The page has been tested in Chrome, in Firefox and in Safari on a simulated iPhone, not with a screen reader.

The code is under the [MIT License](LICENSE), the typeface [Archivo](https://github.com/Omnibus-Type/Archivo) under the [SIL Open Font License](src/ServiceRequests.Web/wwwroot/fonts/OFL.txt).
