# Duly

**Invoices your AI assistant writes, sends and chases.**

Free and open source. Works with Claude, Cursor and any assistant that supports MCP. Your invoices live in one file on your own computer.

![Duly dashboard](docs/dashboard.png)

```
You:     Invoice Brightside £3,200 for the website redesign, plus 6 hours of QA at £120. 20% VAT.
Claude:  Draft INV-0004 is ready: £4,704.00, due 29 Nov. Send it to accounts@brightside.io?
You:     Yes.
Claude:  Sent.
```

Nothing goes out until you say yes.

## Start

**Claude Code**

```sh
claude mcp add duly -- npx -y duly-mcp
```

**Claude Desktop, Cursor, Windsurf** (add to `mcpServers`)

```json
"duly": { "command": "npx", "args": ["-y", "duly-mcp"] }
```

Then tell your assistant: *"Set up Duly for my business."* It asks for your name, email and currency, and you're done.

Needs Node 22.13 or newer.

## Things to say

| | |
|---|---|
| *Invoice Orbit Labs $5,200 for the December retainer, due in 30 days.* | Drafts it and shows you the PDF |
| *Send it.* | Emails the PDF with a pay link |
| *Who still owes me money?* | Outstanding and overdue, per currency |
| *Remind Pinecrest about their invoice.* | A polite reminder, after you approve it |
| *Brightside paid by bank transfer yesterday.* | Marks it paid |
| *Same invoice as last month for Orbit.* | Copies it into a new draft |
| *Use the serif design and put my logo on it.* | Changes every future invoice |

## What you get

- **Proper invoices.** Three designs (Clean, Serif, Mono), your logo and colour, any currency, tax or VAT, numbers that never skip.
- **Paid faster.** Connect Stripe and every invoice gets a one-time pay link. Duly marks the invoice paid when the money arrives.
- **Sent from you.** Emails go from your own address, with the PDF attached.
- **A quiet dashboard.** What's outstanding, what's late, what you've earned this year. Run `npx duly-mcp serve`.
- **A link for each client.** Every sent invoice has a clean web page your client can pay from.
- **Approval first.** Your assistant shows you each draft. Sending needs your yes.

<p>
  <img src="docs/invoice-pdf.png" alt="An invoice PDF made by Duly" width="58%">
  &nbsp;
  <img src="docs/client-phone.png" alt="The client's invoice page on a phone" width="30%">
</p>

## Get paid online with Stripe

Create a [restricted key](https://dashboard.stripe.com/apikeys) with write access to Products, Prices and Payment Links, and read access to Checkout Sessions. Then set it where Duly runs:

```json
"duly": {
  "command": "npx", "args": ["-y", "duly-mcp"],
  "env": { "STRIPE_SECRET_KEY": "rk_live_..." }
}
```

Each invoice gets a link that accepts exactly one payment. Ask *"check for payments"*, or run `duly-mcp serve` with `STRIPE_WEBHOOK_SECRET` set and point a Stripe webhook (`checkout.session.completed`) at `/webhooks/stripe` to mark invoices paid the moment they're paid.

Not on Stripe? Set a `payment_url` (any pay link) or bank details, and they're printed on every invoice.

## Send email

Set `SMTP_URL` and `MAIL_FROM`. Any provider works:

```sh
SMTP_URL=smtps://resend:re_xxx@smtp.resend.com:465
MAIL_FROM="Northwind Studio <billing@northwind.studio>"
```

Without email, your assistant gives you the PDF and you send it yourself.

## Host it

For assistants that connect by URL (Claude.ai connectors, Poke, ChatGPT and others), run Duly on a server:

```sh
docker build -t duly .
docker run -p 4747:4747 -v duly:/data \
  -e DULY_TOKEN=$(openssl rand -base64 24 | tr -d '/+=') \
  -e DULY_PUBLIC_URL=https://invoices.example.com \
  duly
```

Then add `https://invoices.example.com/mcp/<DULY_TOKEN>` as a custom connector. The dashboard is at `https://invoices.example.com/?token=<DULY_TOKEN>`.

Duly won't listen beyond localhost without a token.

## Settings

| Variable | |
|---|---|
| `DULY_DATA_DIR` | Where invoices are kept. Default `~/.duly` |
| `DULY_PUBLIC_URL` | Public address, for client links |
| `DULY_TOKEN` | Access token for the dashboard and remote MCP |
| `HOST`, `PORT` | Where `serve` listens. Default `127.0.0.1:4747` |
| `STRIPE_SECRET_KEY` | Pay links on invoices |
| `STRIPE_WEBHOOK_SECRET` | Instant paid status |
| `SMTP_URL`, `MAIL_FROM` | Sending email |

Your business details (name, address, tax ID, bank details, design, logo) are set by talking to your assistant.

## Your data

Everything is in one SQLite file, `~/.duly/duly.db`. Back it up by copying it. PDFs are written to `~/.duly/pdfs`. No account, no tracking, nothing sent anywhere you didn't set up.

## Tools

`setup_business` `get_business` `add_client` `update_client` `list_clients` `create_invoice` `update_invoice` `get_invoice` `list_invoices` `who_owes_me` `send_invoice` `send_reminder` `mark_sent` `mark_paid` `mark_unpaid` `void_invoice` `delete_draft` `duplicate_invoice` `sync_payments`

## Develop

```sh
npm install
npm test        # builds, then runs the tests
npm run build && node dist/cli.js serve
```

## Also from the maker of Duly

**[LockIn](https://lockinmcp.com/?utm_source=duly&utm_medium=readme)** blocks distracting sites while you work, run by the same assistant. Say *"lock in for two hours on the Brightside site"* and it blocks the rest, across every browser, until you're done. Duly bills the hours. LockIn protects them.

## License

MIT. Fonts are under the SIL Open Font License (see `assets/fonts`).
