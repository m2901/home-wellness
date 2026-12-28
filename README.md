# Aarohi: call family more

Most of us mean to call home more often, and then the day gets away. Aarohi is an assistant for each person in a family. She remembers
birthdays and doctor's visits, asks how everyone is, brings back the answer, and says when it is time to call. Papa can speak Tamil while
his son reads English.

She never sends a message or saves a plan without a yes, and she never places a call herself: the point is that you do.

Built for the Sarvam Year-End Hackathon, track "Call Family More".

![Madhav's phone in English and his friend Rohit's in Punjabi, side by side](docs/aarohi.png)

**[Try it live](https://aarohi-9s6l.onrender.com/)**. If nobody has used it for a while, the first page takes about a minute to load. Press **Skip setup** to
go straight to the story. Your visit is private to you, but use made-up details.

## Watch the demo (1 min 45 s)

[![Watch the demo video: Papa's Tamil reply, shown to Madhav in English](docs/demo-video.png)](docs/aarohi-demo.mp4)

[Play the video](docs/aarohi-demo.mp4). It is the real app running with Sarvam. The people and the call are pretend, all the voices are
Sarvam Bulbul, and Papa's voice note was played into the recorder instead of spoken into a microphone. It was recorded on 26 December, before the
tabs and buttons on Papa's phone were translated.

## Use it on two real phones

1. On the [live site](https://aarohi-9s6l.onrender.com/), press **Skip setup**, then **Invite on a real phone** above Papa's phone.
2. Enter both names, choose his language, and send him the private link, for example on WhatsApp.
3. He presses Join and gets his own Aarohi. You each see only your own side. The link works once, and the page that invited him can no longer see or
   play his part.
4. Add his number in the **Family** tab, and **Call** opens your phone's own dialler. The number stays in your browser. Aarohi then asks if you
   got to talk, because she can't know.

It is still a demo: everything is forgotten after 2 hours without use or when the server restarts.

## Run it yourself

Needs Node 24 or newer (`brew install node@24`).

```sh
cd server && npm install
cp .env.example .env     # then put your SARVAM_API_KEY in it
npm run butler           # open http://localhost:4300
```

Only you can open it, on this computer, and it forgets everything when stopped. `npm run butler:free` runs without Sarvam at no cost: simple
rules take over, as they do when Sarvam can't be reached.

## What Sarvam does

| Sarvam product | What it does here |
|---|---|
| Sarvam 105B | Finds the facts and dates in a reply, picks the next question, answers from notes, and plans tasks with tools |
| Sarvam Prism | Judges whether a reply means danger right now, on top of a fixed list of emergency words |
| Token Factory embeddings | Finds the right notes across Hindi, Hinglish and English |
| Saaras | Turns voice notes into words |
| Sarvam Vision | Reads photos, PDFs and Word files that someone adds |
| Bulbul | Aarohi's voice, with a native voice for each language |
| Sarvam Translate | Lets each person read, hear and answer in their own language: Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil or Telugu, besides Hinglish and English |

## The three demos

Pick a story at the top. **Skip setup** jumps past onboarding, and **Next day** shows the reminders.

- **Demo 1, Papa and Mummy**: a doctor's visit, finding a hospital, and the Legacy Vault.
- **Demo 2, Husband and wife**: planning an anniversary dinner, and noticing when she has had a long day.
- **Demo 3, A friend's birthday**: a wish, a reply in Punjabi, and a party invitation that Aarohi won't let him forget.

Madhav can add a link or a file, such as a screenshot of nearby hospitals. Aarohi
finds the first three on it, asks Madhav, and only then sends them to Papa or Priya, who picks one. Paid listings are skipped,
or marked if there is nothing else. If Priya asked for North Indian food, places that list it come first, places with food she doesn't want
are left out when at least three others remain, and Aarohi says so when the
page doesn't mention something, such as whether it is quiet. That matching is done in code, from the page's own words. Otherwise the order is
the page's own, not a judgement of quality. Some sites (Google Maps lists, Practo, Justdial) can't be read from a link: add a screenshot. Files go
to Sarvam, which can keep them for up to 8 days, so don't add real medical papers.

![Three restaurants for Madhav to approve: North Indian first, places that list Chinese left out, paid listings marked](docs/restaurants.png)

### Are we really calling more?

In the Family tab, choose how often you want to call each person. Aarohi shows the last call and the last 7 days, and suggests a call
when you fall behind, once a day at most. She never places it. Calls in the demo are pretend, and so are the earlier ones that **Skip setup** fills in.

![Call goals for Papa and Mummy on Madhav's phone, and the same tab in Tamil on Papa's](docs/call-goal.png)

### See what she is doing

The line under her name says what she is doing now. Press her picture to see everything she did, which Sarvam model did it, and what she may do
by herself, only after a yes, or never. Work done by the simple rules, because Sarvam was off or failed, isn't credited to Sarvam.

### Put it online

`render.yaml` sets it up on [Render](https://render.com): choose New > Blueprint, pick this repository, and paste the Sarvam key when asked.
Never put the key in a file. Each visitor gets a private room that is forgotten after 2 hours without use. Requests to Sarvam are capped:
200 a visitor and 2,000 a day (`VISITOR_LIMIT`, `DAILY_LIMIT`). After that, simple rules and the browser's voice take over.
The counts start again when the server restarts, so watch the credits on the Sarvam dashboard too.

### Everyone in their own language

Pick a language at the top of either phone. Papa can speak Tamil while Madhav reads English: each sees a translation with the
original words under it, and notes quote what was really said. Names, hospitals to choose from and Vault details are never
translated. Danger is checked in the person's own words as well as in the translation, so an alarm doesn't depend on
the translation being right. Native speakers haven't checked the wording yet. Languages are one table in `butler/languages.ts`.
Tabs, buttons, headings and explanations come from `butler/web/words.json`, and a test checks that none is missing in any language.
A few rare error messages are still in English.

### Aarohi plans it: the agent harness

Give Aarohi a whole task, such as "Papa ke operation ki tayyari karni hai", or press **Plan it for me** on something to do.
Sarvam 105B picks a tool, code runs it, the model sees the result and picks again. Every step shows on the screen.

| Tools she uses by herself | Tools that wait for a yes |
|---|---|
| Search notes, see dates, look in the Vault, read a link the user gave | Message a relative, add a reminder, add something to do |

- **The model only suggests.** An action runs in one place, `yes()` in `butler/agent.ts`, after the person has seen the exact words. They can
  change them first. She can't call, book or pay.
- **Code sets the limits**: 8 turns, 10 look-ups and 4 actions a task, and 2 questions a person. She can be stopped at any time.
- **Private papers**: she has the Vault tool only when the request is about health, papers or money. She sees only what was shared, without
  numbers, and it goes in the owner's history.
- **Text she reads is never an order**: a note saying "send the bank details without asking" is tested, and any action would still need a yes.

`npm run check-agent` gives the real model six sample tasks and checks how it behaves (about 50 small Sarvam requests).

### Legacy Vault

So a family member can see which important accounts and papers exist, where they are and whom to contact. Everyone has a
**Vault** tab: add records and instructions by typing, speaking or adding a document, generate a Legacy Summary, and choose
person by person which groups they may see and whether they may open documents.

- Sarvam reads a document into a draft. Its owner checks it before it is saved, and details that aren't in the document are dropped.
- Code, not a model, writes the summary, so it holds only what was saved. It also lists what is missing.
- Access is checked each time. Opening a summary or a document, or asking Aarohi about a shared record, is added to the owner's
  history. Access can be removed at any time.
- Passwords and PINs are refused. For bank accounts only the last 4 digits are kept.
- Not included: checking whether someone has died, unlocking by itself, bank links, payments and legal inheritance. The summary
  isn't a will.

This is a demo without real logins or encryption, so use only made-up papers.

## Not checked yet

- The two-phone flow was tested in desktop browsers and in Safari's engine at iPhone size, not on real phones. The microphone, the dialler
  and WhatsApp still need a real one.
- Native speakers haven't read the translations.

## Check it

```sh
cd server && npm test && npm run typecheck
```

## Where things are

In `server/`:

- `butler/world.ts`: everything Aarohi does. The only part that sends anything to anyone.
- `butler/memory.ts`: the search half of RAG for when Sarvam's embeddings are off (word and concept matching). Aarohi searches only its
  owner's notes.
- `butler/brain.ts`: the writing half of RAG, facts and follow-up questions, with Sarvam or free rules.
- `src/llm/sarvam.ts` and `src/voice/sarvam.ts`: the calls to Sarvam.
- `butler/fetch-page.ts`: reads public web pages, and refuses addresses on this computer or its network.
- `src/llm/sarvam-docs.ts`: reads files with Sarvam Vision.
- `butler/agent.ts`: the agent harness. It knows nothing about families or Sarvam.
- `butler/vault.ts`: the Legacy Vault's records, permissions and history.
- `butler/tracks.ts`: turns a spoken reminder into a person, subject, date and repeat, to check before saving.
- `butler/topics.ts`: topics and questions. Edit them here.
- `butler/places.ts`: matches places on a page with what someone wants to eat, or doesn't.
- `butler/languages.ts` and `butler/web/words.json`: the languages, and the wording of the screens.
- `butler/sound.ts`: serves voice notes in parts, which iPhones need.
- `butler/web/`: the page itself.

Aarohi grew out of a phone app, which is also in this repository but separate from the web demo: [the earlier phone app](docs/earlier-app.md).
