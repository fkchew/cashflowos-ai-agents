# 📄 Quotation Agent — ZUS Furniture

Turns a customer's WhatsApp message or email/tender into a quotation, using **your** prices.
Lives in your Telegram bot. Every quote waits for your ✅ before it's final, and the PDF
comes to **you** to forward. It never talks to a customer.

## The 4 steps

1. **When:** you forward or paste a customer's WhatsApp or email enquiry into the bot (e.g. start
   with `quote:`), plus your prices. Also every morning: approved quotes with no reply for 3 days.
2. **Look at:** the items and quantities in the enquiry, the unit prices and delivery &
   installation fee **you type**, whether the customer is already a lead/customer, your house terms.
3. **Propose:** a quotation with items × quantity × your price, delivery & installation, total,
   valid 7 days, 50% deposit to confirm and balance before delivery, shown as a preview with ✅ Approve / ❌ Reject.
4. **Ask before:** every quote becomes final, any discount, any change to a quote (a correction is a
   new quote that replaces the old one), and every follow-up message.

## The zones

| Zone | Action |
|---|---|
| 🟢 Autopilot | Read the pasted enquiry, pull out customer + items |
| 🟢 Autopilot | Save the draft quote (status `draft`) |
| 🟢 Autopilot | Add a new customer as a lead (`/undo` available) |
| 🟢 Autopilot | "Customer accepted" → mark quote `accepted` + add "Schedule delivery" task (`/undo` available) |
| 🟡 Ask-first | Finalise a quote → PDF sent to **you** |
| 🟡 Ask-first | Any discount (shown in ⚠️ on the approval card) |
| 🟡 Ask-first | Any change to price / fee / terms (a revised quote needs a new ✅) |
| 🟡 Ask-first | 3-day follow-up WhatsApp draft, which **you** send |
| 🔴 Never | Message a customer on WhatsApp / email / anywhere |
| 🔴 Never | Take or refund money, issue an invoice, delete a quote or customer |

The 🔴 actions don't exist as code anywhere in this agent, so no prompt can switch them on.

## Where the code is

| Piece | File |
|---|---|
| House terms (7 days, 50%, 3-day follow-up), maths, PDF | `lib/quotes.ts` |
| Bot tools: `draft_quote`, `mark_quote_accepted`, `resend_quote_pdf` | `lib/bot-actions.ts` |
| Executors (`quote-draft`, `quote-finalise`, `quote-accepted`, `quote-followup`) + daily check | `agents/registry.ts` |

Quotes are rows in `records` with `category = 'quote'` and status
`draft → quoted → accepted` (or `superseded`). Run the follow-up now with `/quote-followup`.

## Try it

```
quote: Hi boss, I'm Lim from Taman Desa (012-345 6789). Want 1 x L-shape sofa grey,
2 x coffee table oak. Delivery to Cheras.
Sofa RM2,380, coffee table RM450 each, delivery & installation RM120
```
