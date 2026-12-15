# Module 2 inbox retest

Use only demo accounts, test contacts, test groups and disposable messages. Open [web Chats](http://127.0.0.1:3000/inbox/customer) and the development app on the USB phone. Keep USB connected. Use separate accounts for visibility, notifications and permissions. Use the same account for folder sync.

## Inbox and access

1. Sign in as Nisha on web and Arjun on the phone. Start in **Chats**. Open **Filters** beside Search and check Personal, Customers, Business and Groups. Return to the full list using Filters on web or All chats on mobile. Rahul Verma can have separate web, WhatsApp and personal conversations. Check that switching inboxes preserves the correct recipient.
2. On web, find Komal by name and the last seven digits of her phone. On Arjun's phone, the private contact and its messages should be absent. A personal profile found in the directory is separate from a customer record.
3. On Arjun's phone, type Nisha and then her current @username. The people directory excludes the signed-in account. Phone lookup applies to contacts you can already access.
4. In **+ → New customer**, try letters and a short phone number. Both must be rejected. Use a unique test phone with country code. With no email, this creates a contact only. With a new email, it creates a web conversation and an invitation to choose a password. With Gmail SMTP configured, entering an email sends a real invitation. Use only your own test mailbox. Open the local link on this computer or the USB phone with port 3000 forwarded. Never share an invitation link or a password.
5. Assign a disposable contact to Arjun from its details on web. Check it appears for him. Remove the assignment and verify the chat disappears again.

## Messaging

1. Keep the receiver in Chats with the test thread closed. Send a new personal message from a different demo account. Expect the unread badge and a six-second in-app banner. Also try receiving a message on the Calls tab. Tap the banner to open the chat. On web, use the bell and **Enable desktop alerts** if offered. Marking a chat unread manually should not generate a new-message alert. The local push receiver cannot deliver to a closed app.
2. Verify the toolbar is hidden while typing. Select text in the composer and tap **Bold** or **Italic**. Check the markers, then send to a test chat to verify rendering. Try Ctrl+B and Ctrl+I on desktop. Swipe horizontally on a message on the phone and check that a reply preview opens. Cancel it and try again. On desktop use the message menu and **Reply**.
3. Sign in to the same account on both devices. Right-click a chat on web or long-press it on mobile, choose **Add to folder**, enter a test folder name, then select **Add** and **Done**. Verify membership on the other device. Folders contain entire chats. Star an individual message to save it.
4. On a disposable thread only, use **⋮ → Clear chat**. Check another participant still has their copy. Try **Delete chat for me** on a second test thread. It should disappear from your normal list until a new message arrives. This does not leave the group.

## Groups and communities

1. Choose **+ → New group**. Pick from recent people or search by name or username. Create a test group. As the admin, tap the group header and choose **Add members**. Existing members should be excluded.
2. Open group details on web or group settings on the phone. Enable **Only admins can send messages** or set **Who can send messages?** to **Admins only**. A regular member should be unable to send. Restore **Everyone** and retest.
3. Check that only community admins can post in Announcements. Open a linked group to test voice and video with consenting testers. Check audio, camera, mute and hang-up on both devices.
4. Use **+ → My profile photo** to select a test image. Check it from a personal chat on the other account. In group details, try **Change group photo** as admin. Verify a non-admin cannot change it. Remove test photos afterward.

**Simulate incoming message** is a development shortcut. It creates a local inbound record and can create a contact. It does not send a WhatsApp message or test external push delivery.

Report the device, accounts, test step, expected result and actual result. Hide private information in screenshots.
