+++
title = 'Push Notifications Delivery and Payload Privacy for New Pending Decisions'
status = 'resolved'
priority = 'high'
summary = 'Choose between direct daemon-to-browser Web Push (pure-Go RFC 8291 + VAPID) vs in-session Notification API, and choose notification payload detail.'
selection_mode = 'single'
asked_by = 'agent:planner'
selected_options = ['webpush-encrypted-title']
tasks = ['261216-implement-hosted-vite-pwa-and-webrtc-p2p']
milestones = ['261216-decisions-pwa']
strategies = ['p2p-authentication-and-credential-rotati', 'pwa-automatic-updates-and-reload-policy']
tags = ['backend', 'frontend', 'security', 'ui']
created_at = '2026-12-17T09:08:48Z'
changed_at = '2026-12-17T09:27:01Z'
answered_at = '2026-12-17T09:15:14Z'
resolved_at = '2026-12-17T09:27:01Z'

[[options]]
id = 'webpush-encrypted-title'
label = 'Direct pure-Go Web Push (VAPID + RFC 8291) with E2E-encrypted Decision title and ID'
recommended = true
description = 'Delivers notifications even when the PWA is closed or backgrounded (including iOS 16.4+ Home Screen PWAs). Push vendor servers only see AES-GCM ciphertext; clicking opens `/#decision/<id>`.'

[[options]]
id = 'webpush-redacted'
label = 'Direct pure-Go Web Push (VAPID + RFC 8291) with generic redacted text (no Decision title)'
description = 'Works while backgrounded/closed, and shows only `New Decision waiting in <project>` so Decision titles never appear on a device lock screen.'

[[options]]
id = 'in-session-notification-only'
label = 'In-session browser Notification API only (no Web Push / VAPID)'
description = 'Fires notifications only while the PWA has an active open WebRTC connection. Simpler, but silent when the mobile PWA is closed or suspended.'
+++

## Question

You requested Push Notifications for new waiting Decisions in the PWA.

Because Go 1.27 standard library includes `crypto/ecdh`, `crypto/ecdsa`, `crypto/aes`, and `crypto/hkdf`, the daemon can send standard RFC 8291 (`aes128gcm`) encrypted + RFC 8292 VAPID-signed Web Push messages **directly** to browser push endpoints (Apple, Google, Mozilla) with zero new Go dependencies and zero Jokateko cloud push server. Which delivery and privacy model should we build?

## Answer

Recorded in task 261216-implement-hosted-vite-pwa-and-webrtc-p2p and implementation plan.
