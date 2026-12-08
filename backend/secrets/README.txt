FloatChat reads secrets from this folder. Paste real values into the two files below.
The server picks them up on the next chat message or the next alert. You do not need to restart.

1. Chatbot (Google Gemini)
   File: gemini-api-key.txt
   Replace PASTE_YOUR_GEMINI_API_KEY_HERE with your key on that same line, or put the key on a new line under the comments.
   Example:
     AIzaSy................................

2. SMS (Twilio)
   Configure these variables in backend/.env (or the deployment environment):
     TWILIO_ACCOUNT_SID
     TWILIO_AUTH_TOKEN
     TWILIO_PHONE_NUMBER
     TWILIO_STATUS_CALLBACK_URL

   Use a Twilio number enabled for SMS. The account must be permitted to send to each
   recipient; trial accounts may only send to verified numbers and can restrict message
   bodies. The scenario SMS screen uses Twilio's `sms_event_notifications` trial
   template key; other alert SMS actions send their generated message bodies. Set
   ALERT_RECIPIENT_PHONE if automated alerts should go to a default number when no
   recipient is supplied.

   During a Twilio trial, sender numbers may vary by verified recipient. If needed,
   set TWILIO_TRIAL_SENDER_MAP to a JSON object mapping each recipient's E.164 number
   to the `From` number shown for that recipient in the Try out SMS API example.

   The callback URL must be publicly reachable over HTTPS and point to
   /api/sms/twilio-status. The server checks the Twilio account type and sender's
   SMS capability before submitting a message. If Twilio rejects a message, the error is
   shown to the admin. Delivery status is updated from signed Twilio callbacks.

3. Optional WhatsApp (Twilio)
   File: twilio.json, or use the corresponding Twilio environment variables.
   Configure accountSid, authToken, and whatsappFromNumber only. WhatsApp and SMS use
   separate sender configuration.

   On a Twilio WhatsApp sandbox, each phone must first
   join by sending the sandbox join code to the sandbox number from WhatsApp.
   After you have an approved WhatsApp sender, that join step is no longer required.

These files are ignored by git so the keys stay on this computer.
session-secret.txt is created automatically. Leave it alone.

Seeded logins (change the password from the sidebar after you sign in):
  Admin               login id: admin        password: FloatChatAdmin@2026
  Warehouse manager   login id: warehouse    password: FloatChatWarehouse@2026

There is only one admin. Public registration creates a citizen account.
The admin adds warehouse managers from the Admin portal.
