# Building the "Da comprare" Shortcut

A step-by-step guide for each iPhone. With it, a book goes on the wishlist straight from Amazon's share sheet, without opening the app. The script side is already live. Action names are in English, with the Italian name in brackets.

## 1. Start from the scanning Shortcut

In Shortcuts, long-press your scanning Shortcut → **Duplicate** (Duplica), then open the copy. You need three things from it:

- **The web app's address:** the one ending in `/exec` in its "Get Contents of URL" action.
- **The `secret` value:** the text in its `secret` field.
- **How its request is set up:** POST with a JSON body.

Delete every other action in the copy.

## 2. Name it and put it in the share sheet

Tap the name at the top → **Rename** (Rinomina) → `Da comprare`. Then tap **ⓘ** (Dettagli) → turn on **Show in Share Sheet** (Mostra nel foglio di condivisione) → Done.

## 3. Set what it receives

A new block appears at the top: "Receive **Any** input from **Share Sheet**". Tap **Any** and leave only **URLs** and **Text** ticked.

Under it, tap "If there's no input" (Se non c'è input) → **Get Clipboard** (Ottieni appunti). That way it also works when you copy a link and run it from the widget.

## 4. Ask who wants the book

Add **List** (Elenco) with these items: `Papà`, `Mamma`, `Tommi`, `Vitto`, `Checco`, `Giachi`, `Gio`, `Ale`, `Per tutti`.

Below it add **Choose from List** (Scegli da elenco) and set its prompt to `Chi lo vorrebbe?`.

On a phone only one person uses, skip both: add a **Text** (Testo) action with just their name.

## 5. Send it to the script

Add **Get Contents of URL** (Ottieni contenuti di URL):

- **URL:** the `/exec` address from step 1.
- **Method:** POST.
- **Request Body:** JSON, with four **Text** fields:

| Key | Value |
|---|---|
| `secret` | the same secret as the scanning Shortcut |
| `action` | `wish` |
| `url` | the blue **Shortcut Input** variable (Input comando rapido) |
| `by` | the blue **Chosen Item** variable (Elemento scelto), or the Text from step 4 |

Insert `url` and `by` as variables with the bar above the keyboard. Don't type them.

## 6. Show the answer

Add **Get Dictionary Value** (Ottieni valore dizionario) and set it to get the value for key `message` in **Contents of URL**.

Then add **Show Notification** (Mostra notifica) with that **Dictionary Value**.

## Try it

1. In the Amazon app, open a printed book → **Share** (Condividi) → **Da comprare**. If it isn't in the row of apps, tap **More / Edit Actions** at the bottom of the share sheet and add it.
2. The first time, iOS asks whether "Da comprare" may connect to script.google.com: tap **Always Allow**.
3. Pick a name. After a few seconds you should see "✓ «Titolo» tra i libri da comprare".
4. The book shows in the app under Da comprare, and in the sheet's Wishlist tab.

## If the notification says…

- **"secret non valido":** the `secret` field doesn't match the scanning Shortcut.
- **"Non è un link di Amazon":** the `url` field isn't set to Shortcut Input.
- **"Da Amazon (B0…)":** normal for some Kindle-only books, whose title Amazon won't give the script. Fix the title in the app with Modifica.
- **Already on the list or already in the library:** the notification says so, and nothing is added twice.

## The other phones

On a phone that has the Shortcut working: **Share → Copy iCloud Link** (Copia link iCloud) and send it to the others. The secret travels with it, so send it only to family.
