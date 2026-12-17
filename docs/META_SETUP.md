# Meta (Facebook) setup for Messenger

You said App Review and Business Verification are done. This page lists only what EZ Sales AI needs
from that app so Phase 3 works. Replace `<ref>` with your Supabase project reference.

## 1. Function secrets (GitHub repository secrets, then run **Deploy functions**)

| Secret | Value |
|---|---|
| `META_APP_ID` | The app id (Meta dashboard, App settings, Basic) |
| `META_APP_SECRET` | The app secret (same page). Used to check Meta's signatures and to log owners in. |
| `META_VERIFY_TOKEN` | Any long random text you make up. You type the same text into the webhook settings below. |
| `TOKEN_ENCRYPTION_KEY` | 32 random bytes in base64. Make it with `openssl rand -base64 32`. **Never change it after Pages are connected**: every saved Page token becomes unreadable and each owner must connect again. Keep a copy somewhere safe. |
| `APP_URL` | Your web address, for example `https://app.example.com`, no trailing slash. Facebook's login ends on `APP_URL/fb-connected.html`. **Required** for Messenger now (before it was only for emails). |
| `META_GRAPH_VERSION` | Optional. Default `v26.0`, the version shown in Meta's Messenger docs when this was written. |
| `META_LOGIN_CONFIG_ID` | Optional. Only if your app uses **Facebook Login for Business**: the configuration id. Leave it empty for classic Facebook Login. |
| `FACEBOOK_REDIRECT_URI` | Optional. Only if you serve the functions on your own domain. Default: `https://<ref>.supabase.co/functions/v1/facebook-callback`. |

Also redeploy the **web** build once (Actions, Build, deploy_web): it now contains `fb-connected.html`.

## 2. Meta app dashboard

1. **Facebook Login, Settings, Valid OAuth Redirect URIs**: add
   `https://<ref>.supabase.co/functions/v1/facebook-callback` (exactly, no extra slash).
   Keep "Client OAuth login" and "Web OAuth login" on. If you use a development-mode app, the person who
   connects a Page must have a role on the app.
2. **Webhooks**: choose the **Page** object, **Edit subscription**:
   - Callback URL: `https://<ref>.supabase.co/functions/v1/messenger-webhook`
   - Verify token: the value of `META_VERIFY_TOKEN`
   - Subscribe to the fields **messages**, **messaging_postbacks**, **message_echoes**.
   Meta calls the address once to check it. A wrong token gives 403.
   EZ Sales AI also subscribes every Page the owner connects (this is the per-Page step) when the owner taps Connect.
3. **Permissions the login asks for**: `pages_show_list`, `pages_messaging`, `pages_manage_metadata`.
   They must be approved for the app (you said they are). Ask for nothing more.
4. **App settings, Basic**:
   - Privacy Policy URL: your page (already needed for Review).
   - **User data deletion**: choose "Data deletion request URL" and enter
     `https://<ref>.supabase.co/functions/v1/meta-data-deletion`
   - **Deauthorize callback URL** (Facebook Login, Settings):
     `https://<ref>.supabase.co/functions/v1/meta-data-deletion?kind=deauthorize`
5. The Messenger **Page inbox** must stay on for the Page: owner replies written there arrive as echoes and
   silence the AI in that chat.

## 3. Check it works

1. In the Meta dashboard, press **Test** or **Verify and save** on the webhook. The callback must succeed.
2. In the app: More, Agents, Connect Messenger, Continue with Facebook, pick the Page in Facebook, return, tap Connect.
3. From another Facebook account, write to the Page: "genji ache ki". The AI should answer within a few seconds
   (a short wait is on purpose, see `CHANNEL_DEBOUNCE_MS`).
4. Write in the Page inbox yourself. The AI should stay quiet in that chat for the quiet time you set.
5. Pause the AI for 1 hour and write again: no answer, and nothing is saved.
6. Disconnect: the Page disappears from the list and new messages are ignored.

If a step fails, Supabase dashboard, Edge Functions, **Logs** for `messenger-webhook`, `facebook-callback` or `channels`.
The logs show counts and error kinds, never message text, tokens or login codes.

## 4. Things I could not check (verify these once)

- The exact echo `app_id` of the Page inbox. EZ Sales AI treats **any** echo that is not from your own app as the owner
  typing (which includes Meta Business Suite auto-replies and other chatbots on the same Page). An echo with no
  `app_id` at all is ignored on purpose, so the AI can never silence itself.
- Whether your Facebook Login for Business configuration returns a user token from which `/me/accounts` lists Pages.
  If connecting fails right after Facebook, read the `facebook-callback` log line.
- Whether Meta still returns the customer's name for a Page-scoped id with your permissions. If not, chats show
  "Facebook customer"; nothing else depends on it.
- Rate limits and message sizes follow Meta's current Send API rules; the code splits replies at 1,900 characters.


# WhatsApp (Phase 6)

Same Meta app as Messenger. Written from Meta's documentation and write-ups; nothing here was run against a
real number, so check each step. Replace `<ref>` with your Supabase project reference.

## 1. Function secrets (repository secrets, then **Deploy functions**)

| Secret | Value |
|---|---|
| `META_WA_CONFIG_ID` | **Required.** The id of the Embedded Signup configuration (step 2). |
| `META_WA_COEXISTENCE` | Optional. `0` removes the "use my WhatsApp Business app number" option. |
| `WHATSAPP_FREE_SERVICE_MESSAGES`, `WHATSAPP_FREE_BUFFER`, `WHATSAPP_NEAR_RATIO`, `WHATSAPP_FEP_WINDOW_HOURS`, `WHATSAPP_FIRST_REPLY_HOURS` | Optional numbers, see `docs/phases/PHASE-6.md`. Set `WHATSAPP_FEP_WINDOW_HOURS` from Meta's pricing page (72 or up to 168). |

`META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `TOKEN_ENCRYPTION_KEY` and `APP_URL` are the same as for Messenger.
Redeploy the **web** build (Actions, Build, deploy_web) so `wa-connect.html` is published at `APP_URL/wa-connect.html`.

## 2. Meta app dashboard

1. **Facebook Login for Business, Configurations, Create configuration**: choose the **WhatsApp Embedded Signup**
   variation, select the assets and the permissions `whatsapp_business_management` and
   `whatsapp_business_messaging` (they must be in your approved scope). Copy the configuration id into
   `META_WA_CONFIG_ID`.
2. **Facebook Login, Settings, Allowed Domains for the JavaScript SDK**: add your web address (the host of
   `APP_URL`). Turn on "Login with the JavaScript SDK".
3. **Webhooks**: choose the **WhatsApp Business Account** object, **Edit subscription**:
   - Callback URL: `https://<ref>.supabase.co/functions/v1/whatsapp-webhook`
   - Verify token: the value of `META_VERIFY_TOKEN` (the same as for Messenger)
   - Subscribe to **messages**, **smb_message_echoes**, **phone_number_name_update**, and for the
     WhatsApp Business app option **history** and **smb_app_state_sync**.
   EZ Sales AI also subscribes each business account the owner connects, when the owner finishes the signup.
4. The business token the signup returns is stored encrypted like Page tokens. If Meta ever rejects it, the number
   shows "Needs reconnect" and the owner connects it again.

## 3. Check it works

1. Press **Verify and save** on the webhook. The callback must succeed.
2. In the app: More, Agents, Connect WhatsApp, Continue with WhatsApp, finish the steps in the browser, return.
   The number appears with its display name status.
3. Mode **Ads only** (default): write to the number directly. No answer, nothing saved. Start a chat from a
   Click-to-WhatsApp ad (or a Page WhatsApp button): the AI answers in seconds.
4. Switch to **Ads and direct** and write directly: the AI answers; the number's screen counts the message.
5. Write from the WhatsApp Business app yourself: the AI stays quiet in that chat for the quiet time.
6. Disconnect: the number disappears from the list and new messages are ignored.

If a step fails, Supabase dashboard, Edge Functions, **Logs** for `whatsapp-webhook`, `whatsapp-connect` or `channels`.
The logs show counts and error kinds, never message text, tokens or codes.

## 4. Things I could not check (verify these once)

- The exact content of `smb_message_echoes`, `phone_number_name_update` and the `pricing` object of delivery statuses.
  The parser accepts missing fields; an unknown shape is counted as "ignored" in the log.
- Whether the signup page's options (`config_id`, `response_type: code`, and `featureType` for the WhatsApp Business
  app option) match your Embedded Signup version. If the popup shows no WhatsApp Business app option, set
  `META_WA_COEXISTENCE=0` or check Meta's current Embedded Signup page.
- Whether Meta returns a token that does not expire. If it expires, the number shows "Needs reconnect" at that time.
- That a display name still in review blocks sending. The app only shows the status.
