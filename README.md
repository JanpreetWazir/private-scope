# Private Scope

A Chrome extension that turns a bug bounty program's scope into a clean list you can copy or save.
Works on HackerOne, Bugcrowd, Intigriti and YesWeHack.

- Wildcards stay as `*.example.com`; everything else becomes `https://example.com`.
- Out-of-scope targets are kept in their own tab, with a warning when one falls inside an in-scope wildcard.
- Apps, repos, IP ranges and plain-text items go under **Other**.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder.
3. Click the icon and turn the switch on. The page refreshes and its scope appears.

After updating the files, click the reload icon on the Private Scope card in `chrome://extensions`.

## Where it works

| Site | Pages |
|---|---|
| HackerOne | A program, My Programs, invitations, Opportunities |
| Bugcrowd | A program, Engagements, invites |
| Intigriti | A program, invitations, or any program list (reads the programs showing, so your filters apply) |
| YesWeHack | A program, invitations, program lists |

## Privacy

- Off by default. When off, nothing runs on any site. When on, scopes are read only when you open the popup.
- It uses your existing login, only reads, and never accepts or declines an invitation.
- Nothing is sent anywhere except the bounty site you are on. YesWeHack's login header is reused in the page for YesWeHack's own API and is never stored.

## Limits

Exclusions written only in a program's policy text are mostly not detected. Always read the policy before testing.

## Tests

```
node --test test/*.test.js
```
