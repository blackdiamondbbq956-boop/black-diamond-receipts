# Airtable Schema — Receipt Workflow

You need **two tables** in your Airtable base. Field names below must match exactly (Airtable is case-sensitive on field names).

---

## Table 1: `Managers`

One row per person allowed to submit receipts (the 6 employees who are managers, plus the owner if you also submit).

| Field name   | Type                              | Notes                                                                 |
|--------------|-----------------------------------|-----------------------------------------------------------------------|
| `Name`       | Single line text                  | Display name, e.g. "Marcus T."                                        |
| `Phone`      | Phone number                      | Format: `+15125551234`. Country code required. Used to identify them. |
| `CashApp`    | Single line text                  | Their `$cashtag`, e.g. `$marcust`. Optional but recommended.          |
| `Location`   | Single select: `Location A`, `Location B`, `Both` | Which store they work at. Optional.                |
| `Active`     | Checkbox                          | Uncheck to disable a manager without deleting the row. Optional.      |

> The code looks up by `Phone` (last 10+ digits compared loosely), so make sure the WhatsApp number they message from matches.

---

## Table 2: `Receipts`

One row per receipt submitted.

| Field name        | Type                              | Notes                                                        |
|-------------------|-----------------------------------|--------------------------------------------------------------|
| `Receipt ID`      | Formula                           | Formula: `"R-" & RIGHT("000" & RECORD_ID(), 4)` — gives short IDs like `R-XF3A`. (Or use Autonumber.) |
| `Manager`         | Link to another record → `Managers` | Linked to the manager record.                              |
| `Manager Name`    | Single line text                  | Cached for quick reading even if the link changes.           |
| `Amount`          | Currency (USD)                    | Total paid. Filled by Claude OCR; you can edit if wrong.     |
| `Vendor`          | Single line text                  | Store name read from the receipt.                            |
| `Location`        | Single select (same as Managers)  | Cached from the manager.                                     |
| `Status`          | Single select: `Pending`, `Approved`, `Rejected`, `Paid` | Workflow state. Defaults to Pending.   |
| `Submitted At`    | Date & time (with time, GMT)      | Auto-filled by the code.                                     |
| `Decided At`      | Date & time (with time, GMT)      | Auto-filled when you approve/reject.                         |
| `Approved By`     | Single line text                  | Auto-filled with the value of `OWNER_NAME`.                  |
| `From Phone`      | Single line text                  | The sender's WhatsApp number, used to look them up later.    |
| `Notes`           | Long text                         | OCR notes + any caption the manager typed with the photo.    |
| `Receipt Photo`   | **Attachment**                    | The photo. The code uploads it via Airtable's attachments API. |

> **Important**: Use exactly the field name `Receipt Photo` (with a space) — that's what `lib/airtable.js → attachReceiptPhoto` writes to.

---

## How to create the Personal Access Token

1. Go to <https://airtable.com/create/tokens>
2. Create a token with these scopes:
   - `data.records:read`
   - `data.records:write`
3. Add **access** to your Black Diamond base.
4. Paste the `pat...` token into Replit Secrets as `AIRTABLE_API_KEY`.

## Where to find your Base ID

Open your base in a browser. The URL looks like:
`https://airtable.com/appAbCdEfGhIj1234/tbl...`
The `appAbCdEfGhIj1234` part is your `AIRTABLE_BASE_ID`.

---

## Optional: views you'll want

In `Receipts`, create these views to make life easier:

- **Pending approval** — filter `Status = Pending`, sort by `Submitted At` desc.
- **Approved unpaid** — filter `Status = Approved`, sort by `Decided At` desc.
- **This week** — filter `Submitted At` is within the past week, group by `Manager Name`.
