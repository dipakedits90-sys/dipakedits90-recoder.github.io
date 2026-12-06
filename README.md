# Recorder (voice recorder web app)

## Put it online with Netlify (drag and drop)
1. Open https://app.netlify.com/drop
2. Unzip this file, then drag the whole unzipped folder (the one with index.html inside) onto the page.
   IMPORTANT: deploy this as a NEW site. Do not drop it on your DIPAK PLAY site, or it will replace it.
3. Open the Netlify link on your phone in Chrome. Allow the microphone when asked.
4. Chrome menu (three dots) > "Add to Home screen" / "Install app".

The site must be https (Netlify is). Microphone does not work on plain http.

## Features
- Record, pause, resume, stop. Live scrolling waveform, timer with hundredths.
- Clips: every pause makes a clip. While paused you can play each clip and delete the bad ones before saving (timer, waveform and markers adjust). A recording made of several clips is saved as WAV.
- Flags, text notes and photo markers at any moment while recording.
- Teleprompter: type or paste a script, it scrolls while you record (speed and size adjustable).
- Modes: Standard, Interview, Meeting, Lecture, Music, Voice memo (presets for noise, echo, gain, stereo, quality).
- Library: groups (Today, Yesterday, Past 7 days...), search (names, notes, marker text), filters, sort, star, inline play.
- Edit mode: Select all, or pick several. Star, Merge, Share, Download, Delete (to Trash or forever). Menu > Delete all recordings.
- Player: waveform seek, speed, skip interval, loop, markers, notes, rename.
- Layers: open a recording > Layers. Record extra voice layers on top (like a voice-over) while the mix plays, delete or mute any layer, change volume, shift start time, then Save mix as new or Replace original.
- Trim (keep or remove a selection; save as new or replace).
- Voice effects: Enhance voice (noise reduction + volume balance), Voice changer (Chipmunk, Deep, Robot, Echo, Telephone).
- Trash with restore and auto-delete. Settings: format, quality, microphone, countdown, auto-stop time, stop on silence, keep screen on, vibration, theme.

## Honest limits
- It is a web app (PWA), not a native Android APK. A real APK needs Android Studio/PWABuilder.
- No MP3 and no "Receiver mode" (browsers cannot do these). Formats: WebM, M4A or OGG (browser dependent) and WAV.
- Recording with the screen locked depends on the phone/browser; keep the screen on for important recordings.
- If the browser crashes during a recording, that recording is lost.
- Enhance voice and Voice changer are simple audio filters, not AI.
- Recordings are stored only inside the browser on that device. Clearing site data deletes them. Download backups.
- Tested in desktop Chrome with a fake microphone (111 automatic checks), not on a real phone.
