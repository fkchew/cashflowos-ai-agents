# 📣 Content Agent — ZUS Furniture

Writes your social posts for **Xiaohongshu (小红书)**, **Facebook** and **Instagram**. It lives in your
Telegram bot. Every post waits for your ✅, and **you** post it yourself; the agent has no way to post.

## The 4 steps

1. **When:**
   - you send a product photo captioned `post` + a few words
   - you type an idea ("write a post about our new oak dining sets")
   - you tell it about new stock or a promotion
   - every **Monday morning**, when it plans the week
2. **Look at:**
   - your photo and your words
   - this week's plan
   - recent posts, so it doesn't repeat itself
   - the house style: a mix of warm home lifestyle and practical tips
3. **Propose:**
   - **XHS** in Simplified Chinese: a title, the body and topic tags
   - **Facebook + Instagram** each get a Chinese version and a Bahasa Melayu version
   - hashtags and one photo tip
   - all of it shown in full, followed by ✅ Approve / ❌ Reject
4. **Ask before:**
   - any post becomes "scheduled" (ready to post)
   - a post is moved or skipped in the plan

## The zones

| Zone | Action |
|---|---|
| 🟢 Autopilot | Draft captions from your photo or idea (saved as a `draft` in the Content tab) |
| 🟢 Autopilot | Monday: plan **7 posts** for the week (saved as ideas and the list sent to you) |
| 🟢 Autopilot | Rewrite a draft when you ask ("shorter", "more casual"); a fresh ✅ card follows |
| 🟢 Autopilot | "I posted it" → mark the post `posted` (`/undo` available) |
| 🟡 Ask-first | Approve a post → `scheduled`, and the copy-ready text per platform is sent to **you** |
| 🟡 Ask-first | Move a post to another day, or skip it |
| 🔴 Never | Post to XHS / Facebook / Instagram (there is no posting code) |
| 🔴 Never | Reply to comments or DMs, or message customers |
| 🔴 Never | Mention prices, RM amounts, discounts or promo values (it always writes 私信询价 / PM untuk harga) |
| 🔴 Never | Make "cheapest / best" claims, promise delivery or free delivery, or say "ready stock" unless you said so |

## Safety net

Every draft is scanned by plain code (not the AI) for prices, discounts, "cheapest/best" claims,
delivery promises and stock promises. If one slips in, the agent rewrites the draft once. If it's still
there, the ✅ card shows **⚠️ Check before approving**.

An Approve card for an older version of a post won't work after a rewrite. Only the newest text can be
scheduled.

## How to use it (Telegram)

- 📸 Photo + caption `post Walnut bookshelf, 5 tiers, new arrival` → captions + ✅ card
- 📸 Photo + caption `post 3` → fills in idea 3 of this week's plan using your photo
- "write post 5" / "write Wednesday's post" → a post from the plan, without a photo
- "make it shorter / more practical" → rewrite
- "plan this week" → make the 7-post plan now
- "I posted the bookshelf post" → marked posted
- "move the sofa post to Friday" / "skip Sunday's post" → ✅ card

## Change the rules

Tone, languages and the never-list are in `lib/content-agent.ts` → `CONTENT_RULES`.
Posts per week is `WEEKLY_POSTS`.
