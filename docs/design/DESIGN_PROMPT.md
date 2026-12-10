# Collab Docs: design prompts (for Gemini "Nano Banana")

How to use: open one new Gemini chat, choose image generation (Nano Banana), paste **Prompt 0 + Prompt 1** as the
first message, then send Prompts 2 to 5 one at a time in the same chat so the style stays consistent.
Every screen is a flat, front-on 16:9 desktop screenshot (1440 x 900), no device frame and no perspective.

---

## Prompt 0: shared design system (paste with every first message)

Design a high-fidelity web UI screen for **Collab Docs**, a lightweight collaborative document editor. Style: calm,
editorial, "quiet confidence", the polish of Linear and Notion with the warmth of a paper notebook. Light theme only.
Flat, front-on desktop screenshot at 1440 x 900, 16:9, crisp and pixel-aligned, all text legible and spelled exactly as
given. No browser chrome, no device mockup, no drop-shadowed perspective, no stock photos, no decorative gradients
on the app surface.

Design system (use it exactly on every screen):
- **Colour.** App canvas warm paper-grey #F5F3EE. Surfaces white #FFFFFF. Ink (text) #1F1D1A. Muted text #6F6A60.
  Hairline borders #E6E2D9. One accent only: deep indigo #4338CA (hover #3730A3, soft tint #EEF0FF). Role badges:
  Owner = green text #0F7B4F on #E3F4EA; Can edit = indigo text #3730A3 on #EAEBFF; View only = stone text #5E5A52
  on #EEEBE4. Warning amber #FFF3D1 with border #E9C766. Danger crimson #B42318 on #FCE9E7.
- **Type.** UI text in Inter (14 px body, 12.5 px meta, 600 for labels and buttons). Document titles, the document
  body and the wordmark in Newsreader (a refined editorial serif): page title 28 px, document body 17 px / 1.7.
- **Shape.** 12 px radius on cards and dialogs, 8 px on buttons and inputs, full pills for badges. 1 px hairline
  borders, very soft shadows (0 1px 2px and 0 8px 24px at about 6% black), generous whitespace, 8 px spacing grid.
- **Icons.** One consistent set of thin 1.75 px stroke line icons (Lucide style). No emoji.
- **Avatars.** Initial-in-a-circle, each person with their own muted colour: Alice indigo, Bob amber, Carol teal.
- **Logo.** A small indigo rounded square with a white folded-page glyph, followed by the wordmark "Collab Docs" in
  Newsreader semi-bold.
- **Buttons.** Primary = solid indigo, white text. Secondary = white with hairline border. Ghost = text only.
  Danger = solid crimson. Height 36 px.
- **Top bar.** 56 px high, white, hairline bottom border. Logo and wordmark on the left. On the right a person chip
  (avatar + first name) and a ghost "Sign out" button.

Hard rule: **do not invent features.** No sidebar, no search box, no templates, no comments, no notifications, no
settings, no dark-mode toggle, no pricing, no footer links. Only the elements named in the screen description.

---

## Prompt 1: Sign in

Screen: **Sign in**. Split layout. Left half (canvas colour #F5F3EE): the logo and wordmark top-left; centred
vertically a large Newsreader headline "Write together, share with care." (about 48 px, two lines), under it one muted
sentence "A lightweight collaborative editor with owner, editor and view-only access." Below, a quiet illustration made
only from flat UI shapes: three slightly overlapping white document cards with hairline borders and faint text lines,
and three small avatar circles (A indigo, B amber, C teal) overlapping at a card corner. Right half (white): a
centred 400 px sign-in card. Card title "Sign in as a demo user" (Newsreader 24 px), muted line "Open the same document as
different people to see owner, editor and view-only access." Then three full-width person rows, each a bordered
button with avatar, bold name and muted email: "Alice Anderson, alice@example.com", "Bob Brown, bob@example.com",
"Carol Chen, carol@example.com", with a chevron at the right of each row, and Alice's row shown in its hover state
(indigo border, #EEF0FF background). Under the rows, small muted text: "Demo sign-in only: there are no passwords."

## Prompt 2: Document list (same design system, same chat)

Screen: **Document list**, signed in as Bob. Top bar as in the design system with the chip "Bob". Content in a centred
column 880 px wide on the canvas colour. Page header: title "Your documents" in Newsreader 32 px. To the right of it a
primary button "New document" with a plus icon and a secondary button "Import file" with an upload icon. Under the
header one muted line: "Import supports .txt, .md, .docx (max 2 MB). It creates a new editable document."

Section 1 heading "My documents" with a small count pill "3". Three white rows (cards, 12 px radius, hairline border,
the first row in a subtle hover state with a slightly darker border and a faint trash icon revealed at the right):
1. "Bob's private notes", meta "Owned by you · private · Edited Dec 10, 2:41 PM", badge Owner.
2. "Meeting notes", meta "Owned by you · shared with 1 person · Edited Dec 9, 11:05 AM", badge Owner.
3. "Project brief", meta "Owned by you · private · Edited Dec 8, 4:20 PM", badge Owner.
Each row starts with a 40 px rounded tile in #EEF0FF holding an indigo document icon, then the title in Newsreader
18 px, then the muted meta line in Inter 12.5 px, and the role badge at the right.

Section 2 heading "Shared with me" with count pill "1". One row: "Welcome to Collab Docs", meta "Shared by Alice Anderson ·
Edited Dec 10, 9:12 AM", badge "Can edit" (indigo). Shared rows have no delete control.

## Prompt 3: Editor, owner view (same design system, same chat)

Screen: **Document editor**, signed in as Alice, document "Welcome to Collab Docs". Top bar: at the left a ghost button
with an arrow-left icon "All documents", then the document title as an editable field in Newsreader 20 px semi-bold
(subtle hairline appears on hover), then a small green check and the status text "Saved" in muted green. At the right
the person chip "Alice" and "Sign out". Directly under the top bar a slim secondary strip: green "Owner" badge on the
left, and on the far right a primary button with a people icon "Share (2)".

Under that a formatting toolbar on white, hairline borders, 44 px high: undo and redo icon buttons, a divider, a
dropdown showing "Paragraph" with a chevron, a divider, icon buttons Bold (active state: indigo tint background),
Italic, Underline, a divider, Bulleted list and Numbered list icon buttons. Icon buttons are 32 px squares with
6 px radius.

Below, on the paper-grey canvas, a centred white document sheet 760 px wide with a very soft shadow, 64 px padding. The
content in Newsreader: heading "Welcome to Collab Docs" 32 px; a paragraph "This is a small collaborative editor. Try
formatting this text, then open the Share dialog to give Bob or Carol access." (17 px); a heading "What you can do" 22 px;
a bulleted list of three items: "Format text with bold, italic and underline", "Create headings and lists", "Import
.txt, .md and .docx files". A thin indigo text caret after the last item.

## Prompt 4: Share dialog (same design system, same chat)

Screen: the same **editor** as the previous screen, dimmed behind a 45% dark scrim, with a centred **Share dialog**
(white, 12 px radius, 520 px wide, large soft shadow, 24 px padding). Title in Newsreader 22 px: "Share “Welcome to
Collab Docs”" and a ghost close (X) icon at the top right. First an add-person row: an email input with placeholder
"Add a person by email", a small select showing "Can edit" with a chevron, and a primary button "Share". Under it a
small section label "People with access" (uppercase, letter-spaced, muted). Three rows with avatar, name in bold and
muted email: "Alice Anderson, alice@example.com" with a green "Owner" badge; "Bob Brown, bob@example.com" with a
compact select "Can edit" and a ghost "Remove" button; "Carol Chen, carol@example.com" with a compact select
"View only" and a ghost "Remove" button. At the bottom right a secondary button "Done".

## Prompt 5: Editor, view-only plus conflict state (same design system, same chat)

Make **two** screens in one image, stacked vertically with a small gap, each a 1440 x 450 crop of the editor.

Top screen: **view-only**. Signed in as Carol, document "Q1 planning notes". Top bar with "All documents", the title as
plain non-editable Newsreader text, status "Read-only" in muted text, chip "Carol". The strip under it shows a stone
"View only" badge and the muted text "Owned by Alice Anderson · you can read but not change this document". There is
**no** toolbar and no Share button. The white sheet shows a Newsreader heading "Q1 planning notes" and two lines of
text.

Bottom screen: **save conflict**. Signed in as Bob, editing "Welcome to Collab Docs". Status text in crimson,
semibold: "Conflict". Directly under the strip a full-width crimson-tinted banner (#FCE9E7, hairline #F3C2BF) with an
alert icon and the text "Someone else saved this document while you were editing. Load their version (your unsaved
edits here are discarded), or keep yours and overwrite theirs." with two buttons on the right: secondary "Load latest"
and solid crimson "Keep mine". The toolbar and the sheet continue below.
