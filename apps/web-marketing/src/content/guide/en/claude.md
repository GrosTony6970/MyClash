---
title: Use MyClash from Claude
description: 'Connect your own Claude to MyClash: ask about your bouts or your event, and let Claude prepare changes that you approve.'
order: 37
section: beyond
---

**What you'll learn:** how to connect Claude to your MyClash account, what you can ask, and how a change is
approved.

Claude is an AI assistant made by Anthropic. Once connected, it can read what _you_ can read on MyClash, and
answer in plain words. If you organise an event, it can also prepare changes, which you approve in the chat.

This uses your own Claude account. It is separate from the AI tools inside MyClash (see
[AI features](/en/guide/ai-features)), and needs no AI key from your club.

## Connect it

You need a MyClash account and a Claude account. Claude's free plan allows one connector of this kind.

1. On a computer, open [claude.ai/customize/connectors](https://claude.ai/customize/connectors), or click
   **Plugins** in Claude's menu and pick **Connectors**.
2. Click **Add**, then **Add custom connector**.

   ![Claude's Add menu, with Add custom connector](../../../assets/guide/37-claude-add-menu.png)

3. Paste this address in **Server URL**:

   ```text
   https://api.myclash.fr/api/v1/mcp
   ```

   Claude warns that Anthropic has not verified this connector. It says so for every connector added by
   hand. Check that the address is exactly the one above, then click **Continue**.

   ![Claude's window for a custom connector, with the MyClash address and the warning](../../../assets/guide/37-claude-address.png)

4. If Claude asks for a name, write MyClash. Leave the sign-in method as it is, and click **Add**.
5. Claude opens MyClash. Sign in if asked, read the page, and press **Approve**.

![The page that asks for your approval, with the Approve and Deny buttons](../../../assets/guide/37-claude-approve.png)

MyClash is then in your list of connectors, with its address, api.myclash.fr.

![Claude's list of connectors, with MyClash in it](../../../assets/guide/37-claude-connected.png)

In a team or company plan, an owner of the Claude organisation adds the address first. Then each person clicks
**Connect**.

In a conversation, the **+** button and **Connectors** turn MyClash on or off.

_The names of Claude's own buttons can change: they belong to Anthropic._

## What to ask

**As a fighter, a referee or an instructor**

- "When is my next bout, and on which piste?"
- "How many bouts did I win this year?"
- "Which pools do I referee on Saturday?"
- "Who is leading the longsword tournament?"

**As an organiser**

- "Which pistes are running late?"
- "Who is on the list but in no tournament?"
- "How long before the sabre pools are over?"
- "Compare the clubs at this event."

Claude sees what you see, no more. Questions about the running of a tournament are for admins at first. On the
event's overview, under **Query settings**, **Who can use queries?** opens them to the event's referees or to its
fighters.

## Let Claude prepare a change

An **Admin** can ask for work, not only for answers:

- "Create a test event on 14 March in Lyon, with three pistes."
- "Add these twelve people and enter them in the longsword tournament."
- "Make pools of 6, then a bracket of 8."
- "Assign the referees."

Claude does not change anything yet. It writes a **draft**, tells you what will change, and asks. You answer yes
or no:

- **Yes**: MyClash checks everything again, then makes the change.
- **No**: the draft is thrown away.

You have ten minutes to answer. After that, ask again, or open **AI Assistant** in the event's menu: the draft
waits there too, and another admin can read it.

To replace the referee of one bout, the **Editor** role is enough. The referee rules apply as always: Claude cannot
put somebody on their own bout.

Read the summary before you say yes. Claude can misunderstand you, and it is your yes that counts.

## What Claude cannot do

- Score a bout, give a card, or record a forfeit.
- Start, complete or archive an event or a tournament.
- Change anything at an event that is over.
- Check people in, send a notification, or touch the referees' pay.
- Create a venue, or change a tournament's scoring and penalties.

## Privacy

- What Claude reads for you goes to Anthropic, the company that runs it. This includes the names and results of
  other people that you can see.
- Claude never receives the email or the birth date of another person.
- If you give it an email to add somebody, that email goes to Anthropic. MyClash wipes its own copy when you answer,
  or within two days.

MyClash accepts Claude only, no other assistant.

## Disconnect

In your personal space on MyClash, open **Security**, then **Connected apps**, and press **Disconnect**. Claude may
keep access for up to an hour.
